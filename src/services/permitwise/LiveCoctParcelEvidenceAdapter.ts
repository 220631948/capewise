/**
 * ============================================================
 * FILE: src/services/permitwise/LiveCoctParcelEvidenceAdapter.ts
 * PURPOSE:
 *   Server-side ParcelEvidenceAdapter that resolves authoritative
 *   City of Cape Town (CoCT) cadastral parcels by SG26_CODE from
 *   CCT_OPEN_DATA_CONFIG.parcelsEndpoint with bounded timeouts,
 *   short-TTL in-memory caching, strict WGS84 validation, and
 *   fail-closed null degradation on misses or upstream errors.
 *
 * RESPONSIBILITIES:
 *   - Validate and SQL-escape SG26_CODE before querying CoCT ArcGIS
 *     Property FeatureServer (returnGeometry=true, outSR=4326)
 *   - Emit SERVER_VERIFIED_SPATIAL provenance with validated EPSG:4326
 *     centroid coordinates, Polygon/MultiPolygon geometry, zoning code,
 *     and cadastral area (Shape__Area)
 *   - Optionally enrich missing zoning codes from CCT_OPEN_DATA_CONFIG.zoningEndpoint
 *     within a bounded timeout without failing parcel resolution
 *   - Cache verified parcel hits in memory for a short TTL (never caching errors)
 *   - Return null on invalid SG26, misses, invalid coordinates/geometry,
 *     timeouts, or upstream HTTP/ArcGIS errors
 *
 * ARCHITECTURE ROLE:
 *   Production ParcelEvidenceAdapter wired into PermitWiseScreeningOrchestrator
 *   in server.ts for /api/permitwise/parcels/:sg26/blockers and
 *   /api/permitwise/parcels/:sg26/departure-eval.
 *
 * KEY ELEMENTS:
 *   - LiveCoctParcelEvidenceAdapterOptions
 *   - LiveCoctParcelEvidenceAdapter
 *   - createLiveCoctParcelEvidenceAdapter()
 *   - DEFAULT_LIVE_COCT_PARCEL_TIMEOUT_MS
 *   - DEFAULT_LIVE_COCT_PARCEL_CACHE_TTL_MS
 *
 * DEPENDENCIES:
 *   - ../../config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ./sg26 (isValidSg26, normalizeSg26)
 *   - ./PermitWiseScreeningOrchestrator (type-only: AdaptedParcelRecord, ParcelEvidenceAdapter)
 *
 * DATA FLOW:
 *   Input:  SG26 cadastral identifier string
 *   Output: Frozen AdaptedParcelRecord with SERVER_VERIFIED_SPATIAL provenance,
 *           or null on miss/error
 *
 * CHANGE NOTES:
 *   - Created to replace CADASTRE_PARCELS_STORE demo fixture binding in
 *     production PermitWise screening routes.
 *
 * AI AGENT NOTES:
 *   - Never fall back to CADASTRE_PARCELS_STORE or synthetic demo fixtures.
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude] with Null Island
 *     [0, 0] rejected.
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig';
import {
  NULL_ISLAND_EPSILON_1E4,
  isValidLngLat,
} from '../../utils/coordinateGuards';
import { isValidSg26, normalizeSg26 } from './sg26';
import type {
  AdaptedParcelRecord,
  ParcelEvidenceAdapter,
} from './PermitWiseScreeningOrchestrator';

export const DEFAULT_LIVE_COCT_PARCEL_TIMEOUT_MS = 5_000;
export const DEFAULT_LIVE_COCT_PARCEL_CACHE_TTL_MS = 60_000;
export const DEFAULT_LIVE_COCT_PARCEL_CACHE_MAX_ENTRIES = 500;

const LIVE_COCT_PARCEL_OUT_FIELDS =
  'OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,ADR_NO,ADR_NO_SFX,STR_NAME,LU_STR_NAME_TYPE,OFC_SBRB_NAME,ALT_NAME,WARD_NAME,PRTY_NMBR,ZONING,Shape__Area';

export interface LiveCoctParcelEvidenceAdapterOptions {
  /** Custom fetch implementation for testing or server instrumentation. */
  fetchFn?: typeof fetch;
  /** Bounded timeout in milliseconds for upstream CoCT ArcGIS requests. Defaults to 5000ms. */
  timeoutMs?: number;
  /** Short-TTL in-memory cache duration in milliseconds for verified hits. Defaults to 60000ms. */
  cacheTtlMs?: number;
  /** Maximum number of cached parcel entries. Defaults to 500. */
  maxCacheEntries?: number;
  /** Optional clock provider for deterministic cache TTL tests. */
  now?: () => number;
  /** Optional override for CoCT Property FeatureServer endpoint. */
  parcelsEndpoint?: string;
  /** Optional override for CoCT Zoning FeatureServer endpoint. */
  zoningEndpoint?: string;
  /** Whether to query CoCT Zoning FeatureServer when Property ZONING is blank. Defaults to true. */
  enableZoningFallback?: boolean;
}

