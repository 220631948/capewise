/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Canonical, zero-GIS-dependency drought and bulk water stress guidance
 *   constant shared by ClimateResilienceService and lightweight public
 *   screeners (such as waterResilienceScreenerService.ts) without pulling
 *   EnvironmentalHazardService or @turf/* into their lazy chunks.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor record.
 *
 * ARCHITECTURE ROLE:
 *   Pure planning constant consumed by ClimateResilienceService.ts and
 *   waterResilienceScreenerService.ts.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (HazardRiskFactor, type-only)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts to keep
 *     WaterResilienceScreenerPage decoupled from EnvironmentalHazardService -> vendor-turf.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly type-only + frozen data; never import GIS or turf modules.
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
