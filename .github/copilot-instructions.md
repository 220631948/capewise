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

LAST-VERIFIED: 2026-11-05

CHANGE NOTES:
  - Calibrate versions here when package.json majors land
  - Never restate hosting claims; link AGENTS.md §12
  - 2026-09-20: GA4 consent facts added; stack truth gains analytics (see AGENTS.md §15)
  - 2026-09-20: MCP tools & skills reference added (mirrors AGENTS.md §16)
  - 2026-10-02: instruction-system refactor — slimmed to adapter; path-scoped rules moved
    to .github/instructions/; stale facts corrected
  - 2026-10-02: MCP tools & skills section removed (machine-specific; archived under
    docs/engineering/archive/2026-10-02-instruction-refactor/)
  - 2026-10-06: REMOVED the phantom gate `test:security` — the script has never
    existed in package.json (verified 2026-10-06: `test:security`, `test:cct`,
    `test:planning` are all absent). The real CI-gated suite is `npm run test:quality`.
    This was the exact defect class AGENTS.md §11 discloses as "phantom-script hazard".
  - 2026-10-06: AGENTS.md §18 Agent Operating Contract added (nine canonical behaviour
    rules); added a compress-only pointer block + verified deploy surface.
  - 2026-10-12: AGENTS.md §21 Agent Work Modes added (DISCOVER/PLAN/IMPLEMENT/RESUME);
    pointer under Operating rules below. No new facts: every mode lives upstream in §21.
  - 2026-10-28: two negation sentences reworded because they deny that a script exists and so
    spelled the full `npm run <name>` construct, which the (now widened) phantom-script gate
    reads literally. Claims unchanged.
  - 2026-11-05: chronicle improvements added for dependency-ready worktrees, API route
    reachability, dirty-worktree merge safety, and executable contract verification.

AI AGENT NOTES:
  - This file summarizes; AGENTS.md decides on conflict
  - Keep this file machine-agnostic: no local MCP/tool inventories here
  - Never name an `npm run <script>` here that package.json does not define
-->

# Copilot Instructions (CapeWise)

## Stack truth

