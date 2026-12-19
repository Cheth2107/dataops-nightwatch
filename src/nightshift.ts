import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { reviewConfiguration, reviewPending } from './github-review-cli.ts';
import {
  collectMorningReport,
  reportHtml,
  reportMarkdown,
} from './morning-report.ts';
import { NightWatch } from './nightwatch.ts';
import { NightWatchScheduler } from './nightwatch-schedule.ts';
import { makeRunLogger, verifyRunLog } from './run-evidence.ts';
import { developmentProvider } from './scripted-provider.ts';
import { openWarehouse } from './warehouse.ts';

const { values } = parseArgs({
  options: {
    'duration-hours': { type: 'string', default: '6' },
    'interval-minutes': { type: 'string', default: '10' },
    'max-model-calls': { type: 'string' },
    'publish-drafts': { type: 'boolean' },
    'smoke-seconds': { type: 'string' },
    verify: { type: 'string' },
  },
});

async function run() {
  if (values.verify) {
    console.log(
      JSON.stringify(
        verifyRunLog(readFileSync(values.verify, 'utf8')),
        null,
        2,
      ),
    );
    return;
  }
  const development = values['smoke-seconds'] !== undefined;
  const durationMs = development
    ? z.coerce.number().int().min(2).max(30).parse(values['smoke-seconds']) *
      1000
    : z.coerce.number().int().min(6).max(24).parse(values['duration-hours']) *
      3_600_000;
  const intervalMs = development
    ? 800
    : z.coerce.number().int().min(5).max(15).parse(values['interval-minutes']) *
      60_000;
  const maxModelCalls = z.coerce
    .number()
    .int()
    .min(1)
    .max(2000)
    .parse(
      values['max-model-calls'] ?? (Math.ceil(durationMs / intervalMs) + 1) * 5,
    );
  if (!development && !process.env['OPENAI_API_KEY']?.trim())
    throw new Error('Configure OPENAI_API_KEY before starting a live shift');
  if (values['publish-drafts']) {
    if (development)
      throw new Error('Development smoke mode cannot publish drafts.');
    reviewConfiguration('');
  }

  const id = randomUUID();
  const mode = development ? 'development-smoke' : 'live';
  const folder = join('runs', `${mode}-${id}`);
  mkdirSync(folder, { recursive: true });
  const database = join(folder, 'nightwatch.sqlite');
  const db = openWarehouse(database);
  const logger = makeRunLogger(folder, id);
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  const started = logger.record('session.started', {
    mode,
    requestedMs: durationMs,
    intervalMs,
    maxAgentCallsPerEpoch: 5,
    maxModelCalls,
  });
  console.log(JSON.stringify({ sessionId: id, folder, database, mode }));

  let latestHandoff = 0;
  let completed = 0;
  try {
    const watch = new NightWatch(
      db,
      development
        ? {
            testProvider: developmentProvider,
            remediation: async () => 'DISABLED',
            maxModelCalls,
          }
        : { maxModelCalls },
    );
    const scheduler = new NightWatchScheduler(db, watch);
    while (!stop.signal.aborted && logger.elapsed() < durationMs) {
      const runId = await scheduler.tick(intervalMs);
      if (runId) {
        completed++;
        const checkpoint = db
          .prepare(
            'SELECT checkpoint_id FROM nw_checkpoints WHERE run=? ORDER BY sequence DESC LIMIT 1',
          )
          .get(runId)?.['checkpoint_id'];
        const handoffs = db
          .prepare(
            'SELECT sequence,agent,state,payload FROM nw_handoffs WHERE sequence>? ORDER BY sequence',
          )
          .all(latestHandoff);
        for (const item of handoffs) {
          latestHandoff = Number(item['sequence']);
          const payload = JSON.parse(String(item['payload'])) as {
            incident?: number;
            previous?: string;
            next?: string;
            attempt?: number;
          };
          logger.record('agent.handoff', {
            runId,
            checkpoint,
            agent: item['agent'],
            state: item['state'],
            ...payload,
          });
        }
        logger.record('epoch.completed', { runId, checkpoint, completed });
        if (values['publish-drafts']) {
          for (const result of await reviewPending(db))
            logger.record('github.review', { runId, ...result });
        }
      } else {
        logger.record('session.heartbeat');
      }
      const remaining = durationMs - logger.elapsed();
      if (remaining > 0 && !stop.signal.aborted) {
        try {
          await sleep(Math.min(remaining, intervalMs, 60_000), undefined, {
            signal: stop.signal,
          });
        } catch (error) {
          if (!stop.signal.aborted) throw error;
        }
      }
    }
    const ended = logger.record(
      stop.signal.aborted ? 'session.interrupted' : 'session.finished',
      {
        completed,
      },
    );
    const session = {
      id,
      mode,
      startedAt: started.timestamp,
      endedAt: ended.timestamp,
      elapsedMs: ended.elapsedMs,
      completedEpochs: completed,
      interrupted: stop.signal.aborted,
    };
    const report = collectMorningReport(db, session);
    writeFileSync(
      join(folder, 'morning-report.json'),
      JSON.stringify(report, null, 2),
    );
    writeFileSync(join(folder, 'morning-report.md'), reportMarkdown(report));
    writeFileSync(join(folder, 'morning-report.html'), reportHtml(report));
    if (stop.signal.aborted) process.exitCode = 130;
  } catch (error) {
    logger.record('session.failed');
    throw error;
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    db.close();
  }
}

run().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'NightWatch session failed',
  );
  process.exitCode = 1;
});
