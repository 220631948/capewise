/**
 * ============================================================
 * FILE: src/services/planning/IndustrialSitingScorecardService.ts
 * PURPOSE:
 *   Pure-TypeScript domain service that assembles a single-parcel
 *   Industrial & Data-Centre Siting Scorecard by joining:
 *   - CoCT DMS 2015 zoning rules (GI1, GI2, RI) and yard / truck-turning checks
 *   - Live City of Cape Town substation capacity (MVA & spare breakers)
 *   - Truck freight routing drive times to Port of Cape Town, Cape Town
 *     International Airport, and nearest CoCT railway & road centerline features
 *   - CoCT PM10 air-quality monitoring context
 *   - Deterministic NEMA EIA and OHS Act MHI hazardous-substance screening flags
 *
 * RESPONSIBILITIES:
 *   - Validate all coordinates as EPSG:4326 [lng, lat] and reject Null Island [0, 0]
 *   - Fail closed whenever upstream GIS or freight routing is unavailable
 *   - Never synthesize radial fallback polygons or default GI2/RI back to SR1
 *   - Attach mandatory advisory notices (DMS zoning, grid capacity, Eskom direct-supply, NEMA EIA)
 *   - Provide PII-scrubbing helper via llmPayloadScrubber before any LLM/agent consumption
 *   - Cache upstream GIS & Valhalla fetch bundles in a bounded two-tier TTL cache
 *     (15m healthy / 30s degraded) with in-flight coalescing while recomputing
 *     synchronous zoning, EIA flags, and caller metadata on cache hits
 *
 * ARCHITECTURE ROLE:
 *   Framework-free domain service invoked by Express route
 *   `GET /api/planning/parcel/:id/industrial-scorecard` and unit tests.
 *
 * KEY ELEMENTS:
 *   - evaluateIndustrialSitingScorecard()
 *   - clearIndustrialScorecardCache()
 *   - evaluateIndustrialEiaFlags()
 *   - scrubIndustrialScorecardForLlm()
 *   - IndustrialScorecardInputError
 *
 * DEPENDENCIES:
 *   - @turf/distance, @turf/helpers
 *   - ../coctOdpQueryClient (createTwoTierTtlCache, DEGRADED_CACHE_TTL_MS)
 *   - ../infrastructure/gridCapacityService
 *   - ../urban/ValhallaNetworkProvider
 *   - ./DevelopmentRightsService
 *   - ../../utils/zoningLookup
 *   - ../../utils/coordinateGuards
 *   - ../../registry/gisEndpoints
 *   - ../../server/middleware/llmPayloadScrubber
 *
 * DATA FLOW:
 *   Input: IndustrialScorecardRequest + injectable dependencies
 *   Output: IndustrialSitingScorecard
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Industrial and Data-Centre Parcel Scorecard.
 *   - 2027-01-01: Added bounded two-tier TTL cache (15m healthy / 30s degraded)
 *                 and in-flight coalescing for upstream GIS + Valhalla fetches.
 * ============================================================
 */

import distance from '@turf/distance';
import { point } from '@turf/helpers';
import {
  COCT_AGOL_LAYERS,
  COCT_ODP_LAYERS,
} from '../../registry/gisEndpoints';
import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards';
import { getZoningDetails } from '../../utils/zoningLookup';
import {
  DEGRADED_CACHE_TTL_MS,
  createTwoTierTtlCache,
} from '../coctOdpQueryClient';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_UNMAPPED_SUPPLY_NOTE,
  queryGridCapacity,
  type GridCapacityDependencies,
} from '../infrastructure/gridCapacityService';
import { DevelopmentRightsService } from './DevelopmentRightsService';
import type { ValhallaNetworkProvider } from '../urban/ValhallaNetworkProvider';
import { scrubObject } from '../../server/middleware/llmPayloadScrubber';
import type {
  AirQualityPm10Context,
  FreightDestinationDriveTime,
  IndustrialEiaFlag,
  IndustrialFreightSummary,
  IndustrialGridSummary,
  IndustrialSitingScorecard,
  IndustrialStatutoryNotices,
  IndustrialZoningSummary,
  NearbyInfrastructureFeature,
} from '../../types/industrialScorecard';
import type { GridCapacityResult } from '../../types/gridCapacity';

export const PORT_OF_CAPE_TOWN_COORD: [number, number] = [18.4367, -33.9089];
export const CAPE_TOWN_INTL_AIRPORT_COORD: [number, number] = [18.6017, -33.9648];

