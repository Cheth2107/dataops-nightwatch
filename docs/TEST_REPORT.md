# Verification record

Environment on December 19, 2026: Node.js 26.13.1, npm 9.9.4 and Windows.

| Test ID | Expected | Observed | Status | Evidence |
| --- | --- | --- | --- | --- |
| ENV-01 | Tirion responds through its configured live provider | Read-only provider probe finished | Passed | Tirion 0.5.0.983 session `sess_2de4da819d06eaeb` |
| ENV-02 | Published Omega CLI can drain a scheduled SQLite run | Echo agent ran successfully from the SQLite queue | Passed | Omega 1.5.0 readiness probe |
| ENV-03 | Serialized Omega checkpoint resumes at the unfinished node | A new runner executed the second tool step only | Passed | Omega 1.5.0 package-level probe |
| BUILD-01 | Types, lint and TypeScript build succeed | All checks succeeded | Passed | `npm run check` |
| HTTP-01 | A local server returns HTTP 200 and JSON liveness | Passed with loopback network access. The default sandbox returned EACCES before reaching the server. | Passed | `test/health.test.ts` |
| ETL-01 | All three pipelines process three healthy cohorts | Seed 42 loaded 12 orders and produced three verified daily sales totals | Passed | `npm run etl:demo -- --seed 42 --batches 3 --db nightwatch.sqlite` |
| ETL-02 | Repeating a healthy delivery preserves results | Rerun reported three replays and identical daily totals | Passed | Run ETL-01 twice against the same SQLite file |
| ETL-03 | Invalid records and aggregation mismatches roll back atomically | Warehouse cases passed, including source schema rejection, relational checks and rollback | Passed | `test/warehouse.test.ts` |
| INT-01 | Ten real synthetic faults create durable incident records | Nine open incidents and one restored source after two attempts | Passed | `npm run incidents:demo -- --run local-scenario-check` |
| INT-02 | Concurrent identical deliveries share execution | One attempt and one incident record | Passed | `test/incidents.test.ts` |
| CI-01 | Clean CI installation and checks work on Node 22.18 | Linux GitHub Actions run succeeded on ETL baseline | Passed | [Actions run 50485179124](https://github.com/Cheth2107/dataops-nightwatch/actions/runs/50485179124) |
| COV-01 | Full source scope included in LCOV generation | 35 tests passed and 86.10% line coverage on the incident baseline | Passed | `npm run coverage` |
| DEP-01 | Verify replacement of vulnerable test dependencies | npm audit reported zero advisories after installing Vitest 5.1.2 | Passed | `npm audit --json` |
| OMEGA-01 | Five real framework nodes receive and persist preceding decisions | All five ran through a real synthetic incident with a scripted test-only model | Passed | `test/nightwatch.test.ts` |
| OMEGA-02 | Reopen from Diagnostic checkpoint without double work | Remaining three agents executed, with one stored diagnosis and no duplicate cohort | Passed | `test/nightwatch-schedule.test.ts` |
| REPORT-01 | Export actual persisted scenario evidence | Three formats agreed on ten incidents, nine open and one recovered | Passed | `npm run report` against the incident demo database |
| SONAR-01 | Refuse results from an unrelated source revision | All three contract tests passed. Public API smoke test confirmed a 40-character revision. | Passed | `test/sonar-quality.test.ts` |
| SHIFT-01 | Live, unattended application runs six hours | Qualifying run pending | Pending | No qualifying run artifacts exist yet |

The Omega probes verify the installed framework using built-in or deterministic tools. Application-level agent, provider, crash recovery, runtime Tirion and SonarQube verification are pending.
