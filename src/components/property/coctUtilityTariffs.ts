/**
 * ============================================================
 * FILE: src/components/property/coctUtilityTariffs.ts
 * PURPOSE:
 *   Dated City of Cape Town municipal utility tariff constants for
 *   water, sanitation, refuse and electricity, effective
 *   2024-07-01 to 2025-06-30. Extracted from TariffEstimator.tsx so
 *   the tariff vintage is explicit and refreshable in one place.
 *
 * RESPONSIBILITIES:
 *   - Hold water, sanitation, refuse and electricity tariff constants
 *   - Carry the fiscal year, effective dates and published source label
 *   - Serve as the single dated source consumed by TariffEstimator
 *
 * ARCHITECTURE ROLE:
 *   Data-only module under src/components/property/. Statutory property
 *   rates are deliberately absent: those come from the canonical
 *   SpatialComputationService.coctFY2025() bands (AGENTS.md §5), never here.
 *
 * KEY ELEMENTS:
 *   - COCT_TARIFF_CONFIG: dated tariff configuration object
 *
 * DEPENDENCIES: none (no imports, no env, no services)
 *
 * DATA FLOW:
 *   Input:  none (compile-time constants)
 *   Output: COCT_TARIFF_CONFIG consumed by TariffEstimator
 *
 * CHANGE NOTES:
 *   - Values are the FY2024/2025 tariff book figures; they will drift once a
 *     new CoCT budget lands, hence the explicit effectiveFrom/effectiveTo.
 *   - Electricity step 1 is bounded at 600 kWh; step 2 applies above it.
 *   - Sanitation is billed as a percentage of metered water volume (70%).
 *
 * AI AGENT NOTES:
 *   - Never add property-rate factors here; delegate to coctFY2025().
 *   - When refreshing a fiscal year, update fiscalYear and effectiveTo together.
 *   - These figures are ESTIMATES for product display, not a billing authority.
 * ============================================================
 */

// CoCT FY2024/2025 utility tariff constants (effective 1 July 2024 - 30 June 2025).
// Source: City of Cape Town Approved Budget & Tariff Book (FY 2024/2025).
export const COCT_TARIFF_CONFIG = {
  fiscalYear: '2024/2025',
  effectiveFrom: '2024-07-01',
  effectiveTo: '2025-06-30',
  source: 'City of Cape Town Approved Budget & Tariff Book (FY 2024/2025)',
  water: {
    step1LimitKl: 6, // Step 1 (0 - 6 kl)
    step1RateZarPerKl: 23.36,
    step2LimitKl: 10.5, // Step 2 (6 - 10.5 kl)
    step2RateZarPerKl: 32.41,
    step3LimitKl: 35, // Step 3 (10.5 - 35 kl)
    step3RateZarPerKl: 46.12,
  },
  sanitation: {
    volumetricPercentage: 0.7, // 70% of water consumption billed as sanitation
    step1RateZarPerKl: 19.85,
    step2RateZarPerKl: 28.94,
  },
  refuse: {
    standardBin240LZarMonthly: 174.9, // Standard 240L wheelie bin monthly service
  },
  electricity: {
    domesticStep1LimitKwh: 600,
    domesticStep1RateZarPerKwh: 3.12,
    domesticStep2RateZarPerKwh: 3.98,
  },
};
