/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free static drought water-stress guidance constant shared by
 *   ClimateResilienceService and the public /water-resilience screener.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant.
 *
 * ARCHITECTURE ROLE:
 *   Lightweight constant module keeping public /water-resilience decoupled from
 *   ClimateResilienceService's EnvironmentalHazardService / @turf/* imports.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     waterResilienceScreenerService.ts does not transitively import vendor-turf.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of @turf/*, SpatialComputationService,
 *     EnvironmentalHazardService, and maplibre-gl imports.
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
