/**
 * ============================================================
 * FILE: src/server/tiles/layerTileService.ts
 * PURPOSE:
 *   Single-flight layer loading, negative caching, asynchronous WCG
 *   provincial cadastre seed loading, bounded LRU + TTL geojson-vt
 *   index and PBF buffer caching, and atomic stale-while-revalidate
 *   cadastre index swaps for `GET /api/tiles/:layerId/:z/:x/:y.pbf`.
 *
 * RESPONSIBILITIES:
 *   - Derive privilege- and tenant-scoped cache keys via
 *     `buildLayerTileCacheKey(layerId, isSuper, callerTenant)`
 *   - Coalesce concurrent cold cache misses per `cacheKey` via
 *     `inFlightLayers` with cleanup in `finally`
 *   - Enforce strict tenant ownership on Firestore `imported_geojson`
 *     documents (`403 TENANT_MISMATCH`), never caching forbidden results
 *   - Negative-cache confirmed missing (`204`) layers with a short TTL
 *     while skipping negative caching on transient Firestore errors
 *   - Load `src/data/wcg_provincial_cadastre_seed.json` asynchronously
 *     with `fs.promises.readFile` and promise deduplication (zero sync I/O)
 *   - Cache encoded PBF buffers (and empty tiles) in a bounded LRU cache
 *     keyed by `${cacheKey}:${z}/${x}/${y}`
 *   - Atomically rebuild and swap cached provincial cadastre indexes during
 *     background WCG hydration without forcing a blocking cold miss
 *
 * ARCHITECTURE ROLE:
 *   Backend vector tile service invoked by `server.ts` for
 *   `GET /api/tiles/:layerId/:z/:x/:y.pbf` and background WCG hydration.
 *
 * KEY ELEMENTS:
 *   - createLayerTileService
 *   - LayerTileService
 *   - LayerTileRequest
 *   - LayerTileResult
 *   - PROVINCIAL_CADASTRE_LAYER_IDS
 *
 * DEPENDENCIES:
 *   - node:fs/promises
 *   - node:path
 *   - geojson-vt (geojsonvt)
 *   - vt-pbf (vtpbf)
 *   - ../http/tileCache
 *   - ./propertyTileService (BoundedTtlLruCache)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore db instance, layerId, tile (z, x, y), caller tenant/superAdmin
 *     identity, and optional live WCG cadastre FeatureCollection updates
 *   Output:
 *     Discriminated union `{ status: 'ok', pbfBuffer } | { status: 'empty' } | { status: 'forbidden' }`
 *
 * CHANGE NOTES:
 *   - Extracted from inline handler in `server.ts` to match `propertyTileService.ts`
 *     single-flight and PBF caching architecture.
 *
 * AI AGENT NOTES:
 *   - Never use synchronous filesystem calls (`existsSync`, `readFileSync`) here.
 *   - Always clean up `inFlightLayers` and `inFlightSeedLoad` in `finally`.
 *   - Never cache `403 TENANT_MISMATCH` or transient Firestore errors.
 * ============================================================
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {
  TILE_CACHE_TTL_MS,
  buildLayerTileCacheKey,
  isScopedKeyForLayer,
} from '../http/tileCache.ts';
import {
  BoundedTtlLruCache,
  type CacheStats,
} from './propertyTileService.ts';

export const PROVINCIAL_CADASTRE_LAYER_IDS = [
  'wcg-provincial-cadastre',
  'provincial_cadastre',
  'wcg_cadastre',
] as const;

export const UDZ_LAYER_IDS = ['cct-udz-boundary', 'udz'] as const;

export const DEFAULT_LAYER_TTL_MS = TILE_CACHE_TTL_MS;
export const DEFAULT_NEGATIVE_TTL_MS = 60 * 1000;
export const DEFAULT_MAX_LAYER_CACHE_ENTRIES = 64;
export const DEFAULT_MAX_NEGATIVE_CACHE_ENTRIES = 256;
export const DEFAULT_MAX_PBF_CACHE_ENTRIES = 1024;

export interface LayerDocSnapshotLike {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface LayerFirestoreLike {
  collection(name: string): {
    doc(id: string): {
      get(): Promise<LayerDocSnapshotLike>;
    };
  };
}

export interface LayerGeoJsonVtIndexLike {
  getTile(z: number, x: number, y: number): unknown;
}

export interface LayerTileRequest {
  db: LayerFirestoreLike | null;
  layerId: string;
  z: number;
  x: number;
  y: number;
  callerTenant: string | null;
  isSuper: boolean;
}

export type LayerTileResult =
  | { status: 'ok'; pbfBuffer: Buffer }
  | { status: 'empty' }
  | { status: 'forbidden' };

export interface LayerTileServiceOptions {
  udzGeoJson?: GeoJSON.FeatureCollection;
  cadastreSeedPath?: string;
  readSeedFile?: (filePath: string) => Promise<string>;
  layerTtlMs?: number;
  negativeTtlMs?: number;
  pbfTtlMs?: number;
  maxLayerEntries?: number;
  maxNegativeEntries?: number;
  maxPbfEntries?: number;
  now?: () => number;
  createTileIndex?: (geojson: GeoJSON.FeatureCollection) => LayerGeoJsonVtIndexLike;
  encodeTilePbf?: (layerId: string, tile: unknown) => Buffer;
  logger?: Pick<Console, 'warn' | 'error'>;
}

export interface CadastreSwapResult {
  swappedKeys: string[];
  evictedPbfEntries: number;
}

export interface LayerTileServiceStats {
  layerIndexCache: CacheStats;
  negativeCache: CacheStats;
  pbfCache: CacheStats;
  inFlightCount: number;
}

export interface LayerTileService {
  getTilePbf(req: LayerTileRequest): Promise<LayerTileResult>;
  refreshProvincialCadastre(geojson: GeoJSON.FeatureCollection): CadastreSwapResult;
  clearCaches(): void;
  getStats(): LayerTileServiceStats;
}

type LayerSource = 'firestore' | 'cadastre' | 'udz';

interface CachedLayerIndex {
  tileIndex: LayerGeoJsonVtIndexLike;
  source: LayerSource;
}

type LayerLoadResult =
  | { status: 'ready'; tileIndex: LayerGeoJsonVtIndexLike }
  | { status: 'empty' }
  | { status: 'forbidden' };

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

function isProvincialCadastreLayer(layerId: string): boolean {
  return (PROVINCIAL_CADASTRE_LAYER_IDS as readonly string[]).includes(layerId);
}

function isUdzLayer(layerId: string): boolean {
  return (UDZ_LAYER_IDS as readonly string[]).includes(layerId);
}

const FORBIDDEN_LAYER_IDS = new Set(['__proto__', 'constructor', 'prototype']);

function isUnsafeLayerId(layerId: string): boolean {
  return !layerId || FORBIDDEN_LAYER_IDS.has(layerId);
}

function sanitizeLayerIdForLog(layerId: string): string {
  return layerId.replace(/[\r\n]/g, '');
}

function defaultCreateTileIndex(geojson: GeoJSON.FeatureCollection): LayerGeoJsonVtIndexLike {
  return new geojsonvt(geojson, { maxZoom: 20, indexMaxZoom: 7 }) as unknown as LayerGeoJsonVtIndexLike;
}

function defaultEncodeTilePbf(layerId: string, tile: unknown): Buffer {
  const layers = Object.fromEntries([
    [layerId, tile as Parameters<typeof vtpbf.fromGeojsonVt>[0][string]],
  ]) as Parameters<typeof vtpbf.fromGeojsonVt>[0];
  return Buffer.from(vtpbf.fromGeojsonVt(layers));
}

function extractBaseCacheKeyFromPbfKey(pbfKey: string): string {
  const sep = pbfKey.lastIndexOf(':');
  return sep >= 0 ? pbfKey.slice(0, sep) : pbfKey;
}

export function createLayerTileService(options: LayerTileServiceOptions = {}): LayerTileService {
  const now = options.now ?? (() => Date.now());
  const layerTtlMs = options.layerTtlMs ?? DEFAULT_LAYER_TTL_MS;
  const negativeTtlMs = options.negativeTtlMs ?? DEFAULT_NEGATIVE_TTL_MS;
  const pbfTtlMs = options.pbfTtlMs ?? DEFAULT_LAYER_TTL_MS;
  const maxLayerEntries = options.maxLayerEntries ?? DEFAULT_MAX_LAYER_CACHE_ENTRIES;
  const maxNegativeEntries = options.maxNegativeEntries ?? DEFAULT_MAX_NEGATIVE_CACHE_ENTRIES;
  const maxPbfEntries = options.maxPbfEntries ?? DEFAULT_MAX_PBF_CACHE_ENTRIES;
  const cadastreSeedPath =
    options.cadastreSeedPath ??
    path.join(process.cwd(), 'src/data/wcg_provincial_cadastre_seed.json');
  const readSeedFile =
    options.readSeedFile ?? ((filePath: string) => fs.readFile(filePath, 'utf8'));
  const createTileIndex = options.createTileIndex ?? defaultCreateTileIndex;
  const encodeTilePbf = options.encodeTilePbf ?? defaultEncodeTilePbf;
  const logger = options.logger ?? console;

  const layerIndexCache = new BoundedTtlLruCache<string, CachedLayerIndex>(
    maxLayerEntries,
    layerTtlMs,
    now,
  );
  const negativeCache = new BoundedTtlLruCache<string, true>(
    maxNegativeEntries,
    negativeTtlMs,
    now,
  );
  const pbfCache = new BoundedTtlLruCache<string, Buffer | null>(
    maxPbfEntries,
    pbfTtlMs,
    now,
  );
  const inFlightLayers = new Map<string, Promise<LayerLoadResult>>();

  let cachedProvincialCadastreGeoJson: GeoJSON.FeatureCollection | null = null;
  let inFlightSeedLoad: Promise<GeoJSON.FeatureCollection> | null = null;
  let cadastreVersion = 0;

  async function getProvincialCadastreGeoJson(): Promise<GeoJSON.FeatureCollection> {
    if (cachedProvincialCadastreGeoJson) {
      return cachedProvincialCadastreGeoJson;
    }
    if (inFlightSeedLoad) {
      return inFlightSeedLoad;
    }

    const loadVersion = cadastreVersion;
    const seedPromise = (async (): Promise<GeoJSON.FeatureCollection> => {
      try {
        const raw = await readSeedFile(cadastreSeedPath);
        const parsed = JSON.parse(raw) as GeoJSON.FeatureCollection;
        if (cadastreVersion === loadVersion) {
          cachedProvincialCadastreGeoJson = parsed;
        }
        return cachedProvincialCadastreGeoJson ?? parsed;
      } catch (err) {
        logger.warn('[Provincial Cadastre] Failed to load local seed file:', err);
        return cachedProvincialCadastreGeoJson ?? EMPTY_FEATURE_COLLECTION;
      }
    })().finally(() => {
      if (inFlightSeedLoad === seedPromise) {
        inFlightSeedLoad = null;
      }
    });

    inFlightSeedLoad = seedPromise;
    return seedPromise;
  }

  async function loadLayerIndex(
    db: LayerFirestoreLike | null,
    layerId: string,
    cacheKey: string,
    callerTenant: string | null,
    isSuper: boolean,
  ): Promise<LayerLoadResult> {
    const cached = layerIndexCache.get(cacheKey);
    if (cached) {
      return { status: 'ready', tileIndex: cached.tileIndex };
    }

    if (negativeCache.has(cacheKey)) {
      return { status: 'empty' };
    }

    const existingInFlight = inFlightLayers.get(cacheKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const promise = (async (): Promise<LayerLoadResult> => {
      let geojson: GeoJSON.FeatureCollection | null = null;
      let source: LayerSource | null = null;
      let firestoreLookupFailed = false;
      let firestoreQueried = false;

      if (db) {
        firestoreQueried = true;
        try {
          const doc = await db.collection('imported_geojson').doc(layerId).get();
          if (doc.exists) {
            const data = doc.data();
            // Tenant ownership check: only the owning tenant (or super_admin)
            // can render an imported layer's vector tiles.
            if (!isSuper && data?.tenantId && data.tenantId !== callerTenant) {
              return { status: 'forbidden' };
            }
            if (data?.geojson) {
              geojson = data.geojson as GeoJSON.FeatureCollection;
              source = 'firestore';
            } else if (data?.features) {
              geojson = {
                type: 'FeatureCollection',
                features: data.features as GeoJSON.Feature[],
              };
              source = 'firestore';
            }
          }
        } catch (err) {
          firestoreLookupFailed = true;
          logger.warn('[Vector Tiles] Firestore lookup error for', sanitizeLayerIdForLog(layerId), err);
        }
      }

      const versionBeforeCadastreLoad = cadastreVersion;
      // Fallback for Western Cape provincial cadastre & regional farms
      if (!geojson && isProvincialCadastreLayer(layerId)) {
        geojson = await getProvincialCadastreGeoJson();
        source = 'cadastre';
      }

      // Fallback for CoCT Urban Development Zone (UDZ) boundaries
      if (!geojson && isUdzLayer(layerId) && options.udzGeoJson) {
        geojson = options.udzGeoJson;
        source = 'udz';
      }

      if (!geojson || !source) {
        // Negative-cache confirmed missing layers so repeated 204 requests do not
        // hammer Firestore, but skip negative caching on transient Firestore errors.
        if (firestoreQueried && !firestoreLookupFailed) {
          negativeCache.set(cacheKey, true);
        }
        return { status: 'empty' };
      }

      // If live WCG hydration swapped while this seed load was in flight,
      // prefer the freshly hydrated dataset over stale seed data.
      if (
        source === 'cadastre' &&
        cadastreVersion !== versionBeforeCadastreLoad &&
        cachedProvincialCadastreGeoJson
      ) {
        const alreadySwapped = layerIndexCache.get(cacheKey);
        if (alreadySwapped && alreadySwapped.source === 'cadastre') {
          return { status: 'ready', tileIndex: alreadySwapped.tileIndex };
        }
        geojson = cachedProvincialCadastreGeoJson;
      }

      const tileIndex = createTileIndex(geojson);
      layerIndexCache.set(cacheKey, { tileIndex, source });
      negativeCache.delete(cacheKey);
      return { status: 'ready', tileIndex };
    })().finally(() => {
      inFlightLayers.delete(cacheKey);
    });

    inFlightLayers.set(cacheKey, promise);
    return promise;
  }

  async function getTilePbf(req: LayerTileRequest): Promise<LayerTileResult> {
    const { db, layerId, z, x, y, callerTenant, isSuper } = req;

    if (
      isUnsafeLayerId(layerId) ||
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 0
    ) {
      return { status: 'empty' };
    }

    // Privilege- and tenant-scoped cache key so super_admin tiles never leak into
    // non-admin buckets and one tenant never renders another tenant's layer tiles.
    const cacheKey = buildLayerTileCacheKey(layerId, isSuper, callerTenant);
    const pbfKey = `${cacheKey}:${z}/${x}/${y}`;

    if (pbfCache.has(pbfKey)) {
      const cachedPbf = pbfCache.get(pbfKey) ?? null;
      return cachedPbf ? { status: 'ok', pbfBuffer: cachedPbf } : { status: 'empty' };
    }

    const layerResult = await loadLayerIndex(db, layerId, cacheKey, callerTenant, isSuper);
    if (layerResult.status === 'forbidden') {
      return { status: 'forbidden' };
    }
    if (layerResult.status === 'empty') {
      return { status: 'empty' };
    }

    const tile = layerResult.tileIndex.getTile(z, x, y);
    if (!tile) {
      pbfCache.set(pbfKey, null);
      return { status: 'empty' };
    }

    const pbfBuffer = encodeTilePbf(layerId, tile);
    pbfCache.set(pbfKey, pbfBuffer);
    return { status: 'ok', pbfBuffer };
  }

  function refreshProvincialCadastre(geojson: GeoJSON.FeatureCollection): CadastreSwapResult {
    cadastreVersion += 1;
    cachedProvincialCadastreGeoJson = geojson;

    // Identify active cached cadastre keys before mutating any cache state.
    const matchingKeys = layerIndexCache.activeKeys().filter((cacheKey) =>
      PROVINCIAL_CADASTRE_LAYER_IDS.some((layerId) => isScopedKeyForLayer(cacheKey, layerId)),
    );

    const swappedKeys: string[] = [];
    if (matchingKeys.length > 0) {
      // Build the replacement geojson-vt index BEFORE swapping active entries
      // so concurrent readers never observe an uncached cold miss.
      const refreshedIndex = createTileIndex(geojson);
      for (const cacheKey of matchingKeys) {
        const current = layerIndexCache.get(cacheKey);
        if (current && current.source === 'cadastre') {
          layerIndexCache.set(cacheKey, { tileIndex: refreshedIndex, source: 'cadastre' });
          swappedKeys.push(cacheKey);
        }
      }
    }

    negativeCache.deleteWhere((cacheKey) =>
      PROVINCIAL_CADASTRE_LAYER_IDS.some((layerId) => isScopedKeyForLayer(cacheKey, layerId)),
    );

    const evictedPbfEntries = pbfCache.deleteWhere((pbfKey) => {
      const baseKey = extractBaseCacheKeyFromPbfKey(pbfKey);
      return PROVINCIAL_CADASTRE_LAYER_IDS.some((layerId) =>
        isScopedKeyForLayer(baseKey, layerId),
      );
    });

    return { swappedKeys, evictedPbfEntries };
  }

  function clearCaches(): void {
    layerIndexCache.clear();
    negativeCache.clear();
    pbfCache.clear();
    inFlightLayers.clear();
    cachedProvincialCadastreGeoJson = null;
    inFlightSeedLoad = null;
  }

  function getStats(): LayerTileServiceStats {
    return {
      layerIndexCache: layerIndexCache.getStats(),
      negativeCache: negativeCache.getStats(),
      pbfCache: pbfCache.getStats(),
      inFlightCount: inFlightLayers.size,
    };
  }

  return {
    getTilePbf,
    refreshProvincialCadastre,
    clearCaches,
    getStats,
  };
}
