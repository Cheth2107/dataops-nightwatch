import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { IncidentService } from '../src/incidents.ts';
import { runScenario, scenarios, v2BatchSchema } from '../src/scenarios.ts';
import { generateBatch } from '../src/synthetic.ts';
import { openWarehouse } from '../src/warehouse.ts';

const databases: ReturnType<typeof openWarehouse>[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
});
function setup(path = ':memory:') {
  const db = openWarehouse(path);
  databases.push(db);
  return { db, service: new IncidentService(db) };
}

test.each(scenarios)(
  '%s records genuine failure, audit, disposition and idempotent replay',
  async (scenario) => {
    const { db, service } = setup();
    const waits: number[] = [];
    const incident = await runScenario(service, 'test', scenario, {
      dateFixture: 'legacy-v1-only',
      sleep: async (ms) => {
        waits.push(ms);
      },
    });
    expect(incident).toMatchObject({
      runId: 'test',
      deliveryId: scenario,
      status: scenario === 'source-unavailable' ? 'RESOLVED' : 'OPEN',
      outcome: scenario === 'source-unavailable' ? 'RECOVERED' : 'REJECTED',
      attempts: scenario === 'source-unavailable' ? 2 : 1,
    });
    expect(await runScenario(service, 'test', scenario)).toEqual(incident);
    const evidence = db
      .prepare('SELECT * FROM incident_attempts ORDER BY id')
      .all();
    expect(evidence).toHaveLength(incident!.attempts);
    expect(evidence[0]?.['outcome']).toBe('FAILED');
    expect(evidence[0]?.['error_code']).toBeTruthy();
    expect(String(evidence[0]?.['timestamp_utc'])).toMatch(
      /^\d{4}-\d{2}-\d{2}T.*Z$/,
    );
    const stored = db.prepare('SELECT * FROM incidents').get()!;
    const disposition =
      scenario === 'configuration-path'
        ? 'config'
        : scenario === 'source-unavailable'
          ? 'transient'
          : ['date-mismatch', 'transformation-defect'].includes(scenario)
            ? 'code'
            : 'source-data';
    expect(stored['disposition']).toBe(disposition);
    if (!['configuration-path', 'source-unavailable'].includes(scenario)) {
      expect(evidence[0]?.['audit_attempt']).toBeTypeOf('number');
      expect(JSON.parse(String(evidence[0]?.['evidence']))).toMatchObject({
        audit: { batchId: 's42:b0', inputCount: 0, outputCount: 0 },
      });
    }
    if (scenario === 'transformation-defect')
      expect(evidence[0]?.['pipeline']).toBe('daily_sales');
    expect(waits).toEqual(scenario === 'source-unavailable' ? [1] : []);
  },
);

test('concurrent requests for the same delivery share one execution', async () => {
  const { db, service } = setup();
  const [first, second] = await Promise.all([
    runScenario(service, 'concurrent', 'duplicates'),
    runScenario(service, 'concurrent', 'duplicates'),
  ]);
  expect(second).toEqual(first);
  expect(first?.attempts).toBe(1);
  expect(db.prepare('SELECT id FROM incident_attempts').all()).toHaveLength(1);
});

test('bounded exponential retry exhausts once; later clean delivery is independent', async () => {
  const { db, service } = setup();
  const waits: number[] = [];
  const incident = await runScenario(service, 'outage', 'source-unavailable', {
    recoverSource: false,
    sleep: async (ms) => {
      waits.push(ms);
    },
  });
  expect(incident).toMatchObject({ status: 'OPEN', attempts: 3 });
  expect(waits).toEqual([1, 2]);
  expect(
    await runScenario(service, 'later-arrival', 'source-unavailable'),
  ).toMatchObject({ status: 'RESOLVED', attempts: 2 });
  expect(db.prepare('SELECT count(*) AS n FROM incidents').get()?.['n']).toBe(
    2,
  );
});

test('persistence survives reopen; successful deliveries also deduplicate', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-incidents-'));
  folders.push(folder);
  const path = join(folder, 'incidents.sqlite');
  const first = openWarehouse(path);
  const original = await runScenario(
    new IncidentService(first),
    'persist',
    'duplicates',
  );
  first.close();
  const { service } = setup(path);
  expect(await runScenario(service, 'persist', 'duplicates')).toEqual(original);
  let calls = 0;
  const delivery = {
    runId: 'ok',
    deliveryId: 'batch',
    execute: () => {
      calls++;
    },
    failure: () => ({ disposition: 'code' as const, pipeline: 'test' }),
  };
  expect(await service.deliver(delivery)).toBeUndefined();
  expect(await service.deliver(delivery)).toBeUndefined();
  expect(calls).toBe(1);
});

test('untrusted errors never persist messages, paths or source values and are not retried', async () => {
  const { db, service } = setup();
  let calls = 0;
  await service.deliver({
    runId: 'safe',
    deliveryId: 'bad',
    execute: () => {
      calls++;
      throw new Error('secret /private/path customer-value');
    },
    failure: () => ({ disposition: 'transient', pipeline: 'source' }),
  });
  expect(calls).toBe(1);
  expect(
    JSON.stringify(db.prepare('SELECT * FROM incident_attempts').all()),
  ).not.toContain('secret');
});

test('v2 permits only real slash calendar dates; v1 remains unchanged', () => {
  const batch = generateBatch(42, 0);
  const input = {
    ...batch,
    version: 2,
    date: '2025/01/01',
    orders: batch.orders.map((order) => ({ ...order, date: '2025/01/01' })),
  };
  expect(v2BatchSchema.safeParse(input).success).toBe(true);
  for (const date of ['2025/02/29', '2025/1/01', '2025-01-01'])
    expect(v2BatchSchema.safeParse({ ...input, date }).success).toBe(false);
});
