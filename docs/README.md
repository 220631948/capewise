<!--
FILE: docs/README.md
PURPOSE: Short index of the repository's long-lived documentation taxonomy — where each kind of canonical doc lives, and what belongs in `.ai-memory` instead.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Created during the memory/docs/root IA migration. Keep this under a screen; it is meant to be read, not grown.
-->

# `docs/` — Documentation Index

`docs/` holds **long-lived project truth** (architecture, ADRs, runbooks, product specs, QA strategy). Agent-operational lessons learned *while working* belong in `.ai-memory/` (gitignored, machine-local), not here. If a document is really a dated task writeup, it is memory/evidence — move it there.

## Where things live

| Kind | Home |
|---|---|
| System architecture & deep design | `docs/architecture/` |
| Domain checklists, per-domain baselines | `docs/engineering/` (`domains/`, `ENGINEERING-CHECKLIST.md`, `AI-AGENT-GOVERNANCE.md`, `AI-INSTRUCTIONS-ARCHITECTURE.md`) |
| Agent operating protocols (interviews, security & Git gates, decision records) | `docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md`, `docs/engineering/SECURITY_AND_GIT_GATES.md`, `docs/engineering/DECISION-RECORDS.md` (`QDR-*`) |
| Agent learning system (recall deck, spaced review) | `docs/engineering/AGENT_LEARNING_SYSTEM.md`, `scripts/learning/` |
| Subsystem-scoped agent instructions | nested `AGENTS.md` files — authoritative list in `../AGENTS.md` §20.3 (`src/agent-core/`, `src/backend/`, `src/server/`, `src/components/`, `src/mcp/`, `docs/`, `docs/planning/`, `functions/`) |
| Coding-agent instruction files (thin adapters) | repo root `AGENTS.md` / `CLAUDE.md` / `GEMINI.md`; `.github/copilot-instructions.md`; `.github/instructions/`; `.claude/rules/` |
| **Which document governs concern X** (ownership arbitration, contested boundaries, reading order) | `DOCUMENTATION_MAP.md` — this file owns *where*, the map owns *who is authoritative* |
| Architecture Decision Records — **three sequences, IDs collide, never renumber** | Legacy/GeoVerity: `docs/decisions/ADR/` indexed by `docs/decisions/decision-log.md`. Current/product: `docs/product/decisions/` indexed by its `README.md` (new ADRs go here, next free number `ADR-0017`). `ADR-0001` and `ADR-0004` name *different* decisions in the two trees — Supplied docs/decisions/ADR-00*.md is a third Proposed sequence. Always cite full path and check every index. |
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
| Public landing page (`/`): evidence, truth register, design directions, plan, verification | `docs/ui-ux/landing-transformation/` (`00-DISCOVERY.md`, `01-DESIGN-AND-PLAN.md`, `02-VERIFICATION.md`) |
| Research & competitive analysis | `docs/research/`, `docs/competitive/` |
| Approved specs / implementation plans / resumable state (superpowers) | `docs/superpowers/` (`specs/`, `plans/`, `state/` — `state/` is active-only) |
| Supplied documentation suite v0.2 (flat, proposed/requirements) | `DESIGN.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md` (root, see `.gitignore` note below); `docs/PRODUCT.md`, `docs/REQUIREMENTS.md`, `docs/API_CONTRACTS.md`, `docs/DATA_MODEL.md`, `docs/SECURITY.md`, `docs/TESTING.md`, `docs/DEPLOYMENT.md`, `docs/GIS_DATA_GOVERNANCE.md`, `docs/REPORTING_AND_PROVENANCE.md`, `docs/OPERATIONS.md`, `docs/OBSERVABILITY.md`, `docs/REPOSITORY_AUDIT.md`, `docs/TRACEABILITY.md`, `docs/SOURCE_REGISTER.md`, `docs/AGENT_DOCUMENTATION_RULES.md`, `docs/ROADMAP.md`, `docs/BACKLOG.md`, `docs/COMMERCIAL_MODEL.md`, `docs/IMPLEMENTATION_HANDOFF.md`, `docs/APP_FLOWS.md`, `docs/DESIGN_SYSTEM.md`; `docs/decisions/ADR-00*.md` (Proposed); `docs/features/COM-01*`, `REV-01*` |
| Superseded / historical material | `docs/archive/` |

## Start with a question

