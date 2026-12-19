# Security

This is an early local-only prototype, not a production service. Only the latest
repository revision is maintained; no production security support is promised.
The unauthenticated health endpoint reports process liveness only. Do not expose
this server publicly or add sensitive data to its response.

Keep secrets out of source, issues, logs, and AI prompts. `.env` is ignored;
`.env.example` must contain placeholders or non-sensitive defaults only.

For a suspected vulnerability, do not post exploit details or secrets in a public
issue. Use the repository host's private vulnerability reporting feature if it
has been enabled. Otherwise contact a maintainer through an already established
private channel. No dedicated reporting address or response-time guarantee has
yet been established. If neither route exists, request a private reporting
channel without disclosing vulnerability details.
