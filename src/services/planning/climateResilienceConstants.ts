/**
 * ============================================================
 * FILE: src/services/planning/climateResilienceConstants.ts
 * PURPOSE:
 *   Pure, Turf-free static climate resilience guidance constants shared by
 *   ClimateResilienceService.ts and lightweight public screeners such as
 *   waterResilienceScreenerService.ts without pulling in spatial/Turf bundles.
 *
 * RESPONSIBILITIES:
 *   - Export canonical DROUGHT_WATER_STRESS_GUIDANCE hazard factor.
 *
 * ARCHITECTURE ROLE:
 *   Zero-I/O, zero-Turf constant module preserving lazy-chunk boundaries for
 *   public routes while keeping a single source of truth for drought guidance.
 *
 * KEY ELEMENTS:
 *   - DROUGHT_WATER_STRESS_GUIDANCE
 *
 * DEPENDENCIES:
 *   - @/types/planning (type-only: HazardRiskFactor)
 *
 * DATA FLOW:
 *   Output: Readonly<HazardRiskFactor> constant consumed by planning services
 *           and public water resilience screeners.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from ClimateResilienceService.ts so
 *     WaterResilienceScreenerPage avoids statically importing
 *     EnvironmentalHazardService and vendor-turf.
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
