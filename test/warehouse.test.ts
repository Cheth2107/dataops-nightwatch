import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { openDatabase } from '../src/database.ts';
import { batchSchema, calendarDate, generateBatch } from '../src/synthetic.ts';
import type { Batch } from '../src/synthetic.ts';
import { openWarehouse, runBatch } from '../src/warehouse.ts';

const databases: ReturnType<typeof openWarehouse>[] = [];
const folders: string[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true });
});
function warehouse(path = ':memory:') {
  const db = openWarehouse(path);
  databases.push(db);
  return db;
}
function count(db: ReturnType<typeof openWarehouse>, table: string): number {
  return Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.['n']);
}

test('database arguments open filesystem filenames and preserve read-only access', () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-db-path-'));
  folders.push(folder);
  const path = join(folder, 'local warehouse.sqlite');
  runBatch(warehouse(path), generateBatch(42, 0));
  const readOnly = openDatabase(path, { readOnly: true });
  databases.push(readOnly);
  expect(count(readOnly, 'orders')).toBe(4);
  expect(() => readOnly.exec('DELETE FROM orders')).toThrow(/readonly/i);
  expect(() => openWarehouse('file:warehouse.sqlite')).toThrow(
    'filesystem path',
  );
});

test('generation is deterministic, bounded, seed-sensitive and coherent across arrivals', () => {
  expect(generateBatch(42, 0)).toEqual(generateBatch(42, 0));
  expect(generateBatch(42, 0)).not.toEqual(generateBatch(43, 0));
  const ids = new Set<string>();
  for (let ordinal = 0; ordinal < 3; ordinal++) {
    const batch = generateBatch(42, ordinal);
    expect(batch.date).toBe(`2025-01-0${ordinal + 1}`);
    expect(batchSchema.safeParse(batch).success).toBe(true);
    for (const order of batch.orders) {
      expect(ids.has(order.id)).toBe(false);
      ids.add(order.id);
      expect(order.totalCents).toBe(
        order.quantity *
          batch.products.find((p) => p.id === order.productId)!.priceCents,
      );
      expect(
        batch.payments.find((p) => p.orderId === order.id)?.amountCents,
      ).toBe(order.totalCents);
    }
    for (const stock of batch.inventory) {
      expect(stock.closing).toBe(
        stock.opening -
          batch.orders
            .filter((o) => o.productId === stock.productId)
            .reduce((sum, o) => sum + o.quantity, 0),
      );
    }
  }
  expect(() => generateBatch(-1, 0)).toThrow();
  expect(() => generateBatch(1, 3651)).toThrow();
});

test('three incremental batches reconcile source, joins, daily values, history and audit', () => {
  const db = warehouse();
  for (let ordinal = 0; ordinal < 3; ordinal++) {
    const batch = generateBatch(7, ordinal);
    expect(runBatch(db, batch).replayed).toBe(false);
    const expectedRevenue = batch.orders.reduce(
      (sum, order) =>
        sum +
        order.quantity *
          batch.products.find((p) => p.id === order.productId)!.priceCents,
      0,
    );
    expect(
      db
        .prepare(
          'SELECT order_count,units,revenue_cents FROM daily_sales WHERE date=?',
        )
        .get(batch.date),
    ).toEqual({
      order_count: 4,
      units: batch.orders.reduce((sum, order) => sum + order.quantity, 0),
      revenue_cents: expectedRevenue,
    });
  }
  expect(count(db, 'customers')).toBe(6);
  expect(count(db, 'products')).toBe(6);
  expect(count(db, 'inventory')).toBe(6);
  expect(count(db, 'orders')).toBe(12);
  expect(count(db, 'payments')).toBe(12);
  expect(count(db, 'staging_records')).toBe(42);
  expect(count(db, 'history')).toBe(45);
  expect(count(db, 'daily_sales')).toBe(3);
  expect(count(db, 'audit')).toBe(9);
  expect(
    db
      .prepare(
        `SELECT count(*) AS n FROM orders o JOIN payments p ON p.order_id=o.id
    JOIN products product ON product.id=o.product_id JOIN customers c ON c.id=o.customer_id
    WHERE p.amount_cents=o.quantity*product.price_cents`,
      )
      .get()?.['n'],
  ).toBe(12);
  expect(
    db
      .prepare(
        "SELECT count(*) AS n FROM audit WHERE status='SUCCEEDED' AND pipeline!='daily_sales' AND input_count=output_count",
      )
      .get()?.['n'],
  ).toBe(6);
});

test('file-backed reopen and repeated delivery do not duplicate curated or history records', () => {
  const folder = mkdtempSync(join(tmpdir(), 'nightwatch-'));
  folders.push(folder);
  const path = join(folder, 'warehouse.sqlite');
  const first = openWarehouse(path);
  const batch = generateBatch(42, 0);
  try {
    runBatch(first, batch);
  } finally {
    first.close();
  }
  const db = warehouse(path);
  expect(runBatch(db, batch).replayed).toBe(true);
  expect(count(db, 'orders')).toBe(4);
  expect(count(db, 'history')).toBe(15);
  expect(count(db, 'audit')).toBe(4);
  const conflict = structuredClone(batch);
  conflict.customers[0]!.name = 'Different synthetic customer';
  expect(() => runBatch(db, conflict)).toThrow('Conflicting delivery');
  expect(
    db
      .prepare('SELECT name FROM customers WHERE id=?')
      .get(batch.customers[0]!.id)?.['name'],
  ).toBe(batch.customers[0]!.name);
  expect(
    db.prepare("SELECT count(*) AS n FROM audit WHERE status='FAILED'").get()?.[
      'n'
    ],
  ).toBe(1);
});

