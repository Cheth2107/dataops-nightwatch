import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { SonarAssessment } from './sonar-quality.ts';

type Row = Record<string, SQLOutputValue>;

export interface ReportSession {
  id: string;
  mode: string;
  model?: string;
  startedAt: string;
  endedAt: string;
  elapsedMs: number;
  completedEpochs: number;
  interrupted: boolean;
}

function text(row: Row, field: string): string {
  return String(row[field] ?? '');
}

function count(db: DatabaseSync, sql: string): number {
  return Number(db.prepare(sql).get()?.['total'] ?? 0);
}

function tableExists(db: DatabaseSync, name: string): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(name),
  );
}

/** Reads a single NightWatch run database. Demo and unattended databases stay separate. */
export function collectMorningReport(
  db: DatabaseSync,
  session?: ReportSession,
) {
  const hasIncidents = tableExists(db, 'incidents');
  const hasWarehouse = tableExists(db, 'audit');
  const hasWorkflows = tableExists(db, 'nw_runs');
  const hasSchedules = tableExists(db, 'nightwatch_schedule_epochs');
  const usage = tableExists(db, 'nw_model_calls')
    ? db
        .prepare(
          `SELECT count(*) AS calls,
         sum(CASE WHEN mode='LIVE' THEN 1 ELSE 0 END) AS live_calls,
         sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
         sum(reported_cost_usd) AS reported_cost_usd FROM nw_model_calls`,
        )
        .get()
    : undefined;
  const remediation = tableExists(db, 'remediation_attempts')
    ? db
        .prepare(
          `SELECT count(session) AS receipts,
         sum(CASE WHEN outcome='AWAITING_REMOTE_CHECKS' THEN 1 ELSE 0 END) AS candidates,
         sum(json_extract(receipt,'$.usage.turn.estimated_usd_micros')) AS estimated_usd_micros
         FROM remediation_attempts`,
        )
        .get()
    : undefined;
  const approvals = tableExists(db, 'github_report_approvals')
    ? db.prepare(
        'SELECT * FROM github_report_approvals WHERE identity=? AND revision=?',
      )
    : undefined;
  const review = tableExists(db, 'github_review_attempts')
    ? db
        .prepare(
          "SELECT identity,destination,pr,candidate FROM github_review_attempts WHERE stage='PUBLISHED' ORDER BY destination,pr",
        )
        .all()
        .map((entry) => {
          const repository = text(entry, 'destination');
          const number = Number(entry['pr']);
          const revision = text(entry, 'candidate');
          const observed = approvals?.get(text(entry, 'identity'), revision);
          return {
            repository,
            number,
            revision,
            url:
              /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) &&
              Number.isSafeInteger(number) &&
              number > 0
                ? `https://github.com/${repository}/pull/${number}`
                : null,
            decision: observed ? text(observed, 'decision') : 'UNKNOWN',
            draft: observed ? Boolean(observed['draft']) : true,
            checkedAt: observed ? text(observed, 'checked_at') : null,
          };
        })
    : [];
  const sonar = tableExists(db, 'sonar_report_evidence')
    ? db
        .prepare(
          `SELECT project,branch,checked_at,payload FROM sonar_report_evidence
        ORDER BY checked_at DESC, project, branch, revision`,
        )
        .all()
        .map((entry) => ({
          project: text(entry, 'project'),
          branch: text(entry, 'branch'),
          checkedAt: text(entry, 'checked_at'),
          assessment: JSON.parse(text(entry, 'payload')) as SonarAssessment,
        }))
    : [];
  const diagnosisLookup = hasWorkflows
    ? db.prepare(
        `SELECT json_extract(h.payload,'$.decision.diagnosis.rootCause') AS root_cause,
        json_extract(h.payload,'$.decision.diagnosis.confidence') AS confidence
        FROM nw_handoffs h JOIN nw_runs r ON h.run=r.run
        WHERE r.incident=? AND h.agent='Diagnostic'
        AND json_extract(h.payload,'$.decision.diagnosis') IS NOT NULL
        ORDER BY h.sequence DESC LIMIT 1`,
      )
    : undefined;
  const incidents = hasIncidents
    ? db
        .prepare(
          `SELECT i.*, (SELECT count(*) FROM incident_attempts a WHERE a.incident_id=i.id) AS attempts,
          (SELECT error_code FROM incident_attempts a WHERE a.incident_id=i.id AND error_code IS NOT NULL
           ORDER BY a.ordinal DESC LIMIT 1) AS error_code
          FROM incidents i ORDER BY i.status='RESOLVED', i.id`,
        )
        .all()
        .map((row) => {
          const id = Number(row['id']);
          const diagnosis = diagnosisLookup?.get(id);
          return {
            id,
            run: text(row, 'run_id'),
            category: text(row, 'delivery_id'),
            disposition: text(row, 'disposition'),
            severity: text(row, 'severity'),
            detectedAt: text(row, 'created_utc'),
            status: text(row, 'status'),
            outcome: text(row, 'outcome'),
            attempts: Number(row['attempts']),
            errorCode: text(row, 'error_code'),
            diagnosis: diagnosis
              ? {
                  rootCause: text(diagnosis, 'root_cause'),
                  confidence: text(diagnosis, 'confidence'),
                }
              : null,
          };
        })
    : [];
  const agents = hasWorkflows
    ? db
        .prepare(
          `SELECT agent, count(*) AS total FROM nw_handoffs
          WHERE json_extract(payload,'$.decision') IS NOT NULL
          GROUP BY agent ORDER BY min(sequence)`,
        )
        .all()
        .map((entry) => ({
          name: text(entry, 'agent'),
          decisions: Number(entry['total']),
        }))
    : [];
  return {
    generatedAt: new Date().toISOString(),
    session,
    review,
    pendingApprovals: review.filter(
      ({ decision }) => decision !== 'APPROVED' && decision !== 'CLOSED',
    ),
    sonar,
    model: {
      calls: Number(usage?.['calls'] ?? 0),
      liveCalls: Number(usage?.['live_calls'] ?? 0),
      reportedInputTokens:
        usage?.['input_tokens'] == null ? null : Number(usage['input_tokens']),
      reportedOutputTokens:
        usage?.['output_tokens'] == null
          ? null
          : Number(usage['output_tokens']),
      reportedCostUsd:
        usage?.['reported_cost_usd'] == null
          ? null
          : Number(usage['reported_cost_usd']),
    },
    remediation: {
      tirionReceipts: Number(remediation?.['receipts'] ?? 0),
      localCandidates: Number(remediation?.['candidates'] ?? 0),
      estimatedCostUsd:
        remediation?.['estimated_usd_micros'] == null
          ? null
          : Number(remediation['estimated_usd_micros']) / 1_000_000,
    },
    completedEpochs: hasSchedules
      ? count(
          db,
          'SELECT count(*) AS total FROM nightwatch_schedule_epochs WHERE completed=1',
        )
      : 0,
    successfulPipelines: hasWarehouse
      ? count(
          db,
          "SELECT count(*) AS total FROM audit WHERE status='SUCCEEDED'",
        )
      : 0,
    warehouseReplays: hasWarehouse
      ? count(db, "SELECT count(*) AS total FROM audit WHERE status='REPLAYED'")
      : 0,
    failureAttempts: hasIncidents
      ? count(
          db,
          "SELECT count(*) AS total FROM incident_attempts WHERE outcome='FAILED'",
        )
      : 0,
    workflowHandoffs: hasWorkflows
      ? count(db, 'SELECT count(*) AS total FROM nw_handoffs')
      : 0,
    checkpoints: hasWorkflows
      ? count(db, 'SELECT count(*) AS total FROM nw_checkpoints')
      : 0,
    open: incidents.filter((incident) => incident.status !== 'RESOLVED').length,
    recovered: incidents.filter((incident) => incident.outcome === 'RECOVERED')
      .length,
    agents,
    incidents,
  };
}

