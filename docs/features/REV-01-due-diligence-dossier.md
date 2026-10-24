<!--
FILE: docs/features/REV-01-due-diligence-dossier.md
PURPOSE: Historical supplied CapeWise v0.2 documentation; explicitly superseded by canonical FEAT-REP-001 and FEAT-REP-002.
LAST-VERIFIED: 2026-10-19 (portfolio reconciliation; explicitly marked SUPERSEDED)
AUTHORITY: Historical brief only; holds zero active specification authority
CHANGE NOTES:
  - 2026-10-19: Explicitly marked SUPERSEDED by canonical FEAT-REP-001 (due diligence dossier) and FEAT-REP-002 (cryptographic report sealing). Retained for historical provenance.
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - Previous note: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# REV-01: Evidence-Sealed Property Due-Diligence Dossier (Historical Brief)

- **Maturity:** `SUPERSEDED` by canonical [`FEAT-REP-001`](reports-evidence/FEAT-REP-001-due-diligence-dossier.md) & [`FEAT-REP-002`](reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md).
- **Status:** Historical reference only. Holds zero active implementation authority.
- **Priority:** P1, governed exclusively by canonical Level A specs.
- **Authoritative Specifications:**
  - Canonical Level A Spec: [`docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md`](reports-evidence/FEAT-REP-001-due-diligence-dossier.md)
  - Cryptographic Report Sealing: [`docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md`](reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md)
  - TDD Execution Plan: [`docs/plans/2026-10-07-feat-rep-001-due-diligence-dossier.md`](../plans/2026-10-07-feat-rep-001-due-diligence-dossier.md)
- **Related Governance:** [Reporting provenance](../REPORTING_AND_PROVENANCE.md), [App flows](../APP_FLOWS.md), [GIS governance](../GIS_DATA_GOVERNANCE.md), [Commercial](../COMMERCIAL_MODEL.md), [ADR-003](../decisions/ADR-003-report-artifacts.md).

## User problem

Agents, planners, valuers and developers need a client-ready package connecting a real property with municipal valuation/rates, zoning, comparable evidence, spatial constraints and uncertainty. Generic reports exist elsewhere; CapeWise should add auditable **cross-source synthesis** rather than claim map/report presence is its unique selling point.

## Deliverable

An authorized PDF dossier and claim-level evidence manifest for a specific parcel/source snapshot. A user can preview included/excluded sections, inspect source dates and limitations, pay or use a purchased credit when required, generate/report status and download a versioned report. Verification says exactly which checks passed; it does not guarantee municipal or legal acceptance.

## In scope

- Parcel validation and identity resolution (no guesswork on ambiguous erf).
- Source coverage preflight including attribution/licensing classification.
- Preview: valuation/rates, zoning, comparables, constraint classes, unknowns.
- Configurable sections subject to licensing, plan and required minimum evidence.
- Source snapshot + computation version + report revision + generation metadata.
- Private storage, authorized short-lived retrieval and per-report audit history.
- Integrity verification against independently stored expected digest and/or accepted authenticity scheme.
- Idempotent generation and credit handling with a persisted failure state.

## Non-goals

CapeWise does not issue an official zoning extract, legal title opinion, planning approval, certified valuation, successful dispute outcome or guaranteed development yield. 3D digital twins, generic AI prose expansion and national data coverage are not required for V1.

## Decision journey

```mermaid
flowchart TD
  S[Verified selected parcel] --> C[Check evidence + source rights]
  C --> X{Minimum required claims valid?}
  X -->|No| E[Explain missing inputs; allow correction]
  X -->|Yes| P[Show preview, caveats and included sections]
  P --> Q[Confirm role, entitlement, price/credit]
  Q --> J[Generate with snapshot and idempotency]
  J --> V{Artifact and manifest verified?}
  V -->|No| F[Failed/retry/refund policy]
  V -->|Yes| D[Private versioned artifact + source register]
  D --> U[Authorized download / verification result]
```

## Acceptance criteria

- **AC-01** Given no valid source-backed parcel, dossier generation is blocked with a clear reason.
- **AC-02** Given missing zoning or comparable evidence, preview shows explicit missing/unknown sections without invented official facts; policy determines whether optional omissions may proceed.
- **AC-03** Given a generated report, each statutory/numeric statement links to exact provider/dataset/revision, retrieval/effective time and computation method where relevant.
- **AC-04** Given rules/valuation values change after generation, the prior artifact remains tied to its original source snapshot and the next artifact has a new version.
- **AC-05** Given modified PDF bytes or altered manifest, independent verification reports failure or unverifiable status and never displays generic “certified” success.
- **AC-06** Given unauthenticated or other-tenant user, report bytes, private evidence and raw blob URL are inaccessible.
- **AC-07** Given a failed generation or duplicated job request, the user is not double-charged and sees a consistent recoverable state.
- **AC-08** Given restricted data licensing, the dossier excludes/protects content in all delivery channels and documents limitations.
- **AC-09** Given light/dark, mobile or keyboard use, a user can inspect sources, preview limitations and learn why a paid action is restricted.
- **AC-10** Given the dossier is labeled as advisory, no copy implies an official municipal authorization or legal outcome.

## Evidence + QA plan

Build golden reports from licensed fixtures (not live-record snapshots accidentally committed to Git); automate source/claim mapping, geometries and units, dynamic effective dates, digest tampering, report versioning, cross-tenant export denial and storage URL expiry; run browser end-to-end under blocked provider and slow job conditions. Include snapshot screenshots and accessible PDF inspection, including meaningful reading order where feasible.

## Dependencies and rollout

1. Source licence matrix and data owner/source version checks.
2. `TRUST-002/003/004` corrections, geo fixtures, hash/auth scheme ADR.
3. `COM-01/02` entitlement/credit and payment failure handling if sold.
4. Single pilot pack with specialist reviewer and explicit advisory labels.
5. Add branded exports and broader report categories only after accuracy and repeat customer value are shown.

## Commercial KPI hypotheses

Preview → purchased completed report; median time to credible report; rate of source gaps; payment-to-artifact failure rate; verification success; external cost per report; repeat orders; buyer correction/support requests. No target numerical thresholds are asserted until instrumentation and pilot baselines exist.

## Portfolio reconciliation — 2026-10-15

This is a supporting brief, not a second implementation owner. The canonical COMM/REP feature specifications govern their shared capabilities. Preserve this brief’s negative acceptance: denied/duplicate payment cannot grant duplicate entitlement; missing source/identity blocks report release; persistence/retrieval failures cannot masquerade as a delivered artifact. The R200 concierge scope is governed by [FEAT-COMM-002](commercial/FEAT-COMM-002-pay-per-export-checkout.md), with no automatic subscription, current rates or public cryptographic promise. Automated commerce remains deferred and separately authorized.
