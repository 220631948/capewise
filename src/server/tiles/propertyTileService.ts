/**
 * ============================================================
 * FILE: src/server/tiles/propertyTileService.ts
 * PURPOSE:
 *   Spatial-bucketed Firestore querying, in-flight request coalescing,
 *   bounded LRU + timestamped TTL caching, and MVT (PBF) encoding for
 *   `GET /api/tiles/properties/:z/:x/:y.pbf`.
 *
 * RESPONSIBILITIES:
 *   - Map incoming z/x/y tile requests to z13 spatial bucket keys
 *   - Coalesce concurrent cache misses per (tenantScope, bucketKey)
 *   - Query `property_data` and `erfs` in parallel with `tenantId` equality,
 *     `spatialBuckets` array-contains, and `.select(...)` field projections
 *   - Enforce defense-in-depth `allowedTenant` filtering on every document
 *   - Deduplicate multi-bucket polygon features before geojson-vt indexing
 *   - Cache bucket indexes and encoded PBF payloads in bounded LRU caches
 *     with timestamped TTL eviction (no overlapping setTimeout timers)
 *   - Provide a safe rollout fallback when composite indexes are building
 *     or documents have not yet been backfilled with `spatialBuckets`
 *   - Preserve `CADASTRE_PARCELS_STORE` fallback when no Firestore polygons
 *     exist in the requested bucket
 *
 * ARCHITECTURE ROLE:
 *   Backend tile-serving service invoked by `server.ts` for
 *   `GET /api/tiles/properties/:z/:x/:y.pbf`.
 *
 * KEY ELEMENTS:
 *   - BoundedTtlLruCache
 *   - createPropertyTileService
 *   - PropertyTileService
 *   - PropertyTileRequest
 *
 * DEPENDENCIES:
 *   - geojson-vt (geojsonvt)
 *   - vt-pbf (vtpbf)
 *   - ./spatialBuckets
 *
 * DATA FLOW:
 *   Input:
 *     Firestore db instance, tile (z, x, y), caller tenant/superAdmin identity,
 *     and defense-in-depth `allowedTenant` predicate
 *   Output:
 *     Encoded PBF Buffer or null (HTTP 204 when tile is empty)
 *
 * CHANGE NOTES:
 *   - Tenant cache keys include `super_admin` as a distinct scope so super-admin
 *     views never pollute or share caches with standard tenant views.
 *   - Backfill completeness is checked via a cached read of the server-only
 *     `tile_index_status/{collectionName}` marker. While the marker is absent
 *     or incomplete, `queryCollectionBucket` dual-reads indexed bucket hits
 *     merged with the bounded legacy fallback scan (deduplicated by doc ID).
 *
 * AI AGENT NOTES:
 *   - Never remove `allowedTenant` defense-in-depth checks even when Firestore
 *     queries filter by `tenantId`.
 *   - Always clean up `inFlightBuckets` in `finally` to prevent stuck promises.
 * ============================================================
 */

import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import { buildTileCacheScope } from '../http/tileCache.ts';
import {
  SPATIAL_BUCKET_ZOOM,
  computeDocumentSpatialBuckets,
  isValidMercatorLonLat,
  tileToSpatialBucketKeys,
} from './spatialBuckets.ts';
import { TILE_INDEX_STATUS_COLLECTION } from './spatialBucketWriter.ts';

export const DEFAULT_TILE_TTL_MS = 15 * 60 * 1000;
export const DEFAULT_MAX_BUCKET_CACHE_ENTRIES = 256;
export const DEFAULT_MAX_PBF_CACHE_ENTRIES = 1024;
export const LEGACY_FALLBACK_LIMIT = 500;

export const PROPERTY_DATA_SELECT_FIELDS = [
  'coordinates',
  'location',
  'erfNumber',
  'valuation',
  'risk',
  'propertyType',
  'tenantId',
  'spatialBuckets',
] as const;

export const ERFS_SELECT_FIELDS = [
  'coordinates',
  'location',
  'center',
  'erfNumber',
  'valuationZar',
  'propertyType',
  'allotmentArea',
  'tenantId',
  'spatialBuckets',
] as const;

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

