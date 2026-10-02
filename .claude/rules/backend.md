---
paths:
  - "server.ts"
  - "src/db/**"
  - "src/agent-core/**"
  - "functions/**"
  - "bin/capewise-mcp.ts"
---

# Backend rules (adapter)

- `server.ts` is the only server entry: dev `tsx server.ts`, prod `dist/server.cjs` (esbuild, `--external:vite`). Never add a second listener.
- Egress dual-write: hosts in `tool.egress` MUST stay in sync with the `/api/proxy` `allowedDomains` allowlist in `server.ts` — the browser-gateway enforcement boundary.
- Postgres via Drizzle (`src/db/`) uses `SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD`/`SQL_ADMIN_USER`/`SQL_ADMIN_PASSWORD` (`src/db/index.ts:49-52`); `POSTGRES_URL` does not exist. Secrets (`AZURE_STORAGE_CONNECTION_STRING`) are server-env-only — never committed, never logged.
- Agent engine contracts live in `src/agent-core/tools/registry.ts` + the agent-core domain doc; never restate tool counts in prose.

Read the backend counterpart under `.github/instructions/` plus `docs/engineering/ENGINEERING-CHECKLIST.md`, and `docs/engineering/domains/agent-core.md` / `docs/engineering/domains/cloud-and-deployment.md` before deeper changes.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
