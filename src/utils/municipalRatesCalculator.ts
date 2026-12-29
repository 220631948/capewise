/**
 * ============================================================
 * FILE: src/utils/municipalRatesCalculator.ts
 * PURPOSE:
 *   Pure, browser-safe dual-model City of Cape Town municipal property rates
 *   calculator shared by FeasibilityDossierService and dossierPdfService.
 *
 * RESPONSIBILITIES:
 *   - Classify zoning codes into commercial vs residential rates regimes
 *   - Compute promulgated sliding-scale municipal rates via coctFY2025()
 *   - Compute post-judgment interim uniform rates (1.308% commercial / 0.654% residential)
 *   - Attach the mandatory SAPOA v City of Cape Town judicial notice
 *   - Support explicit opt-in explanatoryNote for unvalued parcels
 *
 * ARCHITECTURE ROLE:
 *   Focused pure utility module with zero server-only or PDF dependencies so
 *   both server dossier compilation and client-safe PDF fallback can reuse it.
 *
 * KEY ELEMENTS:
 *   - SAPOA_JUDICIAL_NOTICE
 *   - UNVALUED_PARCEL_EXPLANATORY_NOTE
 *   - isCommercialZoningCode
 *   - calculateDualModelMunicipalRates
 *   - MunicipalRatesModelResult, MunicipalRatesCalculationResult, MunicipalRatesCalculationOptions
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (coctFY2025)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Extracted duplicated dual-model rates calculation and SAPOA
 *     judicial notice from FeasibilityDossierService.ts and dossierPdfService.ts.
 * ============================================================
 */

import { coctFY2025 } from '@/services/SpatialComputationService';

export const SAPOA_JUDICIAL_NOTICE =
  'NOTICE: Municipal property rates tariffs for the City of Cape Town remain subject to High Court litigation (SAPOA v City of Cape Town, 30 April 2026) declaring differential value-band sliding tariffs unlawful. Figures are displayed under both the promulgated sliding scale and the post-judgment interim uniform rate.';

export const UNVALUED_PARCEL_EXPLANATORY_NOTE =
  'Property not individually valued on current General Valuation Roll (common on state-owned land, newly subdivided erven, or unlinked sectional titles). Valuation and monthly rates require Supplementary Roll inspection or formal valuation.';

export const USER_SUPPLIED_VALUATION_EXPLANATORY_NOTE =
  'Valuation figure supplied by buyer at checkout (not retrieved from an official City of Cape Town General Valuation Roll feed). Dual-model rates are indicative calculations based on the buyer-supplied figure.';

export const MIN_USER_SUPPLIED_VALUATION_ZAR = 1;
export const MAX_USER_SUPPLIED_VALUATION_ZAR = 10_000_000_000;

export type ValuationProvenance = 'MUNICIPAL_ROLL' | 'USER_SUPPLIED' | 'UNVALUED';

export type ValuationValidationResult =
  | { ok: true; value?: number; error?: undefined }
  | { ok: false; value?: undefined; error: string };

/**
 * Strictly validates an optional buyer-supplied municipal valuation in ZAR.
 * Accepts omitted/null/empty values as undefined; otherwise requires a positive
 * finite integer within sane Cape Town property bounds.
 */
export function validateUserSuppliedValuationZar(value: unknown): ValuationValidationResult {
  if (value === undefined || value === null || value === '') {
    return { ok: true };
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return {
      ok: false,
      error: 'Municipal valuation must be a whole positive Rand amount (e.g. 2850000).',
    };
  }
  if (value < MIN_USER_SUPPLIED_VALUATION_ZAR || value > MAX_USER_SUPPLIED_VALUATION_ZAR) {
    return {
      ok: false,
      error: `Municipal valuation must be between R${MIN_USER_SUPPLIED_VALUATION_ZAR.toLocaleString()} and R${MAX_USER_SUPPLIED_VALUATION_ZAR.toLocaleString()}.`,
    };
  }
  return { ok: true, value };
}

/**
 * Parses a user-entered valuation string (allowing spaces, commas, or a leading "R")
 * and validates it as a strict positive finite ZAR integer.
 */
export function parseValuationInputText(raw: string): ValuationValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true };
  }
  const normalized = trimmed.replace(/^R\s*/i, '').replace(/[\s,]+/g, '');
  if (!/^\d+$/.test(normalized)) {
    return {
      ok: false,
      error: 'Enter a whole Rand amount using digits only (e.g. 2850000).',
    };
  }
  const parsed = Number(normalized);
  return validateUserSuppliedValuationZar(parsed);
}

const INTERIM_COMMERCIAL_RATE_FACTOR = 0.01308;
const INTERIM_RESIDENTIAL_RATE_FACTOR = 0.00654;

