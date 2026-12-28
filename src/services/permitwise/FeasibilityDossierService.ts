/**
 * ============================================================
 * FILE: src/services/permitwise/FeasibilityDossierService.ts
 * PURPOSE:
 *   Immutable Feasibility Dossier Generation engine (FEAT-PERM-004, FEAT-COMM-002).
 *   Aggregates statutory zoning rights (PBI-026), Section 42 departure evaluations
 *   (PBI-027), opportunity scoring (PBI-028), and 3D massing envelope metrics
 *   (PBI-008) into a cryptographically sealed snapshot under a Dual-Profile Engine
 *   (Profile A: Tier 1 Factual Snapshot R199; Profile B: Tier 2 Mathematical Pre-Feasibility R450).
 *
 * RESPONSIBILITIES:
 *   - Compile parcel identity, DMS 2015 rights, departures, and scoring
 *   - Generate deterministic SHA-256 cryptographic seal of canonical payload (ReportSealEngine)
 *   - Derive verifiable short code ("CW-" + 8-char hex prefix)
 *   - Implement Dual-Model rates engine (promulgated coctFY2025 vs interim uniform rate)
 *   - Enforce High Court litigation notice (SAPOA v City of Cape Town, 30 April 2026)
 *   - Enforce POPIA separable identity layer (natural-person registered owner redaction)
 *   - Quarantine synthetic hazard fixtures (floodlines fail-closed with DATA_NOT_RELEASED)
 *   - Expose statutory safe-harbor notices per RES-027 (Act 36 of 2002) and RES-028 (CoCT Policy 27781)
 *
 * ARCHITECTURE ROLE:
 *   Core domain service consumed by FeasibilityDossierExportModal.tsx, commercial
 *   checkout endpoints, and PermitWise authenticated route handlers.
 *
 * KEY ELEMENTS:
 *   - FeasibilityDossierService (generateDossier)
 *   - FeasibilityDossierPayload
 *   - FeasibilityDossierOptions
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk, getDmsZoningParams)
 *   - @/services/reports/browserSealDigest (computeArtifactDigestAsync)
 *   - @/utils/feasibilityDossierBuilder (buildBaseFeasibilityDossierPayload)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced hardcoded DATA_NOT_RELEASED floodline block and fallback
 *     scores (75/80/70/85) with canonical EnvironmentalHazardService evaluation on both
 *     tiers, hazard-derived climateResilienceScore, nullable extentM2 (no 540m2 fallback),
 *     and bounded Tier 2 wildfire (NASA FIRMS), Sentinel-2 NDVI (STAC), and solar
 *     potential (TwoBranchComparisonService / SolarDispatchEngine) evaluators with
 *     fail-closed UNAVAILABLE states.
 *   - 2026-12-27: Delegated base dossier construction (dual-model rates, SAPOA judicial
 *     notice, DMS 2015 zoning rights, canonical SHA-256 sealing, statutory provenance) to
 *     src/utils/feasibilityDossierBuilder.ts (which composes municipalRatesCalculator.ts,
 *     dmsZoningRightsMapper.ts, and dossierStatutoryConstants.ts) while keeping
 *     TIER_2_FEASIBILITY enrichment here.
 *   - 2026-12-25: Switched SHA-256 sealing from Node-only ReportSealEngine.ts to
 *     browser-safe Web Crypto helpers in browserSealDigest.ts so Vite client bundles
 *     do not import node:crypto.
 *   - 2026-10-27: Zoning fail-closed. An absent code, or one the DMS schedule does not carry
 *     (`category === 'OTHER'`), is sealed as ZONING_UNAVAILABLE with no rights and no statutory
 *     envelope; previously both cases fabricated `SR1` and sealed a real entitlement onto a
 *     cryptographic, paid artifact. The fabricated zone also drove the residential/commercial
 *     rates branch, so an unvalued zone silently produced residential tariffs.
 *   - 2026-10-24 (PBI-032 / PBI-039 Reconciliation): Unified Dual-Profile engine
 *     (TIER_1_FACTUAL vs TIER_2_FEASIBILITY). Wired ReportSealEngine SHA-256 and
 *     CW- short codes. Added Dual-Model rates calculation with SAPOA judicial notice,
 *     POPIA owner redaction, zero-mock hazard screening, and unvalued parcel handling.
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { ErfRecord } from '@/types/spatial';
import type {
  EnvironmentalHazardResult,
  EnvironmentalHazardVerdict,
  HazardCitation,
  HazardIntersectionDetail,
} from '@/types/environmentalHazard';
import type { EnvironmentalRiskResult } from '@/types/environmentalRisk';
import type { NormalizedStacScene } from '@/types/earthObservation';
import { calculateStatutoryBulk, getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';
import { computeArtifactDigestAsync } from '@/services/reports/browserSealDigest';
import { buildBaseFeasibilityDossierPayload } from '@/utils/feasibilityDossierBuilder';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import { queryWildfireRisk } from '@/services/environmental/wildfireRiskService';
import { NdviStacService } from '@/services/earthObservation/ndviService';
import { TwoBranchComparisonService } from '@/services/solar/twoBranchComparisonService';
import { extractValidLngLat, NULL_ISLAND_EPSILON_1E4 } from '@/utils/coordinateGuards';

export type DossierProfile = 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';

const DEFAULT_EVALUATOR_TIMEOUT_MS = 2_500;
const CAPE_TOWN_SOLAR_BOUNDS = {
  minLat: -34.5,
  maxLat: -33.5,
  minLon: 18.2,
  maxLon: 19.2,
} as const;

export interface DossierWildfireSummary {
  status: 'AVAILABLE' | 'UNAVAILABLE';
  riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME' | 'UNAVAILABLE';
  wildfireRiskScore: number | null;
  nearestFireDistanceMeters: number | null;
  activeFiresWithin10km: number | null;
  historicalFiresWithin5km: number | null;
  unavailableReason?: string;
  provenance: {
    source: string;
    evidenceTier: string;
    attribution: string;
    queriedAt: string;
  };
}

export interface DossierNdviSummary {
  status: 'AVAILABLE' | 'UNAVAILABLE';
  sceneId: string | null;
  acquisitionDate: string | null;
  cloudCoverPercent: number | null;
  expression: string;
  unavailableReason?: string;
  provenance: {
    provider: string;
    collection: string;
    attribution: string;
    retrievedAt: string;
  };
}

export interface DossierSolarSummary {
  status: 'AVAILABLE' | 'UNAVAILABLE';
  estimatedCapacityKwp: number | null;
  annualPvYieldKwh: number | null;
  coctAnnualSavingsZar: number | null;
  eskomAnnualSavingsZar: number | null;
  applicableDistributor: null;
  provenance: 'MODELLED';
  evaluatedAt: string;
  unavailableReason?: string;
}

export interface DossierEnvironmentalHazards {
  verdict: EnvironmentalHazardVerdict;
  hazardIntersects: boolean;
  bufferProximity: boolean;
  primaryHazard: HazardIntersectionDetail | null;
  allHazards: HazardIntersectionDetail[];
  nearestDistanceMeters: number;
  statutoryNotice: string;
  citations: HazardCitation[];
  evaluatedAt: string;
  floodRiskTier?: string | null;
  wildfire?: DossierWildfireSummary;
  ndvi?: DossierNdviSummary;
  solar?: DossierSolarSummary;
  slopeAnalysis?: {
    gradientPercent: number;
    category: string;
  };
}

export interface FeasibilityDossierEvaluators {
  evaluateHazard?: (
    coords: [number, number] | null,
    geometry?: Feature<Polygon | MultiPolygon> | null
  ) => EnvironmentalHazardResult;
  queryWildfire?: (
    query: { parcelSg26: string; coordinates: [number, number] },
    timeoutMs: number
  ) => Promise<EnvironmentalRiskResult>;
  searchNdviScenes?: (
    coords: [number, number],
    generatedIso: string,
    timeoutMs: number
  ) => Promise<NormalizedStacScene[]>;
  evaluateSolar?: (
    siteId: string,
    coords: [number, number],
    extentM2: number | null,
    evaluatedAt: string
  ) => Promise<DossierSolarSummary> | DossierSolarSummary;
}

export interface FeasibilityDossierOptions {
  profile?: DossierProfile;
  opportunityScore?: number;
  zoningCapacityScore?: number;
  accessibilityScore?: number;
  climateResilienceScore?: number;
  departuresCount?: number;
  hardBlockers?: string[];
  floodRiskTier?: string | null;
  tenantId?: string;
  fixedTimestamp?: string;
  /** Optional bounded timeout (ms) for Tier 2 external wildfire/NDVI/solar evaluators. */
  evaluatorTimeoutMs?: number;
  /** Optional dependency injection hooks for deterministic testing of evaluators. */
  evaluators?: FeasibilityDossierEvaluators;
  /** Optional PDF artefact bytes for seal-after-PDF ordering (PBI-042).
   *  When provided, pdfBinarySha256 is computed over these bytes and included
   *  in legalAndProvenance. When omitted, the canonical payload digest is used
   *  as before (backward compatible). */
  pdfBytes?: Uint8Array | Buffer;
}

