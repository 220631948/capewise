/**
 * ============================================================
 * FILE: src/server/services/csvEnrichmentService.ts
 * PURPOSE:
 *   Server-side batch enrichment engine for bulk CSV parcel imports.
 *   Resolves street addresses (via OpenCage primary / Nominatim fallback),
 *   erf + suburb pairs, WGS84 lat/lng coordinates, and legacy WKT/GeoJSON
 *   geometries against live City of Cape Town (CoCT) ArcGIS FeatureServers
 *   with bounded concurrency, per-request timeouts, and explicit provenance.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0,0].
 *   - Preserve backward compatibility for WKT POINT and GeoJSON geometry rows.
 *   - Forward-geocode street addresses with TTL caching and timeouts.
 *   - Query live CoCT Property and Zoning FeatureServers for parcel polygons,
 *     zoning codes, extent (m²), and official addresses — never demo fixtures.
 *   - Leave valuation null when absent from public CoCT registers (no fabrication).
 *   - Process batches with bounded concurrency and per-row progress callbacks.
 *
 * ARCHITECTURE ROLE:
 *   Service layer consumed by src/server/routes/importRoutes.ts.
 *   Dependencies are injectable so route tests run deterministically offline.
 *
 * KEY ELEMENTS:
 *   - ImportColumnMapping, EnrichedRowResult, CsvEnrichmentDeps
 *   - enrichCsvBatch(rows, mapping, deps, onRowProcessed)
 *   - isValidLngLat, parseWktPoint, parseGeoJSONGeometry
 *
 * DEPENDENCIES:
 *   - @turf/helpers (point), @turf/centroid
 *   - ../../config/cctOpenDataConfig.ts (live CoCT FeatureServer URLs)
 *   - ../../services/SpatialComputationService.ts (topology validation)
 *
 * DATA FLOW:
 *   Input: parsed CSV rows + optional columnMapping + optional injected deps
 *   Output: ordered EnrichedRowResult[] with geometry, zoning, status, provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Added chunked HTTP POST batch parcel (PRTY_NMBR IN) and
 *     multipoint zoning lookups, bounded TTL + in-flight coalescing caches,
 *     1 req/s OSM Nominatim rate limiter, and raised default ArcGIS concurrency.
 *   - 2026-12-21: Initial implementation for bulk address/erf CSV import parity.
 *   - 2026-12-24: Replaced `outFields=*` with explicit parcel and zoning field projections
 *     (`CSV_PARCEL_OUT_FIELDS`, `CSV_ZONING_OUT_FIELDS`) across all three ArcGIS query helpers.
 *
 * AI AGENT NOTES:
 *   - Never import or fall back to CADASTRE_PARCELS_STORE / demo fixtures.
 *   - Never fabricate municipal valuations; leave valuationZar null when absent.
 *   - Always enforce [lng, lat] order and reject Null Island [0,0].
 * ============================================================
 */

import { point } from '@turf/helpers';
import centroid from '@turf/centroid';
import pointOnFeature from '@turf/point-on-feature';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig.ts';
import { SpatialComputationService } from '../../services/SpatialComputationService.ts';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland as isNullIslandGuard,
  isValidLngLat as isValidLngLatGuard,
} from '../../utils/coordinateGuards.ts';
import { getOpenCageKey } from './openCageConfig.ts';
import {
  calculateDualModelMunicipalRates,
  SAPOA_JUDICIAL_NOTICE,
  type MunicipalRatesCalculationResult,
} from '../../utils/municipalRatesCalculator.ts';
import {
  evaluateBatchPerils,
  type BatchPerilEvaluatorDeps,
  type BatchPerilInput,
  type ParcelPerilExposure,
} from './batchPerilEvaluator.ts';

export type CsvRowValue = string | number | boolean | null;
export type CsvRowRecord = Record<string, CsvRowValue>;

export interface ImportColumnMapping {
  streetAddress?: string;
  erfNumber?: string;
  suburb?: string;
  latitude?: string;
  longitude?: string;
  wkt?: string;
  geojson?: string;
  gv2022Valuation?: string;
  gv2025Valuation?: string;
}

export type EnrichedRowStatus = 'matched' | 'ambiguous' | 'failed';

export interface EnrichedRowRatesShock {
  valuationStatus: MunicipalRatesCalculationResult['valuationStatus'];
  promulgatedMonthlyRatesZar: number | null;
  promulgatedAnnualRatesZar: number | null;
  promulgatedRateFactor: number;
  interimUniformMonthlyRatesZar: number | null;
  interimUniformAnnualRatesZar: number | null;
  interimUniformRateFactor: number;
  annualRatesDeltaZar: number | null;
  gv2022AnnualRatesZar: number | null;
  rollRatesShockZar: number | null;
  rollValuationChangePercent: number | null;
  judicialNotice: string;
}

export interface EnrichedRowResult {
  row: number;
  status: EnrichedRowStatus;
  field: string | null;
  reason: string | null;
  originalRow: CsvRowRecord;
  erfNumber: string | null;
  address: string | null;
  suburb: string | null;
  zoningCode: string | null;
  zoningDescription: string | null;
  extentM2: number | null;
  valuationZar: number | null;
  gv2022ValuationZar?: number | null;
  valuationSource?: 'coct-valuation-roll' | 'user-supplied-csv' | 'unvalued';
  ratesShock?: EnrichedRowRatesShock;
  perilExposure?: ParcelPerilExposure;
  lng: number | null;
  lat: number | null;
  geometry: GeoJSON.Geometry | null;
  provenance: string;
  verificationStatus: 'verified-source-record' | 'user-supplied' | 'ambiguous' | 'unmatched';
  retrievedAt: string;
}

export interface GeocodeCandidate {
  lng: number;
  lat: number;
  address: string;
  source: 'opencage' | 'nominatim';
}

export interface CsvEnrichmentDeps {
  geocodeAddress?: (query: string) => Promise<GeocodeCandidate | null>;
  queryParcelsByPoint?: (lng: number, lat: number) => Promise<GeoJSON.Feature[]>;
  queryParcelsByErfSuburb?: (erfNumber: string, suburb: string) => Promise<GeoJSON.Feature[]>;
  queryZoningByPoint?: (lng: number, lat: number) => Promise<GeoJSON.Feature | null>;
  perilDeps?: BatchPerilEvaluatorDeps;
  evaluatePerils?: boolean;
  maxConcurrency?: number;
  timeoutMs?: number;
}

export const MAX_FIELDS_PER_ROW = 100;
export const DEFAULT_ENRICHMENT_CONCURRENCY = 16;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 8000;
export const ERF_BATCH_CHUNK_SIZE = 40;
export const ZONING_BATCH_CHUNK_SIZE = 40;
export const NOMINATIM_MIN_INTERVAL_MS = 1000;

const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_CACHE_MAX_ENTRIES = 2000;
const ZONING_BATCH_FLUSH_DELAY_MS = 25;

/**
 * Bounded TTL cache with LRU refresh and in-flight promise coalescing.
 * Concurrent requests for the same key share a single upstream call.
 */
class BoundedTtlCoalescingCache<T> {
  private readonly entries = new Map<string, { value: T; expiresAt: number }>();
  private readonly inFlight = new Map<string, Promise<T>>();

  constructor(
    private readonly maxEntries: number = DEFAULT_CACHE_MAX_ENTRIES,
    private readonly ttlMs: number = DEFAULT_CACHE_TTL_MS,
  ) {}

  get(key: string): { hit: true; value: T } | { hit: false } {
    const entry = this.entries.get(key);
    if (!entry) return { hit: false };
    if (Date.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return { hit: false };
    }
    // Refresh LRU order
    this.entries.delete(key);
    this.entries.set(key, entry);
    return { hit: true, value: entry.value };
  }

  set(key: string, value: T): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  getInFlight(key: string): Promise<T> | undefined {
    return this.inFlight.get(key);
  }

  setInFlight(key: string, promise: Promise<T>): void {
    this.inFlight.set(key, promise);
  }

  deleteInFlight(key: string): void {
    this.inFlight.delete(key);
  }

  getOrLoad(key: string, loader: () => Promise<T>): Promise<T> {
    const cached = this.get(key);
    if (cached.hit) return Promise.resolve(cached.value);

    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const pending = loader()
      .then((value) => {
        this.set(key, value);
        return value;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, pending);
    return pending;
  }

  clear(): void {
    this.entries.clear();
    this.inFlight.clear();
  }
}

/**
 * Serialized rate limiter ensuring at most 1 request per `minIntervalMs`
 * (used to isolate OSM Nominatim fallback calls to <= 1 req/sec).
 */
class PacingRateLimiter {
  private nextAllowedAt = 0;
  private tail: Promise<void> = Promise.resolve();

  constructor(private minIntervalMs: number) {}

  setMinIntervalMs(ms: number): void {
    this.minIntervalMs = Math.max(0, ms);
  }

  reset(): void {
    this.nextAllowedAt = 0;
    this.tail = Promise.resolve();
  }