interface CacheEntry {
  readonly record: AdaptedParcelRecord;
  readonly expiresAt: number;
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

function isValidPolygonGeometry(geom: unknown): geom is Polygon | MultiPolygon {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: unknown; coordinates?: unknown };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
    const outerRing = g.coordinates[0];
    return Array.isArray(outerRing) && outerRing.length >= 4;
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
    const firstPoly = g.coordinates[0];
    return (
      Array.isArray(firstPoly) &&
      firstPoly.length > 0 &&
      Array.isArray(firstPoly[0]) &&
      firstPoly[0].length >= 4
    );
  }
  return false;
}

function extractValidatedCentroid(geom: Polygon | MultiPolygon): [number, number] | null {
  const ring: Position[] | undefined =
    geom.type === 'Polygon' ? geom.coordinates[0] : geom.coordinates[0]?.[0];

  if (!ring || ring.length < 4) return null;

  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  // Exclude closing vertex if identical to opening vertex to avoid centroid bias
  const limit =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.length - 1
      : ring.length;

  for (let i = 0; i < limit; i++) {
    const pt = ring[i];
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      sumLng += lng;
      sumLat += lat;
      count += 1;
    }
  }

  if (count === 0) return null;
  const avgLng = Number((sumLng / count).toFixed(6));
  const avgLat = Number((sumLat / count).toFixed(6));
  return isValidLngLat(avgLng, avgLat, NULL_ISLAND_EPSILON_1E4) ? [avgLng, avgLat] : null;
}

function parsePositiveFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return undefined;
}

function pickNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Live City of Cape Town SG26 parcel evidence adapter.
 *
 * Queries CoCT Property FeatureServer by SG26_CODE with returnGeometry=true,
 * outSR=4326, bounded timeout, and short-TTL in-memory caching.
 */
