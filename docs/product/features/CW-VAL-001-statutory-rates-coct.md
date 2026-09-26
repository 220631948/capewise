<!--
 * ============================================================
 * FILE: docs/product/features/CW-VAL-001-statutory-rates-coct.md
 * PURPOSE:
 *   Technical specification for Cape Town Municipal Valuation & Statutory
 *   Rates computation engine (coctFY2025).
 *
 * RESPONSIBILITIES:
 *   - Document calculation models, statutory exclusions, and tariffs.
 *   - Map components, hooks, services, and regression contracts.
 *   - Formalize P0 Trust rule prohibiting rate hardcoding.
 *
 * ARCHITECTURE ROLE:
 *   Canonical product specification governing the VALUATION stage in the
 *   CapeWise decision chain (PROPERTY -> PARCEL -> ZONING -> VALUATION -> DECISION).
 *
 * KEY ELEMENTS:
 *   - coctFY2025() rate calculation algorithm
 *   - Residential vs commercial rate factors & rebates
 *   - UI integration across ValuationTab and ParcelStatutoryBadgeBar
 *
 * DEPENDENCIES:
 *   - src/services/SpatialComputationService.ts
 *   - src/types/spatial.ts
 *   - src/components/map/drawer/ValuationTab.tsx
 *   - src/components/map/drawer/ParcelStatutoryBadgeBar.tsx
 *
 * CHANGE NOTES:
 *   - 2026-09-21: Initialized specification from production codebase.
 *
 * AI AGENT NOTES:
 *   - coctFY2025() is the sole statutory entry point. Never hardcode rates.
 * ============================================================
 -->

---
id: CW-VAL-001
title: City of Cape Town Municipal Valuation & Statutory Rates Computation
status: COMPLETE
delivery: PRODUCTION
priority: P0
recommendation: KEEP
owner: Valuation & Finance Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-VAL-001: City of Cape Town Municipal Valuation & Statutory Rates Computation

## Summary

Statutory municipal valuation and property rates calculation engine modeling the City of Cape Town (CoCT) General Valuation Roll (GV2023 / FY2024–2026). Calculates exact residential and commercial rates, statutory R300,000 residential exclusions, applicable rebates, and fixed utility service surcharges.

## User and Problem

- **Target User**: Property Investors, Commercial Valuers, Municipal Analysts, Conveyancers.
- **Job to be Done**: Instantly assess statutory municipal property taxes and service overheads for any CoCT parcel to determine net holding costs.
- **Current Problem**: Municipal rate calculations require complex manual formula lookup based on split residential/commercial tariff factors, statutory exclusion thresholds, and sliding rebate tiers.
- **Current Workaround**: Manual lookup in City of Cape Town tariff schedule PDFs or municipal bills.

## Decision-Chain Alignment

Anchors the **VALUATION** and **ANALYSIS** tiers in the canonical chain:
`PROPERTY -> PARCEL -> ZONING -> PLANNING -> ENVIRONMENT -> ANALYSIS -> EVIDENCE -> DECISION`.

## Current Implementation

- **Core Service**: `src/services/SpatialComputationService.ts` (`coctFY2025()`, `calculateMunicipalValuation()`).
- **Data Contracts**: `src/types/spatial.ts` (`MunicipalValuationBand`, `ValuationResult`, `CoctRatesResult`).
- **UI Components**:
  - `src/components/map/drawer/ValuationTab.tsx`: Detailed valuation breakdown with assessment year toggle and utility tariff stack.
  - `src/components/map/drawer/ParcelStatutoryBadgeBar.tsx`: Real-time "Rates/mo" pill displayed in property drawer header.
  - `src/components/analytics/ValuationEngineCard.tsx`: Comparative valuation insights and trend analysis.
- **Tests**: `scripts/test-spatial-computation.ts`, `src/services/planning/capewise-quality.regression.test.ts`.

## Calculation Model & Invariants

```typescript
// Statutory formula implemented in SpatialComputationService.ts:
const taxableValuation = Math.max(0, marketValue - residentialExclusionZar);
const rateFactor = isCommercial ? band.commercialRateFactor : band.residentialRateFactor;
const grossAnnualRates = taxableValuation * rateFactor;
const netAnnualRates = grossAnnualRates * (1 - rebatePercent / 100);
const monthlyPropertyRatesZar = netAnnualRates / 12;
const totalMonthlyHoldingZar = monthlyPropertyRatesZar + fixedWaterTariffZar + fixedElectricityServiceZar + fixedRefuseChargeZar;
```

- **Statutory Residential Exclusion**: R300,000 baseline exclusion applied to residential land parcels.
- **Temporal Bands**:
  - `FY2024`: Residential factor `0.0061`, Commercial factor `0.0122`.
  - `FY2025`: Residential factor `0.0063`, Commercial factor `0.0126`.
  - `FY2026`: Residential factor `0.0065`, Commercial factor `0.0130`.
- **Sole Source of Truth (P0 Rule)**: All rates MUST flow through `coctFY2025()`. No hardcoded rate values are permitted in UI components, exports, or reporting wrappers.

## Requirements

- **Precision**: Monetary calculations must round to nearest ZAR cents for reporting, and whole ZAR for badge summaries.
- **Integrity**: Missing or zero valuations must display fallback state `"Pending Roll Verification"` rather than R0.00.
- **Zoning Synchronization**: Commercial rate factors automatically activate for `GB1-GB7`, `MU1-MU3`, `GI1-GI2`, and commercial split-use parcels.
