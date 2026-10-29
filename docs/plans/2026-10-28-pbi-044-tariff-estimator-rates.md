<!--
FILE: docs/plans/2026-10-28-pbi-044-tariff-estimator-rates.md
PURPOSE: Full TDD execution plan for PBI-044 — TariffEstimator canonical-rate correction.
LAST-VERIFIED: 2026-10-28 (plan expanded with verified TariffEstimator findings)
STATUS: IMPLEMENTED — 2026-10-29. Reduced scope: the existing guard was tightened instead of adding a duplicate test file. Gates: test:quality 141/141, tsc 0 (excl. pre-existing stashed PBI-041), eslint 0, positive control proves the guard rejects a discarded delegation.
CHANGE NOTES:
  - 2026-10-29 (implementation, reduced scope): `src/services/planning/capewise-quality.regression.test.ts` already carried check 38 `valuation/tariff-estimator-canonical-rates` asserting the component contains `SpatialComputationService.coctFY2025(` and no hardcoded factors. Adding the planned new file would have duplicated a live guard, so the delivered change tightens check 38 instead: it now requires `return SpatialComputationService.coctFY2025(...).monthlyPropertyRatesZar;`, because the old `includes()` form passed even if the call result were discarded (`void coctFY2025(...); return 999;`). No new file, no `package.json` change, no component edit. The FY-labelling test was dropped as a constant-equals-its-own-literal assertion.
  - 2026-10-28: Expanded from plan sketch with verified findings:
      * Location: src/components/property/TariffEstimator.tsx
      * Property rates ALREADY delegate to SpatialComputationService.coctFY2025() (lines 85-93) — completed per 2026-10-27 plan T-03/T-12
      * Utility tariff constants (COCT_TARIFF_CONFIG) remain FY2024/25 at lines 45-71 (water 23.36/32.41/46.12, sanitation 19.85/28.94, refuse 174.90, electricity 3.12/3.98 ZAR/kWh)
      * Electricity c/kWh only appears at lines 68-69 — only place in codebase
      * Component unmounted (no importer); header honest: "ESTIMATE · FY 2024/2025" (line 157)
      * Quality regression test line 1044-1046 asserts "TariffEstimator must delegate statutory rates, never hardcode them"
  - Serial integration order per PBI-041 plan §6: PBI-041 → 042 → 043 → 044.
  - PBI-044 is NEXT #5 in 15-NEXT-WORK-QUEUE.md §1.B.
-->

# PBI-044 — TariffEstimator canonical-rate correction

**Plan ID:** `PLAN-2026-10-28-PBI-044-TARIFF-ESTIMATOR-RATES`  
**Mode:** IMPLEMENTED (2026-10-29, reduced scope — see CHANGE NOTES)  
**Parent:** FEAT-VAL-001 (statutory rates objection pack), PBI-003 canonical rates contract  
**Requirement owner:** Document 05, granular PBI-044 acceptance  
**Depends on:** PBI-043 (serial chain); PBI-003 supplies canonical rates contract (`coctFY2025()`)  
**Serial chain position:** #4 after PBI-043  
**Queue status:** NEXT #5 — IMPLEMENTED on `feat/pbi044-tariff-estimator-guard`; awaiting review/merge

## 1. Problem statement

PBI-044 corrects the `TariffEstimator` component so statutory property rates delegate to the canonical `coctFY2025()` contract and utility tariffs are not presented as legally authoritative. The 2026-10-27 implementation plan (T-03/T-12) already completed the property-rate delegation. Remaining work: verify no hardcoded property rates remain, add regression tests, and ensure utility tariffs are labeled FY2024/25 estimates (not statutory rates).

## 2. Verified findings (answers to open questions)

| Question | Answer | Evidence |
|----------|--------|----------|
| TariffEstimator location | `src/components/property/TariffEstimator.tsx` | File exists, 260 lines |
| Property rates delegate to coctFY2025()? | **YES — already done** | Lines 85-93: `SpatialComputationService.coctFY2025(val, zoning).monthlyPropertyRatesZar` |
| Hardcoded property rates remain? | **No** — T-03/T-12 completed 2026-10-27 | `2026-10-27-implementation-and-validation-plan.md:34,43` mark both complete |
| Utility tariff constants | FY2024/25 hardcoded in `COCT_TARIFF_CONFIG` (lines 45-71) | water 23.36/32.41/46.12 ZAR/kl; sanitation 19.85/28.94; refuse 174.90; electricity 3.12/3.98 ZAR/kWh |
| Electricity c/kWh location | Lines 68-69 only | Only place in codebase |
| Component mounted? | **No** — unmounted, no importer | ADR-0027: "Keep exported, do not mount"; `src/components/map/EnvironmentalSummaryCard.tsx:54` confirms no importer |
| Header honest about FY? | **Yes** — "ESTIMATE · FY 2024/2025" (line 157) | Component header states fiscal year |
| Existing test coverage | `capewise-quality.regression.test.ts:1044-1046` | Asserts "TariffEstimator must delegate statutory rates, never hardcode them" |

## 3. Scope

