/**
 * ============================================================
 * FILE: src/services/permitwise/LiveCoctParcelEvidenceAdapter.ts
 * PURPOSE:
 *   Server-side ParcelEvidenceAdapter querying the live City of Cape Town
 *   (CoCT) Open Data Property FeatureServer by SG26_CODE with bounded
 *   timeout, strict SG26 validation/SQL escaping, WGS84 geometry validation,
 *   and a short-TTL in-memory cache.
 *
 * RESPONSIBILITIES:
 *   - Strictly validate and normalize SG26 identifiers before querying
 *   - Escape SG26 literals before building ArcGIS WHERE clauses
 *   - Query CCT_OPEN_DATA_CONFIG.parcelsEndpoint with returnGeometry=true
 *     and outSR=4326 under an explicit bounded timeout
 *   - Validate returned WGS84 coordinates and polygon geometry (rejecting
 *     Null Island [0, 0] and out-of-range values)
 *   - Emit frozen AdaptedParcelRecord with SERVER_VERIFIED_SPATIAL provenance
 *     and empty spatialFlags (never coercing missing hazard flags to false)
 *   - Return null on misses, invalid geometry, timeouts, or upstream errors
 *     (fail-closed; never falls back to synthetic demo fixtures)
 *   - Cache resolved parcel records in memory for a short TTL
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
 *
 * DEPENDENCIES:
 *   - ../../config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ./sg26 (isValidSg26, normalizeSg26)
 *   - ./PermitWiseScreeningOrchestrator (type-only imports)
 *
 * DATA FLOW:
 *   Input:  Raw SG26 identifier string
 *   Output: Promise<AdaptedParcelRecord | null> with SERVER_VERIFIED_SPATIAL
 *           provenance on verified live hit, or null on miss/error
 *
 * CHANGE NOTES:
 *   - Created to replace CADASTRE_PARCELS_STORE demo fixture adapter in
 *     production PermitWise screening routes.
 *
 * AI AGENT NOTES:
 *   - Never import or fall back to CADASTRE_PARCELS_STORE.
 *   - Coordinate interchange is strictly EPSG:4326 [longitude, latitude]
 *     with Null Island [0, 0] rejection.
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
  ParcelResolveOptions,
} from './PermitWiseScreeningOrchestrator';

export const DEFAULT_LIVE_COCT_TIMEOUT_MS = 4_000;
export const DEFAULT_LIVE_COCT_CACHE_TTL_MS = 60_000;
export const DEFAULT_LIVE_COCT_CACHE_MAX_ENTRIES = 256;

const LIVE_COCT_PARCEL_OUT_FIELDS =
  'OBJECTID,SG26_CODE,SL_LAND_PRCL_KEY,PRTY_NMBR,ZONING,Shape__Area';

export interface LiveCoctParcelEvidenceAdapterOptions {
  /** Override FeatureServer endpoint (defaults to CCT_OPEN_DATA_CONFIG.parcelsEndpoint). */
  parcelsEndpoint?: string;
  /** Injectable fetch implementation for testing. Defaults to globalThis.fetch. */
  fetchFn?: typeof fetch;
  /** Bounded upstream request timeout in milliseconds. Defaults to 4000ms. */
  timeoutMs?: number;
  /** Short-TTL in-memory cache duration in milliseconds. Defaults to 60000ms. */
  cacheTtlMs?: number;
  /** Maximum number of cached parcel entries. Defaults to 256. */
  maxCacheEntries?: number;
  /** Injectable clock for deterministic TTL testing. Defaults to Date.now. */
  now?: () => number;
}

interface CacheEntry {
  readonly value: AdaptedParcelRecord;
  readonly expiresAt: number;
}

function escapeSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

function pickOptionalString(...candidates: unknown[]): string | undefined {
  for (const val of candidates) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return undefined;
}

function pickOptionalPositiveNumber(...candidates: unknown[]): number | undefined {
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val;
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number(val);
      if (Number.isFinite(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }
  return undefined;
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

function extractValidatedGeometryAndCentroid(rawGeometry: unknown): {
  geometry?: Feature<Polygon | MultiPolygon>;
  coordinates?: [number, number];
} {
  if (!rawGeometry || typeof rawGeometry !== 'object') {
    return {};
  }

  const geom = rawGeometry as { type?: unknown; coordinates?: unknown };

  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const lng = Number(geom.coordinates[0]);
    const lat = Number(geom.coordinates[1]);
    if (isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      return { coordinates: [lng, lat] };
    }
    return {};
  }

  if (!isValidPolygonGeometry(rawGeometry)) {
    return {};
  }

  const ring: Position[] | undefined =
    rawGeometry.type === 'Polygon'
      ? rawGeometry.coordinates[0]
      : rawGeometry.coordinates[0]?.[0];

  if (!ring || ring.length < 4) {
    return {};
  }

  // Exclude duplicate closing vertex when computing centroid average
  const lastIdx = ring.length - 1;
  const isClosed =
    Array.isArray(ring[0]) &&
    Array.isArray(ring[lastIdx]) &&
    ring[0][0] === ring[lastIdx][0] &&
    ring[0][1] === ring[lastIdx][1];
  const limit = isClosed ? lastIdx : ring.length;

  let sumLng = 0;
  let sumLat = 0;
  let count = 0;

  for (let i = 0; i < limit; i++) {
    const pt = ring[i];
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      continue;
    }
    sumLng += lng;
    sumLat += lat;
    count += 1;
  }

  if (count === 0) {
    return {};
  }

  const avgLng = Number((sumLng / count).toFixed(6));
  const avgLat = Number((sumLat / count).toFixed(6));
  if (!isValidLngLat(avgLng, avgLat, NULL_ISLAND_EPSILON_1E4)) {
    return {};
  }

  const geometry: Feature<Polygon | MultiPolygon> = {
    type: 'Feature',
    properties: {},
    geometry: rawGeometry,
  };

  return {
    geometry,
    coordinates: [avgLng, avgLat],
  };
}

