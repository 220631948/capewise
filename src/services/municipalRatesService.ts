/**
 * ============================================================
 * FILE: src/services/municipalRatesService.ts
 * PURPOSE:
 *   Pure, Turf-free City of Cape Town (CoCT) municipal property rates
 *   and valuation-band arithmetic module. Holds the canonical FY2024-2026
 *   sliding-tier valuation bands, FY2025 MPRA rates engine, and Slice 1A
 *   FY2026/27 post-SAPOA rates calculator without pulling geospatial
 *   dependencies into non-map routes.
 *
 * RESPONSIBILITIES:
 *   - Define canonical CoCT temporal valuation bands (FY2024/2025/2026)
 *     and FY2026/27 post-SAPOA rate factors and exemption caps
 *   - Compute municipal valuation matrices via computeValuationMatrix()
 *   - Provide canonical FY2025 entry points coctFY2025() and coctMonthlyRates()
 *   - Validate valuation inputs via checkValuationSanityZar()
 *   - Compute FY2026/27 post-SAPOA rates and gated Annexure 6 utility totals
 *     via computeCoctRates()
 *
 * ARCHITECTURE ROLE:
 *   Zero-Turf pure domain service consumed directly by RatesCalculatorPanel,
 *   deal underwriting utilities (AddDealDialog, dealZoningUtils,
 *   dealDossierDerivations), and re-exported by SpatialComputationService
 *   for backwards compatibility.
 *
 * KEY ELEMENTS:
 *   - COCT_POST_SAPOA_2026_27_FACTORS
 *   - COCT_TEMPORAL_VALUATION_BANDS, COCT_VALUATION_BANDS, COCT_FY2025_STANDARD_FACTORS
 *   - computeValuationMatrix(), coctFY2025(), coctMonthlyRates()
 *   - checkValuationSanityZar(), computeCoctRates(), computeMunicipalRatesSafe(),
 *     computeStrRatesReclassificationDelta()
 *   - CoctRatesCategory, UtilityScheduleStatus, ComputeCoctRatesInput,
 *     ComputeCoctRatesResult, MunicipalRatesSafeCategory, ComputeMunicipalRatesSafeInput,
 *     ComputeMunicipalRatesSafeResult, ValuationSanityCheck, CoctWaterMeterSizeMm,
 *     StrRatesReclassificationDelta
 *
 * DEPENDENCIES:
 *   - ../types/spatial (MunicipalValuationBand, ValuationMatrixResult)
 *   - ../config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - ../components/property/coctUtilityTariffs (COCT_ANNEXURE6_2026_27_METER_CHARGES, CoctWaterMeterSizeMm)
 *
 * DATA FLOW:
 *   Input:
 *     Market valuation in ZAR, zoning string or rating category, optional
 *     fiscal year / assessment date, and optional Annexure 6 meter parameters
 *   Output:
 *     ValuationMatrixResult, ValuationSanityCheck, ComputeCoctRatesResult, or StrRatesReclassificationDelta
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added computeStrRatesReclassificationDelta() delegating strictly to
 *     computeCoctRates (FY2026/27 post-SAPOA) and coctFY2025 (FY2025 baseline) with zero
 *     duplicated tariff constants.
 *   - 2026-12-28: Extracted from src/services/SpatialComputationService.ts so
 *     public /rates and non-map deal routes avoid statically importing vendor-turf.
 *   - Preserves single-source-of-truth municipal valuation tiers: all UI and
 *     export callers must delegate to coctFY2025() or computeCoctRates().
 *
 * AI AGENT NOTES:
 *   - Never import @turf/* or MapLibre modules in this file; RatesCalculatorPage
 *     is CI-gated by scripts/qa/verify-lazy-chunk-boundaries.mjs to exclude vendor-turf.
 *   - Never duplicate tariff factors in callers; update temporal bands here.
 * ============================================================
 */

import type {
  MunicipalValuationBand,
  ValuationMatrixResult,
} from '../types/spatial';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '../config/complianceFlags';
import {
  COCT_ANNEXURE6_2026_27_METER_CHARGES,
  type CoctWaterMeterSizeMm,
} from '../components/property/coctUtilityTariffs';

