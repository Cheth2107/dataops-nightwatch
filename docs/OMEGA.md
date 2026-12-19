# Milestone 4: bounded Omega workflow

This is a short local demonstration, **not** a six-hour night shift or evidence
of a qualifying run. No live provider run is implied by offline checks.

## Run

Use Node.js 22.18+ with the project's existing dependencies installed. Configure
runtime OpenAI credentials in your local `.env` before deliberately running live;
never commit that file. Set `OPENAI_API_KEY` in the runtime environment; the default
model is `openai:gpt-4o-mini`. No key is read during deterministic tests.
`NightWatch` constructs its default OpenAI provider and
reads configuration only at runtime. Inject `testProvider` into its constructor
for offline workflow tests; the scheduler accepts an injected workflow instance.
The database's parent directory must already exist.

```sh
node --env-file-if-exists=.env src/nightwatch-cli.ts live nightwatch.sqlite 1000 2
node --env-file-if-exists=.env src/nightwatch-cli.ts resume nightwatch.sqlite <runId>
```

Replace `<runId>` with an actual stored/printed workflow identity, not a scenario
name. Live mode permits 1–10 epochs and intervals of 1–10000 milliseconds; model
latency is additional. It exits after that bounded count, or on the first error.
There is no six-hour mode, background daemon, automatic repair or remote PR step.
The live command makes real model calls and may incur provider charges. The CLI
prints generated run identities/counts, never caught exceptions or credentials.

## Schedule and recovery

`NightWatchScheduler.tick(intervalMs, now?)` calls the actual
`planOmegaDurableTaskSchedule` exported by `@future-agi/omega-core` 1.5.0.
Omega determines whether the interval is due and supplies the epoch identity;
SQLite's `nightwatch_schedule_epochs` retains it before any work starts. Its rows
record arrival ordinal, scheduled time, rotating scenario, stable workflow id and
completion. The ordinal is part of the planner's epoch prefix to avoid collisions
at subsecond intervals. Run one scheduler writer per database.

Each epoch sequentially loads `generateBatch(404, ordinal)` through the real
`runBatch` warehouse, then executes one rotating real `runScenario` failure in its
isolated warehouse. Incident evidence stays in the scheduler database. Workflow
identity is `<epochId>:<scenario>` and is also the incident's `runId`. The ten
scenarios rotate in their declared order, including bounded transient recovery.
Healthy arrivals are consecutive from zero; use a dedicated scheduler database.

An incomplete epoch is processed before any new scheduling decision. Healthy
batch replay and incident-delivery deduplication reconcile existing effects;
`NightWatch.execute` reopens the same durable workflow identity rather than
creating another run. Only a terminal RESOLVED or ESCALATED return completes the
epoch; WAITING stays incomplete. `resume` reopens an existing workflow directly and marks its associated
scheduler epoch complete after a terminal return. A model call may repeat if the
process is killed before its checkpoint, but agents have no tools or side effects.
A nonexistent run fails closed. After a stop before workflow creation, rerun `live`
against the same database instead.
SQLite may print Node's experimental-feature warning.

The workflow contract is `new NightWatch(db, { testProvider? })`,
`execute(runId, incident, { pauseAfter? })` and `resume(runId)`, both asynchronous
and returning a stage string. Future recovery and long-duration milestones still
need their own separately observed end-to-end evidence.

## Safety and package boundaries

All five specialists run as distinct Omega agent nodes, using
`defineWorkflow(...).workflow` and `AgentWorkflowRunner`. Append-only
`nw_checkpoints` stores real Omega snapshots; `nw_handoffs` stores Zod-validated
identities, lifecycle states, routing, timestamps, attempts and evidence references.
Checkpoint and successful handoff projection writes share a SQLite transaction.
Terminal errors emit deterministic safety records (null model decision), not claims
that an unavailable specialist executed. Malformed JSON fails closed without retry.
All lifecycle names are typed; VERIFIED and PR_CREATED are not falsely emitted.

Model recommendations never authorize remediation: code awaits next-milestone
integration, data requests quarantine/escalation (no quarantine mutation yet),
configuration and unrecovered outages escalate, and only observed recovered
transients resolve. No code candidate is run. Agents have one model turn, 180 output
tokens, no tools, no retries, 20-second step and 110-second workflow limits.

The installed `@future-agi/omega` 1.5.0 package is a CLI distribution without an
SDK export declaration. The verified programmatic workflow, provider and scheduling
APIs are exported by `@future-agi/omega-core` 1.5.0; no `@omega` imports are used.
The scheduling planner computes due epochs; the local CLI drives it and SQLite
persists the dispatch state. This is not an external Omega daemon or an exactly-once
model billing guarantee. Automated tests use explicitly injected scripted providers
through the real Omega workflow; no live provider verification was performed.
