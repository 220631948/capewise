/**
 * ============================================================
 * FILE: src/server/tiles/tileServiceHelpers.ts
 * PURPOSE:
 *   Shared bounded LRU + TTL cache, bucket types, Firestore index-error
 *   detection, feature deduplication, spatial bucket grouping, parameterized
 *   `geojson-vt` index creation, and single-flight/multi-bucket orchestration
 *   helpers for server vector tile services.
 *
 * RESPONSIBILITIES:
 *   - Provide `BoundedTtlLruCache` with timestamped TTL expiration and LRU caps
 *   - Detect Firestore `FAILED_PRECONDITION` / missing composite index errors
 *   - Deduplicate `KeyedFeature` lists deterministically while preserving order
 *   - Group keyed features into spatial bucket maps
 *   - Build parameterized `geojson-vt` indexes with optional geometry filtering
 *   - Coalesce single-flight bucket hydration with guaranteed `finally` cleanup
 *   - Resolve single-bucket and merged multi-bucket tile indexes
 *
 * ARCHITECTURE ROLE:
 *   Shared internal utility module consumed by
 *   `src/server/tiles/propertyTileService.ts` and
 *   `src/server/tiles/importedLayerTileService.ts`.
 *
 * KEY ELEMENTS:
 *   - BoundedTtlLruCache, CacheStats
 *   - KeyedFeature, GeoJsonVtIndexLike, GeoJsonVtFactory, CachedBucket, TileIndexOptions
 *   - isIndexNotReadyError, deduplicateKeyedFeatures, appendFeatureToBuckets
 *   - createSafeTileIndex, createTileIndex, loadCachedBucket, resolveTileIndexForBuckets
 *
 * DEPENDENCIES:
 *   - geojson-vt (geojsonvt)
 *
 * DATA FLOW:
 *   Input:
 *     Keyed GeoJSON features, spatial bucket keys, cache instances, and
 *     per-service `geojson-vt` options and bucket loaders
 *   Output:
 *     Cached bucket entries and `GeoJsonVtIndexLike` tile indexes
 *
 * CHANGE NOTES:
 *   - `BoundedTtlLruCache` uses timestamped TTL checks rather than `setTimeout`
 *     to avoid timer leaks under high tile churn.
 *   - `loadCachedBucket` always deletes `cacheKey` from `inFlightBuckets` in a
 *     `finally` block so rejected loaders never leave stuck promises.
 *
 * AI AGENT NOTES:
 *   - Never introduce dynamic JS property writes (`Object.defineProperty`,
 *     computed property names, or non-literal element assignments) in this file.
 *   - Preserve exact `geojson-vt` parameter passing (`maxZoom`, `indexMaxZoom`)
 *     configured by each caller service.
 * ============================================================
 */

import geojsonvt from 'geojson-vt';

interface CacheEntry<V> {
  value: V;
  expiresAt: number;
}

export interface CacheStats {
  hits: number;
  misses: number;
  evictions: number;
  size: number;
}

/**
 * Bounded LRU cache with timestamped TTL eviction.
 * Avoids `setTimeout` timer leaks while keeping memory strictly bounded.
 */
export class BoundedTtlLruCache<K, V> {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly store = new Map<K, CacheEntry<V>>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxEntries: number, ttlMs: number, now: () => number = () => Date.now()) {
    this.maxEntries = Math.max(1, maxEntries);
    this.ttlMs = Math.max(1, ttlMs);
    this.now = now;
  }

  get(key: K): V | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }

    if (this.now() >= entry.expiresAt) {
      this.store.delete(key);
      this.evictions += 1;
      this.misses += 1;
      return undefined;
    }

    // Refresh LRU order
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits += 1;
    return entry.value;
  }

  has(key: K): boolean {
    const entry = this.store.get(key);
    if (!entry) return false;
    if (this.now() >= entry.expiresAt) {
      this.store.delete(key);
      this.evictions += 1;
      return false;
    }
    return true;
  }

  set(key: K, value: V): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
        this.evictions += 1;
      }
    }

    this.store.set(key, {
      value,
      expiresAt: this.now() + this.ttlMs,
    });
  }

  delete(key: K): boolean {
    return this.store.delete(key);
  }

  deleteWhere(predicate: (key: K) => boolean): number {
    let removed = 0;
    for (const key of Array.from(this.store.keys())) {
      if (predicate(key)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }

  getStats(): CacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      size: this.store.size,
    };
  }
}

export interface KeyedFeature {
  key: string;
  feature: GeoJSON.Feature;
}

export interface GeoJsonVtIndexLike {
  getTile(z: number, x: number, y: number): unknown;
}

export type GeoJsonVtFactory = (
  geojson: GeoJSON.FeatureCollection,
  options: { maxZoom: number; indexMaxZoom: number },
) => GeoJsonVtIndexLike;

export interface CachedBucket {
  keyedFeatures: KeyedFeature[];
  tileIndex: GeoJsonVtIndexLike;
}

export interface TileIndexOptions {
  maxZoom: number;
  indexMaxZoom: number;
  isValidGeometry?: (geometry: unknown) => boolean;
  logger?: Pick<Console, 'warn'>;
  factory?: GeoJsonVtFactory;
}

export interface LoadCachedBucketOptions {
  cacheKey: string;
  bucketCache: BoundedTtlLruCache<string, CachedBucket>;
  inFlightBuckets: Map<string, Promise<CachedBucket>>;
  indexOptions: TileIndexOptions;
  loadFeatures: () => Promise<KeyedFeature[]>;
}

