/**
 * ============================================================
 * FILE: src/server/tiles/wcgProvincialCadastreTileService.ts
 * PURPOSE:
 *   Viewport-scoped, paginated, bounded-LRU-cached vector tile service
 *   for the Western Cape Provincial Cadastre & Farms layer backed by the
 *   active WCG Surveyor General `/server2/` SG_PlanningCadastre MapServer.
 *   Replaces the legacy 300-record startup hydration and aligns MVT
 *   encoding to `sourceLayer: 'cadastre'`.
 *
 * RESPONSIBILITIES:
 *   - Convert incoming slippy-map (z, x, y) requests to spatial bucket keys
 *     and EPSG:4326 [minLng, minLat, maxLng, maxLat] bounding boxes
 *   - Fetch viewport-scoped GeoJSON features from `/server2/` with
 *     resultOffset pagination beyond the old 300-record cap
 *   - Enforce bounded per-request timeouts so slow upstream government
 *     servers cannot stall Express 5 workers
 *   - Reject Null-Island [0, 0] and out-of-bounds geometries
 *   - Coalesce concurrent in-flight bucket fetches and cache indexes + PBF
 *     buffers in BoundedTtlLruCache instances
 *   - Encode vector tiles under `sourceLayer: 'cadastre'` to match
 *     src/registry/mapLayerRegistry.ts
 *
 * ARCHITECTURE ROLE:
 *   Backend vector tile service invoked by server.ts for
 *   GET /api/tiles/wcg-provincial-cadastre/:z/:x/:y.pbf (and aliases).
 *
 * KEY ELEMENTS:
 *   - WCG_CADASTRE_SOURCE_LAYER ('cadastre')
 *   - WCG_CADASTRE_QUERY_ENDPOINT
 *   - tileXYToWgs84Bbox()
 *   - createWcgProvincialCadastreTileService()
 *
 * DEPENDENCIES:
 *   - geojson-vt (geojsonvt)
 *   - vt-pbf (vtpbf)
 *   - ./propertyTileService (BoundedTtlLruCache, CacheStats)
 *   - ./spatialBuckets (tileToSpatialBucketKeys, isValidMercatorLonLat)
 *
 * DATA FLOW:
 *   Input: (z, x, y) tile coordinates
 *   Output: Encoded PBF Buffer (sourceLayer: 'cadastre') or null (HTTP 204)
 *
 * CHANGE NOTES:
 *   - Replaced the single unpaginated 300-record startup query in server.ts
 *     with viewport-scoped paginated fetching and bounded caching.
 *
 * AI AGENT NOTES:
 *   - Never emit sourceLayer 'wcg-provincial-cadastre'; always use 'cadastre'.
 *   - Always clean up inFlightBuckets in finally blocks.
 * ============================================================
 */

import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {
  BoundedTtlLruCache,
  type CacheStats,
} from './propertyTileService.ts';
import {
  isValidMercatorLonLat,
  tileToSpatialBucketKeys,
} from './spatialBuckets.ts';

export const WCG_CADASTRE_SOURCE_LAYER = 'cadastre' as const;
export const WCG_CADASTRE_LAYER_IDS = new Set([
  'wcg-provincial-cadastre',
  'provincial_cadastre',
  'wcg_cadastre',
]);

export const WCG_CADASTRE_QUERY_ENDPOINT =
  'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2/query';

export const WCG_CADASTRE_OUT_FIELDS =
  'OBJECTID,PRCL_KEY,TAG_VALUE,MUNICNAME,DISTRICT_N,GEOM_AREA,CSG_link,RD_name';

export const WCG_BUCKET_ZOOM = 11;
export const WCG_MIN_TILE_ZOOM = 9;
export const WCG_MAX_TILE_ZOOM = 22;
export const WCG_DEFAULT_PAGE_SIZE = 500;
export const WCG_DEFAULT_MAX_PAGES = 4;
export const WCG_DEFAULT_TIMEOUT_MS = 10_000;
export const WCG_DEFAULT_TTL_MS = 15 * 60 * 1000;
export const WCG_DEFAULT_MAX_BUCKET_ENTRIES = 128;
export const WCG_DEFAULT_MAX_PBF_ENTRIES = 512;

// Western Cape provincial bounding box in EPSG:4326 [minLng, minLat, maxLng, maxLat]
const WESTERN_CAPE_BBOX: readonly [number, number, number, number] = [
  17.5, -35.0, 24.5, -30.3,
];