export type { CoctWaterMeterSizeMm };
export type CoctRatesCategory = 'residential' | 'commercial' | 'industrial';
export type UtilityScheduleStatus =
  | 'EXCLUDED'
  | 'VERIFIED'
  | 'PENDING_PRIMARY_ANNEXURE6_PDF';

export interface ComputeCoctRatesInput {
  marketValueZar: number;
  category: CoctRatesCategory;
  meterSizeMm?: CoctWaterMeterSizeMm;
  includeFixedUtilities?: boolean;
  annexure6FixedVerified?: boolean;
  taxYear?: '2026_27_POST_SAPOA';
}

export interface ComputeCoctRatesResult {
  marketValueZar: number;
  category: CoctRatesCategory;
  taxYear: '2026_27_POST_SAPOA';
  exemptValueZar: number;
  rateableValueZar: number;
  rateFactor: number;
  annualRatesZar: number;
  monthlyRatesZar: number;
  rebateCapExceeded: boolean;
  bandRebateApplied: false;
  utilitiesStatus: UtilityScheduleStatus;
  utilities: {
    meterSizeMm: CoctWaterMeterSizeMm;
    waterFixedExVatZar: number | null;
    waterFixedInclVatZar: number | null;
    sanitationFixedExVatZar: number | null;
    sanitationFixedInclVatZar: number | null;
    refuseExVatZar: number | null;
    refuseInclVatZar: number | null;
  };
  totalFixedUtilitiesExVatZar: number | null;
  totalFixedUtilitiesInclVatZar: number | null;
  totalMonthlyExVatZar: number;
  totalMonthlyInclVatZar: number;
  disclaimers: string[];
}

export interface ValuationSanityCheck {
  suspicious: boolean;
  suggestedZar: number | null;
  reason: 'MILLIONS_SHORTHAND' | 'UNUSUALLY_LOW_ZAR' | null;
}

export interface StrRatesReclassificationDelta {
  marketValueZar: number;
  fy2026_27: {
    residential: ComputeCoctRatesResult;
    commercial: ComputeCoctRatesResult;
    monthlyDeltaZar: number;
    annualDeltaZar: number;
    rateMultiplier: number | null;
  };
  fy2025Baseline: {
    residentialMonthlyZar: number;
    residentialAnnualZar: number;
    commercialMonthlyZar: number;
    commercialAnnualZar: number;
    monthlyDeltaZar: number;
    annualDeltaZar: number;
    rateMultiplier: number | null;
  };
  notices: string[];
}

export const COCT_POST_SAPOA_2026_27_FACTORS = {
  residential: 0.007010,
  commercial: 0.016910,
  residentialExemptionZar: 620_000,
  residentialExemptionCapZar: 8_000_000,
} as const;

/**
 * Temporal/Dated Municipal Valuation Bands for CoCT representing fiscal years (July 1st cycle).
 */
