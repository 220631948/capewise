/**
 * ============================================================
 * FILE: src/services/planning/droughtWaterStressGuidance.ts
 * PURPOSE:
 *   Pure, Turf-free canonical drought and bulk water-stress guidance
 *   constant shared by ClimateResilienceService and the public
 *   /water-resilience screener service.
 *
 * RESPONSIBILITIES:
 *   - Export frozen DROUGHT_WATER_STRESS_GUIDANCE (HazardRiskFactor)
 *
 * ARCHITECTURE ROLE:
 *   Zero-I/O, zero-Turf constant module preserving public lazy chunk
 *   boundaries enforced by scripts/qa/verify-lazy-chunk-boundaries.mjs.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * DATA FLOW:
 *   Input:  None (static statutory/resilience guidance constant)
 *   Output: Readonly<HazardRiskFactor>
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     WaterResilienceScreenerPage no longer statically pulls vendor-turf
 *     via EnvironmentalHazardService.
 *
 * AI AGENT NOTES:
 *   - Never import EnvironmentalHazardService, @turf/*, or maplibre-gl here.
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