export interface FirestoreDocLike {
  id: string;
  data(): Record<string, unknown>;
}

export interface FirestoreSnapshotLike {
  empty?: boolean;
  size?: number;
  docs?: FirestoreDocLike[];
  forEach(cb: (doc: FirestoreDocLike) => void): void;
}

export interface FirestoreDocSnapshotLike {
  exists: boolean;
  id?: string;
  data(): Record<string, unknown> | undefined;
}

export interface FirestoreDocRefLike {
  get(): Promise<FirestoreDocSnapshotLike>;
}

export interface FirestoreQueryLike {
  doc?(id: string): FirestoreDocRefLike;
  where(fieldPath: string, opStr: string, value: unknown): FirestoreQueryLike;
  select(...fields: string[]): FirestoreQueryLike;
  limit(n: number): FirestoreQueryLike;
  get(): Promise<FirestoreSnapshotLike>;
}

export interface FirestoreLike {
  collection(name: string): FirestoreQueryLike;
}

export interface CadastreParcelFixture {
  id: string;
  objectId?: number | string;
  erfNumber?: string;
  suburb?: string;
  zoningDescription?: string;
  valuationZar?: number;
  address?: string;
  coordinates: unknown;
}

export interface PropertyTileServiceOptions {
  cadastreParcelsStore?: readonly CadastreParcelFixture[];
  maxBucketCacheEntries?: number;
  maxPbfCacheEntries?: number;
  ttlMs?: number;
  bucketZoom?: number;
  legacyFallbackLimit?: number;
  now?: () => number;
  logger?: Pick<Console, 'warn'>;
}

export interface PropertyTileRequest {
  db: FirestoreLike;
  z: number;
  x: number;
  y: number;
  callerTenant: string | null;
  isSuper: boolean;
  allowedTenant: (docTenantId: string | undefined | null) => boolean;
}

interface KeyedFeature {
  key: string;
  feature: GeoJSON.Feature;
}

interface GeoJsonVtIndexLike {
  getTile(z: number, x: number, y: number): unknown;
}

interface CachedBucket {
  keyedFeatures: KeyedFeature[];
  tileIndex: GeoJsonVtIndexLike;
}

interface LegacyFallbackCacheEntry {
  status: 'backfilled' | 'unbackfilled';
  featuresByBucket: Map<string, KeyedFeature[]>;
}

function isIndexNotReadyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const record = err as { code?: unknown; message?: unknown };
  if (record.code === 9 || record.code === 'failed-precondition' || record.code === 'FAILED_PRECONDITION') {
    return true;
  }
  const msg = typeof record.message === 'string' ? record.message.toLowerCase() : '';
  return msg.includes('failed_precondition') || msg.includes('requires an index') || msg.includes('composite index');
}

function buildPropertyDataFeature(doc: FirestoreDocLike): KeyedFeature | null {
  const data = doc.data();
  const valuationObj =
    data.valuation && typeof data.valuation === 'object'
      ? (data.valuation as Record<string, unknown>)
      : null;
  const riskObj =
    data.risk && typeof data.risk === 'object' ? (data.risk as Record<string, unknown>) : null;

  const baseProps = {
    id: doc.id,
    erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : '',
    valuation: typeof valuationObj?.estimatedValue === 'number' ? valuationObj.estimatedValue : 0,
    riskScore: typeof riskObj?.totalScore === 'number' ? riskObj.totalScore : 0,
    propertyType: typeof data.propertyType === 'string' ? data.propertyType : '',
    tenantId: typeof data.tenantId === 'string' ? data.tenantId : '',
  };

  if (Array.isArray(data.coordinates) && data.coordinates.length > 0) {
    return {
      key: `property_data:${doc.id}`,
      feature: {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: data.coordinates as number[][][],
        },
        properties: baseProps,
      },
    };
  }

  const locationObj =
    data.location && typeof data.location === 'object'
      ? (data.location as Record<string, unknown>)
      : null;
  if (
    typeof locationObj?.lat === 'number' &&
    typeof locationObj?.lng === 'number' &&
    isValidMercatorLonLat(locationObj.lng, locationObj.lat)
  ) {
    return {
      key: `property_data:${doc.id}`,
      feature: {
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [locationObj.lng, locationObj.lat],
        },
        properties: baseProps,
      },
    };
  }

  return null;
}

