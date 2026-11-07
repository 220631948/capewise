<!--
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/backend.pre-refactor-rules.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
paths:
  - "server.ts"
  - "src/db/**"
  - "src/agent-core/**"
  - "functions/**"
  - "bin/capewise-mcp.ts"
---

# Backend rules

- `server.ts` is the only server entry: dev `tsx server.ts`, prod `dist/server.cjs` (esbuild bundle, `--external:vite`). Never add a second listener.
- Agent engine (`src/agent-core/`): pure TS, per-request `createEngine({ fetch, now, newId, parcelLookup? })`; `MAX_STEPS = 8`; `$step` refs resolve in-loop, missing ref fails fast. Result shape: `steps[]`, `evidence[]`, `costs`, `badges`, `converged`, `answer`. Label Tier-1 answers or `[general knowledge]`.
- Tool registry: `src/agent-core/tools/registry.ts`. Gates for agent-core changes: `npx eslint --quiet src/agent-core server.ts scripts/poc6-demo.ts` + `npx tsc --noEmit` + `npx tsx scripts/poc6-demo.ts`.
- Postgres via Drizzle (`src/db/`); Firestore (`src/lib/firebase.ts` safe client) for prefs/config only. Never put secrets in client code.
- `AZURE_STORAGE_CONNECTION_STRING` is server-env-only — never commit, never log.
