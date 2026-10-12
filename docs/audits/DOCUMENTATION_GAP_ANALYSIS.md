<!--
FILE: docs/audits/DOCUMENTATION_GAP_ANALYSIS.md
PURPOSE: Record gaps, stale claims, duplicates and conflicts found in the source suite and repository.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Reconciled the earlier draft to the inspected working tree and full source review.
-->

# Documentation Gap Analysis — 2026-10-09

## Source suite accounting

All 35 supplied Markdown documents were read and compared by content. At first comparison 31 destination files were byte-identical and four differed because they already included project-specific content: README.md, CHANGELOG.md, docs/README.md and docs/AGENT_DOCUMENTATION_RULES.md. Existing content was preserved. See DOCUMENTATION_SOURCE_INVENTORY.md for per-file decisions. No source file was skipped.

## Gaps and outdated claims resolved

- Root README used Vite 6, POSTGRES_URL, an undocumented pair of dev scripts/ports, a false Firebase-to-Azure fallback description and machine-specific file URIs. Updated from package.json, src/db/index.ts, server.ts and src/types/storage.ts.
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
