/**
 * ============================================================
 * FILE: src/services/planning/droughtGuidance.ts
 * PURPOSE:
 *   Pure, turf-free drought and water-stress guidance constant shared
 *   between ClimateResilienceService and the public /water-resilience
 *   screener.
 *
 * RESPONSIBILITIES:
 *   - Export canonical DROUGHT_WATER_STRESS_GUIDANCE without pulling in
 *     spatial hazard services or @turf/* dependencies.
 *
 * ARCHITECTURE ROLE:
 *   Leaf constant module consumed by ClimateResilienceService.ts and
 *   waterResilienceScreenerService.ts to preserve public lazy chunk
 *   boundaries.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE: Readonly<HazardRiskFactor>
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from src/services/planning/ClimateResilienceService.ts
 *     so waterResilienceScreenerService.ts does not transitively import
 *     EnvironmentalHazardService and vendor-turf.
 *
 * AI AGENT NOTES:
 *   - Never import @turf/*, EnvironmentalHazardService, or maplibre-gl here.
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
