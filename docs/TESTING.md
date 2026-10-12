<!--
FILE: docs/TESTING.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Verification and Quality Engineering

**Goal:** Demonstrate that a property result is accurate, secure, understandable, and reproducible, not merely that a page renders.

## Test pyramid

| Level | Focus | Required evidence |
|---|---|---|
| Unit | Rates/tariff calculations, CRS conversion, geometry validation, entitlements, status mappers | Deterministic fixtures, edge cases, coverage of error states |
| Component | Map HUD, parcel drawer, evidence labels, dialogs, keyboard/contrast | Interaction, accessibility and responsive assertions |
| API/integration | Auth/tenant/role, Firebase rules, Postgres writes, external provider failures, blob access | Allowed and denied requests; idempotency; provider simulations |
| End-to-end | Search → select parcel → evidence → save/report → download/paywall when live | Real browser screenshots, network log and test account with no privileged shortcuts |
| Production smoke | Hosting/API health, data lookup, auth, report and tracing | Timestamped result, release hash, staging/prod target and rollback decision |

## Regression-critical fixtures

- **GIS:** known Cape Town coordinates, longitude sign/direction, lat/lon reversal, Null-Island, projected metric buffers, polygons at map extent boundaries.
- **Zoning:** verified DMS rule-version fixtures and R1/R2 naming; missing official extract is not treated as approval.
- **Valuation:** category, roll/cycle and tariff changes; official source versus estimate; unknown values remain unknown.
- **Multi-tenancy:** tenant A cannot read/write tenant B projects, searches, private overlays, reports or credits.
- **Revenue (once implemented):** failed checkout, webhook replay, expired trial, downgrade, quota race, refund and duplicate report request.
- **Reporting:** evidence date and attribution match inputs; hash tampering fails verification; interrupted generation recovers safely.
- **AI:** prompt-injection tool request, unsupported numeric claims, external provider outage, token/spend exhaustion.

## Browsers and viewports

At minimum: Chromium and Firefox; desktop 1280×800 and 1440×900; narrow tablet; small mobile; light/dark themes; keyboard-only route. Validate selected parcel remains visible when drawer opens, map canvas does not collapse, toolbars do not overlap, and pricing/feature card text remains legible.

## Release gates

- [ ] Repo-defined lint, TypeScript and production build commands pass.
- [ ] Security scans and route/tenant tests pass for changed capabilities.
- [ ] Relevant unit, integration and browser smoke suites pass; no critical console errors.
- [ ] Geo fixtures and evidence-contract checks pass for any statutory/spatial/report change.
- [ ] Keyboard, focus and meaningful contrast checks pass on changed flows.
- [ ] Migration/backfill has rollback proof where applicable.
- [ ] Acceptance screenshots, failure-mode results and observed limitations linked to the ticket.

Do not invent npm script names until `package.json` has been checked. Any skipped test must state reason, risk, owner and remediation date.

## Definition of done for a feature

Source-backed requirement → documented architecture/UX change → correct code → negative and happy-path tests → browser and log verification → docs and change record → approved deployment and smoke evidence.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
