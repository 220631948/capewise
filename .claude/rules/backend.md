---
paths:
  - "server.ts"
  - "src/db/**"
  - "src/agent-core/**"
  - "functions/**"
  - "bin/capewise-mcp.ts"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "Security, Roles & Tenancy", "Exact commands", "No Governance Markers in User Output"
2. `src/backend/AGENTS.md`
3. `src/server/AGENTS.md`
4. `docs/engineering/domains/tenancy-and-authorization.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Backend rules (adapter)

- `server.ts` is the only server entry: dev `tsx server.ts`, prod `dist/server.cjs` (esbuild, `--external:vite`). Never add a second listener.
- Egress dual-write: hosts in `tool.egress` MUST stay in sync with the `/api/proxy` `allowedDomains` allowlist in `server.ts` — the browser-gateway enforcement boundary.
- Postgres via Drizzle (`src/db/`) uses `SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD`/`SQL_ADMIN_USER`/`SQL_ADMIN_PASSWORD` (`src/db/index.ts:49-52`); `POSTGRES_URL` does not exist. Secrets (`AZURE_STORAGE_CONNECTION_STRING`) are server-env-only — never committed, never logged.
- Agent engine contracts live in `src/agent-core/tools/registry.ts` + the agent-core domain doc; never restate tool counts in prose.
- Client-facing text carries no internal governance marker: `error` / `reason` / `message` fields, generated PDF and report strings, and proxy responses say the mechanism, never `AGENTS.md §N` / `Spec §N` — "No Governance Markers in User Output".

Read the backend counterpart under `.github/instructions/` plus `docs/engineering/ENGINEERING-CHECKLIST.md`, and `docs/engineering/domains/agent-core.md` / `docs/engineering/domains/cloud-and-deployment.md` before deeper changes.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
