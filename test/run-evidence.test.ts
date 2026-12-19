import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { makeRunLogger, verifyRunLog } from '../src/run-evidence.ts';

test('verifies real development receipts and rejects inconsistent or duplicate events', () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-log-test-'));
  try {
    const log = makeRunLogger(folder, 'development-test');
    log.record('session.started', {
      mode: 'development-smoke',
      requestedMs: 2000,
      intervalMs: 800,
    });
    log.record('epoch.completed', { runId: 'epoch-1' });
    log.record('session.finished');
    const source = readFileSync(join(folder, 'events.jsonl'), 'utf8');
    expect(verifyRunLog(source)).toMatchObject({
      completedEpochs: 1,
      mode: 'development-smoke',
      qualifyingDuration: false,
    });
    expect(readFileSync(join(folder, 'nightshift.log'), 'utf8')).toContain(
      'epoch.completed',
    );
    const events = source
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const duplicate = [
      ...events.slice(0, 2),
      { ...events[1], sequence: 3 },
      { ...events[2], sequence: 4 },
    ];
    expect(() =>
      verifyRunLog(duplicate.map((event) => JSON.stringify(event)).join('\n')),
    ).toThrow('appears twice');
    events[1].sequence = 77;
    expect(() =>
      verifyRunLog(events.map((event) => JSON.stringify(event)).join('\n')),
    ).toThrow('ordering');
    expect(() =>
      verifyRunLog(source.replace('session.finished', 'session.interrupted')),
    ).toThrow('successful completion');
  } finally {
    rmSync(folder, { recursive: true });
  }
});
