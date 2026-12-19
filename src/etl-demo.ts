import { parseArgs } from 'node:util';
import { z } from 'zod';
import { generateBatch } from './synthetic.ts';
import { openWarehouse, runBatch } from './warehouse.ts';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '42' },
    batches: { type: 'string', default: '3' },
    db: { type: 'string', default: 'nightwatch.sqlite' },
  },
});
const options = z
  .object({
    seed: z.coerce.number().int().min(0).max(1_000_000_000),
    batches: z.coerce.number().int().min(1).max(3651),
    db: z.string().min(1),
  })
  .parse(values);
const db = openWarehouse(options.db);
try {
  for (let ordinal = 0; ordinal < options.batches; ordinal++) {
    console.log(
      JSON.stringify(runBatch(db, generateBatch(options.seed, ordinal))),
    );
  }
  console.log(
    JSON.stringify({
      sales: db.prepare('SELECT * FROM daily_sales ORDER BY seed,date').all(),
    }),
  );
} finally {
  db.close();
}