interface GeoJsonVtIndexLike {
  getTile(z: number, x: number, y: number): unknown;
}

interface CachedWcgBucket {
  features: GeoJSON.Feature[];
  tileIndex: GeoJsonVtIndexLike;
  provenance: 'WCG_SURVEYOR_GENERAL_LIVE' | 'WCG_UPSTREAM_UNAVAILABLE';
}

export interface WcgProvincialCadastreTileServiceOptions {
  fetchFn?: typeof fetch;
  endpointUrl?: string;
  bucketZoom?: number;
  pageSize?: number;
  maxPages?: number;
  timeoutMs?: number;
  ttlMs?: number;
  maxBucketCacheEntries?: number;
  maxPbfCacheEntries?: number;
  now?: () => number;
  logger?: Pick<Console, 'warn'>;
}

export interface WcgTileResult {
  buffer: Buffer | null;
  sourceLayer: typeof WCG_CADASTRE_SOURCE_LAYER;
  provenance: 'WCG_SURVEYOR_GENERAL_LIVE' | 'WCG_UPSTREAM_UNAVAILABLE';
}

export interface WcgProvincialCadastreTileService {
  getTilePbf(z: number, x: number, y: number): Promise<WcgTileResult>;
  clearCaches(): void;
  getCacheStats(): {
    buckets: CacheStats;
    pbf: CacheStats;
    inFlightBuckets: number;
  };
}

/**
 * Converts a Web Mercator slippy-map tile (z, x, y) into its EPSG:4326
 * [minLng, minLat, maxLng, maxLat] bounding box.
 */
export function tileXYToWgs84Bbox(
  z: number,
  x: number,
  y: number,
): [number, number, number, number] {
  const n = Math.pow(2, z);
  const minLng = (x / n) * 360 - 180;
  const maxLng = ((x + 1) / n) * 360 - 180;

  const latRadNorth = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
  const latRadSouth = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n)));

  const maxLat = (latRadNorth * 180) / Math.PI;
  const minLat = (latRadSouth * 180) / Math.PI;

  return [minLng, minLat, maxLng, maxLat];
}

function bboxesIntersect(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function parseBucketKey(bucketKey: string): { z: number; x: number; y: number } | null {
  const match = bucketKey.match(/^z(\d+)\/(\d+)\/(\d+)$/);
  if (!match) return null;
  return {
    z: Number.parseInt(match[1], 10),
    x: Number.parseInt(match[2], 10),
    y: Number.parseInt(match[3], 10),
  };
}

function extractFirstCoord(coords: unknown): [number, number] | null {
  if (!Array.isArray(coords) || coords.length === 0) return null;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    return [coords[0], coords[1]];
  }
  return extractFirstCoord(coords[0]);
}

function normalizeWcgFeature(raw: unknown): GeoJSON.Feature | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as {
    type?: unknown;
    id?: string | number;
    geometry?: { type?: string; coordinates?: unknown } | null;
    properties?: Record<string, unknown> | null;
  };
  if (candidate.type !== 'Feature' || !candidate.geometry) return null;

  const sample = extractFirstCoord(candidate.geometry.coordinates);
  if (!sample || !isValidMercatorLonLat(sample[0], sample[1])) {
    return null;
  }

  const props = { ...(candidate.properties ?? {}) };
  const rdName = typeof props.RD_name === 'string' && props.RD_name.trim()
    ? `${props.RD_name.trim()} Farm`
    : 'Western Cape Farm Portion';

  props.CATEGORY = 'cadastre';
  props.PROVENANCE = 'WCG_SURVEYOR_GENERAL_LIVE';
  props.ERF_NO = props.TAG_VALUE ?? props.PRCL_KEY ?? '';
  props.FARM_NAME = rdName;
  props.PORTION_NO = props.TAG_VALUE ?? '';
  props.DISTRICT = props.DISTRICT_N ?? '';
  props.MUNICIPALITY = props.MUNICNAME ?? '';
  props.AREA_M2 = typeof props.GEOM_AREA === 'number' ? props.GEOM_AREA : 0;

  return {
    type: 'Feature',
    id: candidate.id,
    geometry: candidate.geometry as GeoJSON.Geometry,
    properties: props,
  };
}

