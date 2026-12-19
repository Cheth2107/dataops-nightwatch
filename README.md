# DataOps NightWatch

Your pipelines run overnight. So does your AI engineering team.

The current starter includes a TypeScript and Express server with Zod
configuration validation and a localhost health endpoint. See
[development progress](docs/PROGRESS.md) for implementation and integration
status.

## Run locally

Requires Node.js 22.18 or later and npm.

```sh
npm ci
npm run dev
```

Optionally copy `.env.example` to `.env` and set `PORT` (default `3000`, integer
1–65535). No credentials are required. The server binds only to `127.0.0.1`.
Open `http://127.0.0.1:3000/health`: a live server returns HTTP 200 with
`{"status":"ok"}`. The endpoint checks HTTP process liveness.

```sh
npm run check
npm run format:check
npm run build
npm start
```

`check` runs strict typechecking, ESLint, the Vitest HTTP smoke test, and build.
The smoke test uses an ephemeral loopback port. `npm run format` applies Prettier;
existing planning documents are excluded. Build output is written to `dist/`.
Stop the server with Ctrl+C.

## Development and disclosure

Tirion is the primary coding tool and wrote the application starter. Codex
assisted with planning, local configuration, review, and verification.

See [CONTRIBUTING](CONTRIBUTING.md), [SECURITY](SECURITY.md), and the
[MIT license](LICENSE).
