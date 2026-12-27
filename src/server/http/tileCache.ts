/**
 * ============================================================
 * FILE: src/server/http/tileCache.ts
 * PURPOSE:
 *   Privilege- and tenant-scoped cache key construction, consistent
 *   TTL eviction, single-flight coalescing, short-TTL negative caching,
 *   async seed loading, and scoped layer invalidation for the in-memory
 *   vector tile cache in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Isolate super_admin vector tile cache buckets from non-admin
 *     tenant and public buckets (prevents cross-tenant cache poisoning)
 *   - Prefix non-admin tenant buckets with `tenant_` so no tenant ID
 *     literal (`super_admin`, `public`) can collide with reserved buckets
 *   - Enforce consistent TTL expiration (default 15 minutes; 60 seconds
 *     for negative cache sentinels) across vector tile routes
 *   - Coalesce concurrent cold cache misses per scoped cache key so
 *     parallel viewport tile bursts share one backend load and index build
 *   - Load local GeoJSON seed files asynchronously with in-flight
 *     promise deduplication to avoid synchronous event-loop stalls
 *   - Invalidate all scoped positive and negative cache entries for
 *     refreshed reference layers such as the Western Cape provincial cadastre
 * ============================================================
 */

export const TILE_CACHE_TTL_MS = 15 * 60 * 1000;
export const TILE_CACHE_NEGATIVE_TTL_MS = 60 * 1000;
export const TILE_CACHE_MISSING_SENTINEL = Symbol('TILE_CACHE_MISSING_SENTINEL');

const cacheTimers = new WeakMap<Record<string, unknown>, Map<string, NodeJS.Timeout>>();
const cacheLayerGenerations = new WeakMap<Record<string, unknown>, Map<string, number>>();

function getTimerMap(tileCache: Record<string, unknown>): Map<string, NodeJS.Timeout> {
  let timers = cacheTimers.get(tileCache);
  if (!timers) {
    timers = new Map<string, NodeJS.Timeout>();
    cacheTimers.set(tileCache, timers);
  }
  return timers;
}

function getLayerGenerationMap(tileCache: Record<string, unknown>): Map<string, number> {
  let generations = cacheLayerGenerations.get(tileCache);
  if (!generations) {
    generations = new Map<string, number>();
    cacheLayerGenerations.set(tileCache, generations);
  }
  return generations;
}

export function isMissingTileCacheEntry(entry: unknown): entry is typeof TILE_CACHE_MISSING_SENTINEL {
  return entry === TILE_CACHE_MISSING_SENTINEL;
}

export function getLayerTileInvalidationGeneration(
  tileCache: Record<string, unknown>,
  layerId: string,
): number {
  return cacheLayerGenerations.get(tileCache)?.get(layerId) ?? 0;
}

/**
 * Coalesce concurrent cold cache misses for the same scoped `cacheKey` into
 * a single in-flight promise and clean up the entry in `finally`.
 */
export function runSingleFlightTileLoad<T>(
  inFlightMap: Map<string, Promise<T>>,
  cacheKey: string,
  loader: () => Promise<T>,
): Promise<T> {
  const existing = inFlightMap.get(cacheKey);
  if (existing) {
    return existing;
  }

  const promise = Promise.resolve()
    .then(loader)
    .finally(() => {
      if (inFlightMap.get(cacheKey) === promise) {
        inFlightMap.delete(cacheKey);
      }
    });

  inFlightMap.set(cacheKey, promise);
  return promise;
}

export interface AsyncGeoJsonSeedLoaderOptions {
  seedPath: string;
  readFile: (filePath: string) => Promise<string>;
  parseJson?: (raw: string) => unknown;
  onWarn?: (err: unknown) => void;
}

export interface AsyncGeoJsonSeedLoader {
  get: () => Promise<unknown>;
  setLiveData: (data: unknown) => void;
}

/**
 * Asynchronously loads and parses a local GeoJSON seed file with single-flight
 * promise deduplication so concurrent cold requests share one non-blocking
 * disk read and JSON parse. Live background hydration via `setLiveData` takes
 * precedence over any in-flight local seed load.
 */
