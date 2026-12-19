# Agent workflows

| Specialist | Input | Persisted result |
| --- | --- | --- |
| Monitoring | Detected incident, attempt ordinals, error codes and audit references | A concise observation and next stage |
| Diagnostic | Observed evidence and the previous structured decision | Probable cause, confidence, affected component, cited attempts and review requirement |
| Resolution | Diagnosis and deterministic risk policy | Recommended action. The bounded tool can prepare an isolated date-policy candidate for the permitted scenario. |
| Validation | Local candidate outcome and independent ETL evidence | Validation decision. Local candidates wait for revision-matched remote checks. |
| Reporting | Lifecycle history and preceding decision | Structured handover event. Reports query recorded evidence. |

An Omega interval planner determines the next eligible epoch. The scheduler
commits the epoch identity before running a healthy cohort and one rotating
scenario. The workflow checkpoints every superstep and writes its projected
handoff alongside the saved checkpoint. The next agent receives the previous
agent's structured decision.

A database reopen can restore the last checkpoint. A completed warehouse load
becomes a replay, and an already recorded delivery returns its original
incident. The candidate worker reserves an attempt before starting Tirion and
will not retry an ambiguous paid call after a crash. See [recovery](CRASH_RECOVERY.md)
and [remediation](REMEDIATION.md) for proof and boundaries.