export const COCT_TEMPORAL_VALUATION_BANDS: Record<string, MunicipalValuationBand[]> = {
  '2024': [
    {
      id: '2024-band-indigent',
      name: 'Band A (Indigent Support / Subsidized) - FY2024',
      minValZar: 0,
      maxValZar: 700000,
      tier: 'Indigent Subsidized',
      residentialRateFactor: 0.0061,
      commercialRateFactor: 0.0122,
      rebatePercent: 100,
      fixedWaterTariffZar: 0,
      fixedElectricityServiceZar: 80,
      fixedRefuseChargeZar: 0,
      description: 'City of Cape Town indigent spatial support FY2024.'
    },
    {
      id: '2024-band-standard',
      name: 'Band B (Mid-Market standard) - FY2024',
      minValZar: 700001,
      maxValZar: 2000000,
      tier: 'Standard Residential',
      residentialRateFactor: 0.0061,
      commercialRateFactor: 0.0122,
      rebatePercent: 15,
      fixedWaterTariffZar: 110,
      fixedElectricityServiceZar: 180,
      fixedRefuseChargeZar: 145,
      description: 'Standard residential cluster FY2024.'
    },
    {
      id: '2024-band-executive',
      name: 'Band C (Executive Premium) - FY2024',
      minValZar: 2000001,
      maxValZar: 7000000,
      tier: 'Executive Premium',
      residentialRateFactor: 0.0061,
      commercialRateFactor: 0.0122,
      rebatePercent: 0,
      fixedWaterTariffZar: 250,
      fixedElectricityServiceZar: 275,
      fixedRefuseChargeZar: 215,
      description: 'Executive class property FY2024.'
    },
    {
      id: '2024-band-strategic',
      name: 'Band D (Corporate Strategic / Luxury) - FY2024',
      minValZar: 7000001,
      maxValZar: Infinity,
      tier: 'Corporate Strategic',
      residentialRateFactor: 0.0061,
      commercialRateFactor: 0.0122,
      rebatePercent: 0,
      fixedWaterTariffZar: 410,
      fixedElectricityServiceZar: 430,
      fixedRefuseChargeZar: 350,
      description: 'High-value strategic investment zone FY2024.'
    }
  ],
  '2025': [
    {
      id: '2025-band-indigent',
      name: 'Band A (Indigent Support / Subsidized) - FY2025',
      minValZar: 0,
      maxValZar: 750000,
      tier: 'Indigent Subsidized',
      residentialRateFactor: 0.0063,
      commercialRateFactor: 0.0126,
      rebatePercent: 100,
      fixedWaterTariffZar: 0,
      fixedElectricityServiceZar: 85,
      fixedRefuseChargeZar: 0,
      description: 'City of Cape Town indigent support active (FY2025).'
    },
    {
      id: '2025-band-standard',
      name: 'Band B (Mid-Market standard) - FY2025',
      minValZar: 750001,
      maxValZar: 2200000,
      tier: 'Standard Residential',
      residentialRateFactor: 0.0063,
      commercialRateFactor: 0.0126,
      rebatePercent: 15,
      fixedWaterTariffZar: 120,
      fixedElectricityServiceZar: 190,
      fixedRefuseChargeZar: 155,
      description: 'Standard residential cluster (FY2025).'
    },
    {
      id: '2025-band-executive',
      name: 'Band C (Executive Premium) - FY2025',
      minValZar: 2200001,
      maxValZar: 7500000,
      tier: 'Executive Premium',
      residentialRateFactor: 0.0063,
      commercialRateFactor: 0.0126,
      rebatePercent: 0,
      fixedWaterTariffZar: 265,
      fixedElectricityServiceZar: 290,
      fixedRefuseChargeZar: 230,
      description: 'Executive class property (FY2025).'
    },
    {
      id: '2025-band-strategic',
      name: 'Band D (Corporate Strategic / Luxury) - FY2025',
      minValZar: 7500001,
      maxValZar: Infinity,
      tier: 'Corporate Strategic',
      residentialRateFactor: 0.0063,
      commercialRateFactor: 0.0126,
      rebatePercent: 0,
      fixedWaterTariffZar: 440,
      fixedElectricityServiceZar: 460,
      fixedRefuseChargeZar: 380,
      description: 'High-value strategic investment zone (FY2025).'
    }
  ],
  '2026': [
    {
      id: '2026-band-indigent',
      name: 'Band A (Indigent Support / Subsidized) - FY2026',
      minValZar: 0,
      maxValZar: 800000,
      tier: 'Indigent Subsidized',
      residentialRateFactor: 0.0065,
      commercialRateFactor: 0.0130,
      rebatePercent: 100,
      fixedWaterTariffZar: 0,
      fixedElectricityServiceZar: 95,
      fixedRefuseChargeZar: 0,
      description: 'City of Cape Town indigent spatial support active (FY2026).'
    },
    {
      id: '2026-band-standard',
      name: 'Band B (Mid-Market standard) - FY2026',
      minValZar: 800001,
      maxValZar: 2400000,
      tier: 'Standard Residential',
      residentialRateFactor: 0.0065,
      commercialRateFactor: 0.0130,
      rebatePercent: 15,
      fixedWaterTariffZar: 130,
      fixedElectricityServiceZar: 210,
      fixedRefuseChargeZar: 170,
      description: 'Standard residential cluster (FY2026).'
    },
    {
      id: '2026-band-executive',
      name: 'Band C (Executive Premium) - FY2026',
      minValZar: 2400001,
      maxValZar: 8000000,
      tier: 'Executive Premium',
      residentialRateFactor: 0.0065,
      commercialRateFactor: 0.0130,
      rebatePercent: 0,
      fixedWaterTariffZar: 290,
      fixedElectricityServiceZar: 310,
      fixedRefuseChargeZar: 250,
      description: 'Executive class property (FY2026).'
    },
    {
      id: '2026-band-strategic',
      name: 'Band D (Corporate Strategic / Luxury) - FY2026',
      minValZar: 8000001,
      maxValZar: Infinity,
      tier: 'Corporate Strategic',
      residentialRateFactor: 0.0065,
      commercialRateFactor: 0.0130,
      rebatePercent: 0,
      fixedWaterTariffZar: 480,
      fixedElectricityServiceZar: 500,
      fixedRefuseChargeZar: 420,
      description: 'High-value strategic investment zone (FY2026).'
    }
  ]
};

