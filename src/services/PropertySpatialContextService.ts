/**
 * ============================================================
 * FILE: src/services/PropertySpatialContextService.ts
 * PURPOSE:
 *   Flagship property-centric spatial context assembler for CapeWise.
 *   Fulfills Sections 31 and 68 of the geospatial intelligence mission by
 *   synthesizing statutory property cadastre, municipal valuation, environmental
 *   hazards (weather, wildfire, seismic), Copernicus Sentinel-2 Earth Observation
 *   (NDVI, canopy health, urban heat resilience), transport accessibility, and legal
 *   provenance into a single unified property intelligence dossier.
 *
 * RESPONSIBILITIES:
 *   - Assemble holistic property intelligence dossier for any selected Cape Town parcel
 *   - Coordinate parallel queries to Open-Meteo, NASA FIRMS, USGS, STAC Sentinel-2, and Overpass providers
 *   - Calculate composite environmental and transport vulnerability scores
 *   - Attach explicit statutory provenance, license tags, and attribution metadata
 *   - Enforce EPSG:4326 coordinate invariants and Null-Island [0,0] rejection guardrails
 *   - Fail soft on individual provider outages to ensure map drawers never crash
 *
 * ARCHITECTURE ROLE:
 *   Central intelligence aggregator consumed by RightDetailDrawer,
 *   UnifiedIntelligenceRail, ValuationAppealStudioDrawer, and /api/context/property-dossier.
 *
 * KEY ELEMENTS:
 *   - PropertySpatialDossier interface
 *   - DossierProvenanceItem interface
 *   - PropertySpatialContextService class and exported singleton
 *   - assemblePropertyDossier(params) async workflow
 *
 * DEPENDENCIES:
 *   - @/services/DataGovernor (dataGovernor, DataLifecycleState)
 *   - @/services/geospatialProviders/GeospatialProviderRegistry (geospatialProviderRegistry)
 *   - @/services/geospatialProviders/StacSentinelProvider (PropertyEarthObservationSummary)
 *   - @/services/SpatialComputationService (coctFY2025)
 *
 * DATA FLOW:
 *   Input:
 *     erfNumber, WGS84 [longitude, latitude], address, suburb, zoningCode, marketValuationZar
 *   Output:
 *     PropertySpatialDossier with environmental, Earth Observation, transport, zoning, and provenance layers
 *
 * CHANGE NOTES:
 *   - Created to fulfill Section 31 (Property-Centric Intelligence) & Section 68 (Final Vision)
 *   - Zero external credentials exposed to client; routed through DataGovernor
 *   - Strict fail-soft behavior: missing weather/fire feeds do not block cadastre valuation
 *   - Enforces Number.isFinite coordinate bounds validation rejecting NaN / non-finite inputs
 *   - Incorporates low-lying Cape Flats catchment baseline (Cafda / Retreat / Lotus River) for flood index
 *   - Generates risk flags for car-dependent transit access constraints (transitScore < 40)
 *   - 2026-12-28: Map wildfire and seismic provenance confidence strictly from
 *     DataLifecycleState (LIVE/CACHED -> CONFIRMED, STALE -> PROBABLE, UNAVAILABLE -> INFERRED).
 *   - 2026-09-10: Integrated Sentinel-2 Earth Observation (NDVI, canopy vigor, heat resilience)
 *     and statutory Copernicus/ESA open access license into dossier provenance.
 *   - 2026-12-29: Made parcel identity and statutory planning fields nullable so missing
 *     parcel data stays null, coctFY2025 runs only with valuation + zoning, flood catchment
 *     baseline requires a non-null suburb, and unresolved cadastre provenance reports UNVERIFIED.
 *
 * AI AGENT NOTES:
 *   - Never omit statutory CoCT advisory disclaimers on municipal rates
 *   - Coordinates must strictly adhere to EPSG:4326 [longitude, latitude]
 *   - Provenance items must document actual upstream licenses (ODbL, CC BY 4.0, CC0, Copernicus)
 * ============================================================
 */

import type { DataLifecycleState } from '@/services/DataGovernor';
import { GeospatialProviderRegistry } from '@/services/geospatialProviders/GeospatialProviderRegistry';
import { coctFY2025 } from '@/services/SpatialComputationService';
import type { OpenMeteoWeatherObservation } from '@/services/geospatialProviders/OpenMeteoWeatherProvider';
import type { PropertyFireRiskSummary } from '@/services/geospatialProviders/FirmsFireProvider';
import type { PropertySeismicRiskSummary } from '@/services/geospatialProviders/UsgsSeismicProvider';
import type { PropertyTransitSummary } from '@/services/geospatialProviders/OsmTransportProvider';
import type { PropertyEarthObservationSummary } from '@/services/geospatialProviders/StacSentinelProvider';

export type VerificationTier =
  | 'STATUTORY_VERIFIED'
  | 'SUBURB_BENCHMARK'
  | 'INDICATIVE_MODEL'
  | 'UNVERIFIED';

export interface FieldProvenanceEnvelope {
  source: string;
  datasetId: string;
  retrievedAt: string;
  verificationTier: VerificationTier;
  disclaimer?: string;
}

export interface SuburbValuationBenchmark {
  suburb: string;
  gv2022MedianZar: number | null;
  gv2025MedianZar: number | null;
  valueChangePct: number | null;
  medianLandExtentM2: number | null;
  medianBuildingAreaM2: number | null;
  residentialPropertyCount: number | null;
  provenance: FieldProvenanceEnvelope;
}

