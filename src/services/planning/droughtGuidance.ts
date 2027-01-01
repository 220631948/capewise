/**
 * ============================================================
 * FILE: src/services/planning/droughtGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free constant defining Cape Town drought and bulk
 *   water stress regulatory guidance shared between
 *   ClimateResilienceService and the public /water-resilience screener.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE constant without
 *     importing spatial or Turf.js dependencies.
 *
 * ARCHITECTURE ROLE:
 *   Lightweight shared constant module preserving lazy-chunk
 *   boundaries for public screener pages (WaterResilienceScreenerPage).
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (HazardRiskFactor type only)
 *
 * DATA FLOW:
 *   Input: none (static regulatory guidance constant)
 *   Output: Readonly<HazardRiskFactor>
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     waterResilienceScreenerService.ts does not statically pull
 *     EnvironmentalHazardService and vendor-turf into
 *     WaterResilienceScreenerPage.
 * ============================================================
 */

import type { HazardRiskFactor } from '@/types/planning';

export const DROUGHT_WATER_STRESS_GUIDANCE: Readonly<HazardRiskFactor> = Object.freeze({
  hazard: 'drought_water_stress',
  exposureRating: 'Moderate',
  vulnerabilityScore: 50,
  regulatoryConstraintNote: 'Water Strategy Resilience Tariff Framework.',
  mitigationRequirement:
    'Mandatory dual-plumbing readiness for greywater re-use and low-flow sanitary fixtures.',
});
