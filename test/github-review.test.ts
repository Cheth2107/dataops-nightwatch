import { DatabaseSync } from 'node:sqlite';
import {
  collectMorningReport,
  reportHtml,
  reportMarkdown,
} from '../src/morning-report.ts';
import { expect, test, vi } from 'vitest';
import { GitHubReview, type ReviewConfig } from '../src/github-review.ts';
import { githubReviewCli } from '../src/github-review-cli.ts';
import { oldDeclaration, reviewReceipt } from '../src/remediation.ts';

const identity = 'a'.repeat(64),
  base = '1'.repeat(40),
  revision = '2'.repeat(40);
const branch = `nightwatch-${identity}`;
const before = `/** The only runtime-remediation source scope: this declaration's literal. */\n${oldDeclaration}\n`;
const after = before.replace("= 'v1-only'", "= 'v1-and-v2-slash-iso'");
const originalBlob = '3'.repeat(40);
const candidateBlob = '4'.repeat(40);
const unexpectedBlob = '5'.repeat(40);
const config: ReviewConfig = {
  owner: 'approved',
  repo: 'repo',
  base: 'main',
  trustedRevision: base,
  token: 'dedicated-test-token',
  requiredChecks: ['test'],
  sonar: { projectKey: 'candidate' },
};
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(
    'CREATE TABLE remediation_attempts(identity TEXT, outcome TEXT, revision TEXT, receipt TEXT, session TEXT, patch TEXT)',
  );
  const receipt = JSON.stringify({
    schema_version: 1,
    session_id: 'local',
    exit_code: 0,
    exit_classification: 'success',
    outcome: { status: 'completed' },
    stop_reason: 'end_turn',
    final_text: JSON.stringify({
      path: 'src/date-policy.ts',
      before: oldDeclaration,
      after: oldDeclaration.replace("= 'v1-only'", "= 'v1-and-v2-slash-iso'"),
    }),
    tools: { calls: 0, successes: 0, errors: 0, denials: 0 },
    permissions: { mode: 'fail-on-ask', auto_approved: 0, denied: 0 },
    approval_bypass: false,
    sandbox_degraded: false,
    effective_restrictions: {
      deny_patterns: ['*'],
      no_subagents: true,
      no_memory_auto_save: true,
      max_model_requests: 1,
    },
  });
  reviewReceipt(receipt);
  db.prepare('INSERT INTO remediation_attempts VALUES (?,?,?,?,?,?)').run(
    identity,
    'AWAITING_REMOTE_CHECKS',
    base,
    receipt,
    'local',
    'protected local diff',
  );
  let head: string | null = null,
    pr = false,
    pending = true,
    unrelated = false,
    multi = false,
    malformed = false,
    loseContent = false,
    losePr = false,
    wrongWriteBlob = false,
    wrongDiffBlob = false,
    wrongBytes = false;
  let approval = 'REVIEW_REQUIRED';
  const writes: string[] = [];
  const pull = () => ({
    number: 7,
    state: 'open',
    draft: true,
    head: { ref: branch, sha: revision, repo: { full_name: 'approved/repo' } },
    base: { ref: 'main', sha: base, repo: { full_name: 'approved/repo' } },
  });
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeDefined();
    if (url.hostname !== 'api.github.com') {
      expect(url.hostname).toBe('sonarcloud.io');
      expect(url.searchParams.get('branch')).not.toBe('main');
      if (url.pathname === '/api/issues/search')
        return Response.json({
          paging: { total: 1 },
          issues: [
            {
              key: 'finding-1',
              component: 'candidate:src/date-policy.ts',
              line: 2,
              message: '<script>quoted evidence</script>',
              severity: 'MAJOR',
              type: 'VULNERABILITY',
            },
          ],
        });
      return Response.json(
        url.pathname.includes('project_analyses')
          ? { analyses: [{ key: 'analysis', date: 'today', revision }] }
          : { projectStatus: { status: 'OK' } },
      );
    }
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      `Bearer ${config.token}`,
    );
    if (url.pathname === '/graphql')
      return Response.json({
        data: {
          repository: {
            pullRequest: {
              state: 'OPEN',
              headRefOid: revision,
              reviewDecision: approval,
            },
          },
        },
      });
    const path = url.pathname.replace('/repos/approved/repo', '');
    if (init?.method !== 'GET') {
      writes.push(`${init?.method} ${path}`);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (path === '/git/refs') {
        expect(body).toEqual({ ref: `refs/heads/${branch}`, sha: base });
        head = base;
        return Response.json({
          ref: `refs/heads/${branch}`,
          object: { type: 'commit', sha: base },
        });
      }
      if (path === '/contents/src/date-policy.ts') {
        expect(body['sha']).toBe(originalBlob);
        expect(body['content']).toBe(Buffer.from(after).toString('base64'));
        head = revision;
        if (loseContent) throw new Error('lost response with secret');
        return Response.json({
          content: { sha: wrongWriteBlob ? unexpectedBlob : candidateBlob },
          commit: { sha: revision },
        });
      }
      if (path === '/pulls') {
        expect(body['draft']).toBe(true);
        pr = true;
        if (losePr) throw new Error('lost PR response');
        return Response.json(pull());
      }
      throw new Error('Unexpected write');
    }
    if (malformed) return Response.json({ wrong: true });
    if (path === '')
      return Response.json({
        full_name: 'approved/repo',
        default_branch: 'main',
        archived: false,
        disabled: false,
      });
    if (path.startsWith('/git/ref/')) {
      const value = path.endsWith('/main') ? base : head;
      return value
        ? Response.json({
            ref: `refs/heads/${path.endsWith('/main') ? 'main' : branch}`,
            object: { type: 'commit', sha: value },
          })
        : new Response('', { status: 404 });
    }
    if (path === `/commits/${base}`)
      return Response.json({
        sha: base,
        parents: [],
        commit: { message: 'trusted' },
      });
    if (path === `/commits/${revision}`)
      return Response.json({
        sha: revision,
        parents: [{ sha: base }],
        commit: {
          message: unrelated
            ? 'unrelated'
            : `Nightwatch vetted date policy: ${branch}`,
        },
      });
    if (path === '/contents/src/date-policy.ts') {
      const original = url.searchParams.get('ref') === base;
      const bytes = original || wrongBytes ? before : after;
      return Response.json({
        type: 'file',
        path: 'src/date-policy.ts',
        sha: original ? originalBlob : candidateBlob,
        encoding: 'base64',
        content: Buffer.from(bytes).toString('base64'),
      });
    }
    if (path.startsWith('/compare/')) {
      const file = {
        filename: 'src/date-policy.ts',
        status: 'modified',
        sha: wrongDiffBlob ? unexpectedBlob : candidateBlob,
        additions: 1,
        deletions: 1,
        changes: 2,
      };
      return Response.json({
        status: 'ahead',
        ahead_by: 1,
        behind_by: 0,
        total_commits: 1,
        commits: [{ sha: revision }],
        files: multi ? [file, file] : [file],
      });
    }
    if (path === '/pulls') return Response.json(pr ? [pull()] : []);
    if (path === '/pulls/7') return Response.json(pull());
    if (path.endsWith('/check-runs'))
      return Response.json({
        total_count: 1,
        check_runs: [
          {
            name: 'test',
            head_sha: revision,
            app: { slug: 'github-actions' },
            status: pending ? 'in_progress' : 'completed',
            conclusion: pending ? null : 'success',
          },
        ],
      });
    throw new Error(`Unexpected route ${path}`);
  });
  return {
    db,
    request,
    writes,
    review: new GitHubReview(db, config, request),
    set: (value: {
      pending?: boolean;
      unrelated?: boolean;
      multi?: boolean;
      malformed?: boolean;
      existing?: boolean;
      loseContent?: boolean;
      losePr?: boolean;
      wrongWriteBlob?: boolean;
      wrongDiffBlob?: boolean;
      wrongBytes?: boolean;
      approval?: string;
    }) => {
      pending = value.pending ?? pending;
      unrelated = value.unrelated ?? unrelated;
      multi = value.multi ?? multi;
      malformed = value.malformed ?? malformed;
      loseContent = value.loseContent ?? loseContent;
      losePr = value.losePr ?? losePr;
      wrongWriteBlob = value.wrongWriteBlob ?? wrongWriteBlob;
      wrongDiffBlob = value.wrongDiffBlob ?? wrongDiffBlob;
      wrongBytes = value.wrongBytes ?? wrongBytes;
      approval = value.approval ?? approval;
      if (value.existing) head = revision;
    },
  };
}

