import { appendFileSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

const eventSchema = z
  .object({
    sessionId: z.string().min(1),
    sequence: z.number().int().positive(),
    timestamp: z.iso.datetime(),
    elapsedMs: z.number().nonnegative(),
    action: z.string().min(1),
    runId: z.string().optional(),
    mode: z.enum(['live', 'live-trial', 'development-smoke']).optional(),
    intervalMs: z.number().positive().optional(),
    requestedMs: z.number().positive().optional(),
  })
  .loose();

export function verifyRunFile(path: string) {
  const file = pathToFileURL(realpathSync(path));
  if (!statSync(file).isFile()) throw new Error('Select a run evidence file.');
  try {
    return verifyRunLog(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new Error('Run evidence contains invalid JSON.', { cause: error });
    throw error;
  }
}

export function makeRunLogger(folder: string, sessionId: string) {
  let sequence = 0;
  const start = performance.now();
  return {
    elapsed: () => performance.now() - start,
    record(action: string, evidence: Record<string, unknown> = {}) {
      const event = eventSchema.parse({
        ...evidence,
        sessionId,
        sequence: ++sequence,
        timestamp: new Date().toISOString(),
        elapsedMs: Math.floor(performance.now() - start),
        action,
      });
      appendFileSync(
        join(folder, 'events.jsonl'),
        `${JSON.stringify(event)}\n`,
        { flush: true },
      );
      appendFileSync(
        join(folder, 'nightshift.log'),
        `${event.timestamp}  ${event.action}${event.runId ? `  ${event.runId}` : ''}\n`,
        { flush: true },
      );
      return event;
    },
  };
}

export function verifyRunLog(source: string) {
  const lines = source.trim().split(/\r?\n/);
  const events = lines.map((line) => eventSchema.parse(JSON.parse(line)));
  const first = events[0]!;
  const last = events.at(-1)!;
  if (first.action !== 'session.started' || last.action !== 'session.finished')
    throw new Error(
      'Evidence must include session start and successful completion',
    );
  const epochs = new Set<string>();
  const workTimes = [first.elapsedMs];
  for (const [index, event] of events.entries()) {
    const prior = events[index - 1];
    if (
      event.sessionId !== first.sessionId ||
      event.sequence !== index + 1 ||
      (prior &&
        (event.elapsedMs < prior.elapsedMs ||
          event.timestamp < prior.timestamp))
    ) {
      throw new Error(
        'Session identity, event ordering, or elapsed time is inconsistent',
      );
    }
    if (event.action === 'epoch.completed') {
      if (!event.runId || epochs.has(event.runId))
        throw new Error(
          'An epoch receipt is missing its identity or appears twice',
        );
      epochs.add(event.runId);
      workTimes.push(event.elapsedMs);
    }
  }
  const wallMs = Date.parse(last.timestamp) - Date.parse(first.timestamp);
  const sixHours = 6 * 60 * 60 * 1000;
  const targetMs = first.requestedMs ?? sixHours;
  const allowedGap = (first.intervalMs ?? 0) * 2 + 120_000;
  workTimes.push(last.elapsedMs);
  const consistentWork = workTimes.every(
    (time, index) => index === 0 || time - workTimes[index - 1]! <= allowedGap,
  );
  const qualifyingDuration =
    first.mode === 'live' &&
    wallMs >= sixHours &&
    last.elapsedMs >= sixHours &&
    last.elapsedMs >= targetMs &&
    epochs.size > 1 &&
    consistentWork;
  return {
    sessionId: first.sessionId,
    mode: first.mode,
    startedAt: first.timestamp,
    endedAt: last.timestamp,
    elapsedMs: last.elapsedMs,
    wallMs,
    completedEpochs: epochs.size,
    consistentWork,
    qualifyingDuration,
  };
}
