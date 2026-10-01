<!--
============================================================
FILE: .github/copilot-instructions.md
PURPOSE:
  Distilled, stable coding rules for AI assistants working in this
  repo. Mirrors AGENTS.md/CLAUDE.md contracts; where they conflict,
  AGENTS.md wins.

RESPONSIBILITIES:
  - State stack truth, invariants, gates, and forbidden patterns

ARCHITECTURE ROLE:
  Read by Copilot and coding agents before touching code.

KEY ELEMENTS:
  - Stack, EPSG/rate/token invariants, gates, anti-patterns

DEPENDENCIES:
  - AGENTS.md (authoritative), CLAUDE.md (commands)

DATA FLOW:
  Input:
    Agent session start
  Output:
    Convention-compliant changes

CHANGE NOTES:
  - Calibrate versions here when package.json majors land
  - Never restate hosting claims; link AGENTS.md section 8
  - 2026-09-20: GA4 consent facts added; stack truth gains analytics (see AGENTS.md §15)
  - 2026-09-20: MCP tools & skills reference added (mirrors AGENTS.md §16)

AI AGENT NOTES:
  - This file summarizes; AGENTS.md decides on conflict
============================================================
-->

# Copilot Instructions (CapeWise)

## Stack truth

- Single npm app (`package-lock.json`; never pnpm/yarn). Node 22.
- Frontend: React 19 + Vite + Tailwind v4 + MapLibre GL + `motion/react`.
- Backend: Express 5 in `server.ts` (bundled to `dist/server.cjs`).
- Data: Firestore (dev) / PostgreSQL via Drizzle (`POSTGRES_URL`).
- No Docker, no monorepo workspaces, no Python/Go services.
- Analytics: Google Analytics 4 via `src/services/analytics/` (consent denied by default — POPIA); gated on `VITE_GA4_MEASUREMENT_ID`.

## Invariants (non-negotiable)

- Coordinates are EPSG:4326 `[lng, lat]`; reject `[0,0]`; ranges
  lng `[-180, 180]`, lat `[-90, 90]`.
- Municipal rates only via `coctFY2025()`; never hardcode factors.
- Design tokens from `src/index.css` only (`primary-*`, `surface-*`).
- Three roles: `super_admin`, `tenant_admin`, `standard_user`; no
  write-escalation of roles; scope cross-tenant writes explicitly.
- Analytics consent is denied by default (POPIA); never initialize GA4 before explicit grant; absent `VITE_GA4_MEASUREMENT_ID` means fully disabled.

## Gates (run before push/merge)

```bash
npx tsc --noEmit
npx eslint "src/" --quiet
```

Plus `bash -n` + `shellcheck` for shell scripts. Paste command tails
as evidence; never claim green without output.

## File headers

Every created/edited source file carries the `FILE:` header block
(AGENTS.md section 10); keep it truthful on edit.

## Git

- Never commit to `main`/`master`; use `feat|fix|chore` branches.
- Rebase onto `origin/main` before merge; run gates after resolving.
- Conventional Commit titles (`type(scope): subject`).

## Tools & skills (MCP + agent skills)

- Load a matching skill before acting; curated set includes
  frontend-design, maplibre-vector-tiles, gdal-*, spatial-analysis,
  postgis-*, firebase-*, drizzle-orm, nodejs-*, accessibility, seo,
  react-patterns, tailwind-css-patterns, typescript-advanced-types,
  git-workflow-and-versioning, verification-before-completion.
- Skills, Plugins, Connectors are separate extension layers
  (claude.ai/directory/skills|plugins|connectors); never blend;
  plugin MCP servers run alongside manual config (track by provenance).
- Configured MCP servers: context7 (library docs), chrome-devtools
  (browser debugging), github, firecrawl, engraphis, supermemory,
  cloudflare, terraform, supabase, postgres/sqlite (read-only),
  sentry, sonarqube, playwright, desktop-commander, browser-use,
  brave-search/exa/websearch/webfetch (general web research).
- Reads via Read/Grep/Glob; edits via Edit/Write; local file analysis
  via process REPLs; docs via context7 / cloudflare docs when available.

## Forbidden

- Secrets/tokens/connection strings in code, logs, or workflows.
- `alert()` for user feedback; raw hex or `slate|zinc` surfaces.
- `pull_request_target` in new workflows; pushes/merges by automation
  except Dependabot patch/minor auto-merge after green checks.