test('no write or network without explicit opt-in; CLI rejects arbitrary inputs', async () => {
  const f = fixture();
  try {
    expect(await f.review.publish(identity)).toEqual({ state: 'DISABLED' });
    expect(
      await githubReviewCli(['publish', identity], f.db, config, f.request),
    ).toEqual({ state: 'DISABLED' });
    expect(
      await githubReviewCli(
        ['publish', identity, '--command'],
        f.db,
        config,
        f.request,
      ),
    ).toEqual({ state: 'REJECTED' });
    expect(f.request).not.toHaveBeenCalled();
  } finally {
    f.db.close();
  }
});

test('publishes genuine draft once, reconciles replay, reads revision-specific gates', async () => {
  const f = fixture();
  try {
    const expected = { state: 'PENDING', branch, revision, pullRequest: 7 };
    expect(await f.review.publish(identity, { write: true })).toEqual(expected);
    expect(await f.review.publish(identity, { write: true })).toEqual(expected);
    expect(f.writes).toEqual([
      'POST /git/refs',
      'PUT /contents/src/date-policy.ts',
      'POST /pulls',
    ]);
    expect(await f.review.status(identity)).toEqual(expected);
    const report = collectMorningReport(f.db);
    expect(report.pendingApprovals).toMatchObject([
      {
        number: 7,
        decision: 'REVIEW_REQUIRED',
        url: 'https://github.com/approved/repo/pull/7',
      },
    ]);
    expect(report.sonar[0]?.assessment).toMatchObject({
      revision,
      findings: { state: 'AVAILABLE', total: 1 },
    });
    expect(reportHtml(report)).toContain(
      '&lt;script&gt;quoted evidence&lt;/script&gt;',
    );
    expect(reportMarkdown(report)).toContain(
      'https://github.com/approved/repo/pull/7',
    );
    f.set({ pending: false, approval: 'APPROVED' });
    expect(await f.review.status(identity)).toEqual({
      ...expected,
      state: 'VERIFIED',
    });
    expect(f.writes).toHaveLength(3);
    expect(collectMorningReport(f.db).pendingApprovals).toEqual([]);
  } finally {
    f.db.close();
  }
});

