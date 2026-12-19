# Milestone 2: synthetic warehouse contract

This is a local, synthetic-only vertical slice of PROJECT_PLAN and ARCHITECTURE.
No external source, scheduler or repair agent is implemented. Milestone 3 adds
local synthetic fault scenarios and durable incidents below. The existing health
server is unchanged.

## Runtime and entry points

Node 22.18+ provides `node:sqlite` `DatabaseSync` (Node may print an experimental
SQLite warning). No SQLite package or additional dependency is needed. All local
TypeScript imports use `.ts` for NodeNext and direct Node execution.

- `generateBatch(seed, ordinal)` returns reproducible JSON-compatible source data.
- `openWarehouse(path)` opens/creates a strict SQLite database with foreign keys.
- `runBatch(db, unknownInput)` is the transactional execution boundary. It invokes
  `ingestCustomers`, `loadFacts`, and `aggregateDailySales` in that order. The three
  exported pipeline functions are building blocks, not standalone commit boundaries;
  callers must use `runBatch` for atomic loading and audit evidence.
- `npm run etl:demo -- --seed 42 --batches 3 --db nightwatch.sqlite` runs arrivals
  zero through two and prints JSON receipts and stored daily sales. Increasing
  `--batches` adds arrivals; previous successful arrivals replay without writes to
  warehouse data. The parent directory of the database must already exist.

## Version-one source contract

`src/synthetic.ts` defines the executable strict Zod contract (`batchSchema`) and
its inferred `Batch` type. Unknown fields, stringified numbers, fractions,
negative/nonfinite/oversized numbers, empty arrays and impossible dates are rejected.
Seed is an integer in 0..1,000,000,000; ordinal is in 0..3650, starting at zero.
Dates are explicit UTC calendar days, exactly YYYY-MM-DD. The arrival date is
2025-01-01 plus ordinal days, never derived from the execution clock.

Each batch contains:

| Field | Record contract |
| --- | --- |
| customers | Unique `id`, synthetic `name` |
| products | Unique `id`, synthetic `name`, positive integer `priceCents` |
| inventory | One `productId` per batch product, nonnegative integer `opening`, `closing` |
| orders | Unique `id`, batch-local `customerId` and `productId`, `date`, positive integer `quantity`, `unitCents`, `totalCents` |
| payments | Unique `id`, unique `orderId`, positive integer `amountCents`; exactly one settled payment for every order |

Individual numeric source values are capped at 1,000,000,000. Keys and names are
nonempty strings of at most 120 characters. Orders are single-product facts, not
multi-line baskets. There are no discounts, refunds, tax, currency conversion or
partial payments. All money is integer cents. Warehouse joins independently check
unit price against the product catalog and payment against quantity times catalog
price, not merely against the supplied order total. Inventory closing equals
opening minus sold units and cannot be negative. Daily sales validates SQL counts,
units and revenue against source quantity/catalog arithmetic, then separately
reconciles settled payments. Unsafe aggregate integers are rejected.

Generated batches contain two new customers, two new products with opening stock
100, four orders and four matching payments. These are disjoint arrival cohorts,
not updates to existing dimensions: inventory is the cohort's post-sale snapshot.
Stable keys include seed, ordinal, entity and row index. A fixed unsigned 32-bit
PRNG depends only on seed and ordinal, not global randomness or time. Thus any
arrival can be regenerated independently, but ingestion requires consecutive
successful ordinals per seed. Separate seeds may share a database and calendar day.

## Layers and commit semantics

| Layer | SQLite equivalent and evidence |
| --- | --- |
| RAW | `raw_batches`: stable batch identity, seed/ordinal, original JSON payload, loaded flag |
| STAGING | `staging_records`: validated entity JSON, primary-key uniqueness per entity and batch |
| CURATED | `customers`, `products`, `inventory`, `orders`, `payments`, `daily_sales`: STRICT types, primary/foreign keys, uniqueness and amount/stock CHECK constraints |
| HISTORY | `history`: one INSERT snapshot per staged record plus one computed daily-sales snapshot |
| AUDIT | `audit`: monotonic attempt sequence, batch ID, pipeline, status, input/output counts and safe detail |