/**
 * Standard Municipal Valuation Bands (backwards-compatible array referencing default 2025 scales)
 */
export const COCT_VALUATION_BANDS: MunicipalValuationBand[] = COCT_TEMPORAL_VALUATION_BANDS['2025'];

const fy2025StandardBand = COCT_TEMPORAL_VALUATION_BANDS['2025'].find(
  (band) => band.tier === 'Standard Residential'
);
if (!fy2025StandardBand) {
  throw new Error('FY2025 standard band missing from COCT_TEMPORAL_VALUATION_BANDS');
}

/**
 * Published FY2025 standard-band factors, for formula text in exports/UI only.
 * Rebate-independent: never use these for calculations (use coctFY2025).
 */
export const COCT_FY2025_STANDARD_FACTORS = {
  residential: fy2025StandardBand.residentialRateFactor,
  commercial: fy2025StandardBand.commercialRateFactor,
};

/**
 * Classifies a City of Cape Town DMS zoning code or description into a
 * CoctRatesCategory using the canonical token-prefix and keyword rules.
 * Token-prefix matching avoids 'IN' substring false-positives in
 * e.g. 'Single Residential'.
 */
export function classifyCoctZoningToCategory(zoning?: string | null): CoctRatesCategory {
  if (!zoning) return 'residential';
  const zoningUpper = String(zoning).toUpperCase().trim();
  const zoningLower = String(zoning).toLowerCase();
  const codeToken = zoningUpper.split(/[\s-]+/)[0] || '';

  if (
    zoningLower.includes('industrial') ||
    codeToken.startsWith('GI') ||
    codeToken.startsWith('IN')
  ) {
    return 'industrial';
  }

  if (
    zoningLower.includes('business') ||
    zoningLower.includes('mixed') ||
    zoningLower.includes('commercial') ||
    codeToken.startsWith('GB') ||
    codeToken.startsWith('MU') ||
    codeToken.startsWith('CO')
  ) {
    return 'commercial';
  }

  return 'residential';
}

/**
 * Formulates a standard municipal utility rates matrix from nominal OFC_VAL parameters using versioned schemas.
 */
