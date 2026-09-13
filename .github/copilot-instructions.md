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

## Invariants (non-negotiable)

- Coordinates are EPSG:4326 `[lng, lat]`; reject `[0,0]`; ranges
  lng `[-180, 180]`, lat `[-90, 90]`.
- Municipal rates only via `coctFY2025()`; never hardcode factors.
- Design tokens from `src/index.css` only (`primary-*`, `surface-*`).
- Three roles: `super_admin`, `tenant_admin`, `standard_user`; no
  write-escalation of roles; scope cross-tenant writes explicitly.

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

## Forbidden

- Secrets/tokens/connection strings in code, logs, or workflows.
- `alert()` for user feedback; raw hex or `slate|zinc` surfaces.
- `pull_request_target` in new workflows; pushes/merges by automation
  except Dependabot patch/minor auto-merge after green checks.