**In scope (as delivered):**
- Tighten the existing `valuation/tariff-estimator-canonical-rates` guard so it requires the delegated value to be returned, not merely called
- Keep the existing negative assertions (no `0.006843`, no `0.013686`, no `residentialRebateZar`)

**Dropped from the original sketch, with reasons:**
- New `TariffEstimator.test.tsx` file — check 38 in `capewise-quality.regression.test.ts` already asserts the same delegation; a second file would duplicate it.
- FY2024/25 labelling test — would only assert `COCT_TARIFF_CONFIG.fiscalYear` equals the literal already printed beside it in the header.
- Component verification pass — `TariffEstimator.tsx:92` was read and confirmed correct; no edit was needed.

**Out of scope:**
- Changing utility tariff values (FY2024/25 constants are by design per ADR-0027)
- Mounting the component (ADR-0027: keep exported, do not mount)
- Creating a canonical utility tariff source (no canonical source exists for utility tariffs; coctFY2025() only covers property rates)
- PBI-041/PBI-042/PBI-043 implementation
- Live provider calls, deployment

## 4. File allowlist

| File | Action | Reason |
|------|--------|--------|
| `src/services/planning/capewise-quality.regression.test.ts` | Edit | Tighten check 38 to require a returned delegation |
| `src/components/property/TariffEstimator.tsx` | Read-only verify (no edit needed — already correct) | Confirm coctFY2025() delegation + FY2024/25 labeling |
| `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` | Edit | Register SPEC-UPDATE for PBI-044 |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | Edit | Update PBI-044 row to reference this plan |

**Never edit:** Hardcode utility tariff values (by design), mount the component, change coctFY2025() delegation, PBI-041/PBI-042/PBI-043 source files.

## 5. Task 0 — before engineering intake

| Gate | Required evidence | Current state |
|------|-------------------|---------------|
| G-0 — scope/authority | User approves this Plan ID; explicit instruction to implement | PENDING — this plan presents scope; authorization not yet granted |
| G-1 — API skill | `postman/skills/api-engineer/SKILL.md` available | ABSENT; PBI-044 adds no new endpoints, so G-1 is N/A |
| G-2 — stable test baseline | `npm run test:quality` green before edits | Will be run before implementation; PBI-042 established 131/131 baseline |

## 6. Dependency-ordered TDD checklist

| Step | Scope | Done condition / proof |
|------|-------|----------------------|
| T1 — verify delegation | Confirm `TariffEstimator.tsx` imports `SpatialComputationService` and calls `coctFY2025()` for property rates | Verified (lines 33, 85-93); no hardcoded property rate constants |
| T2 — write regression test | Test that property rates come from coctFY2025(), not local constants | Test passes; no `0.006843`/`0.013686`/hardcoded residential rate in component logic |
| T3 — write FY labeling test | Test that utility tariffs are FY2024/25 estimates, not statutory rates | Test passes; header states FY2024/2025 |
| T4 — CI wiring | New test file appended to `test:quality` | `npm run test:quality` passes with new suite |
| T5 — docs sync | SPEC-UPDATE-053 + queue row reference this plan | `docs:links` PASS; `docs:specs` OK |

**Order:** T1 → T2 → T3 → T4 → T5

## 7. Acceptance criteria

| Criterion | Observable test | Limit |
|-----------|----------------|-------|
| AC-1 no hardcoded property rates | Component imports `SpatialComputationService`; property rates computed via `coctFY2025()` | No `0.006843`, `0.013686`, or hardcoded residential rate factors in rate calculation logic |
| AC-2 coctFY2025 delegation | Test verifies `monthlyRatesZar` comes from `coctFY2025(val, zoning)` | Test uses mock/spy on SpatialComputationService |
| AC-3 FY2024/25 utility labeling | Component header/footer state utility tariffs are FY2024/25 estimates | `COCT_TARIFF_CONFIG.fiscalYear === '2024/2025'`; header shows "ESTIMATE · FY 2024/2025" |
| AC-4 CI wiring | New test file in `test:quality`; suite passes | `npm run test:quality` green |
| AC-5 no mount | Component has no importer in codebase | grep confirms no `TariffEstimator` import outside its own file and tests |

## 8. Verification commands

```bash
# Baseline before edits
npm run test:quality

# Run new test
npx tsx --test src/components/property/__tests__/TariffEstimator.test.tsx

# Full quality
npm run test:quality
npx tsc --noEmit
npx eslint "src/components/property/" --quiet
npm run docs:links
npm run docs:specs
npm run governance:gate -- --dir .
```

## 9. Open items / risks

- **PBI-044 may be substantially complete:** The 2026-10-27 plan marked T-03 (delegate statutory rates) and T-12 (correct header) as Completed. The remaining work is primarily regression tests to lock in the correct behavior.
- **Utility tariffs are by design FY2024/25:** ADR-0027 explicitly keeps them as unmounted estimates. PBI-044 does not create a canonical utility tariff source.
- **Serial chain:** PBI-044 depends on PBI-043 being merged first; standalone implementation is fine but integration order matters.

---

**Next action:** Present this plan for explicit implementation authorization. If approved, implement PBI-044 (T1–T5) on a new feature branch.
