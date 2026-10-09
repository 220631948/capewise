<!--
FILE: docs/TRACEABILITY.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Source-to-Requirement Traceability and Verification Register

**Purpose:** Prevent a documentation claim, feature promise or AI-agent instruction from becoming a false assertion about the running system.

## Evidence tiers

- `V1 REPO_VERIFIED`: confirmed in current branch source/tests/config with file path, commit and runtime evidence.
- `V2 SPEC_REPORTED`: dated canonical spec or blueprint reports the behavior; not independently tested in this package.
- `V3 HISTORICAL`: older QA/history; check against current branch before treating as an active defect.
- `V4 PROPOSAL`: recommendation only.
- `V5 UNKNOWN`: unverified or conflicting.

## Known claims to reconcile

| Claim | Present evidence | Tier | Verify with |
|---|---|---|---|
| React 19 / Vite 8 / MapLibre 6 frontend | Oct 5 current-project summary | V2 | `package.json`, lockfile, imports and builds |
| Express 5, Firebase, PostgreSQL/Drizzle, Azure | Oct 5 summary and Oct 7 blueprint | V2 | API entrypoint, migrations, runtime/env and deployed config |
| 45 mounted screens, 99 API endpoints, 57 capabilities | Oct 7 blueprint quoting existing specs | V2 | Route extraction and capability registry at current HEAD |
| Firebase/Postgres ownership | Migration in progress in Oct 5 summary | V5 | Collections, DB models, migrations, write path tracing |
| Report sealing and verification | Reported PARTIAL in Oct 7 blueprint | V2 | Generator, digest, manifest, verification tests and stored artifacts |
| Billing system absent | Oct 7 spec-reconciled blueprint | V2 | Billing dependencies, routes, webhook handlers and admin UI |
| Map overlay and landing contrast defects | Sept 25 browser QA document | V3 | Current screenshots and CSS audit |
| Spatial coordinate and synthetic defaults trust issues | Oct 7 blueprint citing implementation plan | V2 | Reproduce and fix with fixtures at HEAD |
| Pricing tiers and targets | Oct 7 strategy and 90-day planning | V4 | Customer/pilot validation and finance approval |

## Suggested change record per feature

| ID | Source paths / commit | Document links | Test evidence | Decision owner | Last verified |
|---|---|---|---|---|---|
| `RESEARCH_REQUIRED` | TBD | TBD | TBD | TBD | TBD |

Every PR modifying behavior should update at least one row or link to an equivalent issue/ADR. A `V2` claim only becomes `V1` after direct code/runtime verification.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
