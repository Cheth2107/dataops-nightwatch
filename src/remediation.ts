import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Incident } from './incidents.ts';

export const policyPath = 'src/date-policy.ts';
export const oldDeclaration =
  "export const sourceDatePolicy: 'v1-only' | 'v1-and-v2-slash-iso' = 'v1-only';";
export const proposalSchema = z
  .object({
    path: z.literal(policyPath),
    before: z.literal(oldDeclaration),
    after: z.literal(
      oldDeclaration.replace("= 'v1-only'", "= 'v1-and-v2-slash-iso'"),
    ),
  })
  .strict();
export type RemediationOutcome =
  'DISABLED' | 'ESCALATED' | 'AWAITING_REMOTE_CHECKS';
export type ProcessRequest = {
  executable: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  env: NodeJS.ProcessEnv;
};
export type ProcessReply = { code: number; stdout: string; stderr: string };
/** Inject only in tests. No proposal-supplied process parameters ever reach this boundary. */
export type ProcessRunner = (request: ProcessRequest) => Promise<ProcessReply>;
export const boundedProcess: ProcessRunner = (request) =>
  new Promise((accept, reject) => {
    const child = spawn(request.executable, request.args, {
      cwd: request.cwd,
      env: request.env,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '',
      stderr = '',
      size = 0;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('process timeout'));
    }, request.timeoutMs);
    const collect = (target: 'stdout' | 'stderr', chunk: Buffer) => {
      size += chunk.length;
      if (size > 128 * 1024) {
        child.kill();
        reject(new Error('output bound exceeded'));
        return;
      }
      if (target === 'stdout') stdout += chunk.toString('utf8');
      else stderr += chunk.toString('utf8');
    };
    child.stdout.on('data', (chunk: Buffer) => collect('stdout', chunk));
    child.stderr.on('data', (chunk: Buffer) => collect('stderr', chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      accept({ code: code ?? -1, stdout, stderr });
    });
  });
function environment(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'PATH'].flatMap((name) =>
      process.env[name] ? [[name, process.env[name]!]] : [],
    ),
  );
}
function zeroActivity(value: unknown): boolean {
  if (value === false || value === 0 || value === null) return true;
  if (Array.isArray(value)) return value.length === 0;
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).every(zeroActivity)
  );
}
export function reviewReceipt(text: string) {
  const receipt = z
    .object({
      schema_version: z.literal(1),
      session_id: z.string().min(1).max(200),
      exit_code: z.literal(0),
      exit_classification: z.literal('success'),
      outcome: z.object({ status: z.literal('completed') }).passthrough(),
      stop_reason: z.literal('end_turn'),
      final_text: z.string().max(2000),
      tools: z
        .object({
          calls: z.literal(0),
          successes: z.literal(0),
          errors: z.literal(0),
          denials: z.literal(0),
        })
        .strict(),
      permissions: z
        .object({
          mode: z.literal('fail-on-ask'),
          auto_approved: z.literal(0),
          denied: z.literal(0),
        })
        .strict(),
      approval_bypass: z.literal(false),
      sandbox_degraded: z.literal(false),
      mcp_degraded: z.array(z.unknown()).max(0).optional(),
      effective_restrictions: z
        .object({
          deny_patterns: z.tuple([z.literal('*')]),
          no_subagents: z.literal(true),
          no_memory_auto_save: z.literal(true),
          max_model_requests: z.literal(1),
        })
        .passthrough(),
    })
    .passthrough()
    .parse(JSON.parse(text));
  if (
    [
      'error',
      'incomplete',
      'structured_output_error',
      'provider_output_cap_violation',
    ].some((key) => receipt[key] != null && receipt[key] !== false) ||
    ['command_outcomes', 'deferred_inputs'].some(
      (key) => receipt[key] !== undefined && !zeroActivity(receipt[key]),
    )
  )
    throw new Error('Unsafe or incomplete receipt');
  return {
    session: receipt.session_id,
    proposal: proposalSchema.parse(JSON.parse(receipt.final_text)),
  };
}