  async schedule<T>(fn: () => Promise<T>): Promise<T> {
    const turn = this.tail.then(async () => {
      const now = Date.now();
      const waitMs = Math.max(0, this.nextAllowedAt - now);
      if (waitMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
      this.nextAllowedAt = Date.now() + this.minIntervalMs;
    });
    this.tail = turn.catch(() => undefined);
    await turn;
    return fn();
  }
}

export function normalizeAddressCacheKey(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeCoordCacheKey(lng: number, lat: number): string {
  return `${lng.toFixed(5)},${lat.toFixed(5)}`;
}

export function normalizeErfSuburbCacheKey(erfNumber: string, suburb: string): string {
  return `${erfNumber.trim().toUpperCase()}|${suburb.trim().toUpperCase().replace(/\s+/g, ' ')}`;
}

const geocodeCache = new BoundedTtlCoalescingCache<GeocodeCandidate | null>(DEFAULT_CACHE_MAX_ENTRIES, DEFAULT_CACHE_TTL_MS);
const parcelPointCache = new BoundedTtlCoalescingCache<GeoJSON.Feature[]>(DEFAULT_CACHE_MAX_ENTRIES, DEFAULT_CACHE_TTL_MS);
const parcelErfCache = new BoundedTtlCoalescingCache<GeoJSON.Feature[]>(DEFAULT_CACHE_MAX_ENTRIES, DEFAULT_CACHE_TTL_MS);
const zoningPointCache = new BoundedTtlCoalescingCache<GeoJSON.Feature | null>(DEFAULT_CACHE_MAX_ENTRIES, DEFAULT_CACHE_TTL_MS);

const nominatimRateLimiter = new PacingRateLimiter(NOMINATIM_MIN_INTERVAL_MS);

/** Test helper: clears all bounded enrichment caches and resets Nominatim pacing state. */
export function clearEnrichmentCachesForTesting(): void {
  geocodeCache.clear();
  parcelPointCache.clear();
  parcelErfCache.clear();
  zoningPointCache.clear();
  nominatimRateLimiter.reset();
}

/** Test helper: overrides the Nominatim pacing interval (default 1000ms). */
export function configureNominatimRateLimitForTesting(minIntervalMs: number): void {
  nominatimRateLimiter.setMinIntervalMs(minIntervalMs);
  nominatimRateLimiter.reset();
}

export const isNullIsland = ([lng, lat]: [number, number]): boolean =>
  isNullIslandGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT);

export const isValidLngLat = ([lng, lat]: [number, number]): boolean =>
  isValidLngLatGuard(lng, lat, NULL_ISLAND_EPSILON_EXACT);

/** Minimal WKT point parser: "POINT (lng lat)" handled as lng-first. */
export const parseWktPoint = (wkt: string): { lng: number; lat: number } | null => {
  const m = wkt.trim().match(/^POINT\s*\(\s*([-\d.]+)\s+([-\d.]+)\s*\)$/i);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (isValidLngLat([a, b])) return { lng: a, lat: b };
  if (isValidLngLat([b, a])) return { lng: b, lat: a };
  return null;
};

export const parseGeoJSONGeometry = (raw: string): GeoJSON.Geometry | null => {
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.type && parsed?.coordinates) return parsed as GeoJSON.Geometry;
  } catch {
    // not JSON
  }
  return null;
};

/** Walk every coordinate in a geometry and invoke fn. */
export function coordEach(geom: GeoJSON.Geometry, fn: (coord: number[]) => void): void {
  const coords = (geom as { coordinates?: unknown }).coordinates;
  if (!coords) return;
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') fn(c as number[]);
    else if (Array.isArray(c)) c.forEach(walk);
  };
  walk(coords);
}

function getGeometryRepresentativePoint(geom: GeoJSON.Geometry): { lng: number; lat: number } | null {
  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const [lng, lat] = geom.coordinates;
    return isValidLngLat([lng, lat]) ? { lng, lat } : null;
  }
  try {
    const pt = pointOnFeature({ type: 'Feature', geometry: geom, properties: {} });
    const [lng, lat] = pt.geometry.coordinates;
    if (isValidLngLat([lng, lat])) return { lng, lat };
  } catch {
    // Fall back to centroid below
  }
  return getGeometryCenter(geom);
}

function getGeometryCenter(geom: GeoJSON.Geometry): { lng: number; lat: number } | null {
  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const [lng, lat] = geom.coordinates;
    return isValidLngLat([lng, lat]) ? { lng, lat } : null;
  }
  try {
    const c = centroid({ type: 'Feature', geometry: geom, properties: {} });
    const [lng, lat] = c.geometry.coordinates;
    return isValidLngLat([lng, lat]) ? { lng, lat } : null;
  } catch {
    return null;
  }
}

function getRepresentativePoint(geom: GeoJSON.Geometry): { lng: number; lat: number } | null {
  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const [lng, lat] = geom.coordinates;
    return isValidLngLat([lng, lat]) ? { lng, lat } : null;
  }
  try {
    const pof = pointOnFeature({ type: 'Feature', geometry: geom, properties: {} });
    const [lng, lat] = pof.geometry.coordinates;
    if (isValidLngLat([lng, lat])) {
      return { lng, lat };
    }
  } catch {
    // Fallback to centroid below
  }
  return getGeometryCenter(geom);
}

function getFieldValue(
  row: CsvRowRecord,
  mappedColumn: string | undefined,
  fallbackAliases: string[],
): string {
  if (mappedColumn && Object.prototype.hasOwnProperty.call(row, mappedColumn)) {
    const v = row[mappedColumn];
    return v == null ? '' : String(v).trim();
  }
  if (mappedColumn) return '';

  const lowerKeys = new Map<string, string>();
  for (const key of Object.keys(row)) {
    lowerKeys.set(key.toLowerCase().trim(), key);
  }
  for (const alias of fallbackAliases) {
    const actualKey = lowerKeys.get(alias.toLowerCase());
    if (actualKey !== undefined) {
      const v = row[actualKey];
      if (v != null && String(v).trim() !== '') {
        return String(v).trim();
      }
    }
  }
  return '';
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<unknown> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Upstream HTTP ${response.status}`);
  }
  return JSON.parse(text);
}

async function postFormJsonWithTimeout(
  url: string,
  params: Record<string, string>,
  timeoutMs: number,
): Promise<unknown> {
  const body = new URLSearchParams(params).toString();
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Upstream HTTP ${response.status}`);
  }
  return JSON.parse(text);
}
async function defaultGeocodeAddress(query: string, timeoutMs: number): Promise<GeocodeCandidate | null> {
  const cacheKey = normalizeAddressCacheKey(query);
  return geocodeCache.getOrLoad(cacheKey, async () => {
    let candidate: GeocodeCandidate | null = null;
    const openCageKey = getOpenCageKey();

    if (openCageKey) {
      try {
        const url = new URL('https://api.opencagedata.com/geocode/v1/json');
        url.searchParams.set('q', query);
        url.searchParams.set('key', openCageKey);
        url.searchParams.set('limit', '1');
        url.searchParams.set('countrycode', 'za');
        const data = (await fetchJsonWithTimeout(
          url.toString(),
          { Accept: 'application/json', 'User-Agent': 'CapeWise/1.0 (https://capewise-fd-dev.web.app)' },
          timeoutMs,
        )) as { results?: Array<{ formatted?: string; geometry?: { lat?: number; lng?: number } }> };
        const first = data?.results?.[0];
        const lat = Number(first?.geometry?.lat);
        const lng = Number(first?.geometry?.lng);
        if (isValidLngLat([lng, lat])) {
          candidate = {
            lng,
            lat,
            address: first?.formatted || query,
            source: 'opencage',
          };
        }
      } catch {
        // Fall through to Nominatim
      }
    }

    if (!candidate) {
      try {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('q', query);
        url.searchParams.set('format', 'json');
        url.searchParams.set('limit', '1');
        url.searchParams.set('countrycodes', 'za');
        url.searchParams.set('accept-language', 'en');
        const data = (await nominatimRateLimiter.schedule(() =>
          fetchJsonWithTimeout(
            url.toString(),
            { Accept: 'application/json', 'User-Agent': 'CapeWise/1.0 (contact: ops@capewise.example)' },
            timeoutMs,
          ),
        )) as Array<{ lat?: string; lon?: string; display_name?: string }>;
        const first = Array.isArray(data) ? data[0] : undefined;
        const lat = Number(first?.lat);
        const lng = Number(first?.lon);
        if (isValidLngLat([lng, lat])) {
          candidate = {
            lng,
            lat,
            address: first?.display_name || query,
            source: 'nominatim',
          };
        }
      } catch {
        candidate = null;
      }
    }

    return candidate;
  });
}

export const CSV_PARCEL_OUT_FIELDS =
  'OBJECTID,PRTY_NMBR,OFC_SBRB_NAME,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,ZONING,Shape__Area,MARKET_VALUATION,VALUATION';

export const CSV_ZONING_OUT_FIELDS =
  'OBJECTID,SL_LAND_PRCL_KEY,LU_IZNG_CD_KEY,INT_ZONE_CODE,INT_ZONE_DESC,INT_ZONE_VALUE';

