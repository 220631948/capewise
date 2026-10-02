<!--
FILE: CLAUDE.md
PURPOSE: Thin Claude Code adapter — routing + tool-unique commands only. All facts live upstream.
LAST-VERIFIED: 2026-10-02
CHANGE NOTES:
  - 2026-10-02: instruction-system refactor — restated AGENTS.md content removed (doc headers, .agents layout, git/grilling/CI blocks); stale claims fixed (9-tool count → registry pointer, archived test paths). Pre-refactor copy: docs/engineering/archive/2026-10-02-instruction-refactor/CLAUDE.pre-refactor.md
-->

# CLAUDE.md — Claude Code Adapter (CapeWise)

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

**Start at `AGENTS.md` §2 (precedence & file map).** Architecture, spatial/EPSG invariants, roles/tenancy, CoCT valuation, design tokens, `FILE:` header contract, engineering baselines, proof discipline, git/gates/grilling, cloud facts, agent-core, AI integration — all governed there, with deep detail in `docs/engineering/domains/` and checklists in `docs/engineering/ENGINEERING-CHECKLIST.md`.

## Commands (Claude-unique surface: the npm script list)

- **Dev (full stack, one process):** `npm run dev` — `tsx server.ts`; Vite middleware mounted in dev (no separate 5173 server)
- **Production backend:** `npm run start` — `node dist/server.cjs`
- **Build:** `npm run build` — `vite build` + esbuild server bundle
- **Lint & typecheck:** `npm run lint` (`eslint src/ && tsc --noEmit`)
- **Quality regression (CI-gated):** `npm run test:quality` (runs `src/services/planning/capewise-quality.regression.test.ts`)
- **Secret scan:** `npm run security:scan` (gitleaks) · **Seed:** `npm run seed` · **Clean:** `npm run clean` · **Smoke:** `npm run smoke`
- **Run a single test/demo file:** `npx tsx <file>.ts` (no unified framework; Playwright specs live in `e2e-verification/` — `npx playwright test`)

## Claude-specific behavior

- `.claude/rules/*.md` (13 files) auto-apply by `paths:` glob and compress `AGENTS.md` + `docs/engineering/domains/`. `.claude/skills|agents|commands` are symlinks into `.agents/` / user-global config — never author content under `.claude/` (AGENTS.md §16).
- Before editing any path, read its canonical domain doc; adapters are compressions, not sources.
- Follow AGENTS.md §8 for `FILE:` headers on edited/created **source** files (`.md`/config use slim headers), §10 for claim tagging (FACT/ASSUMPTION/VERIFIED), §11 for tiered interactive scoping and gates, §17 for governance of instruction-file edits.
- **Completion protocol (AGENTS.md §11):** after any code change, dispatch the repo-registered `docs-writer` Task subagent (`.claude/agents/docs-writer.md`) for the docs pass, then write a timestamped completion note to `.ai-memory/<date>T<time>+0200-<tool>-<slug>.md` (tool, branch, task, progress, changed files, verify tail; format in docs/engineering/AI-AGENT-GOVERNANCE.md §G). Never report complete before both.
- Do not run `git push`, force operations, or history rewrites without explicit user authorization (AGENTS.md §11 approval gates).
