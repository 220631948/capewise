/**
 * ============================================================
 * FILE: src/services/SpatialComputationService.ts
 * PURPOSE:
 *   Central analytical service for CapeWise spatial computations and
 *   municipal property valuation. It implements the City of Cape Town
 *   (CoCT) sliding-tier valuation band framework, EPSG:4326 <-> EPSG:3857
 *   projection math, Turf.js geometry validity assertions, and
 *   multi-factor comparable-property ranking.
 *
 * RESPONSIBILITIES:
 *   - Define CoCT temporal (FY2024/2025/2026) and backwards-compatible
 *     valuation band tables with residential/commercial rate factors.
 *   - Calculate statutory monthly property rates and utility estimates
 *     from zoning, valuation, and assessment date.
 *   - Project coordinates between WGS84 (EPSG:4326) and Spherical
 *     Mercator (EPSG:3857).
 *   - Validate parcel/CAD geometries for self-intersections, structure,
 *     and bounding extents using Turf.js.
 *   - Rank comparable properties against an anchor parcel using a
 *     100-point zoning/area/valuation/proximity scoring model.
 *   - Compute radial GeoJSON buffer polygons with null-island and range
 *     guardrails.
 *
 * ARCHITECTURE ROLE:
 *   Pure static utility layer consumed by analysis UI components, hooks,
 *   and downstream analytics (parcel inspectors, market analyzers,
 *   spatial analysis panels). It is stateless: every method is static
 *   and deterministic, so it can be invoked from anywhere without
 *   initialization or shared mutable state.
 *
 * KEY ELEMENTS:
 *   - COCT_TEMPORAL_VALUATION_BANDS: Record<string, MunicipalValuationBand[]>
 *     keyed by fiscal year ('2024' | '2025' | '2026').
 *   - COCT_VALUATION_BANDS: default band list aliasing the '2025' set.
 *   - SpatialComputationService.calculateValuation / computeValuationMatrix:
 *     band resolution, rate factor selection by zoning, rebate handling.
 *   - SpatialComputationService.toEPSG3857 / toEPSG4326: projection math.
 *   - SpatialComputationService.validateGeometry: structural + kinks checks.
 *   - SpatialComputationService.computeComparableRanking / rankComparables:
 *     comparable scoring and normalization of heterogeneous inputs.
 *   - SpatialComputationService.filterComparableSales:
 *     CMA Studio dynamic radius, zoning match, and recency filtering with variance stats.
 *   - SpatialComputationService.calculateBuffer: guarded turf.buffer wrapper.
 *   - COCT_POST_SAPOA_2026_27_FACTORS / computeCoctRates / checkValuationSanityZar:
 *     Slice 1A FY2026/27 post-SAPOA rates engine and input sanity guard.
 *
 * DEPENDENCIES:
 *   - @turf/* modular packages (point, distance, buffer, kinks, bbox, centroid)
 *   - ../types/spatial (SpatialValidationResult, MunicipalValuationBand,
 *     ValuationMatrixResult, ComparablePropertySale, LngLatTuple, ProjectedXY,
 *     CmaFilterOptions, CmaCandidate, CmaAnalysisResult)
 *   - ../config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - ../components/property/coctUtilityTariffs (COCT_ANNEXURE6_2026_27_METER_CHARGES, CoctWaterMeterSizeMm)
 *
 * DATA FLOW:
 *   Input:
 *     Raw property records (valuation, zoning, geometry), optional
 *     assessment dates/fiscal years, anchor parcel + comparable arrays,
 *     and coordinate pairs or center points.
 *   Output:
 *     ValuationMatrixResult objects (monthly rates + utility estimates),
 *     ProjectedXY / LngLatTuple coordinate pairs, SpatialValidationResult
 *     geometry reports, ComparablePropertySale[] ranked lists, and GeoJSON
 *     buffer FeatureCollections.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Patched coctFY2025(), computeValuationMatrix(), and calculateValuation()
 *     to delegate default active calculations to computeCoctRates() (FY2026/27 post-SAPOA
 *     uniform factors), guarded historical FY2024/FY2025 band rebates with !isCommercial,
 *     gated fixed utility fields behind ANNEXURE6_FIXED_UTILITIES_VERIFIED, and added
 *     @deprecated JSDoc annotations to guide staged migration to computeCoctRates().
 *   - 2026-11-11 (Slice 1A): Added COCT_POST_SAPOA_2026_27_FACTORS, computeCoctRates(),
 *     and checkValuationSanityZar() for FY2026/27 post-SAPOA uniform rates with
 *     R620k residential exemption (capped at R8M) and Annexure 6 utility gating;
 *     updated calculateValuation() commercial detection to word-boundary regex
 *     excluding SINGLE RESIDENTIAL.
 *   - 2026-10-28: coctMonthlyRates delegates through the canonical FY2025 entry.
 *   - 2026-10-27: validateGeometry now rejects out-of-range/Null-Island
 *     positions, unclosed or short rings, and unsupported geometry types
 *     before Turf kinks/bbox evaluation.
 *   - 2026-09-11: Added filterComparableSales static method powering interactive CMA Studio.
 *   - calculateValuation and computeValuationMatrix differ in rebate
 *     semantics: the former applies band.rebatePercent, the latter a fixed
 *     R300k residential exemption plus band rebate percent.
 *   - Fiscal-year resolution follows CoCT's July 1st cycle; dates on/after
 *     July map to the following year.
 *   - calculateBuffer hard-rejects the Null-Island [0,0] center.
 *   - rankComparables silently falls back to default Cape Town coordinates
 *     (18.4241, -33.9249) when anchor geometry cannot be resolved.
 *   - P0 TRUST (2026-09-03): coctFY2025() is the single canonical FY2025 entry;
 *     all UI/export wrappers must delegate here, never hardcode 0.0063/0.0126.
 *
 * AI AGENT NOTES:
 *   - All coordinates entering Turf calls must be [longitude, latitude]
 *     (EPSG:4326); never pass [lat, lng].
 *   - The FY2025 matrix applies the band rebate to monthly base rates before rounding.
 *   - Keep new valuation logic inside the temporal band structure; do not
 *     hardcode rate factors in callers.
 *   - Changing scoring weights in computeComparableRanking alters every
 *     comparable list rendered in the UI.
 * ============================================================
 */