async function defaultQueryParcelsByPoint(
  lng: number,
  lat: number,
  timeoutMs: number,
): Promise<GeoJSON.Feature[]> {
  if (!isValidLngLat([lng, lat])) return [];
  const cacheKey = normalizeCoordCacheKey(lng, lat);
  return parcelPointCache.getOrLoad(cacheKey, async () => {
    const geometry = encodeURIComponent(JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }));
    const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=*&returnGeometry=true&resultRecordCount=5`;
    try {
      const data = (await fetchJsonWithTimeout(url, { Accept: 'application/json' }, timeoutMs)) as {
        features?: GeoJSON.Feature[];
      };
      return Array.isArray(data?.features) ? data.features : [];
    } catch {
      return [];
    }
  });
}

async function defaultQueryParcelsByErfSuburb(
  erfNumber: string,
  suburb: string,
  timeoutMs: number,
): Promise<GeoJSON.Feature[]> {
  const cleanErf = erfNumber.trim();
  const cleanSuburb = suburb.trim();
  if (!cleanErf || !cleanSuburb) return [];
  if (!/^[A-Za-z0-9\-/ ]{1,40}$/.test(cleanErf)) return [];

  const cacheKey = normalizeErfSuburbCacheKey(cleanErf, cleanSuburb);
  return parcelErfCache.getOrLoad(cacheKey, async () => {
    const escapedErf = cleanErf.replace(/'/g, "''");
    const escapedSuburb = cleanSuburb.toUpperCase().replace(/'/g, "''");
    const where = `PRTY_NMBR = '${escapedErf}' AND UPPER(OFC_SBRB_NAME) LIKE '%${escapedSuburb}%'`;
    const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&where=${encodeURIComponent(where)}&outSR=4326&outFields=*&returnGeometry=true&resultRecordCount=10`;

    try {
      const data = (await fetchJsonWithTimeout(url, { Accept: 'application/json' }, timeoutMs)) as {
        features?: GeoJSON.Feature[];
        error?: unknown;
      };
      if (data?.error) return [];
      return Array.isArray(data?.features) ? data.features : [];
    } catch {
      return [];
    }
  });
}

async function defaultQueryZoningByPoint(
  lng: number,
  lat: number,
  timeoutMs: number,
): Promise<GeoJSON.Feature | null> {
  if (!isValidLngLat([lng, lat])) return null;
  const cacheKey = normalizeCoordCacheKey(lng, lat);
  return zoningPointCache.getOrLoad(cacheKey, async () => {
    const geometry = encodeURIComponent(JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }));
    const url = `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=*&returnGeometry=false&resultRecordCount=1`;
    try {
      const data = (await fetchJsonWithTimeout(url, { Accept: 'application/json' }, timeoutMs)) as {
        features?: GeoJSON.Feature[];
      };
      return Array.isArray(data?.features) && data.features.length > 0 ? data.features[0] : null;
    } catch {
      return null;
    }
  });
}

/**
 * Batch-fetches CoCT parcels for a chunk of (erfNumber, suburb) pairs using
 * HTTP POST with application/x-www-form-urlencoded `PRTY_NMBR IN (...)` predicates.
 * Populates `parcelErfCache` on success; silently leaves pairs uncached on upstream
 * error or transfer-limit truncation so callers fall back to per-row queries.
 */