| Need | Start here |
|---|---|
| First-time developer | ../README.md, ../DESIGN.md, ../ARCHITECTURE.md, then package.json and audits/CURRENT_STATE_AUDIT.md |
| AI coding agent | ../AGENTS.md §19.3 + §19.14 → `DOCUMENTATION_MAP.md` for the authoritative document → matching source → approved ADR by full path; read docs only for the task |
| Frontend | ../DESIGN.md, DESIGN_SYSTEM.md, APP_FLOWS.md, src/App.tsx and src/index.css |
| Backend/API | API_CONTRACTS.md, SECURITY.md, audits/ARCHITECTURE_RISKS.md, server.ts and functions/src |
| GIS/data | GIS_DATA_GOVERNANCE.md, SOURCE_REGISTER.md, coordinate ADR (Proposed), current audit |
| Security/privacy | SECURITY.md, engineering/domains/tenancy-and-authorization.md, risk register and rules |
| Architecture | ../ARCHITECTURE.md, current audit, decisions/README.md; cite colliding ADRs by path |
| Commercial planning | COMMERCIAL_MODEL.md and COM-01; cross-check canonical commercial specifications |
| QA/release | TESTING.md, ../.github/workflows/ci.yml, DEPLOYMENT.md, OPERATIONS.md, integration report |

## Authority and statuses

Use VERIFIED, PARTIAL, PLANNED, PROPOSED, SUPERSEDED or UNKNOWN for implementation maturity. The imported CURRENT label means the October reported baseline, not fresh runtime verification. BLOCKED and RESEARCH_REQUIRED describe workflow. Current source/configuration establishes behavior; approved requirements and ADRs establish intended behavior. Preserve mismatches. See audits/IMPLEMENTATION_VERIFICATION_MATRIX.md.

## Notes

- **Supplied suite v0.2 (2026-10-08; 35 files):** reconciled 2026-10-09. It remains a requirements/proposal baseline, not a current audit; its CURRENT labels are historical. Implementation is sourced from current code/configuration; intent from approved requirements/ADRs (AGENTS.md §19.4). See the implementation matrix, risk register and reconciliation plan.
- **ADR ID collision — third sequence, never renumber:** supplied `docs/decisions/ADR-001`/`ADR-004` name *different* decisions from both `docs/decisions/ADR/0001|0004` and `docs/product/decisions/ADR-0001|0004`. Always cite ADRs with full path.
- **Root suite files:** ARCHITECTURE.md, DESIGN.md and CONTRIBUTING.md were initially covered by the root Markdown wildcard. A concurrent .gitignore change adds explicit exceptions; they are now untracked and visible. Review/publication is separate and the edits are not in HEAD.
- **Entry docs stay at root:** `README.md`, `CHANGELOG.md`, `SECURITY.md`, and the agent files. `HANDOVER.md` is retained at root as an operator handover referenced by ~25 places (moving it is high-cost churn).
- **ESLint config:** `eslint.config.js` is canonical (ESLint 10, `type:module`, CI runs `npx eslint "src/"`). `eslint.config.ts` is a stale fallback kept only for its existing doc references; treat it as known debt.
- **Playwright configs — two, deliberately distinct, both tracked:** `playwright.config.ts` is the general suite; `playwright.appmap.config.ts` is the specialized `/app/map` QA campaign (forced WebGL/SwiftShader headless Chromium, targets the built production bundle rather than a dev server, single worker, run from its own worktree, writing to `qa_artifacts/app-map/`). Neither supersedes the other — see each file's `FILE:` header. Not a duplicate to reconcile.
- **Root debug logs stay tool-native and ignored:** `firestore-debug.log` (and `firebase-debug.log` when present) are written by the emulator to the working directory and are covered by `.gitignore:12` (`*.log`); `.logs/` exists for hand-written local logs. Don't relocate emulator logs into `docs/` — logs are evidence, not documentation.
- **One tracked generated file sits under `scripts/`:** `scripts/output/solar-coverage-boundary.json` (4 KB) is REGENERABLE output of `scripts/solar-bake.ts` and has no other consumer. It is retained because regeneration needs live GIS access that CI does not have, so deleting it would be unverifiable. Regenerate with `npx tsx scripts/solar-bake.ts`.
- **`.ai-memory/`** is not documentation. Its contract, taxonomy, and evidence policy live in `.ai-memory/README.md`.
- **QA evidence under `docs/` is local-only.** The `*.md` reports in `docs/qa/` and `docs/testing/` are tracked, but the screenshots and `docs/testing/lighthouse-full.json` sitting beside them are **not** — `.gitignore:72` (`*.png`) and `.gitignore:143` exclude 27 such files, so a fresh clone gets the reports without their images. This is deliberate (binary evidence stays machine-local); do not `git add -f` them to "fix" a missing screenshot. Re-run the QA procedure to regenerate, or read the report's own tables.