export type MorningReport = ReturnType<typeof collectMorningReport>;

function approvalLabel(decision: string) {
  return (
    (
      {
        CHANGES_REQUESTED: 'Changes requested',
        REVIEW_REQUIRED: 'Review required',
        APPROVED: 'Approved',
        CLOSED: 'Closed',
      } as Record<string, string>
    )[decision] ?? 'Approval unconfirmed'
  );
}

function sonarDetails(report: MorningReport) {
  return report.sonar.map(({ project, branch, checkedAt, assessment }) => {
    const findings = 'findings' in assessment ? assessment.findings : undefined;
    return {
      label: `${project} / ${branch} · ${assessment.revision} · gate ${assessment.state} · checked ${checkedAt}`,
      result:
        findings?.state === 'AVAILABLE'
          ? `${findings.total} open findings · showing ${findings.issues.length}`
          : findings?.state === 'ANALYSIS_CHANGED'
            ? 'Analysis changed while reading findings'
            : 'Findings unavailable',
      issues:
        findings?.state === 'AVAILABLE'
          ? findings.issues.map((issue) => {
              const impacts = issue.impacts
                ?.map(
                  (impact) => `${impact.softwareQuality} ${impact.severity}`,
                )
                .join(', ');
              return [
                impacts ||
                  [issue.type, issue.severity].filter(Boolean).join(' '),
                `${issue.component}${issue.line ? `:${issue.line}` : ''}`,
                issue.message,
              ]
                .filter(Boolean)
                .join(' · ');
            })
          : [],
    };
  });
}

