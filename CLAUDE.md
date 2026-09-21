# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- **Start Dev Server (Full Stack)**: `npm run dev` (Starts frontend and server.ts proxy)
- **Start Production Backend**: `npm run start`
- **Build Frontend & Server**: `npm run build`
- **Lint & Typecheck**: `npm run lint` (`eslint` and `tsc --noEmit`)
- **Clean Dist**: `npm run clean`
- **Seed Database**: `npm run seed`
- **Run Single Test File**: `npx tsx <path-to-test>.ts` or `node <path-to-test>.js` (No unified test framework; tests are individual script files like `test-express.js`, `test_endpoints.js`, etc.)

## Architecture & Integration

- **Frontend**: React 19, Tailwind CSS v4, React Router 7. Page views are lazy-loaded. Uses `@vis.gl/react-google-maps` and `maplibre-gl` for map renders.
- **Backend / Proxy**: Express (`server.ts`) acting as proxy for all external Google Maps, Street View, Google Places, and Gemini API requests to secure private keys.
- **Database Layer**: Dual-architecture:
  - **Firestore**: User preferences, map states (`userPreferences/{uid}`), and applet config. Safe client wrapper at `src/lib/firebase.ts`.
  - **PostgreSQL / Cloud SQL**: Relational user/tenant metadata via Drizzle ORM (`src/db`).
- **Spatial Processing**: EPSG:4326 (WGS84 `[lng, lat]`) coordinates for database storage, APIs, and Turf.js calculations. EPSG:3857 (Spherical Mercator) is only used for client-side viewport rendering.
- **Spatial Agent Core**: Pure TypeScript engine under `src/agent-core/` running inside `server.ts` (`POST /api/agent/run` and SSE `/api/agent/stream`), using a 4-phase loop (plan, execute, observe, reflect), 14 validated tools (registry in `src/agent-core/tools/registry.ts`, including Overpass OSM query and Nominatim geocoder), and a Dual-Mode Planner.
- **Earth Observation & Vector Tiling**: STAC-first Sentinel-2 10m COG raster sampling; Hybrid vector tiling using PMTiles for static cadastre and `geojson-vt` for dynamic agent overlays.
- **Outbound MCP Server**: Dual-transport `capewise-mcp` via remote SSE/HTTP (`/api/mcp/sse`) and local stdio CLI (`bin/capewise-mcp.ts`).
- **AI Integrations**: Gemini via server proxy (`@google/genai`) + Firebase AI Logic client default `gemini-2.5-flash` (+lite alternate). Server models: `gemini-3-flash-preview` (NL→JSON `parseQuery` + DAG planner D17), `gemini-3.5-flash` (search-grounded insights), `gemini-3.1-pro-preview` (HIGH thinking feasibility), `gemini-2.5-flash` (lowest TTFT). `gemini-2.5-pro` is documented tier only — no `server.ts` call site (GEMINI.md §6).
- **Analytics**: GA4 via `src/services/analytics/ga4AnalyticsHelper.ts` (`initAnalytics` / `setAnalyticsConsent` / `getAnalyticsConsent` / `isAnalyticsEnabled`); consent denied by default (POPIA); silent no-op without `VITE_GA4_MEASUREMENT_ID`; see AGENTS.md §15.

## MCP Servers & Skills