// Modular @turf imports (tree-shaken): the same v7 functions the monolithic
// @turf/turf barrel re-exports, without the ~1MB barrel weight in vendor-turf.
// Call sites keep `turf.*` via this shim (zero call-site changes).
import { point } from '@turf/helpers';
import bbox from '@turf/bbox';
import bboxPolygon from '@turf/bbox-polygon';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import buffer from '@turf/buffer';
import centroid from '@turf/centroid';
import distance from '@turf/distance';
import kinks from '@turf/kinks';

const turf = {
  point,
  bbox,
  bboxPolygon,
  booleanPointInPolygon,
  buffer,
  centroid,
  distance,
  kinks,
};
import {
  SpatialValidationResult,
  isValidWgs84Coord,
  MunicipalValuationBand, 
  ValuationMatrixResult, 
  ComparablePropertySale, 
  LngLatTuple, 
  ProjectedXY,
  CmaFilterOptions,
  CmaCandidate,
  CmaAnalysisResult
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

export const COCT_POST_SAPOA_2026_27_FACTORS = {
  residential: 0.007010,
  commercial: 0.016910,
  residentialExemptionZar: 620_000,
  residentialExemptionCapZar: 8_000_000,
} as const;

const COCT_POST_SAPOA_2026_27_UNIFORM_BAND: MunicipalValuationBand = {
  id: '2026-post-sapoa-uniform',
  name: 'FY2026/27 Post-SAPOA Uniform Tariff',
  minValZar: 0,
  maxValZar: Infinity,
  tier: 'Uniform Post-SAPOA FY2026/27',
  residentialRateFactor: COCT_POST_SAPOA_2026_27_FACTORS.residential,
  commercialRateFactor: COCT_POST_SAPOA_2026_27_FACTORS.commercial,
  rebatePercent: 0,
  fixedWaterTariffZar: 0,
  fixedElectricityServiceZar: 0,
  fixedRefuseChargeZar: 0,
  description:
    'City of Cape Town FY2026/27 post-SAPOA uniform statutory tariff (R620,000 residential exemption up to R8,000,000 cap; zero band rebate).',
};

function mapPostSapoaRatesToMatrix(
  cleanValue: number,
  isCommercial: boolean
): ValuationMatrixResult {
  const rates = computeCoctRates({
    marketValueZar: cleanValue,
    category: isCommercial ? 'commercial' : 'residential',
    includeFixedUtilities: false,
  });

  const monthlyWaterBaseZar = ANNEXURE6_FIXED_UTILITIES_VERIFIED
    ? COCT_POST_SAPOA_2026_27_UNIFORM_BAND.fixedWaterTariffZar
    : 0;
  const monthlyElectricityBaseZar = ANNEXURE6_FIXED_UTILITIES_VERIFIED
    ? COCT_POST_SAPOA_2026_27_UNIFORM_BAND.fixedElectricityServiceZar
    : 0;
  const monthlyRefuseBaseZar = ANNEXURE6_FIXED_UTILITIES_VERIFIED
    ? COCT_POST_SAPOA_2026_27_UNIFORM_BAND.fixedRefuseChargeZar
    : 0;

  return {
    valuationZar: rates.marketValueZar,
    taxableValueZar: rates.rateableValueZar,
    exemptValueZar: rates.exemptValueZar,
    monthlyPropertyRatesZar: rates.monthlyRatesZar,
    monthlyWaterBaseZar,
    monthlyElectricityBaseZar,
    monthlyRefuseBaseZar,
    totalMonthlyUtilityEstimateZar: Math.round(
      rates.monthlyRatesZar +
        monthlyWaterBaseZar +
        monthlyElectricityBaseZar +
        monthlyRefuseBaseZar
    ),
    isCommercial,
    band: COCT_POST_SAPOA_2026_27_UNIFORM_BAND,
    freshnessTimestamp: new Date().toISOString(),
  };
}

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

export class SpatialComputationService {
  /**
   * Legacy CoCT rates compatibility entry point. Delegates active calculations
   * to `computeCoctRates()` (FY2026/27 post-SAPOA uniform factors) via
   * `computeValuationMatrix()` while preserving `ValuationMatrixResult`.
   *
   * @deprecated Use `computeCoctRates()` directly for FY2026/27 post-SAPOA rates.
   */
  static coctFY2025(valuationZar: number, zoning: string = 'Single Residential 1'): ValuationMatrixResult {
    return this.computeValuationMatrix(valuationZar, zoning);
  }

  /**
   * Canonical monthly property rates for callers that already know the
   * rating category (no zoning string required). Never hardcode factors.
   */
  static coctMonthlyRates(valuationZar: number, isCommercial: boolean = false): number {
    return this.coctFY2025(
      valuationZar,
      isCommercial ? 'General Business GB1' : 'Single Residential 1'
    ).monthlyPropertyRatesZar;
  }

  /**
   * Resolves municipal property valuation logic. Default calls delegate active
   * rate calculations to `computeCoctRates()` (FY2026/27 post-SAPOA uniform factors);
   * explicit historical FY2024/FY2025 `assessmentDate` calls use temporal bands
   * with residential-only rebates and fail-closed Annexure 6 utility gating.
   *
   * @deprecated Use `computeCoctRates()` directly for FY2026/27 post-SAPOA rates.
   */
  static calculateValuation(propertyData: any, assessmentDate?: Date): ValuationMatrixResult {
    const rawValuation = Number(propertyData.valuation || propertyData.official_valuation_zar || propertyData.valuation_amount || 0);
    const valuation = Number.isFinite(rawValuation) ? Math.max(0, rawValuation) : 0;
    const zoning = String(propertyData.zoning || propertyData.primary_zoning || propertyData.zoningCode || 'SR1').toUpperCase().trim();

    const isCommercial =
      /(?:^|[\s\-_/])(GB|MU|GI|LB|CI|IN|BUS|COM|IND)(?:[\d\s\-_/]|$)|\bINDUSTRIAL\b|\bCOMMERCIAL\b|\bBUSINESS\b/i.test(zoning) &&
      !/\bSINGLE RESIDENTIAL\b/i.test(zoning);

    // Determine explicit historical fiscal year only when assessmentDate is supplied
    let historicalFiscalYear: '2024' | '2025' | null = null;
    if (assessmentDate && !isNaN(assessmentDate.getTime())) {
      const year = assessmentDate.getFullYear();
      const month = assessmentDate.getMonth(); // 0 is January
      // CoCT Fiscal Year starts July 1st (Months 6-11 map to year+1)
      const resolvedYear = month < 6 ? String(year) : String(year + 1);
      if (resolvedYear === '2024' || resolvedYear === '2025') {
        historicalFiscalYear = resolvedYear;
      }
    }

    if (!historicalFiscalYear) {
      return mapPostSapoaRatesToMatrix(valuation, isCommercial);
    }

    const bands = COCT_TEMPORAL_VALUATION_BANDS[historicalFiscalYear];

    let selectedBand = bands[0];
    for (const b of bands) {
      if (valuation >= b.minValZar && valuation <= b.maxValZar) {
        selectedBand = b;
        break;
      }
    }

    const rateFactor = isCommercial ? selectedBand.commercialRateFactor : selectedBand.residentialRateFactor;

    // Apply baseline statutory rebate deductions (residential only)
    const rebatePercent = !isCommercial ? (Number(selectedBand.rebatePercent) || 0) : 0;
    const rebateAmount = !isCommercial ? valuation * (rebatePercent / 100) : 0;
    const taxableValuation = Math.max(0, valuation - rebateAmount);

    // Statutory calculation of base rates
    const monthlyPropertyRatesZar = Math.round((taxableValuation * rateFactor) / 12);

    const monthlyWaterBaseZar = ANNEXURE6_FIXED_UTILITIES_VERIFIED
      ? (Number(selectedBand.fixedWaterTariffZar) || 0)
      : 0;
    const monthlyElectricityBaseZar = ANNEXURE6_FIXED_UTILITIES_VERIFIED
      ? (Number(selectedBand.fixedElectricityServiceZar) || 0)
      : 0;
    const monthlyRefuseBaseZar = ANNEXURE6_FIXED_UTILITIES_VERIFIED
      ? (Number(selectedBand.fixedRefuseChargeZar) || 0)
      : 0;

    const totalMonthlyUtilityEstimateZar = Math.round(
      monthlyPropertyRatesZar + monthlyWaterBaseZar + monthlyElectricityBaseZar + monthlyRefuseBaseZar
    );

    return {
      valuationZar: valuation,
      taxableValueZar: taxableValuation,
      exemptValueZar: rebateAmount,
      monthlyPropertyRatesZar,
      monthlyWaterBaseZar,
      monthlyElectricityBaseZar,
      monthlyRefuseBaseZar,
      totalMonthlyUtilityEstimateZar,
      isCommercial,
      band: selectedBand,
      freshnessTimestamp: new Date().toISOString()
    };
  }

  /**
   * Transforms a standard latitude & longitude (WGS84 EPSG:4326) coordinate pair
   * into a projected Spherical Mercator planar (EPSG:3857) XY projection in meters.
   */
  static toEPSG3857(lng: number, lat: number): ProjectedXY {
    if (lng < -180 || lng > 180 || lat < -85.0511 || lat > 85.0511) {
      throw new Error(`Coordinates [Lng: ${lng}, Lat: ${lat}] fall outside valid projection boundaries.`);
    }
    const x = (lng * 20037508.34) / 180;
    let y = Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / (Math.PI / 180);
    y = (y * 20037508.34) / 180;
    return [x, y];
  }

  /**
   * Projects a Spherical Mercator coordinate pair in meters (EPSG:3857 coordinates) 
   * back to geographic latitude & longitude ellipsoid parameters (WGS84 EPSG:4326).
   */
  static toEPSG4326(x: number, y: number): LngLatTuple {
    const lng = (x * 180) / 20037508.34;
    let lat = (y * 180) / 20037508.34;
    lat = (360 / Math.PI) * Math.atan(Math.exp((lat * Math.PI) / 180)) - 90;
    return [lng, lat];
  }

  /**
   * Conducts full spatial geometric validity assertions on input CAD geometries using Turf.js.
   * Asserts self-intersection errors, null values, bounding dimensions, and ring complexity.
   */
  static validateGeometry(geometry: any): SpatialValidationResult {
    if (!geometry) {
      return {
        isValid: false,
        errorReason: 'Geometry payload is null or undefined.',
        geometryType: null,
        coordinateCount: 0,
        hasSelfIntersection: false,
        boundingBox: null
      };
    }

    try {
      // Structure checks
      if (typeof geometry !== 'object' || !geometry.type) {
        return {
          isValid: false,
          errorReason: 'Malformed geometry object structure. Missing type selector.',
          geometryType: null,
          coordinateCount: 0,
          hasSelfIntersection: false,
          boundingBox: null
        };
      }

      const geomType = geometry.type;

      // EPSG:4326 range + ring topology gate (AGENTS.md §3). Turf tolerates
      // out-of-range positions and unclosed rings, so reject them here first.
      const isPosition = (p: any): boolean =>
        Array.isArray(p) &&
        p.length >= 2 &&
        isValidWgs84Coord([p[0], p[1]] as [number, number]) &&
        !(p[0] === 0 && p[1] === 0);

      const isRing = (ring: any): boolean =>
        Array.isArray(ring) &&
        ring.length >= 4 &&
        ring.every(isPosition) &&
        ring[0][0] === ring[ring.length - 1][0] &&
        ring[0][1] === ring[ring.length - 1][1];

      const invalidGeometry = (errorReason: string) => ({
        isValid: false,
        errorReason,
        geometryType: geomType,
        coordinateCount: 0,
        hasSelfIntersection: false,
        boundingBox: null,
      });

      if (geomType === 'Point') {
        if (!isPosition(geometry.coordinates)) {
          return invalidGeometry('Point must be a finite WGS84 [longitude, latitude] outside Null Island.');
        }
      } else if (geomType === 'Polygon') {
        const rings = geometry.coordinates;
        if (!Array.isArray(rings) || rings.length === 0 || !rings.every(isRing)) {
          return invalidGeometry('Polygon rings must contain >= 4 closed WGS84 [longitude, latitude] positions.');
        }
      } else if (geomType === 'MultiPolygon') {
        const polygons = geometry.coordinates;
        if (
          !Array.isArray(polygons) ||
          polygons.length === 0 ||
          !polygons.every((poly: any) => Array.isArray(poly) && poly.length > 0 && poly.every(isRing))
        ) {
          return invalidGeometry('MultiPolygon members must contain closed WGS84 rings of >= 4 positions.');
        }
      } else {
        return invalidGeometry(`Unsupported geometry type: ${String(geomType)}.`);
      }
      
      // Coordinate count checks
      let coordinateCount = 0;
      if (geomType === 'Point' && Array.isArray(geometry.coordinates)) {
        coordinateCount = 1;
      } else if (geomType === 'Polygon' && Array.isArray(geometry.coordinates)) {
        coordinateCount = geometry.coordinates.reduce((acc: number, ring: any[]) => acc + (Array.isArray(ring) ? ring.length : 0), 0);
      } else if (geomType === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
        coordinateCount = geometry.coordinates.reduce((acc: number, poly: any[][]) => {
          return acc + (Array.isArray(poly) ? poly.reduce((accSub, ring) => accSub + (Array.isArray(ring) ? ring.length : 0), 0) : 0);
        }, 0);
      }

      if (coordinateCount === 0) {
        return {
          isValid: false,
          errorReason: 'No coordinates found down rendering hierarchy.',
          geometryType: geomType,
          coordinateCount: 0,
          hasSelfIntersection: false,
          boundingBox: null
        };
      }

      // Check self-intersection for complex polygons using turf.kinks
      let hasSelfIntersection = false;
      if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
        try {
          const kinksResult = turf.kinks(geometry);
          if (kinksResult && kinksResult.features && kinksResult.features.length > 0) {
            hasSelfIntersection = true;
          }
        } catch (e: any) {
          // If kinks function crashes due to corrupted loops
          return {
            isValid: false,
            errorReason: `Turbulence in Turf.kinks evaluation: ${e.message}`,
            geometryType: geomType,
            coordinateCount,
            hasSelfIntersection: true,
            boundingBox: null
          };
        }
      }

      // Compute bounding box
      let boundingBox: [number, number, number, number] | null = null;
      try {
        const bbox = turf.bbox(geometry);
        if (bbox && bbox.length === 4) {
          boundingBox = [bbox[0], bbox[1], bbox[2], bbox[3]];
        }
      } catch (err: any) {
        console.warn('Bounding box computation had minor errors:', err);
      }

      if (hasSelfIntersection) {
        return {
          isValid: false,
          errorReason: 'Cadastral geometry has severe self-intersections (coordinates cross).',
          geometryType: geomType,
          coordinateCount,
          hasSelfIntersection: true,
          boundingBox
        };
      }

      return {
        isValid: true,
        errorReason: null,
        geometryType: geomType,
        coordinateCount,
        hasSelfIntersection: false,
        boundingBox
      };
    } catch (err: any) {
      return {
        isValid: false,
        errorReason: `Unexpected error during parsing: ${err.message}`,
        geometryType: null,
        coordinateCount: 0,
        hasSelfIntersection: false,
        boundingBox: null
      };
    }
  }

  /**
   * Formulates a standard municipal utility rates matrix from nominal OFC_VAL parameters.
   * Default calls delegate active rate computation to `computeCoctRates()` using
   * `COCT_POST_SAPOA_2026_27_FACTORS`; explicit historical FY2024/FY2025 calls use
   * temporal valuation bands with residential-only rebates and Annexure 6 utility gating.
   *
   * @deprecated Use `computeCoctRates()` directly for FY2026/27 post-SAPOA rates.
   */
  static computeValuationMatrix(
    valuation: number,
    zoning: string = 'Single Residential 1',
    targetDateOrYear?: string | Date | number
  ): ValuationMatrixResult {
    const rawValuation = Number(valuation);
    const cleanValue = Number.isFinite(rawValuation) ? Math.max(0, rawValuation) : 0;
    // P0 TRUST: commercial when description keywords OR code prefixes match
    // AGENTS.md §5 (GB1, MU, SR2-Commercial). Token-prefix avoids 'IN' substring
    // false-positives in e.g. 'Single Residential'.
    const zoningUpper = String(zoning || '').toUpperCase().trim();
    const zoningLower = String(zoning || '').toLowerCase();
    const codeToken = zoningUpper.split(/[\s-]+/)[0] || '';
    const isCommercial = zoning ? (
      zoningLower.includes('business') ||
      zoningLower.includes('mixed') ||
      zoningLower.includes('commercial') ||
      zoningLower.includes('industrial') ||
      codeToken.startsWith('GB') ||
      codeToken.startsWith('MU') ||
      codeToken.startsWith('GI') ||
      codeToken.startsWith('CO') ||
      codeToken.startsWith('IN')
    ) : false;

    // Resolve explicit historical fiscal year ('2024' | '2025') only when requested.
    // Default / FY2026+ calls delegate to computeCoctRates() (FY2026/27 post-SAPOA).
    let historicalFiscalYear: '2024' | '2025' | null = null;
    if (targetDateOrYear !== undefined && targetDateOrYear !== null) {
      if (typeof targetDateOrYear === 'number' || typeof targetDateOrYear === 'string') {
        const yearStr = String(targetDateOrYear).trim();
        if (yearStr === '2024' || yearStr === '2025') {
          historicalFiscalYear = yearStr;
        } else {
          const matchedYear = yearStr.match(/\d{4}/);
          if (matchedYear && (matchedYear[0] === '2024' || matchedYear[0] === '2025')) {
            historicalFiscalYear = matchedYear[0];
          }
        }
      } else if (targetDateOrYear instanceof Date && !isNaN(targetDateOrYear.getTime())) {
        const year = targetDateOrYear.getFullYear();
        const month = targetDateOrYear.getMonth(); // 0-indexed (June is 5, July is 6)
        // Municipal tariff cycles drop on July 1st
        const resolvedYear = month >= 6 ? year : year - 1;
        const resolvedYearStr = String(resolvedYear);
        if (resolvedYearStr === '2024' || resolvedYearStr === '2025') {
          historicalFiscalYear = resolvedYearStr;
        }
      }
    }

    if (!historicalFiscalYear) {
      return mapPostSapoaRatesToMatrix(cleanValue, isCommercial);
    }

    const bands = COCT_TEMPORAL_VALUATION_BANDS[historicalFiscalYear];

    // Locate matching historical band
    const band = bands.find(b => cleanValue >= b.minValZar && cleanValue <= b.maxValZar) || 
                 bands[bands.length - 1];

    // Compute historical rates (first R300k exempt for standard residential; rebates residential-only)
    const exemptValue = isCommercial ? 0 : Math.min(cleanValue, 300000);
    const taxableValue = Math.max(0, cleanValue - exemptValue);
    const factor = Number(isCommercial ? band.commercialRateFactor : band.residentialRateFactor) || 0;

    const annualRates = taxableValue * factor;
    // Apply dynamic indigent support or standard threshold rebate (residential only)
    const baseMonthlyRatesTemp = annualRates / 12;
    const rebatePercent = !isCommercial ? (Number(band.rebatePercent) || 0) : 0;
    const monthlyPropertyRates = Math.max(0, baseMonthlyRatesTemp * (1 - rebatePercent / 100));

    // Gate value-linked fixed utilities behind primary Annexure 6 verification flag
    const monthlyWaterBase = ANNEXURE6_FIXED_UTILITIES_VERIFIED
      ? (Number(band.fixedWaterTariffZar) || 0)
      : 0;
    const monthlyElectricityBase = ANNEXURE6_FIXED_UTILITIES_VERIFIED
      ? (Number(band.fixedElectricityServiceZar) || 0)
      : 0;
    const monthlyRefuseBase = ANNEXURE6_FIXED_UTILITIES_VERIFIED
      ? (Number(band.fixedRefuseChargeZar) || 0)
      : 0;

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
   * Multi-Factor Ranking Logic for property comparables.
   * Rates potential matches out of 100 on absolute zoning similarity, size, and geographic proximity.
   */
  static computeComparableRanking(
    anchor: { 
      lng: number; 
      lat: number; 
      zoning: string; 
      areaSqm: number; 
      valuationZar: number | null;
    },
    candidates: Array<{
      id: string;
      erfNumber: string;
      address: string;
      zoning: string;
      areaSqm: number;
      valuationZar: number | null;
      lng: number;
      lat: number;
    }>
  ): ComparablePropertySale[] {
    const anchorPoint = turf.point([anchor.lng, anchor.lat]);
    const cleanAnchorVal = anchor.valuationZar || 3500000; // sensible mean placeholder to calibrate the metric if anchor is empty
    const anchorZoningCategory = anchor.zoning.split(' ')[0];
    const anchorZoningPrefix = anchorZoningCategory.toUpperCase();
    const anchorZoningLower = anchor.zoning.toLowerCase();
    const anchorAreaSqm = anchor.areaSqm > 0 ? anchor.areaSqm : 1;

    return candidates.map(cand => {
      const candPoint = turf.point([cand.lng, cand.lat]);
      const distanceMeters = Math.round(turf.distance(anchorPoint, candPoint, { units: 'meters' }));
      
      // Geodesic validity assertions
      if (isNaN(distanceMeters)) {
        throw new Error(`Turf distance calculation returned NaN for comparable ERF ${cand.erfNumber}.`);
      }

      // 1. Zoning Similarity (30 max)
      let zoningScore = 5;
      const candZoningLower = cand.zoning.toLowerCase();
      const isZoningExactMatch = candZoningLower === anchorZoningLower;
      const candZoningCategory = cand.zoning.split(' ')[0];
      
      if (isZoningExactMatch) {
        zoningScore = 30;
      } else {
        const candZoningPrefix = candZoningCategory.toUpperCase();
        if (candZoningPrefix === anchorZoningPrefix) {
          zoningScore = 18; // same zoning family (e.g. SR/Single residential or MU/Mixed Use)
        }
      }

      // 2. Area Similarity Delta (25 max)
      const areaPctDelta = Math.abs(1 - cand.areaSqm / anchorAreaSqm) * 100;
      let areaScore = 2;
      if (areaPctDelta <= 10) areaScore = 25;
      else if (areaPctDelta <= 25) areaScore = 17;
      else if (areaPctDelta <= 50) areaScore = 10;

      // 3. Valuation Consistency Delta (25 max)
      let valuationScore: number;
      let valPctDelta: number | null = null;
      
      if (cand.valuationZar !== null && anchor.valuationZar !== null) {
        valPctDelta = Math.abs(1 - cand.valuationZar / anchor.valuationZar) * 100;
        if (valPctDelta <= 15) valuationScore = 25;
        else if (valPctDelta <= 30) valuationScore = 18;
        else if (valPctDelta <= 50) valuationScore = 9;
        else valuationScore = 1;
      } else {
        // Missing property valuation records are treated gracefully:
        // Give 12 points (neutral/average) as fallback so they are not rejected outright
        valuationScore = 12;
      }

      // 4. Geographic Proximity sub-score (20 max)
      let proximityScore = 0;
      if (distanceMeters <= 200) proximityScore = 20;
      else if (distanceMeters <= 500) proximityScore = 15;
      else if (distanceMeters <= 800) proximityScore = 8;
      else if (distanceMeters <= 1000) proximityScore = 4;

      const totalScore = Math.min(100, zoningScore + areaScore + valuationScore + proximityScore);

      return {
        id: cand.id,
        erfNumber: cand.erfNumber,
        address: cand.address,
        zoning: cand.zoning,
        zoningCategory: candZoningCategory,
        areaSqm: cand.areaSqm,
        valuationZar: cand.valuationZar,
        geomEPSG4326: candPoint,
        distanceMeters,
        score: totalScore,
        scoreBreakdown: {
          zoningSimilarity: zoningScore,
          areaProximity: areaScore,
          valuationProximity: valuationScore,
          geographicProximity: proximityScore
        },
        metrics: {
          areaDeltaPercent: parseFloat(areaPctDelta.toFixed(1)),
          valuationVariancePercent: valPctDelta !== null ? parseFloat(valPctDelta.toFixed(1)) : null,
          isZoningExactMatch
        }
      };
    });
  }

  /**
   * Filters candidate comparable sales by search radius, zoning strictness, and sale recency,
   * returning the filtered subset along with benchmark price/m² and valuation variance stats.
   */
  static filterComparableSales<T extends CmaCandidate>(
    candidates: T[],
    options: CmaFilterOptions,
    subject?: { areaSqm: number; valuationZar: number }
  ): CmaAnalysisResult<T> {
    const { radiusKm = 2.0, strictZoning = false, maxMonths = 24 } = options;
    const filtered = candidates.filter(comp => {
      if (typeof comp.distanceKm === 'number' && comp.distanceKm > radiusKm) return false;
      if (strictZoning && !comp.zoningMatch) return false;
      if (typeof comp.monthsAgo === 'number' && comp.monthsAgo > maxMonths) return false;
      return true;
    });

    filtered.sort((a, b) => (b.score || 0) - (a.score || 0));

    const avgPricePerM2 = filtered.length > 0
      ? Math.round(filtered.reduce((acc, c) => acc + (c.pricePerM2 || 0), 0) / filtered.length)
      : 0;

    const baseArea = subject?.areaSqm && subject.areaSqm > 0 ? subject.areaSqm : 1;
    const baseVal = subject?.valuationZar && subject.valuationZar > 0 ? subject.valuationZar : 0;
    const subjectPricePerM2 = Math.round(baseVal / baseArea);
    const valuationVariancePercent = subjectPricePerM2 > 0
      ? Math.round(((avgPricePerM2 - subjectPricePerM2) / subjectPricePerM2) * 100)
      : 0;

    return {
      filtered,
      avgPricePerM2,
      subjectPricePerM2,
      valuationVariancePercent,
      sampleSize: filtered.length
    };
  }

  /**
   * Calculates a geographic buffer polygon of the specified radius around a target point, in EPSG:4326.
   * Handles error checks for null-island (0,0) or invalid latitude/longitude inputs.
   */
  static calculateBuffer(
    center: { lat: number; lng: number } | [number, number],
    radiusKm: number = 1
  ): any {
    let lng = 0;
    let lat = 0;

    if (Array.isArray(center)) {
      lng = center[0];
      lat = center[1];
    } else if (center && typeof center === 'object') {
      lng = center.lng;
      lat = center.lat;
    }

    // Grounding check for null-island or extreme invalid coordinates
    if (isNaN(lng) || isNaN(lat)) {
      throw new Error("Invalid coordinate input. Coordinates are not numbers.");
    }
    if (lng === 0 && lat === 0) {
      throw new Error("Target is set on Null Island [0,0]. Spatial calculation rejected.");
    }
    if (Math.abs(lng) > 180 || Math.abs(lat) > 90) {
      throw new Error(`Coordinates [Lng: ${lng}, Lat: ${lat}] violate geographic ranges.`);
    }

    const point = turf.point([lng, lat]);
    return turf.buffer(point, radiusKm, { units: 'kilometers' });
  }

  /**
   * Ranks an array of comparable properties against a focus parcel using a multi-factor weighting model.
   */
  static rankComparables(parcel: any, list: any[]): any[] {
    if (!parcel || !list || list.length === 0) return [];

    let anchorLng = 18.4241;
    let anchorLat = -33.9249;

    // Resolve anchor coordinate safely
    if (parcel.geometry) {
      try {
        const centroid = turf.centroid(parcel);
        anchorLng = centroid.geometry.coordinates[0];
        anchorLat = centroid.geometry.coordinates[1];
      } catch (e) {
        console.warn("Could not compute centroid for anchor parcel, using default properties coordinates.", e);
      }
    } else if (parcel.properties?.lng && parcel.properties?.lat) {
      anchorLng = parcel.properties.lng;
      anchorLat = parcel.properties.lat;
    } else if (parcel.properties?.longitude && parcel.properties?.latitude) {
      anchorLng = parcel.properties.longitude;
      anchorLat = parcel.properties.latitude;
    }

    const anchorInput = {
      lng: anchorLng,
      lat: anchorLat,
      zoning: parcel.properties?.ZONING || parcel.properties?.zoning || 'Single Residential 1',
      areaSqm: parcel.properties?.SHAPE_Area || parcel.properties?.areaSqm || 500,
      valuationZar: parcel.properties?.OFC_VAL || parcel.properties?.OFFICIAL_VALUE || parcel.properties?.OFFICIAL_VAL || null
    };

    const formattedCandidates = list.map((item, idx) => {
      const itemLng = item.lng || item.longitude || (item.geometry?.coordinates ? item.geometry.coordinates[0] : 18.42);
      const itemLat = item.lat || item.latitude || (item.geometry?.coordinates ? item.geometry.coordinates[1] : -33.92);

      return {
        id: item.id || `comp-${idx}`,
        erfNumber: item.erfNumber || item.properties?.ERF_NO || `ERF-${Math.floor(Math.random() * 9000 + 1000)}`,
        address: item.address || item.properties?.SUBURB || "Cape Town Area",
        zoning: item.zoning || item.properties?.ZONING || "Single Residential 1",
        areaSqm: item.areaSqm || item.properties?.SHAPE_Area || 450,
        valuationZar: item.valuationZar !== undefined ? item.valuationZar : (item.properties?.OFC_VAL || item.properties?.OFFICIAL_VALUE || null),
        lng: itemLng,
        lat: itemLat
      };
    });

    return this.computeComparableRanking(anchorInput, formattedCandidates);
  }

  /**
   * Sanitizes SAPS crime incident streams by filtering out null or [0,0] coordinates,
   * then performs a spatial join to SAPS Police Station Precinct polygons.
   * Calculates the bounding box centroid of each precinct and assigns aggregated crime
   * metrics to that centroid.
   */
  static processSapsCrimeData(
    incidents: any,
    precincts: any
  ): any {
    if (!incidents || !incidents.features || !precincts || !precincts.features) {
      return { type: 'FeatureCollection', features: [] };
    }

    // 1. Sanitize incidents: remove null geometries and [0,0] null island points
    const validIncidents = incidents.features.filter((f: any) => {
      if (!f.geometry || !f.geometry.coordinates) return false;
      const [lng, lat] = f.geometry.coordinates;
      if (lng === 0 && lat === 0) return false;
      if (isNaN(lng) || isNaN(lat)) return false;
      return true;
    });

    // 2. Process precincts
    const joinedFeatures = precincts.features.map((precinct: any) => {
      // Compute bounding box centroid for the precinct polygon
      const bbox = turf.bbox(precinct);
      const [minX, minY, maxX, maxY] = bbox;
      const bboxPolygon = turf.bboxPolygon(bbox);
      const centroid = turf.centroid(bboxPolygon);
      
      // PERF OPTIMIZATION (⚡ Bolt): Relational spatial join with O(1) BBox pre-filtering.
      // Pre-filter candidate points using numerical bounding box checks before invoking
      // expensive turf.booleanPointInPolygon ray-casting operations on complex precinct rings.
      const incidentsInPrecinct = validIncidents.filter((incident: any) => {
        const coords = incident.geometry?.coordinates;
        if (coords && Array.isArray(coords)) {
          const lng = coords[0];
          const lat = coords[1];
          if (lng < minX || lng > maxX || lat < minY || lat > maxY) {
            return false;
          }
        }
        try {
          return turf.booleanPointInPolygon(incident.geometry, precinct.geometry);
        } catch (e) {
          return false;
        }
      });
      
      const incidentCount = incidentsInPrecinct.length;

      // Assign risk score badge (High/Mod/Low) based on incident counts
      let riskBadge = 'Low';
      if (incidentCount > 50) {
        riskBadge = 'High';
      } else if (incidentCount > 20) {
        riskBadge = 'Moderate';
      }

      // Return a new point feature at the precinct centroid with aggregated metrics
      return {
        type: 'Feature',
        geometry: centroid.geometry,
        properties: {
          ...precinct.properties,
          precinctName: precinct.properties?.name || precinct.properties?.STATION || 'Unknown Precinct',
          totalIncidents: incidentCount,
          riskBadge: riskBadge
        }
      };
    });

    return {
      type: 'FeatureCollection',
      features: joinedFeatures
    };
  }
}

/**
 * @deprecated Use `computeCoctRates()` directly for FY2026/27 post-SAPOA rates.
 */
export const coctFY2025 = (valuationZar: number, zoning: string = 'Single Residential 1') =>
  SpatialComputationService.coctFY2025(valuationZar, zoning);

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
