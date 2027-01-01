/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free canonical drought water-stress guidance factor for
 *   City of Cape Town parcels.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant.
 *
 * ARCHITECTURE ROLE:
 *   Shared constant consumed by ClimateResilienceService and
 *   waterResilienceScreenerService without dragging spatial/Turf dependencies
 *   into public screener chunks.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * DATA FLOW:
 *   Input:  None (static constant)
 *   Output: Readonly<HazardRiskFactor>
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so public
 *     WaterResilienceScreenerPage chunks stay Turf-free.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of runtime imports.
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
