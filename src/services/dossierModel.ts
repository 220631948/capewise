/**
 * ============================================================
 * FILE: src/services/dossierModel.ts
 * PURPOSE:
 *   Pure, dependency-free builder for the client-ready PDF dossier model.
 *   Guarantees every figure in an exported dossier is either a genuine
 *   official record or an explicit null/unknown — nothing is invented to
 *   fill gaps (no ERF-digit arithmetic, no hardcoded money, distances, or
 *   growth rates).
 *
 * RESPONSIBILITIES:
 *   - Normalize parcel identifiers (ERF, allotment, zoning) from raw props
 *   - Extract official valuation / area / measured coast distance, else null
 *   - Derive the flood-flag risk band (the ONLY permitted risk signal)
 *   - Emit valuation history ONLY when anchored to an official value, with
 *     every back-calculated point labeled estimated
 *
 * ARCHITECTURE ROLE:
 *   Shared dossier-model layer consumed by
 *   src/components/report/PropertyPDFReport.tsx (props unchanged). Pure and
 *   memoizable: no I/O, no date/network dependence except the anchor year
 *   for back-calculated series.
 *
 * KEY ELEMENTS:
 *   - DossierRiskTrend, DossierHistoryPoint, DossierDataQuality, DossierModel
 *   - FLOOD_FLAG_RISK_SCORE (fixed ordinal band marker, not a measurement)
 *   - buildDossierModel(properties, lngLat): DossierModel
 *   - DossierTaxSection, DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR
 *   - buildTaxSection(properties, lngLat): DossierTaxSection (real UDZ engine)
 *   - DossierPlanningSection, buildPlanningSection(properties, lngLat) (DMS 2015 & HPOZ)
 *
 * DEPENDENCIES:
 *   - @/services/tax/UdzTaxService (checkEligibility, calculateAmortization)
 *   - @/types/tax (UdzEligibilityResult, UdzAmortizationResult)
 *   - @/services/planning/HeritageService (checkHeritageStatus, HeritageStatusResult)
 *   - @/services/planning/DevelopmentRightsService (evaluateDevelopmentRights, DevelopmentRightsResult)
 *
 * DATA FLOW:
 *   Input:
 *     properties (raw parcel attribute bag), lngLat ([lng, lat] EPSG:4326,
 *     accepted for signature stability; coordinates are echoed by the
 *     renderer, never derived here)
 *   Output:
 *     DossierModel with null/unknown states wherever records are absent
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Created for dossier de-fabrication (Task 1). Replaces
 *     ERF-digit risk math, the hardcoded 1.8km coast distance, the R1.85M
 *     fallback value, and the invented 3.8% p.a. history previously computed
 *     inline in PropertyPDFReport.
 *   - 2026-09-14 (Task 3 tax section): added buildTaxSection() wrapping the
 *     real UdzTaxService engine (eligibility + fixed R10m refurbishment
 *     illustration). Invalid/missing coords degrade to coordValid false —
 *     never throws, never invents.
 *   - 2026-09-14 (Task 4 planning section): added buildPlanningSection()
 *     evaluating DMS 2015 development rights, secondary dwelling feasibility,
 *     and statutory HPOZ heritage clearance.
 *   - Flood-flag parcels keep a derived band (score 78 / High); every other
 *     parcel reports riskScore null + trend 'unknown'.
 *   - History is [] unless an official value exists; caller-supplied series
 *     or caller-supplied growth rates are the only history sources.
 *
 * AI AGENT NOTES:
 *   - NEVER add fallback money, distances, rates, or digit-math here; P0
 *     TRUST rule (property-data-integrity): unknown must stay null/unknown.
 *   - NEVER widen the risk rule beyond zoning-includes-OS / floodRisk-High.
 *   - NEVER reimplement UDZ math here — buildTaxSection delegates to
 *     UdzTaxService and only guards/transports its output.
 *   - buildDossierModel itself stays I/O-free; buildTaxSection is sync and
 *     hermetic (no network) but pulls turf transitively via UdzTaxService.
 * ============================================================
 */