/** One persisted attempt per stable incident/revision. Interrupted attempts fail closed, never auto-retry. */
export class RemediationWorker {
  private readonly db: DatabaseSync;
  private readonly options: {
    root: string;
    executable?: string | undefined;
    testProcess?: ProcessRunner;
  };
  constructor(
    db: DatabaseSync,
    options: {
      root: string;
      executable?: string | undefined;
      testProcess?: ProcessRunner;
    },
  ) {
    this.db = db;
    this.options = options;
    db.exec(`CREATE TABLE IF NOT EXISTS remediation_attempts (
      identity TEXT PRIMARY KEY, incident INTEGER NOT NULL, revision TEXT NOT NULL,
      attempt INTEGER NOT NULL CHECK(attempt=1), outcome TEXT NOT NULL,
      session TEXT, receipt TEXT, worktree TEXT, patch TEXT, detail TEXT NOT NULL
    ) STRICT;`);
  }
  async execute(incident: Incident): Promise<RemediationOutcome> {
    if (!this.options.executable) return 'DISABLED';
    if (
      !isAbsolute(this.options.executable) ||
      incident.deliveryId !== 'date-mismatch' ||
      incident.disposition !== 'code'
    )
      return 'ESCALATED';
    const run = this.options.testProcess ?? boundedProcess;
    const root = resolve(this.options.root);
    const env = environment();
    const invoke = async (
      executable: string,
      args: string[],
      cwd: string,
      timeoutMs = 15000,
    ) => {
      const reply = await run({ executable, args, cwd, timeoutMs, env });
      if (reply.code !== 0) throw new Error('Fixed subprocess failed');
      return reply.stdout;
    };
    const git = (args: string[], cwd = root) => invoke('git', args, cwd);
    let identity: string | undefined;
    let ownsAttempt = false;
    let stage = 'revision';
    try {
      const revision = (await git(['rev-parse', 'HEAD'])).trim();
      if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Invalid revision');
      identity = createHash('sha256')
        .update(
          JSON.stringify([
            incident.id,
            incident.runId,
            incident.deliveryId,
            revision,
          ]),
        )
        .digest('hex');
      const prior = this.db
        .prepare('SELECT outcome FROM remediation_attempts WHERE identity=?')
        .get(identity);
      if (prior)
        return prior['outcome'] === 'AWAITING_REMOTE_CHECKS'
          ? 'AWAITING_REMOTE_CHECKS'
          : 'ESCALATED';
      const claim = this.db
        .prepare(
          "INSERT INTO remediation_attempts(identity,incident,revision,attempt,outcome,detail) VALUES (?,?,?,1,'RUNNING','bounded attempt started') ON CONFLICT(identity) DO NOTHING",
        )
        .run(identity, incident.id, revision);
      if (!claim.changes) {
        const current = this.db
          .prepare('SELECT outcome FROM remediation_attempts WHERE identity=?')
          .get(identity);
        return current?.['outcome'] === 'AWAITING_REMOTE_CHECKS'
          ? 'AWAITING_REMOTE_CHECKS'
          : 'ESCALATED';
      }
      ownsAttempt = true;
      const folder = mkdtempSync(join(tmpdir(), 'nw-remediation-'));
      const candidate = join(folder, 'candidate');
      const agentCwd = join(folder, 'agent');
      stage = 'worktree';
      // A fresh empty working directory: never expose the worktree or repository as agent context.
      const { mkdirSync } = await import('node:fs');
      mkdirSync(agentCwd);
      await git(['worktree', 'add', '--detach', candidate, revision]);
      this.db
        .prepare('UPDATE remediation_attempts SET worktree=? WHERE identity=?')
        .run(candidate, identity);
      const original = readFileSync(join(candidate, policyPath), 'utf8');
      if (original.split(oldDeclaration).length !== 2)
        throw new Error('Scope declaration not found exactly once');
      const prompt = JSON.stringify({
        task: 'Return only a strict JSON object with path, before, after. Propose the single reviewed policy literal change. No tools, commands, file reads or freeform text.',
        incident: `date-mismatch:${identity}`,
        contract:
          'Synthetic v1 uses YYYY-MM-DD. Version 2 uses YYYY/MM/DD calendar dates in batch and orders. Preserve strict fields, v1, counts, relationships and integer money constraints. Only admit v2 slash ISO through the declared policy.',
        scope: {
          path: policyPath,
          declaration: oldDeclaration,
          allowedNewLiteral: 'v1-and-v2-slash-iso',
        },
        evidence: {
          category: 'date-mismatch',
          sourceVersion: 2,
          sourceFormat: 'YYYY/MM/DD',
          failure: 'v1 input contract rejects versioned slash dates',
        },
      });
      stage = 'tirion';
      const receipt = await invoke(
        this.options.executable,
        [
          '--prompt',
          prompt,
          '--mode',
          'ask',
          '--access',
          'manual',
          '--deny-tool',
          '*',
          '--no-subagents',
          '--shell-sandbox',
          'required',
          '--prompt-permission-mode',
          'fail-on-ask',
          '--timeout',
          '60',
          '--format',
          'result-json',
          '--max-model-requests',
          '1',
          '--no-memory-auto-save',
          '--ephemeral',
        ],
        agentCwd,
        70000,
      );
      stage = 'receipt';
      const reviewed = reviewReceipt(receipt);
      this.db
        .prepare(
          'UPDATE remediation_attempts SET session=?,receipt=? WHERE identity=?',
        )
        .run(reviewed.session, receipt, identity);
      const expected = original.replace(
        reviewed.proposal.before,
        reviewed.proposal.after,
      );
      writeFileSync(join(candidate, policyPath), expected);
      const verifyScope = async () => {
        if (
          (
            await git(
              ['status', '--porcelain', '--untracked-files=all'],
              candidate,
            )
          ).trim() !== `M ${policyPath}` ||
          readFileSync(join(candidate, policyPath), 'utf8') !== expected
        )
          throw new Error('Candidate escaped exact literal scope');
        const patch = await git(
          ['diff', '--no-ext-diff', '--', policyPath],
          candidate,
        );
        this.db
          .prepare('UPDATE remediation_attempts SET patch=? WHERE identity=?')
          .run(patch, identity!);
      };
      stage = 'diff scope';
      await verifyScope();
      symlinkSync(
        join(root, 'node_modules'),
        join(folder, 'node_modules'),
        'junction',
      );
      stage = 'committed test suite';
      await invoke(
        process.execPath,
        [
          join(root, 'node_modules/vitest/vitest.mjs'),
          'run',
          '--root',
          candidate,
        ],
        candidate,
        60000,
      );
      // Execute a protected host validator, NOT a candidate-generated script or npm lifecycle.
      stage = 'independent validator';
      await invoke(
        process.execPath,
        [join(root, 'src/candidate-validator.ts'), candidate],
        root,
        30000,
      );
      stage = 'final diff scope';
      await verifyScope();
      this.db
        .prepare(
          "UPDATE remediation_attempts SET outcome='AWAITING_REMOTE_CHECKS',detail='local protected validation passed; remote gates unverified' WHERE identity=?",
        )
        .run(identity);
      return 'AWAITING_REMOTE_CHECKS';
    } catch {
      if (identity && ownsAttempt)
        this.db
          .prepare(
            "UPDATE remediation_attempts SET outcome='ESCALATED',detail=? WHERE identity=? AND outcome='RUNNING'",
          )
          .run(`Candidate rejected at ${stage}; no automatic retry`, identity);
      return 'ESCALATED';
    }
  }
}
