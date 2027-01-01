/**
 * ============================================================
 * FILE: src/services/planning/droughtGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free static drought and water-stress guidance constant
 *   shared between ClimateResilienceService and public water resilience
 *   screeners.
 *
 * RESPONSIBILITIES:
 *   - Export canonical DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor.
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency data module preventing lightweight public screeners
 *   (e.g., WaterResilienceScreenerPage) from statically importing
 *   ClimateResilienceService -> EnvironmentalHazardService -> vendor-turf.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts to keep
 *     WaterResilienceScreenerPage free of transitive vendor-turf imports.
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