Identity is `s{seed}:b{ordinal}`, unique also on `(seed, ordinal)`. The first RAW
payload is durable before `BEGIN IMMEDIATE`. Staging, all three curated pipelines,
record-count reconciliation, history, success audits and loaded flag commit in one
transaction. On failure they roll back together; the failure audit is then written
outside that transaction. Previous healthy batches are untouched. Failure audit
counts are zero committed input/output, not guessed partial processing counts.
Success facts counts cover catalog, inventory, orders and payments; daily-sales
input counts orders and output counts daily rows. An invalid identity or an input
that cannot be serialized as JSON is rejected before a stable RAW/audit record can
be assigned. Storage failures may prevent evidence writes and propagate to caller.

Successful replay requires the identical `JSON.stringify` payload (including key
and array order); it adds only a REPLAYED audit, not staging, history or curated
rows. A conflicting delivery under an existing identity is rejected and audited;
the first RAW payload remains authoritative. The conflicting payload is not stored.
A failed batch can retry its identical payload after an operational issue is
resolved. It cannot be silently corrected under the same identity: source correction
and quarantine policy are intentionally deferred. This is a dedicated version-one
database, not a migration system for other schemas. SQL values use parameter
binding; interpolated table names only come from fixed internal allowlists.

## Later mutation and pipeline evidence boundary

Future fault tests can clone a generated `Batch` and mutate a source field before
passing it as `unknown` to `runBatch`; contract violations are not normalized or
coerced into valid data. No fault switches are present in the production generator.
Pipeline evidence is queryable by batch ID in RAW, STAGING, HISTORY and AUDIT and
by `batch_id` in each curated table. Failed attempts retain first-source JSON and
the rejecting pipeline name, without falsely retaining earlier pipeline successes.
AUDIT is execution evidence, not an incident lifecycle or scheduling subsystem.

`test/warehouse.test.ts` covers deterministic generation, arithmetic, all three
incremental pipelines, joins, persisted replay, conflicts, isolated seeds, date
validation, source validation, bound strings, stock/payment faults and late
aggregation corruption rollback followed by retry. These are Milestone 2 integrity
tests, not Milestone 3 incident orchestration. Run `npm run check` and
`npm run format:check` with the supervising tool; no test result is implied by this
document.

## Milestone 3 incident contract

`IncidentService` in `src/incidents.ts` persists stable numeric incident IDs under
unique `(runId, deliveryId)` keys. Its typed delivery callback executes actual
work; its failure callback supplies the trusted disposition and pipeline/audit
context. Calls must be serialized by the local caller (no distributed worker
claim/lease protocol is implemented). Completed successful and failed deliveries
are deduplicated on reopen. A new run/delivery identity represents a later arrival,
not a silent correction of immutable RAW. Attempts are separate append-only rows;
a recovered incident retains every failed attempt and its original identity.

Incidents record UTC creation, severity, disposition, lifecycle status and outcome.
Attempt rows record UTC execution time, observed Node/SQLite error codes (or a
stable Zod/pipeline rejection category), rejecting pipeline, audit sequence and
sanitized audit snapshot. Zod issue codes and SQLite numeric codes are retained,
not arbitrary exception messages, file paths, field values or source JSON.
Synthetic scenarios use isolated in-memory SQLite fixtures and temporary source
files; these fixtures are removed after their sanitized evidence is durably copied
to the incident database. RAW rollback/immutability semantics remain unchanged
inside each fixture. Incident evidence does not claim that fixture audit IDs are
global warehouse IDs; the run/delivery and snapshot identify their context.

Only explicitly transient source failures with ENOENT, EAGAIN, EBUSY, ETIMEDOUT
or ECONNRESET retry. Configuration ENOENT never retries. Default policy is three
attempts with 10ms exponential backoff; validated limits are 1–5 attempts and
0–1000ms base delay. The demo uses 1ms and creates a real source file after the
first failed read. Exhaustion leaves an OPEN/REJECTED incident; later clean
arrival under a new delivery can succeed independently. No source-data, code or
configuration defect is automatically repaired or retried.

The explicit upstream v2 contract (`v2BatchSchema`) permits only real calendar
dates formatted YYYY/MM/DD and requires `version: 2`. This is deliberately not a
warehouse input upgrade: strict v1 still rejects those dates and unknown fields.
The observed compatibility failure is a code disposition, not corrupt upstream
data. No coercion or relaxation of v1 numeric/date validation is introduced.
Transformation failure uses a real SQLite aggregate-corruption trigger in its
isolated fixture; all other source scenarios mutate real generated batches.
Configuration/source scenarios attempt real file reads. Each fixture starts at
ordinal zero, so one quarantined RAW delivery cannot block unrelated scenarios.