export function createAsyncGeoJsonSeedLoader(
  options: AsyncGeoJsonSeedLoaderOptions,
): AsyncGeoJsonSeedLoader {
  const { seedPath, readFile, parseJson = JSON.parse, onWarn } = options;
  let cachedGeoJson: unknown = null;
  let inFlightLoad: Promise<unknown> | null = null;

  return {
    get(): Promise<unknown> {
      if (cachedGeoJson) {
        return Promise.resolve(cachedGeoJson);
      }
      if (inFlightLoad) {
        return inFlightLoad;
      }

      const loadPromise = (async () => {
        try {
          const raw = await readFile(seedPath);
          const parsed = parseJson(raw);
          if (!cachedGeoJson) {
            cachedGeoJson = parsed;
          }
          return cachedGeoJson;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException | null)?.code;
          if (code !== 'ENOENT') {
            onWarn?.(err);
          }
          return cachedGeoJson ?? {
            type: 'FeatureCollection',
            features: [],
          };
        }
      })().finally(() => {
        if (inFlightLoad === loadPromise) {
          inFlightLoad = null;
        }
      });

      inFlightLoad = loadPromise;
      return loadPromise;
    },
    setLiveData(data: unknown): void {
      cachedGeoJson = data;
    },
  };
}

/**
 * Compute the privilege- and tenant-isolated cache scope segment.
 *
 * - `super_admin` callers bypass tenant filters, so they share a dedicated
 *   `super_admin` bucket and never populate or read non-admin buckets.
 * - Non-admin callers with a tenant ID receive `tenant_<tenantId>` so no
 *   tenant ID string can collide with `super_admin` or `public`.
 * - Non-admin callers without a tenant ID receive `public`.
 */
export function buildTileCacheScope(
  isSuper: boolean,
  callerTenant: string | null | undefined,
): string {
  if (isSuper) return 'super_admin';
  return callerTenant ? `tenant_${callerTenant}` : 'public';
}

export function buildPropertiesTileCacheKey(
  isSuper: boolean,
  callerTenant: string | null | undefined,
): string {
  return `property_data_tiles_${buildTileCacheScope(isSuper, callerTenant)}`;
}

export function buildLayerTileCacheKey(
  layerId: string,
  isSuper: boolean,
  callerTenant: string | null | undefined,
): string {
  return `layer_${layerId}_${buildTileCacheScope(isSuper, callerTenant)}`;
}

/**
 * Store a tile index in `tileCache` with automatic TTL eviction.
 * Replaces any existing timer for `cacheKey` and unrefs the timer so
 * pending evictions do not keep the Node event loop alive.
 */
export function setTileCacheEntry<T>(
  tileCache: Record<string, T>,
  cacheKey: string,
  tileIndex: T,
  ttlMs: number = TILE_CACHE_TTL_MS,
): NodeJS.Timeout {
  const timers = getTimerMap(tileCache);
  const existing = timers.get(cacheKey);
  if (existing) {
    clearTimeout(existing);
  }

  tileCache[cacheKey] = tileIndex;

  const timer = setTimeout(() => {
    delete tileCache[cacheKey];
    if (timers.get(cacheKey) === timer) {
      timers.delete(cacheKey);
    }
  }, ttlMs);

  timer.unref?.();
  timers.set(cacheKey, timer);
  return timer;
}

function isScopedKeyForLayer(cacheKey: string, layerId: string): boolean {
  if (cacheKey === layerId) return true;
  const prefix = `layer_${layerId}_`;
  if (!cacheKey.startsWith(prefix)) return false;
  const scope = cacheKey.slice(prefix.length);
  return scope === 'super_admin' || scope === 'public' || scope.startsWith('tenant_');
}

/**
 * Invalidate all cached tile entries (positive and negative) for the given
 * layer IDs across every privilege/tenant scope, clear their pending
 * expiration timers, bump per-layer invalidation generations, and optionally
 * evict matching in-flight load promises so new requests trigger a fresh
 * coalesced rebuild.
 */
export function invalidateLayerTileCache(
  tileCache: Record<string, unknown>,
  layerIds: readonly string[],
  inFlightMap?: Map<string, unknown>,
): number {
  const timers = cacheTimers.get(tileCache);
  const generations = getLayerGenerationMap(tileCache);
  for (const layerId of layerIds) {
    generations.set(layerId, (generations.get(layerId) ?? 0) + 1);
  }

  let removed = 0;

  for (const key of Object.keys(tileCache)) {
    if (layerIds.some((layerId) => isScopedKeyForLayer(key, layerId))) {
      delete tileCache[key];
      const timer = timers?.get(key);
      if (timer) {
        clearTimeout(timer);
        timers?.delete(key);
      }
      removed += 1;
    }
  }

  if (inFlightMap) {
    for (const key of Array.from(inFlightMap.keys())) {
      if (layerIds.some((layerId) => isScopedKeyForLayer(key, layerId))) {
        inFlightMap.delete(key);
      }
    }
  }

  return removed;
}
