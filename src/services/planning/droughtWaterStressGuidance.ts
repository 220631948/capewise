/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Canonical pure constant for Cape Town drought & water-stress
 *   resilience guidance, separated from ClimateResilienceService.ts
 *   so lightweight public screeners (e.g. /water-resilience) can
 *   import it without statically pulling EnvironmentalHazardService
 *   or @turf/* into their bundle.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor
 *
 * ARCHITECTURE ROLE:
 *   Pure domain constant re-exported by ClimateResilienceService.ts
 *   and consumed directly by waterResilienceScreenerService.ts.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * DATA FLOW:
 *   Output: Immutable HazardRiskFactor constant
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts to break
 *     static vendor-turf import leak in WaterResilienceScreenerPage.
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
