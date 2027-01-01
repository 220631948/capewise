/**
 * ============================================================
 * FILE: src/services/planning/droughtGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free static drought water-stress advisory constant shared
 *   by ClimateResilienceService and public water resilience screeners.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant
 *     without statically importing EnvironmentalHazardService or @turf/*.
 *
 * ARCHITECTURE ROLE:
 *   Leaf domain constant module re-exported by ClimateResilienceService.ts
 *   and consumed directly by waterResilienceScreenerService.ts to keep
 *   WaterResilienceScreenerPage decoupled from vendor-turf.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * DATA FLOW:
 *   Output: Readonly<HazardRiskFactor>
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from src/services/planning/ClimateResilienceService.ts
 *     so WaterResilienceScreenerPage does not statically pull EnvironmentalHazardService
 *     and vendor-turf through ClimateResilienceService.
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
