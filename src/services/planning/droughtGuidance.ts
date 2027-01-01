/**
 * ============================================================
 * FILE: src/services/planning/droughtGuidance.ts
 * PURPOSE:
 *   Lightweight, Turf-free constant module exporting Cape Town drought and
 *   bulk water stress resilience guidance shared by ClimateResilienceService
 *   and public water resilience screeners without pulling spatial libraries
 *   into public route chunks.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE HazardRiskFactor constant
 *
 * ARCHITECTURE ROLE:
 *   Pure domain constant module consumed by ClimateResilienceService and
 *   waterResilienceScreenerService. Zero I/O, zero spatial/Turf dependencies.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (HazardRiskFactor type only)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so public
 *     screeners (WaterResilienceScreenerPage) do not statically pull
 *     EnvironmentalHazardService / vendor-turf into their route chunk.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of @turf/*, MapLibre, and spatial
 *     service imports so lazy chunk boundaries remain clean.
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