export const INDUSTRIAL_DMS_STATUTORY_NOTICE =
  'Municipal Development Management Scheme (DMS 2015) zoning envelopes, coverage limits, and turning-circle ratios are indicative pre-screening figures only. Obtain a formal City of Cape Town zoning certificate and town-planner verification before commitment.';

export const NEMA_EIA_ENGINEERING_NOTICE =
  'Deterministic NEMA EIA, NEM:AQA atmospheric emission, and OHS Act Major Hazard Installation (MHI) flags are preliminary statutory thresholds only. Formal environmental authorisation and engineering sign-off by a registered Environmental Assessment Practitioner (EAP) and professional engineer are mandatory prior to construction or fuel/ammonia installation.';

const DEFAULT_GIS_TIMEOUT_MS = 6_000;
const DEFAULT_ROUTING_TIMEOUT_MS = 3_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const CACHE_MAX_ENTRIES = 256;

interface ScorecardUpstreamBundle {
  gridRaw: GridCapacityResult;
  freight: IndustrialFreightSummary;
  airQualityPm10: AirQualityPm10Context;
}

const scorecardCache = createTwoTierTtlCache<ScorecardUpstreamBundle>({
  healthyTtlMs: CACHE_TTL_MS,
  degradedTtlMs: DEGRADED_CACHE_TTL_MS,
  maxEntries: CACHE_MAX_ENTRIES,
});

export function clearIndustrialScorecardCache(): void {
  scorecardCache.clear();
}

export class IndustrialScorecardInputError extends Error {
  public readonly code = 'INVALID_INDUSTRIAL_SCORECARD_QUERY' as const;

  public constructor(message: string) {
    super(message);
    this.name = 'IndustrialScorecardInputError';
  }
}

export interface IndustrialEiaScreeningInput {
  zoningCode: string;
  isIndustrialZone: boolean;
  /** Optional proposed backup diesel generator thermal/electrical rating in MW (electrical). */
  proposedGeneratorMw?: number | null;
  /** Optional proposed combined bulk diesel/fuel tank capacity in cubic metres (m³). */
  proposedFuelStorageM3?: number | null;
  /** Optional proposed anhydrous ammonia refrigeration charge in metric tonnes. */
  proposedAmmoniaTonnes?: number | null;
  /** Optional PM10 annual mean context (µg/m³) from CoCT air-quality monitoring. */
  pm10AnnualMeanUgM3?: number | null;
}

export interface IndustrialScorecardRequest {
  parcelId: string;
  parcelSg26?: string | null;
  coordinates: [number, number] | { lng: number; lat: number } | null | undefined;
  zoningCode: string;
  erfAreaSqm: number;
  costing?: 'truck' | 'auto';
  proposedGeneratorMw?: number | null;
  proposedFuelStorageM3?: number | null;
  proposedAmmoniaTonnes?: number | null;
}

export interface IndustrialScorecardDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  gisTimeoutMs?: number;
  routingTimeoutMs?: number;
  gridCapacityFn?: typeof queryGridCapacity;
  gridDeps?: GridCapacityDependencies;
  routingProvider?: Pick<ValhallaNetworkProvider, 'getTravelMatrix' | 'getFreightContours'> | null;
}

interface EsriFeatureRaw {
  attributes?: Record<string, unknown>;
  geometry?: {
    x?: number;
    y?: number;
    paths?: number[][][];
    rings?: number[][][];
  };
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toCleanString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function pickFirstString(attrs: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const found = toCleanString(attrs[key]);
    if (found) return found;
  }
  return null;
}

function pickFirstNumber(attrs: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const found = toFiniteNumber(attrs[key]);
    if (found !== null) return found;
  }
  return null;
}

function extractClosestVertexFromEsriGeometry(
  origin: [number, number],
  geometry: EsriFeatureRaw['geometry']
): { coord: [number, number]; distanceKm: number } | null {
  if (!geometry) return null;
  const originPt = point(origin);

  let bestCoord: [number, number] | null = null;
  let bestDistKm = Number.POSITIVE_INFINITY;

  const inspectCoord = (lng: unknown, lat: unknown) => {
    const valid = extractValidLngLat([lng as number, lat as number], NULL_ISLAND_EPSILON_1E4);
    if (!valid) return;
    const d = distance(originPt, point(valid), { units: 'kilometers' });
    if (Number.isFinite(d) && d < bestDistKm) {
      bestDistKm = d;
      bestCoord = valid;
    }
  };

  if (typeof geometry.x === 'number' && typeof geometry.y === 'number') {
    inspectCoord(geometry.x, geometry.y);
  }

  if (Array.isArray(geometry.paths)) {
    for (const path of geometry.paths) {
      if (!Array.isArray(path)) continue;
      for (const vertex of path) {
        if (Array.isArray(vertex) && vertex.length >= 2) {
          inspectCoord(vertex[0], vertex[1]);
        }
      }
    }
  }

  if (Array.isArray(geometry.rings)) {
    for (const ring of geometry.rings) {
      if (!Array.isArray(ring)) continue;
      for (const vertex of ring) {
        if (Array.isArray(vertex) && vertex.length >= 2) {
          inspectCoord(vertex[0], vertex[1]);
        }
      }
    }
  }

  if (!bestCoord || !Number.isFinite(bestDistKm)) return null;
  return {
    coord: bestCoord,
    distanceKm: Math.round(bestDistKm * 100) / 100,
  };
}