function markdownCell(value: string): string {
  return html(value)
    .replaceAll('|', '\\|')
    .replace(/[\r\n]/g, ' ');
}

function markdownEvidence(value: string): string {
  return html(value)
    .replace(/[\\`*_[\]|]/g, '\\$&')
    .replace(/[\r\n]/g, ' ');
}

export function reportMarkdown(report: MorningReport): string {
  const incidentRows = report.incidents.map(
    (item) =>
      `| ${item.id} | ${markdownCell(item.category)} | ${markdownCell(item.status)} | ${item.attempts} | ${markdownCell(item.errorCode)} |`,
  );
  return [
    '# DataOps NightWatch morning report',
    '',
    `Generated ${report.generatedAt}.`,
    ...(report.session
      ? [
          '',
          `Session ${report.session.id} · ${report.session.mode} · ${(report.session.elapsedMs / 60_000).toFixed(2)} elapsed minutes`,
          ...(report.session.model
            ? [`Omega model ${report.session.model}`]
            : []),
          `Started ${report.session.startedAt}. Ended ${report.session.endedAt}.`,
          ...(report.session.interrupted
            ? ['This session was interrupted.']
            : []),
        ]
      : []),
    '',
    'Good morning. Review the pipeline activity and incidents that still need attention.',
    '',
    '## Operations',
    '',
    `- ${report.successfulPipelines} committed pipeline executions across ${report.completedEpochs} completed scheduled epochs.`,
    `- ${report.open} open incidents, ${report.recovered} recovered sources, and ${report.failureAttempts} failed attempts.`,
    `- ${report.workflowHandoffs} handoff events, ${report.checkpoints} saved checkpoints, and ${report.warehouseReplays} warehouse replays.`,
    `- ${report.model.liveCalls} live Omega model call attempts out of ${report.model.calls} total recorded calls.`,
    `- ${report.remediation.tirionReceipts} Tirion receipts and ${report.remediation.localCandidates} locally validated candidates pending remote checks.`,
    '',
    '## Pending PR approvals',
    '',
    ...(report.pendingApprovals.length
      ? report.pendingApprovals.map((item) => {
          const label = `${markdownEvidence(item.repository)} #${item.number}`;
          const link = item.url ? `[${label}](${item.url})` : label;
          return `- ${link} · ${approvalLabel(item.decision)}${item.draft ? ' · Draft' : ''} · ${item.revision} · ${item.checkedAt ?? 'Review status not checked'}`;
        })
      : ['No pending approval records.']),
    '',
    '## SonarQube findings',
    '',
    ...(report.sonar.length
      ? sonarDetails(report).flatMap((item) => [
          `- ${markdownEvidence(item.label)} · ${item.result}`,
          ...item.issues.map((issue) => `  - ${markdownEvidence(issue)}`),
        ])
      : ['No SonarQube evidence recorded.']),
    '',
    '## Incidents',
    '',
    '| ID | Scenario | Status | Attempts | Last error code |',
    '| --- | --- | --- | --- | --- |',
    ...incidentRows,
    '',
    ...report.incidents.flatMap((item) =>
      item.diagnosis
        ? [
            `- Incident ${item.id} diagnosis (${markdownCell(item.diagnosis.confidence)} confidence): ${markdownCell(item.diagnosis.rootCause)}`,
          ]
        : [],
    ),
    '',
    '## Agent decisions',
    '',
    ...(report.agents.length
      ? report.agents.map(
          (agent) =>
            `- ${markdownCell(agent.name)} recorded ${agent.decisions} structured decisions.`,
        )
      : ['No structured agent decisions were recorded in this database.']),
    '',
  ].join('\n');
}