export interface MunicipalRatesModelResult {
  monthlyRatesZar: number | null;
  rateFactor: number;
  annualRatesZar: number | null;
  description: string;
}

export interface FeasibilityDossierPayload {
  dossierId: string;
  dossierProfile: DossierProfile;
  generatedAt: string;
  property: {
    erfNumber: string;
    sg26Code: string;
    suburb: string;
    municipality: string;
    extentM2: number | null;
    address?: string;
    registeredOwner: string;
  };
  municipalRates: {
    valuationStatus: 'VALUED' | 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED';
    valuationZar: number | null;
    promulgatedModel: MunicipalRatesModelResult;
    interimUniformModel: MunicipalRatesModelResult;
    judicialNotice: string;
    explanatoryNote?: string;
  };
  zoning: {
    code: string;
    schemeName: string;
    category: string;
    primaryRights: string[];
    consentUses: string[];
    prohibitedUses: string[];
  };
  statutoryEnvelope?: {
    permissibleHeightM: number;
    permissibleGfaM2: number;
    floorFactor: number;
    maxCoveragePercent: number;
    maxCoverageFootprintM2: number;
    streetSetbackM: number;
    commonSetbackM: number;
    isFloorSpaceCapped: boolean;
  };
  departures?: {
    hasDepartures: boolean;
    requiredDeparturesCount: number;
    hardBlockersDetected: boolean;
    blockersSummary: string[];
  };
  opportunityScoring?: {
    score: number | null;
    tier: string;
    zoningCapacityScore: number | null;
    accessibilityScore: number | null;
    climateResilienceScore: number | null;
  };
  environmentalHazards?: DossierEnvironmentalHazards;
  legalAndProvenance: {
    cryptographicSealSha256: string;
    shortCode: string;
    statutoryDisclaimer: string;
    dataLicenseAttribution: string;
    cadastralSource: string;
    /** SHA-256 of final PDF artefact bytes (PBI-042). Present when dossier was
     *  sealed after PDF generation; absent when sealed before PDF (pre-PBI-042). */
    pdfBinarySha256?: string;
  };
}

