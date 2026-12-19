import type { DatabaseSync } from 'node:sqlite';
import { ZodError } from 'zod';

export type Disposition = 'source-data' | 'code' | 'config' | 'transient';
export interface FailureContext {
  disposition: Disposition;
  pipeline: string;
  auditAttempt?: number;
  audit?: {
    batchId: string;
    inputCount: number;
    outputCount: number;
    detail: string;
  };
}
export interface Incident {
  id: number;
  runId: string;
  deliveryId: string;
  status: 'OPEN' | 'RESOLVED';
  outcome: 'REJECTED' | 'RECOVERED';
  attempts: number;
  severity: 'WARNING' | 'ERROR';
  disposition: Disposition;
  createdUtc: string;
}
export interface Delivery {
  runId: string;
  deliveryId: string;
  execute: () => void | Promise<void>;
  failure: (error: unknown) => FailureContext;
}

interface DeliveryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

function observedCode(error: unknown): string {
  if (error instanceof ZodError) return 'ZOD_VALIDATION';
  if (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string'
  )
    return /^[A-Z_0-9]{1,64}$/.test(error.code) ? error.code : 'ERROR';
  return 'PIPELINE_REJECTION';
}

/** Durable delivery deduplication; attempts are append-only, never incident rows. */
export class IncidentService {
  private readonly db: DatabaseSync;
  private readonly pending = new Map<string, Promise<Incident | undefined>>();

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS incident_deliveries (
        run_id TEXT NOT NULL, delivery_id TEXT NOT NULL, outcome TEXT NOT NULL,
        PRIMARY KEY(run_id,delivery_id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS incidents (
        id INTEGER PRIMARY KEY, run_id TEXT NOT NULL, delivery_id TEXT NOT NULL,
        status TEXT NOT NULL, outcome TEXT NOT NULL, severity TEXT NOT NULL,
        disposition TEXT NOT NULL, created_utc TEXT NOT NULL,
        UNIQUE(run_id,delivery_id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS incident_attempts (
        id INTEGER PRIMARY KEY, run_id TEXT NOT NULL, delivery_id TEXT NOT NULL,
        ordinal INTEGER NOT NULL, incident_id INTEGER REFERENCES incidents(id),
        timestamp_utc TEXT NOT NULL, outcome TEXT NOT NULL, error_code TEXT,
        pipeline TEXT NOT NULL, audit_attempt INTEGER, evidence TEXT NOT NULL,
        UNIQUE(run_id,delivery_id,ordinal)
      ) STRICT;
    `);
  }

  get(runId: string, deliveryId: string): Incident | undefined {
    const row = this.db
      .prepare(
        `SELECT i.*, (SELECT count(*) FROM incident_attempts a
      WHERE a.run_id=i.run_id AND a.delivery_id=i.delivery_id) AS attempts
      FROM incidents i WHERE run_id=? AND delivery_id=?`,
      )
      .get(runId, deliveryId);
    if (!row) return undefined;
    return {
      id: Number(row['id']),
      runId,
      deliveryId,
      status: row['status'] as Incident['status'],
      outcome: row['outcome'] as Incident['outcome'],
      attempts: Number(row['attempts']),
      severity: row['severity'] as Incident['severity'],
      disposition: row['disposition'] as Disposition,
      createdUtc: String(row['created_utc']),
    };
  }

  async deliver(
    delivery: Delivery,
    options: DeliveryOptions = {},
  ): Promise<Incident | undefined> {
    const key = JSON.stringify([delivery.runId, delivery.deliveryId]);
    const pending = this.pending.get(key);
    if (pending) return pending;
    const attempt = Promise.resolve().then(() =>
      this.attemptDelivery(delivery, options),
    );
    this.pending.set(key, attempt);
    try {
      return await attempt;
    } finally {
      this.pending.delete(key);
    }
  }

  private async attemptDelivery(
    delivery: Delivery,
    options: DeliveryOptions,
  ): Promise<Incident | undefined> {
    const { runId, deliveryId } = delivery;
    if (!runId || !deliveryId || runId.length > 120 || deliveryId.length > 120)
      throw new Error('Invalid delivery identity');
    const max = options.maxAttempts ?? 3;
    const base = options.baseDelayMs ?? 10;
    if (
      !Number.isInteger(max) ||
      max < 1 ||
      max > 5 ||
      !Number.isInteger(base) ||
      base < 0 ||
      base > 1000
    )
      throw new Error('Invalid retry bounds');
    if (
      this.db
        .prepare(
          'SELECT 1 FROM incident_deliveries WHERE run_id=? AND delivery_id=?',
        )
        .get(runId, deliveryId)
    )
      return this.get(runId, deliveryId);
    const sleep =
      options.sleep ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const previous = Number(
      this.db
        .prepare(
          'SELECT count(*) AS n FROM incident_attempts WHERE run_id=? AND delivery_id=?',
        )
        .get(runId, deliveryId)?.['n'],
    );
    for (let attempt = previous + 1; attempt <= max; attempt++) {
      let error: unknown;
      let failed = false;
      try {
        await delivery.execute();
      } catch (caught) {
        error = caught;
        failed = true;
      }
      const now = new Date().toISOString();
      const context = failed ? delivery.failure(error) : undefined;
      const code = failed ? observedCode(error) : null;
      // Only explicitly transient source I/O failures are retryable; never schema/SQL defects.
      const retry =
        context?.disposition === 'transient' &&
        ['ENOENT', 'EAGAIN', 'EBUSY', 'ETIMEDOUT', 'ECONNRESET'].includes(
          code ?? '',
        );
      this.db.exec('BEGIN IMMEDIATE');
      try {
        if (context)
          this.db
            .prepare(
              `INSERT OR IGNORE INTO incidents
          (run_id,delivery_id,status,outcome,severity,disposition,created_utc)
          VALUES (?,?,'OPEN','REJECTED',?,?,?)`,
            )
            .run(
              runId,
              deliveryId,
              context.disposition === 'transient' ? 'WARNING' : 'ERROR',
              context.disposition,
              now,
            );
        const incident = this.get(runId, deliveryId);
        this.db
          .prepare(
            `INSERT INTO incident_attempts
          (run_id,delivery_id,ordinal,incident_id,timestamp_utc,outcome,error_code,pipeline,audit_attempt,evidence)
          VALUES (?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(
            runId,
            deliveryId,
            attempt,
            incident?.id ?? null,
            now,
            failed ? 'FAILED' : 'SUCCEEDED',
            code,
            context?.pipeline ?? 'delivery',
            context?.auditAttempt ?? null,
            JSON.stringify({
              code,
              rawValuesOmitted: true,
              audit: context?.audit,
              validationIssues:
                error instanceof ZodError
                  ? error.issues.map((issue) => ({ code: issue.code }))
                  : undefined,
              sqliteCode:
                error instanceof Error &&
                'errcode' in error &&
                typeof error.errcode === 'number'
                  ? error.errcode
                  : undefined,
            }),
          );
        if (!failed && incident)
          this.db
            .prepare(
              "UPDATE incidents SET status='RESOLVED',outcome='RECOVERED' WHERE id=?",
            )
            .run(incident.id);
        if (!failed || !retry || attempt === max)
          this.db
            .prepare('INSERT INTO incident_deliveries VALUES (?,?,?)')
            .run(runId, deliveryId, failed ? 'REJECTED' : 'SUCCEEDED');
        this.db.exec('COMMIT');
      } catch (caught) {
        this.db.exec('ROLLBACK');
        throw caught;
      }
      if (!failed || !retry || attempt === max)
        return this.get(runId, deliveryId);
      await sleep(base * 2 ** (attempt - 1));
    }
    return this.get(runId, deliveryId);
  }
}