/**
 * Live City of Cape Town ArcGIS Property FeatureServer adapter for PermitWise
 * spatial screening. Fail-closed: returns null on misses, invalid SG26 codes,
 * timeouts, or upstream errors.
 */
export class LiveCoctParcelEvidenceAdapter implements ParcelEvidenceAdapter {
  private readonly parcelsEndpoint: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly cacheTtlMs: number;
  private readonly maxCacheEntries: number;
  private readonly now: () => number;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(options?: LiveCoctParcelEvidenceAdapterOptions) {
    this.parcelsEndpoint = options?.parcelsEndpoint ?? CCT_OPEN_DATA_CONFIG.parcelsEndpoint;
    this.fetchFn = options?.fetchFn ?? globalThis.fetch;
    this.timeoutMs =
      options?.timeoutMs !== undefined && options.timeoutMs > 0
        ? options.timeoutMs
        : DEFAULT_LIVE_COCT_TIMEOUT_MS;
    this.cacheTtlMs =
      options?.cacheTtlMs !== undefined && options.cacheTtlMs >= 0
        ? options.cacheTtlMs
        : DEFAULT_LIVE_COCT_CACHE_TTL_MS;
    this.maxCacheEntries =
      options?.maxCacheEntries !== undefined && options.maxCacheEntries > 0
        ? options.maxCacheEntries
        : DEFAULT_LIVE_COCT_CACHE_MAX_ENTRIES;
    this.now = options?.now ?? (() => Date.now());
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public async resolveParcel(
    sg26: string,
    _options?: ParcelResolveOptions
  ): Promise<AdaptedParcelRecord | null> {
    const cleanSg26 = normalizeSg26(sg26);
    if (!isValidSg26(cleanSg26)) {
      return null;
    }

    const nowMs = this.now();
    if (this.cacheTtlMs > 0) {
      const cached = this.cache.get(cleanSg26);
      if (cached) {
        if (cached.expiresAt > nowMs) {
          return cached.value;
        }
        this.cache.delete(cleanSg26);
      }
    }

    const escapedSg26 = escapeSqlLiteral(cleanSg26);
    const queryParams = new URLSearchParams({
      f: 'geojson',
      where: `SG26_CODE = '${escapedSg26}'`,
      outFields: LIVE_COCT_PARCEL_OUT_FIELDS,
      returnGeometry: 'true',
      outSR: '4326',
      resultRecordCount: '1',
    });

    const url = `${this.parcelsEndpoint}/query?${queryParams.toString()}`;

    const response = await this.fetchWithBoundedTimeout(url);
    if (!response || !response.ok) {
      return null;
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return null;
    }

    if (!data || typeof data !== 'object') {
      return null;
    }

    const payload = data as { error?: unknown; features?: unknown };
    if (payload.error) {
      return null;
    }

    const features = Array.isArray(payload.features) ? payload.features : [];
    if (features.length === 0) {
      return null;
    }

    const firstFeature = features[0] as {
      properties?: Record<string, unknown>;
      geometry?: unknown;
    };
    const props =
      firstFeature?.properties && typeof firstFeature.properties === 'object'
        ? firstFeature.properties
        : {};

    const { geometry, coordinates } = extractValidatedGeometryAndCentroid(firstFeature?.geometry);
    if (!coordinates && !geometry) {
      return null;
    }

    const zoningCode = pickOptionalString(
      props.ZONING,
      props.INT_ZONE_CODE,
      props.zoningCode,
      props.zoning
    );
    const areaSqm = pickOptionalPositiveNumber(
      props.Shape__Area,
      props['SHAPE.STArea()'],
      props.AREA_SQM,
      props.areaSqm
    );

    const adapted: AdaptedParcelRecord = Object.freeze({
      sg26: cleanSg26,
      zoningCode,
      areaSqm,
      coordinates: coordinates
        ? (Object.freeze([coordinates[0], coordinates[1]]) as readonly [number, number])
        : undefined,
      geometry,
      provenance: 'SERVER_VERIFIED_SPATIAL',
      spatialFlags: Object.freeze({}),
    });

    if (this.cacheTtlMs > 0) {
      if (this.cache.size >= this.maxCacheEntries) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) {
          this.cache.delete(oldestKey);
        }
      }
      this.cache.set(cleanSg26, {
        value: adapted,
        expiresAt: this.now() + this.cacheTtlMs,
      });
    }

    return adapted;
  }

  private async fetchWithBoundedTimeout(url: string): Promise<Response | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const fetchPromise = Promise.resolve().then(() =>
        this.fetchFn(url, {
          signal: AbortSignal.timeout(this.timeoutMs),
        })
      );
      const timeoutPromise = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), this.timeoutMs);
      });

      const result = await Promise.race([fetchPromise, timeoutPromise]);
      if (result === null) {
        fetchPromise.catch(() => {});
        return null;
      }
      return result;
    } catch {
      return null;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    }
  }
}

export function createLiveCoctParcelEvidenceAdapter(
  options?: LiveCoctParcelEvidenceAdapterOptions
): LiveCoctParcelEvidenceAdapter {
  return new LiveCoctParcelEvidenceAdapter(options);
}
