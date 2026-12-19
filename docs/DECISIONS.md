# Design decisions

- Use strict TypeScript on Node.js 22.18+, SQLite for warehouse and operations, and React for the dashboard. Omega owns its runtime checkpoints.
- Use the published @future-agi packages. All four requested names resolved to 1.5.0. Translate upstream monorepo import examples against the installed public package declarations.
- Omega recipe 39 demonstrates checkpoint replay from a fresh process. Recipe 41 shows unique schedule epochs and a durable SQLite run store. Recipe 45 demonstrates an allowlisted and capped agent handoff. Recipe 46 illustrates ordered specialist agents and a separate verifier. Recipe 52 shows bounded external worker supervision and orphan recovery. Use the documented workflow runner for steps where verification must branch or fail.
- Tirion documents --prompt, --format result-json, --timeout and --prompt-permission-mode fail-on-ask. The runtime worker needs independent process and filesystem isolation with scoped credentials. Git worktrees isolate changes for review.
- Keep independent fixture and regression validation outside candidate write scope. Main analysis cannot establish a candidate passed. Treat unavailable candidate checks as pending.

[Omega recipes](https://www.wemakedevs.org/hackathons/nightshift/resources) · [Tirion CLI](https://www.tirioncode.com/docs/automation/)
