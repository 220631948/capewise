/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free static drought & water-stress statutory guidance
 *   constant shared across ClimateResilienceService and the public
 *   /water-resilience screener.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor.
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency data module allowing Turf-free public screeners to
 *   consume drought guidance without statically importing
 *   ClimateResilienceService -> EnvironmentalHazardService -> @turf/*.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts to keep
 *     WaterResilienceScreenerPage free of static vendor-turf imports.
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