test.each([
  [
    'payment amount',
    (b: Batch) => {
      b.payments[0]!.amountCents++;
    },
  ],
  [
    'missing payment',
    (b: Batch) => {
      b.payments.pop();
    },
  ],
  [
    'duplicate payment join',
    (b: Batch) => {
      b.payments[1]!.orderId = b.payments[0]!.orderId;
    },
  ],
  [
    'unknown customer',
    (b: Batch) => {
      b.orders[0]!.customerId = 'unknown';
    },
  ],
  [
    'wrong line total',
    (b: Batch) => {
      b.orders[0]!.totalCents++;
    },
  ],
  [
    'self-consistent wrong price',
    (b: Batch) => {
      const order = b.orders[0]!;
      order.unitCents++;
      order.totalCents = order.quantity * order.unitCents;
      b.payments[0]!.amountCents = order.totalCents;
    },
  ],
  [
    'stock mismatch',
    (b: Batch) => {
      b.inventory[0]!.closing++;
    },
  ],
  [
    'inventory coverage',
    (b: Batch) => {
      b.inventory.pop();
    },
  ],
  [
    'wrong order date',
    (b: Batch) => {
      b.orders[0]!.date = '2025-02-01';
    },
  ],
  [
    'impossible date',
    (b: Batch) => {
      b.date = '2025-02-30';
    },
  ],
  [
    'fractional money',
    (b: Batch) => {
      b.payments[0]!.amountCents = 10.5;
    },
  ],
  [
    'nonfinite money',
    (b: Batch) => {
      b.payments[0]!.amountCents = Number.NaN;
    },
  ],
])(
  'rejects %s, retaining RAW and failure audit without partial output',
  (_, mutate) => {
    const db = warehouse();
    runBatch(db, generateBatch(9, 0));
    const batch = generateBatch(9, 1);
    mutate(batch);
    expect(() => runBatch(db, batch)).toThrow();
    expect(count(db, 'raw_batches')).toBe(2);
    expect(count(db, 'customers')).toBe(2);
    expect(count(db, 'orders')).toBe(4);
    expect(count(db, 'payments')).toBe(4);
    expect(count(db, 'daily_sales')).toBe(1);
    expect(count(db, 'history')).toBe(15);
    expect(count(db, 'staging_records')).toBe(14);
    expect(
      db
        .prepare(
          'SELECT pipeline,status FROM audit ORDER BY attempt DESC LIMIT 1',
        )
        .get()?.['status'],
    ).toBe('FAILED');
    expect(
      db.prepare('SELECT loaded FROM raw_batches WHERE ordinal=1').get()?.[
        'loaded'
      ],
    ).toBe(0);
  },
);

test('independent aggregate validation rolls back all pipelines and allows identical retry', () => {
  const db = warehouse();
  const batch = generateBatch(42, 0);
  db.exec(`CREATE TRIGGER corrupt_aggregate AFTER INSERT ON daily_sales BEGIN
    UPDATE daily_sales SET revenue_cents=revenue_cents+1 WHERE batch_id=NEW.batch_id;
  END`);
  expect(() => runBatch(db, batch)).toThrow('Daily sales reconciliation');
  for (const table of [
    'customers',
    'products',
    'inventory',
    'orders',
    'payments',
    'daily_sales',
    'staging_records',
    'history',
  ]) {
    expect(count(db, table)).toBe(0);
  }
  expect(count(db, 'raw_batches')).toBe(1);
  expect(db.prepare('SELECT pipeline,status FROM audit').all()).toEqual([
    { pipeline: 'daily_sales', status: 'FAILED' },
  ]);
  db.exec('DROP TRIGGER corrupt_aggregate');
  expect(runBatch(db, batch).replayed).toBe(false);
  expect(count(db, 'history')).toBe(15);
  expect(count(db, 'audit')).toBe(4);
});

test('arrival order is enforced independently per seed and dates are explicit', () => {
  const db = warehouse();
  expect(() => runBatch(db, generateBatch(42, 1))).toThrow('consecutively');
  runBatch(db, generateBatch(42, 0));
  runBatch(db, generateBatch(42, 1));
  runBatch(db, generateBatch(43, 0));
  expect(count(db, 'daily_sales')).toBe(3);
  const shifted = generateBatch(42, 2);
  shifted.date = '2025-03-03';
  expect(() => runBatch(db, shifted)).toThrow('arrival ordinal');
  expect(calendarDate.safeParse('2024-02-29').success).toBe(true);
  for (const date of [
    '2025-02-29',
    '2025-13-01',
    '2025-04-31',
    '2025-1-01',
    'not-a-date',
  ]) {
    expect(calendarDate.safeParse(date).success).toBe(false);
  }
});

test('strict source contracts reject unknown fields, unsafe identity and malformed records', () => {
  const batch = generateBatch(0, 0);
  for (const input of [
    null,
    {},
    { ...batch, seed: Infinity },
    { ...batch, surprise: true },
    { ...batch, orders: [{ ...batch.orders[0], quantity: '2' }] },
    { ...batch, payments: [{ ...batch.payments[0], amountCents: -1 }] },
    {
      ...batch,
      products: [{ ...batch.products[0], priceCents: 1_000_000_001 }],
    },
  ]) {
    expect(batchSchema.safeParse(input).success).toBe(false);
  }
});

test('source strings are bound as values rather than executed as SQL', () => {
  const db = warehouse();
  const batch = generateBatch(1, 0);
  batch.customers[0]!.name = "Synthetic'); DROP TABLE orders; --";
  runBatch(db, batch);
  expect(count(db, 'orders')).toBe(4);
  expect(
    db
      .prepare('SELECT name FROM customers WHERE id=?')
      .get(batch.customers[0]!.id)?.['name'],
  ).toBe(batch.customers[0]!.name);
});