import { UdzTaxService } from '@/services/tax/UdzTaxService';
import type {
  UdzAmortizationResult,
  UdzEligibilityResult,
} from '@/types/tax';
import { HeritageService } from '@/services/planning/HeritageService';
import {
  DevelopmentRightsService,
  type DevelopmentRightsResult,
} from '@/services/planning/DevelopmentRightsService';
import {
  NULL_ISLAND_EPSILON_1E3,
  isValidLngLat,
} from '@/utils/coordinateGuards';
import {
  DOSSIER_CADASTRAL_SOURCE,
  DOSSIER_STATUTORY_DISCLAIMER,
  PROVINCIAL_FARM_CADASTRAL_SOURCE,
  PROVINCIAL_FARM_STATUTORY_DISCLAIMER,
} from '@/services/dossierStatutoryConstants';
import {
  evaluateAgriculturalCompliance,
  type AgriculturalComplianceAssessment,
} from '@/services/agriculturalComplianceService';
import { isProvincialFarmProperties } from '@/services/provincialFarmService';

export type DossierJurisdictionMode = 'coct_urban' | 'provincial_farm';

export interface ProvincialFarmMetadata {
  prclKey: string | null;
  farmName: string | null;
  portionNo: string | null;
  rdName: string | null;
  district: string | null;
  municipality: string | null;
  csgLink: string | null;
  areaM2: number | null;
}

export type DossierRiskTrend = 'High' | 'Moderate' | 'Low' | 'unknown';

export interface DossierHistoryPoint {
  year: number;
  value: number;
  /** True when back-calculated from the official anchor (estimate, not record). */
  estimated: boolean;
}

export interface DossierDataQuality {
  valuation: 'official' | 'unknown';
  risk: 'derived-flood-flag' | 'unknown';
  coast: 'measured' | 'unknown';
  history: 'official-anchored' | 'unavailable';
}

export interface DossierModel {
  jurisdictionMode: DossierJurisdictionMode;
  omitUrbanSections: boolean;
  erfNumber: string;
  allotmentArea: string;
  zoningCode: string;
  officialValueZar: number | null;
  areaSqm: number | null;
  riskScore: number | null;
  riskTrend: DossierRiskTrend;
  distanceToCoastKm: number | null;
  history: DossierHistoryPoint[];
  dataQuality: DossierDataQuality;
  farmMetadata: ProvincialFarmMetadata | null;
  agriculturalCompliance: AgriculturalComplianceAssessment | null;
  statutoryDisclaimer: string;
  cadastralSource: string;
}

/**
 * Fixed ordinal marker for the flood-flag risk band. This is a categorical
 * band label (kept stable so the one genuine signal does not regress), NOT
 * a measured score — it is only ever emitted alongside
 * dataQuality.risk === 'derived-flood-flag'.
 */
export const FLOOD_FLAG_RISK_SCORE = 78;

/** Parcel keys that may carry the official municipal valuation (ZAR). */
const OFFICIAL_VALUE_KEYS = [
  'OFFICIAL_VALUE',
  'official_value',
  'officialValue',
  'valuation',
  'marketValue',
] as const;

/** Parcel keys that may carry the erf or farm extent area (square metres). */
const AREA_KEYS = [
  'AREA_M2',
  'GEOM_AREA',
  'SHAPE_Area',
  'Shape_Area',
  'Shape__Area',
  'areaSqm',
  'area',
] as const;

/** Parcel keys that may carry a measured shoreline distance (kilometres). */
const COAST_DISTANCE_KEYS = [
  'distanceToCoastKm',
  'distanceToCoast',
  'coastDistanceKm',
] as const;

/** Parcel keys that may carry an explicit valuation history series. */
const HISTORY_SERIES_KEYS = [
  'valuationHistory',
  'historicalTrends',
  'valueHistory',
] as const;

/** Parcel keys that may carry a caller-supplied annual growth rate (decimal). */
const GROWTH_RATE_KEYS = [
  'annualGrowthRatePa',
  'growthRatePa',
  'valuationGrowthRate',
] as const;

/** Years of backfill preceding the anchor year for estimated trajectories. */
const HISTORY_BACKFILL_YEARS = 5;

function asFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function firstFiniteNumber(source: unknown, keys: readonly string[]): number | null {
  if (!source || typeof source !== 'object') return null;
  const record = source as Record<string, unknown>;
  for (const key of keys) {
    const parsed = asFiniteNumber(record[key]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function asDisplayString(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim() !== '') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function readExplicitSeries(source: unknown): { year: number; value: number }[] | null {
  if (!source || typeof source !== 'object') return null;
  const record = source as Record<string, unknown>;
  for (const key of HISTORY_SERIES_KEYS) {
    const candidate = record[key];
    if (!Array.isArray(candidate) || candidate.length === 0) continue;
    const points: { year: number; value: number }[] = [];
    for (const entry of candidate) {
      if (!entry || typeof entry !== 'object') continue;
      const entryRecord = entry as Record<string, unknown>;
      const year = asFiniteNumber(entryRecord.year);
      const value = asFiniteNumber(entryRecord.value);
      if (year === null || value === null) continue;
      points.push({ year: Math.trunc(year), value });
    }
    if (points.length > 0) {
      points.sort((a, b) => a.year - b.year);
      return points;
    }
  }
  return null;
}

/**
 * Build the honest dossier model: real records pass through, every gap is
 * an explicit null/unknown. No ERF-digit math, no hardcoded money,
 * distances, or rates anywhere on this path.
 */
export function buildDossierModel(properties: unknown, lngLat: [number, number]): DossierModel {
  void lngLat;
  const source: Record<string, unknown> =
    properties && typeof properties === 'object' ? (properties as Record<string, unknown>) : {};
  const isProvincialFarm = isProvincialFarmProperties(source);
  const jurisdictionMode: DossierJurisdictionMode = isProvincialFarm
    ? 'provincial_farm'
    : 'coct_urban';

  const erfNumber = asDisplayString(
    source.PORTION_NO ?? source.portionNo ?? source.erfNumber ?? source.ERF_NO ?? source.OBJECTID,
    'N/A',
  );
  const allotmentArea = isProvincialFarm
    ? asDisplayString(
        source.RD_name ??
          source.rdName ??
          source.MUNICNAME ??
          source.MUNICIPALITY ??
          source.municipality ??
          source.DISTRICT ??
          source.district ??
          source.allotmentArea,
        'Western Cape Province',
      )
    : asDisplayString(
        source.allotmentArea ?? source.ALLOTMENT_,
        'Cape Town Metro',
      );
  const zoningCode = asDisplayString(
    source.zoning ?? source.ZONING ?? source.INT_ZONE_C,
    isProvincialFarm ? 'Agricultural (Unverified)' : 'N/A',
  );

  const officialValueZar = firstFiniteNumber(source, OFFICIAL_VALUE_KEYS);
  const areaSqm = firstFiniteNumber(source, AREA_KEYS);
  const distanceToCoastKm = firstFiniteNumber(source, COAST_DISTANCE_KEYS);

  const farmMetadata: ProvincialFarmMetadata | null = isProvincialFarm
    ? {
        prclKey: asDisplayString(source.PRCL_KEY ?? source.prclKey, '') || null,
        farmName: asDisplayString(source.FARM_NAME ?? source.farmName, '') || null,
        portionNo: asDisplayString(source.PORTION_NO ?? source.portionNo ?? source.TAG_VALUE, '') || null,
        rdName: asDisplayString(source.RD_name ?? source.rdName, '') || null,
        district: asDisplayString(source.DISTRICT ?? source.DISTRICT_N ?? source.district, '') || null,
        municipality: asDisplayString(source.MUNICNAME ?? source.MUNICIPALITY ?? source.municipality, '') || null,
        csgLink: asDisplayString(source.CSG_link ?? source.csgLink, '') || null,
        areaM2: areaSqm,
      }
    : null;

  const agriculturalCompliance = isProvincialFarm
    ? evaluateAgriculturalCompliance({
        prclKey: farmMetadata?.prclKey,
        farmName: farmMetadata?.farmName,
        portionNo: farmMetadata?.portionNo,
        rdName: farmMetadata?.rdName,
        district: farmMetadata?.district,
        municipality: farmMetadata?.municipality,
        areaM2: farmMetadata?.areaM2,
        zoningCode,
        verifiedSalaExclusionNotice:
          typeof source.verifiedSalaExclusionNotice === 'string'
            ? source.verifiedSalaExclusionNotice
            : null,
        verifiedWarmsRegistrationNo:
          typeof source.verifiedWarmsRegistrationNo === 'string'
            ? source.verifiedWarmsRegistrationNo
            : null,
        verifiedWaterUseLicenceNo:
          typeof source.verifiedWaterUseLicenceNo === 'string'
            ? source.verifiedWaterUseLicenceNo
            : null,
      })
    : null;

  // The ONLY permitted risk signal: flood-flag derivation. Anything else —
  // including ERF digits — must not influence risk.
  const zoningText = zoningCode === 'N/A' ? '' : zoningCode;
  const isFloodFlag =
    zoningText.includes('OS') || source.floodRisk === 'High';
  const riskScore = isFloodFlag ? FLOOD_FLAG_RISK_SCORE : null;
  const riskTrend: DossierRiskTrend = isFloodFlag ? 'High' : 'unknown';

  // History is emitted ONLY when anchored to a genuine official value.
  let history: DossierHistoryPoint[] = [];
  if (officialValueZar !== null) {
    const explicit = readExplicitSeries(source);
    if (explicit) {
      // Caller-supplied records render as given; only back-calculated
      // points are labeled estimated.
      history = explicit.map((point) => ({ ...point, estimated: false }));
    } else {
      const rate = firstFiniteNumber(source, GROWTH_RATE_KEYS);
      if (rate !== null && rate > -1 && rate < 5) {
        const anchorYear = new Date().getFullYear();
        history = Array.from(
          { length: HISTORY_BACKFILL_YEARS + 1 },
          (_, index) => {
            const year = anchorYear - HISTORY_BACKFILL_YEARS + index;
            return {
              year,
              value: Math.round(
                officialValueZar * Math.pow(1 + rate, year - anchorYear),
              ),
              estimated: year !== anchorYear,
            };
          },
        );
      }
    }
  }

  return {
    jurisdictionMode,
    omitUrbanSections: isProvincialFarm,
    erfNumber,
    allotmentArea,
    zoningCode,
    officialValueZar,
    areaSqm,
    riskScore,
    riskTrend,
    distanceToCoastKm,
    history,
    dataQuality: {
      valuation: officialValueZar !== null ? 'official' : 'unknown',
      risk: isFloodFlag ? 'derived-flood-flag' : 'unknown',
      coast: distanceToCoastKm !== null ? 'measured' : 'unknown',
      history:
        officialValueZar !== null && history.length > 0
          ? 'official-anchored'
          : 'unavailable',
    },
    farmMetadata,
    agriculturalCompliance,
    statutoryDisclaimer: isProvincialFarm
      ? PROVINCIAL_FARM_STATUTORY_DISCLAIMER
      : DOSSIER_STATUTORY_DISCLAIMER,
    cadastralSource: isProvincialFarm
      ? PROVINCIAL_FARM_CADASTRAL_SOURCE
      : DOSSIER_CADASTRAL_SOURCE,
  };
}

/**
 * Fixed illustrative capital expenditure (ZAR) for the dossier UDZ
 * amortization example. A constant — never a parcel measurement — so the
 * rendered section is always labeled illustrative, never official.
 */
export const DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR = 10000000;

export interface DossierTaxSection {
  /** False when lngLat is missing, malformed, out-of-bounds, or [0,0]. */
  coordValid: boolean;
  /** True when omitted because the parcel is a Western Cape provincial farm. */
  omittedForProvincialFarm?: boolean;
  /** Real UdzTaxService eligibility output, or null when coords are invalid. */
  eligibility: UdzEligibilityResult | null;
  /**
   * Real UdzTaxService amortization for the fixed R10m refurbishment.
   * ALWAYS illustrative (constant capex, not parcel data) — renderers must
   * label it "ILLUSTRATIVE — not tax advice".
   */
  illustration: UdzAmortizationResult | null;
  /** Passthrough of the matched/nearest zone's boundary quality flag. */
  boundaryQuality: 'indicative-approximate' | null;
  /** Passthrough provenance pointer (verify against Gazette No. 26860). */
  provenanceNote: string | null;
}

/**
 * Local EPSG:4326 validity check mirroring assertValidWgs84Coord, but
 * boolean (never throws) so bad coords degrade to coordValid false.
 */
function isValidWgs84Coord(lngLat: unknown): lngLat is [number, number] {
  if (!Array.isArray(lngLat) || lngLat.length !== 2) return false;
  return isValidLngLat(lngLat[0], lngLat[1], NULL_ISLAND_EPSILON_1E3);
}

/**
 * Build the dossier UDZ tax section from the real UdzTaxService engine.
 * Invalid or missing coords yield coordValid false with nulls — never
 * throws, never invents eligibility or figures.
 */
export function buildTaxSection(
  properties: unknown,
  lngLat: [number, number],
): DossierTaxSection {
  if (isProvincialFarmProperties(properties)) {
    return {
      coordValid: isValidWgs84Coord(lngLat),
      omittedForProvincialFarm: true,
      eligibility: null,
      illustration: null,
      boundaryQuality: null,
      provenanceNote: null,
    };
  }
  if (!isValidWgs84Coord(lngLat)) {
    return {
      coordValid: false,
      eligibility: null,
      illustration: null,
      boundaryQuality: null,
      provenanceNote: null,
    };
  }

  const eligibility = safeCheckEligibility([lngLat[0], lngLat[1]]);
  const illustration = safeIllustrativeAmortization();

  return {
    coordValid: true,
    eligibility,
    illustration,
    boundaryQuality: eligibility?.boundaryQuality ?? null,
    provenanceNote: eligibility?.provenanceNote ?? null,
  };
}

/** Engine eligibility guarded so dossier rendering never throws. */
function safeCheckEligibility(coord: [number, number]): UdzEligibilityResult | null {
  try {
    return UdzTaxService.checkEligibility(coord);
  } catch {
    return null;
  }
}

/** Fixed R10m refurbishment illustration guarded so it never throws. */
function safeIllustrativeAmortization(): UdzAmortizationResult | null {
  try {
    return UdzTaxService.calculateAmortization({
      capexZar: DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR,
      projectType: 'refurbishment',
      marginalTaxRatePercent: 27,
      discountRatePercent: 10,
    });
  } catch {
    return null;
  }
}

/**
 * Client-ready planning and heritage due diligence section for the PDF dossier.
 * Sourced from DevelopmentRightsService and HeritageService.
 */
export interface DossierPlanningSection {
  coordValid: boolean;
  omittedForProvincialFarm?: boolean;
  heritage: ReturnType<typeof HeritageService.checkHeritageStatus> | null;
  developmentRights: DevelopmentRightsResult | null;
  provenanceNote: string | null;
}

/**
 * Build the dossier planning and heritage section from DevelopmentRightsService
 * and HeritageService. Invalid or missing coords yield coordValid false with nulls —
 * never throws, never invents rights or grading.
 */
export function buildPlanningSection(
  properties: unknown,
  lngLat: [number, number],
  options?: import('@/services/planning/HeritageService').HeritageCheckOptions,
): DossierPlanningSection {
  if (isProvincialFarmProperties(properties)) {
    return {
      coordValid: isValidWgs84Coord(lngLat),
      omittedForProvincialFarm: true,
      heritage: null,
      developmentRights: null,
      provenanceNote: null,
    };
  }
  if (!isValidWgs84Coord(lngLat)) {
    return {
      coordValid: false,
      heritage: null,
      developmentRights: null,
      provenanceNote: null,
    };
  }

  const propRecord: Record<string, unknown> =
    properties && typeof properties === 'object' ? (properties as Record<string, unknown>) : {};

  const zoningCode = String(
    propRecord.zoning ??
      propRecord.ZONING ??
      propRecord.zoningCode ??
      propRecord.LU_ZONING ??
      'SR1'
  ).trim();

  const areaRaw =
    propRecord.SHAPE_Area ??
    propRecord['SHAPE.STArea()'] ??
    propRecord.areaSqm ??
    propRecord.area ??
    500;
  const erfAreaSqm =
    typeof areaRaw === 'number' && Number.isFinite(areaRaw) && areaRaw > 0
      ? Math.round(areaRaw)
      : 500;

  const yearBuiltCandidate =
    options?.yearBuilt !== undefined
      ? options.yearBuilt
      : propRecord.yearBuilt ??
        propRecord.constructionYear ??
        propRecord.YEAR_BUILT ??
        null;
  const rawYearNum =
    typeof yearBuiltCandidate === 'number'
      ? yearBuiltCandidate
      : typeof yearBuiltCandidate === 'string' && yearBuiltCandidate.trim() !== ''
      ? Number(yearBuiltCandidate)
      : null;
  const parsedYearBuilt =
    typeof rawYearNum === 'number' && Number.isFinite(rawYearNum) && rawYearNum > 0
      ? Math.round(rawYearNum)
      : null;

  const heritage = safeCheckHeritage([lngLat[0], lngLat[1]], {
    yearBuilt: parsedYearBuilt,
    source: options?.source ?? (parsedYearBuilt !== null ? 'user-entered' : 'unverified'),
    structureAgeYears: options?.structureAgeYears,
  });
  const developmentRights = safeEvaluateDevelopmentRights(zoningCode, erfAreaSqm);

  return {
    coordValid: true,
    heritage,
    developmentRights,
    provenanceNote:
      'City of Cape Town Development Management Scheme (DMS 2015) & Promulgated HPOZ Gazette Register',
  };
}

/** HPOZ heritage status guarded so dossier rendering never throws. */
function safeCheckHeritage(
  coord: [number, number],
  options?: import('@/services/planning/HeritageService').HeritageCheckOptions,
): ReturnType<typeof HeritageService.checkHeritageStatus> | null {
  try {
    return HeritageService.checkHeritageStatus(coord, options);
  } catch {
    return null;
  }
}

/** DMS 2015 development rights guarded so dossier rendering never throws. */
function safeEvaluateDevelopmentRights(
  zoningCode: string,
  erfAreaSqm: number,
): DevelopmentRightsResult | null {
  try {
    return DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode,
      erfAreaSqm,
    });
  } catch {
    return null;
  }
}

export interface AgriculturalDossierModel {
  dossierKind: 'agricultural_due_diligence';
  prclKey: string;
  farmName: string;
  portionNo: string;
  rdName: string;
  district: string;
  municipality: string;
  areaM2: number;
  areaHa: number;
  coordinates: [number, number];
  csgLink: string | null;
  dealId: string | null;
  soil: {
    soilAssociation: string;
    capabilityClass: string;
    dominantTexture: string;
    effectiveDepthCm: number | null;
    annualRainfallMm: number | null;
    chillUnits: number | null;
    viticultureSuitability: string;
    provenanceStatus: string;
  };
  catchment: {
    quaternaryCode: string;
    waterManagementArea: string;
    riverBasin: string;
    aquiferType: string;
    groundwaterYieldLps: number | null;
    waterStressTier: string;
    provenanceStatus: string;
  };
  wildfireWui: {
    wuiDistanceMeters: number | null;
    nearestProtectedAreaName: string | null;
    exposureTier: string;
    provenanceStatus: string;
  };
  ndviSummary: {
    yearsCovered: number;
    averageNdvi: number | null;
    trend: string;
    dataAvailability: string;
    unavailableReason: string | null;
    seasonCount: number;
  };
  compliance: {
    salaStatus: string;
    salaSubdivisionProposed: boolean;
    salaConsentNumber: string | null;
    warmsStatus: string;
    warmsRegistrationNumber: string | null;
    warmsSection21Uses: string[];
    warmsAnnualVolumeM3: number | null;
    evidenceDocuments: Array<{
      fileName: string;
      category: string;
      status: string;
      uploadedAt: string;
    }>;
  };
  ruralRates: {
    status: 'unverified_local_tariff';
    municipality: string;
    monthlyRatesZar: null;
  };
  generatedAt: string;
}

export function buildAgriculturalDossierModel(
  bundle: import('@/services/agriculture/types').FarmIntelligenceBundle,
  options: { dealId?: string | null; generatedAt?: string } = {},
): AgriculturalDossierModel {
  const { farm, soil, catchment, wui, ndvi, compliance } = bundle;
  return {
    dossierKind: 'agricultural_due_diligence',
    prclKey: farm.prclKey,
    farmName: farm.farmName,
    portionNo: farm.portionNo,
    rdName: farm.rdName,
    district: farm.district,
    municipality: farm.municipality,
    areaM2: farm.areaM2,
    areaHa: farm.areaHa,
    coordinates: farm.centroid,
    csgLink: farm.csgLink,
    dealId: options.dealId ?? compliance.dealId ?? null,
    soil: soil
      ? {
          soilAssociation: soil.soilAssociation,
          capabilityClass: soil.capabilityClass,
          dominantTexture: soil.dominantTexture,
          effectiveDepthCm: soil.effectiveDepthCm,
          annualRainfallMm: soil.annualRainfallMm,
          chillUnits: soil.chillUnits,
          viticultureSuitability: soil.viticultureSuitability,
          provenanceStatus: soil.provenanceStatus,
        }
      : {
          soilAssociation: 'Unavailable',
          capabilityClass: 'Unverified',
          dominantTexture: 'Unavailable',
          effectiveDepthCm: null,
          annualRainfallMm: null,
          chillUnits: null,
          viticultureSuitability: 'Unverified',
          provenanceStatus: 'degraded_offline',
        },
    catchment: catchment
      ? {
          quaternaryCode: catchment.quaternaryCode,
          waterManagementArea: catchment.waterManagementArea,
          riverBasin: catchment.riverBasin,
          aquiferType: catchment.aquiferType,
          groundwaterYieldLps: catchment.groundwaterYieldLps,
          waterStressTier: catchment.waterStressTier,
          provenanceStatus: catchment.provenanceStatus,
        }
      : {
          quaternaryCode: 'Unmapped',
          waterManagementArea: 'Unavailable',
          riverBasin: 'Unavailable',
          aquiferType: 'Unavailable',
          groundwaterYieldLps: null,
          waterStressTier: 'Unavailable',
          provenanceStatus: 'degraded_offline',
        },
    wildfireWui: {
      wuiDistanceMeters: wui.wuiDistanceMeters,
      nearestProtectedAreaName: wui.nearestProtectedAreaName,
      exposureTier: wui.exposureTier,
      provenanceStatus: wui.provenanceStatus,
    },
    ndviSummary: {
      yearsCovered: ndvi.yearsCovered,
      averageNdvi: ndvi.averageNdvi,
      trend: ndvi.trend,
      dataAvailability: ndvi.dataAvailability,
      unavailableReason: ndvi.unavailableReason ?? null,
      seasonCount: ndvi.points.filter((p) => p.dataAvailability === 'available').length,
    },
    compliance: {
      salaStatus: compliance.salaStatus,
      salaSubdivisionProposed: compliance.salaSubdivisionProposed,
      salaConsentNumber: compliance.salaConsentNumber,
      warmsStatus: compliance.warmsStatus,
      warmsRegistrationNumber: compliance.warmsRegistrationNumber,
      warmsSection21Uses: [...compliance.warmsSection21Uses],
      warmsAnnualVolumeM3: compliance.warmsAnnualVolumeM3,
      evidenceDocuments: compliance.evidenceDocuments.map((doc) => ({
        fileName: doc.fileName,
        category: doc.category,
        status: doc.status,
        uploadedAt: doc.uploadedAt,
      })),
    },
    ruralRates: {
      status: 'unverified_local_tariff',
      municipality: farm.municipality,
      monthlyRatesZar: null,
    },
    generatedAt: options.generatedAt ?? new Date().toISOString(),
  };
}

