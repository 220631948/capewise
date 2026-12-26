/**
 * ============================================================
 * FILE: src/components/deals/dealFormUtils.ts
 * PURPOSE:
 *   Shared form validation and CoCT statutory underwriting helpers
 *   reused across AddDealDialog.tsx and EditDealDialog.tsx.
 *
 * RESPONSIBILITIES:
 *   - Validate core deal fields (projectName, parcelId, valuation, yield,
 *     zoning numeric bounds) consistently across create and edit flows
 *   - Compute live CoCT FY2025 municipal rates breakdown via coctFY2025()
 *   - Parse optional numeric form inputs safely without producing NaN
 *
 * ARCHITECTURE ROLE:
 *   Pure utility module consumed by AddDealDialog and EditDealDialog.
 *
 * KEY ELEMENTS:
 *   - DealFormValidationInput, DealFormValidationResult
 *   - validateDealFormInput
 *   - parseOptionalNumber
 *   - computeLiveDealUnderwriting
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (coctFY2025)
 *
 * DATA FLOW:
 *   Input: raw string/number form fields
 *   Output: validation error message (or null) and CoCT FY2025 rates metrics
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted shared deal form validation and coctFY2025()
 *     live underwriting helper for reuse between AddDealDialog and EditDealDialog.
 *
 * AI AGENT NOTES:
 *   - Never hardcode CoCT rate factors — always delegate to coctFY2025().
 * ============================================================
 */

import { coctFY2025 } from '@/services/SpatialComputationService';

export interface DealFormValidationInput {
  projectName: string;
  parcelId: string;
  value: string;
  targetNetYield?: string;
  floorFactor?: string;
  maxHeightMeters?: string;
  maxCoveragePercent?: string;
}

export interface DealFormValidationResult {
  valid: boolean;
  error: string | null;
}

export function parseOptionalNumber(raw?: string | null): number | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function validateDealFormInput(input: DealFormValidationInput): DealFormValidationResult {
  if (!input.projectName.trim() || !input.parcelId.trim()) {
    return {
      valid: false,
      error: 'Please provide both a project name and parcel identifier.',
    };
  }

  if (input.value.trim()) {
    const val = Number(input.value);
    if (!Number.isFinite(val) || val < 0) {
      return {
        valid: false,
        error: 'Estimated valuation must be a valid non-negative ZAR amount.',
      };
    }
  }

  if (input.targetNetYield !== undefined && input.targetNetYield.trim()) {
    const yld = Number(input.targetNetYield);
    if (!Number.isFinite(yld) || yld < 0 || yld > 100) {
      return {
        valid: false,
        error: 'Target net yield must be between 0% and 100%.',
      };
    }
  }

  if (input.floorFactor !== undefined && input.floorFactor.trim()) {
    const far = Number(input.floorFactor);
    if (!Number.isFinite(far) || far <= 0 || far > 50) {
      return {
        valid: false,
        error: 'Floor factor (FAR) must be a positive number.',
      };
    }
  }

  if (input.maxHeightMeters !== undefined && input.maxHeightMeters.trim()) {
    const h = Number(input.maxHeightMeters);
    if (!Number.isFinite(h) || h <= 0 || h > 500) {
      return {
        valid: false,
        error: 'Max height must be a positive number of meters.',
      };
    }
  }

  if (input.maxCoveragePercent !== undefined && input.maxCoveragePercent.trim()) {
    const cov = Number(input.maxCoveragePercent);
    if (!Number.isFinite(cov) || cov <= 0 || cov > 100) {
      return {
        valid: false,
        error: 'Max ground coverage must be between 1% and 100%.',
      };
    }
  }

  return { valid: true, error: null };
}

export function computeLiveDealUnderwriting(valueStr: string, zoningHint: string) {
  const numVal = parseFloat(valueStr) || 0;
  const matrix = coctFY2025(numVal, zoningHint || 'Single Residential 1');
  const rateFactor = matrix.isCommercial
    ? matrix.band.commercialRateFactor
    : matrix.band.residentialRateFactor;

  return {
    matrix,
    isCommercial: matrix.isCommercial,
    rateFactor,
    rebateDeduction: matrix.exemptValueZar,
    taxableValuation: matrix.taxableValueZar,
    baseRatesMonthly: matrix.monthlyPropertyRatesZar,
    refuseCharge: matrix.monthlyRefuseBaseZar,
    waterCharge: matrix.monthlyWaterBaseZar,
    electricityCharge: matrix.monthlyElectricityBaseZar,
    totalMonthlyUtilityEstimateZar: matrix.totalMonthlyUtilityEstimateZar,
  };
}
