/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free constant module exporting `DROUGHT_WATER_STRESS_GUIDANCE`
 *   for both `ClimateResilienceService` and public screener chunks such as
 *   `WaterResilienceScreenerPage`.
 *
 * RESPONSIBILITIES:
 *   - Export frozen `DROUGHT_WATER_STRESS_GUIDANCE` hazard factor constant
 *     without pulling in `EnvironmentalHazardService` or `@turf/*`
 *
 * ARCHITECTURE ROLE:
 *   Shared pure data constant consumed by `ClimateResilienceService.ts`
 *   (which re-exports it) and `waterResilienceScreenerService.ts`.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts to keep
 *     WaterResilienceScreenerPage statically free of vendor-turf.
 *
 * AI AGENT NOTES:
 *   - Never add runtime imports of EnvironmentalHazardService or @turf/* here.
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
