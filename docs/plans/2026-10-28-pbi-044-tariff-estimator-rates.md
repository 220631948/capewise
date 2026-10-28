<!--
FILE: docs/plans/2026-10-28-pbi-044-tariff-estimator-rates.md
PURPOSE: Conditional TDD execution plan sketch for PBI-044 — TariffEstimator canonical-rate correction.
LAST-VERIFIED: 2026-10-28 (authored; not yet implemented)
STATUS: PLAN_DRAFT — awaiting explicit implementation authorization
CHANGE NOTES:
  - 2026-10-28: Created from 15-NEXT-WORK-QUEUE.md §1.B #5; no TDD plan exists yet.
  - Serial integration order per PBI-041 plan §6: PBI-041 → 042 → 043 → 044.
-->

# PBI-044 — TariffEstimator canonical-rate correction

**Plan ID:** `PLAN-2026-10-28-PBI-044-TARIFF-ESTIMATOR-RATES`  
**Mode:** PLAN (not implemented)  
**Parent:** FEAT-VAL-003 (statutory rates), PBI-003 canonical rates contract  
**Requirement owner:** Document 05, granular PBI-044 acceptance  
**Depends on:** PBI-043 (serial chain); PBI-003 supplies canonical rates contract  
**Serial chain position:** #4 after PBI-043  
**Queue status:** NEXT #5 — no TDD plan exists; this file is a plan sketch only

## 1. Problem statement

PBI-044 corrects the `TariffEstimator` component to use the canonical rates contract from PBI-003 (`coctFY2025()` in `src/services/SpatialComputationService.ts`). Currently the component may hardcode electricity c/kWh rates — this is the only place they appear, which violates AGENTS.md §5 P0 TRUST rule (never hardcode rate factors; always delegate to `coctFY2025()`).

## 2. Scope sketch (to be expanded on authorization)

**Likely in scope:**
- Locate `TariffEstimator` component
- Replace hardcoded rate factors with delegation to `coctFY2025()`
- Tests for rate correction against FY2025 bands

**Likely out of scope:**
- New rate bands or fiscal years
- UI redesign
- Live provider calls

## 3. Open questions (require owner input before implementation)

- Where is `TariffEstimator` located? (Not found in initial glob; needs search)
- Does it currently hardcode rates or already delegate?
- What tests exist for it?
- Are there other hardcoded rate factors in the codebase that also need correction?

---

**Next action:** Present this plan sketch for explicit implementation authorization. If approved, expand into a full TDD plan before implementing.
