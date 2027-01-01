/**
 * ============================================================
 * FILE: src/services/planning/droughtGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free statutory drought and bulk water-stress guidance
 *   constant shared by ClimateResilienceService and lightweight public
 *   screeners such as waterResilienceScreenerService.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant
 *   - Maintain zero runtime dependency on @turf/* or EnvironmentalHazardService
 *
 * ARCHITECTURE ROLE:
 *   Lightweight constant module consumed by ClimateResilienceService.ts
 *   (which re-exports it for callers) and waterResilienceScreenerService.ts.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * DATA FLOW:
 *   Input:  None (static frozen statutory guidance constant)
 *   Output: Readonly<HazardRiskFactor>
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     WaterResilienceScreenerPage does not statically pull in
 *     EnvironmentalHazardService and vendor-turf.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly Turf-free and free of spatial service imports.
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