export function computeValuationMatrix(
  valuation: number,
  zoning: string = 'Single Residential 1',
  targetDateOrYear?: string | Date | number
): ValuationMatrixResult {
  const rawValuation = Number(valuation);
  const cleanValue = isNaN(rawValuation) ? 0 : Math.max(0, rawValuation);
  const isCommercial = classifyCoctZoningToCategory(zoning) !== 'residential';

  // Resolve fiscal year based on CoCT's July 1st fiscal shift cycle
  let fiscalYear = '2025'; // Standard fallback/default cycle
  if (targetDateOrYear !== undefined && targetDateOrYear !== null) {
    if (typeof targetDateOrYear === 'number' || typeof targetDateOrYear === 'string') {
      const yearStr = String(targetDateOrYear).trim();
      if (COCT_TEMPORAL_VALUATION_BANDS[yearStr]) {
        fiscalYear = yearStr;
      } else {
        // If a 4-digit year is passed, use it directly if possible
        const matchedYear = yearStr.match(/\d{4}/);
        if (matchedYear && COCT_TEMPORAL_VALUATION_BANDS[matchedYear[0]]) {
          fiscalYear = matchedYear[0];
        }
      }
    } else if (targetDateOrYear instanceof Date && !isNaN(targetDateOrYear.getTime())) {
      const year = targetDateOrYear.getFullYear();
      const month = targetDateOrYear.getMonth(); // 0-indexed (June is 5, July is 6)
      // Municipal tariff cycles drop on July 1st
      const resolvedYear = month >= 6 ? year : year - 1;
      const resolvedYearStr = String(resolvedYear);
      if (COCT_TEMPORAL_VALUATION_BANDS[resolvedYearStr]) {
        fiscalYear = resolvedYearStr;
      }
    }
  }

  const bands = COCT_TEMPORAL_VALUATION_BANDS[fiscalYear] || COCT_TEMPORAL_VALUATION_BANDS['2025'];

  // Locate matching band
  const band = bands.find(b => cleanValue >= b.minValZar && cleanValue <= b.maxValZar) ||
               bands[bands.length - 1];

  // Compute rates according to CoCT property rates guidelines (first R300k exempt for standard residential)
  const exemptValue = isCommercial ? 0 : 300000;
  const taxableValue = Math.max(0, cleanValue - exemptValue);
  const factor = Number(isCommercial ? band.commercialRateFactor : band.residentialRateFactor) || 0;

  const annualRates = taxableValue * factor;
  // Apply dynamic indigent support or standard threshold rebate
  const baseMonthlyRatesTemp = annualRates / 12;
  const rebatePercent = Number(band.rebatePercent) || 0;
  const monthlyPropertyRates = Math.max(0, baseMonthlyRatesTemp * (1 - rebatePercent / 100));

  // Dynamic utilities flat allocations based on calculated municipal tier
  const monthlyWaterBase = Number(band.fixedWaterTariffZar) || 0;
  const monthlyElectricityBase = Number(band.fixedElectricityServiceZar) || 0;
  const monthlyRefuseBase = Number(band.fixedRefuseChargeZar) || 0;

  // Direct sum of utility estimations
  const totalEstimate = monthlyPropertyRates + monthlyWaterBase + monthlyElectricityBase + monthlyRefuseBase;

  return {
    valuationZar: cleanValue,
    taxableValueZar: taxableValue,
    exemptValueZar: exemptValue,
    monthlyPropertyRatesZar: Math.round(monthlyPropertyRates),
    monthlyWaterBaseZar: monthlyWaterBase,
    monthlyElectricityBaseZar: monthlyElectricityBase,
    monthlyRefuseBaseZar: monthlyRefuseBase,
    totalMonthlyUtilityEstimateZar: Math.round(totalEstimate),
    isCommercial,
    band,
    freshnessTimestamp: new Date().toISOString()
  };
}

/**
 * P0 TRUST canonical: single FY2025 CoCT entry.
 * Thin wrappers (DealsPage, cadastreExportService.coctRateFor, table enrichment)
 * MUST delegate here — never hardcode 0.0063/0.0126 or 185/224 tariffs.
 * Formula lives in computeValuationMatrix: monthly = (taxable*rateFactor)/12
 * with R300k residential exemption + band rebate, FY2025 band tariffs.
 */
export function coctFY2025(
  valuationZar: number,
  zoning: string = 'Single Residential 1'
): ValuationMatrixResult {
  return computeValuationMatrix(valuationZar, zoning, '2025');
}

/**
 * Canonical FY2025 monthly property rates for callers that already know the
 * rating category (no zoning string required). Never hardcode factors.
 */
export function coctMonthlyRates(
  valuationZar: number,
  isCommercial: boolean = false
): number {
  return coctFY2025(
    valuationZar,
    isCommercial ? 'General Business GB1' : 'Single Residential 1'
  ).monthlyPropertyRatesZar;
}

export function checkValuationSanityZar(val: number): ValuationSanityCheck {
  if (!Number.isFinite(val) || val < 0) {
    throw new RangeError('Market valuation must be a non-negative finite ZAR amount.');
  }
  if (val > 0 && val < 50) {
    return {
      suspicious: true,
      suggestedZar: Math.round(val * 1_000_000),
      reason: 'MILLIONS_SHORTHAND',
    };
  }
  if (val >= 50 && val < 50_000) {
    return {
      suspicious: true,
      suggestedZar: null,
      reason: 'UNUSUALLY_LOW_ZAR',
    };
  }
  return {
    suspicious: false,
    suggestedZar: null,
    reason: null,
  };
}

