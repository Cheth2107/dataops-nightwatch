# Bounded date remediation (Milestones 5 / local part of 6)

Default: disabled. No remote quality gate, Sonar verification, PR creation, merge,
network grant, arbitrary code generation or shell command generation is implemented.
A local success is `AWAITING_REMOTE_CHECKS`, never `VERIFIED` or `PR_CREATED`.

## Preconditions and commands

Use Node >=22.18, Git, already-installed dependencies and an existing original
NightWatch workspace. Run from its root. These implementation files must be in
committed HEAD before a real candidate can validate: detached worktrees deliberately
exclude uncommitted changes. This implementation does not commit for you.

Offline verification:

```powershell
npm run check
```

After a separately reviewed commit, genuine provider verification is opt-in:

```powershell
$env:TIRION_EXECUTABLE = 'C:\absolute\path\to\tirion.exe'
node src/remediation-demo.ts --live-provider
```

Replace the example with your installed absolute executable. Provision the CLI's
provider configuration independently; no `.env` or credentials are read by this
application's worker. The CLI itself necessarily uses its configured provider
credentials. Do not put credentials in prompts or configure ambient repository
context injection. Ensure `reports` exists and retain its SQLite database.
The direct demo uses a real synthetic rejection without requiring live Omega.
It is separate from normal check/report/scheduling commands.

The worker invokes an argument array, never a shell:
`--prompt <synthetic JSON> --mode ask --access manual --deny-tool *
--no-subagents --shell-sandbox required --prompt-permission-mode fail-on-ask
--timeout 60 --format result-json --max-model-requests 1
--no-memory-auto-save --ephemeral`.
These flags and receipt fields follow the installed Tirion Help CLI reference and
headless-internals documentation. Unknown/incompatible receipt shapes fail closed;
this is not a claim that an installed provider has been verified.

## Boundaries

Omega's awaited typed `stepHooks.beforeNode` callback runs the worker immediately
before Validation, after Resolution. It also covers checkpoint resume. Failed or
unsupported candidates escalate. Existing model-only workflows remain advisory.
Successful local candidates wait for independently implemented remote checks.

Only date-mismatch/code incidents are eligible. Stable incident identity and
committed revision determine a SHA-256 attempt key. SQLite `remediation_attempts`
records one attempt, revision, outcome, receipt, session, exact patch and retained
worktree path. A crash leaves a non-retryable attempt; reruns fail closed. Other
categories do not invoke Tirion. Provider subprocess: 70-second host deadline;
Git: 15 seconds per call; validator: 30 seconds; suite: 60 seconds. Combined output
is capped at 128 KiB per subprocess. Only OS path/temp variables are inherited;
no application/API secrets or shell network/grant flags are forwarded.

The provider sees only a synthetic date contract, fixed one-line declaration
scope, deterministic named incident and fixed sanitized failure evidence. Its
working directory is fresh and empty, not the Git worktree. Tool access is denied,
subagents disabled, manual permission requests fail. Receipts with tool activity,
approval bypass, sandbox/MCP degradation, errors or incomplete work are rejected.
Provider text must be exactly the strict JSON proposal; only the reviewed new
literal is accepted. There is no automatic fallback proposal.

The host creates a detached worktree from committed HEAD and applies the actual
reviewed before/after strings to `src/date-policy.ts`. Before running any fixed
validator it verifies exact source bytes and a single changed path; repeats after
validation. No model-supplied commands or generated code execute. The trusted,
protected host validator uses independent synthetic fixtures and clean in-memory
SQLite; it requires v1 AND v2 success, exact totals/counts, replay, integrity and
rejection/rollback for invalid dates and business constraints. The fixed installed
Vitest runner also runs the committed candidate suite without npm lifecycle or
installation. Worktrees are retained for human inspection; no auto-cleanup deletes
evidence. Dependencies are linked outside the candidate tree.

Main declares `v1-only` and genuinely rejects v2. Candidate changes only that
literal to `v1-and-v2-slash-iso`. Both schemas remain strict; only validated v2
calendar date spelling is normalized before the unchanged business checks.
Legacy incident regression tests explicitly select `dateFixture: 'legacy-v1-only'`;
independent accepted-v2 fixtures never use that override. Scheduler fixtures can
select the same option; production defaults continue using the current policy.

## Genuine limitations

The integrated development proof ran Omega with a scripted test model and real
Tirion session `sess_df0c1797971a05d2`. The candidate based on `e5a872c`
passed the detached test suite and independent validator, reaching
`AWAITING_REMOTE_CHECKS`. Remote verification remains pending. A hostile local
OS/user or already-compromised trusted committed
HEAD/dependencies is outside this boundary. CLI configuration is an operator
precondition, not a substitute for OS isolation; the receipt is an attestation,
not a cryptographic proof. Abnormal termination may retain an empty directory or
a worktree and RUNNING row, requiring human inspection, not automatic retry.
Remote Sonar checks and PR publishing remain unimplemented intentionally.
