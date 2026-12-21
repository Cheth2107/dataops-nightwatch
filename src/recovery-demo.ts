import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { IncidentService } from './incidents.ts';
import { NightWatch } from './nightwatch.ts';
import { runScenario } from './scenarios.ts';
import { developmentProvider } from './scripted-provider.ts';
import { generateBatch } from './synthetic.ts';
import { openWarehouse, runBatch } from './warehouse.ts';
import { assertLiveModelReady, localTimeouts } from './live-model.ts';

const runId = 'recovery-demo';
const marker = z.object({
  status: z.enum(['WAITING', 'ESCALATED', 'RESOLVED']),
  timestamp: z.iso.datetime(),
});

async function runChild(
  phase: 'pause' | 'resume',
  path: string,
  testOnly: boolean,
) {
  const db = openWarehouse(path);
  try {
    const watch = new NightWatch(
      db,
      testOnly ? { testProvider: developmentProvider } : {},
    );
    if (phase === 'resume') {
      const status = await watch.resume(runId);
      console.log(
        JSON.stringify({ status, timestamp: new Date().toISOString() }),
      );
      return;
    }

    runBatch(db, generateBatch(61, 0));
    const incident = await runScenario(
      new IncidentService(db),
      runId,
      'duplicates',
    );
    if (!incident) throw new Error('Expected a persisted duplicate incident');
    const status = await watch.execute(runId, incident, {
      pauseAfter: 'Diagnostic',
    });
    console.log(
      JSON.stringify({ status, timestamp: new Date().toISOString() }),
    );
    if (status === 'WAITING') {
      await sleep(120_000);
      throw new Error('Recovery controller did not terminate paused child');
    }
  } finally {
    db.close();
  }
}

export async function runRecoveryPhase(
  phase: 'pause' | 'resume',
  path: string,
  testOnly: boolean,
  deadline: number,
) {
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(import.meta.url),
      'child',
      phase,
      path,
      testOnly ? 'test' : 'live',
    ],
    { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
  );
  const exit = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  const timeout = setTimeout(() => child.kill('SIGKILL'), deadline);
  try {
    const first = await lines[Symbol.asyncIterator]().next();
    if (first.done) {
      await exit;
      throw new Error('Recovery child exited before returning a receipt');
    }
    const receipt = marker.safeParse(JSON.parse(first.value));
    if (!receipt.success) throw new Error('Invalid recovery child receipt');
    let stop: string | null = null;
    if (phase === 'pause') {
      if (receipt.data.status !== 'WAITING')
        throw new Error('Diagnostic checkpoint was not reached');
      stop = new Date().toISOString();
      if (!child.kill('SIGKILL')) throw new Error('Failed to stop the child');
    }
    const [exitCode, signal] = await exit;
    if (phase === 'resume' && exitCode !== 0)
      throw new Error('Resume child failed');
    if (phase === 'pause' && exitCode === 0)
      throw new Error('Paused child exited without interruption');
    return { ...receipt.data, stop, exitCode, signal };
  } finally {
    clearTimeout(timeout);
    lines.close();
    if (child.exitCode === null && child.signalCode === null)
      child.kill('SIGKILL');
  }
}

function snapshot(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tally = (sql: string) =>
      Number(db.prepare(sql).get()?.['total'] ?? 0);
    return {
      diagnosis: tally(
        "SELECT count(*) AS total FROM nw_handoffs WHERE agent='Diagnostic'",
      ),
      decisions: tally(
        "SELECT count(*) AS total FROM nw_handoffs WHERE json_extract(payload,'$.decision') IS NOT NULL",
      ),
      rawBatches: tally('SELECT count(*) AS total FROM raw_batches'),
      incidentAttempts: tally(
        'SELECT count(*) AS total FROM incident_attempts',
      ),
      checkpoint: db
        .prepare(
          'SELECT checkpoint_id, time FROM nw_checkpoints ORDER BY sequence DESC LIMIT 1',
        )
        .get(),
    };
  } finally {
    db.close();
  }
}

async function main() {
  const [mode, phase, path, provider] = process.argv.slice(2);
  if (mode === 'child' && (phase === 'pause' || phase === 'resume') && path) {
    await runChild(phase, path, provider === 'test');
    return;
  }
  if (mode !== undefined && mode !== '--scripted')
    throw new Error(
      'Use --scripted for a test-only model or no arguments for live mode',
    );
  const result = await runRecoveryDemo(mode === '--scripted');
  console.log(JSON.stringify(result));
  if (!result.verified) process.exitCode = 1;
}

export async function runRecoveryDemo(
  testOnly: boolean,
  runsDirectory = 'runs',
) {
  const model = testOnly ? undefined : await assertLiveModelReady();
  const deadline =
    model?.kind === 'ollama' ? localTimeouts.workflow + 15_000 : 115_000;
  mkdirSync(runsDirectory, { recursive: true });
  const folder = mkdtempSync(join(runsDirectory, 'recovery-'));
  const database = join(folder, 'nightwatch.sqlite');
  const interrupted = await runRecoveryPhase(
    'pause',
    database,
    testOnly,
    deadline,
  );
  const before = snapshot(database);
  const resumed = await runRecoveryPhase(
    'resume',
    database,
    testOnly,
    deadline,
  );
  const after = snapshot(database);
  const verified =
    before.diagnosis === 1 &&
    before.decisions === 2 &&
    after.diagnosis === 1 &&
    after.decisions === 5 &&
    before.rawBatches === after.rawBatches &&
    before.incidentAttempts === after.incidentAttempts &&
    Boolean(before.checkpoint && after.checkpoint) &&
    resumed.status === 'ESCALATED';
  const evidence = {
    runId,
    provider: model ? `live-${model.kind}` : 'scripted-development-test',
    ...(model ? { model: model.model } : {}),
    interrupted,
    before,
    resumed,
    after,
    verified,
  };
  writeFileSync(
    join(folder, 'recovery-evidence.json'),
    JSON.stringify(evidence, null, 2),
  );
  return { folder, verified };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : 'Recovery demonstration failed',
    );
    process.exitCode = 1;
  });
