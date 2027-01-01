/**
 * ============================================================
 * FILE: src/services/property/sectionalUnitRates.ts
 * PURPOSE:
 *   Browser-safe, pure per-unit City of Cape Town GV2025 municipal rates
 *   calculator for sectional title units under MPRA Act 6 of 2004 s10(1)
 *   and s46. Shared by SectionalTitleService (server) and
 *   SectionalTitleScreenerPage (client) without pulling PostgreSQL/Drizzle
 *   into the frontend bundle.
 *
 * RESPONSIBILITIES:
 *   - Compute advisory monthly municipal rates strictly from an independent
 *     per-unit municipal roll valuation via SpatialComputationService.coctFY2025()
 *   - Return PENDING provenance with null rates when no independent per-unit
 *     valuation is provided (never apportioning parent-erf valuations by PQ)
 *
 * ARCHITECTURE ROLE:
 *   Shared domain calculation helper consumed by SectionalTitleService and
 *   public/app sectional title UI surfaces.
 *
 * KEY ELEMENTS:
 *   - UnitRatesResult
 *   - calculateSectionalUnitRates()
 *
 * DEPENDENCIES:
 *   - @/types/sectionalTitle
 *   - @/services/SpatialComputationService
 *
 * DATA FLOW:
 *   Input: Independent per-unit municipal roll valuation (ZAR) + optional zoning
 *   Output: UnitRatesResult with monthlyRatesZar, statutoryExemptionZar, and provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extracted browser-safe unit rates calculator from
 *     SectionalTitleService so /sectional-title shares canonical server math.
 * ============================================================
 */

import type { RatesProvenance, SectionalUnitRecord } from '@/types/sectionalTitle';
import { SpatialComputationService } from '@/services/SpatialComputationService';

export interface UnitRatesResult {
  valuationZar: number | null;
  monthlyRatesZar: number | null;
  statutoryExemptionZar: number | null;
  ratesProvenance: RatesProvenance;
  ratesEstimate: SectionalUnitRecord['ratesEstimate'];
}

/**
 * Standalone per-unit statutory rate calculation delegating to canonical `coctFY2025()`.
 * Under MPRA Act 6 of 2004 s10(1) and s46, rates are computed ONLY from an independent
 * per-unit municipal roll valuation. Unmatched units return `PENDING` with null rates.
 */
export function calculateSectionalUnitRates(
  unitValuationZar: number | null | undefined,
  zoning: string = 'Single Residential 1',
): UnitRatesResult {
  const hasVerifiedValuation =
    unitValuationZar !== null &&
    unitValuationZar !== undefined &&
    Number.isFinite(unitValuationZar) &&
    unitValuationZar > 0;

  if (!hasVerifiedValuation) {
    return {
      valuationZar: null,
      monthlyRatesZar: null,
      statutoryExemptionZar: null,
      ratesProvenance: 'PENDING',
      ratesEstimate: null,
    };
  }

  const matrix = SpatialComputationService.coctFY2025(unitValuationZar, zoning);
  return {
    valuationZar: unitValuationZar,
    monthlyRatesZar: matrix.monthlyPropertyRatesZar,
    statutoryExemptionZar: matrix.exemptValueZar,
    ratesProvenance: 'PROVENANCE_MUNICIPAL_ROLL',
    ratesEstimate: {
      monthlyRatesZar: matrix.monthlyPropertyRatesZar,
      statutoryExemptionZar: matrix.exemptValueZar,
      formula: 'computed from the City of Cape Town GV2025 statutory sliding-tier bands',
      advisory: 'Advisory calculation based on verified CoCT municipal roll valuation',
    },
  };
}
