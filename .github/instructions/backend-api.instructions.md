---
description: Express entry, env contract, Drizzle pooling, NO N+1, and error-shape rules for server code
applyTo: "server.ts,functions/**,bin/**,src/db/**,drizzle.config.ts"
---

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

- `server.ts` is the single Express entry (dev `tsx server.ts`, prod `dist/server.cjs`); never add a second listener.
- Postgres env contract: `SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` (`src/db/index.ts`). Drizzle must access the database exclusively through this pool; `POSTGRES_URL` does not exist — never introduce it.
- **Strict NO N+1 rule:** Prohibit looping round-trips to the database or external FeatureServers; batch parcel lookups using array parameters or composite `IN` clauses.
- **Mandatory query limits:** Bounded result sets on every query; `LIMIT` is an architectural correctness property. Never run `SELECT *` on spatial tables.
- **Spatial GiST indexing:** All PostgreSQL geometry columns must carry GiST indexes for spatial predicates.
- CoCT FeatureServer compliance: respect `resultRecordCount` (≤200) and expose `pageFull`-style truncation flags.
- Return minimal scalar fields only; do not leak internal columns or raw upstream payloads.
- Every upstream `fetch` gets an explicit timeout; no unbounded network waits.
- Egress dual-write: a new external host MUST be added to BOTH `tool.egress` in `src/agent-core` AND `allowedDomains` in `server.ts` `/api/proxy`.
- Fallback semantics: missing `GEMINI_API_KEY` returns 200 `{fallback:true}`, not an error.
- Unknown action/enum value → 400 with a structured error, never a silent default.
- Error responses: structured JSON shapes (`{ error: { code, message, details? } }`) with user-safe messages; never stack traces, secrets, or connection details in responses or logs.

Canonical: `docs/engineering/ENGINEERING-CHECKLIST.md` §A, §B, `docs/engineering/domains/cloud-and-deployment.md`, `docs/engineering/domains/agent-core.md`, AGENTS.md §9, §12–§13.

Behaviour is governed by AGENTS.md §18 (plan before code, smallest correct change, fetch upstream before branching, subagent ownership, own the bug through verification, evidence before "done", maintain `.ai-memory`, governance markers stay out of user-reachable output). Those ten rules apply to every path in this file and are not restated here.
