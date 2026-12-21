import { setTimeout as sleep } from 'node:timers/promises';
import { NightWatchScheduler } from './nightwatch-schedule.ts';
import { openWarehouse } from './warehouse.ts';
import { assertLiveModelReady } from './live-model.ts';

const usage =
  'Usage: nightwatch-cli.ts live <db> <intervalMs:1..10000> <epochs:1..10> | resume <db> <runId>';

async function main(): Promise<void> {
  const [mode, path, argument, count, ...extra] = process.argv.slice(2);
  if (!path || extra.length || !['live', 'resume'].includes(mode ?? ''))
    throw new Error('Invalid arguments');
  const intervalMs = Number(argument);
  const epochs = Number(count);
  if (
    mode === 'live' &&
    (!Number.isSafeInteger(intervalMs) ||
      intervalMs < 1 ||
      intervalMs > 10000 ||
      !Number.isSafeInteger(epochs) ||
      epochs < 1 ||
      epochs > 10)
  )
    throw new Error('Invalid bounds');
  if (
    mode === 'resume' &&
    (!argument || argument.length > 120 || count !== undefined)
  )
    throw new Error('Invalid run identity');
  try {
    await assertLiveModelReady();
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Live model unavailable.',
    );
    process.exitCode = 2;
    return;
  }
  const db = openWarehouse(path);
  try {
    const scheduler = new NightWatchScheduler(db);
    if (mode === 'resume') {
      await scheduler.resume(argument!);
      console.log('Workflow resumed; inspect stored receipts for its outcome.');
      return;
    }
    for (let completed = 0; completed < epochs;) {
      const runId = await scheduler.tick(intervalMs);
      if (runId) {
        completed++;
        console.log(JSON.stringify({ runId, completed, epochs }));
      }
      if (completed < epochs) await sleep(intervalMs);
    }
  } finally {
    db.close();
  }
}

main().catch(() => {
  console.error(`NightWatch stopped; inspect local durable receipts. ${usage}`);
  process.exitCode = 1;
});
