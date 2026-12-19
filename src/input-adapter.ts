import { z } from 'zod';
import { batchSchema, calendarDate } from './synthetic.ts';
import { sourceDatePolicy } from './date-policy.ts';

const slashDate = z
  .string()
  .regex(/^\d{4}\/\d{2}\/\d{2}$/)
  .refine(
    (value) => calendarDate.safeParse(value.replaceAll('/', '-')).success,
  );
export const v2BatchSchema = batchSchema
  .extend({
    version: z.literal(2),
    date: slashDate,
    orders: z
      .array(batchSchema.shape.orders.element.extend({ date: slashDate }))
      .min(1),
  })
  .strict();
export function adaptInput(
  input: unknown,
  policy: typeof sourceDatePolicy = sourceDatePolicy,
) {
  if (
    policy === 'v1-only' ||
    !input ||
    typeof input !== 'object' ||
    !('version' in input)
  )
    return batchSchema.parse(input);
  const { version, ...batch } = v2BatchSchema.parse(input);
  if (version !== 2) throw new Error('Unsupported source version');
  return batchSchema.parse({
    ...batch,
    date: batch.date.replaceAll('/', '-'),
    orders: batch.orders.map((order) => ({
      ...order,
      date: order.date.replaceAll('/', '-'),
    })),
  });
}