export interface FloodlineScreeningSummary {
  status:
    | 'INTERSECTS_OFFICIAL_FLOODLINE'
    | 'OUTSIDE_OFFICIAL_FLOODLINE'
    | 'WETLAND_INTERSECTION_ONLY'
    | 'DATA_NOT_RELEASED'
    | 'UPSTREAM_UNAVAILABLE';
  wetlandIntersects: boolean | null;
  wetlandDetails: {
    wetlandType: string | null;
    ecologicalCondition: string | null;
    catchment: string | null;
  } | null;
  officialFloodlineChecked: boolean;
  officialFloodlineIntersects: boolean | null;
  disclaimer: string;
  provenance: FieldProvenanceEnvelope;
}

export interface RainfallObservationContext {
  precipitationMm: number | null;
  rainfallIntensity: 'NONE' | 'LIGHT' | 'MODERATE' | 'HEAVY' | 'UNAVAILABLE';
  provenance: FieldProvenanceEnvelope;
}

export interface DossierProvenanceSummary {
  aggregateVerificationTier: VerificationTier;
  headerValue: string;
  statutoryTiers: {
    municipalValuation: VerificationTier;
    estimatedMonthlyRates: VerificationTier;
    floodline: VerificationTier;
    suburbBenchmark: VerificationTier;
  };
}

export interface DossierProvenanceItem {
  layer: string;
  source: string;
  datasetId: string;
  license: string;
  attribution: string;
  lifecycleState: DataLifecycleState;
  retrievedAt: string;
  confidence: 'CONFIRMED' | 'CORROBORATED' | 'PROBABLE' | 'INFERRED' | 'UNVERIFIED';
  verificationTier: VerificationTier;
}

export interface PropertySpatialDossier {
  propertyIdentity: {
    erfNumber: string | null;
    suburb: string | null;
    address: string | null;
    coordinates: [number, number]; // [lon, lat]
    assembledAt: string;
  };
  statutoryPlanning: {
    zoningCode: string | null;
    zoningDescription: string | null;
    municipalValuationZar: number | null;
    estimatedMonthlyRatesZar: number | null;
    applicableRebateZar: number | null;
    statutoryRatesBand: string | null;
    suburbBenchmark: SuburbValuationBenchmark | null;
    provenance: {
      municipalValuation: FieldProvenanceEnvelope;
      estimatedMonthlyRates: FieldProvenanceEnvelope;
      suburbBenchmark: FieldProvenanceEnvelope;
    };
  };
  environmentalContext: {
    weather: OpenMeteoWeatherObservation | null;
    fireRisk: PropertyFireRiskSummary | null;
    seismicRisk: PropertySeismicRiskSummary | null;
    earthObservation: PropertyEarthObservationSummary | null;
    floodVulnerabilityIndex: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH' | 'UNVERIFIED';
    floodlineScreening: FloodlineScreeningSummary;
    rainfallContext: RainfallObservationContext;
  };
  transportAccessibility: PropertyTransitSummary | null;
  compositeIntelligence: {
    compositeScore: number; // 0-100 overall score
    primaryOpportunities: string[];
    primaryRiskFlags: string[];
  };
  provenanceSummary: DossierProvenanceSummary;
  provenanceTrail: DossierProvenanceItem[];
}

export interface AssembleDossierOptions {
  fetchImpl?: typeof fetch;
  floodlineServiceUrl?: string | null;
  bypassCache?: boolean;
  timeoutMs?: number;
}

export interface AssembleDossierParams {
  erfNumber?: string | null;
  coordinates: [number, number]; // [longitude, latitude]
  address?: string | null;
  suburb?: string | null;
  zoningCode?: string | null;
  marketValuationZar?: number | null;
}

function resolveHazardConfidence(state: DataLifecycleState): DossierProvenanceItem['confidence'] {
  if (state === 'LIVE' || state === 'CACHED') {
    return 'CONFIRMED';
  }
  if (state === 'STALE') {
    return 'PROBABLE';
  }
  return 'INFERRED';
}

const COCT_SUBURB_VALUATIONS_FEATURESERVER =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer';
const COCT_WETLANDS_FEATURESERVER =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Wetlands/FeatureServer';
const COCT_QUERY_TIMEOUT_MS = 4500;
const COCT_CACHE_TTL_MS = 15 * 60 * 1000;
const COCT_CACHE_MAX_ENTRIES = 200;

const VERIFICATION_TIER_RANK: Record<VerificationTier, number> = {
  UNVERIFIED: 0,
  INDICATIVE_MODEL: 1,
  SUBURB_BENCHMARK: 2,
  STATUTORY_VERIFIED: 3,
};

const VERIFICATION_TIER_HEADER: Record<VerificationTier, string> = {
  STATUTORY_VERIFIED: 'statutory-verified',
  SUBURB_BENCHMARK: 'suburb-benchmark',
  INDICATIVE_MODEL: 'indicative-model',
  UNVERIFIED: 'unverified',
};

/**
 * Returns the lowest (most conservative) verification tier across a list of statutory fields.
 */
export function computeAggregateVerificationTier(tiers: VerificationTier[]): VerificationTier {
  if (tiers.length === 0) return 'UNVERIFIED';
  let lowest: VerificationTier = 'STATUTORY_VERIFIED';
  for (const tier of tiers) {
    if (VERIFICATION_TIER_RANK[tier] < VERIFICATION_TIER_RANK[lowest]) {
      lowest = tier;
    }
  }
  return lowest;
}

/**
 * Formats a VerificationTier for the x-capewise-provenance HTTP response header.
 */
export function formatProvenanceHeaderValue(tier: VerificationTier): string {
  return VERIFICATION_TIER_HEADER[tier];
}

interface TtlCacheEntry<T> {
  value: T;
  expiresAt: number;
}

interface ArcGisFeatureRecord {
  attributes?: Record<string, unknown>;
  properties?: Record<string, unknown>;
}

interface CoctWetlandQueryResult {
  reachable: boolean;
  intersects: boolean | null;
  details: {
    wetlandType: string | null;
    ecologicalCondition: string | null;
    catchment: string | null;
  } | null;
  retrievedAt: string;
}

