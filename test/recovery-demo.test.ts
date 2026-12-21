import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { runRecoveryDemo, runRecoveryPhase } from '../src/recovery-demo.ts';

test('the recovery controller stops a child and resumes with the same durable work', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-recovery-test-'));
  try {
    const result = await runRecoveryDemo(true, folder);
    expect(result.verified).toBe(true);
    const evidence = JSON.parse(
      readFileSync(join(result.folder, 'recovery-evidence.json'), 'utf8'),
    );
    expect(evidence).toMatchObject({
      provider: 'scripted-development-test',
      interrupted: { status: 'WAITING', signal: 'SIGKILL' },
      before: {
        decisions: 2,
        diagnosis: 1,
        incidentAttempts: 1,
        rawBatches: 1,
      },
      after: { decisions: 5, diagnosis: 1, incidentAttempts: 1, rawBatches: 1 },
    });
  } finally {
    rmSync(folder, { recursive: true });
  }
}, 15_000);

test('the recovery controller rejects a child that exits without a checkpoint receipt', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-recovery-error-'));
  try {
    const unavailableDatabase = join(folder, 'missing', 'nightwatch.sqlite');
    await expect(
      runRecoveryPhase('pause', unavailableDatabase, true, 5_000),
    ).rejects.toThrow('Recovery child exited before returning a receipt');
  } finally {
    rmSync(folder, { recursive: true });
  }
});
