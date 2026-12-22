# DataOps NightWatch morning report

Generated 2026-12-21T23:30:59.271Z.

Session da668fc0-c39a-46c3-b648-c35a29297cf9 · live · 360.00 elapsed minutes
Omega model ollama:qwen2.5:7b
Started 2026-12-21T17:30:59.111Z. Ended 2026-12-21T23:30:59.229Z.

Good morning. Review the pipeline activity and incidents that still need attention.

## Operations

- 108 committed pipeline executions across 36 completed scheduled epochs.
- 33 open incidents, 3 recovered sources, and 36 failed attempts.
- 216 handoff events, 288 saved checkpoints, and 0 warehouse replays.
- 180 live Omega model call attempts out of 180 total recorded calls.
- 0 Tirion receipts and 0 locally validated candidates pending remote checks.

## Pending PR approvals

No pending approval records.

## SonarQube findings

No SonarQube evidence recorded.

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
| 12 | invalid-numeric | OPEN | 1 | ZOD_VALIDATION |
| 13 | duplicates | OPEN | 1 | ERR_SQLITE_ERROR |
| 14 | missing-values | OPEN | 1 | ZOD_VALIDATION |
| 15 | schema-drift | OPEN | 1 | ZOD_VALIDATION |
| 16 | foreign-relationship | OPEN | 1 | ERR_SQLITE_ERROR |
| 17 | count-reconciliation | OPEN | 1 | PIPELINE_REJECTION |
| 18 | transformation-defect | OPEN | 1 | PIPELINE_REJECTION |
| 19 | configuration-path | OPEN | 1 | ENOENT |
| 21 | date-mismatch | OPEN | 1 | ZOD_VALIDATION |
| 22 | invalid-numeric | OPEN | 1 | ZOD_VALIDATION |
| 23 | duplicates | OPEN | 1 | ERR_SQLITE_ERROR |
| 24 | missing-values | OPEN | 1 | ZOD_VALIDATION |
| 25 | schema-drift | OPEN | 1 | ZOD_VALIDATION |
| 26 | foreign-relationship | OPEN | 1 | ERR_SQLITE_ERROR |
| 27 | count-reconciliation | OPEN | 1 | PIPELINE_REJECTION |
| 28 | transformation-defect | OPEN | 1 | PIPELINE_REJECTION |
| 29 | configuration-path | OPEN | 1 | ENOENT |
| 31 | date-mismatch | OPEN | 1 | ZOD_VALIDATION |
| 32 | invalid-numeric | OPEN | 1 | ZOD_VALIDATION |
| 33 | duplicates | OPEN | 1 | ERR_SQLITE_ERROR |
| 34 | missing-values | OPEN | 1 | ZOD_VALIDATION |
| 35 | schema-drift | OPEN | 1 | ZOD_VALIDATION |
| 36 | foreign-relationship | OPEN | 1 | ERR_SQLITE_ERROR |
| 10 | source-unavailable | RESOLVED | 2 | ENOENT |
| 20 | source-unavailable | RESOLVED | 2 | ENOENT |
| 30 | source-unavailable | RESOLVED | 2 | ENOENT |

- Incident 1 diagnosis (low confidence): Potential data format or schema mismatch between the input and expected schema
- Incident 2 diagnosis (low confidence): Invalid numeric data type detected during validation.
- Incident 3 diagnosis (low confidence): Potential SQLite database issue or batch processing error
- Incident 4 diagnosis (low confidence): Missing values in the input data
- Incident 5 diagnosis (low confidence): unrecognized_keys
- Incident 6 diagnosis (low confidence): Potential SQLite database operation failure
- Incident 7 diagnosis (low confidence): Batch rejection due to unknown issues in the input data or processing logic
- Incident 8 diagnosis (low confidence): Potential issues with transformation logic or input data
- Incident 9 diagnosis (low confidence): The configuration path specified in the pipeline does not exist or is incorrect.
- Incident 11 diagnosis (low confidence): Potential data format or schema issues in the input data
- Incident 12 diagnosis (low confidence): Invalid numeric data in the input batch
- Incident 13 diagnosis (low confidence): Potential SQLite database issue or batch processing error
- Incident 14 diagnosis (low confidence): Missing values in the input data
- Incident 15 diagnosis (low confidence): Unrecognized keys in the input data
- Incident 16 diagnosis (low confidence): Potential SQLite database operation failure
- Incident 17 diagnosis (low confidence): Batch rejection due to unknown RAW data issues
- Incident 18 diagnosis (low confidence): Potential issues with transformation logic or input data
- Incident 19 diagnosis (low confidence): Potential missing or misconfigured file paths in the pipeline configuration.
- Incident 21 diagnosis (low confidence): Potential data format or schema issues in the input data
- Incident 22 diagnosis (low confidence): Invalid numeric data in the input batch
- Incident 23 diagnosis (low confidence): Potential SQLite database issue or batch processing error
- Incident 24 diagnosis (low confidence): Missing values in the input data
- Incident 25 diagnosis (low confidence): Unrecognized keys in the input data
- Incident 26 diagnosis (low confidence): Potential SQLite database operation failure
- Incident 27 diagnosis (low confidence): Batch rejection due to unknown issues in the input data or processing logic
- Incident 28 diagnosis (low confidence): Unknown
- Incident 29 diagnosis (low confidence): Missing or incorrect configuration path
- Incident 31 diagnosis (low confidence): Potential data format or schema mismatch
- Incident 32 diagnosis (low confidence): Invalid numeric data in the input batch
- Incident 33 diagnosis (low confidence): Potential SQLite database corruption or misconfiguration
- Incident 34 diagnosis (low confidence): Missing values in the input data
- Incident 35 diagnosis (low confidence): Unrecognized keys in the input data
- Incident 36 diagnosis (low confidence): Potential SQLite database operation failure
- Incident 10 diagnosis (low confidence): Transient file or resource unavailability
- Incident 20 diagnosis (low confidence): Transient file or resource unavailability
- Incident 30 diagnosis (low confidence): transient file or resource unavailability

## Agent decisions

- Monitoring recorded 36 structured decisions.
- Diagnostic recorded 36 structured decisions.
- Resolution recorded 36 structured decisions.
- Validation recorded 36 structured decisions.
- Reporting recorded 36 structured decisions.
