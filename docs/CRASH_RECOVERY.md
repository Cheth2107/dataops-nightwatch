# Crash recovery demonstration

Use a separate run from the qualifying Night Shift session.

```sh
npm run recovery:demo -- --scripted
```

This runs real Omega steps and uses a deterministic test model. For a live
demonstration, configure [local Ollama](OLLAMA_SETUP.md) or `OPENAI_API_KEY` and
run `npm run recovery:demo` without the scripted flag. The evidence records the
model and provider used.

The controller starts a child process with a new SQLite database, adds a healthy
cohort and executes a genuine duplicate-key failure. Omega pauses after
Diagnostic and flushes its checkpoint. The controller sends SIGKILL to the
paused child, waits for its exit, and starts a second child against the same
database. The program verifies one Diagnostic decision, five total completed
decisions and unchanged cohort and incident-attempt counts.

Examine `runs/recovery-*/recovery-evidence.json` for both checkpoint IDs, the
actual stop time, the exit signal and the before/after counts. A scripted
development demonstration does not establish a live model run or qualifying
six-hour operation.
