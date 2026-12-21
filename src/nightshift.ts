import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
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
import { readShiftSettings } from './shift-settings.ts';
import { assertLiveModelReady, liveModelConfiguration } from './live-model.ts';
import { readSonarQuality, saveSonarAssessment } from './sonar-quality.ts';
import { openWarehouse } from './warehouse.ts';

export async function runNightshift(
  args: string[],
  {
    runsDirectory = 'runs',
    signal,
    settingsFile,
  }: {
    runsDirectory?: string;
    signal?: AbortSignal;
    settingsFile?: string;
  } = {},
): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      'duration-hours': { type: 'string' },
      'interval-minutes': { type: 'string' },
      'max-model-calls': { type: 'string' },
      'publish-drafts': { type: 'boolean' },
      'sonar-revision': { type: 'string' },
      'smoke-seconds': { type: 'string' },
      trial: { type: 'boolean' },
      verify: { type: 'string' },
    },
  });
  if (values.verify) {
    console.log(
      JSON.stringify(
        verifyRunLog(readFileSync(values.verify, 'utf8')),
        null,
        2,
      ),
    );
    return 0;
  }
  const settings = readShiftSettings(settingsFile);
  const development = values['smoke-seconds'] !== undefined;
  const trial = values.trial === true;
  if (trial && (development || values['duration-hours'] !== undefined))
    throw new Error(
      'Trial mode runs for 30 minutes and sets its own duration.',
    );
  if (values['publish-drafts'] && (development || trial))
    throw new Error('Development smoke and trial modes cannot publish drafts.');
  const durationMs = development
    ? z.coerce.number().int().min(2).max(30).parse(values['smoke-seconds']) *
      1000
    : trial
      ? 30 * 60_000
      : z.coerce
          .number()
          .int()
          .min(6)
          .max(24)
          .parse(values['duration-hours'] ?? settings.durationHours) *
        3_600_000;
  const intervalMs = development
    ? 800
    : z.coerce
        .number()
        .int()
        .min(5)
        .max(15)
        .parse(values['interval-minutes'] ?? settings.intervalMinutes) * 60_000;
  const maxModelCalls = z.coerce
    .number()
    .int()
    .min(1)
    .max(2000)
    .parse(
      values['max-model-calls'] ?? (Math.ceil(durationMs / intervalMs) + 1) * 5,
    );
  const configuration = development ? undefined : liveModelConfiguration();
  if (trial && configuration?.kind !== 'ollama')
    throw new Error('Trial mode requires a local Ollama model.');
  const model = configuration
    ? (await assertLiveModelReady(configuration)).model
    : developmentProvider.id;
  if (values['publish-drafts']) reviewConfiguration('');
  const sonarRevision = values['sonar-revision'];
  const sonarProject = process.env['SONAR_PROJECT_KEY'];
  const sonarOrigin = process.env['SONAR_HOST_URL'];
  const sonarToken = process.env['SONAR_READ_TOKEN'];
  if (
    sonarRevision &&
    (development ||
      trial ||
      !sonarProject ||
      !/^[a-f0-9]{40}$/.test(sonarRevision))
  )
    throw new Error(
      'Sonar report collection requires a live shift, SONAR_PROJECT_KEY, and a full commit SHA.',
    );

  const id = randomUUID();
  const mode = development
    ? 'development-smoke'
    : trial
      ? 'live-trial'
      : 'live';
  const folder = join(runsDirectory, `${mode}-${id}`);
  mkdirSync(folder, { recursive: true });
  const database = join(folder, 'nightwatch.sqlite');
  const db = openWarehouse(database);
  const logger = makeRunLogger(folder, id);
  const stop = signal ?? new AbortController().signal;
  const started = logger.record('session.started', {
    mode,
    requestedMs: durationMs,
    intervalMs,
    maxAgentCallsPerEpoch: 5,
    maxModelCalls,
    model,
    retryLimit: settings.retryLimit,
    scenarios: settings.scenarios,
  });
  console.log(JSON.stringify({ sessionId: id, folder, database, mode, model }));

  let latestHandoff = 0;
  let completed = 0;
  try {
    const watch = new NightWatch(db, {
      maxModelCalls,
      ...(development ? { testProvider: developmentProvider } : {}),
      ...(development || trial
        ? { remediation: async () => 'DISABLED' as const }
        : {}),
    });
    const scheduler = new NightWatchScheduler(db, watch, settings);
    while (!stop.aborted && logger.elapsed() < durationMs) {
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
      if (remaining > 0 && !stop.aborted) {
        try {
          await sleep(Math.min(remaining, intervalMs, 60_000), undefined, {
            signal: stop,
          });
        } catch (error) {
          if (!stop.aborted) throw error;
        }
      }
    }
    if (!stop.aborted && sonarRevision && sonarProject) {
      const target = {
        projectKey: sonarProject,
        branch: 'main',
        revision: sonarRevision,
        includeFindings: true,
        ...(sonarOrigin ? { origin: sonarOrigin } : {}),
        ...(sonarToken ? { token: sonarToken } : {}),
      };
      const assessment = await readSonarQuality(target);
      saveSonarAssessment(db, target, assessment);
      logger.record('sonar.assessment', {
        revision: sonarRevision,
        state: assessment.state,
      });
    }
    const ended = logger.record(
      stop.aborted ? 'session.interrupted' : 'session.finished',
      {
        completed,
      },
    );
    const session = {
      id,
      mode,
      model,
      startedAt: started.timestamp,
      endedAt: ended.timestamp,
      elapsedMs: ended.elapsedMs,
      completedEpochs: completed,
      interrupted: stop.aborted,
    };
    const report = collectMorningReport(db, session);
    writeFileSync(
      join(folder, 'morning-report.json'),
      JSON.stringify(report, null, 2),
    );
    writeFileSync(join(folder, 'morning-report.md'), reportMarkdown(report));
    writeFileSync(join(folder, 'morning-report.html'), reportHtml(report));
    return stop.aborted ? 130 : 0;
  } catch (error) {
    logger.record('session.failed');
    throw error;
  } finally {
    db.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  runNightshift(process.argv.slice(2), { signal: controller.signal })
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      console.error(
        error instanceof Error ? error.message : 'NightWatch session failed',
      );
      process.exitCode = 1;
    })
    .finally(() => {
      process.off('SIGINT', cancel);
      process.off('SIGTERM', cancel);
    });
}
