# CLAUDE.md

@AGENTS.md

Guidance for Claude Code in this repo. The shared handbook above loads through the import (docs: never loaded twice under either Project-instructions setting). On conflict, this file wins.

## Commands

- **Dev (full stack)**: `npm run dev` (`tsx server.ts`)
- **Prod backend**: `npm run start` (`node dist/server.cjs`; build first)
- **Build**: `npm run build` (`vite build` + esbuild `server.ts` → `dist/server.cjs`)
- **Lint & typecheck**: `npm run lint` (`eslint src/ && tsc --noEmit`) — run before every push/merge
- **Security scan**: `npm run security:scan` (`gitleaks detect --verbose --redact`)
- **Staged protect**: `npm run security:protect` (`gitleaks protect --staged --verbose --redact`)
- **Configure hooks**: `npm run prepare` (`git config core.hooksPath .githooks`)
- **Clean**: `npm run clean` (`rm -rf dist`)
- **Seed**: `npm run seed`
- **Smoke**: `npm run smoke`
- **Single test**: `npx tsx <path-to-test>.ts` — no unified framework (see `.claude/rules/testing.md`)

## Stack

- Vite 8 + React 19 + TypeScript (~5.8) + Tailwind CSS v4 + React Router 7
- Express `server.ts` (API proxy + agent loop); Drizzle ORM (`src/db/`) for Postgres metadata; Firestore for prefs/config
- Turf.js + MapLibre GL + `@vis.gl/react-google-maps`; PMTiles + `geojson-vt` tiling; `capewise-mcp` outbound MCP (SSE + stdio)

## Architecture notes

- SPA (`dist/`) + Express API; live SPA routes `/api/*` to Azure via `VITE_API_BASE_URL` interceptor (`src/main.tsx`)
- Agent engine: pure TS in `src/agent-core/`, per-request `createEngine`, `MAX_STEPS = 8`, `$step` refs fail fast
- Keys stay server-side: browser never calls Google/Gemini directly; uploads go direct-to-Azure-Blob via SAS (`POST /api/storage/azure/sas`)
- Detail: AGENTS.md §§8/12/13/17; path-scoped rules in `.claude/rules/`

## Repo-wide rules

- Never hardcode CoCT valuation rates in UI/export/wrappers — use `coctFY2025()` (P0 TRUST rule, AGENTS.md §5)
- Coordinates are WGS84 `[lng, lat]` (EPSG:4326) in storage/APIs/Turf; EPSG:3857 viewport-render only; reject `[0,0]` (AGENTS.md §2)
- Every created/edited source file keeps a truthful `FILE:` header (skeleton: AGENTS.md §10; ref `src/components/ui/Button.tsx`)
- No raw `alert()`; no raw hex/`indigo-*` (use `primary-*`); surfaces use `surface-*` only (AGENTS.md §9)
- `npx eslint --quiet "src/"` clean before builds — unused imports are failures
- Zero secrets committed: `.githooks/` active via `npm run prepare`; run `npm run security:scan` before remote push (AGENTS.md §17)

## Common workflows

- Multi-file refactor/feature/architecture/git op → interview first (scope, options, confirm); one-line fixes may go direct
- Never work/commit directly on `main`: feature branches (`feat/*`, `fix/*`, `chore/*`), rebase on trunk, green gates, then merge
- Pre-push gate: `npm run security:scan` + `npm run lint` + `npx tsx src/services/planning/capewise-quality.regression.test.ts`
- Security skills: invoke `/security-review` and `/security-and-hardening` on auth/endpoints; `/accidental-data-loss-prevention` on destructive ops
- Load the matching skill before acting when one fits (catalog: AGENTS.md §16)
- Verify with evidence: test/build/lint output or screenshot, not assertions