export interface MunicipalRatesModelResult {
  monthlyRatesZar: number | null;
  rateFactor: number;
  annualRatesZar: number | null;
  description: string;
}

export interface MunicipalRatesCalculationResult {
  valuationStatus: 'VALUED' | 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED';
  valuationProvenance: ValuationProvenance;
  valuationZar: number | null;
  promulgatedModel: MunicipalRatesModelResult;
  interimUniformModel: MunicipalRatesModelResult;
  judicialNotice: string;
  explanatoryNote?: string;
}

export interface MunicipalRatesCalculationOptions {
  valuationZar: number | null | undefined;
  zoningCode: string;
  includeUnvaluedExplanatoryNote?: boolean;
  valuationProvenance?: ValuationProvenance;
}

/**
 * Classifies a CoCT zoning code as commercial/non-residential for interim uniform
 * rates selection (GB, MU, CO, IN, GI).
 */
export function isCommercialZoningCode(zoningCode: string): boolean {
  const normalized = zoningCode.toUpperCase().trim();
  return (
    normalized.includes('GB') ||
    normalized.includes('MU') ||
    normalized.includes('CO') ||
    normalized.includes('IN') ||
    normalized.includes('GI')
  );
}

/**
 * Computes dual-model Cape Town municipal property rates (promulgated coctFY2025
 * sliding scale vs post-judgment interim uniform rate) with the SAPOA judicial notice.
 */
export function calculateDualModelMunicipalRates(
  options: MunicipalRatesCalculationOptions
): MunicipalRatesCalculationResult {
  const {
    valuationZar,
    zoningCode,
    includeUnvaluedExplanatoryNote = false,
    valuationProvenance,
  } = options;
  const normalizedZoning = zoningCode.toUpperCase().trim();
  const rawValuation = Number(valuationZar ?? 0);
  const hasValuation = Number.isFinite(rawValuation) && rawValuation > 0;

  if (!hasValuation) {
    return {
      valuationStatus: 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED',
      valuationProvenance: 'UNVALUED',
      valuationZar: null,
      promulgatedModel: {
        monthlyRatesZar: null,
        rateFactor: 0,
        annualRatesZar: null,
        description: 'Not Assessed on General Valuation Roll',
      },
      interimUniformModel: {
        monthlyRatesZar: null,
        rateFactor: 0,
        annualRatesZar: null,
        description: 'Not Assessed on General Valuation Roll',
      },
      judicialNotice: SAPOA_JUDICIAL_NOTICE,
      ...(includeUnvaluedExplanatoryNote
        ? { explanatoryNote: UNVALUED_PARCEL_EXPLANATORY_NOTE }
        : {}),
    };
  }

  const resolvedProvenance: ValuationProvenance =
    valuationProvenance === 'USER_SUPPLIED' ? 'USER_SUPPLIED' : 'MUNICIPAL_ROLL';

  const isCommercial = isCommercialZoningCode(normalizedZoning);
  const promulgated = coctFY2025(rawValuation, normalizedZoning);
  const promulgatedRateFactor = promulgated.isCommercial
    ? promulgated.band.commercialRateFactor
    : promulgated.band.residentialRateFactor;
  const interimFactor = isCommercial
    ? INTERIM_COMMERCIAL_RATE_FACTOR
    : INTERIM_RESIDENTIAL_RATE_FACTOR;
  const residentialRebate = isCommercial ? 0 : promulgated.exemptValueZar;
  const interimTaxable = Math.max(0, rawValuation - residentialRebate);
  const interimMonthly = (interimTaxable * interimFactor) / 12;

  return {
    valuationStatus: 'VALUED',
    valuationProvenance: resolvedProvenance,
    valuationZar: rawValuation,
    promulgatedModel: {
      monthlyRatesZar: promulgated.monthlyPropertyRatesZar,
      rateFactor: promulgatedRateFactor,
      annualRatesZar: promulgated.monthlyPropertyRatesZar * 12,
      description: `City of Cape Town Promulgated Sliding Scale Tariff (coctFY2025 - ${promulgated.band.tier})`,
    },
    interimUniformModel: {
      monthlyRatesZar: interimMonthly,
      rateFactor: interimFactor,
      annualRatesZar: interimMonthly * 12,
      description: isCommercial
        ? 'Post-Judgment Interim Uniform Rate (1.308% Commercial Base)'
        : 'Post-Judgment Interim Uniform Rate (0.654% Residential Base)',
    },
    judicialNotice: SAPOA_JUDICIAL_NOTICE,
    ...(resolvedProvenance === 'USER_SUPPLIED'
      ? { explanatoryNote: USER_SUPPLIED_VALUATION_EXPLANATORY_NOTE }
      : {}),
  };
}
