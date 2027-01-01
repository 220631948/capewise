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
 *   - COCT_DMS_ZONING_CLASSIFICATION_TABLE, classifyCoctZoning(), classifyCoctZoningToCategory()
 *   - computeValuationMatrix(), coctFY2025(), coctMonthlyRates()
 *   - checkValuationSanityZar(), computeCoctRates(), computeMunicipalRatesSafe(),
 *     computeStrRatesReclassificationDelta()
 *   - CoctRatesCategory, CoctRatesInputCategory, CoctGatedZoningCategory,
 *     CoctZoningClassificationCategory, CoctZoningClassificationStatus,
 *     CoctZoningClassification, CoctDmsZoningRule, UtilityScheduleStatus,
 *     ComputeCoctRatesInput, ComputeCoctRatesResult, MunicipalRatesSafeCategory,
 *     ComputeMunicipalRatesSafeInput, ComputeMunicipalRatesSafeResult,
 *     ValuationSanityCheck, CoctWaterMeterSizeMm, StrRatesReclassificationDelta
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
 *   - 2026-12-30: Replaced permissive residential fallback in classifyCoctZoningToCategory()
 *     with canonical fail-closed COCT_DMS_ZONING_CLASSIFICATION_TABLE and classifyCoctZoning(),
 *     mapping SR/GR -> residential, GB/MU/LB -> commercial, GI/IN/RI -> industrial, and
 *     gating AG/RU, CO1/CO2, OS, TR, UT, and unrecognized codes. Surfaced structured
 *     classification status on ValuationMatrixResult in computeValuationMatrix().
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
export type CoctGatedZoningCategory =
  | 'agricultural'
  | 'community'
  | 'open_space'
  | 'transport'
  | 'utility'
  | 'unclassified';
export type CoctZoningClassificationCategory =
  | CoctRatesCategory
  | CoctGatedZoningCategory;
export type CoctZoningClassificationStatus = 'resolved' | 'gated';
export type CoctRatesInputCategory = CoctRatesCategory | 'agricultural' | 'community';

export interface CoctDmsZoningRule {
  prefixes: readonly string[];
  keywords: readonly string[];
  status: CoctZoningClassificationStatus;
  category: CoctRatesCategory | null;
  classification: Exclude<CoctZoningClassificationCategory, 'unclassified'>;
  gateReason: string | null;
  statutoryBasis: string | null;
}

export interface CoctZoningClassification {
  status: CoctZoningClassificationStatus;
  category: CoctRatesCategory | null;
  classification: CoctZoningClassificationCategory;
  codeToken: string | null;
  gateReason: string | null;
  statutoryBasis: string | null;
}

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
 * Canonical City of Cape Town Development Management Scheme (DMS) zoning
 * classification table. Gated non-standard zones are evaluated before resolved
 * urban zones so hybrid or ambiguous strings fail closed rather than billing
 * residential or commercial rates silently.
 */
export const COCT_DMS_ZONING_CLASSIFICATION_TABLE: readonly CoctDmsZoningRule[] = [
  {
    prefixes: ['AG', 'RU'],
    keywords: ['agricultural', 'agriculture', 'rural', 'farm', 'smallholding'],
    status: 'gated',
    category: null,
    classification: 'agricultural',
    gateReason:
      'Agricultural and rural parcels are gated pending manual verification against the MPRA 1:0.25 cap and local municipal roll.',
    statutoryBasis: 'MPRA s19(1)(b) (1:0.25 agricultural ratio cap)',
  },
  {
    prefixes: ['CO'],
    keywords: ['community', 'place of worship', 'places of worship', 'public benefit', 'pbo'],
    status: 'gated',
    category: null,
    classification: 'community',
    gateReason:
      'Community zones (CO1/CO2) are gated pending statutory rating-category verification: places of worship are exempt under MPRA s17(1)(i) and Public Benefit Organisations (PBOs) face a 1:0.25 cap under MPRA s19(1)(b). Please confirm the statutory rating category.',
    statutoryBasis:
      'MPRA s17(1)(i) (Place of Worship exemption) & MPRA s19(1)(b) (PBO 1:0.25 cap)',
  },
  {
    prefixes: ['OS'],
    keywords: ['open space'],
    status: 'gated',
    category: null,
    classification: 'open_space',
    gateReason:
      'Open Space zones (OS) are gated and cannot be billed at residential or commercial rates automatically. Please confirm an explicit statutory rating category.',
    statutoryBasis: 'CoCT MPRA Rates Policy (open space / special rating categories)',
  },
  {
    prefixes: ['TR'],
    keywords: ['transport'],
    status: 'gated',
    category: null,
    classification: 'transport',
    gateReason:
      'Transport zones (TR) are gated and cannot be billed at residential or commercial rates automatically. Please confirm an explicit statutory rating category.',
    statutoryBasis: 'MPRA s17(1)(a) (public service infrastructure) & CoCT Rates Policy',
  },
  {
    prefixes: ['UT'],
    keywords: ['utility'],
    status: 'gated',
    category: null,
    classification: 'utility',
    gateReason:
      'Utility zones (UT) are gated and cannot be billed at residential or commercial rates automatically. Please confirm an explicit statutory rating category.',
    statutoryBasis: 'MPRA s17(1)(a) (public service infrastructure) & CoCT Rates Policy',
  },
  {
    prefixes: ['GI', 'IN', 'RI'],
    keywords: ['industrial', 'risk industry'],
    status: 'resolved',
    category: 'industrial',
    classification: 'industrial',
    gateReason: null,
    statutoryBasis: null,
  },
  {
    prefixes: ['GB', 'MU', 'LB'],
    keywords: ['business', 'commercial', 'mixed use', 'mixed-use', 'mixed'],
    status: 'resolved',
    category: 'commercial',
    classification: 'commercial',
    gateReason: null,
    statutoryBasis: null,
  },
  {
    prefixes: ['SR', 'GR'],
    keywords: ['residential'],
    status: 'resolved',
    category: 'residential',
    classification: 'residential',
    gateReason: null,
    statutoryBasis: null,
  },
] as const;

