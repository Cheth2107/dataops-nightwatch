import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateBatch } from './synthetic.ts';
import type {
  openWarehouse as OpenWarehouse,
  runBatch as RunBatch,
} from './warehouse.ts';

/** Protected host fixture. Candidate policy must accept v2; never adapt expectations to its declaration. */
export async function validateCandidate(root: string): Promise<void> {
  const candidate = (await import(
    pathToFileURL(resolve(root, 'src/warehouse.ts')).href
  )) as {
    openWarehouse: typeof OpenWarehouse;
    runBatch: typeof RunBatch;
  };
  const batch = generateBatch(42, 0);
  const v2 = {
    ...batch,
    version: 2,
    date: batch.date.replaceAll('-', '/'),
    orders: batch.orders.map((order) => ({
      ...order,
      date: order.date.replaceAll('-', '/'),
    })),
  };
  for (const input of [batch, v2]) {
    const db = candidate.openWarehouse(':memory:');
    try {
      assert.equal(
        db.prepare('SELECT count(*) AS n FROM orders').get()?.['n'],
        0,
      );
      candidate.runBatch(db, input);
      assert.deepEqual(
        {
          ...db
            .prepare('SELECT order_count,units,revenue_cents FROM daily_sales')
            .get(),
        },
        {
          order_count: batch.orders.length,
          units: batch.orders.reduce((sum, order) => sum + order.quantity, 0),
          revenue_cents: batch.orders.reduce(
            (sum, order) => sum + order.totalCents,
            0,
          ),
        },
      );
      for (const table of [
        'customers',
        'products',
        'inventory',
        'orders',
        'payments',
      ] as const)
        assert.equal(
          db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.['n'],
          batch[table].length,
        );
      assert.equal(candidate.runBatch(db, input).replayed, true);
      assert.equal(
        db.prepare('PRAGMA integrity_check').get()?.['integrity_check'],
        'ok',
      );
    } finally {
      db.close();
    }
  }
  const invalid: unknown[] = [
    ...[
      '2025/02/29',
      '2025/13/01',
      '2025/01/32',
      '2025/1/01',
      '2025-01-01',
      'garbage',
    ].map((date) => ({ ...v2, date })),
    {
      ...v2,
      orders: [{ ...v2.orders[0], date: '2025/02/30' }, ...v2.orders.slice(1)],
    },
    { ...v2, version: 3 },
    { ...v2, unexpected: true },
    { ...v2, payments: [] },
    { ...v2, customers: [...v2.customers, v2.customers[0]] },
    {
      ...v2,
      orders: [{ ...v2.orders[0], quantity: '2' }, ...v2.orders.slice(1)],
    },
    {
      ...v2,
      orders: [
        { ...v2.orders[0], customerId: 'absent' },
        ...v2.orders.slice(1),
      ],
    },
    {
      ...v2,
      payments: [
        { ...v2.payments[0], amountCents: 1 },
        ...v2.payments.slice(1),
      ],
    },
    { ...v2, date: '2025/01/02' },
  ];
  for (const input of invalid) {
    const db = candidate.openWarehouse(':memory:');
    try {
      assert.throws(() => candidate.runBatch(db, input));
      assert.equal(
        db.prepare('SELECT count(*) AS n FROM orders').get()?.['n'],
        0,
      );
      assert.equal(
        db.prepare('SELECT count(*) AS n FROM daily_sales').get()?.['n'],
        0,
      );
    } finally {
      db.close();
    }
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const root = process.argv[2];
  if (!root) throw new Error('Candidate root required');
  await validateCandidate(root);
}
