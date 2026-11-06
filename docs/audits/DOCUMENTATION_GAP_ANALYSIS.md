<!--
FILE: docs/audits/DOCUMENTATION_GAP_ANALYSIS.md
PURPOSE: Record gaps, stale claims, duplicates and conflicts found in the source suite and repository.
LAST-VERIFIED: 2026-10-14
CHANGE NOTES: Reconciled the earlier draft to the inspected working tree and full source review. 2026-10-14: appended AUDIT-2026-10 coverage section (audited revision 5eab8fc).
-->

# Documentation Gap Analysis — 2026-10-09

## Source suite accounting

All 35 supplied Markdown documents were read and compared by content. At first comparison 31 destination files were byte-identical and four differed because they already included project-specific content: README.md, CHANGELOG.md, docs/README.md and docs/AGENT_DOCUMENTATION_RULES.md. Existing content was preserved. See DOCUMENTATION_SOURCE_INVENTORY.md for per-file decisions. No source file was skipped.

## Gaps and outdated claims resolved

- Root README used Vite ^8.3.5, POSTGRES_URL, an undocumented pair of dev scripts/ports, a false Firebase-to-Azure fallback description and machine-specific file URIs. Updated from package.json, src/db/index.ts, server.ts and src/types/storage.ts.
- Architecture concept diagram omitted the client Firebase AI Logic path and allowed a Null-Island exception inconsistent with canonical spatial policy. Clarified without accepting any Proposed ADR.
- Product overview and canonical requirements used colliding bare FR-IDs. Product summary IDs now use PRODUCT-FR.
- OPERATIONS suggested .env.example as authority for environment names. Current consuming code/config is the authority; values remain private.
- Agent instruction §19 now distinguishes implementation maturity from workflow blockers and approved intent from current implementation.
- ADR registries have three sequences with conflicting numbers. Full-path references are required.

## Remaining discrepancies and research

- Code paths confirm risks in tenant onboarding/member updates, invitation redemption, Firestore rules and imported tiles. Current route/rules matrix and deployed policies remain unverified. See risk register and SEC tasks.
- Local repro probes found Lo19 sign/longitude errors, invalid-coordinate substitution, inferred SG26 collisions and malformed geometry acceptance. See GIS tasks.
- Canonical and hardcoded/legacy valuation paths diverge; current statutory authority is not confirmed.
- Server dossier hash is selected JSON in a process Map while PDF wording claims authentic/immutable. Client preflight trusts a user flag and omits metadata from hashed fields.
- No live cloud/deployment/browser/provider/legal/licensing verification was made.
- Canonical product/feature/pricing assumptions conflict with imported COM/REV proposals; retain both pending owner decision.
- Root Markdown ignored status changed during the audit. It was initially ignored at .gitignore:76; a concurrent unowned .gitignore edit now adds exceptions and status lists root docs as untracked. This task did not modify .gitignore; the concurrent changes need owner review.

## Duplication and taxonomy

The canonical index preserves the existing docs/architecture, docs/engineering, docs/product, docs/features and docs/planning structure. Supplied flat docs coexist as imported requirement/design briefs. No documents were deleted or broadly moved. Long-term taxonomy consolidation remains optional and requires a crosswalk first.

## Not performed

The six specifications referenced by the historical source register are present at docs/specifications/01–06 in this repository; their original not-available note refers to the 2026-10-08 source-drafting session. Browser QA, Mermaid rendering and deployed data/license validation remain NOT RUN/BLOCKED as detailed in the integration report.

## AUDIT-2026-10 coverage (2026-10-14, audited revision 5eab8fc)

- **Executed scope:** full docs inventory recount (499 tracked `.md` under `docs/` — 474 nested + 25 at `docs/` root; 897 repo-wide; header census 182/499 = 36.5% carry `LAST-VERIFIED:`), plus E1 deep audit of the PermitWise module, agent-core registry/planner/egress contract, AI paths and PII-scrub coverage, tenancy/authorization guards, valuation canonical path, GIS projection guards, PostgreSQL authority split, test/CI reality, and a documentation→code citation sweep. Findings land in `AUDIT-2026-10-EXECUTION-LEDGER.md`, §5 of `DOCUMENTATION_RECONCILIATION_MATRIX.md` (CONFLICT-2026-10-01..09), `ARCHITECTURE_RISKS.md` (R-SEC-09/10, R-OPS-02, R-DOC-05) and the IVM claim rows stamped 2026-10-14.
- **Development-phase reconciliation (audit GATE 7):** authoritative governance (`docs/planning/15-NEXT-WORK-QUEUE.md`, 2026-10-14) records Waves 0–2 complete, PermitWise Waves 3–4 in flight, `NOW READY: none`, `PBI-028` next; code corroborates — PBI-026 (`be2da97`) and PBI-027 (`5eab8fc`) are committed on `feat/permitwise-pbi027`, PBI-028..035 remain Planned. The branch name is descriptive, not an approved phase; no discrepancy remains open.
- **Checks NOT_EXECUTED by policy (with reason):** `npm run build` (writes `dist/`), `security:scan`/`security:gate` (gitleaks spawns; temp-file writes), full `test:quality` tsx runs (side effects unproven), `npm run dev`/`smoke`/Playwright/any network or cloud probe (forbidden by the audit spec). Read-only stdout scanners (`docs:links`, `governance:gate`, `verify-documented-scripts`, `compliance-check`) ARE run — tails in the execution ledger. Static inspection is not runtime verification; every runtime-dependent row above stays UNKNOWN.
- **New unowned surfaces created by this audit:** the `docs/audits/AUDIT-2026-10-*` family (ledger, handoff, ownership, proposals) and `docs/notebooklm/**` — both registered in `docs/DOCUMENTATION_MAP.md` §3 during this pass; root Markdown itself stayed read-only (proposals in `AUDIT-2026-10-PROTECTED-CHANGE-PROPOSALS.md`).
- **Remaining honesty limits:** ~63% of docs still lack `LAST-VERIFIED` headers; ADR-0017..0025 remain unratified; this audit certified code presence/wiring/limits for selected domains, not operational correctness of deployed services.