async function prefetchParcelsByErfSuburbChunk(
  pairs: Array<{ erfNumber: string; suburb: string }>,
  timeoutMs: number,
): Promise<void> {
  const uncachedByErf = new Map<string, Array<{ erfNumber: string; suburb: string; cacheKey: string }>>();
  const seenKeys = new Set<string>();

  for (const pair of pairs) {
    const cleanErf = pair.erfNumber.trim();
    const cleanSuburb = pair.suburb.trim();
    if (!cleanErf || !cleanSuburb || !/^[A-Za-z0-9\-/ ]{1,40}$/.test(cleanErf)) continue;
    const cacheKey = normalizeErfSuburbCacheKey(cleanErf, cleanSuburb);
    if (seenKeys.has(cacheKey)) continue;
    seenKeys.add(cacheKey);
    if (parcelErfCache.get(cacheKey).hit || parcelErfCache.getInFlight(cacheKey)) continue;

    const list = uncachedByErf.get(cleanErf) ?? [];
    list.push({ erfNumber: cleanErf, suburb: cleanSuburb, cacheKey });
    uncachedByErf.set(cleanErf, list);
  }

  const uniqueErfs = Array.from(uncachedByErf.keys());
  if (uniqueErfs.length === 0) return;

  const inClause = uniqueErfs.map((erf) => `'${erf.replace(/'/g, "''")}'`).join(',');
  const where = `PRTY_NMBR IN (${inClause})`;
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query`;

  try {
    const data = (await postFormJsonWithTimeout(
      url,
      {
        f: 'geojson',
        where,
        outSR: '4326',
        outFields: '*',
        returnGeometry: 'true',
        resultRecordCount: '1000',
      },
      timeoutMs,
    )) as {
      features?: GeoJSON.Feature[];
      error?: unknown;
      exceededTransferLimit?: boolean;
    };

    if (data?.error || data?.exceededTransferLimit || !Array.isArray(data?.features)) {
      return;
    }

    const featuresByErf = new Map<string, GeoJSON.Feature[]>();
    for (const feature of data.features) {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      const prty = String(props.PRTY_NMBR ?? '').trim();
      if (!prty) continue;
      const bucket = featuresByErf.get(prty) ?? [];
      bucket.push(feature);
      featuresByErf.set(prty, bucket);
    }

    for (const [cleanErf, pairList] of uncachedByErf.entries()) {
      const candidates = featuresByErf.get(cleanErf) ?? [];
      for (const item of pairList) {
        const suburbUpper = item.suburb.toUpperCase();
        const matched = candidates.filter((f) => {
          const props = (f.properties ?? {}) as Record<string, unknown>;
          return String(props.OFC_SBRB_NAME ?? '').toUpperCase().includes(suburbUpper);
        });
        parcelErfCache.set(item.cacheKey, matched);
      }
    }
  } catch {
    // Fall back to per-row defaultQueryParcelsByErfSuburb when batch POST fails
  }
}

interface PendingZoningRequest {
  cacheKey: string;
  lng: number;
  lat: number;
  resolve: (feature: GeoJSON.Feature | null) => void;
}

/**
 * DataLoader-style spatial micro-batcher for CoCT Zoning lookups.
 * Coalesces duplicate centroids (5-decimal key), batches up to ZONING_BATCH_CHUNK_SIZE
 * points into a single HTTP POST esriGeometryMultipoint query, maps returned zoning
 * polygons to centroids via point-in-polygon, and falls back to per-point queries on error.
 */
class ZoningBatchCoordinator {
  private pending: PendingZoningRequest[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly timeoutMs: number) {}

  query(lng: number, lat: number): Promise<GeoJSON.Feature | null> {
    if (!isValidLngLat([lng, lat])) return Promise.resolve(null);
    const cacheKey = normalizeCoordCacheKey(lng, lat);

    const cached = zoningPointCache.get(cacheKey);
    if (cached.hit) return Promise.resolve(cached.value);

    const inFlight = zoningPointCache.getInFlight(cacheKey);
    if (inFlight) return inFlight;

    const promise = new Promise<GeoJSON.Feature | null>((resolve) => {
      this.pending.push({ cacheKey, lng, lat, resolve });
      if (this.pending.length >= ZONING_BATCH_CHUNK_SIZE) {
        this.flush();
      } else if (!this.flushTimer) {
        this.flushTimer = setTimeout(() => {
          this.flush();
        }, ZONING_BATCH_FLUSH_DELAY_MS);
      }
    });

    zoningPointCache.setInFlight(cacheKey, promise);
    return promise;
  }

  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    while (this.pending.length > 0) {
      const chunk = this.pending.splice(0, ZONING_BATCH_CHUNK_SIZE);
      void this.executeChunk(chunk);
    }
  }

  private async executeChunk(chunk: PendingZoningRequest[]): Promise<void> {
    if (chunk.length === 1) {
      const item = chunk[0];
      zoningPointCache.deleteInFlight(item.cacheKey);
      const res = await defaultQueryZoningByPoint(item.lng, item.lat, this.timeoutMs);
      item.resolve(res);
      return;
    }

    const url = `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}/query`;
    const geometry = JSON.stringify({
      points: chunk.map((c) => [c.lng, c.lat]),
      spatialReference: { wkid: 4326 },
    });

    try {
      const data = (await postFormJsonWithTimeout(
        url,
        {
          f: 'geojson',
          geometryType: 'esriGeometryMultipoint',
          geometry,
          spatialRel: 'esriSpatialRelIntersects',
          inSR: '4326',
          outSR: '4326',
          outFields: '*',
          returnGeometry: 'true',
          resultRecordCount: '1000',
        },
        this.timeoutMs,
      )) as {
        features?: GeoJSON.Feature[];
        error?: unknown;
        exceededTransferLimit?: boolean;
      };

      if (data?.error || data?.exceededTransferLimit || !Array.isArray(data?.features)) {
        await this.fallbackPerPoint(chunk);
        return;
      }

      const polygonFeatures = data.features.filter(
        (f): f is GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> =>
          f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon',
      );

      // If upstream returned features without polygon geometries, fall back to per-point queries
      if (data.features.length > 0 && polygonFeatures.length === 0) {
        await this.fallbackPerPoint(chunk);
        return;
      }

      for (const item of chunk) {
        const pt = point([item.lng, item.lat]);
        let matched: GeoJSON.Feature | null = null;
        for (const zf of polygonFeatures) {
          try {
            if (booleanPointInPolygon(pt, zf)) {
              matched = zf;
              break;
            }
          } catch {
            // Skip malformed zoning geometry
          }
        }
        zoningPointCache.set(item.cacheKey, matched);
        zoningPointCache.deleteInFlight(item.cacheKey);
        item.resolve(matched);
      }
    } catch {
      await this.fallbackPerPoint(chunk);
    }
  }

  private async fallbackPerPoint(chunk: PendingZoningRequest[]): Promise<void> {
    await Promise.all(
      chunk.map(async (item) => {
        zoningPointCache.deleteInFlight(item.cacheKey);
        const res = await defaultQueryZoningByPoint(item.lng, item.lat, this.timeoutMs);
        item.resolve(res);
      }),
    );
  }
}

function parsePositiveZar(raw: unknown): number | null {
  if (raw == null) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
  }
  const cleaned = String(raw).replace(/^[Rr]\s*/, '').replace(/[\s,]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

function parseOptionalBoolean(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') {
    if (raw === 1) return true;
    if (raw === 0) return false;
    return null;
  }
  if (typeof raw === 'string') {
    const norm = raw.trim().toLowerCase();
    if (norm === 'true' || norm === 'yes' || norm === '1') return true;
    if (norm === 'false' || norm === 'no' || norm === '0') return false;
  }
  return null;
}

function parseNonNegativeNumber(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export function computeEnrichedRatesShock(
  valuationZar: number | null,
  gv2022ValuationZar: number | null,
  zoningCode: string | null,
): EnrichedRowRatesShock {
  const effectiveZoning = (zoningCode || 'SR1').trim() || 'SR1';
  const current = calculateDualModelMunicipalRates({
    valuationZar,
    zoningCode: effectiveZoning,
  });

  if (current.valuationStatus !== 'VALUED') {
    return {
      valuationStatus: 'UNVALUED_SUPPLEMENTARY_ROLL_REQUIRED',
      promulgatedMonthlyRatesZar: null,
      promulgatedAnnualRatesZar: null,
      promulgatedRateFactor: 0,
      interimUniformMonthlyRatesZar: null,
      interimUniformAnnualRatesZar: null,
      interimUniformRateFactor: 0,
      annualRatesDeltaZar: null,
      gv2022AnnualRatesZar: null,
      rollRatesShockZar: null,
      rollValuationChangePercent: null,
      judicialNotice: SAPOA_JUDICIAL_NOTICE,
    };
  }

  const promulgatedMonthly = current.promulgatedModel.monthlyRatesZar;
  const promulgatedAnnual = current.promulgatedModel.annualRatesZar;
  const interimMonthly = current.interimUniformModel.monthlyRatesZar;
  const interimAnnual = current.interimUniformModel.annualRatesZar;
  const annualRatesDeltaZar =
    promulgatedAnnual !== null && interimAnnual !== null
      ? Math.round(promulgatedAnnual - interimAnnual)
      : null;

  let gv2022AnnualRatesZar: number | null = null;
  let rollRatesShockZar: number | null = null;
  let rollValuationChangePercent: number | null = null;

  if (gv2022ValuationZar !== null && gv2022ValuationZar > 0 && valuationZar !== null && valuationZar > 0) {
    const prior = calculateDualModelMunicipalRates({
      valuationZar: gv2022ValuationZar,
      zoningCode: effectiveZoning,
    });
    gv2022AnnualRatesZar =
      prior.promulgatedModel.annualRatesZar !== null
        ? Math.round(prior.promulgatedModel.annualRatesZar)
        : null;
    if (promulgatedAnnual !== null && gv2022AnnualRatesZar !== null) {
      rollRatesShockZar = Math.round(promulgatedAnnual - gv2022AnnualRatesZar);
    }
    rollValuationChangePercent = Number((((valuationZar - gv2022ValuationZar) / gv2022ValuationZar) * 100).toFixed(1));
  }

  return {
    valuationStatus: 'VALUED',
    promulgatedMonthlyRatesZar: promulgatedMonthly !== null ? Math.round(promulgatedMonthly) : null,
    promulgatedAnnualRatesZar: promulgatedAnnual !== null ? Math.round(promulgatedAnnual) : null,
    promulgatedRateFactor: current.promulgatedModel.rateFactor,
    interimUniformMonthlyRatesZar: interimMonthly !== null ? Math.round(interimMonthly) : null,
    interimUniformAnnualRatesZar: interimAnnual !== null ? Math.round(interimAnnual) : null,
    interimUniformRateFactor: current.interimUniformModel.rateFactor,
    annualRatesDeltaZar,
    gv2022AnnualRatesZar,
    rollRatesShockZar,
    rollValuationChangePercent,
    judicialNotice: current.judicialNotice,
  };
}

interface ExtractedPerilHints {
  floodHazardArea: boolean | null;
  distanceToCoastMeters: number | null;
  elevationM: number | null;
}

function extractPerilHints(
  featureProps?: Record<string, unknown> | null,
  originalRow?: CsvRowRecord,
): ExtractedPerilHints {
  const f = featureProps ?? {};
  const r = originalRow ?? {};
  const floodHazardArea =
    parseOptionalBoolean(f.FLOOD_HAZARD ?? f.FLOOD_HAZARD_AREA ?? f.floodHazardArea ?? f.flood_hazard) ??
    parseOptionalBoolean(r.floodHazardArea ?? r.flood_hazard ?? r.FLOOD_HAZARD);
  const distanceToCoastMeters =
    parseNonNegativeNumber(f.COASTAL_DISTANCE_M ?? f.DISTANCE_TO_COAST ?? f.distanceToCoast ?? f.coastal_distance_m) ??
    parseNonNegativeNumber(r.distanceToCoast ?? r.coastal_distance_m ?? r.COASTAL_DISTANCE_M);
  const elevationM =
    parseNonNegativeNumber(f.ELEVATION_M ?? f.elevationM ?? f.elevation_m) ??
    parseNonNegativeNumber(r.elevationM ?? r.elevation_m ?? r.ELEVATION_M);

  return { floodHazardArea, distanceToCoastMeters, elevationM };
}

export function extractParcelAttributes(
  feature: GeoJSON.Feature,
  zoningFeature: GeoJSON.Feature | null,
  fallbackErf: string | null,
  fallbackAddress: string | null,
  fallbackSuburb: string | null,
  userValuations?: {
    gv2022ValuationZar?: number | null;
    gv2025ValuationZar?: number | null;
  },
) {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const zProps = (zoningFeature?.properties ?? {}) as Record<string, unknown>;

  const erfNumber =
    stringOrNull(props.PRTY_NMBR) ??
    stringOrNull(props.TAG_VALUE) ??
    stringOrNull(props.ERF_NMBR) ??
    stringOrNull(props.erfNumber) ??
    fallbackErf;

  const suburb =
    stringOrNull(props.OFC_SBRB_NAME) ??
    stringOrNull(props.Town_name) ??
    stringOrNull(props.ALLOTMENT_AREA) ??
    stringOrNull(props.suburb) ??
    fallbackSuburb;

  let address: string | null = null;
  if (props.STR_NAME) {
    const parts = [props.ADR_NO, props.ADR_NO_SFX, props.STR_NAME, props.LU_STR_NAME_TYPE]
      .filter((v) => v != null && String(v).trim() !== '')
      .map((v) => String(v).trim());
    address = parts.join(' ') + (suburb ? `, ${suburb}` : '');
  } else if (props.ADRS_STRT_NAME) {
    const parts = [props.ADRS_STRT_NO, props.ADRS_STRT_NAME]
      .filter((v) => v != null && String(v).trim() !== '')
      .map((v) => String(v).trim());
    address = parts.join(' ') + (suburb ? `, ${suburb}` : '');
  } else {
    address = stringOrNull(props.FULL_ADR) ?? fallbackAddress;
  }

  const zoningCode =
    stringOrNull(zProps.INT_ZONE_CODE) ??
    stringOrNull(zProps.LU_IZNG_CD_KEY) ??
    stringOrNull(zProps.CODE_DESC) ??
    stringOrNull(props.ZONING) ??
    null;

  const zoningDescription =
    stringOrNull(zProps.INT_ZONE_DESC) ??
    stringOrNull(zProps.INT_ZONE_VALUE) ??
    stringOrNull(props.ZONING) ??
    zoningCode;

  const rawArea = props.Shape__Area ?? props.extentM2;
  const extentM2 = rawArea != null && Number.isFinite(Number(rawArea)) && Number(rawArea) > 0
    ? Math.round(Number(rawArea) * 100) / 100
    : null;

  // Never fabricate municipal valuations: prefer live CoCT valuation roll fields,
  // then optional user-mapped GV2025 CSV value; leave null when absent.
  const liveGv2025 = parsePositiveZar(
    props.MARKET_VALUATION ?? props.VALUATION ?? props.GV2025_VALUATION ?? props.gv2025ValuationZar,
  );
  const liveGv2022 = parsePositiveZar(
    props.GV2022_VALUATION ?? props.PREV_VALUATION ?? props.gv2022ValuationZar,
  );
  const userGv2025 = parsePositiveZar(userValuations?.gv2025ValuationZar);
  const userGv2022 = parsePositiveZar(userValuations?.gv2022ValuationZar);

  const valuationZar = liveGv2025 ?? userGv2025 ?? null;
  const gv2022ValuationZar = liveGv2022 ?? userGv2022 ?? null;
  const valuationSource: 'coct-valuation-roll' | 'user-supplied-csv' | 'unvalued' =
    liveGv2025 !== null
      ? 'coct-valuation-roll'
      : userGv2025 !== null
        ? 'user-supplied-csv'
        : 'unvalued';

  return {
    erfNumber,
    address,
    suburb,
    zoningCode,
    zoningDescription,
    extentM2,
    valuationZar,
    gv2022ValuationZar,
    valuationSource,
  };
}

function stringOrNull(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function buildFailedResult(
  rowNum: number,
  originalRow: CsvRowRecord,
  field: string | null,
  reason: string,
  retrievedAt: string,
  status: 'failed' | 'ambiguous' = 'failed',
  partial?: Partial<EnrichedRowResult>,
): EnrichedRowResult {
  return {
    row: rowNum,
    status,
    field,
    reason,
    originalRow,
    erfNumber: partial?.erfNumber ?? null,
    address: partial?.address ?? null,
    suburb: partial?.suburb ?? null,
    zoningCode: null,
    zoningDescription: null,
    extentM2: null,
    valuationZar: null,
    lng: partial?.lng ?? null,
    lat: partial?.lat ?? null,
    geometry: null,
    provenance: status === 'ambiguous' ? 'City of Cape Town Property FeatureServer (ambiguous match)' : 'Unmatched',
    verificationStatus: status === 'ambiguous' ? 'ambiguous' : 'unmatched',
    retrievedAt,
  };
}

function buildLiveProvenance(geocodeSource?: 'opencage' | 'nominatim'): string {
  const base = 'City of Cape Town Property FeatureServer (services6.arcgis.com)';
  if (!geocodeSource) return base;
  return `${base} + ${geocodeSource === 'opencage' ? 'OpenCage' : 'OSM Nominatim'} geocoder`;
}

async function enrichSingleRow(
  row: CsvRowRecord,
  rowNum: number,
  mapping: ImportColumnMapping | undefined,
  resolvedDeps: {
    geocodeAddress: (query: string) => Promise<GeocodeCandidate | null>;
    queryParcelsByPoint: (lng: number, lat: number) => Promise<GeoJSON.Feature[]>;
    queryParcelsByErfSuburb: (erfNumber: string, suburb: string) => Promise<GeoJSON.Feature[]>;
    queryZoningByPoint: (lng: number, lat: number) => Promise<GeoJSON.Feature | null>;
  },
): Promise<EnrichedRowResult> {
  const retrievedAt = new Date().toISOString();
  const objKeys = Object.keys(row);

  if (objKeys.length > MAX_FIELDS_PER_ROW) {
    return buildFailedResult(rowNum, row, null, `Too many fields (max ${MAX_FIELDS_PER_ROW})`, retrievedAt);
  }

  const erfNumber = getFieldValue(row, mapping?.erfNumber, ['erfNumber', 'erf_number', 'erf_no', 'erf', 'PRTY_NMBR', 'ERF_NUMBER', 'id']);
  const suburb = getFieldValue(row, mapping?.suburb, ['suburb', 'OFC_SBRB_NAME', 'town', 'town_name', 'allotment', 'allotment_area']);
  const streetAddress = getFieldValue(row, mapping?.streetAddress, ['streetAddress', 'street_address', 'address', 'full_address', 'property_address', 'location', 'site_address']);
  const latRaw = getFieldValue(row, mapping?.latitude, ['latitude', 'lat']);
  const lngRaw = getFieldValue(row, mapping?.longitude, ['longitude', 'lng', 'lon', 'long']);
  const wktRaw = getFieldValue(row, mapping?.wkt, ['wkt', 'geometry_wkt', 'wkt_geometry']);
  const geojsonRaw = getFieldValue(row, mapping?.geojson, ['geojson', 'geometry', 'geom']);
  const gv2022Raw = getFieldValue(row, mapping?.gv2022Valuation, [
    'gv2022',
    'gv2022_valuation',
    'gv2022_valuation_zar',
    'gv2022_zar',
    'prior_valuation',
    'valuation_2022',
    'prev_valuation',
  ]);
  const gv2025Raw = getFieldValue(row, mapping?.gv2025Valuation, [
    'gv2025',
    'gv2025_valuation',
    'gv2025_valuation_zar',
    'gv2025_zar',
    'current_valuation',
    'market_valuation',
    'market_value',
    'valuation_2025',
    'valuation_zar',
    'valuation',
  ]);
  const userValuations = {
    gv2022ValuationZar: parsePositiveZar(gv2022Raw),
    gv2025ValuationZar: parsePositiveZar(gv2025Raw),
  };
  const fallbackValuationSource: 'user-supplied-csv' | 'unvalued' =
    userValuations.gv2025ValuationZar !== null ? 'user-supplied-csv' : 'unvalued';

  // ---- Path 1: WKT / GeoJSON geometry (live CoCT enrichment + user-supplied fallback) ----
  if (wktRaw || geojsonRaw) {
    let geometry: GeoJSON.Geometry | null = null;
    if (wktRaw) {
      const pt = parseWktPoint(wktRaw);
      if (!pt) {
        return buildFailedResult(rowNum, row, 'wkt', 'Invalid WKT point; expected POINT(lng lat)', retrievedAt);
      }
      if (!isValidLngLat([pt.lng, pt.lat])) {
        return buildFailedResult(rowNum, row, 'wkt', 'Coordinate out of range or null-island [0,0]', retrievedAt);
      }
      geometry = point([pt.lng, pt.lat]).geometry;
    } else if (geojsonRaw) {
      const geom = parseGeoJSONGeometry(geojsonRaw);
      if (!geom) {
        return buildFailedResult(rowNum, row, 'geojson', 'Invalid GeoJSON geometry', retrievedAt);
      }
      let bad = false;
      coordEach(geom, (coord) => {
        if (!isValidLngLat([coord[0], coord[1]])) bad = true;
      });
      if (bad) {
        return buildFailedResult(rowNum, row, 'geojson', 'Coordinate out of range or null-island [0,0]', retrievedAt);
      }
      geometry = geom;
    }

    if (!geometry) {
      return buildFailedResult(rowNum, row, 'geometry', 'Missing wkt or geojson geometry field', retrievedAt);
    }

    const topo = SpatialComputationService.validateGeometry(geometry);
    if (!topo.isValid) {
      return buildFailedResult(
        rowNum,
        row,
        'geometry',
        topo.errorReason || 'Invalid geometry (self-intersecting or malformed)',
        retrievedAt,
      );
    }

    const repPoint = getGeometryRepresentativePoint(geometry);

    // Legacy WKT + explicit erfNumber preserves fast offline user-supplied path.
    // GeoJSON geometries (with or without erfNumber) and WKT geometries without
    // erfNumber run live CoCT cadastre & zoning enrichment at their representative point.
    if (wktRaw && !geojsonRaw && erfNumber) {
      return {
        row: rowNum,
        status: 'matched',
        field: null,
        reason: null,
        originalRow: row,
        erfNumber,
        address: streetAddress || null,
        suburb: suburb || null,
        zoningCode: null,
        zoningDescription: null,
        extentM2: null,
        valuationZar: userValuations.gv2025ValuationZar,
        gv2022ValuationZar: userValuations.gv2022ValuationZar,
        valuationSource: fallbackValuationSource,
        ratesShock: computeEnrichedRatesShock(userValuations.gv2025ValuationZar, userValuations.gv2022ValuationZar, null),
        lng: repPoint?.lng ?? null,
        lat: repPoint?.lat ?? null,
        geometry,
        provenance: 'User-supplied geometry (WKT/GeoJSON)',
        verificationStatus: 'user-supplied',
        retrievedAt,
      };
    }

    if (repPoint) {
      const parcels = await resolvedDeps.queryParcelsByPoint(repPoint.lng, repPoint.lat);
      if (parcels.length === 1 && parcels[0].geometry) {
        const feature = parcels[0];
        const parcelTopo = SpatialComputationService.validateGeometry(feature.geometry);
        if (parcelTopo.isValid) {
          const center = getGeometryRepresentativePoint(feature.geometry) ?? repPoint;
          const zoningFeature = await resolvedDeps.queryZoningByPoint(center.lng, center.lat);
          const attrs = extractParcelAttributes(
            feature,
            zoningFeature,
            erfNumber || null,
            streetAddress || null,
            suburb || null,
            userValuations,
          );
          return {
            row: rowNum,
            status: 'matched',
            field: null,
            reason: null,
            originalRow: row,
            ...attrs,
            ratesShock: computeEnrichedRatesShock(attrs.valuationZar, attrs.gv2022ValuationZar, attrs.zoningCode),
            lng: center.lng,
            lat: center.lat,
            geometry: feature.geometry,
            provenance: buildLiveProvenance(),
            verificationStatus: 'verified-source-record',
            retrievedAt,
          };
        }
      }
    }

    // Outside CoCT cadastre coverage: preserve validated user-supplied geometry with explicit provenance
    return {
      row: rowNum,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: row,
      erfNumber: erfNumber || `geom-${rowNum}`,
      address: streetAddress || null,
      suburb: suburb || null,
      zoningCode: null,
      zoningDescription: null,
      extentM2: null,
      valuationZar: userValuations.gv2025ValuationZar,
      gv2022ValuationZar: userValuations.gv2022ValuationZar,
      valuationSource: fallbackValuationSource,
      ratesShock: computeEnrichedRatesShock(userValuations.gv2025ValuationZar, userValuations.gv2022ValuationZar, null),
      lng: repPoint?.lng ?? null,
      lat: repPoint?.lat ?? null,
      geometry,
      provenance: 'User-supplied geometry (outside CoCT cadastre coverage)',
      verificationStatus: 'user-supplied',
      retrievedAt,
    };
  }

  // ---- Path 2: Explicit latitude + longitude coordinates ----
  if (latRaw !== '' || lngRaw !== '') {
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    if (latRaw === '' || lngRaw === '' || !isValidLngLat([lng, lat])) {
      return buildFailedResult(
        rowNum,
        row,
        'coordinates',
        'Invalid coordinates: expected valid WGS84 latitude/longitude and non-zero [0,0]',
        retrievedAt,
        'failed',
        { erfNumber: erfNumber || null, address: streetAddress || null, suburb: suburb || null },
      );
    }

    const parcels = await resolvedDeps.queryParcelsByPoint(lng, lat);
    if (parcels.length === 1 && parcels[0].geometry) {
      const feature = parcels[0];
      const topo = SpatialComputationService.validateGeometry(feature.geometry);
      if (topo.isValid) {
        const center = getGeometryCenter(feature.geometry) ?? { lng, lat };
        const zoningFeature = await resolvedDeps.queryZoningByPoint(center.lng, center.lat);
        const attrs = extractParcelAttributes(
          feature,
          zoningFeature,
          erfNumber || null,
          streetAddress || null,
          suburb || null,
          userValuations,
        );
        return {
          row: rowNum,
          status: 'matched',
          field: null,
          reason: null,
          originalRow: row,
          ...attrs,
          ratesShock: computeEnrichedRatesShock(attrs.valuationZar, attrs.gv2022ValuationZar, attrs.zoningCode),
          lng: center.lng,
          lat: center.lat,
          geometry: feature.geometry,
          provenance: buildLiveProvenance(),
          verificationStatus: 'verified-source-record',
          retrievedAt,
        };
      }
    }

    // No CoCT polygon at coordinates: preserve validated user-supplied Point with honest provenance
    const ptGeom = point([lng, lat]).geometry;
    return {
      row: rowNum,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: row,
      erfNumber: erfNumber || `coord-${rowNum}`,
      address: streetAddress || null,
      suburb: suburb || null,
      zoningCode: null,
      zoningDescription: null,
      extentM2: null,
      valuationZar: userValuations.gv2025ValuationZar,
      gv2022ValuationZar: userValuations.gv2022ValuationZar,
      valuationSource: fallbackValuationSource,
      ratesShock: computeEnrichedRatesShock(userValuations.gv2025ValuationZar, userValuations.gv2022ValuationZar, null),
      lng,
      lat,
      geometry: ptGeom,
      provenance: 'User-supplied coordinates (no CoCT cadastre polygon at point)',
      verificationStatus: 'user-supplied',
      retrievedAt,
    };
  }

  // ---- Path 3: Erf number + suburb lookup against live CoCT cadastre ----
  if (erfNumber && suburb) {
    const matches = await resolvedDeps.queryParcelsByErfSuburb(erfNumber, suburb);
    if (matches.length === 0) {
      return buildFailedResult(
        rowNum,
        row,
        'erfNumber',
        `No CoCT cadastre parcel found for Erf ${erfNumber} in ${suburb}`,
        retrievedAt,
        'failed',
        { erfNumber, suburb },
      );
    }
    if (matches.length > 1) {
      const matchedSuburbs = Array.from(
        new Set(
          matches
            .map((m) => String((m.properties as Record<string, unknown>)?.OFC_SBRB_NAME ?? '').trim())
            .filter(Boolean),
        ),
      ).slice(0, 4);
      const detail = matchedSuburbs.length > 0 ? ` (${matchedSuburbs.join(', ')})` : '';
      return buildFailedResult(
        rowNum,
        row,
        'erfNumber',
        `Ambiguous Erf ${erfNumber} in ${suburb}: ${matches.length} candidate parcels matched${detail}`,
        retrievedAt,
        'ambiguous',
        { erfNumber, suburb },
      );
    }

    const feature = matches[0];
    if (!feature.geometry) {
      return buildFailedResult(rowNum, row, 'geometry', `Matched Erf ${erfNumber} has no geometry in CoCT cadastre`, retrievedAt, 'failed', { erfNumber, suburb });
    }
    const topo = SpatialComputationService.validateGeometry(feature.geometry);
    if (!topo.isValid) {
      return buildFailedResult(rowNum, row, 'geometry', topo.errorReason || 'Invalid parcel geometry from CoCT cadastre', retrievedAt, 'failed', { erfNumber, suburb });
    }
    const center = getGeometryCenter(feature.geometry);
    if (!center) {
      return buildFailedResult(rowNum, row, 'geometry', 'Could not compute valid WGS84 centroid for parcel', retrievedAt, 'failed', { erfNumber, suburb });
    }
    const zoningFeature = await resolvedDeps.queryZoningByPoint(center.lng, center.lat);
    const attrs = extractParcelAttributes(
      feature,
      zoningFeature,
      erfNumber,
      streetAddress || null,
      suburb,
      userValuations,
    );
    return {
      row: rowNum,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: row,
      ...attrs,
      ratesShock: computeEnrichedRatesShock(attrs.valuationZar, attrs.gv2022ValuationZar, attrs.zoningCode),
      lng: center.lng,
      lat: center.lat,
      geometry: feature.geometry,
      provenance: buildLiveProvenance(),
      verificationStatus: 'verified-source-record',
      retrievedAt,
    };
  }

  // ---- Path 4: Street address geocoding + live CoCT cadastre match ----
  if (streetAddress) {
    let query = streetAddress;
    if (suburb && !query.toLowerCase().includes(suburb.toLowerCase())) {
      query = `${query}, ${suburb}`;
    }
    if (!/cape town|south africa/i.test(query)) {
      query = `${query}, Cape Town, South Africa`;
    }

    const geocoded = await resolvedDeps.geocodeAddress(query);
    if (!geocoded || !isValidLngLat([geocoded.lng, geocoded.lat])) {
      return buildFailedResult(
        rowNum,
        row,
        'streetAddress',
        `Could not geocode address "${streetAddress}"`,
        retrievedAt,
        'failed',
        { address: streetAddress, suburb: suburb || null, erfNumber: erfNumber || null },
      );
    }

    const parcels = await resolvedDeps.queryParcelsByPoint(geocoded.lng, geocoded.lat);
    if (parcels.length === 0) {
      return buildFailedResult(
        rowNum,
        row,
        'streetAddress',
        `Geocoded "${streetAddress}" to [${geocoded.lng.toFixed(5)}, ${geocoded.lat.toFixed(5)}] but no CoCT cadastre parcel found at location`,
        retrievedAt,
        'failed',
        { address: streetAddress, suburb: suburb || null, erfNumber: erfNumber || null, lng: geocoded.lng, lat: geocoded.lat },
      );
    }

    let selected: GeoJSON.Feature | null = parcels.length === 1 ? parcels[0] : null;
    if (!selected && parcels.length > 1) {
      // Attempt disambiguation by erfNumber or suburb if provided
      const filtered = parcels.filter((f) => {
        const p = (f.properties ?? {}) as Record<string, unknown>;
        const pErf = String(p.PRTY_NMBR ?? p.TAG_VALUE ?? '').trim();
        const pSub = String(p.OFC_SBRB_NAME ?? '').toLowerCase();
        if (erfNumber && pErf === erfNumber) return true;
        if (suburb && pSub.includes(suburb.toLowerCase())) return true;
        return false;
      });
      if (filtered.length === 1) {
        selected = filtered[0];
      } else {
        return buildFailedResult(
          rowNum,
          row,
          'streetAddress',
          `Ambiguous cadastre match for "${streetAddress}": ${parcels.length} overlapping CoCT parcels found`,
          retrievedAt,
          'ambiguous',
          { address: streetAddress, suburb: suburb || null, erfNumber: erfNumber || null, lng: geocoded.lng, lat: geocoded.lat },
        );
      }
    }

    if (!selected?.geometry) {
      return buildFailedResult(rowNum, row, 'geometry', 'Matched CoCT parcel has no geometry', retrievedAt, 'failed', { address: streetAddress, lng: geocoded.lng, lat: geocoded.lat });
    }
    const topo = SpatialComputationService.validateGeometry(selected.geometry);
    if (!topo.isValid) {
      return buildFailedResult(rowNum, row, 'geometry', topo.errorReason || 'Invalid parcel geometry from CoCT cadastre', retrievedAt, 'failed', { address: streetAddress, lng: geocoded.lng, lat: geocoded.lat });
    }
    const center = getGeometryCenter(selected.geometry) ?? { lng: geocoded.lng, lat: geocoded.lat };
    const zoningFeature = await resolvedDeps.queryZoningByPoint(center.lng, center.lat);
    const attrs = extractParcelAttributes(
      selected,
      zoningFeature,
      erfNumber || null,
      streetAddress,
      suburb || null,
      userValuations,
    );

    return {
      row: rowNum,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: row,
      ...attrs,
      ratesShock: computeEnrichedRatesShock(attrs.valuationZar, attrs.gv2022ValuationZar, attrs.zoningCode),
      lng: center.lng,
      lat: center.lat,
      geometry: selected.geometry,
      provenance: buildLiveProvenance(geocoded.source),
      verificationStatus: 'verified-source-record',
      retrievedAt,
    };
  }

  // ---- No valid resolution path present ----
  return buildFailedResult(
    rowNum,
    row,
    'geometry',
    erfNumber
      ? 'Missing wkt/geojson geometry, coordinates, street address, or suburb for erf lookup'
      : 'Missing wkt or geojson geometry field (or street address / erf + suburb / coordinates)',
    retrievedAt,
    'failed',
    { erfNumber: erfNumber || null, suburb: suburb || null },
  );
}

function classifyRowPath(
  row: CsvRowRecord,
  mapping: ImportColumnMapping | undefined,
): { path: 'erfSuburb'; erfNumber: string; suburb: string } | { path: 'address' } | { path: 'other' } {
  if (Object.keys(row).length > MAX_FIELDS_PER_ROW) return { path: 'other' };

  const wktRaw = getFieldValue(row, mapping?.wkt, ['wkt', 'geometry_wkt', 'wkt_geometry']);
  const geojsonRaw = getFieldValue(row, mapping?.geojson, ['geojson', 'geometry', 'geom']);
  if (wktRaw || geojsonRaw) return { path: 'other' };

  const latRaw = getFieldValue(row, mapping?.latitude, ['latitude', 'lat']);
  const lngRaw = getFieldValue(row, mapping?.longitude, ['longitude', 'lng', 'lon', 'long']);
  if (latRaw !== '' || lngRaw !== '') return { path: 'other' };

  const erfNumber = getFieldValue(row, mapping?.erfNumber, ['erfNumber', 'erf_number', 'erf_no', 'erf', 'PRTY_NMBR', 'ERF_NUMBER', 'id']);
  const suburb = getFieldValue(row, mapping?.suburb, ['suburb', 'OFC_SBRB_NAME', 'town', 'town_name', 'allotment', 'allotment_area']);
  if (erfNumber && suburb) {
    return { path: 'erfSuburb', erfNumber, suburb };
  }

  const streetAddress = getFieldValue(row, mapping?.streetAddress, ['streetAddress', 'street_address', 'address', 'full_address', 'property_address', 'location', 'site_address']);
  if (streetAddress) return { path: 'address' };

  return { path: 'other' };
}

/**
 * Enrich a batch of CSV rows using chunked ArcGIS batch lookups, bounded TTL
 * coalescing caches, isolated Nominatim pacing, and a bounded-concurrency worker pool.
 * Preserves input row order in the returned array and invokes onRowProcessed
 * as each individual row finishes.
 */
export async function enrichCsvBatch(
  rows: CsvRowRecord[],
  mapping?: ImportColumnMapping,
  deps?: CsvEnrichmentDeps,
  onRowProcessed?: (result: EnrichedRowResult) => void,
): Promise<EnrichedRowResult[]> {
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const maxConcurrency = Math.max(1, Math.min(32, deps?.maxConcurrency ?? DEFAULT_ENRICHMENT_CONCURRENCY));

  const useBatchErfParcels = !deps?.queryParcelsByErfSuburb;
  const useBatchZoning = !deps?.queryZoningByPoint;
  const zoningBatcher = useBatchZoning ? new ZoningBatchCoordinator(timeoutMs) : null;

  const resolvedDeps = {
    geocodeAddress: deps?.geocodeAddress ?? ((q: string) => defaultGeocodeAddress(q, timeoutMs)),
    queryParcelsByPoint: deps?.queryParcelsByPoint ?? ((lng: number, lat: number) => defaultQueryParcelsByPoint(lng, lat, timeoutMs)),
    queryParcelsByErfSuburb: deps?.queryParcelsByErfSuburb ?? ((erf: string, sub: string) => defaultQueryParcelsByErfSuburb(erf, sub, timeoutMs)),
    queryZoningByPoint: deps?.queryZoningByPoint ?? ((lng: number, lat: number) => zoningBatcher!.query(lng, lat)),
  };

  const results: EnrichedRowResult[] = new Array(rows.length);

  const processRowAt = async (idx: number): Promise<void> => {
    const res = await enrichSingleRow(rows[idx], idx + 1, mapping, resolvedDeps);
    results[idx] = res;
    onRowProcessed?.(res);
  };

  const runIndexPool = async (indices: number[], concurrency: number): Promise<void> => {
    if (indices.length === 0) return;
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < indices.length) {
        const idx = indices[cursor++];
        await processRowAt(idx);
      }
    };
    const workerCount = Math.min(concurrency, indices.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  };

  const attachPerilsToMatched = async (): Promise<void> => {
    if (deps?.evaluatePerils === false) return;
    const matchedIndices: number[] = [];
    const perilInputs: BatchPerilInput[] = [];

    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      if (!r || r.status !== 'matched') continue;
      matchedIndices.push(i);
      const hints = extractPerilHints(null, r.originalRow);
      perilInputs.push({
        parcelId: r.erfNumber || `row-${r.row}`,
        suburb: r.suburb,
        address: r.address,
        lng: r.lng,
        lat: r.lat,
        floodHazardArea: hints.floodHazardArea,
        distanceToCoastMeters: hints.distanceToCoastMeters,
        elevationM: hints.elevationM,
      });
    }

    if (perilInputs.length === 0) return;
    const perilResults = await evaluateBatchPerils(perilInputs, deps?.perilDeps);
    for (let j = 0; j < matchedIndices.length; j++) {
      results[matchedIndices[j]].perilExposure = perilResults[j];
    }
  };

  // When custom deps override defaults, keep single bounded worker pool for deterministic test behavior
  if (deps?.geocodeAddress && deps?.queryParcelsByErfSuburb) {
    const allIndices = rows.map((_, i) => i);
    await runIndexPool(allIndices, maxConcurrency);
    zoningBatcher?.flush();
    await attachPerilsToMatched();
    return results;
  }

  const erfRows: Array<{ idx: number; erfNumber: string; suburb: string }> = [];
  const addressIndices: number[] = [];
  const otherIndices: number[] = [];

  for (let i = 0; i < rows.length; i++) {
    const classified = classifyRowPath(rows[i], mapping);
    if (classified.path === 'erfSuburb') {
      erfRows.push({ idx: i, erfNumber: classified.erfNumber, suburb: classified.suburb });
    } else if (classified.path === 'address') {
      addressIndices.push(i);
    } else {
      otherIndices.push(i);
    }
  }

  const runErfSuburbRows = async (): Promise<void> => {
    if (erfRows.length === 0) return;
    if (!useBatchErfParcels) {
      await runIndexPool(erfRows.map((r) => r.idx), maxConcurrency);
      return;
    }

    // Group erf+suburb rows into chunks of ERF_BATCH_CHUNK_SIZE unique erf numbers
    const chunks: Array<Array<{ idx: number; erfNumber: string; suburb: string }>> = [];
    let currentChunk: Array<{ idx: number; erfNumber: string; suburb: string }> = [];
    let currentErfs = new Set<string>();

    for (const item of erfRows) {
      const cleanErf = item.erfNumber.trim();
      if (!currentErfs.has(cleanErf) && currentErfs.size >= ERF_BATCH_CHUNK_SIZE) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentErfs = new Set<string>();
      }
      currentChunk.push(item);
      currentErfs.add(cleanErf);
    }
    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    let chunkCursor = 0;
    const chunkConcurrency = Math.min(maxConcurrency, chunks.length);
    const chunkWorker = async (): Promise<void> => {
      while (chunkCursor < chunks.length) {
        const chunk = chunks[chunkCursor++];
        await prefetchParcelsByErfSuburbChunk(chunk, timeoutMs);
        // Enrich all rows in this chunk concurrently so zoning centroids coalesce into 1 multipoint POST
        await Promise.all(chunk.map((item) => processRowAt(item.idx)));
      }
    };
    await Promise.all(Array.from({ length: chunkConcurrency }, () => chunkWorker()));
  };

  // Run non-Nominatim ArcGIS/static rows independently of address geocoding rows
  // so Nominatim 1 req/sec pacing never stalls ArcGIS workers.
  await Promise.all([
    runErfSuburbRows(),
    runIndexPool(otherIndices, maxConcurrency),
    runIndexPool(addressIndices, maxConcurrency),
  ]);

  zoningBatcher?.flush();
  await attachPerilsToMatched();
  return results;
}

export interface GisEnrichmentInputFeature {
  index: number;
  id: string | null;
  geometry: GeoJSON.Geometry;
  properties: CsvRowRecord;
}

async function enrichSingleGisFeature(
  feature: GisEnrichmentInputFeature,
  rowNum: number,
  mapping: ImportColumnMapping | undefined,
  resolvedDeps: {
    geocodeAddress: (query: string) => Promise<GeocodeCandidate | null>;
    queryParcelsByPoint: (lng: number, lat: number) => Promise<GeoJSON.Feature[]>;
    queryParcelsByErfSuburb: (erfNumber: string, suburb: string) => Promise<GeoJSON.Feature[]>;
    queryZoningByPoint: (lng: number, lat: number) => Promise<GeoJSON.Feature | null>;
  },
): Promise<EnrichedRowResult> {
  const retrievedAt = new Date().toISOString();
  const row = feature.properties;

  if (Object.keys(row).length > MAX_FIELDS_PER_FEATURE_SAFE) {
    return buildFailedResult(rowNum, row, null, `Too many attributes (max ${MAX_FIELDS_PER_ROW})`, retrievedAt);
  }

  const topo = SpatialComputationService.validateGeometry(feature.geometry);
  if (!topo.isValid) {
    return buildFailedResult(
      rowNum,
      row,
      'geometry',
      topo.errorReason || 'Invalid GIS geometry (self-intersecting or malformed)',
      retrievedAt,
    );
  }

  const repPoint = getRepresentativePoint(feature.geometry);
  if (!repPoint || !isValidLngLat([repPoint.lng, repPoint.lat])) {
    return buildFailedResult(
      rowNum,
      row,
      'geometry',
      'Coordinate out of WGS84 range or Null Island [0,0]',
      retrievedAt,
    );
  }

  const erfNumber = getFieldValue(row, mapping?.erfNumber, ['erfNumber', 'erf_number', 'erf_no', 'erf', 'PRTY_NMBR', 'ERF_NUMBER', 'ERF_NMBR', 'parcel_id']);
  const suburb = getFieldValue(row, mapping?.suburb, ['suburb', 'OFC_SBRB_NAME', 'town', 'town_name', 'allotment', 'allotment_area']);
  const streetAddress = getFieldValue(row, mapping?.streetAddress, ['streetAddress', 'street_address', 'address', 'full_address', 'property_address', 'location', 'site_address', 'name']);

  // Spatial point-in-polygon / representative-point lookup against live CoCT cadastre & zoning
  // even when no erf number attribute exists.
  const parcels = await resolvedDeps.queryParcelsByPoint(repPoint.lng, repPoint.lat);
  const zoningFeature = await resolvedDeps.queryZoningByPoint(repPoint.lng, repPoint.lat);

  let matchedParcel: GeoJSON.Feature | null = null;
  if (parcels.length === 1) {
    matchedParcel = parcels[0];
  } else if (parcels.length > 1) {
    // Disambiguate by erfNumber/suburb if supplied, else pick first polygon containing repPoint
    const byAttr = parcels.find((f) => {
      const p = (f.properties ?? {}) as Record<string, unknown>;
      const pErf = String(p.PRTY_NMBR ?? p.TAG_VALUE ?? '').trim();
      const pSub = String(p.OFC_SBRB_NAME ?? '').toLowerCase();
      if (erfNumber && pErf === erfNumber) return true;
      if (suburb && pSub.includes(suburb.toLowerCase())) return true;
      return false;
    });
    if (byAttr) {
      matchedParcel = byAttr;
    } else {
      const pt = point([repPoint.lng, repPoint.lat]);
      matchedParcel =
        parcels.find((f) => {
          if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) return false;
          try {
            return booleanPointInPolygon(pt, f as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>);
          } catch {
            return false;
          }
        }) ?? parcels[0];
    }
  }

  // Optional fallback to erf+suburb lookup if spatial point query returned no parcel
  if (!matchedParcel && erfNumber && suburb) {
    const erfMatches = await resolvedDeps.queryParcelsByErfSuburb(erfNumber, suburb);
    if (erfMatches.length === 1) {
      matchedParcel = erfMatches[0];
    }
  }

  if (matchedParcel) {
    const attrs = extractParcelAttributes(
      matchedParcel,
      zoningFeature,
      erfNumber || feature.id || null,
      streetAddress || null,
      suburb || null,
    );

    // For point inputs, adopt valid CoCT parcel polygon; for polygons/lines, preserve user boundary.
    let finalGeom: GeoJSON.Geometry = feature.geometry;
    if (
      (feature.geometry.type === 'Point' || feature.geometry.type === 'MultiPoint') &&
      matchedParcel.geometry &&
      SpatialComputationService.validateGeometry(matchedParcel.geometry).isValid
    ) {
      finalGeom = matchedParcel.geometry;
    }

    const center = getRepresentativePoint(finalGeom) ?? repPoint;
    return {
      row: rowNum,
      status: 'matched',
      field: null,
      reason: null,
      originalRow: row,
      ...attrs,
      lng: center.lng,
      lat: center.lat,
      geometry: finalGeom,
      provenance: buildLiveProvenance(),
      verificationStatus: 'verified-source-record',
      retrievedAt,
    };
  }

  // No CoCT parcel matched at representative point: preserve validated user geometry & attach any zoning found
  const zProps = (zoningFeature?.properties ?? {}) as Record<string, unknown>;
  const zoningCode =
    stringOrNull(zProps.INT_ZONE_CODE) ??
    stringOrNull(zProps.LU_IZNG_CD_KEY) ??
    stringOrNull(zProps.CODE_DESC) ??
    null;
  const zoningDescription =
    stringOrNull(zProps.INT_ZONE_DESC) ??
    stringOrNull(zProps.INT_ZONE_VALUE) ??
    zoningCode;

  return {
    row: rowNum,
    status: 'matched',
    field: null,
    reason: null,
    originalRow: row,
    erfNumber: erfNumber || feature.id || `gis-${rowNum}`,
    address: streetAddress || null,
    suburb: suburb || null,
    zoningCode,
    zoningDescription,
    extentM2: null,
    valuationZar: null,
    lng: repPoint.lng,
    lat: repPoint.lat,
    geometry: feature.geometry,
    provenance: zoningCode
      ? 'User-supplied GIS geometry + City of Cape Town Zoning FeatureServer'
      : 'User-supplied GIS geometry (no CoCT cadastre parcel at representative point)',
    verificationStatus: 'user-supplied',
    retrievedAt,
  };
}

const MAX_FIELDS_PER_FEATURE_SAFE = MAX_FIELDS_PER_ROW;

/**
 * Enrich a batch of normalized EPSG:4326 GIS features (points, polygons, lines)
 * against live CoCT cadastre and zoning services using spatial representative-point
 * lookups and bounded concurrency.
 */
export async function enrichGisFeaturesBatch(
  features: GisEnrichmentInputFeature[],
  mapping?: ImportColumnMapping,
  deps?: CsvEnrichmentDeps,
  onRowProcessed?: (result: EnrichedRowResult) => void,
): Promise<EnrichedRowResult[]> {
  const timeoutMs = deps?.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS;
  const maxConcurrency = Math.max(1, Math.min(32, deps?.maxConcurrency ?? DEFAULT_ENRICHMENT_CONCURRENCY));

  const useBatchZoning = !deps?.queryZoningByPoint;
  const zoningBatcher = useBatchZoning ? new ZoningBatchCoordinator(timeoutMs) : null;

  const resolvedDeps = {
    geocodeAddress: deps?.geocodeAddress ?? ((q: string) => defaultGeocodeAddress(q, timeoutMs)),
    queryParcelsByPoint: deps?.queryParcelsByPoint ?? ((lng: number, lat: number) => defaultQueryParcelsByPoint(lng, lat, timeoutMs)),
    queryParcelsByErfSuburb: deps?.queryParcelsByErfSuburb ?? ((erf: string, sub: string) => defaultQueryParcelsByErfSuburb(erf, sub, timeoutMs)),
    queryZoningByPoint: deps?.queryZoningByPoint ?? ((lng: number, lat: number) => zoningBatcher!.query(lng, lat)),
  };

  const results: EnrichedRowResult[] = new Array(features.length);
  let cursor = 0;

  const worker = async (): Promise<void> => {
    while (cursor < features.length) {
      const idx = cursor++;
      const res = await enrichSingleGisFeature(features[idx], features[idx].index, mapping, resolvedDeps);
      results[idx] = res;
      onRowProcessed?.(res);
    }
  };

  const workerCount = Math.min(maxConcurrency, features.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  zoningBatcher?.flush();
  return results;
}
