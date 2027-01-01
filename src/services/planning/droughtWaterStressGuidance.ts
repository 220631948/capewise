/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Canonical, Turf-free City of Cape Town drought & water-stress
 *   resilience guidance constant shared by ClimateResilienceService
 *   and the public Turf-free waterResilienceScreenerService.
 *
 * RESPONSIBILITIES:
 *   - Export DROUGHT_WATER_STRESS_GUIDANCE as a single frozen source
 *     of truth without pulling EnvironmentalHazardService or @turf/*
 *     into public route bundles.
 *
 * ARCHITECTURE ROLE:
 *   Pure static constant module consumed by
 *   `src/services/planning/ClimateResilienceService.ts` and
 *   `src/services/waterResilienceScreenerService.ts`.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     WaterResilienceScreenerPage never statically reaches vendor-turf.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of @turf/* and MapLibre imports.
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
