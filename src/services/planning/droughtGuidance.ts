/**
 * ============================================================
 * FILE: src/services/planning/droughtGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free static drought and water-stress guidance constant
 *   shared by ClimateResilienceService and public screener modules
 *   (such as /water-resilience) without pulling spatial hazard or Turf
 *   dependencies into public lazy chunks.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant
 *
 * ARCHITECTURE ROLE:
 *   Leaf domain constant re-exported by ClimateResilienceService.ts and
 *   imported directly by waterResilienceScreenerService.ts.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * DATA FLOW:
 *   Input:  None (frozen static constant)
 *   Output: Readonly<HazardRiskFactor>
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     WaterResilienceScreenerPage avoids static vendor-turf imports.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of runtime imports.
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