export function computeCoctRates(input: ComputeCoctRatesInput): ComputeCoctRatesResult {
  const { marketValueZar } = input;
  if (!Number.isFinite(marketValueZar) || marketValueZar < 0) {
    throw new RangeError('Market valuation must be a non-negative finite ZAR amount.');
  }
  if ((input.category as string) === 'agricultural') {
    throw new Error('Agricultural rating category is gated pending tariff verification.');
  }
  if (
    input.category !== 'residential' &&
    input.category !== 'commercial' &&
    input.category !== 'industrial'
  ) {
    throw new Error(`Unsupported CoCT rates category: ${String(input.category)}`);
  }

  const meterSizeMm: CoctWaterMeterSizeMm = input.meterSizeMm ?? 15;
  const includeFixedUtilities = input.includeFixedUtilities ?? false;
  const annexure6FixedVerified =
    input.annexure6FixedVerified ?? ANNEXURE6_FIXED_UTILITIES_VERIFIED;
  const taxYear: '2026_27_POST_SAPOA' = input.taxYear ?? '2026_27_POST_SAPOA';

  const isResidential = input.category === 'residential';
  const rebateCapExceeded =
    isResidential &&
    marketValueZar > COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionCapZar;
  const exemptValueZar =
    isResidential && !rebateCapExceeded
      ? Math.min(marketValueZar, COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionZar)
      : 0;
  const rateableValueZar = Math.max(0, marketValueZar - exemptValueZar);
  const rateFactor = isResidential
    ? COCT_POST_SAPOA_2026_27_FACTORS.residential
    : COCT_POST_SAPOA_2026_27_FACTORS.commercial;

  // Municipal property rates are VAT-exempt (0%).
  const annualRatesZar = Math.round(rateableValueZar * rateFactor);
  const monthlyRatesZar = Math.round((rateableValueZar * rateFactor) / 12);

  let utilitiesStatus: UtilityScheduleStatus = 'EXCLUDED';
  let utilities: ComputeCoctRatesResult['utilities'] = {
    meterSizeMm,
    waterFixedExVatZar: null,
    waterFixedInclVatZar: null,
    sanitationFixedExVatZar: null,
    sanitationFixedInclVatZar: null,
    refuseExVatZar: null,
    refuseInclVatZar: null,
  };
  let totalFixedUtilitiesExVatZar: number | null = null;
  let totalFixedUtilitiesInclVatZar: number | null = null;

  const disclaimers = [
    'FY2026/27 post-SAPOA uniform rates estimate (1 July 2026 to 30 June 2027); excludes indigent, pensioner, and special-rating-area levies.',
    'Municipal property rates are zero-rated (0% VAT) under South African VAT law.',
  ];

  if (includeFixedUtilities) {
    const waterRow = isResidential
      ? COCT_ANNEXURE6_2026_27_METER_CHARGES.water.domestic[meterSizeMm]
      : COCT_ANNEXURE6_2026_27_METER_CHARGES.water.nonDomestic[meterSizeMm];
    const sanitationRow = isResidential
      ? COCT_ANNEXURE6_2026_27_METER_CHARGES.sanitation.domestic[meterSizeMm]
      : COCT_ANNEXURE6_2026_27_METER_CHARGES.sanitation.nonDomestic[meterSizeMm];
    const refuseRow = isResidential
      ? COCT_ANNEXURE6_2026_27_METER_CHARGES.refuse.domestic240L
      : COCT_ANNEXURE6_2026_27_METER_CHARGES.refuse.nonDomestic;

    const rowsReady =
      waterRow != null &&
      sanitationRow != null &&
      refuseRow != null &&
      waterRow.exVat !== null &&
      waterRow.inclVat !== null &&
      sanitationRow.exVat !== null &&
      sanitationRow.inclVat !== null &&
      refuseRow.exVat !== null &&
      refuseRow.inclVat !== null;

    if (annexure6FixedVerified && rowsReady) {
      utilitiesStatus = 'VERIFIED';
      utilities = {
        meterSizeMm,
        waterFixedExVatZar: waterRow.exVat,
        waterFixedInclVatZar: waterRow.inclVat,
        sanitationFixedExVatZar: sanitationRow.exVat,
        sanitationFixedInclVatZar: sanitationRow.inclVat,
        refuseExVatZar: refuseRow.exVat,
        refuseInclVatZar: refuseRow.inclVat,
      };
      totalFixedUtilitiesExVatZar =
        Math.round((waterRow.exVat! + sanitationRow.exVat! + refuseRow.exVat!) * 100) / 100;
      totalFixedUtilitiesInclVatZar =
        Math.round((waterRow.inclVat! + sanitationRow.inclVat! + refuseRow.inclVat!) * 100) / 100;
    } else {
      utilitiesStatus = 'PENDING_PRIMARY_ANNEXURE6_PDF';
      disclaimers.push(
        'Fixed water, sanitation, and refuse availability charges are pending verification against the primary City of Cape Town FY2026/27 Annexure 6 tariff PDF and are excluded from numeric totals.'
      );
    }
  }

  return {
    marketValueZar,
    category: input.category,
    taxYear,
    exemptValueZar,
    rateableValueZar,
    rateFactor,
    annualRatesZar,
    monthlyRatesZar,
    rebateCapExceeded,
    bandRebateApplied: false,
    utilitiesStatus,
    utilities,
    totalFixedUtilitiesExVatZar,
    totalFixedUtilitiesInclVatZar,
    totalMonthlyExVatZar:
      Math.round((monthlyRatesZar + (totalFixedUtilitiesExVatZar ?? 0)) * 100) / 100,
    totalMonthlyInclVatZar:
      Math.round((monthlyRatesZar + (totalFixedUtilitiesInclVatZar ?? 0)) * 100) / 100,
    disclaimers,
  };
}

