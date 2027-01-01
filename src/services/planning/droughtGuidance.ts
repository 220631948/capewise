/**
 * ============================================================
 * FILE: src/services/planning/droughtGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free static drought water-stress guidance constant shared by
 *   ClimateResilienceService.ts and waterResilienceScreenerService.ts without
 *   pulling spatial @turf/* dependencies into public screener bundles.
 *
 * RESPONSIBILITIES:
 *   - Export canonical DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant
 *
 * ARCHITECTURE ROLE:
 *   Pure leaf constant module consumed by ClimateResilienceService and
 *   waterResilienceScreenerService. Zero I/O, zero @turf/* or MapLibre imports.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     WaterResilienceScreenerPage stays free of static vendor-turf imports.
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