- **Load-Skill-Before-Acting Rule**: when a task matches a skill's description, load the skill first via the skill tool before acting; do not skip when a matching skill exists.
- **Curated skills**: `frontend-design`, `ui-ux-pro-max`, `maplibre-vector-tiles`, `gdal-geojson-processing`, `gdal-pipeline`, `spatial-analysis`, `postgis-spatial-sql`, `postgis-optimizer`, `firebase-basics`, `firebase-firestore`, `firebase-security-rules-architect`, `firebase-hosting-basics`, `firebase-auth-basics`, `drizzle-orm`, `nodejs-backend-patterns`, `nodejs-best-practices`, `nodejs-express-server`, `accessibility`, `frontend-a11y`, `seo`, `react-patterns`, `react-performance`, `tailwind-css-patterns`, `tailwind-v4-shadcn`, `typescript-advanced-types`, `git-workflow-and-versioning`, `git-pushing`, `verification-before-completion`, `deployment-patterns`, `security-analysis`, `security-review`.
- **Extension layers**: Skills, Plugins, and Connectors are three SEPARATE surfaces (`https://claude.ai/directory/skills`, `/plugins`, `/connectors`) — never blend; plugin-provided MCP servers run ALONGSIDE manually configured servers; track MCP servers by provenance.
- **MCP servers (configured)**:
  - `context7` — current library/framework docs (`resolve-library-id` → `query-docs`, ≤3 calls/question; scoped, single-concept queries).
  - `chrome-devtools` — real-browser testing/debugging (snapshots, console/network inspection, Lighthouse, evaluate).
  - `github` — issues/PRs/releases/code search; `gh` CLI for workflow checks; pending-review workflow for line comments.
  - `firecrawl` — web search/scrape/map/research agents; `developer` / `research` / `pdf` / `github` categories.
  - `engraphis` — durable memory: proactive recall at start, remember durable facts, start/end sessions for multi-step tasks.
  - `supermemory` — persistent memory search/store (`search` / `add` / `list`).
  - `cloudflare` — Cloudflare docs + API execution (`cloudflare_docs`, `cloudflare_search`, `cloudflare_execute`).
  - `terraform` — registry lookups (resource argument details, module search, provider guides).
  - `supabase` — Postgres projects/migrations/edge functions; `apply_migration` touches remote — explicit consent only.
  - `postgres` / `sqlite` — read-only verification queries; destructive DDL requires consent.
  - `sentry` — issue/event search; Seer root-cause analysis; issue updates only when requested.
  - `sonarqube` — quality gates, issues, hotspots, measures.
  - `playwright` — browser automation; prefer a11y snapshots over screenshots for actions.
  - `desktop-commander` — local file/terminal/process work; REPL processes for local file analysis.
  - `browser-use` — direct CDP browser control for automation/scraping/testing.
  - Web search/fetch — `brave-search`, `exa`, `websearch`, `webfetch`, `fetch` (current events/general research; library docs go to context7).
- **Tool discipline**: skills before tools; Read/Grep/Glob for reads, Edit/Write for writes (never shell `cat`/`sed` for file edits); REPL processes for local data analysis; docs tools before web search for library/vendor questions; engraphis for durable facts only.

## Mandatory File Documentation Headers (MUST for every edit/create)

**Every source file you create or edit MUST carry a detailed `FILE:` documentation header block as its first code comment.** This is a hard rule — see **AGENTS.md §10** for the exact skeleton and full rules. Summary:

- **On create**: the header is part of the first commit. Never commit a new source file without its header.
- **On edit**: update the affected header sections (`PURPOSE`, `KEY ELEMENTS`, `DEPENDENCIES`, `DATA FLOW`, `CHANGE NOTES`, `AI AGENT NOTES`) so the header stays truthful. Never leave a stale header behind.
- **Missing header?** Adding it is a required part of the edit, not optional cleanup.
- **Skeleton must match exactly**: `FILE:` / `PURPOSE:` / `RESPONSIBILITIES:` / `ARCHITECTURE ROLE:` / `KEY ELEMENTS:` / `DEPENDENCIES:` / `DATA FLOW:` / `CHANGE NOTES:` / `AI AGENT NOTES:` with `* ============` borders, ~35–60 lines (25–45 for types/config, 20–35 for scratch/test).
- **Prepend-only**: never modify existing code as part of a doc-header change. Keep `/// <reference>`, `// @ts-`, shebang, `"use strict";` at the very top and insert the header after them.
- **Never document**: `functions/lib/*.js`, `node_modules/`, `dist/`.
- **Verify**: read the first 12 lines after editing; `git diff -- <file>` must show additions only.
- **Reference**: `src/components/ui/Button.tsx`.

## Git Workflow & Interactive Grilling Protocols

- **Tiered Interactive Task Grilling (`/grill-me`)**:
  - For all tasks involving multi-file refactors, features, architectural decisions, or git operations, always initiate an explicit interactive interview step (`ask_question`) before executing modifications.
  - Present a clear task breakdown and strategic options. Never proceed with speculative architectural changes without user alignment.
  - Diagnostic reads or trivial one-line fixes may execute directly.
- **Trunk Protection Invariant (Zero Direct Commits to `main`)**:
  - Never commit or work directly on `main` (or `master`).
  - Always work in dedicated feature branches (`feat/*`, `fix/*`, `chore/*`).
  - Keep branches up to date with trunk by rebasing: `git pull --rebase origin main`.
  - Rebase and merge cleanly into `main` only after all checks pass.
- **Security & CI Quality Gate**:
  - Scan staged diffs for secrets (Gitleaks) before committing. Zero credentials permitted.
  - Run `npx eslint --quiet "src/"` and `npx tsc --noEmit` before merging or pushing.
  - Verify GitHub Actions workflows (`CI & Security Checks`, CodeQL) with `gh` CLI.
