import { z } from 'zod';

const integer = z.number().int().min(0).max(1_000_000_000);
const key = z.string().min(1).max(120);
export const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  }, 'Invalid calendar date');
export const identitySchema = z.object({
  seed: integer,
  ordinal: integer.max(3650),
});
export const batchSchema = identitySchema
  .extend({
    date: calendarDate,
    customers: z.array(z.object({ id: key, name: key }).strict()).min(1),
    products: z
      .array(
        z
          .object({ id: key, name: key, priceCents: integer.positive() })
          .strict(),
      )
      .min(1),
    inventory: z
      .array(
        z
          .object({ productId: key, opening: integer, closing: integer })
          .strict(),
      )
      .min(1),
    orders: z
      .array(
        z
          .object({
            id: key,
            customerId: key,
            productId: key,
            date: calendarDate,
            quantity: integer.positive(),
            unitCents: integer.positive(),
            totalCents: integer.positive(),
          })
          .strict(),
      )
      .min(1),
    payments: z
      .array(
        z
          .object({ id: key, orderId: key, amountCents: integer.positive() })
          .strict(),
      )
      .min(1),
  })
  .strict();
export type Batch = z.infer<typeof batchSchema>;
export type Identity = z.infer<typeof identitySchema>;
export function batchId({ seed, ordinal }: Identity): string {
  return `s${seed}:b${ordinal}`;
}
export function arrivalDate(ordinal: number): string {
  return new Date(Date.UTC(2025, 0, 1 + ordinal)).toISOString().slice(0, 10);
}

/** No clock, network, personal data, or global random state. Ordinals start at zero. */
export function generateBatch(seed: number, ordinal: number): Batch {
  identitySchema.parse({ seed, ordinal });
  let state = (seed ^ Math.imul(ordinal + 1, 2654435761)) >>> 0;
  const next = (limit: number): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % limit;
  };
  const prefix = batchId({ seed, ordinal });
  const date = arrivalDate(ordinal);
  const customers = Array.from({ length: 2 }, (_, i) => ({
    id: `${prefix}:c${i}`,
    name: `Synthetic customer ${i}`,
  }));
  const products = Array.from({ length: 2 }, (_, i) => ({
    id: `${prefix}:p${i}`,
    name: `Synthetic product ${i}`,
    priceCents: 100 + next(9900),
  }));
  const orders = Array.from({ length: 4 }, (_, i) => {
    const product = products[i % 2]!;
    const quantity = 1 + next(4);
    return {
      id: `${prefix}:o${i}`,
      customerId: customers[i % 2]!.id,
      productId: product.id,
      date,
      quantity,
      unitCents: product.priceCents,
      totalCents: quantity * product.priceCents,
    };
  });
  return batchSchema.parse({
    seed,
    ordinal,
    date,
    customers,
    products,
    orders,
    payments: orders.map((order, i) => ({
      id: `${prefix}:pay${i}`,
      orderId: order.id,
      amountCents: order.totalCents,
    })),
    inventory: products.map((product) => ({
      productId: product.id,
      opening: 100,
      closing:
        100 -
        orders
          .filter((order) => order.productId === product.id)
          .reduce((sum, order) => sum + order.quantity, 0),
    })),
  });
}
