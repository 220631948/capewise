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

## Ecosystem Tools, MCP Servers & Plugins

### Inbound MCP Servers (Call via `call_mcp_tool` / direct)
- **`context7`**: Current framework docs (`resolve-library-id` → `query-docs`). Use for React 19, Tailwind v4, Vite, Drizzle, Turf.js. Scoped queries (≤3 calls/question).
- **`chrome-devtools` & `playwright-automation`**: Real-browser inspection, console/network error tracing, a11y snapshots (`browser_snapshot`), and Lighthouse audits.
- **`github`**: PR reviews, issues, repository file inspection.
- **`firecrawl` & `exa-mcp-server_exa`**: Web crawling, documentation scraping, and semantic web discovery.
- **`firebase-mcp-server` & `google-cloud-firestore`**: Firestore rules validation, document inspections, collections queries.
- **`datacloud_*` & `supabase`**: BigQuery, Cloud SQL, AlloyDB, Spanner, and Supabase database checks.
- **`gemini-cli-security_*`**: OSV dependency vulnerability scanner & security PoC auditor.
- **`supermemory`**: Long-term architecture decision memory and cross-session knowledge storage.

### Plugin Packs & High-Frequency Skills
- **`ecc` (57 active skills)**: `agentic-engineering`, `tdd-workflow`, `benchmark`, `security-review`, `frontend-patterns`, `react-performance`, `docker-patterns`.
- **`superpowers`**: `brainstorming`, `systematic-debugging`, `writing-plans`, `executing-plans`, `subagent-driven-development`, `test-driven-development`, `verification-before-completion`.
- **`gemini-kit` (58 skills)**: `kit:chat`, `kit:do`, `kit:fix`, `kit:plan`, `kit:research`, `kit:test`, `scout`, `fullstack`.
- **`core-pack` & `ralph`**: Autonomous quality-gated orchestration loop (`ralph:status`, `ralph:resume`).
- **Platform Guide**: `/antigravity-guide` (`~/.gemini/config/skills/antigravity_guide/SKILL.md`).
- **Nerve Center Index**: `~/.gemini/antigravity-shared/docs/nerve-center-directory.md`.

## Metacognitive Protocol

Operate through the continuous reflection loop:
$$\text{Goal} \longrightarrow \text{Plan} \longrightarrow \text{Execute} \longrightarrow \text{Monitor} \longrightarrow \text{Evaluate} \longrightarrow \text{Detect Mistakes} \longrightarrow \text{Revise} \longrightarrow \text{Verify} \longrightarrow \text{Continue}$$

1. **Context-Driven Matching**: Check prompt keywords against MCP tools and skills before writing code.
2. **Load-Skill-Before-Acting**: When a task matches an existing skill (e.g. `frontend-patterns`, `systematic-debugging`, `security-review`), load and apply it.
3. **Dynamic Information Retrieval**: Do not guess APIs; verify library contracts via `context7` or web search.
4. **Autonomous Self-Correction**: When an error or test failure occurs, detect root cause systematically rather than applying speculative patches.