function buildErfFeature(doc: FirestoreDocLike): KeyedFeature | null {
  const data = doc.data();
  if (Array.isArray(data.coordinates) && data.coordinates.length > 0) {
    return {
      key: `erfs:${doc.id}`,
      feature: {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: data.coordinates as number[][][],
        },
        properties: {
          id: doc.id,
          erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : '',
          valuation: typeof data.valuationZar === 'number' ? data.valuationZar : 0,
          propertyType: typeof data.propertyType === 'string' ? data.propertyType : '',
          suburb: typeof data.allotmentArea === 'string' ? data.allotmentArea : '',
          tenantId: typeof data.tenantId === 'string' ? data.tenantId : '',
        },
      },
    };
  }
  return null;
}

function deduplicateKeyedFeatures(items: KeyedFeature[]): KeyedFeature[] {
  const seen = new Set<string>();
  const deduped: KeyedFeature[] = [];
  for (const item of items) {
    if (seen.has(item.key)) continue;
    seen.add(item.key);
    deduped.push(item);
  }
  return deduped;
}

function createTileIndex(features: GeoJSON.Feature[]): GeoJsonVtIndexLike {
  const geojson: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features,
  };
  return new geojsonvt(geojson, { maxZoom: 22, indexMaxZoom: 5 }) as unknown as GeoJsonVtIndexLike;
}

function buildCadastreStoreIndex(
  store: readonly CadastreParcelFixture[] | undefined,
  bucketZoom: number
): Map<string, KeyedFeature[]> {
  const byBucket = new Map<string, KeyedFeature[]>();
  if (!Array.isArray(store)) return byBucket;

  for (const p of store) {
    const buckets = computeDocumentSpatialBuckets({ coordinates: p.coordinates }, bucketZoom);
    if (buckets.length === 0) continue;

    const keyed: KeyedFeature = {
      key: `cadastre_store:${p.id}`,
      feature: {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: p.coordinates as number[][][],
        },
        properties: {
          id: p.id,
          objectId: p.objectId ?? '',
          erfNumber: p.erfNumber ?? '',
          suburb: p.suburb ?? '',
          zoning: p.zoningDescription ?? '',
          valuation: p.valuationZar ?? 0,
          address: p.address ?? '',
          tenantId: '',
        },
      },
    };

    for (const bucketKey of buckets) {
      let list = byBucket.get(bucketKey);
      if (!list) {
        list = [];
        byBucket.set(bucketKey, list);
      }
      list.push(keyed);
    }
  }

  return byBucket;
}

export interface PropertyTileService {
  getTilePbf(req: PropertyTileRequest): Promise<Buffer | null>;
  clearCaches(): void;
  getCacheStats(): {
    buckets: CacheStats;
    pbf: CacheStats;
    inFlightBuckets: number;
  };
}

