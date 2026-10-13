<!--
FILE: docs/plans/DOCUMENTATION_RECONCILIATION_PLAN.md
PURPOSE: Record completed reconciliation, source conflicts, blockers, and measurable follow-up.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Added 2026-10-09 follow-up pass reconciling audit documents against the SEC-001 implementation.
-->

# Documentation Reconciliation Plan — 2026-10-09

## Completed

- Located /home/mr/Desktop/firebase-project, recorded branch/status/HEAD, and copied existing Markdown targets to a recoverable local snapshot before edits.
- Read all 35 supplied Markdown files (159,489 bytes), captured source hashes and destination comparisons, and recorded each source decision in docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md.
- Preserved existing README, CHANGELOG, docs index and documentation governance content while resolving source conflicts.
- Added the canonical AGENTS.md §19.1–19.13 contract; retained stable §§1–18. Refreshed Claude/Gemini adapters, added one scoped Copilot docs adapter and corrected the GIS/valuation adapter.
- Corrected source-backed README/architecture statements, restored task navigation, and created current-state, risk, verification and prioritized backlog artifacts.
- Formally approved ADR-001 (Identity & Tenancy) and ADR-002 (Spatial Coordinates); ADR-003 (Report Artifacts) and ADR-004 (Commercial Ledger) remain Proposed pending backend implementation.
- Authorized and implemented `.gitignore:76` negations for root `DESIGN.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md`, resolving DOC-002.
- No product feature was implemented; no commit, push, merge, reset, rebase or deployment occurred.

## Follow-up pass — 2026-10-09 (post SEC-001 reconciliation)

Commit dea33ca implemented SEC-001 source guards without a documentation pass. This follow-up reconciled the audit set to the implemented code:

- CURRENT_STATE_AUDIT.md findings 1 and 4 updated to MITIGATED / PARTIALLY MITIGATED with current server.ts citations (7135, 7151, 7265, 7308–7318, 7459, 7467).
- ARCHITECTURE_RISKS.md: R-SEC-01 and R-SEC-02 downgraded to mitigated-in-source; R-SEC-03 marked partially mitigated (production-gated fallback).
- IMPLEMENTATION_VERIFICATION_MATRIX.md: onboarding and add-member rows raised to VERIFIED source + contract test with residuals.
- PRIORITIZED_ENGINEERING_BACKLOG.md: SEC-001 recorded as IMPLEMENTED in source with met/open acceptance items; SEC-002 noted as partially mitigated.
- Evidence: scripts/test_security_tenant_isolation.ts — 28/28 checks PASS, executed 2026-10-09.

## Conflicts and decisions still open

1. PRODUCT-FR versus REQUIREMENTS FR namespace: summary IDs namespaced; product owner decides future canonical namespace.
2. ADR status tracking: ADR-001 and ADR-002 approved; ADR-003 and ADR-004 remain Proposed awaiting implementation slices.
3. COM-01/02 versus FEAT-COMM-001/002 differ on provider, priority, price and ledger. Keep every value as a hypothesis until product owner chooses.
4. REV-01 versus FEAT-REP-001/002 differ on price and verification language. Owner defines promise and evidence contract before paid use.
5. Flat documentation coexists with product/features/planning/domain documents. Maintain links; consider consolidation only after an owner-approved crosswalk.
6. Current working-tree source findings are not a production security certificate. Deployment, IAM, legal tariff/source authority and licensed-data checks remain unverified.

## Concurrent workspace changes

During this review, .gitignore gained root Markdown exceptions and source paths src/contexts/ConnectionHealthContext.tsx and src/components/landing/TerrainHeroMap.tsx changed relative to the initial snapshot. Those paths were not edited by this task. .gitignore currently makes DESIGN.md, ARCHITECTURE.md and CONTRIBUTING.md visible to Git, but they remain untracked. These concurrent changes should be reviewed as independent work.

## Follow-up acceptance gates

1. SEC-001–004: approved membership policy, server enforcement, Firestore emulator matrix, and cold/warm tile cache negative tests.
2. GIS-001–005 and VAL-001: declared CRS fixtures, source-issued parcel identity, unavailable-state coverage, geometry boundary tests and canonical rate parity.
3. REP-001–002: owner-approved artifact/approval contract and tamper/restart/authorization tests.
4. SEC-005–007 and OPS-001: bind all sessions/tenants; verify function IAM, deployed release and recovery evidence.
5. DOC-001/DOC-004: owner decisions for requirement namespace and proposed ADRs.
6. Review .gitignore exceptions and root docs alongside the concurrent changes; no staging/publication was done.

No application or production behavior was changed in this documentation pass.
