import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { oldDeclaration, policyPath, reviewReceipt } from './remediation.ts';
import {
  readSonarQuality,
  saveSonarAssessment,
  type SonarTarget,
} from './sonar-quality.ts';

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const name = z
  .string()
  .regex(/^[A-Za-z0-9_.-]+$/)
  .max(100);
const branchName = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .max(100);
const original = `/** The only runtime-remediation source scope: this declaration's literal. */\n${oldDeclaration}\n`;
const candidate = original.replace("= 'v1-only'", "= 'v1-and-v2-slash-iso'");
const blob = (text: string) =>
  createHash('sha1')
    .update(`blob ${Buffer.byteLength(text)}\0`)
    .update(text)
    .digest('hex');
const reference = z.object({
  ref: z.string(),
  object: z.object({ type: z.literal('commit'), sha }),
});
const content = z.object({
  type: z.literal('file'),
  path: z.literal(policyPath),
  sha,
  encoding: z.literal('base64'),
  content: z.string().max(4096),
});
const commit = z.object({
  sha,
  parents: z.array(z.object({ sha })),
  commit: z.object({ message: z.string() }),
});
const prSchema = z.object({
  number: z.number().int().positive(),
  state: z.literal('open'),
  draft: z.literal(true),
  head: z.object({
    ref: z.string(),
    sha,
    repo: z.object({ full_name: z.string() }),
  }),
  base: z.object({
    ref: z.string(),
    sha,
    repo: z.object({ full_name: z.string() }),
  }),
});
const statusPrSchema = prSchema.extend({
  state: z.enum(['open', 'closed']),
  draft: z.boolean(),
});
const approvalResponse = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        headRefOid: sha,
        state: z.literal('OPEN'),
        reviewDecision: z
          .enum(['APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED'])
          .nullable(),
      }),
    }),
  }),
});
export interface ReviewConfig {
  owner: string;
  repo: string;
  base: string;
  /** Operator-approved committed revision, not obtained from a proposal. */
  trustedRevision: string;
  token: string;
  requiredChecks: string[];
  sonar?: Omit<SonarTarget, 'branch' | 'revision'>;
}
export type ReviewResult = {
  state: 'DISABLED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
  branch?: string;
  revision?: string;
  pullRequest?: number;
};

