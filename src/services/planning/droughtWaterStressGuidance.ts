/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free statutory drought water-stress guidance constant shared
 *   between ClimateResilienceService and public water resilience screeners.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor record.
 *
 * ARCHITECTURE ROLE:
 *   Zero-I/O, Turf-free planning constant module consumed by
 *   ClimateResilienceService.ts and waterResilienceScreenerService.ts.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     WaterResilienceScreenerPage does not transitively import
 *     EnvironmentalHazardService / vendor-turf via the shared
 *     ClimateResilienceService chunk.
 *
 * AI AGENT NOTES:
 *   - Never import EnvironmentalHazardService, @turf/*, or MapLibre here.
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
