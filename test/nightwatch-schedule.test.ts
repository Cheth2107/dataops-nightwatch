import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { ModelProvider } from '@future-agi/omega-core';
import { NightWatch } from '../src/nightwatch.ts';
import { NightWatchScheduler } from '../src/nightwatch-schedule.ts';
import { openWarehouse } from '../src/warehouse.ts';

test('subsecond epochs stay unique, rotate real failures and load consecutive cohorts', async () => {
  const db = openWarehouse(':memory:');
  const calls: string[] = [];
  const scheduler = new NightWatchScheduler(
    db,
    {
      execute: async (runId, incident) => {
        expect(incident.runId).toBe(runId);
        calls.push(runId);
        return 'ESCALATED';
      },
      resume: async () => 'ESCALATED',
    },
    { dateFixture: 'legacy-v1-only' },
  );
  try {
    const first = await scheduler.tick(1, '2026-01-01T00:00:00.000Z');
    expect(await scheduler.tick(1, '2026-01-01T00:00:00.000Z')).toBeUndefined();
    const second = await scheduler.tick(1, '2026-01-01T00:00:00.001Z');
    expect(first).not.toBe(second);
    expect(calls).toHaveLength(2);
    expect(
      db.prepare('SELECT ordinal FROM raw_batches ORDER BY ordinal').all(),
    ).toEqual([{ ordinal: 0 }, { ordinal: 1 }]);
    expect(
      db.prepare('SELECT delivery_id FROM incidents ORDER BY id').all(),
    ).toEqual([
      { delivery_id: 'date-mismatch' },
      { delivery_id: 'invalid-numeric' },
    ]);
  } finally {
    db.close();
  }
});

test('reopen resumes incomplete checkpoint before allocating a new epoch without double cohort', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-schedule-'));
  const path = join(folder, 'state.sqlite');
  let db = openWarehouse(path);
  let calls = 0;
  const provider: ModelProvider = {
    id: 'test-schedule',
    supports: ['text'],
    generate: async () => {
      calls++;
      return {
        content: JSON.stringify({
          assessment: 'review',
          recommendation: 'escalate',
          diagnosis: {
            rootCause: 'Source contract mismatch',
            confidence: 'medium',
            evidenceAttempts: [1],
            affectedComponent: 'source validation',
            risk: 'medium',
            humanReview: true,
          },
        }),
      };
    },
  };
  try {
    const watch = new NightWatch(db, { testProvider: provider });
    const paused = new NightWatchScheduler(
      db,
      {
        execute: (runId, incident) =>
          watch.execute(runId, incident, { pauseAfter: 'Diagnostic' }),
        resume: (runId) => watch.resume(runId),
      },
      { dateFixture: 'legacy-v1-only' },
    );
    expect(await paused.tick(1000, '2026-01-01T00:00:00Z')).toBeUndefined();
    expect(calls).toBe(2);
    const original = db
      .prepare('SELECT run_id FROM nightwatch_schedule_epochs')
      .get()!['run_id'];
    db.close();
    db = openWarehouse(path);
    const scheduler = new NightWatchScheduler(
      db,
      new NightWatch(db, { testProvider: provider }),
      { dateFixture: 'legacy-v1-only' },
    );
    expect(await scheduler.tick(1000, '2026-01-01T00:01:00Z')).toBe(original);
    expect(calls).toBe(5);
    expect(
      db.prepare('SELECT * FROM nightwatch_schedule_epochs').all(),
    ).toHaveLength(1);
    expect(db.prepare('SELECT * FROM raw_batches').all()).toHaveLength(1);
    expect(db.prepare('SELECT * FROM incident_attempts').all()).toHaveLength(1);
    expect(await scheduler.resume(String(original))).toBe('ESCALATED');
    expect(calls).toBe(5);
    expect(await scheduler.tick(1000, '2026-01-01T00:01:00Z')).not.toBe(
      original,
    );
    expect(db.prepare('SELECT * FROM raw_batches').all()).toHaveLength(2);
  } finally {
    db.close();
    rmSync(folder, { recursive: true });
  }
});