export type MunicipalRatesSafeCategory = CoctRatesCategory | 'agricultural';

export interface ComputeMunicipalRatesSafeInput {
  marketValueZar?: number | null;
  category: MunicipalRatesSafeCategory;
  municipality?: string | null;
  isProvincialFarm?: boolean;
  meterSizeMm?: CoctWaterMeterSizeMm;
  includeFixedUtilities?: boolean;
  annexure6FixedVerified?: boolean;
  taxYear?: '2026_27_POST_SAPOA';
}

export type ComputeMunicipalRatesSafeResult =
  | {
      status: 'computed';
      category: CoctRatesCategory;
      result: ComputeCoctRatesResult;
    }
  | {
      status: 'pending_verification';
      category: 'agricultural';
      municipality: string;
      monthlyRatesZar: null;
      annualRatesZar: null;
      message: string;
      disclaimer: string;
    };

/**
 * Fail-closed wrapper around computeCoctRates() for farm and multi-municipality views.
 * Returns a structured pending-verification status for agricultural or non-CoCT parcels
 * instead of throwing an unhandled error, while delegating verified urban CoCT categories
 * directly to the canonical computeCoctRates() boundary.
 */
export function computeMunicipalRatesSafe(
  input: ComputeMunicipalRatesSafeInput
): ComputeMunicipalRatesSafeResult {
  const municipality = (input.municipality ?? '').trim();
  const isNonCoctMunicipality =
    municipality.length > 0 && !/city of cape town|cape town metro/i.test(municipality);

  if (input.category === 'agricultural' || input.isProvincialFarm || isNonCoctMunicipality) {
    const targetMunicipality = municipality || 'Local Western Cape Municipality';
    return {
      status: 'pending_verification',
      category: 'agricultural',
      municipality: targetMunicipality,
      monthlyRatesZar: null,
      annualRatesZar: null,
      message: `Agricultural property rates for ${targetMunicipality} are gated pending manual municipal tariff confirmation.`,
      disclaimer:
        'Agricultural rating ratios (MPRA 1:0.25 cap and local municipal rebates) and provincial valuation rolls require direct confirmation with the local municipality.',
    };
  }

  const marketValueZar = input.marketValueZar;
  if (typeof marketValueZar !== 'number' || !Number.isFinite(marketValueZar) || marketValueZar < 0) {
    throw new RangeError('Market valuation must be a non-negative finite ZAR amount.');
  }

  return {
    status: 'computed',
    category: input.category,
    result: computeCoctRates({
      marketValueZar,
      category: input.category,
      meterSizeMm: input.meterSizeMm,
      includeFixedUtilities: input.includeFixedUtilities,
      annexure6FixedVerified: input.annexure6FixedVerified,
      taxYear: input.taxYear,
    }),
  };
}

