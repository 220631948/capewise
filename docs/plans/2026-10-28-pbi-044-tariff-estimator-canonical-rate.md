<!--
FILE: docs/plans/2026-10-28-pbi-044-tariff-estimator-canonical-rate.md
PURPOSE: Implementation-ready TDD plan for PBI-044 (TariffEstimator canonical-rate correction, P0, COMPLIANCE, Complexity S).
LAST-VERIFIED: 2026-10-29 (implemented and verified locally; all gates green)
AUTHORITY: High (TDD Implementation Plan — IMPLEMENTED)
CHANGE NOTES:
  - 2026-10-29: Implemented. Rebate derived from `exemptValueZar`; utility constants extracted to `src/components/property/coctUtilityTariffs.ts`; D-25 reconciliation implemented as `reconcileVat()` with `publishedInclVatZar` prop. 21/21 tests, tsc 0, eslint 0, test:quality 134/134, docs:links PASS, docs:mermaid 0 failures.
  - 2026-10-28: authored.
-->

# Implementation Plan — `PBI-044`: `TariffEstimator` Canonical-Rate Correction

> **Backlog Work Item:** `PBI-044` (`TariffEstimator` canonical-rate correction)  
> **Plan Status:** `IMPLEMENTED` (implemented 2026-10-29; gates green — see §Verification below)  
> **Parent Specification:** [`docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md`](../features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md)  
> **Backlog Entry:** [`docs/planning/05-PRODUCT-BACKLOG.md` §PBI-044](../planning/05-PRODUCT-BACKLOG.md#pbi-044-tariffestimator-canonical-rate-correction)  
> **Test Harness:** `npx tsx scripts/pbi044.tariffEstimator.test.ts` (new) + quality regression check #38  
> **Related Decisions:** [`ADR-0027`](../decisions/ADR-0027-solar-storage-architecture.md) (solar tariff engine inherits from this component)  
> **Statutory Reference:** D-25 VAT reconciliation rule (`2026-10-27-feat-sol-001-solar-storage-intelligence.md` §D)

---

## A. Identity & Authority

- **Feature Title:** `TariffEstimator` Canonical-Rate Correction
- **Backlog ID:** `PBI-044`
- **Type:** `COMPLIANCE`
- **Priority:** `P0` (remediation, not a feature)
- **Complexity:** `S`
- **Parent Feature:** `FEAT-VAL-001` (GV2025 Statutory Rates Revaluation & Objection Pack), for `FEAT-SOL-001` (Solar & Storage)
- **Owner Plan:** this document (`docs/plans/2026-10-28-pbi-044-tariff-estimator-canonical-rate.md`)
- **Canonical Rate Entry Point:** `SpatialComputationService.coctFY2025()` (`src/services/SpatialComputationService.ts:335`)
- **Component Under Remediation:** `src/components/property/TariffEstimator.tsx`

---

## B. Current Implementation State

### What is already correct
1. **Property rates delegation:** `TariffEstimator.tsx:85-93` already calls `SpatialComputationService.coctFY2025(val, zoning).monthlyPropertyRatesZar` — no hardcoded `0.0063`/`0.0126` rate factors.
2. **No stale constants:** `0.006843`, `0.013686`, and `residentialRebateZar` are absent from the component (quality regression check #38 confirms).
3. **Canonical import:** `SpatialComputationService` is imported and used.

### What remains to be fixed (PBI-044 scope)
| # | Defect | Location | Required Fix |
|---|--------|----------|--------------|
| D-1 | Hardcoded rebate figure in footer | `TariffEstimator.tsx:256` — `R450k Rebate Deducted` | Derive from `coctFY2025()` result's `exemptValueZar` field |
| D-2 | No VAT reconciliation display | Missing | Add D-25 rule: show ex-VAT and incl-VAT figures; flag discrepancy when published incl-VAT ≠ ex-VAT × 1.15 |
| D-3 | Inline utility tariff constants | `TariffEstimator.tsx:45-71` — `COCT_TARIFF_CONFIG` water/sanitation/refuse/electricity constants | Move electricity figures into a dated tariff source file; keep only non-rates utilities in component |

### Regression coverage
Quality regression check #38 (`capewise-quality.regression.test.ts:1045-1051`) already asserts:
- Component includes `SpatialComputationService.coctFY2025(`
- Component does NOT include `0.006843`, `0.013686`, or `residentialRebateZar`

This check currently passes. PBI-044 must keep it passing while adding the D-25 VAT check and rebate derivation.

---

## C. Falsifiable Acceptance Criteria (TDD Test Matrix)

| ID | Specification | Passing Test Assertion |
|---|---|---|
| `AC-044-01` | Property rates equal `coctFY2025()` exactly | `TariffEstimator` renders monthly rates equal to `SpatialComputationService.coctFY2025(1000000, 'Single Residential 1').monthlyPropertyRatesZar` for a R1 000 000 residential valuation |
| `AC-044-02` | Zero hardcoded rate constants | Component source contains no `0.006843`, `0.013686`, `residentialRebateZar`, or any other rate-in-the-rand constant |
| `AC-044-03` | Rebate derived canonically, not hardcoded | Footer rebate display equals `coctFY2025(1000000, ...).exemptValueZar` formatted as ZAR; no literal `R450k` or `450000` rebate string |
| `AC-044-04` | VAT reconciliation — ex-VAT + incl-VAT both shown | Component renders an ex-VAT municipal bill component and a separate incl-VAT component |
| `AC-044-05` | VAT discrepancy flagged, never silently corrected | When published incl-VAT ≠ ex-VAT × 1.15, a visible discrepancy flag is shown; the published value is never silently replaced |
| `AC-044-06` | Electricity figures in dated tariff source | Electricity c/kWh constants moved out of `TariffEstimator.tsx` into a dated tariff source module; component imports from it |

---

## D. Test Execution DAG & Verification Commands

```bash
# 1. New PBI-044 TDD test (write FIRST, confirm RED, then implement)
npx tsx scripts/pbi044.tariffEstimator.test.ts

# 2. Existing regression check #38 must still pass
npx tsx scripts/capewise-quality.regression.test.ts   # check 'valuation/tariff-estimator-canonical-rates'

# 3. Type check
npx tsc --noEmit

# 4. Lint (component + new test)
npx eslint "src/components/property/TariffEstimator.tsx" "scripts/pbi044.tariffEstimator.test.ts" --quiet

# 5. Full quality suite
npm run test:quality

# 6. Documentation links (if any new docs references added)
node scripts/qa/verify-doc-links.mjs
```

### Test DAG (execution order)
```mermaid
flowchart TD
    T1["Write RED test: pbi044.tariffEstimator.test.ts (AC-044-01..06)"] --> T2["Run test — confirm RED"]
    T2 --> T3["Implement minimal fix in TariffEstimator.tsx"]
    T3 --> T4["Run test — confirm GREEN"]
    T4 --> T5["Run regression check #38 — still PASS"]
    T5 --> T6["Run tsc + eslint — clean"]
    T6 --> T7["Run npm run test:quality — green"]
    T7 --> T8["Plan marked PLAN_VERIFIED / IMPLEMENTATION_READY"]
```

---

## E. Dependencies & Preconditions

| Dependency | Status | Notes |
|---|---|---|
| `SpatialComputationService.coctFY2025()` | EXISTS | `src/services/SpatialComputationService.ts:335`; returns `exemptValueZar`, `monthlyPropertyRatesZar` |
| `FEAT-VAL-001` spec | PARTIAL / LEVEL A | Readiness conditional; PBI-044 is a compliance remediation within it |
| `ADR-0027` | Proposed | Solar tariff engine will inherit from this component — fix here unblocks solar |
| `D-25 VAT rule` | Documented | `docs/plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md` §D |
| Dated tariff source file | DOES NOT EXIST | To be created for extracted electricity figures (per backlog scope) |

### Preconditions before implementation
1. ✅ Explicit user authorization obtained (2026-10-29).
2. ✅ Queue status: PBI-044 §B NEXT blocker "No TDD plan" removed by this plan; §B row now records implementation.
3. ✅ No conflicting changes to `TariffEstimator.tsx` were in flight.

---

## F. Risk & Rollback

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Rebate derivation mismatch (exemptValueZar semantics) | Low | Medium | Unit test asserts exact ZAR match against `coctFY2025()` output |
| VAT discrepancy flag confuses users | Low | Low | Flag is informational only; never alters the published figure |
| Extracting electricity constants breaks imports | Low | Medium | New tariff source module exports same shape; component imports it |
| Regression check #38 breaks | Low | High | Test written to be compatible with existing assertion set |

### Rollback
- Revert `TariffEstimator.tsx` to HEAD version (no stateful side effects; pure presentational component).
- Delete new tariff source module and test file if introduced.
- No database, schema, or Firestore changes — zero data rollback required.

---

## G. Release Readiness

| Criterion | Status |
|---|---|
| Requirements traceability | Traces to `05-PRODUCT-BACKLOG.md` §PBI-044 acceptance criteria; `FEAT-VAL-001` |
| Dependencies resolved | `coctFY2025()` exists; no new runtime dependencies |
| Test readiness | New test file + existing regression check #38 |
| Security evidence | No PII, no secrets, no tenant data in component |
| Licensing evidence | Tariff constants cite CoCT Approved Budget & Tariff Book (FY 2024/2025) — dated source |
| Documentation evidence | This plan + backlog entry + D-25 rule reference |
| Independent QA | Not yet performed |
| Deployment prerequisites | None (frontend-only component; no build config changes) |
| Human approval required | Obtained — implementation authorised in-session 2026-10-29 |

### Verification (2026-10-29)

`npx tsx scripts/pbi044.tariffEstimator.test.ts` — 21/21 PASS. `npx tsc --noEmit` — 0 errors. `npx eslint "src/components/property/" --quiet` — 0 errors. `npm run test:quality` — 134/134 PASS. `npm run docs:links` — PASS (0 gating failures). `npm run docs:mermaid` — 82 blocks, 0 failures.

Disclosed deviation from the original plan: the D-25 flag as first drafted compared a computed incl-VAT figure against itself, so the discrepancy branch was unreachable. It now takes an optional `publishedInclVatZar` prop and compares against that; when no published bill is supplied the component states that incl-VAT is derived, not verified.

### Definition of Done
- `pbi044.tariffEstimator.test.ts` passes 100% of AC-044-01..06
- Regression check #38 still passes
- `tsc --noEmit` and `eslint` clean
- `npm run test:quality` green
- Component footer rebate derived from `exemptValueZar` (no hardcoded `R450k`)
- VAT ex-VAT / incl-VAT both displayed; discrepancy flagged per D-25
- Electricity constants extracted to dated tariff source

---

### Next Step
Implemented and verified (2026-10-29). Remaining work is outside this plan's scope: independent QA and deployment approval. Merge order keeps `PBI-044` last in the `PBI-041` → `042` → `043` → `044` sequence.