function matchesDmsCodeToken(token: string, prefix: string): boolean {
  if (token === prefix) return true;
  return token.startsWith(prefix) && /^\d/.test(token.slice(prefix.length));
}

function matchesZoningKeyword(zoningLower: string, keyword: string): boolean {
  if (keyword === 'farm') {
    return /\bfarm(?:s|ing|land|house)?\b/.test(zoningLower);
  }
  if (keyword === 'smallholding') {
    return /\bsmall\s?holdings?\b/.test(zoningLower);
  }
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`).test(zoningLower);
}

/**
 * Fail-closed CoCT DMS zoning classifier returning a structured classification
 * result. Maps SR/GR -> residential, GB/MU/LB -> commercial, GI/IN/RI -> industrial,
 * and gates AG/RU, CO1/CO2, OS, TR, UT, and unrecognized codes.
 */
export function classifyCoctZoning(zoning?: string | null): CoctZoningClassification {
  const raw = typeof zoning === 'string' ? zoning.trim() : '';
  if (!raw) {
    return {
      status: 'gated',
      category: null,
      classification: 'unclassified',
      codeToken: null,
      gateReason:
        'Unrecognized or missing CoCT DMS zoning code. Please confirm an explicit statutory rating category (residential, commercial, or industrial).',
      statutoryBasis: null,
    };
  }

  const zoningUpper = raw.toUpperCase();
  const zoningLower = raw.toLowerCase();
  const tokens = zoningUpper.split(/[\s\-_/(),]+/).filter(Boolean);
  const leadingToken = tokens[0] ?? null;

  // Pass 1: exact DMS code token match (e.g. SR1, GR4, GB7, LB1, RI, AG, RU, CO1, OS1, TR1, UT)
  for (const rule of COCT_DMS_ZONING_CLASSIFICATION_TABLE) {
    const matchedToken = tokens.find((tok) =>
      rule.prefixes.some((prefix) => matchesDmsCodeToken(tok, prefix))
    );
    if (matchedToken) {
      return {
        status: rule.status,
        category: rule.category,
        classification: rule.classification,
        codeToken: matchedToken,
        gateReason: rule.gateReason,
        statutoryBasis: rule.statutoryBasis,
      };
    }
  }

  // Pass 2: natural-language DMS zone description keyword match
  for (const rule of COCT_DMS_ZONING_CLASSIFICATION_TABLE) {
    if (rule.keywords.some((kw) => matchesZoningKeyword(zoningLower, kw))) {
      return {
        status: rule.status,
        category: rule.category,
        classification: rule.classification,
        codeToken: leadingToken,
        gateReason: rule.gateReason,
        statutoryBasis: rule.statutoryBasis,
      };
    }
  }

  return {
    status: 'gated',
    category: null,
    classification: 'unclassified',
    codeToken: leadingToken,
    gateReason: `Unrecognized CoCT DMS zoning code "${raw}". Please confirm an explicit statutory rating category (residential, commercial, or industrial).`,
    statutoryBasis: null,
  };
}

/**
 * Classifies a City of Cape Town DMS zoning code or description into a
 * verified urban CoctRatesCategory, or returns null when the zone is gated
 * (AG, RU, CO1/CO2, OS, TR, UT, or unrecognized).
 */
export function classifyCoctZoningToCategory(
  zoning?: string | null
): CoctRatesCategory | null {
  return classifyCoctZoning(zoning).category;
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
  const zoningResult = classifyCoctZoning(zoning);
  const isGated = zoningResult.status === 'gated';
  const isCommercial =
    zoningResult.status === 'resolved' && zoningResult.category !== 'residential';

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

  // Compute rates according to CoCT property rates guidelines (first R300k exempt for standard residential).
  // Fail closed with zero property rates when the zoning code is gated pending statutory verification.
  const exemptValue = isGated || isCommercial ? 0 : 300000;
  const taxableValue = isGated ? 0 : Math.max(0, cleanValue - exemptValue);
  const factor = isGated
    ? 0
    : Number(isCommercial ? band.commercialRateFactor : band.residentialRateFactor) || 0;

  const annualRates = taxableValue * factor;
  // Apply dynamic indigent support or standard threshold rebate
  const baseMonthlyRatesTemp = annualRates / 12;
  const rebatePercent = Number(band.rebatePercent) || 0;
  const monthlyPropertyRates = isGated
    ? 0
    : Math.max(0, baseMonthlyRatesTemp * (1 - rebatePercent / 100));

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
    freshnessTimestamp: new Date().toISOString(),
    zoningClassificationStatus: zoningResult.status,
    zoningClassification: zoningResult.classification,
    zoningGateReason: zoningResult.gateReason,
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
 *   - Residential: (5,000,000 - 450,000) * 0.0067481 = R30,704/yr
 *   - Commercial:  5,000,000 * 0.01691 = R84,550/yr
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

