---
description: Express entry, env contract, bounded results, and error-shape rules for server code
applyTo: "server.ts,functions/**,bin/**,src/db/**,drizzle.config.ts"
---

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

- `server.ts` is the single Express entry (dev `tsx server.ts`, prod `dist/server.cjs`);
  never add a second listener.
- Postgres env contract: `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`,
  `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` (`src/db/index.ts`). `POSTGRES_URL` does not exist —
  never introduce it.
- Bound every result set: cap (`resultRecordCount` ≤200 for CoCT layers) and expose a
  `pageFull`-style truncation flag; pagination contracts are explicit, never implicit limits.
- Return minimal fields only; do not leak internal columns or raw upstream payloads.
- Every upstream `fetch` gets a timeout; no unbounded network waits.
- Egress dual-write: a new external host MUST be added to BOTH `tool.egress` in
  `src/agent-core` AND `allowedDomains` in the `server.ts` `/api/proxy` handler.
- Fallback semantics: missing `GEMINI_API_KEY` returns 200 `{fallback:true}`, not an error.
- Unknown action/enum value → 400 with a structured error, never a silent default.
- Error responses: structured shapes with user-safe messages; never stack traces, secrets,
  or connection details in responses or logs.

Canonical: `docs/engineering/domains/cloud-and-deployment.md`,
`docs/engineering/domains/agent-core.md`, AGENTS.md §12–§13.