function html(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function reportHtml(report: MorningReport): string {
  const rows = report.incidents
    .map(
      (item) =>
        `<tr><td>${item.id}</td><td>${html(item.category)}</td><td>${html(item.severity)}</td><td>${html(item.status)}</td><td>${item.attempts}</td><td>${html(item.errorCode)}</td></tr>`,
    )
    .join('');
  const agents = report.agents
    .map(
      (agent) => `<li>${html(agent.name)}: ${agent.decisions} decisions</li>`,
    )
    .join('');
  const diagnoses = report.incidents
    .flatMap((item) =>
      item.diagnosis
        ? [
            `<li>Incident ${item.id} (${html(item.diagnosis.confidence)} confidence): ${html(item.diagnosis.rootCause)}</li>`,
          ]
        : [],
    )
    .join('');
  const pending = report.pendingApprovals
    .map((item) => {
      const label = `${html(item.repository)} #${item.number}`;
      return `<li>${item.url ? `<a href="${html(item.url)}">${label}</a>` : label} · ${approvalLabel(item.decision)}${item.draft ? ' · Draft' : ''} · ${html(item.revision)} · ${html(item.checkedAt ?? 'Review status not checked')}</li>`;
    })
    .join('');
  const quality = sonarDetails(report)
    .map(
      (item) =>
        `<li>${html(item.label)} · ${html(item.result)}${item.issues.length ? `<ul>${item.issues.map((issue) => `<li>${html(issue)}</li>`).join('')}</ul>` : ''}</li>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>NightWatch morning report</title>
<style>
:root{color-scheme:dark;background:#0a1220;color:#edf5ff;font:16px/1.55 system-ui,sans-serif}
main{max-width:70rem;margin:auto;padding:clamp(1rem,5vw,4rem)}
h1,h2{line-height:1.2} .timestamp,th{color:#a8bdd6} h1{font-size:clamp(2rem,6vw,3.5rem)}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:.8rem}
dl div{background:#152238;border:1px solid #2c405c;padding:1rem;border-radius:.6rem}
dd{font-size:2rem;color:#78d8fb;margin:0} table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:.75rem;border-bottom:1px solid #304865} .scroll{overflow:auto}
</style></head>
<body><main>
<h1>Morning report</h1><p class="timestamp">DataOps NightWatch · ${html(report.generatedAt)}</p>
${report.session ? `<p class="timestamp">${html(report.session.mode)}${report.session.model ? ` · ${html(report.session.model)}` : ''} · ${(report.session.elapsedMs / 60_000).toFixed(2)} elapsed minutes · ${html(report.session.startedAt)} to ${html(report.session.endedAt)}${report.session.interrupted ? ' · Interrupted' : ''}</p>` : ''}
<p>Good morning. Review overnight activity and incidents that still need attention.</p>
<dl>
<div><dt>Committed pipelines</dt><dd>${report.successfulPipelines}</dd></div>
<div><dt>Open incidents</dt><dd>${report.open}</dd></div>
<div><dt>Recovered sources</dt><dd>${report.recovered}</dd></div>
<div><dt>Saved checkpoints</dt><dd>${report.checkpoints}</dd></div>
</dl>
<h2>Incident history</h2><div class="scroll"><table><thead><tr><th>ID</th><th>Scenario</th><th>Severity</th><th>Status</th><th>Attempts</th><th>Last error code</th></tr></thead><tbody>${rows}</tbody></table></div>
${diagnoses ? `<h2>Recorded diagnoses</h2><ul>${diagnoses}</ul>` : ''}
<h2>Agent decisions</h2>${agents ? `<ul>${agents}</ul>` : '<p>No structured agent decisions were recorded in this database.</p>'}
<h2>Pending PR approvals</h2>${pending ? `<ul>${pending}</ul>` : '<p>No pending approval records.</p>'}
<h2>SonarQube findings</h2>${quality ? `<ul>${quality}</ul>` : '<p>No SonarQube evidence recorded.</p>'}
<p>${report.model.liveCalls} live Omega model call attempts · ${report.remediation.tirionReceipts} Tirion receipts · ${report.remediation.localCandidates} locally validated candidates awaiting remote checks</p>
</main></body></html>`;
}