- React 19 + Vite 8 (`^8.3.5`, per `package.json`) + Tailwind v4 + MapLibre GL + `motion/react`.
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
npm run test:quality      # the real CI-gated regression suite
npx playwright test        # optional; specs in e2e-verification/
bash -n <script> && shellcheck <script>   # for shell scripts
npm run security:scan     # secrets (gitleaks)
```

Paste command tails as evidence; never claim green without output.
There is no `test:security`, `test:cct`, or `test:planning` script — do not invoke them.

## Failure-prevention checks

- **Worktree readiness:** Before running validation in an isolated worktree, confirm its
  `node_modules` and lockfile state are usable. If dependencies are missing, use the
  repository's npm/package-lock workflow; do not treat a shared checkout's install as
  implicit evidence.
- **API reachability:** A new or changed API route is incomplete until its router is
  mounted in the live Express entrypoint (`server.ts`) and the mounted path is covered by
  a focused request or route-contract check. If intentionally unmounted, report that
  boundary and verification gap explicitly.
- **Dirty-worktree safety:** Inventory `git status`, worktree paths, branch ownership, and
  remote/CI state before rebasing or merging. Preserve dirty or missing-path worktrees and
  do not rebase, merge, or overwrite unrelated work without a clean baseline and explicit
  authorization.
- **Executable contracts:** Validate the actual command, tool, and API schemas—not display
  labels or assumptions—and test documented examples and parameter requirements separately
  for search, tile, and other distinct endpoints.

## Deploy (FACT, verified in package.json 2026-10-06)

- `npm run deploy:azure` → `scripts/deploy-azure.sh` — Azure App Service API
- `npm run deploy:hosting` → `scripts/deploy-firebase.sh` — Firebase Hosting static SPA
- `npm run deploy:all` → `scripts/deploy-all.sh` — both, API before hosting
- `npm run smoke` → `scripts/smoke-test-deployment.ts` — post-deploy probe

No unscoped `deploy` script exists — only the three namespaced variants above. Full runbook: AGENTS.md §12.

## Documentation & specs location

- Feature Specifications: `docs/features/<domain>/` (Level A 37-section specs, Level B briefs, Level C ideas).
- Master Planning System: `docs/planning/` (`00-PLANNING-INDEX.md` through `15-NEXT-WORK-QUEUE.md`).
- Executable Implementation Plans: `docs/plans/`.
- Technical & Engineering Domain Docs: `docs/engineering/domains/`.

## Completion protocol (after any code change)

- Docs pass: update affected `FILE:` headers + touched docs (specs in `docs/features/`, plans in `docs/planning/`, or technical domain docs in `docs/engineering/domains/`). The repo registers a `docs-writer` agent at `docs/agent/agents/docs-writer.md`; where a host cannot dispatch it, perform the same checklist inline. Never leave code and documentation out of sync.
- Write a timestamped `.ai-memory/<date>T<time>+0200-<tool>-<slug>.md` session record
  (tool, branch, task, progress, changed files, verify tail). Never commit `.ai-memory/`.
- Full format: `docs/engineering/AI-AGENT-GOVERNANCE.md` §G; rule: AGENTS.md §11.

## Git

- Branch-agnostic trunk rule: never commit directly to trunk; resolve it dynamically
  with `git rev-parse --abbrev-ref origin/HEAD` (CI guards both `master` and `main`).
- Work on `feat/*`, `fix/*`, `chore/*` branches; Conventional Commit titles.
- Never force-push or `reset --hard` shared history without explicit authorization.
- Fetch upstream (`git fetch --all --prune`) before creating a branch or worktree;
  base new work on the latest upstream state, never on stale local refs (AGENTS.md §18.3).

## Operating rules — bind you directly

Canonical: **AGENTS.md §18**. Read §18 before coding; this is a compression, not a substitute.

1. Plan before code; trivial fixes get trivial plans (§18.1).
2. Smallest correct change; no speculative abstractions or opportunistic cleanup (§18.2).
3. Fetch upstream before branching/worktrees; never overwrite user changes, force-push,
   rewrite shared history, or mix unrelated work (§18.3).
4. Subagents only for cleanly separable work; explicit ownership, no concurrent edits to
   the same file unless coordination is explicitly required; parent owns integration (§18.4).
5. Own the bug to verification; fix cause not symptom; never silence errors (§18.5).
6. "Done / fixed / working / resolved / production ready" require evidence; an unrun
   check is not a pass; state what stayed unverified (§18.6).
7. Maintain `.ai-memory`: search before writing, newest first, merge duplicates, delete
   obsolete guidance, evidence under `.ai-memory/evidence/`, never secrets (§18.7).
8. Learn from corrections — find why, fix, check blast radius, record the lesson (§18.8).
9. Completion standard checklist before reporting done (§18.9).
10. Internal governance markers (`AGENTS.md §N`, `Spec §N`) belong in evidence — never in
    rendered copy, reports, exports or client-facing error strings (§18.10).

Agent work modes (DISCOVER / PLAN / IMPLEMENT / RESUME): canonical definitions in AGENTS.md §21. DISCOVER and PLAN never modify product code; IMPLEMENT works one READY task only per docs/planning/AGENT_TASK_PROTOCOL.md gates; RESUME preserves uncommitted changes. Eligible work: docs/planning/15-NEXT-WORK-QUEUE.md (`NOW READY` only — listing is not authorization).

## File headers & path-scoped rules

- Source files carry the `FILE:` header block (AGENTS.md §8); `.md` docs use slim
  governance headers, not the code skeleton.
- Path-scoped guidance: `.github/instructions/*.instructions.md` (applyTo-gated).
- **Directory-Scoped Instructions:** Before **changing** a file (create, edit, move, delete), read every nested `AGENTS.md` from repo root down to that directory, parent-to-child; reads and searches are not gated. The authoritative directory→file list is `AGENTS.md` §20.3 — nested files are not guaranteed to auto-load, so cite the one you used. For `docs/**`, load `docs/AGENTS.md` first. Helper: `bash scripts/quality/discover-instructions.sh <path>`. Tier 2 changes require `docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md`; instruction-file edits are never exempt.

## Forbidden

- Secrets/tokens/connection strings in code, logs, or workflows.
- `alert()` for user feedback; raw hex or `slate-*`/`zinc-*` surfaces.
- `pull_request_target` in new workflows; pushes/merges by automation except
  Dependabot patch/minor auto-merge after green checks.
