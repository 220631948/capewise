/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free canonical drought and water-stress guidance constant
 *   shared between ClimateResilienceService and public water resilience
 *   screeners without pulling EnvironmentalHazardService / vendor-turf
 *   into public route bundles.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor record
 *
 * ARCHITECTURE ROLE:
 *   Pure constant module consumed by ClimateResilienceService.ts and
 *   waterResilienceScreenerService.ts. Zero I/O, zero @turf/* imports.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     WaterResilienceScreenerPage does not transitively statically import
 *     EnvironmentalHazardService / vendor-turf.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of spatial / @turf/* / MapLibre imports.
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