function deduplicateFeatures(features: GeoJSON.Feature[]): GeoJSON.Feature[] {
  const seen = new Set<string>();
  const out: GeoJSON.Feature[] = [];
  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const key = String(props.OBJECTID ?? props.PRCL_KEY ?? f.id ?? `idx-${i}`);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

function createTileIndex(features: GeoJSON.Feature[]): GeoJsonVtIndexLike {
  const fc: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features,
  };
  return new geojsonvt(fc, {
    maxZoom: WCG_MAX_TILE_ZOOM,
    indexMaxZoom: 7,
  }) as unknown as GeoJsonVtIndexLike;
}

export function createWcgProvincialCadastreTileService(
  options: WcgProvincialCadastreTileServiceOptions = {},
): WcgProvincialCadastreTileService {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const endpointUrl = options.endpointUrl ?? WCG_CADASTRE_QUERY_ENDPOINT;
  const bucketZoom = options.bucketZoom ?? WCG_BUCKET_ZOOM;
  const pageSize = Math.max(1, options.pageSize ?? WCG_DEFAULT_PAGE_SIZE);
  const maxPages = Math.max(1, options.maxPages ?? WCG_DEFAULT_MAX_PAGES);
  const timeoutMs = Math.max(500, options.timeoutMs ?? WCG_DEFAULT_TIMEOUT_MS);
  const ttlMs = options.ttlMs ?? WCG_DEFAULT_TTL_MS;
  const now = options.now ?? (() => Date.now());
  const logger = options.logger ?? console;

  const bucketCache = new BoundedTtlLruCache<string, CachedWcgBucket>(
    options.maxBucketCacheEntries ?? WCG_DEFAULT_MAX_BUCKET_ENTRIES,
    ttlMs,
    now,
  );
  const pbfCache = new BoundedTtlLruCache<string, WcgTileResult>(
    options.maxPbfCacheEntries ?? WCG_DEFAULT_MAX_PBF_ENTRIES,
    ttlMs,
    now,
  );
  const inFlightBuckets = new Map<string, Promise<CachedWcgBucket>>();

  async function fetchPaginatedBucket(
    bbox: [number, number, number, number],
  ): Promise<{ features: GeoJSON.Feature[]; live: boolean }> {
    const collected: GeoJSON.Feature[] = [];
    let offset = 0;
    let hadSuccess = false;

    for (let page = 0; page < maxPages; page++) {
      const params = new URLSearchParams({
        where: '1=1',
        outFields: WCG_CADASTRE_OUT_FIELDS,
        outSR: '4326',
        inSR: '4326',
        geometry: `${bbox[0]},${bbox[1]},${bbox[2]},${bbox[3]}`,
        geometryType: 'esriGeometryEnvelope',
        spatialRel: 'esriSpatialRelIntersects',
        f: 'geojson',
        resultRecordCount: String(pageSize),
        resultOffset: String(offset),
      });

      const url = `${endpointUrl}?${params.toString()}`;
      try {
        const res = await fetchFn(url, {
          signal: AbortSignal.timeout(timeoutMs),
          headers: { Accept: 'application/geo+json, application/json' },
        });
        if (!res.ok) {
          logger.warn(`[WCG Cadastre Tiles] Upstream HTTP ${res.status} for offset ${offset}`);
          break;
        }
        const data = (await res.json()) as {
          type?: string;
          features?: unknown[];
          exceededTransferLimit?: boolean;
          properties?: { exceededTransferLimit?: boolean };
        };
        if (!data || !Array.isArray(data.features)) {
          break;
        }

        hadSuccess = true;
        const rawCount = data.features.length;
        for (const rawFeature of data.features) {
          const normalized = normalizeWcgFeature(rawFeature);
          if (normalized) {
            collected.push(normalized);
          }
        }

        offset += rawCount;
        const exceeded = Boolean(
          data.exceededTransferLimit ?? data.properties?.exceededTransferLimit,
        );
        if (rawCount === 0 || (rawCount < pageSize && !exceeded)) {
          break;
        }
      } catch (err) {
        logger.warn(
          '[WCG Cadastre Tiles] Upstream query failed:',
          err instanceof Error ? err.message : err,
        );
        break;
      }
    }

    return {
      features: deduplicateFeatures(collected),
      live: hadSuccess,
    };
  }

  async function loadBucket(bucketKey: string): Promise<CachedWcgBucket> {
    const cached = bucketCache.get(bucketKey);
    if (cached) return cached;

    const existing = inFlightBuckets.get(bucketKey);
    if (existing) return existing;

    const promise = (async (): Promise<CachedWcgBucket> => {
      const parsed = parseBucketKey(bucketKey);
      if (!parsed) {
        const empty: CachedWcgBucket = {
          features: [],
          tileIndex: createTileIndex([]),
          provenance: 'WCG_UPSTREAM_UNAVAILABLE',
        };
        return empty;
      }

      const bbox = tileXYToWgs84Bbox(parsed.z, parsed.x, parsed.y);
      if (!bboxesIntersect(bbox, WESTERN_CAPE_BBOX)) {
        const outside: CachedWcgBucket = {
          features: [],
          tileIndex: createTileIndex([]),
          provenance: 'WCG_SURVEYOR_GENERAL_LIVE',
        };
        bucketCache.set(bucketKey, outside);
        return outside;
      }

      const { features, live } = await fetchPaginatedBucket(bbox);
      const entry: CachedWcgBucket = {
        features,
        tileIndex: createTileIndex(features),
        provenance: live ? 'WCG_SURVEYOR_GENERAL_LIVE' : 'WCG_UPSTREAM_UNAVAILABLE',
      };
      bucketCache.set(bucketKey, entry);
      return entry;
    })().finally(() => {
      inFlightBuckets.delete(bucketKey);
    });

    inFlightBuckets.set(bucketKey, promise);
    return promise;
  }

  async function getTilePbf(z: number, x: number, y: number): Promise<WcgTileResult> {
    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < WCG_MIN_TILE_ZOOM ||
      z > WCG_MAX_TILE_ZOOM
    ) {
      return {
        buffer: null,
        sourceLayer: WCG_CADASTRE_SOURCE_LAYER,
        provenance: 'WCG_SURVEYOR_GENERAL_LIVE',
      };
    }

    const tileBbox = tileXYToWgs84Bbox(z, x, y);
    if (!bboxesIntersect(tileBbox, WESTERN_CAPE_BBOX)) {
      return {
        buffer: null,
        sourceLayer: WCG_CADASTRE_SOURCE_LAYER,
        provenance: 'WCG_SURVEYOR_GENERAL_LIVE',
      };
    }

    const pbfKey = `${z}/${x}/${y}`;
    const cached = pbfCache.get(pbfKey);
    if (cached) return cached;

    const bucketKeys = tileToSpatialBucketKeys(z, x, y, bucketZoom);
    if (bucketKeys.length === 0) {
      return {
        buffer: null,
        sourceLayer: WCG_CADASTRE_SOURCE_LAYER,
        provenance: 'WCG_SURVEYOR_GENERAL_LIVE',
      };
    }

    let tileIndex: GeoJsonVtIndexLike;
    let provenance: 'WCG_SURVEYOR_GENERAL_LIVE' | 'WCG_UPSTREAM_UNAVAILABLE';

    if (bucketKeys.length === 1) {
      const bucket = await loadBucket(bucketKeys[0]);
      tileIndex = bucket.tileIndex;
      provenance = bucket.provenance;
    } else {
      const buckets = await Promise.all(bucketKeys.map((k) => loadBucket(k)));
      const merged = deduplicateFeatures(buckets.flatMap((b) => b.features));
      tileIndex = createTileIndex(merged);
      provenance = buckets.some((b) => b.provenance === 'WCG_SURVEYOR_GENERAL_LIVE')
        ? 'WCG_SURVEYOR_GENERAL_LIVE'
        : 'WCG_UPSTREAM_UNAVAILABLE';
    }

    const tile = tileIndex.getTile(z, x, y);
    if (!tile) {
      const emptyResult: WcgTileResult = {
        buffer: null,
        sourceLayer: WCG_CADASTRE_SOURCE_LAYER,
        provenance,
      };
      pbfCache.set(pbfKey, emptyResult);
      return emptyResult;
    }

    const pbfBuffer = Buffer.from(
      vtpbf.fromGeojsonVt({
        [WCG_CADASTRE_SOURCE_LAYER]: tile as Parameters<typeof vtpbf.fromGeojsonVt>[0][string],
      }),
    );

    const result: WcgTileResult = {
      buffer: pbfBuffer,
      sourceLayer: WCG_CADASTRE_SOURCE_LAYER,
      provenance,
    };
    pbfCache.set(pbfKey, result);
    return result;
  }

  return {
    getTilePbf,
    clearCaches() {
      bucketCache.clear();
      pbfCache.clear();
    },
    getCacheStats() {
      return {
        buckets: bucketCache.getStats(),
        pbf: pbfCache.getStats(),
        inFlightBuckets: inFlightBuckets.size,
      };
    },
  };
}
