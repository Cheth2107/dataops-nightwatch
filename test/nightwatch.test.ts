import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { ModelProvider } from '@future-agi/omega-core';
import {
  NightWatch,
  handoffSchema,
  remediationPolicy,
  specialists,
} from '../src/nightwatch.ts';
import { IncidentService } from '../src/incidents.ts';
import { runScenario } from '../src/scenarios.ts';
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
  return db;
}
/** Deterministic scripted model ONLY; the actual Omega runtime and workflow execute. */
function scripted(outputs: string[] = []) {
  let calls = 0;
  const requests: string[] = [];
  const provider: ModelProvider = {
    id: 'test-scripted',
    supports: ['text'],
    generate: async (request) => {
      expect(request.maxOutputTokens).toBe(180);
      calls++;
      requests.push(JSON.stringify(request.messages));
      return {
        content:
          outputs.shift() ??
          JSON.stringify({
            assessment: 'review',
            recommendation: 'resolved',
            summary: `Scripted evidence decision ${calls}`,
            diagnosis: {
              rootCause: 'Synthetic rejection',
              confidence: 'low',
              evidenceAttempts: [1],
              affectedComponent: 'warehouse',
              risk: 'low',
              humanReview: true,
            },
          }),
      };
    },
  };
  return { provider, calls: () => calls, requests };
}

test('real duplicate failure traverses all five actual Omega agents; policy overrides unsafe resolution; no double work', async () => {
  const db = setup();
  const incident = (await runScenario(
    new IncidentService(db),
    'real',
    'duplicates',
  ))!;
  const model = scripted();
  const watch = new NightWatch(db, { testProvider: model.provider });
  expect(
    await Promise.all([
      watch.execute('real', incident),
      watch.execute('real', incident),
    ]),
  ).toEqual(['ESCALATED', 'ESCALATED']);
  expect(model.calls()).toBe(5);
  expect(model.requests[1]).toContain('Scripted evidence decision 1');
  expect(model.requests[2]).toContain('Scripted evidence decision 2');
  const handoffs = db
    .prepare('SELECT payload FROM nw_handoffs ORDER BY sequence')
    .all()
    .map((row) => handoffSchema.parse(JSON.parse(String(row['payload']))));
  expect([...new Set(handoffs.map((item) => item.agent))]).toEqual(specialists);
  expect(handoffs.at(-1)).toMatchObject({
    state: 'ESCALATED',
    incident: incident.id,
    next: null,
  });
  expect(
    handoffs.every((item) =>
      item.evidence.includes('policy:quarantine-escalate'),
    ),
  ).toBe(true);
  expect(
    await new NightWatch(db, { testProvider: model.provider }).resume('real'),
  ).toBe('ESCALATED');
  expect(model.calls()).toBe(5);
  expect(
    db.prepare('SELECT * FROM nw_checkpoints').all().length,
  ).toBeGreaterThan(4);
  expect(() => db.exec("UPDATE nw_handoffs SET state='RESOLVED'")).toThrow(
    'append only',
  );
});

test('file-backed resume uses last real Omega checkpoint, not a reconstructed stage; no repeated agent work', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-workflow-'));
  folders.push(folder);
  const path = join(folder, 'state.sqlite');
  const first = openWarehouse(path);
  const incident = (await runScenario(
    new IncidentService(first),
    'resume',
    'date-mismatch',
    { dateFixture: 'legacy-v1-only' },
  ))!;
  const model = scripted();
  expect(
    await new NightWatch(first, { testProvider: model.provider }).execute(
      'resume',
      incident,
      { pauseAfter: 'Diagnostic' },
    ),
  ).toBe('WAITING');
  expect(model.calls()).toBe(2);
  first.close();
  const db = setup(path);
  expect(
    await new NightWatch(db, { testProvider: model.provider }).resume('resume'),
  ).toBe('ESCALATED');
  expect(model.calls()).toBe(5);
  expect(
    db.prepare("SELECT * FROM nw_handoffs WHERE agent='Diagnostic'").all(),
  ).toHaveLength(1);
  expect(remediationPolicy(incident)).toBe('await-integration');
});

test.each([
  'not JSON',
  '{}',
  '{"assessment":"review","recommendation":"execute-code"}',
  'null',
])(
  'malformed model response %s fails closed without retry or false recovery',
  async (output) => {
    const db = setup();
    const incident = (await runScenario(
      new IncidentService(db),
      'invalid',
      'missing-values',
    ))!;
    const model = scripted([output]);
    const watch = new NightWatch(db, { testProvider: model.provider });
    expect(await watch.execute('invalid', incident)).toBe('ESCALATED');
    expect(await watch.resume('invalid')).toBe('ESCALATED');
    expect(model.calls()).toBe(1);
    expect(
      db
        .prepare("SELECT * FROM nw_handoffs WHERE state='VALIDATION_FAILED'")
        .all(),
    ).toHaveLength(1);
    expect(
      db.prepare("SELECT * FROM nw_handoffs WHERE state='RESOLVED'").all(),
    ).toHaveLength(0);
  },
);

test('only genuinely recovered transient resolves; exhausted transient and configuration escalate', async () => {
  const db = setup();
  const service = new IncidentService(db);
  for (const scenario of [
    'source-unavailable',
    'configuration-path',
  ] as const) {
    const incident = (await runScenario(service, scenario, scenario))!;
    const model = scripted();
    expect(
      await new NightWatch(db, { testProvider: model.provider }).execute(
        scenario,
        incident,
      ),
    ).toBe(scenario === 'source-unavailable' ? 'RESOLVED' : 'ESCALATED');
    expect(model.calls()).toBe(5);
  }
  const exhausted = (await runScenario(
    service,
    'exhausted',
    'source-unavailable',
    { recoverSource: false },
  ))!;
  expect(remediationPolicy(exhausted)).toBe('escalate');
});

test('database-scoped model budget stops new calls without discarding the incident', async () => {
  const db = setup();
  const incident = (await runScenario(
    new IncidentService(db),
    'budget-test',
    'duplicates',
  ))!;
  const model = scripted();
  const watch = new NightWatch(db, {
    testProvider: model.provider,
    maxModelCalls: 2,
  });
  expect(await watch.execute('budget-test', incident)).toBe('ESCALATED');
  expect(model.calls()).toBe(2);
  expect(db.prepare('SELECT status FROM nw_model_calls').all()).toEqual([
    { status: 'COMPLETED' },
    { status: 'COMPLETED' },
  ]);
  expect(new IncidentService(db).get('budget-test', 'duplicates')).toEqual(
    incident,
  );
});
