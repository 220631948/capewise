/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Exports the canonical, Turf-free City of Cape Town drought and bulk
 *   water stress guidance constant shared by ClimateResilienceService and
 *   public water-resilience screeners.
 *
 * RESPONSIBILITIES:
 *   - Provide DROUGHT_WATER_STRESS_GUIDANCE without importing spatial
 *     services (@turf/* or EnvironmentalHazardService).
 *
 * ARCHITECTURE ROLE:
 *   Pure data constant module consumed by ClimateResilienceService and
 *   waterResilienceScreenerService to preserve lazy-chunk isolation.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE: Readonly<HazardRiskFactor>
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * DATA FLOW:
 *   Static frozen HazardRiskFactor constant.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     WaterResilienceScreenerPage does not statically pull in
 *     EnvironmentalHazardService and vendor-turf.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of @turf/*, maplibre-gl, and
 *     EnvironmentalHazardService imports.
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
