import { expect, test } from 'vitest';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { adaptInput } from '../src/input-adapter.ts';
import { generateBatch } from '../src/synthetic.ts';
import {
  proposalSchema,
  reviewReceipt,
  oldDeclaration,
  RemediationWorker,
  boundedProcess,
} from '../src/remediation.ts';
import { openWarehouse, runBatch } from '../src/warehouse.ts';
import { sourceDatePolicy } from '../src/date-policy.ts';
import { validateCandidate } from '../src/candidate-validator.ts';
import { IncidentService } from '../src/incidents.ts';
import { runScenario } from '../src/scenarios.ts';
import type { ProcessRunner } from '../src/remediation.ts';

const proposal = {
  path: 'src/date-policy.ts',
  before: oldDeclaration,
  after: oldDeclaration.replace("= 'v1-only'", "= 'v1-and-v2-slash-iso'"),
};
function receipt() {
  return {
    schema_version: 1,
    session_id: 'test-only',
    exit_code: 0,
    exit_classification: 'success',
    outcome: { status: 'completed' },
    stop_reason: 'end_turn',
    final_text: JSON.stringify(proposal),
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
  };
}
test('strict proposal and fail-closed receipts', () => {
  expect(reviewReceipt(JSON.stringify(receipt())).proposal).toEqual(proposal);
  for (const extra of [
    { sandbox_degraded: true },
    { tools: { ...receipt().tools, calls: 1 } },
    { permissions: { ...receipt().permissions, auto_approved: 1 } },
    { approval_bypass: true },
    { mcp_degraded: [{ state: 'failed' }] },
    { final_text: 'Here is a proposal' },
    { final_text: JSON.stringify({ ...proposal, command: 'bad' }) },
  ])
    expect(() =>
      reviewReceipt(JSON.stringify({ ...receipt(), ...extra })),
    ).toThrow();
  expect(() =>
    proposalSchema.parse({ ...proposal, after: 'arbitrary code' }),
  ).toThrow();
});
test('v2 normalization preserves strict input and main rejection', () => {
  const batch = generateBatch(42, 0);
  const v2 = {
    ...batch,
    version: 2,
    date: batch.date.replaceAll('-', '/'),
    orders: batch.orders.map((order) => ({
      ...order,
      date: order.date.replaceAll('-', '/'),
    })),
  };
  expect(adaptInput(batch)).toEqual(batch);
  expect(adaptInput(v2, 'v1-and-v2-slash-iso')).toEqual(batch);
  for (const date of ['2025/02/29', '2025/13/01', '2025/1/01', 'bad'])
    expect(() => adaptInput({ ...v2, date }, 'v1-and-v2-slash-iso')).toThrow();
  const db = openWarehouse(':memory:');
  try {
    if (sourceDatePolicy === 'v1-only')
      expect(() => runBatch(db, v2)).toThrow();
    else runBatch(db, v2);
  } finally {
    db.close();
  }
});
test('independent candidate regression stays strict on accepted v2', async () => {
  if (sourceDatePolicy === 'v1-and-v2-slash-iso')
    await validateCandidate(process.cwd());
  else await expect(validateCandidate(process.cwd())).rejects.toThrow();
});
test('worker is disabled without an executable and never launches a subprocess', async () => {
  const db = openWarehouse(':memory:');
  try {
    const worker = new RemediationWorker(db, {
      root: process.cwd(),
      testProcess: async () => {
        throw new Error('must not run');
      },
    });
    expect(await worker.execute({ id: 1 } as never)).toBe('DISABLED');
  } finally {
    db.close();
  }
});

test('subprocess runner captures exit status and enforces its time and output limits', async () => {
  const run = (source: string, timeoutMs = 3000) =>
    boundedProcess({
      executable: process.execPath,
      args: ['-e', source],
      cwd: process.cwd(),
      env: process.env,
      timeoutMs,
    });
  await expect(
    run(
      "console.log('receipt'); console.error('diagnostic'); process.exitCode=3",
    ),
  ).resolves.toMatchObject({
    code: 3,
    stdout: 'receipt\n',
    stderr: 'diagnostic\n',
  });
  await expect(run('setInterval(()=>{},1000)', 100)).rejects.toThrow(
    'process timeout',
  );
  await expect(run("process.stdout.write('x'.repeat(200000))")).rejects.toThrow(
    'output bound exceeded',
  );
});

test.each([
  ['valid', 'AWAITING_REMOTE_CHECKS', 2],
  ['unexpected diff', 'ESCALATED', 0],
  ['suite failure', 'ESCALATED', 1],
  ['invalid receipt', 'ESCALATED', 0],
] as const)(
  'remediation boundary handles %s and deduplicates the attempt',
  async (fault, outcome, validators) => {
    const db = openWarehouse(':memory:');
    const executable = resolve('tirion-test-executable');
    let folder: string | undefined;
    let candidate: string | undefined;
    let tirionCalls = 0;
    const validationDirs: string[] = [];
    const runner: ProcessRunner = async ({
      executable: program,
      args,
      cwd,
    }) => {
      const ok = (stdout: string) => ({ code: 0, stdout, stderr: '' });
      if (program === 'git') {
        if (args[0] === 'rev-parse') return ok('a'.repeat(40));
        if (args[0] === 'worktree') {
          candidate = args[3]!;
          folder = dirname(candidate);
          const file = join(candidate, proposal.path);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, oldDeclaration + '\n');
          return ok('');
        }
        expect(cwd).toBe(candidate);
        if (args[0] === 'status')
          return ok(
            fault === 'unexpected diff'
              ? ' M unrelated.ts'
              : ` M ${proposal.path}`,
          );
        if (args[0] === 'diff')
          return ok(`-${proposal.before}\n+${proposal.after}`);
        throw new Error('Unexpected Git command');
      }
      if (program === executable) {
        tirionCalls++;
        expect(args).toContain('--no-subagents');
        expect(
          args.slice(
            args.indexOf('--deny-tool'),
            args.indexOf('--deny-tool') + 2,
          ),
        ).toEqual(['--deny-tool', '*']);
        expect(cwd).toBe(join(folder!, 'agent'));
        return ok(
          fault === 'invalid receipt' ? '{}' : JSON.stringify(receipt()),
        );
      }
      expect(program).toBe(process.execPath);
      validationDirs.push(cwd);
      expect(readFileSync(join(candidate!, proposal.path), 'utf8')).toBe(
        proposal.after + '\n',
      );
      return fault === 'suite failure'
        ? { code: 1, stdout: '', stderr: '' }
        : ok('');
    };
    try {
      const incident = await runScenario(
        new IncidentService(db),
        'repair-test',
        'date-mismatch',
        {
          dateFixture: 'legacy-v1-only',
        },
      );
      expect(incident).toBeDefined();
      const worker = new RemediationWorker(db, {
        root: process.cwd(),
        executable,
        testProcess: runner,
      });
      expect(await worker.execute(incident!)).toBe(outcome);
      expect(await worker.execute(incident!)).toBe(outcome);
      expect(tirionCalls).toBe(1);
      expect(validationDirs).toEqual(
        [candidate, process.cwd()].slice(0, validators),
      );
      expect(
        db.prepare('SELECT outcome FROM remediation_attempts').all(),
      ).toEqual([{ outcome }]);
    } finally {
      db.close();
      if (folder) rmSync(folder, { recursive: true, force: true });
    }
  },
);
