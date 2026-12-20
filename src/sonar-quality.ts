import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';

const sonarOrigin = z.enum(['https://sonarcloud.io', 'https://sonarqube.us']);
const revision = z.string().regex(/^[a-f0-9]{40}$/);
const analysisResponse = z.object({
  analyses: z.array(
    z.object({
      key: z.string().min(1),
      date: z.string().min(1),
      revision: z.string().optional(),
    }),
  ),
});
const gateResponse = z.object({
  projectStatus: z.object({
    status: z.enum(['OK', 'ERROR', 'WARN', 'NONE']),
    conditions: z
      .array(
        z.object({
          metricKey: z.string(),
          status: z.string(),
          actualValue: z.string().optional(),
          errorThreshold: z.string().optional(),
        }),
      )
      .default([]),
  }),
});

export interface SonarTarget {
  projectKey: string;
  branch: string;
  revision: string;
  origin?: string;
  token?: string;
  includeFindings?: boolean;
}

const findingsResponse = z.object({
  paging: z.object({ total: z.number().int().nonnegative() }),
  issues: z
    .array(
      z.object({
        key: z.string(),
        component: z.string(),
        message: z.string(),
        severity: z.string().optional(),
        type: z.string().optional(),
        line: z.number().int().positive().optional(),
        impacts: z
          .array(
            z.object({ softwareQuality: z.string(), severity: z.string() }),
          )
          .optional(),
      }),
    )
    .max(50),
});
export type SonarFindings =
  | {
      state: 'AVAILABLE';
      total: number;
      issues: z.infer<typeof findingsResponse>['issues'];
    }
  | { state: 'UNAVAILABLE' | 'ANALYSIS_CHANGED' };

type SonarGate = z.infer<typeof gateResponse>['projectStatus'];

export type SonarAssessment =
  | { state: 'PENDING'; reason: 'revision-not-analyzed'; revision: string }
  | {
      state: 'UNAVAILABLE';
      reason: 'invalid-target' | 'api-error';
      revision: string;
    }
  | {
      state: 'PASSED' | 'FAILED' | 'PENDING';
      revision: string;
      analyzedAt: string;
      analysisId: string;
      gate: SonarGate;
      findings?: SonarFindings;
    };

/** Read a branch gate only when the latest analysis names the requested revision. */
export async function readSonarQuality(
  target: SonarTarget,
  request: typeof fetch = fetch,
): Promise<SonarAssessment> {
  const destination = sonarOrigin.safeParse(
    target.origin ?? 'https://sonarcloud.io',
  );
  if (
    !destination.success ||
    !revision.safeParse(target.revision).success ||
    !target.projectKey ||
    !target.branch
  ) {
    return {
      state: 'UNAVAILABLE',
      reason: 'invalid-target',
      revision: target.revision,
    };
  }
  const origin = destination.data;
  const headers = new Headers({ Accept: 'application/json' });
  if (target.token) headers.set('Authorization', `Bearer ${target.token}`);

  async function read(
    path:
      | '/api/project_analyses/search'
      | '/api/qualitygates/project_status'
      | '/api/issues/search',
    parameters: Record<string, string>,
  ): Promise<unknown> {
    const url = new URL(path, origin);
    url.search = new URLSearchParams(parameters).toString();
    const response = await request(url, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error('SonarQube API request failed');
    return response.json();
  }

  try {
    const latest = async () =>
      analysisResponse.parse(
        await read('/api/project_analyses/search', {
          project: target.projectKey,
          branch: target.branch,
          ps: '1',
        }),
      ).analyses[0];
    const analysis = await latest();
    if (!analysis || analysis.revision !== target.revision) {
      return {
        state: 'PENDING',
        reason: 'revision-not-analyzed',
        revision: target.revision,
      };
    }
    const gate = gateResponse.parse(
      await read('/api/qualitygates/project_status', {
        analysisId: analysis.key,
      }),
    ).projectStatus;
    let findings: SonarFindings | undefined;
    if (target.includeFindings) {
      try {
        const results = findingsResponse.parse(
          await read('/api/issues/search', {
            componentKeys: target.projectKey,
            branch: target.branch,
            resolved: 'false',
            ps: '50',
          }),
        );
        const after = await latest();
        findings =
          after?.key === analysis.key && after.revision === analysis.revision
            ? {
                state: 'AVAILABLE',
                total: results.paging.total,
                issues: results.issues,
              }
            : { state: 'ANALYSIS_CHANGED' };
      } catch {
        findings = { state: 'UNAVAILABLE' };
      }
    }
    return {
      state:
        gate.status === 'OK'
          ? 'PASSED'
          : gate.status === 'NONE'
            ? 'PENDING'
            : 'FAILED',
      revision: target.revision,
      analyzedAt: analysis.date,
      analysisId: analysis.key,
      gate,
      ...(findings ? { findings } : {}),
    };
  } catch {
    return {
      state: 'UNAVAILABLE',
      reason: 'api-error',
      revision: target.revision,
    };
  }
}

export function saveSonarAssessment(
  db: DatabaseSync,
  target: Pick<SonarTarget, 'projectKey' | 'branch' | 'origin'>,
  assessment: SonarAssessment,
) {
  db.exec(`CREATE TABLE IF NOT EXISTS sonar_report_evidence (
    origin TEXT NOT NULL, project TEXT NOT NULL, branch TEXT NOT NULL,
    revision TEXT NOT NULL, checked_at TEXT NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY(origin,project,branch,revision)
  ) STRICT`);
  db.prepare(
    `INSERT INTO sonar_report_evidence VALUES (?,?,?,?,?,?)
    ON CONFLICT(origin,project,branch,revision)
    DO UPDATE SET checked_at=excluded.checked_at,payload=excluded.payload`,
  ).run(
    target.origin ?? 'https://sonarcloud.io',
    target.projectKey,
    target.branch,
    assessment.revision,
    new Date().toISOString(),
    JSON.stringify(assessment),
  );
}