export function createPropertyTileService(
  options: PropertyTileServiceOptions = {}
): PropertyTileService {
  const ttlMs = options.ttlMs ?? DEFAULT_TILE_TTL_MS;
  const bucketZoom = options.bucketZoom ?? SPATIAL_BUCKET_ZOOM;
  const legacyFallbackLimit = options.legacyFallbackLimit ?? LEGACY_FALLBACK_LIMIT;
  const now = options.now ?? (() => Date.now());
  const logger = options.logger ?? console;

  const bucketCache = new BoundedTtlLruCache<string, CachedBucket>(
    options.maxBucketCacheEntries ?? DEFAULT_MAX_BUCKET_CACHE_ENTRIES,
    ttlMs,
    now
  );
  const pbfCache = new BoundedTtlLruCache<string, Buffer | null>(
    options.maxPbfCacheEntries ?? DEFAULT_MAX_PBF_CACHE_ENTRIES,
    ttlMs,
    now
  );
  const legacyFallbackCache = new BoundedTtlLruCache<string, LegacyFallbackCacheEntry>(
    64,
    ttlMs,
    now
  );
  const backfillStatusCache = new BoundedTtlLruCache<string, boolean>(16, ttlMs, now);
  const inFlightBuckets = new Map<string, Promise<CachedBucket>>();
  const inFlightLegacyProbes = new Map<string, Promise<LegacyFallbackCacheEntry>>();
  const inFlightBackfillStatus = new Map<string, Promise<boolean>>();

  let cadastreStoreByBucket: Map<string, KeyedFeature[]> | null = null;
  const getCadastreBucketFeatures = (bucketKey: string): KeyedFeature[] => {
    if (!cadastreStoreByBucket) {
      cadastreStoreByBucket = buildCadastreStoreIndex(options.cadastreParcelsStore, bucketZoom);
    }
    return cadastreStoreByBucket.get(bucketKey) ?? [];
  };

  function resolveTenantScope(callerTenant: string | null, isSuper: boolean): string {
    return buildTileCacheScope(isSuper, callerTenant);
  }

  function snapshotDocs(snap: FirestoreSnapshotLike): FirestoreDocLike[] {
    const docs: FirestoreDocLike[] = [];
    snap.forEach((doc) => docs.push(doc));
    return docs;
  }

  async function isCollectionBackfillComplete(
    db: FirestoreLike,
    collectionName: 'property_data' | 'erfs'
  ): Promise<boolean> {
    const statusKey = `${collectionName}:z${bucketZoom}`;
    const cached = backfillStatusCache.get(statusKey);
    if (cached !== undefined) return cached;

    const existing = inFlightBackfillStatus.get(statusKey);
    if (existing) return existing;

    const promise = (async (): Promise<boolean> => {
      try {
        const statusCollection = db.collection(TILE_INDEX_STATUS_COLLECTION);
        if (typeof statusCollection.doc !== 'function') {
          backfillStatusCache.set(statusKey, false);
          return false;
        }
        const snap = await statusCollection.doc(collectionName).get();
        const data = snap.exists ? snap.data() : undefined;
        const isComplete =
          Boolean(snap.exists) &&
          data?.status === 'complete' &&
          data?.bucketZoom === bucketZoom;
        backfillStatusCache.set(statusKey, isComplete);
        return isComplete;
      } catch (err: unknown) {
        logger.warn(
          `[TILES] Failed to read ${TILE_INDEX_STATUS_COLLECTION}/${collectionName}; keeping dual-read fallback active:`,
          err instanceof Error ? err.message : err
        );
        return false;
      }
    })().finally(() => {
      inFlightBackfillStatus.delete(statusKey);
    });

    inFlightBackfillStatus.set(statusKey, promise);
    return promise;
  }

  async function loadLegacyFallbackForCollection(
    db: FirestoreLike,
    collectionName: 'property_data' | 'erfs',
    tenantScope: string,
    callerTenant: string | null,
    isSuper: boolean,
    allowedTenant: (docTenantId: string | undefined | null) => boolean,
    forceFallback: boolean
  ): Promise<LegacyFallbackCacheEntry> {
    const probeKey = `${tenantScope}:${collectionName}:${forceFallback ? 'forced' : 'auto'}`;
    const cached = legacyFallbackCache.get(probeKey);
    if (cached) return cached;

    const existingPromise = inFlightLegacyProbes.get(probeKey);
    if (existingPromise) return existingPromise;

    const promise = (async (): Promise<LegacyFallbackCacheEntry> => {
      const selectFields =
        collectionName === 'property_data'
          ? [...PROPERTY_DATA_SELECT_FIELDS]
          : [...ERFS_SELECT_FIELDS];

      const buildScopedBaseQuery = (): FirestoreQueryLike => {
        let q = db.collection(collectionName);
        if (!isSuper) {
          q = q.where('tenantId', '==', callerTenant ?? '');
        }
        return q;
      };

      if (!forceFallback) {
        const isComplete = await isCollectionBackfillComplete(db, collectionName);
        if (isComplete) {
          const entry: LegacyFallbackCacheEntry = {
            status: 'backfilled',
            featuresByBucket: new Map(),
          };
          legacyFallbackCache.set(probeKey, entry);
          return entry;
        }
      }

      // Rollout fallback: bounded tenant-scoped read, indexed into z13 buckets in memory.
      const snap = await buildScopedBaseQuery()
        .select(...selectFields)
        .limit(legacyFallbackLimit)
        .get();
      const featuresByBucket = new Map<string, KeyedFeature[]>();
      const docs = snapshotDocs(snap);

      for (const doc of docs) {
        const data = doc.data();
        const docTenantId = typeof data.tenantId === 'string' ? data.tenantId : undefined;
        if (!allowedTenant(docTenantId)) continue;

        const keyed =
          collectionName === 'property_data'
            ? buildPropertyDataFeature(doc)
            : buildErfFeature(doc);
        if (!keyed) continue;

        const docBuckets = computeDocumentSpatialBuckets(data, bucketZoom);
        for (const bKey of docBuckets) {
          let list = featuresByBucket.get(bKey);
          if (!list) {
            list = [];
            featuresByBucket.set(bKey, list);
          }
          list.push(keyed);
        }
      }

      const entry: LegacyFallbackCacheEntry = {
        status: 'unbackfilled',
        featuresByBucket,
      };
      legacyFallbackCache.set(probeKey, entry);
      return entry;
    })().finally(() => {
      inFlightLegacyProbes.delete(probeKey);
    });

    inFlightLegacyProbes.set(probeKey, promise);
    return promise;
  }

  async function queryCollectionBucket(
    db: FirestoreLike,
    collectionName: 'property_data' | 'erfs',
    bucketKey: string,
    tenantScope: string,
    callerTenant: string | null,
    isSuper: boolean,
    allowedTenant: (docTenantId: string | undefined | null) => boolean
  ): Promise<KeyedFeature[]> {
    const selectFields =
      collectionName === 'property_data'
        ? [...PROPERTY_DATA_SELECT_FIELDS]
        : [...ERFS_SELECT_FIELDS];

    try {
      let query = db.collection(collectionName);
      if (!isSuper) {
        query = query.where('tenantId', '==', callerTenant ?? '');
      }
      query = query.where('spatialBuckets', 'array-contains', bucketKey).select(...selectFields);

      const snapshot = await query.get();
      const docs = snapshotDocs(snapshot);

      const indexedResults: KeyedFeature[] = [];
      for (const doc of docs) {
        const data = doc.data();
        const docTenantId = typeof data.tenantId === 'string' ? data.tenantId : undefined;
        if (!allowedTenant(docTenantId)) continue;

        const keyed =
          collectionName === 'property_data'
            ? buildPropertyDataFeature(doc)
            : buildErfFeature(doc);
        if (keyed) {
          indexedResults.push(keyed);
        }
      }

      const isComplete = await isCollectionBackfillComplete(db, collectionName);
      if (isComplete) {
        return indexedResults;
      }

      // Dual-read until the explicit backfill status marker reports `complete`:
      // merge indexed bucket hits with the bounded legacy scan and deduplicate by doc ID.
      try {
        const fallback = await loadLegacyFallbackForCollection(
          db,
          collectionName,
          tenantScope,
          callerTenant,
          isSuper,
          allowedTenant,
          false
        );
        if (fallback.status === 'unbackfilled') {
          const fallbackFeatures = fallback.featuresByBucket.get(bucketKey) ?? [];
          return deduplicateKeyedFeatures([...indexedResults, ...fallbackFeatures]);
        }
      } catch (probeErr: unknown) {
        logger.warn(
          `[TILES] Dual-read fallback failed for ${collectionName}:`,
          probeErr instanceof Error ? probeErr.message : probeErr
        );
      }

      return indexedResults;
    } catch (err: unknown) {
      if (isIndexNotReadyError(err)) {
        logger.warn(
          `[TILES] Composite index not ready for ${collectionName}, using bounded tenant fallback:`,
          err instanceof Error ? err.message : err
        );
        try {
          const fallback = await loadLegacyFallbackForCollection(
            db,
            collectionName,
            tenantScope,
            callerTenant,
            isSuper,
            allowedTenant,
            true
          );
          return fallback.featuresByBucket.get(bucketKey) ?? [];
        } catch (fallbackErr: unknown) {
          logger.warn(
            `[TILES] Fallback query failed for ${collectionName}:`,
            fallbackErr instanceof Error ? fallbackErr.message : fallbackErr
          );
          return [];
        }
      }

      logger.warn(
        `[TILES] Failed to query ${collectionName}:`,
        err instanceof Error ? err.message : err
      );
      return [];
    }
  }

  async function loadBucket(
    db: FirestoreLike,
    bucketKey: string,
    tenantScope: string,
    callerTenant: string | null,
    isSuper: boolean,
    allowedTenant: (docTenantId: string | undefined | null) => boolean
  ): Promise<CachedBucket> {
    const cacheKey = `${tenantScope}:${bucketKey}`;
    const cached = bucketCache.get(cacheKey);
    if (cached) return cached;

    const inFlight = inFlightBuckets.get(cacheKey);
    if (inFlight) return inFlight;

    const promise = (async (): Promise<CachedBucket> => {
      // Query property_data and erfs in parallel for this spatial bucket.
      const [propertyFeatures, erfFeatures] = await Promise.all([
        queryCollectionBucket(
          db,
          'property_data',
          bucketKey,
          tenantScope,
          callerTenant,
          isSuper,
          allowedTenant
        ),
        queryCollectionBucket(
          db,
          'erfs',
          bucketKey,
          tenantScope,
          callerTenant,
          isSuper,
          allowedTenant
        ),
      ]);

      let combined = deduplicateKeyedFeatures([...propertyFeatures, ...erfFeatures]);

      // Preserve CADASTRE_PARCELS_STORE fallback when no Firestore polygon exists in this bucket.
      const hasPolygons = combined.some(
        (item) =>
          item.feature.geometry.type === 'Polygon' ||
          item.feature.geometry.type === 'MultiPolygon'
      );
      if (!hasPolygons) {
        const fallbackParcels = getCadastreBucketFeatures(bucketKey);
        if (fallbackParcels.length > 0) {
          combined = deduplicateKeyedFeatures([...combined, ...fallbackParcels]);
        }
      }

      const tileIndex = createTileIndex(combined.map((item) => item.feature));
      const entry: CachedBucket = {
        keyedFeatures: combined,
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

  async function getTilePbf(req: PropertyTileRequest): Promise<Buffer | null> {
    const { db, z, x, y, callerTenant, isSuper, allowedTenant } = req;
    const bucketKeys = tileToSpatialBucketKeys(z, x, y, bucketZoom);
    if (bucketKeys.length === 0) {
      return null;
    }

    const tenantScope = resolveTenantScope(callerTenant, isSuper);
    const pbfKey = `${tenantScope}:${z}/${x}/${y}`;
    if (pbfCache.has(pbfKey)) {
      return pbfCache.get(pbfKey) ?? null;
    }

    let tileIndex: GeoJsonVtIndexLike;
    if (bucketKeys.length === 1) {
      const bucket = await loadBucket(
        db,
        bucketKeys[0],
        tenantScope,
        callerTenant,
        isSuper,
        allowedTenant
      );
      tileIndex = bucket.tileIndex;
    } else {
      // Multi-bucket parent tile (e.g. z11/z12): load child buckets in parallel
      // (each individually coalesced/cached) and deduplicate spanning polygons.
      const buckets = await Promise.all(
        bucketKeys.map((bKey) =>
          loadBucket(db, bKey, tenantScope, callerTenant, isSuper, allowedTenant)
        )
      );
      const merged = deduplicateKeyedFeatures(buckets.flatMap((b) => b.keyedFeatures));
      tileIndex = createTileIndex(merged.map((item) => item.feature));
    }

    const tile = tileIndex.getTile(z, x, y);
    if (!tile) {
      pbfCache.set(pbfKey, null);
      return null;
    }

    const pbfBuffer = Buffer.from(
      vtpbf.fromGeojsonVt({ properties: tile as Parameters<typeof vtpbf.fromGeojsonVt>[0][string] })
    );
    pbfCache.set(pbfKey, pbfBuffer);
    return pbfBuffer;
  }

  return {
    getTilePbf,
    clearCaches() {
      bucketCache.clear();
      pbfCache.clear();
      legacyFallbackCache.clear();
      backfillStatusCache.clear();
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
