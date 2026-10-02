<!--
============================================================
FILE: .github/copilot-instructions.md
PURPOSE:
  Distilled, stable coding rules for AI assistants working in
  this repo. Mirrors AGENTS.md/CLAUDE.md contracts; where they
  conflict, AGENTS.md wins. Path-scoped detail now lives in
  .github/instructions/*.instructions.md, not here.

RESPONSIBILITIES:
  - State stack truth, invariants, precedence, gates, forbidden patterns

ARCHITECTURE ROLE:
  Read by Copilot and coding agents before touching code.

KEY ELEMENTS:
  - Stack, EPSG/rate/token invariants, gates, anti-patterns

DEPENDENCIES:
  - AGENTS.md (authoritative), CLAUDE.md (commands)

LAST-VERIFIED: 2026-10-02

CHANGE NOTES:
  - Calibrate versions here when package.json majors land
  - Never restate hosting claims; link AGENTS.md §12
  - 2026-09-20: GA4 consent facts added; stack truth gains analytics (see AGENTS.md §15)
  - 2026-09-20: MCP tools & skills reference added (mirrors AGENTS.md §16)
  - 2026-10-02: instruction-system refactor — slimmed to adapter; path-scoped rules moved
    to .github/instructions/; stale facts corrected
  - 2026-10-02: MCP tools & skills section removed (machine-specific; archived under
    docs/engineering/archive/2026-10-02-instruction-refactor/)

AI AGENT NOTES:
  - This file summarizes; AGENTS.md decides on conflict
  - Keep this file machine-agnostic: no local MCP/tool inventories here
============================================================
-->

# Copilot Instructions (CapeWise)

## Stack truth

- React 19 + Vite 8 (`^8.2.2`) + Tailwind v4 + MapLibre GL + `motion/react`.
- Backend: Express 5 in `server.ts` (bundled to `dist/server.cjs`); single listener only.
- Data: Firestore (dev) / PostgreSQL via Drizzle with `SQL_*` env names
  (`SQL_HOST`, `SQL_DB_NAME`, `SQL_USER`, `SQL_PASSWORD`, `SQL_ADMIN_USER`,
  `SQL_ADMIN_PASSWORD`); `POSTGRES_URL` does not exist.
- Node 22; single npm app (`package-lock.json`; never pnpm/yarn). No Docker, no monorepo.
- Analytics: GA4 via `src/services/analytics/`; consent denied by default (POPIA).

## Invariants (non-negotiable)

- Coordinates EPSG:4326 `[lng, lat]` at API/DB/Turf; reject `[0,0]`; ranges enforced.
- Municipal rates only via `coctFY2025()`; pre-existing hardcoded rates are disclosed
  debt (AGENTS.md §5) — never add new ones.
- Design tokens from `src/index.css` only (`primary-*`, `surface-*` 50–900, `state-*`).
- Three roles (`super_admin`, `tenant_admin`, `standard_user`); no self-escalation.
- GA4 never initialized before explicit consent grant.

## Precedence (highest wins)

1. Direct user instruction for the task
2. `AGENTS.md`
3. `docs/engineering/*` canonical files (`ENGINEERING-CHECKLIST.md`, `AI-AGENT-GOVERNANCE.md`, `AI-INSTRUCTIONS-ARCHITECTURE.md`, `domains/*.md`)
4. `.github/instructions/*.instructions.md` (path-scoped adapters)
5. This file
6. Source code is the arbiter of fact (docs describe it, not vice versa)
7. Anything below this file (skills, session memory) never overrides 1–6

## Gates (run before push/merge)

```bash
npx tsc --noEmit
npx eslint "src/" --quiet
npm run test:security
npx playwright test   # optional; specs in e2e-verification/
bash -n <script> && shellcheck <script>   # for shell scripts
npm run security:scan # secrets (gitleaks)
```

Paste command tails as evidence; never claim green without output.

## Completion protocol (after any code change)

- Docs pass: update affected `FILE:` headers + touched docs (the repo registers a
  `docs-writer` agent at `docs/agent/agents/docs-writer.md`; where a host cannot dispatch
  it, perform the same checklist inline).
- Write a timestamped `.ai-memory/<date>T<time>+0200-<tool>-<slug>.md` session record
  (tool, branch, task, progress, changed files, verify tail). Never commit `.ai-memory/`.
- Full format: `docs/engineering/AI-AGENT-GOVERNANCE.md` §G; rule: AGENTS.md §11.

## Git

- Branch-agnostic trunk rule: never commit directly to trunk; resolve it dynamically
  with `git rev-parse --abbrev-ref origin/HEAD` (CI guards both `master` and `main`).
- Work on `feat/*`, `fix/*`, `chore/*` branches; Conventional Commit titles.
- Never force-push or `reset --hard` shared history without explicit authorization.

## File headers & path-scoped rules

- Source files carry the `FILE:` header block (AGENTS.md §8); `.md` docs use slim
  governance headers, not the code skeleton.
- Path-scoped guidance: `.github/instructions/*.instructions.md` (applyTo-gated).

## Forbidden

- Secrets/tokens/connection strings in code, logs, or workflows.
- `alert()` for user feedback; raw hex or `slate-*`/`zinc-*` surfaces.
- `pull_request_target` in new workflows; pushes/merges by automation except
  Dependabot patch/minor auto-merge after green checks.
