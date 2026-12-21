import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './database.ts';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  GitHubReview,
  type ReviewConfig,
  type ReviewResult,
} from './github-review.ts';

/** Standalone CLI adapter: caller supplies an already-open SQLite database and
 * approved configuration. No environment, credential files or arbitrary paths.
 * Deliberately not wired into the scheduler or package scripts. */
export async function githubReviewCli(
  args: readonly string[],
  db: DatabaseSync,
  config: ReviewConfig,
  request: typeof fetch = fetch,
): Promise<ReviewResult> {
  const [operation, identity, flag] = args;
  if (
    !identity ||
    !/^[a-f0-9]{64}$/.test(identity) ||
    args.length > 3 ||
    !['publish', 'status'].includes(operation ?? '') ||
    (flag !== undefined && (operation !== 'publish' || flag !== '--write'))
  ) {
    return { state: 'REJECTED' };
  }
  const review = new GitHubReview(db, config, request);
  return operation === 'status'
    ? review.status(identity)
    : review.publish(identity, { write: flag === '--write' });
}

export function reviewConfiguration(trustedRevision: string): ReviewConfig {
  const [owner, repo, extra] = (
    process.env['NIGHTWATCH_GITHUB_REPO'] ?? ''
  ).split('/');
  const token = process.env['NIGHTWATCH_GITHUB_TOKEN'];
  if (!owner || !repo || extra !== undefined || !token)
    throw new Error(
      'Configure the GitHub repository and scoped token locally.',
    );
  const projectKey = process.env['SONAR_PROJECT_KEY'];
  const origin = process.env['SONAR_HOST_URL'];
  const sonarToken = process.env['SONAR_READ_TOKEN'];
  return {
    owner,
    repo,
    token,
    trustedRevision,
    base: 'main',
    requiredChecks: ['verify'],
    ...(projectKey
      ? {
          sonar: {
            projectKey,
            ...(origin ? { origin } : {}),
            ...(sonarToken ? { token: sonarToken } : {}),
          },
        }
      : {}),
  };
}

/** An unattended caller explicitly enables writes before starting the session. */
export async function reviewPending(db: DatabaseSync): Promise<ReviewResult[]> {
  const candidates = db
    .prepare(
      "SELECT identity, revision FROM remediation_attempts WHERE outcome='AWAITING_REMOTE_CHECKS' ORDER BY rowid",
    )
    .all();
  db.exec(`CREATE TABLE IF NOT EXISTS github_review_checks (
    identity TEXT PRIMARY KEY, state TEXT NOT NULL, checked_at TEXT NOT NULL
  ) STRICT`);
  const results: ReviewResult[] = [];
  for (const item of candidates) {
    const identity = String(item['identity']);
    const config = reviewConfiguration(String(item['revision']));
    const review = new GitHubReview(db, config);
    const row = db
      .prepare('SELECT stage FROM github_review_attempts WHERE identity=?')
      .get(identity);
    const result =
      row?.['stage'] === 'PUBLISHED'
        ? await review.status(identity)
        : await review.publish(identity, { write: true });
    db.prepare(
      `INSERT INTO github_review_checks VALUES (?,?,?)
       ON CONFLICT(identity) DO UPDATE SET state=excluded.state, checked_at=excluded.checked_at`,
    ).run(identity, result.state, new Date().toISOString());
    results.push(result);
  }
  return results;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      db: { type: 'string' },
      revision: { type: 'string' },
      write: { type: 'boolean' },
    },
  });
  if (!values.db || !values.revision)
    throw new Error(
      'Pass --db and --revision with the validated candidate base.',
    );
  const db = openDatabase(values.db);
  try {
    const result = await githubReviewCli(
      values.write ? [...positionals, '--write'] : positionals,
      db,
      reviewConfiguration(values.revision),
    );
    console.log(JSON.stringify(result));
    if (result.state === 'REJECTED') process.exitCode = 1;
  } finally {
    db.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : 'GitHub review failed',
    );
    process.exitCode = 1;
  });
}
