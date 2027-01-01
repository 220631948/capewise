/**
 * ============================================================
 * FILE: src/services/planning/droughtGuidance.ts
 * PURPOSE:
 *   Canonical, Turf-free City of Cape Town drought water-stress
 *   resilience guidance constant shared between ClimateResilienceService
 *   and public lightweight screeners such as waterResilienceScreenerService.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant.
 *
 * ARCHITECTURE ROLE:
 *   Lightweight constant module preserving lazy chunk isolation for public
 *   routes (e.g. /water-resilience) so they do not statically pull in
 *   ClimateResilienceService -> EnvironmentalHazardService -> vendor-turf.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted DROUGHT_WATER_STRESS_GUIDANCE from
 *     ClimateResilienceService.ts to keep WaterResilienceScreenerPage
 *     isolated from vendor-turf static imports.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of runtime spatial or GIS imports.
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
