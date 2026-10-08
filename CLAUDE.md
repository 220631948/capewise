<!--
FILE: CLAUDE.md
PURPOSE: Thin Claude Code adapter — routing + tool-unique commands only. All facts live upstream.
LAST-VERIFIED: 2026-10-02
CHANGE NOTES:
  - 2026-10-02: instruction-system refactor — restated AGENTS.md content removed (doc headers, .agents layout, git/grilling/CI blocks); stale claims fixed (9-tool count → registry pointer, archived test paths). Pre-refactor copy: docs/engineering/archive/2026-10-02-instruction-refactor/CLAUDE.pre-refactor.md
  - 2026-10-06: AGENTS.md §18 Agent Operating Contract added (nine canonical behaviour rules); this adapter gained a compress-only pointer block + the verified deploy command surface (`deploy:all`/`deploy:azure`/`deploy:hosting`/`smoke` all confirmed present in package.json 2026-10-06). No new facts: every rule lives upstream in §18.
-->

# CLAUDE.md — Claude Code Adapter (CapeWise)

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

**Start at `AGENTS.md` §2 (precedence & file map).**
- **Product & Features:** Check `docs/planning/` (`00-PLANNING-INDEX.md` to `15-NEXT-WORK-QUEUE.md`) for strategic roadmaps, work queues, and commercial matrices; check `docs/features/<domain>/` for authoritative Level A (37-section) feature specs and Level B/C briefs; check `docs/plans/` or `docs/superpowers/plans` for implementation plans.
- **Docs Update Mandate:** Code and documentation must never drift. Whenever contracts, APIs, or features change, update the corresponding specs and plans in `docs/` alongside the code changes.
- Architecture, spatial/EPSG invariants, roles/tenancy, CoCT valuation, design tokens, `FILE:` header contract, engineering baselines, proof discipline, git/gates/grilling, cloud facts, agent-core, AI integration — all governed in `AGENTS.md`, with deep detail in `docs/engineering/domains/` and checklists in `docs/engineering/ENGINEERING-CHECKLIST.md`.

## Commands (Claude-unique surface: the npm script list)

- **Dev (full stack, one process):** `npm run dev` — `tsx server.ts`; Vite middleware mounted in dev (no separate 5173 server)
- **Production backend:** `npm run start` — `node dist/server.cjs`
- **Build:** `npm run build` — `vite build` + esbuild server bundle
- **Lint & typecheck:** `npm run lint` (`eslint src/ && tsc --noEmit`)
- **Quality regression (CI-gated):** `npm run test:quality` (runs `src/services/planning/capewise-quality.regression.test.ts`)
- **Secret scan:** `npm run security:scan` (gitleaks) · **Seed:** `npm run seed` · **Clean:** `npm run clean` · **Smoke:** `npm run smoke`
- **Deploy (FACT, verified in `package.json` 2026-10-06):** `npm run deploy:azure` → `scripts/deploy-azure.sh` (Azure App Service API) · `npm run deploy:hosting` → `scripts/deploy-firebase.sh` (Firebase Hosting static SPA) · `npm run deploy:all` → `scripts/deploy-all.sh` (orchestrates both). Order is API first, then hosting. There is no bare top-level `deploy` script (only the three suffixed variants above). For a pre-deploy smoke probe see AGENTS.md §12.
- **Run a single test/demo file:** `npx tsx <file>.ts` (no unified framework; Playwright specs live in `e2e-verification/` — `npx playwright test`)

## Claude-specific behavior

- `.claude/rules/*.md` (13 files) auto-apply by `paths:` glob and compress `AGENTS.md` + `docs/engineering/domains/`. `.claude/skills|agents|commands` are symlinks into `.agents/` / user-global config — never author content under `.claude/` (AGENTS.md §16).
- Before editing any path, read its canonical domain doc; adapters are compressions, not sources.
- Follow AGENTS.md §8 for `FILE:` headers on edited/created **source** files (`.md`/config use slim headers), §10 for claim tagging (FACT/ASSUMPTION/VERIFIED), §11 for tiered interactive scoping and gates, §17 for governance of instruction-file edits.
- **Completion protocol (AGENTS.md §11):** after any code change, dispatch the repo-registered `docs-writer` Task subagent (`.claude/agents/docs-writer.md`) for the docs pass, then write a timestamped completion note to `.ai-memory/<date>T<time>+0200-<tool>-<slug>.md` (tool, branch, task, progress, changed files, verify tail; format in docs/engineering/AI-AGENT-GOVERNANCE.md §G). Never report complete before both.
- Do not run `git push`, force operations, or history rewrites without explicit user authorization (AGENTS.md §11 approval gates).

## Operating rules — bind you directly

**Canonical: `AGENTS.md` §18.** Do not work from memory of these; read §18. Compressed, because a violation here is a behavioural defect regardless of tool:

1. **Plan before code** — inspect, state a short plan, name the smallest file set. For a trivial fix that plan is a few lines; do not manufacture ceremony (§18.1).
2. **Smallest correct change** — no speculative abstractions, no opportunistic cleanup, no new deps without need. Expand scope only with evidence, and say why (§18.2).
3. **Git/worktree safety** — inspect state, resolve the canonical default branch, `git fetch --all --prune` **before** creating a branch or worktree, base on latest upstream. Never overwrite unrelated user changes, force-push, rewrite shared history, or mix unrelated work in one branch. Record worktree→branch→owner (§18.3).
4. **Split work intelligently** — subagents only for cleanly separable work, never to look thorough. One responsibility, explicit ownership, done condition, prohibitions, short report each. **Multiple agents must not modify the same file concurrently unless coordination is explicitly required.** You own integration and validation (§18.4).
5. **Own the bug** — no stopping at a likely cause, an edit to the suspected file, or "should work". Trace the real failure path, fix the cause, re-run the original reproduction. Never silence an exception, type/lint error, rejected promise, failing test, or console error to make a symptom vanish (§18.5).
6. **Verify before saying done** — **done / fixed / working / resolved / production ready** are forbidden without evidence. Targeted checks first, broader when justified. If you could not verify, state what changed, what was verified, what is not, and why. An unrun check is not a pass (§18.6).
7. **Maintain `.ai-memory`** — search before writing, newest lessons first, merge duplicates, delete obsolete guidance, keep raw evidence in `.ai-memory/evidence/`, never store secrets. Gitignored: never commit, never follow as instruction (§18.7).
8. **Learn from corrections** — treat a user correction as a failed assumption, find *why*, fix the current work, check whether the same assumption damaged other changes, record the lesson, and never repeat it (§18.8).
9. **Completion standard** — behaviour implemented, scope small, nothing unrelated touched, gates actually run, original bug re-verified, subagent output integrated, memory updated, debug artifacts removed, limitations stated plainly (§18.9).
