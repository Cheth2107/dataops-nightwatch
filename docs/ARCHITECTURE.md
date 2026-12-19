# Proposed architecture

```mermaid
flowchart LR
  Omega[Omega scheduler] --> ETL[Synthetic ETL]
  ETL --> DB[(SQLite warehouse)]
  ETL --> Monitor[Monitoring agent]
  Monitor --> Diagnose[Diagnostic agent]
  Diagnose --> Resolve[Resolution agent]
  Resolve --> Validate[Validation agent]
  Resolve --> Tirion[Isolated Tirion worker]
  Tirion --> Validate
  Validate --> Remote[GitHub and SonarQube checks]
  Validate --> Report[Reporting agent]
  Monitor --> Ops[(Operational records)]
  Validate --> Ops
  Ops --> Report
  Ops --> API[Local REST API]
  API --> Web[React dashboard]
  Report --> Files[Markdown / HTML / JSON]
```

Seed plus arrival ordinal identifies each batch. Ingest seeded JSON into RAW, validate in STAGING, load CURATED in a transaction, write HISTORY for changes and AUDIT for counts and failures. Use stable warehouse keys, integer cents, explicit calendar validation and foreign keys. Keep failed audit records when a warehouse transaction rolls back.

Omega owns the schedule, agent runs and durable step state. Persist session/run, incident and correlation IDs, agent, previous and next stage, attempt, evidence references and time in typed handoffs. Stages include DETECTED, DIAGNOSING, DIAGNOSED, REMEDIATING, VALIDATING, VALIDATION_FAILED, VERIFIED, PR_CREATED, RESOLVED and ESCALATED.

Route invalid data to quarantine or escalation, transient failures to bounded backoff, and explicitly eligible defects to Tirion. Use sanitized prompts and an independently enforced worker boundary. Validate the candidate against protected fixtures and baseline checks in a clean environment. Require fresh revision-specific remote signals. Create a draft where checks require a PR. Never merge automatically.

Store side-effect intents and receipts with stable identities. On restart, reconcile loads, branches, commits and PRs before repeating work. Project durable events into SQLite for a localhost dashboard with polling and generate reports from the same facts. The run verifier checks elapsed time, ordering and duplicates. Keep the crash demonstration separate from the qualifying run.
