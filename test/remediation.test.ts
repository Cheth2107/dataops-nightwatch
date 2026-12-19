import { expect, test } from 'vitest';
import { adaptInput } from '../src/input-adapter.ts';
import { generateBatch } from '../src/synthetic.ts';
import {
  proposalSchema,
  reviewReceipt,
  oldDeclaration,
  RemediationWorker,
} from '../src/remediation.ts';
import { openWarehouse, runBatch } from '../src/warehouse.ts';
import { sourceDatePolicy } from '../src/date-policy.ts';
import { validateCandidate } from '../src/candidate-validator.ts';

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