export class LiveCoctParcelEvidenceAdapter implements ParcelEvidenceAdapter {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly now: () => number;
  private readonly parcelsEndpoint: string;
  private readonly zoningEndpoint: string;
  private readonly enableZoningFallback: boolean;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options?: LiveCoctParcelEvidenceAdapterOptions) {
    this.fetchFn = options?.fetchFn ?? globalThis.fetch;
    this.timeoutMs =
      options?.timeoutMs !== undefined && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_LIVE_COCT_PARCEL_TIMEOUT_MS;
    this.cacheTtlMs =
      options?.cacheTtlMs !== undefined && options.cacheTtlMs >= 0
        ? options.cacheTtlMs
        : DEFAULT_LIVE_COCT_PARCEL_CACHE_TTL_MS;
    this.maxCacheEntries =
      options?.maxCacheEntries !== undefined && options.maxCacheEntries > 0
        ? options.maxCacheEntries
        : DEFAULT_LIVE_COCT_PARCEL_CACHE_MAX_ENTRIES;
    this.now = options?.now ?? (() => Date.now());
    this.parcelsEndpoint = options?.parcelsEndpoint ?? CCT_OPEN_DATA_CONFIG.parcelsEndpoint;
    this.zoningEndpoint = options?.zoningEndpoint ?? CCT_OPEN_DATA_CONFIG.zoningEndpoint;
    this.enableZoningFallback = options?.enableZoningFallback ?? true;
  }

  public clearCache(): void {
    this.cache.clear();
  }

  private getCached(sg26: string): AdaptedParcelRecord | undefined {
    if (this.cacheTtlMs <= 0) return undefined;
    const entry = this.cache.get(sg26);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.cache.delete(sg26);
      return undefined;
    }
    return entry.record;
  }

  private setCached(sg26: string, record: AdaptedParcelRecord): void {
    if (this.cacheTtlMs <= 0) return;
    if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(sg26, {
      record,
      expiresAt: this.now() + this.cacheTtlMs,
    });
  }

  private async fetchZoningFallback(
    landParcelKey: string | undefined,
    coordinates: [number, number]
  ): Promise<string | undefined> {
    try {
      const params = new URLSearchParams({
        f: 'geojson',
        outFields: 'SL_LAND_PRCL_KEY,INT_ZONE_CODE,INT_ZONE_DESC,INT_ZONE_VALUE,LU_IZNG_CD_KEY',
        returnGeometry: 'false',
        resultRecordCount: '1',
      });

      if (landParcelKey) {
        const escapedKey = escapeSqlLiteral(landParcelKey);
        params.set('where', `SL_LAND_PRCL_KEY = '${escapedKey}'`);
      } else {
        const [lng, lat] = coordinates;
        params.set('where', '1=1');
        params.set(
          'geometry',
          JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } })
        );
        params.set('geometryType', 'esriGeometryPoint');
        params.set('inSR', '4326');
        params.set('spatialRel', 'esriSpatialRelIntersects');
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(this.timeoutMs, 3_000));
      let res: Response;
      try {
        res = await this.fetchFn(`${this.zoningEndpoint}/query?${params.toString()}`, {
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) return undefined;
      const json = (await res.json()) as {
        error?: unknown;
        features?: Array<{ properties?: Record<string, unknown> }>;
      };
      if (json?.error) return undefined;
      const props = json?.features?.[0]?.properties;
      if (!props) return undefined;
      return (
        pickNonEmptyString(props.INT_ZONE_CODE) ??
        pickNonEmptyString(props.INT_ZONE_VALUE) ??
        pickNonEmptyString(props.INT_ZONE_DESC)
      );
    } catch {
      return undefined;
    }
  }

  public async resolveParcel(rawSg26: string): Promise<AdaptedParcelRecord | null> {
    const sg26 = normalizeSg26(rawSg26);
    if (!isValidSg26(sg26)) {
      return null;
    }

    const cached = this.getCached(sg26);
    if (cached) {
      return cached;
    }

    const escapedSg26 = escapeSqlLiteral(sg26);
    const params = new URLSearchParams({
      f: 'geojson',
      where: `SG26_CODE = '${escapedSg26}'`,
      outFields: LIVE_COCT_PARCEL_OUT_FIELDS,
      returnGeometry: 'true',
      outSR: '4326',
      resultRecordCount: '1',
    });

    const url = `${this.parcelsEndpoint}/query?${params.toString()}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        signal: controller.signal,
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      return null;
    }

    let data: {
      error?: unknown;
      features?: Array<{
        geometry?: unknown;
        properties?: Record<string, unknown>;
      }>;
    };
    try {
      data = (await response.json()) as typeof data;
    } catch {
      return null;
    }

    if (data?.error || !Array.isArray(data?.features) || data.features.length === 0) {
      return null;
    }

    const feature = data.features[0];
    if (!feature || !isValidPolygonGeometry(feature.geometry)) {
      return null;
    }

    const coordinates = extractValidatedCentroid(feature.geometry);
    if (!coordinates) {
      return null;
    }

    const props =
      feature.properties && typeof feature.properties === 'object' ? feature.properties : {};

    let zoningCode = pickNonEmptyString(props.ZONING);
    if (!zoningCode && this.enableZoningFallback) {
      const landParcelKey =
        props.SL_LAND_PRCL_KEY !== undefined && props.SL_LAND_PRCL_KEY !== null
          ? String(props.SL_LAND_PRCL_KEY).trim() || undefined
          : undefined;
      zoningCode = await this.fetchZoningFallback(landParcelKey, coordinates);
    }

    const areaSqm = parsePositiveFiniteNumber(props.Shape__Area);

    const geometryFeature: Feature<Polygon | MultiPolygon> = {
      type: 'Feature',
      properties: {},
      geometry: feature.geometry,
    };

    const record: AdaptedParcelRecord = Object.freeze({
      sg26,
      zoningCode,
      areaSqm,
      coordinates: Object.freeze([coordinates[0], coordinates[1]]) as readonly [number, number],
      geometry: geometryFeature,
      provenance: 'SERVER_VERIFIED_SPATIAL',
      spatialFlags: Object.freeze({}),
    });

    this.setCached(sg26, record);
    return record;
  }
}

export function createLiveCoctParcelEvidenceAdapter(
  options?: LiveCoctParcelEvidenceAdapterOptions
): LiveCoctParcelEvidenceAdapter {
  return new LiveCoctParcelEvidenceAdapter(options);
}