async function queryEsriNearby(
  layerUrl: string,
  origin: [number, number],
  searchMeters: number,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{ ok: true; features: EsriFeatureRaw[] } | { ok: false; reason: string }> {
  const params = new URLSearchParams({
    where: '1=1',
    geometry: `${origin[0]},${origin[1]}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    outSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    distance: String(searchMeters),
    units: 'esriSRUnit_Meter',
    returnGeometry: 'true',
    outFields: '*',
    resultRecordCount: '15',
    f: 'json',
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${layerUrl}/query?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, reason: `Municipal GIS layer returned HTTP ${res.status}.` };
    }
    const json = (await res.json()) as { error?: unknown; features?: unknown };
    if (!json || typeof json !== 'object' || json.error || !Array.isArray(json.features)) {
      return { ok: false, reason: 'Municipal GIS layer returned an invalid response.' };
    }
    return { ok: true, features: json.features as EsriFeatureRaw[] };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      reason: isTimeout
        ? `Municipal GIS layer query timed out after ${timeoutMs}ms.`
        : 'Municipal GIS layer is currently unreachable.',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function queryNearestInfrastructureFeature(
  layerUrl: string,
  sourceLayer: string,
  origin: [number, number],
  searchMeters: number,
  nameKeys: readonly string[],
  classKeys: readonly string[],
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<NearbyInfrastructureFeature> {
  const res = await queryEsriNearby(layerUrl, origin, searchMeters, fetchImpl, timeoutMs);
  if (res.ok === false) {
    return {
      status: 'unavailable',
      featureName: null,
      classification: null,
      distanceKm: null,
      nearestCoordinate: null,
      sourceLayer,
      unavailableReason: res.reason,
    };
  }

  let bestFeature: EsriFeatureRaw | null = null;
  let bestVertex: { coord: [number, number]; distanceKm: number } | null = null;

  for (const feat of res.features) {
    const candidate = extractClosestVertexFromEsriGeometry(origin, feat.geometry);
    if (candidate && (!bestVertex || candidate.distanceKm < bestVertex.distanceKm)) {
      bestVertex = candidate;
      bestFeature = feat;
    }
  }

  if (!bestFeature || !bestVertex) {
    return {
      status: 'no_nearby_feature',
      featureName: null,
      classification: null,
      distanceKm: null,
      nearestCoordinate: null,
      sourceLayer,
    };
  }

  const attrs = bestFeature.attributes ?? {};
  return {
    status: 'available',
    featureName: pickFirstString(attrs, nameKeys),
    classification: pickFirstString(attrs, classKeys),
    distanceKm: bestVertex.distanceKm,
    nearestCoordinate: bestVertex.coord,
    sourceLayer,
  };
}

async function queryAirQualityPm10(
  origin: [number, number],
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<AirQualityPm10Context> {
  const sourceLayer = 'CoCT Air Quality Particulate Matter (PM10) 2022–2024';
  const res = await queryEsriNearby(
    COCT_AGOL_LAYERS.airQualityPm10.url,
    origin,
    15_000,
    fetchImpl,
    timeoutMs
  );

  if (res.ok === false) {
    return {
      status: 'unavailable',
      stationName: null,
      annualMeanUgM3: null,
      exceedanceDays: null,
      monitoringPeriod: null,
      sourceLayer,
      unavailableReason: res.reason,
    };
  }

  if (res.features.length === 0) {
    return {
      status: 'no_nearby_feature',
      stationName: null,
      annualMeanUgM3: null,
      exceedanceDays: null,
      monitoringPeriod: null,
      sourceLayer,
    };
  }

  let bestFeature: EsriFeatureRaw = res.features[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const feat of res.features) {
    const candidate = extractClosestVertexFromEsriGeometry(origin, feat.geometry);
    if (candidate && candidate.distanceKm < bestDist) {
      bestDist = candidate.distanceKm;
      bestFeature = feat;
    }
  }

  const attrs = bestFeature.attributes ?? {};
  return {
    status: 'available',
    stationName: pickFirstString(attrs, ['STATION', 'Station', 'SITE_NAME', 'SiteName', 'NAME', 'Name', 'Suburb']),
    annualMeanUgM3: pickFirstNumber(attrs, ['PM10_AVG', 'ANNUAL_MEAN', 'PM10_MEAN', 'PM10', 'Average', 'Mean_PM10']),
    exceedanceDays: pickFirstNumber(attrs, ['EXCEEDANCES', 'EXCEEDANCE_DAYS', 'Exceedances', 'Days_Over_Limit']),
    monitoringPeriod: pickFirstString(attrs, ['YEAR', 'Year', 'PERIOD', 'Period']) ?? '2022–2024',
    sourceLayer,
  };
}

/**
 * Deterministic NEMA EIA, NEM:AQA, and OHS Act Major Hazard Installation (MHI)
 * screening flags for industrial, cold-chain, and data-centre parcels.
 */
export function evaluateIndustrialEiaFlags(
  input: IndustrialEiaScreeningInput
): IndustrialEiaFlag[] {
  const flags: IndustrialEiaFlag[] = [];
  const normalizedCode = input.zoningCode.trim().toUpperCase();
  const isRiskIndustry = normalizedCode === 'RI';

  // 1. Backup Diesel Generators (Data Centres / Cold-Chain Continuity)
  // NEM:AQA Section 21 Category 1: >= 10 MWth (~3.5 MWe diesel gen-set capacity at ~35% thermal efficiency)
  const genMw =
    typeof input.proposedGeneratorMw === 'number' && Number.isFinite(input.proposedGeneratorMw)
      ? input.proposedGeneratorMw
      : null;
  const estimatedThermalMw = genMw !== null ? Math.round((genMw / 0.35) * 10) / 10 : null;
  const triggersAel = estimatedThermalMw !== null && estimatedThermalMw >= 10;

  flags.push({
    id: 'nema-aqa-backup-diesel-generators',
    category: 'backup_generator',
    title: 'Backup Diesel Generators & Combustion Emissions',
    severity: triggersAel || isRiskIndustry ? 'required' : 'threshold_advisory',
    thresholdSummary:
      estimatedThermalMw !== null
        ? `Proposed ${genMw} MWe (~${estimatedThermalMw} MWth thermal input) against the 10 MWth NEM:AQA Listed Activity threshold and municipal standby generator registration (>200 kVA).`
        : 'Thermal input ≥ 10 MWth (~3.5 MWe combined diesel gensets) triggers a NEM:AQA Atmospheric Emission Licence (AEL); standby generators > 200 kVA require City fuel-burning registration.',
    statutoryReference: 'NEM:AQA (Act 39 of 2004) Section 21 Category 1 & CoCT Air Quality Management By-Law',
    actionRequired: triggersAel
      ? 'Atmospheric Emission Licence (AEL) and dispersion modelling required before commissioning backup generation plant.'
      : 'Confirm combined standby generator kVA/MWth rating and register fuel-burning equipment with City of Cape Town Air Quality Management.',
  });

  // 2. Bulk Fuel / Diesel Storage Tanks
  // NEMA EIA Regulations 2014: LN1 Activity 14 (> 80 m³ to 500 m³ -> Basic Assessment), LN2 Activity 4 (> 500 m³ -> Full Scoping & EIA)
  const fuelM3 =
    typeof input.proposedFuelStorageM3 === 'number' && Number.isFinite(input.proposedFuelStorageM3)
      ? input.proposedFuelStorageM3
      : null;
  const triggersFullEia = fuelM3 !== null && fuelM3 > 500;
  const triggersBasicAssessment = fuelM3 !== null && fuelM3 > 80;

  flags.push({
    id: 'nema-eia-bulk-fuel-storage',
    category: 'bulk_fuel_storage',
    title: 'Bulk Diesel & Dangerous Goods Storage Tanks',
    severity: triggersFullEia || triggersBasicAssessment || isRiskIndustry ? 'required' : 'threshold_advisory',
    thresholdSummary:
      fuelM3 !== null
        ? `Proposed ${fuelM3} m³ (${Math.round(fuelM3 * 1000).toLocaleString('en-ZA')} L) combined fuel storage against NEMA LN1 (>80 m³ Basic Assessment) and LN2 (>500 m³ Full EIA) thresholds.`
        : 'Combined fuel/dangerous goods storage > 80 m³ (80,000 L) triggers a NEMA Basic Assessment; > 500 m³ triggers a Full Scoping & EIA; > 2,200 L requires a CoCT Flammable Substances Certificate.',
    statutoryReference: 'NEMA (Act 107 of 1998) EIA Regulations 2014 GNR 983 Activity 14 & GNR 984 Activity 4',
    actionRequired: triggersFullEia
      ? 'Full Scoping and Environmental Impact Assessment (S&EIA) required plus CoCT Flammable Substances Certificate and bunding design.'
      : triggersBasicAssessment
        ? 'NEMA Basic Assessment (BA) required plus CoCT Community Fire Safety Flammable Substances Certificate.'
        : 'Verify total on-site diesel/fuel bunded tank volume against the 80 m³ Basic Assessment and 2,200 L Fire Safety certificate thresholds.',
  });

  // 3. Ammonia (NH3) Refrigeration Thresholds (Cold-Chain)
  // OHS Act Major Hazard Installation (MHI) Regulations (GNR 692 / 2022): >= 5 tonnes anhydrous ammonia -> QRA & MHI notification
  const ammoniaTonnes =
    typeof input.proposedAmmoniaTonnes === 'number' && Number.isFinite(input.proposedAmmoniaTonnes)
      ? input.proposedAmmoniaTonnes
      : null;
  const triggersMhi = ammoniaTonnes !== null && ammoniaTonnes >= 5;

  flags.push({
    id: 'ohs-mhi-ammonia-refrigeration',
    category: 'ammonia_refrigeration',
    title: 'Ammonia (NH₃) Refrigeration & Major Hazard Installation',
    severity: triggersMhi || isRiskIndustry ? 'required' : 'threshold_advisory',
    thresholdSummary:
      ammoniaTonnes !== null
        ? `Proposed ${ammoniaTonnes} t anhydrous ammonia charge against the 5-tonne OHS Act MHI Quantitative Risk Assessment threshold.`
        : 'Anhydrous ammonia (NH₃) refrigeration inventories ≥ 5 tonnes trigger Major Hazard Installation (MHI) Quantitative Risk Assessment (QRA) and Risk Industry (RI) land-use screening.',
    statutoryReference: 'OHS Act (Act 85 of 1993) Major Hazard Installation Regulations & CoCT DMS Risk Industry',
    actionRequired: triggersMhi || isRiskIndustry
      ? 'Commission an approved-inspection-authority Quantitative Risk Assessment (QRA), notify Department of Employment & Labour and CoCT Disaster Risk Management, and verify RI/GI2 land-use compliance.'
      : 'Confirm refrigerant type and total NH₃ charge; cold-chain plants below 5 tonnes must still comply with SANS 10147 refrigeration safety standards.',
  });

  // 4. Ambient PM10 Air-Quality Screening (if elevated)
  if (
    typeof input.pm10AnnualMeanUgM3 === 'number' &&
    Number.isFinite(input.pm10AnnualMeanUgM3) &&
    input.pm10AnnualMeanUgM3 >= 40
  ) {
    flags.push({
      id: 'nema-aqa-pm10-ambient-exceedance',
      category: 'air_quality_pm10',
      title: 'Elevated Ambient PM10 Air-Quality Zone',
      severity: 'required',
      thresholdSummary: `Nearby monitoring indicates annual mean PM10 of ${input.pm10AnnualMeanUgM3} µg/m³ (at or above the 40 µg/m³ South African National Ambient Air Quality Standard).`,
      statutoryReference: 'NEM:AQA National Ambient Air Quality Standards (GNR 1210)',
      actionRequired: 'Include cumulative particulate dispersion assessment for backup diesel generators and heavy-vehicle dust suppression.',
    });
  }

  return flags;
}

function summarizeGridCapacity(raw: GridCapacityResult): IndustrialGridSummary {
  const primaryDx = raw.distributionZones[0] ?? null;
  const primaryTx = raw.transmissionZones[0] ?? null;

  const primarySubstationName =
    primaryDx?.mainSubstation ?? primaryTx?.substation ?? null;
  const voltageLabel =
    primaryDx?.voltageLabel ??
    (primaryDx?.voltageKv !== null && primaryDx?.voltageKv !== undefined
      ? `${primaryDx.voltageKv} kV`
      : primaryTx?.voltageKv !== null && primaryTx?.voltageKv !== undefined
        ? `${primaryTx.voltageKv} kV`
        : null);

  return {
    evidenceTier: raw.evidenceTier,
    primarySubstationName,
    voltageLabel,
    installedMva: primaryDx?.installedMva ?? primaryTx?.installedMva ?? null,
    firmMva: primaryDx?.firmMva ?? null,
    spareBreakers: primaryDx?.spareBreakers ?? primaryTx?.spareBreakers ?? null,
    spareCapacityFlag: primaryDx?.spareCapacityFlag ?? null,
    isEskomDirectSupplyPossible: raw.evidenceTier === 'NO_MAPPED_CAPACITY_ZONE',
    supplyAreaNote: raw.supplyAreaNote,
    statutoryNotice: raw.statutoryNotice,
    raw,
  };
}

/**
 * Strips any POPIA/owner/PII keys from an industrial scorecard payload before
 * it is passed to an LLM prompt or agent tool.
 */
export function scrubIndustrialScorecardForLlm<T extends Record<string, unknown>>(
  payload: T
): T {
  const cloned = structuredClone(payload);
  return scrubObject(cloned);
}

/**
 * Evaluates a complete single-parcel Industrial & Data-Centre Siting Scorecard.
 * Validates coordinates strictly as EPSG:4326 [lng, lat] and rejects Null Island [0, 0].
 * Fails closed when upstream GIS or freight routing services are unavailable.
 */
export async function evaluateIndustrialSitingScorecard(
  request: IndustrialScorecardRequest,
  deps: IndustrialScorecardDependencies = {}
): Promise<IndustrialSitingScorecard> {
  const coords = extractValidLngLat(request.coordinates, NULL_ISLAND_EPSILON_1E4);
  if (!coords) {
    throw new IndustrialScorecardInputError(
      'Valid EPSG:4326 [lng, lat] coordinates outside Null Island [0, 0] are required.'
    );
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowDate = (deps.now ?? (() => new Date()))();
  const nowMs = nowDate.getTime();
  const gisTimeoutMs = deps.gisTimeoutMs ?? DEFAULT_GIS_TIMEOUT_MS;
  const routingTimeoutMs = deps.routingTimeoutMs ?? DEFAULT_ROUTING_TIMEOUT_MS;
  const gridCapacityFn = deps.gridCapacityFn ?? queryGridCapacity;
  const costing: 'truck' | 'auto' = request.costing === 'auto' ? 'auto' : 'truck';
  const parcelSg26 = request.parcelSg26 ?? null;
  const hasRoutingProvider = Boolean(deps.routingProvider);
  const cacheKey = `${coords[0].toFixed(4)},${coords[1].toFixed(4)}|${costing}|${hasRoutingProvider ? 'routing' : 'no-routing'}`;

  // 1. Zoning & Industrial Yard / Turning Envelope (synchronous, deterministic, never defaults GI2/RI to SR1)
  const rawZoningCode = (request.zoningCode ?? '').trim();
  const safeAreaSqm = Number.isFinite(request.erfAreaSqm) && request.erfAreaSqm > 0 ? request.erfAreaSqm : 0;
  const zoningDetails = getZoningDetails(rawZoningCode);
  const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
    zoningCode: rawZoningCode || zoningDetails.code,
    erfAreaSqm: safeAreaSqm,
  });

  const resolvedCode =
    zoningDetails.code === 'GI1' || zoningDetails.code === 'GI2' || zoningDetails.code === 'RI'
      ? zoningDetails.code
      : devRights.zoningCode;
  const isIndustrialZone =
    resolvedCode === 'GI1' ||
    resolvedCode === 'GI2' ||
    resolvedCode === 'RI' ||
    zoningDetails.category === 'Industrial';

  const zoning: IndustrialZoningSummary = {
    rawZoningCode: rawZoningCode || resolvedCode,
    resolvedCode,
    zoneName: zoningDetails.name,
    category: zoningDetails.category,
    isIndustrialZone,
    maxHeight: zoningDetails.maxHeight,
    maxCoverage: zoningDetails.maxCoverage,
    far: zoningDetails.far,
    setbacks: devRights.setbacks,
    erfAreaSqm: safeAreaSqm,
    maxGfaSqm: devRights.maxGfaSqm,
    maxCoverageSqm: devRights.maxCoverageSqm,
    coveragePct: devRights.coveragePct,
    industrialYard: devRights.industrialYard ?? null,
    dmsScheduleVersion: devRights.dmsScheduleVersion ?? null,
  };

  // 2 & 3. Cached/coalesced upstream Grid Capacity, CoCT GIS, and Valhalla Freight fetch bundle
  let upstreamBundle = scorecardCache.get(cacheKey, nowMs);
  if (!upstreamBundle) {
    const existing = scorecardCache.getInFlight(cacheKey);
    if (existing) {
      upstreamBundle = await existing;
    } else {
      const task = (async (): Promise<ScorecardUpstreamBundle> => {
        const [gridRaw, nearestRailway, nearestRoadCenterline, airQualityPm10] = await Promise.all([
          gridCapacityFn(
            { coordinates: coords, parcelSg26 },
            {
              ...(deps.now ? { now: deps.now } : {}),
              ...(deps.gridDeps ?? {}),
              fetchImpl,
            }
          ),
          queryNearestInfrastructureFeature(
            COCT_ODP_LAYERS.railway.url,
            'CoCT Railway Network',
            coords,
            5_000,
            ['LINE_NAME', 'NAME', 'RAIL_NAME', 'CORRIDOR', 'DESCRIPTION'],
            ['CLASS', 'TYPE', 'STATUS', 'OWNER'],
            fetchImpl,
            gisTimeoutMs
          ),
          queryNearestInfrastructureFeature(
            COCT_ODP_LAYERS.roadCenterline.url,
            'CoCT Road Centerline Network',
            coords,
            2_000,
            ['ROAD_NAME', 'STR_NAME', 'NAME', 'FULL_NAME', 'ROUTE_NO'],
            ['ROAD_CLASS', 'CLASS', 'FUNC_CLASS', 'SURFACE'],
            fetchImpl,
            gisTimeoutMs
          ),
          queryAirQualityPm10(coords, fetchImpl, gisTimeoutMs),
        ]);

        // 3. Freight Destinations + Truck Travel Matrix & 15/30/45 Contours (fail-closed)
        const originPt = point(coords);
        const portStraightKm = Math.round(distance(originPt, point(PORT_OF_CAPE_TOWN_COORD), { units: 'kilometers' }) * 100) / 100;
        const airportStraightKm = Math.round(distance(originPt, point(CAPE_TOWN_INTL_AIRPORT_COORD), { units: 'kilometers' }) * 100) / 100;

        const matrixTargets: Array<{ id: FreightDestinationDriveTime['id']; coordinates: [number, number] }> = [
          { id: 'port_of_cape_town', coordinates: PORT_OF_CAPE_TOWN_COORD },
          { id: 'cape_town_international_airport', coordinates: CAPE_TOWN_INTL_AIRPORT_COORD },
        ];
        if (nearestRailway.nearestCoordinate) {
          matrixTargets.push({ id: 'nearest_railway', coordinates: nearestRailway.nearestCoordinate });
        }
        if (nearestRoadCenterline.nearestCoordinate) {
          matrixTargets.push({ id: 'nearest_arterial_road', coordinates: nearestRoadCenterline.nearestCoordinate });
        }

        let freightStatus: IndustrialFreightSummary['status'] = 'unavailable';
        let networkVersion: string | null = null;
        let unavailableReason: string | undefined =
          'Freight routing engine is not configured; truck drive times and 15/30/45-minute contours are unavailable.';
        let availableContourBandsMinutes: readonly (15 | 30 | 45)[] = [];
        const driveByTarget = new Map<string, { durationMinutes: number | null; distanceKm: number | null }>();

        if (deps.routingProvider) {
          const [matrixResult, contourResult] = await Promise.all([
            deps.routingProvider.getTravelMatrix({
              origin: coords,
              targets: matrixTargets,
              costing,
              timeoutMs: routingTimeoutMs,
            }),
            deps.routingProvider.getFreightContours({
              origin: coords,
              minutes: [15, 30, 45],
              costing,
              timeoutMs: routingTimeoutMs,
            }),
          ]);

          if (matrixResult.status === 'available') {
            freightStatus = 'available';
            networkVersion = matrixResult.networkVersion;
            unavailableReason = undefined;
            for (const entry of matrixResult.entries) {
              driveByTarget.set(entry.targetId, {
                durationMinutes: entry.durationMinutes,
                distanceKm: entry.distanceKm,
              });
            }
          } else {
            freightStatus = matrixResult.status;
            networkVersion = matrixResult.networkVersion ?? null;
            unavailableReason = matrixResult.reason;
          }

          if (contourResult.status === 'available') {
            availableContourBandsMinutes = [15, 30, 45];
            if (!networkVersion) {
              networkVersion = contourResult.contours.networkVersion;
            }
          }
        }

        const destinations: FreightDestinationDriveTime[] = [
          {
            id: 'port_of_cape_town',
            label: 'Port of Cape Town',
            coordinates: PORT_OF_CAPE_TOWN_COORD,
            straightLineKm: portStraightKm,
            truckDriveMinutes: driveByTarget.get('port_of_cape_town')?.durationMinutes ?? null,
            truckDistanceKm: driveByTarget.get('port_of_cape_town')?.distanceKm ?? null,
          },
          {
            id: 'cape_town_international_airport',
            label: 'Cape Town International Airport',
            coordinates: CAPE_TOWN_INTL_AIRPORT_COORD,
            straightLineKm: airportStraightKm,
            truckDriveMinutes: driveByTarget.get('cape_town_international_airport')?.durationMinutes ?? null,
            truckDistanceKm: driveByTarget.get('cape_town_international_airport')?.distanceKm ?? null,
          },
          {
            id: 'nearest_railway',
            label: 'Nearest Railway Line',
            coordinates: nearestRailway.nearestCoordinate,
            straightLineKm: nearestRailway.distanceKm,
            truckDriveMinutes: driveByTarget.get('nearest_railway')?.durationMinutes ?? null,
            truckDistanceKm: driveByTarget.get('nearest_railway')?.distanceKm ?? null,
            featureName: nearestRailway.featureName,
          },
          {
            id: 'nearest_arterial_road',
            label: 'Nearest Road Centerline',
            coordinates: nearestRoadCenterline.nearestCoordinate,
            straightLineKm: nearestRoadCenterline.distanceKm,
            truckDriveMinutes: driveByTarget.get('nearest_arterial_road')?.durationMinutes ?? null,
            truckDistanceKm: driveByTarget.get('nearest_arterial_road')?.distanceKm ?? null,
            featureName: nearestRoadCenterline.featureName,
          },
        ];

        const freight: IndustrialFreightSummary = {
          status: freightStatus,
          costing,
          networkVersion,
          availableContourBandsMinutes,
          destinations,
          nearestRailway,
          nearestRoadCenterline,
          ...(unavailableReason ? { unavailableReason } : {}),
        };

        const bundle: ScorecardUpstreamBundle = {
          gridRaw,
          freight,
          airQualityPm10,
        };

        const degraded =
          gridRaw.evidenceTier === 'UPSTREAM_UNAVAILABLE' ||
          Boolean(gridRaw.provenance.partialWarning) ||
          nearestRailway.status !== 'available' ||
          nearestRoadCenterline.status !== 'available' ||
          airQualityPm10.status !== 'available' ||
          (hasRoutingProvider &&
            (freightStatus !== 'available' || availableContourBandsMinutes.length === 0));

        scorecardCache.set(cacheKey, bundle, nowMs, { degraded });
        return bundle;
      })();

      scorecardCache.setInFlight(cacheKey, task);
      try {
        upstreamBundle = await task;
      } finally {
        scorecardCache.deleteInFlight(cacheKey);
      }
    }
  }

  const grid = summarizeGridCapacity({
    ...upstreamBundle.gridRaw,
    parcelSg26,
  });
  const { freight, airQualityPm10 } = upstreamBundle;

  // 4. Deterministic NEMA EIA & Hazardous-Substance Screening Flags
  const eiaFlags = evaluateIndustrialEiaFlags({
    zoningCode: resolvedCode,
    isIndustrialZone,
    proposedGeneratorMw: request.proposedGeneratorMw,
    proposedFuelStorageM3: request.proposedFuelStorageM3,
    proposedAmmoniaTonnes: request.proposedAmmoniaTonnes,
    pm10AnnualMeanUgM3: airQualityPm10.annualMeanUgM3,
  });

  // 5. Mandatory Statutory Notices
  const statutoryNotices: IndustrialStatutoryNotices = {
    dmsZoningNotice: INDUSTRIAL_DMS_STATUTORY_NOTICE,
    gridCapacityNotice: GRID_CAPACITY_STATUTORY_NOTICE,
    eskomDirectSupplyNotice: GRID_UNMAPPED_SUPPLY_NOTE,
    nemaEiaSignOffNotice: NEMA_EIA_ENGINEERING_NOTICE,
  };

  return {
    parcelId: request.parcelId,
    parcelSg26,
    coordinates: coords,
    evaluatedAt: nowDate.toISOString(),
    zoning,
    grid,
    freight,
    airQualityPm10,
    eiaFlags,
    statutoryNotices,
  };
}