/** No filesystem, subprocess, environment loading, merge or approval boundary. */
export class GitHubReview {
  private readonly db: DatabaseSync;
  private readonly config: ReviewConfig;
  private readonly request: typeof fetch;
  constructor(
    db: DatabaseSync,
    config: ReviewConfig,
    request: typeof fetch = fetch,
  ) {
    this.db = db;
    this.config = structuredClone(config);
    this.request = request;
    db.exec(`CREATE TABLE IF NOT EXISTS github_review_attempts (
      identity TEXT PRIMARY KEY, destination TEXT NOT NULL, base TEXT NOT NULL,
      revision TEXT NOT NULL, branch TEXT NOT NULL, stage TEXT NOT NULL,
      candidate TEXT, pr INTEGER, receipt TEXT NOT NULL
    ) STRICT;`);
  }
  private save(
    identity: string,
    stage: string,
    receipt: object,
    revision?: string,
    pr?: number,
  ) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          'UPDATE github_review_attempts SET stage=?, receipt=?, candidate=COALESCE(?,candidate), pr=COALESCE(?,pr) WHERE identity=?',
        )
        .run(
          stage,
          JSON.stringify(receipt),
          revision ?? null,
          pr ?? null,
          identity,
        );
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private async api(
    path: string,
    method = 'GET',
    body?: object,
  ): Promise<unknown> {
    const response = await this.request(
      `https://api.github.com/repos/${this.config.owner}/${this.config.repo}${path}`,
      {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${this.config.token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
    if (
      response.status === 404 &&
      method === 'GET' &&
      path.startsWith('/git/ref/')
    )
      return null;
    if (!response.ok) throw new Error('GitHub request failed');
    const text = await response.text();
    if (text.length > 1_000_000) throw new Error('Response too large');
    return JSON.parse(text) as unknown;
  }
  private async file(revision: string, expected: string) {
    const file = content.parse(
      await this.api(`/contents/${policyPath}?ref=${revision}`),
    );
    if (
      file.sha !== blob(expected) ||
      Buffer.from(file.content, 'base64').toString('utf8') !== expected
    )
      throw new Error('Unexpected bytes');
    return file.sha;
  }
  private async head(branch: string) {
    const value = await this.api(`/git/ref/heads/${branch}`);
    if (value === null) return null;
    const ref = reference.parse(value);
    if (ref.ref !== `refs/heads/${branch}`) throw new Error('Wrong ref');
    return ref.object.sha;
  }
  private async destination() {
    const c = this.config;
    name.parse(c.owner);
    name.parse(c.repo);
    branchName.parse(c.base);
    sha.parse(c.trustedRevision);
    if (
      !c.token ||
      !c.requiredChecks.length ||
      new Set(c.requiredChecks).size !== c.requiredChecks.length ||
      c.requiredChecks.some((x) => !x || x.length > 200)
    )
      throw new Error('Invalid configuration');
    const repo = z
      .object({
        full_name: z.string(),
        default_branch: z.string(),
        archived: z.literal(false),
        disabled: z.literal(false),
      })
      .parse(await this.api(''));
    if (
      repo.full_name.toLowerCase() !== `${c.owner}/${c.repo}`.toLowerCase() ||
      repo.default_branch !== c.base
    )
      throw new Error('Destination moved');
    const current = await this.head(c.base);
    if (!current) throw new Error('Missing base');
    if (current !== c.trustedRevision) {
      const ancestry = z
        .object({
          status: z.literal('ahead'),
          behind_by: z.literal(0),
          merge_base_commit: z.object({ sha }),
        })
        .parse(await this.api(`/compare/${c.trustedRevision}...${current}`));
      if (ancestry.merge_base_commit.sha !== c.trustedRevision)
        throw new Error('Unrelated base');
      await this.file(current, original);
    }
    const base = commit.parse(await this.api(`/commits/${c.trustedRevision}`));
    if (base.sha !== c.trustedRevision) throw new Error('Wrong base');
    await this.file(c.trustedRevision, original);
    return current;
  }
  private async validateCandidate(revision: string, branch: string) {
    const base = this.config.trustedRevision;
    const item = commit.parse(await this.api(`/commits/${revision}`));
    if (
      item.sha !== revision ||
      item.parents.length !== 1 ||
      item.parents[0]?.sha !== base ||
      item.commit.message !== `Nightwatch vetted date policy: ${branch}`
    )
      throw new Error('Unrelated commit');
    const diff = z
      .object({
        status: z.literal('ahead'),
        ahead_by: z.literal(1),
        behind_by: z.literal(0),
        total_commits: z.literal(1),
        commits: z.array(z.object({ sha })).length(1),
        files: z
          .array(
            z.object({
              filename: z.literal(policyPath),
              status: z.literal('modified'),
              sha,
              additions: z.literal(1),
              deletions: z.literal(1),
              changes: z.literal(2),
            }),
          )
          .length(1),
      })
      .parse(await this.api(`/compare/${base}...${revision}`));
    if (
      diff.commits[0]?.sha !== revision ||
      diff.files[0]?.sha !== blob(candidate)
    )
      throw new Error('Wrong diff');
    await this.file(revision, candidate);
    if ((await this.head(branch)) !== revision) throw new Error('Head moved');
  }
  async publish(
    identity: string,
    options: { write?: boolean } = {},
  ): Promise<ReviewResult> {
    if (options.write !== true) return { state: 'DISABLED' };
    try {
      if (!/^[a-f0-9]{64}$/.test(identity)) throw new Error('Invalid identity');
      const row = this.db
        .prepare('SELECT * FROM remediation_attempts WHERE identity=?')
        .get(identity);
      if (
        !row ||
        row['outcome'] !== 'AWAITING_REMOTE_CHECKS' ||
        row['revision'] !== this.config.trustedRevision ||
        typeof row['receipt'] !== 'string' ||
        !row['patch']
      )
        throw new Error('No local validation');
      const reviewed = reviewReceipt(row['receipt']);
      if (reviewed.session !== row['session'])
        throw new Error('Receipt mismatch');
      await this.destination();
      const branch = `nightwatch-${identity}`;
      const destination = `${this.config.owner}/${this.config.repo}`;
      let attempt = this.db
        .prepare('SELECT * FROM github_review_attempts WHERE identity=?')
        .get(identity);
      if (
        attempt &&
        (attempt['destination'] !== destination ||
          attempt['base'] !== this.config.base ||
          attempt['revision'] !== this.config.trustedRevision ||
          attempt['branch'] !== branch ||
          attempt['stage'] === 'REJECTED')
      )
        throw new Error('Conflicting attempt');
      let head = await this.head(branch);
      if (!attempt) {
        if (head !== null) throw new Error('Unowned branch');
        this.db.exec('BEGIN IMMEDIATE');
        try {
          this.db
            .prepare(
              'INSERT INTO github_review_attempts VALUES (?,?,?,?,?,?,NULL,NULL,?)',
            )
            .run(
              identity,
              destination,
              this.config.base,
              this.config.trustedRevision,
              branch,
              'REF_INTENT',
              '{}',
            );
          this.db.exec('COMMIT');
        } catch (error) {
          this.db.exec('ROLLBACK');
          throw error;
        }
        attempt = this.db
          .prepare('SELECT * FROM github_review_attempts WHERE identity=?')
          .get(identity)!;
        await this.destination();
        reference.parse(
          await this.api('/git/refs', 'POST', {
            ref: `refs/heads/${branch}`,
            sha: this.config.trustedRevision,
          }),
        );
        head = await this.head(branch);
        if (head !== this.config.trustedRevision)
          throw new Error('Ref checkpoint failed');
      }
      if (!head) throw new Error('Ambiguous branch checkpoint');
      let wroteContent = false;
      if (head === this.config.trustedRevision) {
        if (attempt['stage'] !== 'REF_INTENT')
          throw new Error('Ambiguous content checkpoint');
        await this.destination();
        const beforeSha = await this.file(head, original);
        this.save(identity, 'CONTENT_INTENT', { beforeSha });
        const result = z
          .object({ content: z.object({ sha }), commit: z.object({ sha }) })
          .parse(
            await this.api(`/contents/${policyPath}`, 'PUT', {
              message: `Nightwatch vetted date policy: ${branch}`,
              content: Buffer.from(candidate).toString('base64'),
              sha: beforeSha,
              branch,
            }),
          );
        head = result.commit.sha;
        wroteContent = true;
        if (result.content.sha !== blob(candidate))
          throw new Error('Wrong write receipt');
      }
      if (
        !wroteContent &&
        !['CONTENT_INTENT', 'PR_INTENT', 'PUBLISHED'].includes(
          String(attempt['stage']),
        )
      )
        throw new Error('Unexpected stage');
      await this.validateCandidate(head, branch);
      if (attempt['candidate'] && attempt['candidate'] !== head)
        throw new Error('Candidate changed');
      this.save(identity, 'PR_INTENT', { revision: head }, head);
      const matches = z
        .array(prSchema)
        .max(1)
        .parse(
          await this.api(
            `/pulls?state=open&head=${encodeURIComponent(`${this.config.owner}:${branch}`)}&base=${encodeURIComponent(this.config.base)}&per_page=100`,
          ),
        );
      let pr = matches[0];
      if (!pr) {
        if (attempt['stage'] === 'PR_INTENT' || attempt['pr'])
          throw new Error('Ambiguous PR checkpoint');
        await this.destination();
        await this.validateCandidate(head, branch);
        pr = prSchema.parse(
          await this.api('/pulls', 'POST', {
            title: 'Nightwatch vetted date policy',
            head: branch,
            base: this.config.base,
            draft: true,
            body: 'Locally validated literal-only remediation. Human review required; never auto-merge.',
          }),
        );
        await this.validateCandidate(head, branch);
      }
      if (
        pr.head.ref !== branch ||
        pr.head.sha !== head ||
        pr.head.repo.full_name !== destination ||
        pr.base.ref !== this.config.base ||
        pr.base.sha !== (await this.destination()) ||
        pr.base.repo.full_name !== destination ||
        (attempt['pr'] && attempt['pr'] !== pr.number)
      )
        throw new Error('Wrong PR');
      this.save(
        identity,
        'PUBLISHED',
        { revision: head, pullRequest: pr.number },
        head,
        pr.number,
      );
      return {
        state: 'PENDING',
        branch,
        revision: head,
        pullRequest: pr.number,
      };
    } catch {
      return { state: 'REJECTED' };
    }
  }
  /** Remote reads only. Missing Sonar configuration cannot yield VERIFIED. */
  async status(identity: string): Promise<ReviewResult> {
    try {
      const row = this.db
        .prepare('SELECT * FROM github_review_attempts WHERE identity=?')
        .get(identity);
      if (
        !row ||
        row['stage'] !== 'PUBLISHED' ||
        typeof row['candidate'] !== 'string' ||
        typeof row['branch'] !== 'string'
      )
        throw new Error('Not published');
      if (
        row['destination'] !== `${this.config.owner}/${this.config.repo}` ||
        row['base'] !== this.config.base ||
        row['revision'] !== this.config.trustedRevision ||
        row['branch'] !== `nightwatch-${identity}`
      )
        throw new Error('Wrong workspace');
      const revision = sha.parse(row['candidate']);
      const pr = statusPrSchema.parse(
        await this.api(
          `/pulls/${z.number().int().positive().parse(row['pr'])}`,
        ),
      );
      if (
        pr.head.ref !== row['branch'] ||
        pr.base.ref !== this.config.base ||
        pr.head.repo.full_name !== row['destination'] ||
        pr.base.repo.full_name !== row['destination']
      )
        throw new Error('PR moved');
      await this.recordApproval(identity, pr, revision);
      if (pr.state === 'closed') return { state: 'REJECTED' };
      if (pr.head.sha !== revision) throw new Error('PR head moved');
      if (pr.base.sha !== (await this.destination()))
        throw new Error('PR base moved');
      await this.validateCandidate(revision, row['branch']);
      const sonarTarget = this.config.sonar
        ? {
            ...this.config.sonar,
            branch: row['branch'],
            revision,
            includeFindings: true,
          }
        : undefined;
      const sonar = sonarTarget
        ? await readSonarQuality(sonarTarget, this.request)
        : undefined;
      if (sonar && sonarTarget)
        saveSonarAssessment(this.db, sonarTarget, sonar);
      const checks = z
        .object({
          total_count: z.number().int().nonnegative().max(100),
          check_runs: z
            .array(
              z.object({
                name: z.string(),
                head_sha: sha,
                app: z.object({ slug: z.string() }).nullable(),
                status: z.enum(['queued', 'in_progress', 'completed']),
                conclusion: z.string().nullable(),
              }),
            )
            .max(100),
        })
        .parse(await this.api(`/commits/${revision}/check-runs?per_page=100`));
      if (
        checks.total_count !== checks.check_runs.length ||
        checks.check_runs.some((x) => x.head_sha !== revision)
      )
        throw new Error('Incomplete checks');
      let passed = true;
      for (const required of this.config.requiredChecks) {
        const matches = checks.check_runs.filter(
          (x) => x.name === required && x.app?.slug === 'github-actions',
        );
        if (matches.length > 1) throw new Error('Ambiguous checks');
        const check = matches[0];
        if (check?.status === 'completed' && check.conclusion !== 'success')
          return { state: 'REJECTED' };
        if (!check || check.status !== 'completed') passed = false;
      }
      if (sonar?.state === 'FAILED') return { state: 'REJECTED' };
      await this.validateCandidate(revision, row['branch']);
      return {
        state: passed && sonar?.state === 'PASSED' ? 'VERIFIED' : 'PENDING',
        branch: row['branch'],
        revision,
        pullRequest: z.number().int().positive().parse(row['pr']),
      };
    } catch {
      return { state: 'REJECTED' };
    }
  }

  private async recordApproval(
    identity: string,
    pr: z.infer<typeof statusPrSchema>,
    revision: string,
  ) {
    let decision: string = pr.state === 'closed' ? 'CLOSED' : 'UNKNOWN';
    if (pr.state === 'open' && pr.head.sha === revision) {
      try {
        const response = await this.request('https://api.github.com/graphql', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.config.token}`,
            'Content-Type': 'application/json',
          },
          redirect: 'error',
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            query: `query($owner:String!,$repo:String!,$number:Int!) {
              repository(owner:$owner,name:$repo) { pullRequest(number:$number) {
                headRefOid state reviewDecision
              } }
            }`,
            variables: {
              owner: this.config.owner,
              repo: this.config.repo,
              number: pr.number,
            },
          }),
        });
        if (response.ok) {
          const result = approvalResponse.parse(await response.json()).data
            .repository.pullRequest;
          if (result.headRefOid === revision)
            decision = result.reviewDecision ?? 'UNKNOWN';
        }
      } catch {
        // An unavailable decision never implies approval.
      }
    }
    this.db.exec(`CREATE TABLE IF NOT EXISTS github_report_approvals (
      identity TEXT PRIMARY KEY, revision TEXT NOT NULL, decision TEXT NOT NULL,
      draft INTEGER NOT NULL, checked_at TEXT NOT NULL
    ) STRICT`);
    this.db
      .prepare(
        `INSERT INTO github_report_approvals VALUES (?,?,?,?,?)
      ON CONFLICT(identity) DO UPDATE SET revision=excluded.revision,decision=excluded.decision,
      draft=excluded.draft,checked_at=excluded.checked_at`,
      )
      .run(
        identity,
        revision,
        decision,
        Number(pr.draft),
        new Date().toISOString(),
      );
  }
}
