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
 *   - BoundedTtlLruCache (re-exported from ./tileServiceHelpers)
 *   - createPropertyTileService
 *   - PropertyTileService
 *   - PropertyTileRequest
 *
 * DEPENDENCIES:
 *   - vt-pbf (vtpbf)
 *   - ../http/tileCache (buildTileCacheScope)
 *   - ./spatialBuckets
 *   - ./tileServiceHelpers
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
 *   - Unbackfilled-collection detection uses a cached 1-doc probe per
 *     (tenantScope, collection) so backfilled collections incur zero fallback
 *     scans on empty buckets.
 *
 * AI AGENT NOTES:
 *   - Never remove `allowedTenant` defense-in-depth checks even when Firestore
 *     queries filter by `tenantId`.
 *   - Always clean up `inFlightBuckets` in `finally` to prevent stuck promises.
 * ============================================================
 */

import vtpbf from 'vt-pbf';
import { buildTileCacheScope } from '../http/tileCache.ts';
import {
  SPATIAL_BUCKET_ZOOM,
  computeDocumentSpatialBuckets,
  isValidMercatorLonLat,
  tileToSpatialBucketKeys,
} from './spatialBuckets.ts';
import {
  BoundedTtlLruCache,
  appendFeatureToBuckets,
  deduplicateKeyedFeatures,
  isIndexNotReadyError,
  loadCachedBucket,
  resolveTileIndexForBuckets,
  type CacheStats,
  type CachedBucket,
  type KeyedFeature,
  type TileIndexOptions,
} from './tileServiceHelpers.ts';

export { BoundedTtlLruCache, type CacheStats } from './tileServiceHelpers.ts';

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

export interface FirestoreQueryLike {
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

interface LegacyFallbackCacheEntry {
  status: 'backfilled' | 'unbackfilled';
  featuresByBucket: Map<string, KeyedFeature[]>;
}

const PROPERTY_TILE_INDEX_OPTIONS: TileIndexOptions = {
  maxZoom: 22,
  indexMaxZoom: 5,
};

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

    appendFeatureToBuckets(byBucket, buckets, keyed);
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
  const inFlightBuckets = new Map<string, Promise<CachedBucket>>();
  const inFlightLegacyProbes = new Map<string, Promise<LegacyFallbackCacheEntry>>();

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
        // Cheap 1-document probe to detect whether this tenant/collection is unbackfilled.
        const probeSnap = await buildScopedBaseQuery()
          .select('spatialBuckets')
          .limit(1)
          .get();
        const probeDocs = snapshotDocs(probeSnap);
        if (probeDocs.length === 0) {
          const entry: LegacyFallbackCacheEntry = {
            status: 'backfilled',
            featuresByBucket: new Map(),
          };
          legacyFallbackCache.set(probeKey, entry);
          return entry;
        }
        const firstBuckets = probeDocs[0].data().spatialBuckets;
        if (Array.isArray(firstBuckets) && firstBuckets.length > 0) {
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
        appendFeatureToBuckets(featuresByBucket, docBuckets, keyed);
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

      if (docs.length === 0) {
        // Check cached 1-doc probe for unbackfilled rollout documents.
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
            return fallback.featuresByBucket.get(bucketKey) ?? [];
          }
        } catch (probeErr: unknown) {
          logger.warn(
            `[TILES] Unbackfilled probe failed for ${collectionName}:`,
            probeErr instanceof Error ? probeErr.message : probeErr
          );
        }
        return [];
      }

      const results: KeyedFeature[] = [];
      for (const doc of docs) {
        const data = doc.data();
        const docTenantId = typeof data.tenantId === 'string' ? data.tenantId : undefined;
        if (!allowedTenant(docTenantId)) continue;

        const keyed =
          collectionName === 'property_data'
            ? buildPropertyDataFeature(doc)
            : buildErfFeature(doc);
        if (keyed) {
          results.push(keyed);
        }
      }
      return results;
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
    return loadCachedBucket({
      cacheKey,
      bucketCache,
      inFlightBuckets,
      indexOptions: PROPERTY_TILE_INDEX_OPTIONS,
      loadFeatures: async () => {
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

        const combined = deduplicateKeyedFeatures([...propertyFeatures, ...erfFeatures]);

        // Preserve CADASTRE_PARCELS_STORE fallback when no Firestore polygon exists in this bucket.
        const hasPolygons = combined.some(
          (item) =>
            item.feature.geometry.type === 'Polygon' ||
            item.feature.geometry.type === 'MultiPolygon'
        );
        if (!hasPolygons) {
          const fallbackParcels = getCadastreBucketFeatures(bucketKey);
          if (fallbackParcels.length > 0) {
            return [...combined, ...fallbackParcels];
          }
        }

        return combined;
      },
    });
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

    const tileIndex = await resolveTileIndexForBuckets(
      bucketKeys,
      (bKey) => loadBucket(db, bKey, tenantScope, callerTenant, isSuper, allowedTenant),
      PROPERTY_TILE_INDEX_OPTIONS
    );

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
