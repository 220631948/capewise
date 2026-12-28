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
 *   - Compute official FY2026/27 post-SAPOA rates via computeCoctRates()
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
 *   - @/services/SpatialComputationService (coctFY2025, computeCoctRates)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Delegated interimUniformModel to computeCoctRates() for official
 *     FY2026/27 post-SAPOA tariffs (0.701% residential with R620,000 relief up to
 *     R8,000,000; 1.691% commercial) and aligned SAPOA_JUDICIAL_NOTICE with the
 *     22 May 2026 CoCT acceptance of the 30 April 2026 High Court judgment.
 *   - 2026-12-27: Extracted duplicated dual-model rates calculation and SAPOA
 *     judicial notice from FeasibilityDossierService.ts and dossierPdfService.ts.
 * ============================================================
 */

import { coctFY2025, computeCoctRates } from '@/services/SpatialComputationService';

export const SAPOA_JUDICIAL_NOTICE =
  'NOTICE: On 30 April 2026, the Western Cape High Court ruled in SAPOA v City of Cape Town against property-value-linked fixed utility charges. On 22 May 2026, the City of Cape Town accepted the judgment without appeal. Historical FY2025/26 figures and official FY2026/27 post-SAPOA rates are displayed for comparison.';

export const UNVALUED_PARCEL_EXPLANATORY_NOTE =
  'Property not individually valued on current General Valuation Roll (common on state-owned land, newly subdivided erven, or unlinked sectional titles). Valuation and monthly rates require Supplementary Roll inspection or formal valuation.';

export interface MunicipalRatesModelResult {
  monthlyRatesZar: number | null;
  rateFactor: number;
  annualRatesZar: number | null;
  description: string;
}

export interface MunicipalRatesCalculationResult {
  valuationStatus: 'VALUED' | 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED';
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
  const { valuationZar, zoningCode, includeUnvaluedExplanatoryNote = false } = options;
  const normalizedZoning = zoningCode.toUpperCase().trim();
  const rawValuation = Number(valuationZar ?? 0);
  const hasValuation = Number.isFinite(rawValuation) && rawValuation > 0;

  if (!hasValuation) {
    return {
      valuationStatus: 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED',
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

  const isCommercial = isCommercialZoningCode(normalizedZoning);
  const promulgated = coctFY2025(rawValuation, normalizedZoning);
  const promulgatedRateFactor = promulgated.isCommercial
    ? promulgated.band.commercialRateFactor
    : promulgated.band.residentialRateFactor;
  const postSapoa = computeCoctRates({
    marketValueZar: rawValuation,
    category: isCommercial ? 'commercial' : 'residential',
  });
  const interimDescription = isCommercial
    ? 'Official FY2026/27 Post-SAPOA Rate (1.691% Commercial)'
    : postSapoa.rebateCapExceeded
      ? 'Official FY2026/27 Post-SAPOA Rate (0.701% Residential; R0 relief above R8,000,000 cap)'
      : 'Official FY2026/27 Post-SAPOA Rate (0.701% Residential; R620,000 relief up to R8,000,000)';

  return {
    valuationStatus: 'VALUED',
    valuationZar: rawValuation,
    promulgatedModel: {
      monthlyRatesZar: promulgated.monthlyPropertyRatesZar,
      rateFactor: promulgatedRateFactor,
      annualRatesZar: promulgated.monthlyPropertyRatesZar * 12,
      description: `City of Cape Town Promulgated Sliding Scale Tariff (coctFY2025 - ${promulgated.band.tier})`,
    },
    interimUniformModel: {
      monthlyRatesZar: postSapoa.monthlyRatesZar,
      rateFactor: postSapoa.rateFactor,
      annualRatesZar: postSapoa.annualRatesZar,
      description: interimDescription,
    },
    judicialNotice: SAPOA_JUDICIAL_NOTICE,
  };
}
