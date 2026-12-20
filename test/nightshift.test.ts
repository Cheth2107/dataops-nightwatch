import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { runNightshift } from '../src/nightshift.ts';
import { verifyRunLog } from '../src/run-evidence.ts';
import { saveShiftSettings } from '../src/shift-settings.ts';

test('smoke runner applies saved scenario and retry settings and exports verifiable receipts', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-shift-test-'));
  try {
    const settingsFile = join(folder, 'settings.sqlite');
    saveShiftSettings(settingsFile, {
      durationHours: 8,
      intervalMinutes: 12,
      retryLimit: 0,
      scenarios: ['source-unavailable'],
    });
    expect(
      await runNightshift(['--smoke-seconds', '2'], {
        runsDirectory: folder,
        settingsFile,
      }),
    ).toBe(0);
    const run = join(
      folder,
      readdirSync(folder).find((name) =>
        name.startsWith('development-smoke-'),
      )!,
    );
    const events = join(run, 'events.jsonl');
    expect(verifyRunLog(readFileSync(events, 'utf8'))).toMatchObject({
      mode: 'development-smoke',
      qualifyingDuration: false,
    });
    const report = JSON.parse(
      readFileSync(join(run, 'morning-report.json'), 'utf8'),
    );
    expect(report.session.completedEpochs).toBeGreaterThan(0);
    expect(report.incidents).toHaveLength(report.session.completedEpochs);
    for (const incident of report.incidents) {
      expect(incident).toMatchObject({
        category: 'source-unavailable',
        attempts: 1,
        status: 'OPEN',
      });
    }
    expect(readFileSync(join(run, 'morning-report.html'), 'utf8')).toContain(
      'Pending PR approvals',
    );
    expect(await runNightshift(['--verify', events])).toBe(0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('pre-cancelled runs record interruption and reject unsupported execution modes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-cancel-test-'));
  const options = {
    runsDirectory: folder,
    signal: AbortSignal.abort(),
    settingsFile: join(folder, 'settings.sqlite'),
  };
  vi.stubEnv('OPENAI_API_KEY', '');
  try {
    await expect(runNightshift([], options)).rejects.toThrow('OPENAI_API_KEY');
    await expect(
      runNightshift(['--smoke-seconds', '2', '--publish-drafts'], options),
    ).rejects.toThrow('cannot publish');
    expect(readdirSync(folder)).toEqual([]);
    expect(await runNightshift(['--smoke-seconds', '2'], options)).toBe(130);
    const events = readFileSync(
      join(folder, readdirSync(folder)[0]!, 'events.jsonl'),
      'utf8',
    );
    expect(events).toContain('session.interrupted');
    expect(() => verifyRunLog(events)).toThrow('successful completion');
  } finally {
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true, force: true });
  }
});