interface CoctFloodlineQueryResult {
  configured: boolean;
  reachable: boolean;
  intersects: boolean | null;
  datasetId: string;
  source: string;
  retrievedAt: string;
}

function toFiniteNumberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toNonEmptyStringOrNull(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return null;
}

function buildSpatialPointQueryUrl(
  featureServerUrl: string,
  layerId: number,
  lon: number,
  lat: number,
  outFields: string
): string {
  const base = featureServerUrl.replace(/\/+$/, '');
  const queryParams = new URLSearchParams({
    geometry: `${lon},${lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields,
    outSR: '4326',
    returnGeometry: 'false',
    f: 'json',
    resultRecordCount: '5',
  });
  return `${base}/${layerId}/query?${queryParams.toString()}`;
}

function resolveRequestUrl(upstreamUrl: string): string {
  if (typeof window !== 'undefined') {
    return `/api/proxy?url=${encodeURIComponent(upstreamUrl)}`;
  }
  return upstreamUrl;
}

function getConfiguredFloodlineUrl(override?: string | null): string | null {
  if (override !== undefined) {
    return typeof override === 'string' && override.trim().startsWith('https://')
      ? override.trim()
      : null;
  }
  if (typeof process !== 'undefined' && typeof process.env?.COCT_FLOODLINES_FEATURESERVER_URL === 'string') {
    const envUrl = process.env.COCT_FLOODLINES_FEATURESERVER_URL.trim();
    if (envUrl.startsWith('https://')) {
      return envUrl;
    }
  }
  return null;
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const payload = (await response.json()) as Record<string, unknown>;
    if (payload && typeof payload === 'object' && 'error' in payload && payload.error) {
      throw new Error('ArcGIS upstream returned an error payload');
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

function extractArcGisRecords(payload: Record<string, unknown>): Record<string, unknown>[] {
  const features = payload.features;
  if (!Array.isArray(features)) return [];
  const records: Record<string, unknown>[] = [];
  for (const item of features as ArcGisFeatureRecord[]) {
    if (item && typeof item === 'object') {
      if (item.attributes && typeof item.attributes === 'object') {
        records.push(item.attributes);
      } else if (item.properties && typeof item.properties === 'object') {
        records.push(item.properties);
      }
    }
  }
  return records;
}

export class PropertySpatialContextService {
  private static instance: PropertySpatialContextService | null = null;
  private registry: GeospatialProviderRegistry;
  private suburbBenchmarkCache = new Map<string, TtlCacheEntry<SuburbValuationBenchmark | null>>();
  private wetlandCache = new Map<string, TtlCacheEntry<CoctWetlandQueryResult>>();
  private floodlineCache = new Map<string, TtlCacheEntry<CoctFloodlineQueryResult>>();

  private constructor() {
    this.registry = GeospatialProviderRegistry.getInstance();
  }

  public static getInstance(): PropertySpatialContextService {
    if (!PropertySpatialContextService.instance) {
      PropertySpatialContextService.instance = new PropertySpatialContextService();
    }
    return PropertySpatialContextService.instance;
  }

  public clearCaches(): void {
    this.suburbBenchmarkCache.clear();
    this.wetlandCache.clear();
    this.floodlineCache.clear();
  }

  private getCoordCacheKey(lon: number, lat: number): string {
    return `${lon.toFixed(4)},${lat.toFixed(4)}`;
  }

  private setBoundedCache<T>(map: Map<string, TtlCacheEntry<T>>, key: string, value: T): void {
    if (map.size >= COCT_CACHE_MAX_ENTRIES) {
      const oldestKey = map.keys().next().value;
      if (oldestKey !== undefined) {
        map.delete(oldestKey);
      }
    }
    map.set(key, { value, expiresAt: Date.now() + COCT_CACHE_TTL_MS });
  }

  private async querySuburbValuationBenchmark(
    lon: number,
    lat: number,
    options: AssembleDossierOptions
  ): Promise<SuburbValuationBenchmark | null> {
    const cacheKey = this.getCoordCacheKey(lon, lat);
    if (!options.bypassCache) {
      const cached = this.suburbBenchmarkCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return cached.value;
      }
    }

    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? COCT_QUERY_TIMEOUT_MS;
    const upstreamUrl = buildSpatialPointQueryUrl(
      COCT_SUBURB_VALUATIONS_FEATURESERVER,
      0,
      lon,
      lat,
      'OFFICIAL_SUBURB,GV2022_VAL,GV2025_VAL,MED_LAND_EXTENT_m2,MED_TOT_BLD_AREA_m2,NUM_RES_PROP'
    );
    const requestUrl = resolveRequestUrl(upstreamUrl);

    try {
      const payload = await fetchJsonWithTimeout(requestUrl, timeoutMs, fetchImpl);
      const records = extractArcGisRecords(payload);
      const first = records[0];
      if (!first) {
        if (!options.bypassCache) {
          this.setBoundedCache(this.suburbBenchmarkCache, cacheKey, null);
        }
        return null;
      }

      const retrievedAt = new Date().toISOString();
      const suburbName = toNonEmptyStringOrNull(first.OFFICIAL_SUBURB) ?? 'City of Cape Town';
      const gv2022MedianZar = toFiniteNumberOrNull(first.GV2022_VAL);
      const gv2025MedianZar = toFiniteNumberOrNull(first.GV2025_VAL);
      const valueChangePct =
        gv2022MedianZar !== null && gv2022MedianZar > 0 && gv2025MedianZar !== null
          ? Math.round(((gv2025MedianZar - gv2022MedianZar) / gv2022MedianZar) * 1000) / 10
          : null;

      const benchmark: SuburbValuationBenchmark = {
        suburb: suburbName,
        gv2022MedianZar,
        gv2025MedianZar,
        valueChangePct,
        medianLandExtentM2: toFiniteNumberOrNull(first.MED_LAND_EXTENT_m2),
        medianBuildingAreaM2: toFiniteNumberOrNull(first.MED_TOT_BLD_AREA_m2),
        residentialPropertyCount: toFiniteNumberOrNull(first.NUM_RES_PROP),
        provenance: {
          source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025',
          datasetId: 'cct-valuations-2022-2025',
          retrievedAt,
          verificationTier: 'SUBURB_BENCHMARK',
          disclaimer:
            'Suburb-level GV2022/GV2025 median valuation benchmark only; not a parcel-specific statutory valuation or binding rates basis.',
        },
      };

      if (!options.bypassCache) {
        this.setBoundedCache(this.suburbBenchmarkCache, cacheKey, benchmark);
      }
      return benchmark;
    } catch {
      return null;
    }
  }

  private async queryCoctWetlands(
    lon: number,
    lat: number,
    options: AssembleDossierOptions
  ): Promise<CoctWetlandQueryResult> {
    const cacheKey = this.getCoordCacheKey(lon, lat);
    if (!options.bypassCache) {
      const cached = this.wetlandCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return cached.value;
      }
    }

    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? COCT_QUERY_TIMEOUT_MS;
    const upstreamUrl = buildSpatialPointQueryUrl(
      COCT_WETLANDS_FEATURESERVER,
      0,
      lon,
      lat,
      'OBJECTID,WETLAND_TYPE,ECOLOGICAL_CONDITION,CATCHMENT'
    );
    const requestUrl = resolveRequestUrl(upstreamUrl);
    const retrievedAt = new Date().toISOString();

    try {
      const payload = await fetchJsonWithTimeout(requestUrl, timeoutMs, fetchImpl);
      const records = extractArcGisRecords(payload);
      const first = records[0];
      const result: CoctWetlandQueryResult = {
        reachable: true,
        intersects: records.length > 0,
        details: first
          ? {
              wetlandType: toNonEmptyStringOrNull(first.WETLAND_TYPE),
              ecologicalCondition: toNonEmptyStringOrNull(first.ECOLOGICAL_CONDITION),
              catchment: toNonEmptyStringOrNull(first.CATCHMENT),
            }
          : null,
        retrievedAt,
      };
      if (!options.bypassCache) {
        this.setBoundedCache(this.wetlandCache, cacheKey, result);
      }
      return result;
    } catch {
      return {
        reachable: false,
        intersects: null,
        details: null,
        retrievedAt,
      };
    }
  }

  private async queryOfficialFloodlines(
    lon: number,
    lat: number,
    options: AssembleDossierOptions
  ): Promise<CoctFloodlineQueryResult> {
    const configuredUrl = getConfiguredFloodlineUrl(options.floodlineServiceUrl);
    const retrievedAt = new Date().toISOString();
    if (!configuredUrl) {
      return {
        configured: false,
        reachable: false,
        intersects: null,
        datasetId: 'cct-official-floodlines-unpublished',
        source: 'City of Cape Town Open Data Portal — Official 1:50/1:100yr Floodlines (Unpublished)',
        retrievedAt,
      };
    }

    const cacheKey = `${configuredUrl}|${this.getCoordCacheKey(lon, lat)}`;
    if (!options.bypassCache) {
      const cached = this.floodlineCache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return cached.value;
      }
    }

    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? COCT_QUERY_TIMEOUT_MS;
    const upstreamUrl = buildSpatialPointQueryUrl(configuredUrl, 0, lon, lat, '*');
    const requestUrl = resolveRequestUrl(upstreamUrl);

    try {
      const payload = await fetchJsonWithTimeout(requestUrl, timeoutMs, fetchImpl);
      const records = extractArcGisRecords(payload);
      const result: CoctFloodlineQueryResult = {
        configured: true,
        reachable: true,
        intersects: records.length > 0,
        datasetId: 'cct-official-floodlines',
        source: 'City of Cape Town — Official Municipal 1:50/1:100yr Floodlines FeatureServer',
        retrievedAt,
      };
      if (!options.bypassCache) {
        this.setBoundedCache(this.floodlineCache, cacheKey, result);
      }
      return result;
    } catch {
      return {
        configured: true,
        reachable: false,
        intersects: null,
        datasetId: 'cct-official-floodlines',
        source: 'City of Cape Town — Official Municipal 1:50/1:100yr Floodlines FeatureServer (Unreachable)',
        retrievedAt,
      };
    }
  }

  /**
   * Assembles a comprehensive spatial intelligence dossier for a selected property parcel.
   */
  public async assemblePropertyDossier(
    params: AssembleDossierParams,
    options: AssembleDossierOptions = {}
  ): Promise<PropertySpatialDossier> {
    const [lon, lat] = params.coordinates;

    // Strict EPSG:4326, finite coordinate, and Null-Island guardrail
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new Error(`SpatialBoundaryFailure: Coordinates [${lon}, ${lat}] must be finite numbers.`);
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.');
    }
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error(`SpatialBoundaryFailure: Coordinates [${lon}, ${lat}] out of valid geographic bounds.`);
    }

    const normalizeOptionalString = (value?: string | null): string | null => {
      if (typeof value !== 'string') return null;
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : null;
    };

    const erf = normalizeOptionalString(params.erfNumber);
    const suburbInput = normalizeOptionalString(params.suburb);
    const addressInput = normalizeOptionalString(params.address);
    const zoning = normalizeOptionalString(params.zoningCode);
    const verifiedValuation =
      typeof params.marketValuationZar === 'number' &&
      Number.isFinite(params.marketValuationZar) &&
      params.marketValuationZar > 0
        ? params.marketValuationZar
        : null;

    // 1. Statutory municipal calculations via canonical coctFY2025() ONLY when both verified parcel valuation and zoning exist
    const ratesResult = verifiedValuation !== null && zoning !== null ? coctFY2025(verifiedValuation, zoning) : null;

    // 2. Parallel fetch across CoCT Open Data and external environmental providers with fail-soft guarantees
    const weatherProvider = this.registry.getWeatherProvider();
    const fireProvider = this.registry.getFireProvider();
    const seismicProvider = this.registry.getSeismicProvider();
    const transportProvider = this.registry.getTransportProvider();
    const eoProvider = this.registry.getStacSentinelProvider();

    const [
      weatherRes,
      fireRes,
      seismicRes,
      transportRes,
      eoRes,
      suburbBenchmarkRes,
      wetlandRes,
      officialFloodlineRes,
    ] = await Promise.allSettled([
      weatherProvider ? weatherProvider.getObservation(lon, lat) : Promise.reject('Weather provider unconfigured'),
      fireProvider ? fireProvider.getPropertyFireRisk(lon, lat) : Promise.reject('Fire provider unconfigured'),
      seismicProvider ? seismicProvider.getPropertySeismicRisk(lon, lat) : Promise.reject('Seismic provider unconfigured'),
      transportProvider ? transportProvider.getPropertyTransitSummary(lon, lat, 800) : Promise.reject('Transport provider unconfigured'),
      eoProvider ? eoProvider.getParcelObservation(lon, lat) : Promise.reject('EO provider unconfigured'),
      this.querySuburbValuationBenchmark(lon, lat, options),
      this.queryCoctWetlands(lon, lat, options),
      this.queryOfficialFloodlines(lon, lat, options),
    ]);

    const nowIso = new Date().toISOString();

    const weatherData = weatherRes.status === 'fulfilled' ? weatherRes.value.data : null;
    const weatherState = weatherRes.status === 'fulfilled' ? weatherRes.value.state : 'UNAVAILABLE';

    const fireData = fireRes.status === 'fulfilled' ? fireRes.value.data : null;
    const fireState = fireRes.status === 'fulfilled' ? fireRes.value.state : 'UNAVAILABLE';

    const seismicData = seismicRes.status === 'fulfilled' ? seismicRes.value.data : null;
    const seismicState = seismicRes.status === 'fulfilled' ? seismicRes.value.state : 'UNAVAILABLE';

    const transportData = transportRes.status === 'fulfilled' ? transportRes.value.data : null;
    const transportState = transportRes.status === 'fulfilled' ? transportRes.value.state : 'UNAVAILABLE';

    const eoData = eoRes.status === 'fulfilled' ? eoRes.value.data : null;
    const eoState = eoRes.status === 'fulfilled' ? eoRes.value.state : 'UNAVAILABLE';

    const suburbBenchmark = suburbBenchmarkRes.status === 'fulfilled' ? suburbBenchmarkRes.value : null;
    const wetlandResult: CoctWetlandQueryResult =
      wetlandRes.status === 'fulfilled'
        ? wetlandRes.value
        : { reachable: false, intersects: null, details: null, retrievedAt: nowIso };
    const officialFloodlineResult: CoctFloodlineQueryResult =
      officialFloodlineRes.status === 'fulfilled'
        ? officialFloodlineRes.value
        : {
            configured: false,
            reachable: false,
            intersects: null,
            datasetId: 'cct-official-floodlines-unpublished',
            source: 'City of Cape Town Open Data Portal — Official 1:50/1:100yr Floodlines (Unpublished)',
            retrievedAt: nowIso,
          };

    const suburb = suburbInput ?? suburbBenchmark?.suburb ?? null;
    const address = addressInput ?? (erf !== null && suburb !== null ? `Erf ${erf}, ${suburb}` : null);

    // 3. Per-field statutory provenance envelopes
    const valuationProvenance: FieldProvenanceEnvelope =
      verifiedValuation !== null
        ? {
            source: 'City of Cape Town Municipal Valuation Roll (Parcel Record)',
            datasetId: 'coct-gv2025-parcel-valuation',
            retrievedAt: nowIso,
            verificationTier: 'STATUTORY_VERIFIED',
          }
        : {
            source: 'Unavailable — No Verified Parcel Valuation Provided',
            datasetId: 'coct-gv2025-parcel-valuation-unavailable',
            retrievedAt: nowIso,
            verificationTier: 'UNVERIFIED',
            disclaimer:
              'Parcel-level statutory valuation is unavailable. Suburb medians are never substituted for parcel valuations or binding rates.',
          };

    const ratesProvenance: FieldProvenanceEnvelope =
      ratesResult !== null
        ? {
            source: 'City of Cape Town FY2025/26 Statutory Rates Schedule (coctFY2025)',
            datasetId: 'coct-mpra-rates-schedule',
            retrievedAt: nowIso,
            verificationTier: 'STATUTORY_VERIFIED',
            disclaimer:
              'Advisory estimate computed from parcel valuation under CoCT MPRA sliding scales; verify against official municipal account.',
          }
        : {
            source: 'Unavailable — Requires Verified Parcel Valuation',
            datasetId: 'coct-mpra-rates-schedule-unavailable',
            retrievedAt: nowIso,
            verificationTier: 'UNVERIFIED',
            disclaimer:
              'Monthly municipal rates and rebates cannot be computed without a verified parcel statutory valuation.',
          };

    const suburbBenchmarkProvenance: FieldProvenanceEnvelope = suburbBenchmark
      ? suburbBenchmark.provenance
      : {
          source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (Unavailable)',
          datasetId: 'cct-valuations-2022-2025',
          retrievedAt: nowIso,
          verificationTier: 'UNVERIFIED',
          disclaimer: 'Suburb-level GV2022/GV2025 valuation benchmark could not be retrieved from CoCT Open Data Portal.',
        };

    // 4. Spatial Floodline & Wetlands Screening (fail-closed when official 1:50/1:100yr floodlines are absent)
    let floodIndex: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH' | 'UNVERIFIED';
    let floodlineStatus: FloodlineScreeningSummary['status'];
    let floodlineDisclaimer: string;
    let floodlineProvenance: FieldProvenanceEnvelope;

    if (officialFloodlineResult.configured && officialFloodlineResult.reachable) {
      if (officialFloodlineResult.intersects) {
        floodIndex = 'HIGH';
        floodlineStatus = 'INTERSECTS_OFFICIAL_FLOODLINE';
        floodlineDisclaimer =
          'Parcel coordinates intersect a published City of Cape Town municipal floodline polygon. Confirm setback compliance with Catchment, Stormwater & River Management.';
      } else if (wetlandResult.intersects) {
        floodIndex = 'ELEVATED';
        floodlineStatus = 'OUTSIDE_OFFICIAL_FLOODLINE';
        floodlineDisclaimer =
          'Outside published municipal floodline polygon, but coordinates intersect a delineated CoCT wetland buffer.';
      } else {
        floodIndex = 'LOW';
        floodlineStatus = 'OUTSIDE_OFFICIAL_FLOODLINE';
        floodlineDisclaimer =
          'Outside published municipal floodline and CoCT wetland polygons at screening resolution. Site-specific drainage confirmation remains advised.';
      }
      floodlineProvenance = {
        source: officialFloodlineResult.source,
        datasetId: officialFloodlineResult.datasetId,
        retrievedAt: officialFloodlineResult.retrievedAt,
        verificationTier: 'STATUTORY_VERIFIED',
        disclaimer: floodlineDisclaimer,
      };
    } else if (officialFloodlineResult.configured && !officialFloodlineResult.reachable) {
      floodIndex = 'UNVERIFIED';
      floodlineStatus = 'UPSTREAM_UNAVAILABLE';
      floodlineDisclaimer =
        'Official municipal 1:50/1:100-year floodline service did not respond — floodline exposure cannot be verified.';
      floodlineProvenance = {
        source: officialFloodlineResult.source,
        datasetId: officialFloodlineResult.datasetId,
        retrievedAt: officialFloodlineResult.retrievedAt,
        verificationTier: 'UNVERIFIED',
        disclaimer: floodlineDisclaimer,
      };
    } else {
      // Official 1:50/1:100yr floodline layer is unpublished: fail closed to UNVERIFIED
      floodIndex = 'UNVERIFIED';
      if (wetlandResult.reachable && wetlandResult.intersects) {
        floodlineStatus = 'WETLAND_INTERSECTION_ONLY';
        floodlineDisclaimer =
          'Coordinates intersect a delineated City of Cape Town wetland, but official 1:50/1:100-year municipal floodlines are not published in the Open Data Portal — floodline risk remains UNVERIFIED.';
      } else if (!wetlandResult.reachable) {
        floodlineStatus = 'UPSTREAM_UNAVAILABLE';
        floodlineDisclaimer =
          'CoCT wetlands layer was unreachable and official 1:50/1:100-year municipal floodlines are unpublished — floodline risk is UNVERIFIED.';
      } else {
        floodlineStatus = 'DATA_NOT_RELEASED';
        floodlineDisclaimer =
          'No CoCT wetland intersection detected, but official 1:50/1:100-year municipal floodlines are not published in the City of Cape Town Open Data Portal — floodline risk remains UNVERIFIED.';
      }
      floodlineProvenance = {
        source: wetlandResult.reachable
          ? 'City of Cape Town Open Data Portal — Wetlands (Official 1:50/1:100yr Floodlines Unpublished)'
          : officialFloodlineResult.source,
        datasetId: wetlandResult.reachable ? 'cct-wetlands' : officialFloodlineResult.datasetId,
        retrievedAt: wetlandResult.retrievedAt,
        verificationTier: 'UNVERIFIED',
        disclaimer: floodlineDisclaimer,
      };
    }

    const floodlineScreening: FloodlineScreeningSummary = {
      status: floodlineStatus,
      wetlandIntersects: wetlandResult.intersects,
      wetlandDetails: wetlandResult.details,
      officialFloodlineChecked: officialFloodlineResult.configured && officialFloodlineResult.reachable,
      officialFloodlineIntersects: officialFloodlineResult.intersects,
      disclaimer: floodlineDisclaimer,
      provenance: floodlineProvenance,
    };

    // Report Open-Meteo rainfall separately from statutory floodline screening
    const precipitationMm = weatherData ? weatherData.precipitationMm : null;
    let rainfallIntensity: RainfallObservationContext['rainfallIntensity'] = 'UNAVAILABLE';
    if (precipitationMm !== null) {
      if (precipitationMm > 15) rainfallIntensity = 'HEAVY';
      else if (precipitationMm > 5) rainfallIntensity = 'MODERATE';
      else if (precipitationMm > 0.5) rainfallIntensity = 'LIGHT';
      else rainfallIntensity = 'NONE';
    }

    const rainfallContext: RainfallObservationContext = {
      precipitationMm,
      rainfallIntensity,
      provenance: {
        source: 'Open-Meteo Weather API',
        datasetId: 'open-meteo-precipitation',
        retrievedAt: nowIso,
        verificationTier: weatherData ? 'INDICATIVE_MODEL' : 'UNVERIFIED',
        disclaimer:
          'Current precipitation observation only; does not substitute for statutory 1:50/1:100-year floodline delineation.',
      },
    };

    // 5. Derive opportunities and risk flags
    const opportunities: string[] = [];
    const riskFlags: string[] = [];

    if (transportData && transportData.transitScore >= 60) {
      opportunities.push(`Strong multimodal connectivity (Transit Score: ${transportData.transitScore}/100, nearest stop: ${transportData.nearestTransitStop?.name || 'Local Stop'}).`);
    } else if (transportData && transportData.transitScore < 40) {
      riskFlags.push(`Transit Access Constraint: Below-average accessibility score (${transportData.transitScore}/100); car-dependent transit corridor.`);
    }
    if (zoning && (zoning.startsWith('GB') || zoning.startsWith('MU'))) {
      opportunities.push('High-density mixed-use or commercial development allowances under City of Cape Town DMS.');
    }
    if (ratesResult && ratesResult.exemptValueZar > 0) {
      opportunities.push(`Statutory residential municipal rebate of R${ratesResult.exemptValueZar.toLocaleString()} applies.`);
    }

    // Earth Observation derived opportunities & risks
    if (eoData) {
      if (eoData.ndvi !== null && eoData.ndvi > 0.5) {
        opportunities.push(`High vegetative canopy vigor (NDVI: ${eoData.ndvi.toFixed(2)}) supports microclimate cooling and urban biodiversity.`);
      }
      if (eoData.urbanHeatResilienceIndex === 'VULNERABLE' && eoData.ndvi !== null) {
        riskFlags.push(`Urban Heat Vulnerability: Minimal vegetative canopy (NDVI: ${eoData.ndvi.toFixed(2)}) indicates heightened surface heat island exposure.`);
      }
      if (eoData.burnScarRiskTier === 'HIGH') {
        riskFlags.push(`Burn Scar / Vegetation Depletion: Depressed photosynthetic signal indicates potential burn scar or severe vegetative depletion.`);
      } else if (eoData.burnScarRiskTier === 'ELEVATED') {
        riskFlags.push(`Vegetation Fuel Load: Elevated combustible dry-season biomass adjacent to wildland interface.`);
      }
    }

    if (fireData && (fireData.wuiRiskTier === 'HIGH' || fireData.wuiRiskTier === 'EXTREME')) {
      riskFlags.push(`Wildfire Hazard: Situated in elevated ${fireData.wuiRiskTier} urban-wildland interface risk zone.`);
    }
    if (wetlandResult.intersects) {
      const wetlandLabel = wetlandResult.details?.wetlandType || 'Delineated CoCT wetland';
      riskFlags.push(`Hydrological Buffer: Coordinates intersect ${wetlandLabel} (CoCT Wetlands layer).`);
    }
    if (floodIndex === 'HIGH') {
      riskFlags.push('Official Floodline Intersection: Parcel intersects a published municipal floodline polygon.');
    }
    if (precipitationMm !== null && precipitationMm > 5) {
      riskFlags.push(`Active Rainfall Observation: Open-Meteo reports ${precipitationMm}mm precipitation (separate from statutory floodline status).`);
    }
    if (seismicData && seismicData.nearestFaultDistanceEstimateKm < 15) {
      riskFlags.push(`Geological Context: Within ~${seismicData.nearestFaultDistanceEstimateKm}km of ${seismicData.nearestFaultZone}.`);
    }

    // 6. Compute aggregate statutory verification tier
    const aggregateVerificationTier = computeAggregateVerificationTier([
      valuationProvenance.verificationTier,
      ratesProvenance.verificationTier,
      floodlineProvenance.verificationTier,
    ]);

    const provenanceSummary: DossierProvenanceSummary = {
      aggregateVerificationTier,
      headerValue: formatProvenanceHeaderValue(aggregateVerificationTier),
      statutoryTiers: {
        municipalValuation: valuationProvenance.verificationTier,
        estimatedMonthlyRates: ratesProvenance.verificationTier,
        floodline: floodlineProvenance.verificationTier,
        suburbBenchmark: suburbBenchmarkProvenance.verificationTier,
      },
    };

    // 7. Build Provenance Trail (never stamp CONFIRMED on unverified statutory fields)
    const hasResolvedCadastre = erf !== null;
    const provenanceTrail: DossierProvenanceItem[] = [
      {
        layer: 'Statutory Municipal Cadastre & Valuation',
        source: 'City of Cape Town Municipal Cadastre & Zoning Roll',
        datasetId: 'coct-cadastral-parcel-identity',
        license: 'OGL-CCT Open Government Licence',
        attribution: 'City of Cape Town Open Data Portal',
        lifecycleState: hasResolvedCadastre ? 'STATIC' : 'UNAVAILABLE',
        retrievedAt: nowIso,
        confidence: hasResolvedCadastre ? 'CONFIRMED' : 'UNVERIFIED',
        verificationTier: hasResolvedCadastre ? 'STATUTORY_VERIFIED' : 'UNVERIFIED',
      },
      {
        layer: 'Statutory Municipal Parcel Valuation & Rates',
        source: valuationProvenance.source,
        datasetId: valuationProvenance.datasetId,
        license: 'OGL-CCT Open Government Licence',
        attribution: 'City of Cape Town Municipal Valuations Directorate',
        lifecycleState: verifiedValuation !== null ? 'LIVE' : 'UNAVAILABLE',
        retrievedAt: nowIso,
        confidence: verifiedValuation !== null ? 'CONFIRMED' : 'UNVERIFIED',
        verificationTier: valuationProvenance.verificationTier,
      },
      {
        layer: 'Suburb Valuation Benchmark (GV2022/GV2025)',
        source: suburbBenchmarkProvenance.source,
        datasetId: suburbBenchmarkProvenance.datasetId,
        license: 'Local Government Municipal Property Rates Act / CoCT Open Data',
        attribution: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025',
        lifecycleState: suburbBenchmark ? 'LIVE' : 'UNAVAILABLE',
        retrievedAt: suburbBenchmarkProvenance.retrievedAt,
        confidence: suburbBenchmark ? 'CORROBORATED' : 'INFERRED',
        verificationTier: suburbBenchmarkProvenance.verificationTier,
      },
      {
        layer: 'Hydrological Wetlands & Municipal Floodlines',
        source: floodlineProvenance.source,
        datasetId: floodlineProvenance.datasetId,
        license: 'CC-BY-4.0 / CoCT Open Data Policy',
        attribution: 'City of Cape Town — Biodiversity Management & Catchment Management',
        lifecycleState: officialFloodlineResult.reachable || wetlandResult.reachable ? 'LIVE' : 'UNAVAILABLE',
        retrievedAt: floodlineProvenance.retrievedAt,
        confidence: floodlineProvenance.verificationTier === 'STATUTORY_VERIFIED' ? 'CONFIRMED' : 'UNVERIFIED',
        verificationTier: floodlineProvenance.verificationTier,
      },
      {
        layer: 'Live Weather & Precipitation',
        source: 'Open-Meteo Weather API',
        datasetId: 'open-meteo-weather',
        license: 'CC BY 4.0',
        attribution: 'Weather data by Open-Meteo.com (CC BY 4.0)',
        lifecycleState: weatherState,
        retrievedAt: nowIso,
        confidence: weatherData ? 'CONFIRMED' : 'INFERRED',
        verificationTier: weatherData ? 'INDICATIVE_MODEL' : 'UNVERIFIED',
      },
      {
        layer: 'Sentinel-2 Multispectral & NDVI Vegetation Health',
        source: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
        datasetId: 'copernicus-sentinel-2-l2a',
        license: 'Copernicus Open Access / CC BY 4.0',
        attribution: 'Contains modified Copernicus Sentinel data (ESA) processed via STAC',
        lifecycleState: eoState,
        retrievedAt: nowIso,
        confidence: eoData ? 'CONFIRMED' : 'INFERRED',
        verificationTier: eoData ? 'INDICATIVE_MODEL' : 'UNVERIFIED',
      },
      {
        layer: 'Wildfire Hotspots & WUI Risk',
        source: 'NASA EOSDIS FIRMS / CSIR AFIS',
        datasetId: 'nasa-firms-viirs',
        license: 'US Gov Public Domain / CC0',
        attribution: 'NASA FIRMS (EOSDIS) / CSIR Western Cape Fire Watch',
        lifecycleState: fireState,
        retrievedAt: nowIso,
        confidence: resolveHazardConfidence(fireState),
        verificationTier: fireData ? 'INDICATIVE_MODEL' : 'UNVERIFIED',
      },
      {
        layer: 'Regional Faults & Seismic History',
        source: 'USGS Earthquake Hazards / Council for Geoscience',
        datasetId: 'usgs-earthquake-hazards',
        license: 'US Gov Public Domain',
        attribution: 'Data courtesy of U.S. Geological Survey / Council for Geoscience',
        lifecycleState: seismicState,
        retrievedAt: nowIso,
        confidence: resolveHazardConfidence(seismicState),
        verificationTier: seismicData ? 'INDICATIVE_MODEL' : 'UNVERIFIED',
      },
      {
        layer: 'Transport & Walkability Network',
        source: 'OpenStreetMap contributors',
        datasetId: 'osm-overpass-transit',
        license: 'ODbL 1.0',
        attribution: '© OpenStreetMap contributors (ODbL 1.0)',
        lifecycleState: transportState,
        retrievedAt: nowIso,
        confidence: transportData ? 'CORROBORATED' : 'INFERRED',
        verificationTier: transportData ? 'INDICATIVE_MODEL' : 'UNVERIFIED',
      },
    ];

    // Compute holistic composite score (0-100)
    let composite = 70; // baseline
    if (transportData) composite += (transportData.transitScore - 50) * 0.2;
    if (fireData?.wuiRiskTier === 'EXTREME') composite -= 15;
    else if (fireData?.wuiRiskTier === 'HIGH') composite -= 8;
    if (floodIndex === 'HIGH') composite -= 10;
    if (eoData) {
      if (eoData.canopyHealthRating === 'EXCELLENT') composite += 4;
      else if (eoData.urbanHeatResilienceIndex === 'VULNERABLE') composite -= 4;
    }
    composite = Math.max(10, Math.min(95, Math.round(composite)));

    return {
      propertyIdentity: {
        erfNumber: erf,
        suburb,
        address,
        coordinates: [lon, lat],
        assembledAt: nowIso,
      },
      statutoryPlanning: {
        zoningCode: zoning,
        zoningDescription: ratesResult ? (ratesResult.band?.name || 'Single Residential / General') : null,
        municipalValuationZar: verifiedValuation,
        estimatedMonthlyRatesZar: ratesResult ? ratesResult.monthlyPropertyRatesZar : null,
        applicableRebateZar: ratesResult ? ratesResult.exemptValueZar : null,
        statutoryRatesBand: ratesResult ? (ratesResult.band?.tier || ratesResult.band?.name || 'Standard Band') : null,
        suburbBenchmark,
        provenance: {
          municipalValuation: valuationProvenance,
          estimatedMonthlyRates: ratesProvenance,
          suburbBenchmark: suburbBenchmarkProvenance,
        },
      },
      environmentalContext: {
        weather: weatherData,
        fireRisk: fireData,
        seismicRisk: seismicData,
        earthObservation: eoData,
        floodVulnerabilityIndex: floodIndex,
        floodlineScreening,
        rainfallContext,
      },
      transportAccessibility: transportData,
      compositeIntelligence: {
        compositeScore: composite,
        primaryOpportunities: opportunities,
        primaryRiskFlags: riskFlags,
      },
      provenanceSummary,
      provenanceTrail,
    };
  }
}

export const propertySpatialContextService = PropertySpatialContextService.getInstance();
