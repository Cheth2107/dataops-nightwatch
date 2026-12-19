# DataOps NightWatch

Your pipelines run overnight. So does your AI engineering team.

The project includes a strict TypeScript synthetic SQLite warehouse with three
incremental ETL pipelines, plus the original Express localhost health endpoint. See
[development progress](docs/PROGRESS.md) for implementation and integration
status.

## Run locally

Requires Node.js 22.18 or later and npm.

```sh
npm ci
npm run dev
```

Optionally copy `.env.example` to `.env` and set `PORT` (default `3000`, integer
1–65535). No credentials are required. The server binds only to `127.0.0.1`.
Open `http://127.0.0.1:3000/health`: a live server returns HTTP 200 with
`{"status":"ok"}`. The endpoint checks HTTP process liveness.

```sh
npm run check
npm run format:check
npm run build
npm start
```

`check` runs strict typechecking, ESLint, the Vitest HTTP smoke test, and build.
The smoke test uses an ephemeral loopback port. `npm run format` applies Prettier;
existing planning documents are excluded. Build output is written to `dist/`.
Stop the server with Ctrl+C.

## Synthetic ETL quick start (Milestone 2)

With Node 22.18+ and the existing dependencies installed:

```sh
npm run etl:demo -- --seed 42 --batches 3 --db nightwatch.sqlite
```

This creates three reproducible daily arrival cohorts (2025-01-01 through
2025-01-03): 6 customers, 6 products, 6 stock snapshots, 12 orders, 12 payments
and 3 daily-sales rows. Rerunning the command safely replays existing batches;
use `--batches 4` to add the next arrival. The database parent directory must exist.
No credentials or environment files are read by the ETL CLI. SQLite files are
ignored by Git; Node may emit its experimental SQLite warning.

The customer, order/payment and daily-sales pipelines reconcile integer cents,
joins, stock and counts in one transaction. Failed attempts retain RAW and audit
evidence without partial curated output. See [ETL input and evidence contracts](docs/ETL_CONTRACT.md)
for layer tables, identity, replay limitations and later mutation boundaries.
`test/warehouse.test.ts` supplies deterministic, reconciliation, replay and rollback
tests. Milestone 3 incident orchestration is not implemented.

## Development and disclosure

Tirion is the primary coding tool and wrote the application starter. Codex
assisted with planning, local configuration, review, and verification.

See [CONTRIBUTING](CONTRIBUTING.md), [SECURITY](SECURITY.md), and the
[MIT license](LICENSE).
