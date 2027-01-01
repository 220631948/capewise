/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free statutory drought and water-stress guidance constant
 *   shared by ClimateResilienceService and waterResilienceScreenerService.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant
 *
 * ARCHITECTURE ROLE:
 *   Leaf constant module keeping public water-resilience screener chunks
 *   decoupled from EnvironmentalHazardService / @turf/* imports in
 *   ClimateResilienceService.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     waterResilienceScreenerService stays free of transitive @turf/* imports.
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
