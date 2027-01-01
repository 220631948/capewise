/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Canonical, Turf-free drought water-stress guidance constant shared
 *   between ClimateResilienceService and public water resilience screeners.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant.
 *
 * ARCHITECTURE ROLE:
 *   Leaf constant module imported by src/services/planning/ClimateResilienceService.ts
 *   and src/services/waterResilienceScreenerService.ts so public screeners never
 *   statically import EnvironmentalHazardService or @turf/*.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from src/services/planning/ClimateResilienceService.ts
 *     to preserve WaterResilienceScreenerPage's Turf-free lazy chunk boundary.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of @turf/* and spatial service imports.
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
