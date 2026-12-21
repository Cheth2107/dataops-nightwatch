import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './database.ts';
import { adaptInput } from './input-adapter.ts';
import type { sourceDatePolicy } from './date-policy.ts';
import { arrivalDate, batchId, identitySchema } from './synthetic.ts';
import type { Batch } from './synthetic.ts';

export function openWarehouse(path: string): DatabaseSync {
  const db = openDatabase(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS raw_batches (
      batch_id TEXT PRIMARY KEY, seed INTEGER NOT NULL, ordinal INTEGER NOT NULL,
      payload TEXT NOT NULL, loaded INTEGER NOT NULL DEFAULT 0 CHECK(loaded IN (0,1)),
      UNIQUE(seed, ordinal)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS staging_records (
      batch_id TEXT NOT NULL REFERENCES raw_batches(batch_id), entity TEXT NOT NULL,
      record_id TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY(batch_id, entity, record_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, batch_id TEXT NOT NULL REFERENCES raw_batches(batch_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, price_cents INTEGER NOT NULL CHECK(price_cents > 0),
      batch_id TEXT NOT NULL REFERENCES raw_batches(batch_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS inventory (
      product_id TEXT PRIMARY KEY REFERENCES products(id), opening INTEGER NOT NULL CHECK(opening >= 0),
      closing INTEGER NOT NULL CHECK(closing >= 0 AND closing <= opening),
      batch_id TEXT NOT NULL REFERENCES raw_batches(batch_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id),
      product_id TEXT NOT NULL REFERENCES products(id), date TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK(quantity > 0), unit_cents INTEGER NOT NULL CHECK(unit_cents > 0),
      total_cents INTEGER NOT NULL CHECK(total_cents = quantity * unit_cents),
      batch_id TEXT NOT NULL REFERENCES raw_batches(batch_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      batch_id TEXT NOT NULL REFERENCES raw_batches(batch_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS daily_sales (
      seed INTEGER NOT NULL, date TEXT NOT NULL, order_count INTEGER NOT NULL CHECK(order_count > 0),
      units INTEGER NOT NULL CHECK(units > 0), revenue_cents INTEGER NOT NULL CHECK(revenue_cents > 0),
      batch_id TEXT NOT NULL UNIQUE REFERENCES raw_batches(batch_id), PRIMARY KEY(seed, date)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS history (
      batch_id TEXT NOT NULL REFERENCES raw_batches(batch_id), entity TEXT NOT NULL,
      record_id TEXT NOT NULL, operation TEXT NOT NULL CHECK(operation = 'INSERT'), payload TEXT NOT NULL,
      PRIMARY KEY(batch_id, entity, record_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS audit (
      attempt INTEGER PRIMARY KEY, batch_id TEXT NOT NULL, pipeline TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('SUCCEEDED','FAILED','REPLAYED')),
      input_count INTEGER NOT NULL, output_count INTEGER NOT NULL, detail TEXT NOT NULL
    ) STRICT;
  `);
  return db;
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function scalar(db: DatabaseSync, sql: string, id: string): number {
  const row = db.prepare(sql).get(id);
  return Number(row?.['value'] ?? 0);
}
function stage(db: DatabaseSync, id: string, batch: Batch): void {
  const insert = db.prepare('INSERT INTO staging_records VALUES (?, ?, ?, ?)');
  for (const entity of [
    'customers',
    'products',
    'inventory',
    'orders',
    'payments',
  ] as const) {
    for (const record of batch[entity]) {
      const recordId = 'id' in record ? record.id : record.productId;
      insert.run(id, entity, recordId, JSON.stringify(record));
    }
  }
}

/** Pipeline 1: customer dimension ingestion. */
export function ingestCustomers(db: DatabaseSync, batch: Batch): number {
  const insert = db.prepare('INSERT INTO customers VALUES (?, ?, ?)');
  for (const customer of batch.customers)
    insert.run(customer.id, customer.name, batchId(batch));
  return batch.customers.length;
}

/** Pipeline 2: catalog, stock snapshots, order facts and one settled payment per order. */
export function loadFacts(db: DatabaseSync, batch: Batch): number {
  const id = batchId(batch);
  for (const p of batch.products)
    db.prepare('INSERT INTO products VALUES (?, ?, ?, ?)').run(
      p.id,
      p.name,
      p.priceCents,
      id,
    );
  for (const stock of batch.inventory) {
    db.prepare('INSERT INTO inventory VALUES (?, ?, ?, ?)').run(
      stock.productId,
      stock.opening,
      stock.closing,
      id,
    );
  }
  for (const order of batch.orders) {
    check(order.date === batch.date, 'Order date differs from batch date');
    check(
      Number.isSafeInteger(order.quantity * order.unitCents),
      'Unsafe order amount',
    );
    db.prepare('INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      order.id,
      order.customerId,
      order.productId,
      order.date,
      order.quantity,
      order.unitCents,
      order.totalCents,
      id,
    );
  }
  for (const payment of batch.payments)
    db.prepare('INSERT INTO payments VALUES (?, ?, ?, ?)').run(
      payment.id,
      payment.orderId,
      payment.amountCents,
      id,
    );
  check(
    batch.inventory.length === batch.products.length,
    'Inventory coverage mismatch',
  );
  check(
    batch.payments.length === batch.orders.length,
    'Payment count mismatch',
  );
  check(
    scalar(
      db,
      `SELECT count(*) AS value FROM orders o
    JOIN products p ON p.id=o.product_id JOIN customers c ON c.id=o.customer_id
    JOIN payments pay ON pay.order_id=o.id
    WHERE o.batch_id=? AND p.batch_id=o.batch_id AND c.batch_id=o.batch_id
      AND pay.batch_id=o.batch_id AND o.unit_cents=p.price_cents
      AND pay.amount_cents=o.quantity*p.price_cents`,
      id,
    ) === batch.orders.length,
    'Order/payment/catalog reconciliation failed',
  );
  check(
    scalar(
      db,
      `SELECT count(*) AS value FROM inventory i
    WHERE i.batch_id=? AND i.opening-i.closing =
      (SELECT coalesce(sum(o.quantity),0) FROM orders o WHERE o.product_id=i.product_id)`,
      id,
    ) === batch.products.length,
    'Inventory reconciliation failed',
  );
  return (
    batch.orders.length +
    batch.payments.length +
    batch.products.length +
    batch.inventory.length
  );
}

/** Pipeline 3: SQL aggregation, checked independently against source quantity/catalog arithmetic. */
export function aggregateDailySales(db: DatabaseSync, batch: Batch): number {
  const id = batchId(batch);
  db.prepare(
    `INSERT INTO daily_sales
    SELECT ?, date, count(*), sum(quantity), sum(total_cents), ?
    FROM orders WHERE batch_id=? GROUP BY date`,
  ).run(batch.seed, id, id);
  const expected = batch.orders.reduce((sum, order) => {
    const product = batch.products.find((p) => p.id === order.productId);
    check(product !== undefined, 'Missing source product');
    return sum + order.quantity * product.priceCents;
  }, 0);
  check(Number.isSafeInteger(expected), 'Unsafe aggregate amount');
  const row = db.prepare('SELECT * FROM daily_sales WHERE batch_id=?').get(id);
  check(
    row?.['revenue_cents'] === expected &&
      row['order_count'] === batch.orders.length &&
      row['units'] ===
        batch.orders.reduce((sum, order) => sum + order.quantity, 0),
    'Daily sales reconciliation failed',
  );
  check(
    scalar(
      db,
      'SELECT sum(amount_cents) AS value FROM payments WHERE batch_id=?',
      id,
    ) === expected,
    'Daily payment reconciliation failed',
  );
  return 1;
}

export function runBatch(
  db: DatabaseSync,
  input: unknown,
  options: { datePolicy?: typeof sourceDatePolicy } = {},
): { batchId: string; replayed: boolean } {
  const identity = identitySchema.parse(input);
  const id = batchId(identity);
  const payload = JSON.stringify(input);
  check(payload !== undefined, 'Batch must be JSON serializable');
  let pipeline = 'validation';
  let inTransaction = false;
  const audit = db.prepare(
    'INSERT INTO audit(batch_id,pipeline,status,input_count,output_count,detail) VALUES (?,?,?,?,?,?)',
  );
  try {
    // RAW commits independently, so failed source evidence survives curated rollback.
    db.prepare(
      'INSERT OR IGNORE INTO raw_batches(batch_id,seed,ordinal,payload) VALUES (?,?,?,?)',
    ).run(id, identity.seed, identity.ordinal, payload);
    db.exec('BEGIN IMMEDIATE');
    inTransaction = true;
    const previous = db
      .prepare('SELECT payload,loaded FROM raw_batches WHERE batch_id=?')
      .get(id);
    check(
      previous?.['payload'] === payload,
      'Conflicting delivery for stable batch identity',
    );
    if (previous['loaded'] === 1) {
      audit.run(
        id,
        'batch',
        'REPLAYED',
        0,
        0,
        'Identical delivery; no data changed',
      );
      db.exec('COMMIT');
      inTransaction = false;
      return { batchId: id, replayed: true };
    }
    const batch = adaptInput(input, options.datePolicy);
    check(
      batch.date === arrivalDate(batch.ordinal),
      'Batch date must match arrival ordinal',
    );
    check(
      scalar(
        db,
        'SELECT count(*) AS value FROM raw_batches WHERE loaded=1 AND seed=CAST(? AS INTEGER)',
        String(batch.seed),
      ) === batch.ordinal,
      'Arrivals must load consecutively from zero',
    );
    stage(db, id, batch);
    const steps = [
      {
        name: 'customers',
        input: batch.customers.length,
        run: ingestCustomers,
      },
      {
        name: 'facts',
        input:
          batch.products.length +
          batch.inventory.length +
          batch.orders.length +
          batch.payments.length,
        run: loadFacts,
      },
      {
        name: 'daily_sales',
        input: batch.orders.length,
        run: aggregateDailySales,
      },
    ];
    for (const step of steps) {
      pipeline = step.name;
      const output = step.run(db, batch);
      if (step.name !== 'daily_sales')
        check(output === step.input, 'Pipeline count mismatch');
      audit.run(
        id,
        pipeline,
        'SUCCEEDED',
        step.input,
        output,
        'Counts and values reconciled',
      );
    }
    const counts = [
      ['customers', batch.customers.length],
      ['products', batch.products.length],
      ['inventory', batch.inventory.length],
      ['orders', batch.orders.length],
      ['payments', batch.payments.length],
    ] as const;
    for (const [table, expected] of counts) {
      // Table names come exclusively from the fixed internal allowlist above.
      check(
        scalar(
          db,
          `SELECT count(*) AS value FROM ${table} WHERE batch_id=?`,
          id,
        ) === expected,
        `${table} count mismatch`,
      );
    }
    db.prepare(
      `INSERT INTO history SELECT batch_id,entity,record_id,'INSERT',payload
      FROM staging_records WHERE batch_id=?`,
    ).run(id);
    db.prepare(
      `INSERT INTO history VALUES (?, 'daily_sales', ?, 'INSERT', ?)`,
    ).run(
      id,
      batch.date,
      JSON.stringify(
        db.prepare('SELECT * FROM daily_sales WHERE batch_id=?').get(id),
      ),
    );
    db.prepare('UPDATE raw_batches SET loaded=1 WHERE batch_id=?').run(id);
    db.exec('COMMIT');
    inTransaction = false;
    return { batchId: id, replayed: false };
  } catch (error) {
    if (inTransaction) db.exec('ROLLBACK');
    // Deliberately outside the failed warehouse transaction. Do not persist source text in error details.
    audit.run(
      id,
      pipeline,
      'FAILED',
      0,
      0,
      'Batch rejected; RAW retained; curated transaction rolled back',
    );
    throw error;
  }
}