/**
 * Deterministic residential-to-commercial municipal rates reclassification delta
 * for short-term rental (STR) / hospitality underwriting.
 *
 * Delegates strictly to canonical `computeCoctRates` (FY2026/27 post-SAPOA) and
 * `coctFY2025` (FY2025 baseline) with zero hardcoded rates math.
 *
 * On R5,000,000 in FY2026/27:
 *   - Residential: (5,000,000 - 620,000) * 0.007010 = R30,704/yr
 *   - Commercial:  5,000,000 * 0.016910 = R84,550/yr
 *   - Delta:       R53,846/yr (+R4,487.17/mo), 2.75x multiplier
 */
export function computeStrRatesReclassificationDelta(
  marketValueZar: number
): StrRatesReclassificationDelta {
  if (!Number.isFinite(marketValueZar) || marketValueZar < 0) {
    throw new RangeError('marketValueZar must be a finite non-negative number');
  }

  const normalizedValue = Math.round(marketValueZar);

  const residential = computeCoctRates({
    marketValueZar: normalizedValue,
    category: 'residential',
    includeFixedUtilities: false,
  });

  const commercial = computeCoctRates({
    marketValueZar: normalizedValue,
    category: 'commercial',
    includeFixedUtilities: false,
  });

  const annualDeltaZar = commercial.annualRatesZar - residential.annualRatesZar;
  const monthlyDeltaZar =
    Math.round((commercial.monthlyRatesZar - residential.monthlyRatesZar) * 100) / 100;
  const rateMultiplier =
    residential.annualRatesZar > 0
      ? Math.round((commercial.annualRatesZar / residential.annualRatesZar) * 100) / 100
      : null;

  const fy2025Res = coctFY2025(normalizedValue, 'Single Residential 1');
  const fy2025Com = coctFY2025(normalizedValue, 'General Business GB1');
  const fy2025ResMonthly = fy2025Res.monthlyPropertyRatesZar;
  const fy2025ComMonthly = fy2025Com.monthlyPropertyRatesZar;
  const fy2025ResAnnual = Math.round(fy2025ResMonthly * 12);
  const fy2025ComAnnual = Math.round(fy2025ComMonthly * 12);
  const fy2025MonthlyDelta = Math.round((fy2025ComMonthly - fy2025ResMonthly) * 100) / 100;
  const fy2025AnnualDelta = fy2025ComAnnual - fy2025ResAnnual;
  const fy2025Multiplier =
    fy2025ResAnnual > 0
      ? Math.round((fy2025ComAnnual / fy2025ResAnnual) * 100) / 100
      : null;

  const notices: string[] = [
    'City of Cape Town FY2026/27 advertised budget rates (effective 1 July 2026, subject to final Council adoption).',
    'High Court SAPOA judgment: municipal property rates may not automatically reclassify residential properties solely because they are listed on short-term rental platforms; reclassification depends on actual dominant use, zoning consent/business operation, and formal municipal valuation roll categorization.',
    'FY2025/26 baseline figures are shown for historical comparison only; actual billing depends on the City of Cape Town General Valuation Roll and Municipal Property Rates Act (MPRA) categorization.',
  ];

  return {
    marketValueZar: normalizedValue,
    fy2026_27: {
      residential,
      commercial,
      monthlyDeltaZar,
      annualDeltaZar,
      rateMultiplier,
    },
    fy2025Baseline: {
      residentialMonthlyZar: fy2025ResMonthly,
      residentialAnnualZar: fy2025ResAnnual,
      commercialMonthlyZar: fy2025ComMonthly,
      commercialAnnualZar: fy2025ComAnnual,
      monthlyDeltaZar: fy2025MonthlyDelta,
      annualDeltaZar: fy2025AnnualDelta,
      rateMultiplier: fy2025Multiplier,
    },
    notices,
  };
}

