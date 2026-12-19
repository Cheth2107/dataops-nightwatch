# Contributing

Use Node.js >=22.18 and strict TypeScript. Keep changes small and scoped to the
current milestone; consult `docs/PROJECT_PLAN.md` before adding features.

After the supervisor installs dependencies, run:

```sh
npm run check
npm run format:check
```

Add tests for changed behavior. The first smoke test exercises real localhost
HTTP, not a mocked handler. Never commit `.env`, credentials, employer assets,
logs containing sensitive data, or generated build output. Retain the npm
lockfile once the supervisor generates it.

Describe changes, actual verification results, and AI tool contributions in
review notes. Do not claim unavailable checks passed. Use human review before
merging; publishing and remote writes require explicit authorization.
