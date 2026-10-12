<!--
FILE: docs/BACKLOG.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Prioritized Documentation-linked Delivery Backlog

**State:** Proposed planning register derived from October 7 feature blueprint, not an issue tracker snapshot. Each item requires owner, estimate and repository-evidence links before execution. Status is separate from priority.

| ID | Priority | Reported state | Outcome / problem | Dependencies | Acceptance signal |
|---|---|---|---|---|---|
| TRUST-001 | P0 | BLOCKED/RESEARCH_REQUIRED | Harden authenticated/tenant/role boundaries across API + Firestore | Endpoint/rules inventory | All privilege and cross-tenant negative tests pass |
| TRUST-002 | P0 | BLOCKED/RESEARCH_REQUIRED | Fix mirrored longitude, CRS and fake geometry fallbacks | Golden Cape Town fixtures | Verified coordinates and metric computations round-trip correctly |
| TRUST-003 | P0 | BLOCKED/RESEARCH_REQUIRED | Eliminate synthetic zoning/area/valuation statutory defaults | Source classification | Insufficient data explicitly labeled; no fabricated paid claims |
| TRUST-004 | P0 | PARTIAL | Complete report source manifest, evidence tier and hash verification | Report flow and storage rights | Tampered report fails validation; source/version reproduced |
| COM-01 | P0 | MISSING | Billing, subscription lifecycle and checkout | TRUST-001–004; provider selection | Verified payment, cancellation/refund and ledger replay tests |
| COM-02 | P0 | PROPOSED | Server-enforced entitlements and usage quotas | TRUST-001; COM-01 | UI bypass/direct API cannot exceed authorized limits |
| COM-05 | P1 | PARTIAL | Funnel metrics and cost-aware consent | Analytics policy | Search → parcel → preview → purchase tracked with privacy controls |
| REV-01 | P1 | PARTIAL | Evidence-sealed property due diligence dossier | TRUST-003/004, COM-01/02 | Accurate preview, explicit unknowns, verified artifact + authorized download |
| GROW-01/02 | P1 | PROPOSED | Public parcel teaser + calculators | Sources, routes, analytics | Useful answer → clear sign-in/paid conversion and instrumentation |
| REV-03 | P1 | PARTIAL | Evergreen valuation dispute/revaluation evidence pack | Valuation rules, roll cycles, source rights | Cycle-aware, no expired GV2025-only messaging or implied legal success |
| REV-04 | P1 | CURRENT→HARDEN | CMA/comparables and branded export | Comp licensing, report foundations | Analyst compares evidence, exports traceable pack |
| GROW-05 | P1 | CURRENT/PARTIAL | Watchlist changes and controlled alerts | Data refresh pipeline, consent | Tenant-scoped alerts with source date and opt-out |
| REV-02 | P1 | PARTIAL | Zoning rights and development-capacity report | DMS versioning, geometry QA | Correct rule set, scenario caveats and source-backed envelope |
| REV-05 | P1 | PLANNED | Sectional-title unit resolution | Licensed parcel/deeds inputs | Unambiguous unit selection or clear unknown |
| UX-001 | P1 | HISTORICAL DEFECT | Verify/fix map overlay collisions and canvas collapse | Browser reproduction | No overlap or canvas void in regression viewports |
| UX-002 | P1 | HISTORICAL DEFECT | Verify/fix light theme feature/pricing readability | Current UI inspection | WCAG contrast audits and screenshots pass |
| ENT-03 | P2 | CURRENT/PARTIAL | Governance for commercial MCP/API | TRUST-001, COM-02, cost ledger | Scoped tool credentials, rate limits, audit and revocation proven |
| REV-06 | P2 | PARTIAL | Parcel-scale 3D/yield models | REV-02 statutory accuracy | Reproducible assumptions and advisory results |

## Backlog execution rules

- Every issue must state user, problem, current code paths, assumptions, acceptance criteria, feature flag, test plan, data/privacy and rollback impact.
- Mark historical UX defects `NEEDS_REPRODUCTION` until current screenshots confirm whether they persist.
- Track dependencies explicitly; never implement all rows as one sprint or assume unimplemented routes exist.
- Close only with code/change evidence, tests, demo/screenshot and updated docs.
- File a separate source/licensing research ticket for any paid data export whose terms are unknown.

## Feature-spec starter

```md
# FEATURE-ID — Name
Status: PROPOSED | PLANNED | PARTIAL | CURRENT
Priority / owner / milestone:
Problem and persona:
Scope / non-goals:
Source of truth (files/routes/docs):
Journey and UI states:
Data model / API / security / cost impact:
GIS CRS / provenance / legal caveats (where relevant):
Acceptance criteria (Given/When/Then):
Negative tests / accessibility / observability:
Rollout, feature flag, migration and rollback:
Open questions / ADR link:
```

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
