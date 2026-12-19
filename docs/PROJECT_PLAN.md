# DataOps NightWatch project plan

Your pipelines run overnight. So does your AI engineering team.

Build a synthetic commerce warehouse and a five-agent overnight operator with Tirion as the primary development tool and Omega as the execution framework. The project delivers a report, validated proposals and an audit trail for human review.

| Milestone | Delivery | Verification |
| --- | --- | --- |
| 0 Research | Rules, architecture and environment | Working Tirion, Omega and provider checks |
| 1 Initialize | Tirion-built strict TypeScript project, MIT license, main branch and GitHub configuration | Clean install, build and first commit |
| 2 ETL | Seeded incremental customers, products, orders, payments and inventory in SQLite | Customer, transaction and daily sales pipelines reconcile |
| 3 Incidents | Actual failures across ten data, code and infrastructure scenarios | Failed executions populate deduplicated incidents |
| 4 Omega | Five agents with structured handoffs and durable schedules | A real ETL incident traverses all applicable stages |
| 5 Tirion | Isolated CLI worker for allowlisted repairs | Tirion-generated candidate passes independent regression tests |
| 6 Data quality | Completeness, uniqueness, validity, consistency and accuracy checks | Regression suite rejects weakened integrity and data loss |
| 7 SonarQube | CI lint, types, tests, coverage, build and analysis | Event gate passes for analyzed main revision |
| 8 GitHub | Deterministic branches and draft PRs | A real incident yields a reviewable PR and checks |
| 9 Recovery | Checkpoints, action receipts and deduplication | A separate forced-stop run resumes from the last checkpoint |
| 10 Dashboard | Overview, incidents, agents, pipelines, recovery, quality, report and settings | Views match backend records |
| 11 Controls | Limits, redaction, fail-safe policy, cancellation and restricted execution | Failure and unsafe change tests fail closed |
| 12 Night Shift | Approved real-time run, append-only evidence and verification | At least 360 consecutive minutes of genuine work |
| 13 Reporting | Markdown, HTML and JSON from stored execution records | Outcomes reconcile with the session evidence |
| 14 Verification | End-to-end matrix, with failures and blockers recorded | Every status points to observed evidence |
| 15 Documentation | README, screenshots, workflows, setup and runbooks | Fresh-clone reproduction |
| 16 Submission | Three-minute demo, genuine evidence and feedback draft | Review organizer checklist and submit only with authorization |

Build one vertical slice first. Keep a separate run for recovery and reserve time to retry the qualifying run. Account dependencies are a configured model, GitHub owner and scoped write authorization, and an imported SonarQube Cloud project.
