# DataOps NightWatch morning report

Generated 2026-12-19T16:46:18.570Z.

Session 60055c42-0bea-4c9b-818b-627f2bc5a37d · development-smoke · 0.19 elapsed minutes
Started 2026-12-19T16:46:07.416Z. Ended 2026-12-19T16:46:18.556Z.

Good morning. Review the pipeline activity and incidents that still need attention.

## Operations

- 33 committed pipeline executions across 11 completed scheduled epochs.
- 10 open incidents, 1 recovered sources, and 11 failed attempts.
- 66 handoff events, 88 saved checkpoints, and 0 warehouse replays.
- 0 live Omega model call attempts out of 55 total recorded calls.
- 0 Tirion receipts and 0 locally validated candidates pending remote checks.

## Incidents

| ID | Scenario | Status | Attempts | Last error code |
| --- | --- | --- | --- | --- |
| 1 | date-mismatch | OPEN | 1 | ZOD_VALIDATION |
| 2 | invalid-numeric | OPEN | 1 | ZOD_VALIDATION |
| 3 | duplicates | OPEN | 1 | ERR_SQLITE_ERROR |
| 4 | missing-values | OPEN | 1 | ZOD_VALIDATION |
| 5 | schema-drift | OPEN | 1 | ZOD_VALIDATION |
| 6 | foreign-relationship | OPEN | 1 | ERR_SQLITE_ERROR |
| 7 | count-reconciliation | OPEN | 1 | PIPELINE_REJECTION |
| 8 | transformation-defect | OPEN | 1 | PIPELINE_REJECTION |
| 9 | configuration-path | OPEN | 1 | ENOENT |
| 11 | date-mismatch | OPEN | 1 | ZOD_VALIDATION |
| 10 | source-unavailable | RESOLVED | 2 | ENOENT |

- Incident 1 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 2 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 3 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 4 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 5 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 6 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 7 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 8 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 9 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 11 diagnosis (low confidence): Synthetic failure injected by the development exercise
- Incident 10 diagnosis (low confidence): Synthetic failure injected by the development exercise

## Agent decisions

- Monitoring recorded 11 structured decisions.
- Diagnostic recorded 11 structured decisions.
- Resolution recorded 11 structured decisions.
- Validation recorded 11 structured decisions.
- Reporting recorded 11 structured decisions.
