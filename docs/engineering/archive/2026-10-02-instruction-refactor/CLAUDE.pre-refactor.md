<!--
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/CLAUDE.pre-refactor.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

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
- **Spatial Agent Core**: Pure TypeScript engine under `src/agent-core/` running inside `server.ts` (`POST /api/agent/run` and SSE `/api/agent/stream`), using a 4-phase loop (plan, execute, observe, reflect), 9 validated tools (including Overpass OSM query and Nominatim geocoder), and a Dual-Mode Planner.
- **Earth Observation & Vector Tiling**: STAC-first Sentinel-2 10m COG raster sampling; Hybrid vector tiling using PMTiles for static cadastre and `geojson-vt` for dynamic agent overlays.
- **Outbound MCP Server**: Dual-transport `capewise-mcp` via remote SSE/HTTP (`/api/mcp/sse`) and local stdio CLI (`bin/capewise-mcp.ts`).
- **AI Integrations**: Gemini API (via server proxy) using `@google/genai` SDK. Defaults to `gemini-2.5-flash` for geocoding and simple commentary, `gemini-2.5-pro` for audits, and `gemini-3.1-pro-preview` with high thinking level for feasibility queries.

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

## Agent Configuration Layout (single source: `.agents/`)

**`.agents/` is the only agent config root in this repo** — skills, rules, workflows, commands, and agent personas all live there. Full contract in **AGENTS.md §15**; durable artifacts live in `docs/`. Summary:

- **Retired per-tool dirs — never recreate or commit:** `.continue/`, `.qoder/`, `.junie/`, `.codebuddy/`, `.hermes/`, `.jules/`, `.kilo/`, `.superpowers/`. They were consolidated into `.agents/` on 2026-10-01 and remain in `.gitignore` as guard rails.
- **Skills are defined once, in `.agents/skills/`.** The old `.continue/.junie/.codebuddy` dirs were symlink farms into it. If a tool needs skills, symlink *to* `.agents/skills/<name>` — never copy or fork a skill.
- **Durable artifacts go in `docs/`, not `.agents/`.** `.agents/` is gitignored working state. Specs, plans, and SDD campaign ledgers are version-controlled under `docs/superpowers/` (see its `README.md`).
- **`.claude/` is a consumer, not a source.** Kept because Claude Code reads it natively; its `skills/`, `agents/`, `commands/` are symlinks into `.agents/`, and `.claude/rules/` mirrors this handbook. Never author real content directly under `.claude/` — edit `.agents/` or `AGENTS.md` first.
- **Scope discipline:** project config is repo-root `.agents/`; user-global config is `~/.agents/`. Cross-reference, never duplicate.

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