export function isIndexNotReadyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; message?: unknown };
  if (
    record.code === 9 ||
    record.code === 'failed-precondition' ||
    record.code === 'FAILED_PRECONDITION'
  ) {
    return true;
  }
  const msg = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  return (
    msg.includes('failed_precondition') ||
    msg.includes('requires an index') ||
    msg.includes('composite index')
  );
}

export function deduplicateKeyedFeatures(items: KeyedFeature[]): KeyedFeature[] {
  const seen = new Set<string>();
  const deduped: KeyedFeature[] = [];
  for (const item of items) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    deduped.push(item);
  }
  return deduped;
}

export function appendFeatureToBuckets(
  featuresByBucket: Map<string, KeyedFeature[]>,
  bucketKeys: readonly string[],
  keyedFeature: KeyedFeature,
): void {
  for (const bucketKey of bucketKeys) {
    let list = featuresByBucket.get(bucketKey);
    if (!list) {
      list = [];
      featuresByBucket.set(bucketKey, list);
    }
    list.push(keyedFeature);
  }
}

const defaultGeoJsonVtFactory: GeoJsonVtFactory = (geojson, options) =>
  new geojsonvt(geojson, options) as unknown as GeoJsonVtIndexLike;

/**
 * Builds a geojson-vt index with per-feature failure isolation so a single
 * corrupt feature never triggers an HTTP 500 for valid features in the bucket.
 */
export function createSafeTileIndex(
  features: GeoJSON.Feature[],
  options: { maxZoom?: number; indexMaxZoom?: number } = {},
  logger: Pick<Console, 'warn'> = console,
  factory: GeoJsonVtFactory = defaultGeoJsonVtFactory,
): GeoJsonVtIndexLike {
  const vtOptions = {
    maxZoom: options.maxZoom ?? 22,
    indexMaxZoom: options.indexMaxZoom ?? 5,
  };
  const geojson: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features,
  };

  try {
    return factory(geojson, vtOptions);
  } catch (batchErr: unknown) {
    logger.warn(
      `[TILES] geojson-vt batch indexing failed (${features.length} features); isolating bad features:`,
      batchErr instanceof Error ? batchErr.message : batchErr,
    );

    const validFeatures: GeoJSON.Feature[] = [];
    for (const feature of features) {
      try {
        factory({ type: 'FeatureCollection', features: [feature] }, vtOptions);
        validFeatures.push(feature);
      } catch (featureErr: unknown) {
        const featureId =
          feature.properties &&
          typeof feature.properties === 'object' &&
          'id' in feature.properties
            ? String((feature.properties as Record<string, unknown>).id)
            : 'unknown';
        logger.warn(
          `[TILES] Dropping feature "${featureId}" after geojson-vt indexing failure:`,
          featureErr instanceof Error ? featureErr.message : featureErr,
        );
      }
    }

    try {
      return factory({ type: 'FeatureCollection', features: validFeatures }, vtOptions);
    } catch (finalErr: unknown) {
      logger.warn(
        '[TILES] Final geojson-vt indexing failed after isolation; returning empty tile index:',
        finalErr instanceof Error ? finalErr.message : finalErr,
      );
      return { getTile: () => null };
    }
  }
}

export function createTileIndex(
  features: GeoJSON.Feature[],
  options: TileIndexOptions,
): GeoJsonVtIndexLike {
  const { maxZoom, indexMaxZoom, isValidGeometry, logger, factory } = options;
  const filteredFeatures = isValidGeometry
    ? features.filter((feature) => Boolean(feature) && isValidGeometry(feature.geometry))
    : features;
  return createSafeTileIndex(filteredFeatures, { maxZoom, indexMaxZoom }, logger, factory);
}

export async function loadCachedBucket(
  options: LoadCachedBucketOptions,
): Promise<CachedBucket> {
  const { cacheKey, bucketCache, inFlightBuckets, indexOptions, loadFeatures } = options;
  const cached = bucketCache.get(cacheKey);
  if (cached) return cached;

  const inFlight = inFlightBuckets.get(cacheKey);
  if (inFlight) return inFlight;

  const promise = (async (): Promise<CachedBucket> => {
    const keyedFeatures = deduplicateKeyedFeatures(await loadFeatures());
    const tileIndex = createTileIndex(
      keyedFeatures.map((item) => item.feature),
      indexOptions,
    );
    const entry: CachedBucket = {
      keyedFeatures,
      tileIndex,
    };
    bucketCache.set(cacheKey, entry);
    return entry;
  })().finally(() => {
    inFlightBuckets.delete(cacheKey);
  });

  inFlightBuckets.set(cacheKey, promise);
  return promise;
}

export async function resolveTileIndexForBuckets(
  bucketKeys: readonly string[],
  loadBucket: (bucketKey: string) => Promise<CachedBucket>,
  indexOptions: TileIndexOptions,
): Promise<GeoJsonVtIndexLike> {
  if (bucketKeys.length === 1) {
    const bucket = await loadBucket(bucketKeys[0]);
    return bucket.tileIndex;
  }

  const buckets = await Promise.all(bucketKeys.map((bucketKey) => loadBucket(bucketKey)));
  const merged = deduplicateKeyedFeatures(buckets.flatMap((bucket) => bucket.keyedFeatures));
  return createTileIndex(
    merged.map((item) => item.feature),
    indexOptions,
  );
}
