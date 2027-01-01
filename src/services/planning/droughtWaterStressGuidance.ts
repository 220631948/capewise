/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free constant defining Cape Town's drought water-stress
 *   guidance factor under the Water Strategy Resilience Tariff Framework.
 *   Shared by ClimateResilienceService and waterResilienceScreenerService
 *   without pulling EnvironmentalHazardService / @turf/* into lightweight
 *   public screener bundles.
 *
 * RESPONSIBILITIES:
 *   - Export immutable DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency domain constant imported by ClimateResilienceService.ts
 *   and waterResilienceScreenerService.ts.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from src/services/planning/ClimateResilienceService.ts
 *     so WaterResilienceScreenerPage does not statically reach vendor-turf.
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
