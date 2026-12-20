import type { DatabaseSync } from 'node:sqlite';
import { planOmegaDurableTaskSchedule } from '@future-agi/omega-core';
import { IncidentService } from './incidents.ts';
import { NightWatch } from './nightwatch.ts';

const terminalOutcomes = new Set([
  'RESOLVED',
  'ESCALATED',
  'AWAITING_REMOTE_CHECKS',
  'VERIFIED',
  'PR_CREATED',
]);
import { runScenario, scenarios } from './scenarios.ts';
import type { Scenario } from './scenarios.ts';
import { generateBatch } from './synthetic.ts';
import { runBatch } from './warehouse.ts';
import type { ShiftSettings } from './shift-settings.ts';

type Workflow = Pick<NightWatch, 'execute' | 'resume'>;
interface Epoch {
  epochId: string;
  ordinal: number;
  scheduledAt: string;
  runId: string;
  scenario: Scenario;
}

/** One local scheduler writer per database. Inject a workflow to keep tests offline. */
export class NightWatchScheduler {
  private readonly db: DatabaseSync;
  private readonly workflow: Workflow;
  private readonly incidents: IncidentService;
  private pending: Promise<string | undefined> | undefined;
  private readonly fixtures: {
    dateFixture?: 'legacy-v1-only' | 'current';
  } & Partial<Pick<ShiftSettings, 'scenarios' | 'retryLimit'>>;

  constructor(
    db: DatabaseSync,
    workflow?: Workflow,
    fixtures: NightWatchScheduler['fixtures'] = {},
  ) {
    this.fixtures = fixtures;
    this.db = db;
    this.workflow = workflow ?? new NightWatch(db);
    this.incidents = new IncidentService(db);
    db.exec(`CREATE TABLE IF NOT EXISTS nightwatch_schedule_epochs (
      epoch_id TEXT PRIMARY KEY, ordinal INTEGER NOT NULL UNIQUE,
      scheduled_at TEXT NOT NULL, run_id TEXT NOT NULL UNIQUE,
      scenario TEXT NOT NULL, completed INTEGER NOT NULL DEFAULT 0 CHECK(completed IN (0,1))
    ) STRICT;
    CREATE UNIQUE INDEX IF NOT EXISTS nightwatch_one_pending_epoch
      ON nightwatch_schedule_epochs((1)) WHERE completed=0;`);
  }

  /** Returns a completed workflow id, or undefined when Omega says it is not due. */
  async tick(
    intervalMs: number,
    now = new Date().toISOString(),
  ): Promise<string | undefined> {
    if (this.pending) return this.pending;
    this.pending = this.advance(intervalMs, now);
    try {
      return await this.pending;
    } finally {
      this.pending = undefined;
    }
  }

  async resume(runId: string): Promise<string> {
    const outcome = await this.workflow.resume(runId);
    if (terminalOutcomes.has(outcome))
      this.db
        .prepare(
          'UPDATE nightwatch_schedule_epochs SET completed=1 WHERE run_id=?',
        )
        .run(runId);
    return outcome;
  }

  private async advance(
    intervalMs: number,
    now: string,
  ): Promise<string | undefined> {
    if (!Number.isSafeInteger(intervalMs) || intervalMs < 1)
      throw new Error('Invalid schedule interval');
    let epoch = this.readEpoch('WHERE completed=0 ORDER BY ordinal LIMIT 1');
    if (!epoch) {
      const previous = this.readEpoch('ORDER BY ordinal DESC LIMIT 1');
      const ordinal = previous ? previous.ordinal + 1 : 0;
      const plan = planOmegaDurableTaskSchedule({
        taskId: 'nightwatch',
        epochPrefix: `nightwatch-${ordinal}`,
        cadence: 'interval',
        intervalMs,
        now,
        ...(previous
          ? { lastRunAt: previous.scheduledAt, lastEpochId: previous.epochId }
          : {}),
      });
      if (!plan.due) return undefined;
      if (ordinal > 3650) throw new Error('Synthetic arrival limit reached');
      const rotation = this.fixtures.scenarios ?? scenarios;
      const scenario = rotation[ordinal % rotation.length]!;
      epoch = {
        epochId: plan.nextEpochId,
        ordinal,
        scheduledAt: plan.generatedAt,
        runId: `${plan.nextEpochId}:${scenario}`,
        scenario,
      };
      this.db
        .prepare(
          `INSERT INTO nightwatch_schedule_epochs
        (epoch_id,ordinal,scheduled_at,run_id,scenario) VALUES (?,?,?,?,?)`,
        )
        .run(epoch.epochId, ordinal, epoch.scheduledAt, epoch.runId, scenario);
    }
    // Replays reconcile committed effects after a crash; never allocate past an unfinished epoch.
    runBatch(this.db, generateBatch(404, epoch.ordinal));
    const incident = await runScenario(
      this.incidents,
      epoch.runId,
      epoch.scenario,
      this.fixtures,
    );
    // execute must reopen the same durable workflow when this stable run id already exists.
    if (incident) {
      const outcome = await this.workflow.execute(epoch.runId, incident);
      if (!terminalOutcomes.has(outcome)) return undefined;
    }
    this.db
      .prepare(
        'UPDATE nightwatch_schedule_epochs SET completed=1 WHERE epoch_id=?',
      )
      .run(epoch.epochId);
    return epoch.runId;
  }

  private readEpoch(clause: string): Epoch | undefined {
    const row = this.db
      .prepare(`SELECT * FROM nightwatch_schedule_epochs ${clause}`)
      .get();
    return row
      ? {
          epochId: String(row['epoch_id']),
          ordinal: Number(row['ordinal']),
          scheduledAt: String(row['scheduled_at']),
          runId: String(row['run_id']),
          scenario: row['scenario'] as Scenario,
        }
      : undefined;
  }
}