test.each(['loseContent', 'losePr'] as const)(
  'reconciles external success after lost %s checkpoint without duplicate writes',
  async (key) => {
    const f = fixture();
    try {
      f.set({ [key]: true });
      expect(await f.review.publish(identity, { write: true })).toEqual({
        state: 'REJECTED',
      });
      f.set({ [key]: false });
      expect(await f.review.publish(identity, { write: true })).toMatchObject({
        state: 'PENDING',
        revision,
      });
      expect(f.writes).toHaveLength(3);
    } finally {
      f.db.close();
    }
  },
);

test.each([
  'existing',
  'multi',
  'unrelated',
  'malformed',
  'wrongWriteBlob',
  'wrongDiffBlob',
  'wrongBytes',
] as const)(
  'rejects %s evidence and never publishes unvetted PR',
  async (key) => {
    const f = fixture();
    try {
      f.set({ [key]: true });
      const result = await f.review.publish(identity, { write: true });
      expect(result).toEqual({ state: 'REJECTED' });
      expect(JSON.stringify(result)).not.toContain(config.token);
      expect(f.writes).not.toContain('POST /pulls');
      if (key === 'existing' || key === 'malformed')
        expect(f.writes).toHaveLength(0);
    } finally {
      f.db.close();
    }
  },
);

test('rejects a receipt without protected local success', async () => {
  const f = fixture();
  try {
    f.db.exec("UPDATE remediation_attempts SET outcome='ESCALATED'");
    expect(await f.review.publish(identity, { write: true })).toEqual({
      state: 'REJECTED',
    });
    expect(f.request).not.toHaveBeenCalled();
  } finally {
    f.db.close();
  }
});
