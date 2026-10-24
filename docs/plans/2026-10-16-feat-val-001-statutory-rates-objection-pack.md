<!--
FILE: docs/plans/2026-10-16-feat-val-001-statutory-rates-objection-pack.md
PURPOSE: Implementation and regression test plan for FEAT-VAL-001 (GV2025 Statutory Rates Revaluation & Objection Pack, PBI-010).
LAST-VERIFIED: 2026-10-16 (initial plan creation; E1 static inspection against existing UI components and statutory calculation service)
AUTHORITY: High (TDD Implementation Plan)
CHANGE NOTES:
  - 2026-10-16: Created formal TDD plan for FEAT-VAL-001 (PBI-010) enforcing coctFY2025() statutory rate invariants, MPRA Section 49 Form A/B payload assembly, and regression pinning.
-->

# Implementation Plan — `FEAT-VAL-001`: GV2025 Statutory Rates Revaluation & Objection Pack

> **Backlog Work Item:** `PBI-010` (Wave 2)  
> **Plan Status:** `IMPLEMENTATION_READY` (Verified Components in Tree; TDD Regression & Form Assembly)  
> **Test Harness:** `tsx --test scripts/pbi010.objection_pack.test.ts` (`node:test` + `node:assert/strict`)  

---

## A. Identity & Authority

- **Feature Title:** GV2025 Statutory Rates Revaluation & Objection Evidence Pack
- **Parent Specification:** [`docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md`](../features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md)
- **Governing Architecture:** `src/services/SpatialComputationService.ts` (`coctFY2025()`), `src/components/valuation/ValuationAppealStudioDrawer.tsx`, `src/types/valuationAppeal.ts`
- **Related ADRs:** [`ADR-001`](../decisions/ADR-001-identity-and-tenancy.md) (Tenancy), [`ADR-003`](../decisions/ADR-003-report-artifacts.md) (Report Artifacts), [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md) (Report Lifecycle)

---

## B. Current Implementation State

1. **Statutory Calculation Engine:**
   - Canonical entry point `SpatialComputationService.coctFY2025(valuationZar, zoning)` at `src/services/SpatialComputationService.ts:314` calculates sliding tariff bands, R300,000 residential exemption, and fixed refuse charges.
   - Enforces the non-negotiable rule that no client component or external service may hardcode `0.0063` or `0.0126` rate factors.
2. **UI & Appeal Studio:**
   - `src/components/valuation/ValuationAppealStudioDrawer.tsx` renders objection studio controls, anomaly severity badges (`src/types/valuationAppeal.ts`), and objection grounds.
   - `src/components/property/ComparableSalesFinder.tsx` provides proximity-based comparable sales selection.
3. **Domain Contracts:**
   - Full TypeScript domain contracts in `src/types/valuationAppeal.ts`: `ValuationRollCycle`, `MpraObjectionPayload`, `MpraObjectionFormType`, `ComparableAppealEvidence`, `StatutoryGroundItem`.
4. **Current Implementation Gaps:**
   - Live deeds sales ingestion (`DATA-004`) currently relies on sample fixtures.
   - PDF assembly pipeline for the official CoCT Section 49 objection form packet requires full automated regression coverage.
5. **Statutory Judicial Shock (*SAPOA v City of Cape Town*, 30 April 2026):**
   - The Western Cape High Court invalidated the City's sliding-scale property rates tariff as ultra vires the MPRA. The City subsequently implemented an interim uniform residential rate (0.654% base).
   - All valuation appeal and rates objection outputs must implement a **Dual-Model Display** showing both `coctFY2025()` sliding bands and the post-judgment uniform rate, accompanied by a mandatory High Court litigation disclaimer.

---

## C. Falsifiable Acceptance Criteria (TDD Test Matrix)

| ID | Specification | Passing Test Assertion |
|---|---|---|
| `AC-010-01` | Canonical `coctFY2025()` Delegation | All rates calculations strictly invoke `SpatialComputationService.coctFY2025()`. Valuations $\le$ R300,000 yield R0 residential rates liability. |
| `AC-010-02` | Commercial vs Residential Rates Differentiation | Commercial zonings (GB, MU, CO, IN) apply `commercialRateFactor` without the residential R300,000 exemption. |
| `AC-010-03` | MPRA Section 49 Form A / Form B Payload Validation | Objection payload strictly complies with `MpraObjectionPayload` (`src/types/valuationAppeal.ts`), correctly routing residential to Form A and commercial to Form B. |
| `AC-010-04` | Anomaly Scoring & Potential Savings Projection | Anomaly calculation accurately computes difference between current roll valuation and proposed valuation, projecting annual rates savings via `coctFY2025()`. |
| `AC-010-05` | Comparable Sales Normalization | Selected comparable sales calculate distance-weighted price per $m^2$, rejecting sales older than 12 months from the valuation base date. |
| `AC-010-06` | Boundary & Legal Safeguards | Missing roll data or closed objection windows render explicit warnings; output prominently disclaims that lodgement is subject to statutory deadlines and taxpayer confirmation. |
| `AC-010-07` | Dual-Model Rates & SAPOA High Court Judicial Notice | Objection pack payload includes both historical banded rates (`coctFY2025()`) and post-judgment uniform rates (0.654%), with an explicit statutory litigation disclaimer citing *SAPOA v City of Cape Town* (30 April 2026). |

---

## D. Test Execution DAG & Verification Commands

```mermaid
flowchart TD
    T0["Task 0: Contract Verification<br/>src/types/valuationAppeal.ts"] --> T1["Task 1: Statutory Math Unit Tests<br/>coctFY2025() Rates & Rebates"]
    T1 --> T2["Task 2: Comps Normalization Tests<br/>Distance & Date Filtering"]
    T2 --> T3["Task 3: Form A/B Payload Validation<br/>MPRA Section 49 Payloads"]
    T3 --> T4["Task 4: PDF Packet Compilation<br/>pdf-lib Pre-filled Form Assembly"]
    T4 --> T5["Task 5: End-to-End Suite<br/>tsx --test scripts/pbi010.objection_pack.test.ts"]
```

### Execution Command:
```bash
npx tsx --test scripts/pbi010.objection_pack.test.ts
```

---

## E. Adverse & Edge Case Handling

1. **Valuation Under R300k:** Residential properties valued at or below the statutory threshold (e.g. R250,000) correctly output R0 property rates liability (refuse charges may still apply).
2. **Missing Deeds Evidence:** When zero verified comparable sales exist within the 1,500m radius, the objection pack flags `INSUFFICIENT_LOCAL_COMPS` and requires valuer review rather than fabricating synthetic comparables.
3. **Null-Island Coordinates:** Erven with invalid coordinates `[0, 0]` are rejected with an explicit coordinate validation error.
4. **Closed Statutory Window:** If the municipal objection window has closed, the pack renders as a retrospective review / advisory dossier, with formal submission buttons disabled.

---

## F. Quality Gate Verification

Before marking this plan verified:
1. `node scripts/qa/verify-doc-links.mjs` must report 0 gating failures.
2. `npx tsc --noEmit` must pass with 0 errors.
3. `npm run test:quality` must pass all test suites.
