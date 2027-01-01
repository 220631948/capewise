/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free canonical constant for City of Cape Town drought
 *   and bulk water stress guidance under the Water Strategy Resilience
 *   Tariff Framework.
 *
 * RESPONSIBILITIES:
 *   - Export DROUGHT_WATER_STRESS_GUIDANCE without pulling spatial
 *     or @turf/* dependencies into public screener bundles
 *
 * ARCHITECTURE ROLE:
 *   Pure domain constant consumed by waterResilienceScreenerService.ts
 *   and re-exported by ClimateResilienceService.ts for backward compatibility.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * DATA FLOW:
 *   Input:  None (frozen constant)
 *   Output: Readonly<HazardRiskFactor>
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from src/services/planning/ClimateResilienceService.ts
 *     so WaterResilienceScreenerPage never pulls EnvironmentalHazardService -> vendor-turf.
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
