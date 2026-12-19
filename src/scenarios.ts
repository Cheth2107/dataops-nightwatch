import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { batchSchema, calendarDate, generateBatch } from './synthetic.ts';
import { openWarehouse, runBatch } from './warehouse.ts';
import { IncidentService } from './incidents.ts';
import type { Disposition, Incident } from './incidents.ts';

// An explicitly versioned upstream contract. The warehouse remains strict v1.
const v2Date = z
  .string()
  .regex(/^\d{4}\/\d{2}\/\d{2}$/)
  .refine(
    (value) => calendarDate.safeParse(value.replaceAll('/', '-')).success,
  );
export const v2BatchSchema = batchSchema
  .extend({
    version: z.literal(2),
    date: v2Date,
    orders: z
      .array(batchSchema.shape.orders.element.extend({ date: v2Date }))
      .min(1),
  })
  .strict();

export const scenarios = [
  'date-mismatch',
  'invalid-numeric',
  'duplicates',
  'missing-values',
  'schema-drift',
  'foreign-relationship',
  'count-reconciliation',
  'transformation-defect',
  'configuration-path',
  'source-unavailable',
] as const;
export type Scenario = (typeof scenarios)[number];

/** Every scenario gets an isolated real warehouse; immutable rejected RAW cannot poison another. */
export async function runScenario(
  service: IncidentService,
  runId: string,
  scenario: Scenario,
  options: {
    recoverSource?: boolean;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<Incident | undefined> {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-fault-'));
  const db = openWarehouse(':memory:');
  const sourcePath = join(folder, 'source.json');
  const batch = generateBatch(42, 0);
  let input: unknown = batch;
  let disposition: Disposition = 'source-data';
  let pipeline = 'validation';
  if (scenario === 'date-mismatch') {
    input = v2BatchSchema.parse({
      ...batch,
      version: 2,
      date: batch.date.replaceAll('-', '/'),
      orders: batch.orders.map((order) => ({
        ...order,
        date: order.date.replaceAll('-', '/'),
      })),
    });
    disposition = 'code';
  } else if (scenario === 'invalid-numeric') {
    input = {
      ...batch,
      orders: [{ ...batch.orders[0], quantity: '2' }, ...batch.orders.slice(1)],
    };
  } else if (scenario === 'duplicates')
    batch.customers.push({ ...batch.customers[0]! });
  else if (scenario === 'missing-values')
    input = { ...batch, customers: [{ id: batch.customers[0]!.id }] };
  else if (scenario === 'schema-drift')
    input = { ...batch, unexpected: 'synthetic' };
  else if (scenario === 'foreign-relationship')
    batch.orders[0]!.customerId = 'missing-customer';
  else if (scenario === 'count-reconciliation') batch.payments.pop();
  else if (scenario === 'transformation-defect') {
    disposition = 'code';
    db.exec(`CREATE TRIGGER corrupt_aggregate AFTER INSERT ON daily_sales BEGIN
      UPDATE daily_sales SET revenue_cents=revenue_cents+1 WHERE batch_id=NEW.batch_id;
    END`);
  } else if (scenario === 'configuration-path') {
    disposition = 'config';
    pipeline = 'configuration';
  } else if (scenario === 'source-unavailable') {
    disposition = 'transient';
    pipeline = 'source';
  }
  try {
    return await service.deliver(
      {
        runId,
        deliveryId: scenario,
        execute: () => {
          if (scenario === 'configuration-path')
            readFileSync(join(folder, 'missing-config.json'), 'utf8');
          if (scenario === 'source-unavailable')
            input = JSON.parse(readFileSync(sourcePath, 'utf8')) as unknown;
          runBatch(db, input);
        },
        failure: () => {
          const audit = lastFailure(db);
          return {
            disposition,
            pipeline: audit?.pipeline ?? pipeline,
            ...(audit
              ? {
                  auditAttempt: audit.attempt,
                  audit: {
                    batchId: audit.batchId,
                    inputCount: 0,
                    outputCount: 0,
                    detail:
                      'Batch rejected; RAW retained; curated transaction rolled back',
                  },
                }
              : {}),
          };
        },
      },
      {
        baseDelayMs: 1,
        sleep: async (ms) => {
          if (options.sleep) await options.sleep(ms);
          else await new Promise<void>((resolve) => setTimeout(resolve, ms));
          if (
            scenario === 'source-unavailable' &&
            options.recoverSource !== false
          )
            writeFileSync(sourcePath, JSON.stringify(batch));
        },
      },
    );
  } finally {
    db.close();
    rmSync(folder, { recursive: true });
  }
}

function lastFailure(
  db: DatabaseSync,
): { pipeline: string; attempt: number; batchId: string } | undefined {
  const row = db
    .prepare(
      "SELECT pipeline,attempt,batch_id FROM audit WHERE status='FAILED' ORDER BY attempt DESC LIMIT 1",
    )
    .get();
  return row
    ? {
        pipeline: String(row['pipeline']),
        attempt: Number(row['attempt']),
        batchId: String(row['batch_id']),
      }
    : undefined;
}
