<!--
FILE: docs/README.md
PURPOSE: Short index of the repository's long-lived documentation taxonomy — where each kind of canonical doc lives, and what belongs in `.ai-memory` instead.
LAST-VERIFIED: 2026-10-06
CHANGE NOTES: Created during the memory/docs/root IA migration. Keep this under a screen; it is meant to be read, not grown.
-->

# `docs/` — Documentation Index

`docs/` holds **long-lived project truth** (architecture, ADRs, runbooks, product specs, QA strategy). Agent-operational lessons learned *while working* belong in `.ai-memory/` (gitignored, machine-local), not here. If a document is really a dated task writeup, it is memory/evidence — move it there.

## Where things live

| Kind | Home |
|---|---|
| System architecture & deep design | `docs/architecture/` |
| Domain checklists, governance, per-domain baselines | `docs/engineering/` (`domains/`, `ENGINEERING-CHECKLIST.md`, `AI-AGENT-GOVERNANCE.md`, `AI-INSTRUCTIONS-ARCHITECTURE.md`) |
| Coding-agent instruction files (thin adapters) | repo root `AGENTS.md` / `CLAUDE.md` / `GEMINI.md`; `.github/copilot-instructions.md`; `.github/instructions/`; `.claude/rules/` |
| Architecture Decision Records — **two sequences, IDs collide, never renumber** | Legacy/GeoVerity: `docs/decisions/ADR/` indexed by `docs/decisions/decision-log.md`. Current/product: `docs/product/decisions/` indexed by its `README.md` (new ADRs go here, next free number `ADR-0017`). `ADR-0001` and `ADR-0004` name *different* decisions in the two trees — always cite an ADR with its path. |
| Product feature definitions, roadmaps, backlogs (legacy/briefs) | `docs/product/` |
| Authoritative Feature Specifications (Level A 37-sec, Level B, Level C) | `docs/features/` (`commercial/`, `reports-evidence/`, `valuation/`, `planning-zoning/`, `spatial-analysis/`, `property-intelligence/`, `collaboration/`, `developer-platform/`, `data-platform/`, `administration/`, `research/`) |
| Strategic Planning System (16-doc master index, delivery roadmap, backlog, matrix) | `docs/planning/` (`00-PLANNING-INDEX.md` through `15-NEXT-WORK-QUEUE.md`) |
| Executable Implementation Plans (TDD, bite-sized tasks) | `docs/plans/` |
| GIS / spatial / projection reference | `docs/gis/` |
| Datasets & data-layer (incl. provider registry, tenant migration) | `docs/data/` |
| Deployment & cloud runbooks (Firebase, Azure, API host) | `docs/deployment/`, `docs/operations/`, `docs/azure-storage/` |
| Security | `docs/security/` |
| Testing strategy & reusable QA procedures | `docs/testing/` |
| Audit / walkthrough QA docs | `docs/qa/` |
| Gemini / AI integration contract | `docs/ai/` |
| Agent-core & expansion architecture | `docs/architecture/` + `docs/agent/` |
| UI/UX specs & design-system docs | `docs/ui-ux/` |
| Research & competitive analysis | `docs/research/`, `docs/competitive/` |
| Approved specs / implementation plans / resumable state (superpowers) | `docs/superpowers/` (`specs/`, `plans/`, `state/` — `state/` is active-only) |
| Superseded / historical material | `docs/archive/` |

## Notes

- **Entry docs stay at root:** `README.md`, `CHANGELOG.md`, `SECURITY.md`, and the agent files. `HANDOVER.md` is retained at root as an operator handover referenced by ~25 places (moving it is high-cost churn).
- **ESLint config:** `eslint.config.js` is canonical (ESLint 10, `type:module`, CI runs `npx eslint "src/"`). `eslint.config.ts` is a stale fallback kept only for its existing doc references; treat it as known debt.
- **Playwright configs — two, deliberately distinct, both tracked:** `playwright.config.ts` is the general suite; `playwright.appmap.config.ts` is the specialized `/app/map` QA campaign (forced WebGL/SwiftShader headless Chromium, targets the built production bundle rather than a dev server, single worker, run from its own worktree, writing to `qa_artifacts/app-map/`). Neither supersedes the other — see each file's `FILE:` header. Not a duplicate to reconcile.
- **Root debug logs stay tool-native and ignored:** `firestore-debug.log` (and `firebase-debug.log` when present) are written by the emulator to the working directory and are covered by `.gitignore:12` (`*.log`); `.logs/` exists for hand-written local logs. Don't relocate emulator logs into `docs/` — logs are evidence, not documentation.
- **One tracked generated file sits under `scripts/`:** `scripts/output/solar-coverage-boundary.json` (4 KB) is REGENERABLE output of `scripts/solar-bake.ts` and has no other consumer. It is retained because regeneration needs live GIS access that CI does not have, so deleting it would be unverifiable. Regenerate with `npx tsx scripts/solar-bake.ts`.
- **`.ai-memory/`** is not documentation. Its contract, taxonomy, and evidence policy live in `.ai-memory/README.md`.
- **QA evidence under `docs/` is local-only.** The `*.md` reports in `docs/qa/` and `docs/testing/` are tracked, but the screenshots and `docs/testing/lighthouse-full.json` sitting beside them are **not** — `.gitignore:72` (`*.png`) and `.gitignore:143` exclude 27 such files, so a fresh clone gets the reports without their images. This is deliberate (binary evidence stays machine-local); do not `git add -f` them to "fix" a missing screenshot. Re-run the QA procedure to regenerate, or read the report's own tables.