function asFiniteScore(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

function asPositiveExtent(feature: ErfRecord): number | null {
  const candidates = [
    feature.areaSqm,
    (feature.properties as Record<string, unknown> | undefined)?.['SHAPE.STArea()'],
    (feature.properties as Record<string, unknown> | undefined)?.SHAPE_Area,
  ];
  for (const candidate of candidates) {
    const parsed = Number(candidate);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

function extractParcelGeometry(feature: ErfRecord): Feature<Polygon | MultiPolygon> | null {
  const rawGeom = (feature as unknown as { geometry?: { type?: string; coordinates?: unknown } }).geometry;
  if (
    rawGeom &&
    (rawGeom.type === 'Polygon' || rawGeom.type === 'MultiPolygon') &&
    Array.isArray(rawGeom.coordinates)
  ) {
    return {
      type: 'Feature',
      properties: {},
      geometry: rawGeom as Polygon | MultiPolygon,
    };
  }
  return null;
}

function extractParcelCoords(feature: ErfRecord): [number, number] | null {
  const fromCenter = extractValidLngLat(feature.center, NULL_ISLAND_EPSILON_1E4);
  if (fromCenter) return fromCenter;

  const rawCoords = (feature as unknown as { coordinates?: unknown }).coordinates;
  const fromCoords = extractValidLngLat(rawCoords, NULL_ISLAND_EPSILON_1E4);
  if (fromCoords) return fromCoords;

  const rawGeom = (feature as unknown as { geometry?: { type?: string; coordinates?: unknown } }).geometry;
  if (rawGeom?.type === 'Point') {
    return extractValidLngLat(rawGeom.coordinates, NULL_ISLAND_EPSILON_1E4);
  }
  return null;
}

async function withBoundedTimeout<T>(
  promiseFactory: () => Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promiseFactory(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function evaluateWildfireSummary(
  sg26Code: string,
  coords: [number, number] | null,
  generatedIso: string,
  timeoutMs: number,
  customQuery?: FeasibilityDossierEvaluators['queryWildfire']
): Promise<DossierWildfireSummary> {
  const defaultProvenance = {
    source: 'NASA FIRMS',
    evidenceTier: 'Tier 1',
    attribution: 'NASA Fire Information for Resource Management System (FIRMS)',
    queriedAt: generatedIso,
  };

  if (!coords) {
    return {
      status: 'UNAVAILABLE',
      riskTier: 'UNAVAILABLE',
      wildfireRiskScore: null,
      nearestFireDistanceMeters: null,
      activeFiresWithin10km: null,
      historicalFiresWithin5km: null,
      unavailableReason: 'invalid_coordinates',
      provenance: defaultProvenance,
    };
  }

  try {
    const result = await withBoundedTimeout(
      () =>
        customQuery
          ? customQuery({ parcelSg26: sg26Code, coordinates: coords }, timeoutMs)
          : queryWildfireRisk({ parcelSg26: sg26Code, coordinates: coords }, { timeoutMs }),
      timeoutMs,
      'Wildfire evaluator'
    );

    if (result.dataAvailability !== 'available' || result.riskTier === 'UNAVAILABLE') {
      return {
        status: 'UNAVAILABLE',
        riskTier: 'UNAVAILABLE',
        wildfireRiskScore: null,
        nearestFireDistanceMeters: null,
        activeFiresWithin10km: null,
        historicalFiresWithin5km: null,
        unavailableReason: result.unavailableReason ?? 'upstream_unavailable',
        provenance: {
          source: result.provenance.source,
          evidenceTier: result.provenance.evidenceTier,
          attribution: result.provenance.attribution,
          queriedAt: result.provenance.queriedAt,
        },
      };
    }

    return {
      status: 'AVAILABLE',
      riskTier: result.riskTier,
      wildfireRiskScore: result.wildfireRiskScore,
      nearestFireDistanceMeters: result.nearestFireDistanceMeters,
      activeFiresWithin10km: result.activeFiresWithin10km,
      historicalFiresWithin5km: result.historicalFiresWithin5km,
      provenance: {
        source: result.provenance.source,
        evidenceTier: result.provenance.evidenceTier,
        attribution: result.provenance.attribution,
        queriedAt: result.provenance.queriedAt,
      },
    };
  } catch (err) {
    const isTimeout = err instanceof Error && /timed out|timeout|abort/i.test(err.message);
    return {
      status: 'UNAVAILABLE',
      riskTier: 'UNAVAILABLE',
      wildfireRiskScore: null,
      nearestFireDistanceMeters: null,
      activeFiresWithin10km: null,
      historicalFiresWithin5km: null,
      unavailableReason: isTimeout ? 'timeout' : 'upstream_error',
      provenance: defaultProvenance,
    };
  }
}

async function evaluateNdviSummary(
  coords: [number, number] | null,
  generatedIso: string,
  timeoutMs: number,
  customSearch?: FeasibilityDossierEvaluators['searchNdviScenes']
): Promise<DossierNdviSummary> {
  const defaultProvenance = {
    provider: 'Element84 Earth Search',
    collection: 'sentinel-2-l2a',
    attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
    retrievedAt: generatedIso,
  };

  if (!coords) {
    return {
      status: 'UNAVAILABLE',
      sceneId: null,
      acquisitionDate: null,
      cloudCoverPercent: null,
      expression: '(B08-B04)/(B08+B04)',
      unavailableReason: 'invalid_coordinates',
      provenance: defaultProvenance,
    };
  }

  try {
    const scenes = await withBoundedTimeout(async () => {
      if (customSearch) {
        return customSearch(coords, generatedIso, timeoutMs);
      }
      const [lng, lat] = coords;
      const delta = 0.005;
      const endDate = new Date(generatedIso);
      const safeEnd = Number.isNaN(endDate.getTime()) ? new Date() : endDate;
      const startDate = new Date(safeEnd.getTime() - 90 * 24 * 60 * 60 * 1000);
      const dateRange = `${startDate.toISOString().slice(0, 10)}/${safeEnd.toISOString().slice(0, 10)}`;
      const stacService = new NdviStacService({ timeoutMs });
      return stacService.searchScenes({
        bbox: [lng - delta, lat - delta, lng + delta, lat + delta],
        date: dateRange,
        maxCloudCover: 20,
        expression: '(B08-B04)/(B08+B04)',
      });
    }, timeoutMs, 'NDVI STAC evaluator');

    if (!Array.isArray(scenes) || scenes.length === 0) {
      return {
        status: 'UNAVAILABLE',
        sceneId: null,
        acquisitionDate: null,
        cloudCoverPercent: null,
        expression: '(B08-B04)/(B08+B04)',
        unavailableReason: 'no_clear_scenes',
        provenance: defaultProvenance,
      };
    }

    const sorted = [...scenes].sort(
      (a, b) => Date.parse(b.acquisitionDate) - Date.parse(a.acquisitionDate)
    );
    const latest = sorted[0];

    return {
      status: 'AVAILABLE',
      sceneId: latest.id,
      acquisitionDate: latest.acquisitionDate,
      cloudCoverPercent: latest.cloudCoverPercent,
      expression: '(B08-B04)/(B08+B04)',
      provenance: {
        provider: latest.provenance.provider,
        collection: latest.provenance.collection,
        attribution: latest.provenance.attribution,
        retrievedAt: latest.provenance.retrievedAt,
      },
    };
  } catch (err) {
    const isTimeout = err instanceof Error && /timed out|timeout|abort/i.test(err.message);
    return {
      status: 'UNAVAILABLE',
      sceneId: null,
      acquisitionDate: null,
      cloudCoverPercent: null,
      expression: '(B08-B04)/(B08+B04)',
      unavailableReason: isTimeout ? 'timeout' : 'upstream_error',
      provenance: defaultProvenance,
    };
  }
}

async function evaluateSolarSummary(
  siteId: string,
  coords: [number, number] | null,
  extentM2: number | null,
  generatedIso: string,
  timeoutMs: number,
  customEvaluate?: FeasibilityDossierEvaluators['evaluateSolar']
): Promise<DossierSolarSummary> {
  if (!coords) {
    return {
      status: 'UNAVAILABLE',
      estimatedCapacityKwp: null,
      annualPvYieldKwh: null,
      coctAnnualSavingsZar: null,
      eskomAnnualSavingsZar: null,
      applicableDistributor: null,
      provenance: 'MODELLED',
      evaluatedAt: generatedIso,
      unavailableReason: 'invalid_coordinates',
    };
  }

  const [lng, lat] = coords;
  const inCapeTownBounds =
    lat >= CAPE_TOWN_SOLAR_BOUNDS.minLat &&
    lat <= CAPE_TOWN_SOLAR_BOUNDS.maxLat &&
    lng >= CAPE_TOWN_SOLAR_BOUNDS.minLon &&
    lng <= CAPE_TOWN_SOLAR_BOUNDS.maxLon;

  if (!inCapeTownBounds) {
    return {
      status: 'UNAVAILABLE',
      estimatedCapacityKwp: null,
      annualPvYieldKwh: null,
      coctAnnualSavingsZar: null,
      eskomAnnualSavingsZar: null,
      applicableDistributor: null,
      provenance: 'MODELLED',
      evaluatedAt: generatedIso,
      unavailableReason: 'outside_cape_town_bounds',
    };
  }

  if (extentM2 === null || extentM2 <= 0) {
    return {
      status: 'UNAVAILABLE',
      estimatedCapacityKwp: null,
      annualPvYieldKwh: null,
      coctAnnualSavingsZar: null,
      eskomAnnualSavingsZar: null,
      applicableDistributor: null,
      provenance: 'MODELLED',
      evaluatedAt: generatedIso,
      unavailableReason: 'missing_parcel_extent',
    };
  }

  try {
    return await withBoundedTimeout(async () => {
      if (customEvaluate) {
        return await customEvaluate(siteId, coords, extentM2, generatedIso);
      }
      const estimatedCapacityKwp = Math.min(
        10,
        Math.max(3, Math.round(extentM2 * 0.15 * 0.06 * 10) / 10)
      );
      const intervals = TwoBranchComparisonService.generateSyntheticAnnualSeries();
      const comparison = TwoBranchComparisonService.compareBranches({
        siteId,
        intervals,
        pv: { systemCapacityKwp: estimatedCapacityKwp, derateFactor: 0.85 },
        tariffClass: 'RESIDENTIAL',
        seed: 42,
      });

      return {
        status: 'AVAILABLE',
        estimatedCapacityKwp,
        annualPvYieldKwh: Math.round(comparison.coctBranch.causalSummary.totalPvYieldKwh),
        coctAnnualSavingsZar: Math.round(comparison.coctBranch.causalSummary.totalSavingsZar),
        eskomAnnualSavingsZar: Math.round(comparison.eskomBranch.causalSummary.totalSavingsZar),
        applicableDistributor: null,
        provenance: 'MODELLED',
        evaluatedAt: generatedIso,
      };
    }, timeoutMs, 'Solar evaluator');
  } catch (err) {
    const isTimeout = err instanceof Error && /timed out|timeout|abort/i.test(err.message);
    return {
      status: 'UNAVAILABLE',
      estimatedCapacityKwp: null,
      annualPvYieldKwh: null,
      coctAnnualSavingsZar: null,
      eskomAnnualSavingsZar: null,
      applicableDistributor: null,
      provenance: 'MODELLED',
      evaluatedAt: generatedIso,
      unavailableReason: isTimeout ? 'timeout' : 'evaluation_error',
    };
  }
}

/**
 * Derives climate resilience score solely from evaluated hazard outputs.
 * Returns null when hazard evaluation is UNKNOWN (never invents 85).
 */
function deriveClimateResilienceScore(
  hazard: EnvironmentalHazardResult,
  wildfire?: DossierWildfireSummary
): number | null {
  if (hazard.verdict === 'UNKNOWN') {
    return null;
  }

  let baseScore: number;
  if (hazard.verdict === 'HAZARD_INTERSECTS') {
    baseScore = hazard.primaryHazard?.hazardType === 'coastal_setback_25yr' ? 20 : 30;
  } else if (hazard.verdict === 'BUFFER_PROXIMITY') {
    baseScore = 55;
  } else {
    // NO_MAPPED_INTERSECTION — never claims 100 or defaults to 85
    baseScore = 78;
  }

  if (wildfire?.status === 'AVAILABLE') {
    if (wildfire.riskTier === 'EXTREME') baseScore = Math.max(10, baseScore - 20);
    else if (wildfire.riskTier === 'HIGH') baseScore = Math.max(15, baseScore - 12);
    else if (wildfire.riskTier === 'MODERATE') baseScore = Math.max(20, baseScore - 5);
  }

  return baseScore;
}

export class FeasibilityDossierService {
  /**
   * Compiles an immutable, cryptographically sealed feasibility dossier.
   */
  public static async generateDossier(
    feature: ErfRecord,
    options?: FeasibilityDossierOptions
  ): Promise<FeasibilityDossierPayload> {
    const profile: DossierProfile = options?.profile ?? 'TIER_2_FEASIBILITY';
    const erf = String(feature.erfNumber || feature.id || 'UNKNOWN');
    const extentM2 = asPositiveExtent(feature);
    const zoningCode = String(feature.zoning ?? '').toUpperCase().trim();
    const sg26Code =
      (feature as unknown as { sg26Code?: string }).sg26Code ||
      feature.propertyId ||
      feature.id ||
      `C01600000000${erf.padStart(8, '0')}00000`;
    const suburb = feature.suburb || feature.allotmentArea || 'Cape Town Metro';
    const municipality = 'City of Cape Town';

    const rawValuation = Number(
      feature.lastValuation ||
      (feature.properties as Record<string, unknown> | undefined)?.currentValuationZar ||
      0
    );

    const generatedIso = options?.fixedTimestamp ?? new Date().toISOString();
    const dossierId = `DOS-${erf}-${Date.now().toString(36).toUpperCase()}`;
    const timeoutMs = options?.evaluatorTimeoutMs ?? DEFAULT_EVALUATOR_TIMEOUT_MS;

    // 1. Canonical spatial environmental hazard screening (both Tier 1 and Tier 2)
    const parcelGeometry = extractParcelGeometry(feature);
    const coords = extractParcelCoords(feature);
    const hazardResult = options?.evaluators?.evaluateHazard
      ? options.evaluators.evaluateHazard(coords, parcelGeometry)
      : parcelGeometry
        ? EnvironmentalHazardService.evaluateParcelGeometry(parcelGeometry)
        : EnvironmentalHazardService.evaluateCoordinate(coords);

    // 2. Tier 2 bounded earth observation, wildfire, and solar screening
    let wildfire: DossierWildfireSummary | undefined;
    let ndvi: DossierNdviSummary | undefined;
    let solar: DossierSolarSummary | undefined;

    if (profile === 'TIER_2_FEASIBILITY') {
      [wildfire, ndvi, solar] = await Promise.all([
        evaluateWildfireSummary(
          sg26Code,
          coords,
          generatedIso,
          timeoutMs,
          options?.evaluators?.queryWildfire
        ),
        evaluateNdviSummary(
          coords,
          generatedIso,
          timeoutMs,
          options?.evaluators?.searchNdviScenes
        ),
        evaluateSolarSummary(
          sg26Code,
          coords,
          extentM2,
          generatedIso,
          timeoutMs,
          options?.evaluators?.evaluateSolar
        ),
      ]);
    }

    const environmentalHazards: DossierEnvironmentalHazards = {
      verdict: hazardResult.verdict,
      hazardIntersects: hazardResult.hazardIntersects,
      bufferProximity: hazardResult.bufferProximity,
      primaryHazard: hazardResult.primaryHazard,
      allHazards: hazardResult.allHazards,
      nearestDistanceMeters: hazardResult.nearestDistanceMeters,
      statutoryNotice: hazardResult.statutoryNotice,
      citations: hazardResult.citations,
      evaluatedAt: options?.fixedTimestamp ?? hazardResult.evaluatedAt,
      ...(options?.floodRiskTier !== undefined ? { floodRiskTier: options.floodRiskTier } : {}),
      ...(wildfire !== undefined ? { wildfire } : {}),
      ...(ndvi !== undefined ? { ndvi } : {}),
      ...(solar !== undefined ? { solar } : {}),
    };

    // PBI-042: When PDF artefact bytes are provided, compute pdfBinarySha256 over
    // the final PDF bytes (seal-after-PDF ordering). When omitted, the canonical
    // payload digest is used as before (backward compatible).
    let pdfBinarySha256: string | undefined;
    if (options?.pdfBytes) {
      pdfBinarySha256 = await computeArtifactDigestAsync(options.pdfBytes);
    }

    // 3. Delegate base payload assembly (rates, zoning rights, canonical SHA-256 seal, provenance)
    const payload = await buildBaseFeasibilityDossierPayload({
      erfNumber: erf,
      sg26Code,
      suburb,
      municipality,
      extentM2,
      zoningCode,
      municipalValuationZar: rawValuation,
      profile,
      tenantId: options?.tenantId || 'public',
      generatedAt: generatedIso,
      dossierId,
      address: feature.address,
      pdfBinarySha256,
      includeUnvaluedExplanatoryNote: true,
      environmentalHazards,
    });

    const zoningResolved = payload.zoning.code !== 'UNAVAILABLE';

    // 4. Profile-Specific Field Aggregation
    if (profile === 'TIER_2_FEASIBILITY') {
      const score = asFiniteScore(options?.opportunityScore);
      const tier =
        score === null
          ? 'UNAVAILABLE'
          : score >= 75
          ? 'Tier 1 (High Development Potential)'
          : score >= 50
          ? 'Tier 2 (Moderate Feasibility)'
          : 'Tier 3 (Constrained Feasibility)';

      payload.statutoryEnvelope =
        zoningResolved && extentM2 !== null && extentM2 > 0
          ? (() => {
              const baseParams = getDmsZoningParams(zoningCode);
              const bulk = calculateStatutoryBulk({ parcelAreaM2: extentM2, zoningCode });
              return {
                permissibleHeightM: bulk.maxPermissibleHeightMeters,
                permissibleGfaM2: bulk.gfaM2,
                floorFactor: bulk.floorFactor,
                maxCoveragePercent: bulk.maxCoveragePercent,
                maxCoverageFootprintM2: bulk.maxCoverageFootprintM2,
                streetSetbackM: baseParams.setbacks.streetMeters,
                commonSetbackM: baseParams.setbacks.commonBoundaryMeters,
                isFloorSpaceCapped: bulk.isFloorSpaceCapped,
              };
            })()
          : undefined;

      payload.departures = {
        hasDepartures: (options?.departuresCount ?? 0) > 0,
        requiredDeparturesCount: options?.departuresCount ?? 0,
        hardBlockersDetected: (options?.hardBlockers?.length ?? 0) > 0,
        blockersSummary: options?.hardBlockers ?? [],
      };

      const explicitClimateScore = asFiniteScore(options?.climateResilienceScore);
      const climateResilienceScore =
        explicitClimateScore !== null
          ? explicitClimateScore
          : deriveClimateResilienceScore(hazardResult, wildfire);

      payload.opportunityScoring = {
        score,
        tier,
        zoningCapacityScore: asFiniteScore(options?.zoningCapacityScore),
        accessibilityScore: asFiniteScore(options?.accessibilityScore),
        climateResilienceScore,
      };
    }

    return payload;
  }
}
