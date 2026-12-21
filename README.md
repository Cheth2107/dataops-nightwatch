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
tests.

## Synthetic incidents (Milestone 3)

```sh
npm run incidents:demo -- --db incidents.sqlite --run demo-1
```

Runs ten genuine local failures: upstream v2 date incompatibility, numeric type,
unique key, required value, schema drift, foreign key, payment count,
SQL transformation reconciliation, missing configuration file and unavailable
source file. The source appears after the first bounded retry; all other failures
remain open. No external services, credentials or environment files are used.
The CLI prints stored incident receipts, not expected scenario labels.

The database retains `incidents`, append-only `incident_attempts` and completed
`incident_deliveries`. Repeating the same run and delivery returns the original
incident without executing again; choose a new `--run` for another independent run.
The typed `IncidentService` supplies durable execution and failure evidence to
the Omega workflow.
See the [incident contract](docs/ETL_CONTRACT.md#milestone-3-incident-contract)
for retry, evidence and isolation semantics. Tests cover every scenario, durable
replay, exhaustion, later clean arrival and redaction.

## Scheduled Omega demonstration

Configure [local Ollama with Qwen 2.5 7B](docs/OLLAMA_SETUP.md) or set
`OPENAI_API_KEY` in the ignored local `.env`, then run two scheduled synthetic
epochs:

```sh
npm run omega:demo -- live nightwatch.sqlite 1000 2
npm run report -- --db nightwatch.sqlite
```

Omega runs five specialists, passes structured decisions between them, and
stores checkpoints and handoffs. The report command writes Markdown, HTML
and JSON to a new directory under `reports/`. See
[Omega setup and recovery](docs/OMEGA.md) for resume commands and current
verification limits.

## Operations dashboard

```sh
npm ci --prefix frontend
npm run build --prefix frontend
npm run build
npm start
```

Open the localhost address printed by the server. Set `NIGHTWATCH_DATABASE`
to the database printed by a development or live Night Shift session to view its
pipelines, incidents, agents, checkpoints, and downloads.

![Operations overview using stored synthetic executions from a development smoke run](docs/dashboard.png)

For a quick real-time development exercise, run
`npm run nightshift -- --smoke-seconds 4`. This mode uses a scripted test model.
To enable the dashboard's local synthetic-load button, set
`NIGHTWATCH_DATABASE=nightwatch-demo.sqlite` and `NIGHTWATCH_DEMO_WRITES=1`.
The button writes to that dedicated database.
For live operation and a separate process-stop demonstration, see
[overnight run instructions](docs/OVERNIGHT_RUN.md) and
[crash recovery](docs/CRASH_RECOVERY.md).

## Development and disclosure

```mermaid
flowchart LR
  Schedule[Omega scheduler] --> ETL[Synthetic SQLite ETL]
  ETL --> Monitor[Monitoring]
  Monitor --> Diagnose[Diagnostic]
  Diagnose --> Resolve[Resolution]
  Resolve --> Tirion[Restricted Tirion worker]
  Resolve --> Validate[Validation]
  Tirion --> Validate
  Validate --> Review[GitHub and SonarQube checks]
  Validate --> Report[Reporting]
  Report --> Dashboard[Dashboard and morning exports]
```

Tirion is the primary coding tool and authored the application starter, ETL,
incident service, Omega workflow, bounded remediation and draft review
implementation. Codex assisted with planning, integration, dashboard,
reporting, review, and verification.

See [CONTRIBUTING](CONTRIBUTING.md), [SECURITY](SECURITY.md), and the
[MIT license](LICENSE).
