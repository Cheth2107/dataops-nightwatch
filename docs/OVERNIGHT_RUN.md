# Overnight operation

1. Configure [local Ollama](OLLAMA_SETUP.md) or OpenAI for Omega in the ignored
   local `.env`. For bounded Tirion proposals, configure the CLI separately and
   use its absolute path.
2. Verify the installation with `npm run check`. Exercise the local scheduler
   and report separately using `npm run nightshift -- --smoke-seconds 4`.
3. Before a qualifying run, approve the actual duration, model budget and GitHub
   write permissions. Keep the host awake, powered and connected throughout.
4. Start the real-time session:

   ```sh
   npm run nightshift -- --duration-hours 6 --interval-minutes 10
   ```

Five bounded Omega model calls are possible per incident; optional Tirion
remediation can make its own bounded provider request for eligible incidents.
The default six-hour schedule reserves at most 185 Omega model calls. Set
`--max-model-calls` to an approved lower ceiling if needed. After reaching the
limit, NightWatch records the failure and continues the synthetic pipeline schedule.
An unattended interval cannot use the scripted model. Leave the session alone
and perform manual crash recovery in a separate database.

If you approved GitHub draft writes for the session, configure the scoped token
and add `--publish-drafts`. See the [review setup](GITHUB_REVIEW.md).

The command prints a unique run location under `runs/`. That location contains
the SQLite evidence database, `events.jsonl`, `nightshift.log`, and the three
morning-report formats. Point the dashboard at the database with
`NIGHTWATCH_DATABASE` for inspection afterward.

Use **Settings → Next shift** to save the schedule interval, live duration,
transient retry limit, and enabled scenarios. The runner loads the settings
once when it starts. Explicit `--duration-hours` and `--interval-minutes`
override the saved defaults. The dashboard and runner use
`nightwatch-settings.sqlite` by default. Set the same `NIGHTWATCH_SETTINGS_DB`
for both if they run from different directories.

With SonarQube configured, pass `--sonar-revision FULL_COMMIT_SHA` to capture the
matching main-branch gate and findings at the end of a live shift. Candidate
findings and approval decisions are recorded when their draft status is checked.

```sh
npm run nightshift -- --verify runs/<session-directory>/events.jsonl
```

The verifier checks event order, identifiers, distinct completed epochs, work
cadence, and both monotonic and wall-clock duration. It cannot establish whether
a person intervened. Interrupted and scripted sessions do not qualify.

After verifying the real run, review the evidence for sensitive content and
commit the sanitized log and summary under `runs/evidence/`. Keep the originals
in the ignored run directory.
