/**
 * ============================================================
 * FILE: src/server/tiles/importedLayerTileService.ts
 * PURPOSE:
 *   Spatial-bucketed Firestore querying, strict z/x/y coordinate
 *   validation, single-flight in-flight coalescing, bounded LRU + TTL
 *   caching, versioned cache invalidation, and canonical MVT encoding
 *   for `GET /api/tiles/:layerId/:z/:x/:y.pbf`.
 *
 * RESPONSIBILITIES:
 *   - Reject invalid z/x/y coordinates (`0 <= z <= 20`, `0 <= x < 2^z`,
 *     `0 <= y < 2^z`) before touching Firestore or caches
 *   - Resolve canonical layer metadata and MVT `source-layer` names from
 *     `src/registry/vectorLayerRegistry.ts`
 *   - Enforce tenant ownership (`TENANT_MISMATCH`) before reading feature
 *     subcollections and isolate every cache key by `tenantScope`
 *   - Query `imported_geojson/{layerId}/features` by `featuresVersion` and
 *     intersecting `z13` `spatialBuckets` (`array-contains`), falling back
 *     safely to bounded unbucketed reads for legacy unbackfilled layers or
 *     missing composite indexes (`FAILED_PRECONDITION`)
 *   - Coalesce concurrent cold-cache misses per
 *     `(layerId, tenantScope, featuresVersion, bucketKey)`
 *   - Evict local caches immediately via `invalidateLayers(layerIds)` while
 *     multi-instance deployments naturally miss on incremented `featuresVersion`
 *
 * ARCHITECTURE ROLE:
 *   Backend vector-tile service invoked by `server.ts` for
 *   `GET /api/tiles/:layerId/:z/:x/:y.pbf` and wired into
 *   `createImportRouter` for immediate post-write invalidation.
 *
 * KEY ELEMENTS:
 *   - parseAndValidateTileCoords
 *   - createImportedLayerTileService
 *   - ImportedLayerTileService
 *   - ImportedLayerTileRequest
 *   - ImportedLayerTileResult
 *
 * DEPENDENCIES:
 *   - geojson-vt (geojsonvt)
 *   - vt-pbf (vtpbf)
 *   - ./propertyTileService (BoundedTtlLruCache, CacheStats)
 *   - ./spatialBuckets (SPATIAL_BUCKET_ZOOM, computeDocumentSpatialBuckets, tileToSpatialBucketKeys)
 *   - ../http/tileCache (buildTileCacheScope)
 *   - ../../registry/vectorLayerRegistry (getCanonicalVectorLayer, resolveVectorLayerOrImported, getCanonicalLayerInvalidationIds)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore db instance, layerId, raw z/x/y params, caller tenant/superAdmin identity
 *   Output:
 *     Discriminated result: `ok` (PBF Buffer + canonical sourceLayer),
 *     `empty` (HTTP 204), `invalid_coords` (HTTP 400), or `forbidden` (HTTP 403)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial implementation mirroring `propertyTileService.ts`
 *     with versioned cache keys and canonical vector-layer registry support.
 *   - 2026-12-31: Encode single-layer MVT buffers via `vtpbf.GeoJSONWrapper`
 *     and `vtpbf.fromVectorTileJs` with a static `layers.layer` key so
 *     `sourceLayer` is never used as a dynamic JS object property name.
 *
 * AI AGENT NOTES:
 *   - Always validate coordinates before any Firestore or cache lookup.
 *   - Always enforce tenant ownership before reading feature subcollections.
 *   - Always clean up `inFlight*` maps in `finally` to prevent stuck promises.
 * ============================================================
 */

import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import {
  getCanonicalLayerInvalidationIds,
  getCanonicalVectorLayer,
  resolveVectorLayerOrImported,
  type VectorLayerProvider,
} from '../../registry/vectorLayerRegistry.ts';
import { buildTileCacheScope } from '../http/tileCache.ts';
import {
  BoundedTtlLruCache,
  type CacheStats,
} from './propertyTileService.ts';
import {
  SPATIAL_BUCKET_ZOOM,
  computeDocumentSpatialBuckets,
  tileToSpatialBucketKeys,
} from './spatialBuckets.ts';

export const MAX_IMPORTED_TILE_ZOOM = 20;
export const DEFAULT_IMPORTED_TILE_TTL_MS = 15 * 60 * 1000;
export const DEFAULT_PARENT_META_TTL_MS = 10 * 1000;
export const DEFAULT_MAX_IMPORTED_BUCKET_CACHE_ENTRIES = 256;
export const DEFAULT_MAX_IMPORTED_PBF_CACHE_ENTRIES = 1024;
export const DEFAULT_MAX_PARENT_META_CACHE_ENTRIES = 512;
export const DEFAULT_IMPORTED_LEGACY_FALLBACK_LIMIT = 5000;

const FORBIDDEN_LAYER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeLogValue(value: unknown): string {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 128);
}

interface VtPbfGeoJsonWrapperLike {
  name: string;
  version?: number;
  extent?: number;
  readonly length: number;
  feature(index: number): unknown;
}

interface VtPbfModuleLike {
  GeoJSONWrapper: new (
    features: unknown[],
    options?: { version?: number; extent?: number },
  ) => VtPbfGeoJsonWrapperLike;
  fromVectorTileJs: (tile: {
    layers: Record<string, VtPbfGeoJsonWrapperLike>;
  }) => Uint8Array;
}

function encodeSingleLayerPbf(
  sourceLayer: string,
  tile: { features: unknown[] },
): Buffer {
  if (!sourceLayer || FORBIDDEN_LAYER_KEYS.has(sourceLayer)) {
    throw new Error('Invalid MVT source layer name');
  }
  const vtPbfModule = vtpbf as unknown as VtPbfModuleLike;
  const wrapper = new vtPbfModule.GeoJSONWrapper(tile.features, {});
  wrapper.name = sourceLayer;
  return Buffer.from(
    vtPbfModule.fromVectorTileJs({
      layers: {
        layer: wrapper,
      },
    }),
  );
}

export type TileCoordValidationResult =
  | { valid: true; z: number; x: number; y: number }
  | { valid: false; error: string };

function parseStrictNonNegativeInt(raw: number | string): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    if (!/^\d+$/.test(raw)) return null;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }
  return null;
}

/**
 * Validates slippy-map tile coordinates strictly before touching Firestore or caches.
 * Enforces `0 <= z <= 20`, `0 <= x < 2^z`, and `0 <= y < 2^z`.
 */
export function parseAndValidateTileCoords(
  zRaw: number | string,
  xRaw: number | string,
  yRaw: number | string,
): TileCoordValidationResult {
  const z = parseStrictNonNegativeInt(zRaw);
  const x = parseStrictNonNegativeInt(xRaw);
  const y = parseStrictNonNegativeInt(yRaw);

  if (z === null || x === null || y === null) {
    return {
      valid: false,
      error: 'Tile coordinates z, x, and y must be non-negative integers.',
    };
  }

  if (z > MAX_IMPORTED_TILE_ZOOM) {
    return {
      valid: false,
      error: `Tile zoom z=${z} exceeds maximum allowed zoom ${MAX_IMPORTED_TILE_ZOOM}.`,
    };
  }

  const maxCoord = Math.pow(2, z);
  if (x >= maxCoord || y >= maxCoord) {
    return {
      valid: false,
      error: `Tile coordinates (${z}/${x}/${y}) are out of bounds for zoom ${z}.`,
    };
  }

  return { valid: true, z, x, y };
}

export interface ImportedLayerDocSnapshotLike {
  exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface ImportedLayerFeatureDocLike {
  id: string;
  data(): Record<string, unknown>;
}

export interface ImportedLayerSnapshotLike {
  empty?: boolean;
  size?: number;
  docs?: ImportedLayerFeatureDocLike[];
  forEach?(cb: (doc: ImportedLayerFeatureDocLike) => void): void;
}

export interface ImportedLayerQueryLike {
  where(fieldPath: string, opStr: string, value: unknown): ImportedLayerQueryLike;
  select?(...fields: string[]): ImportedLayerQueryLike;
  limit(n: number): ImportedLayerQueryLike;
  get(): Promise<ImportedLayerSnapshotLike>;
}

export interface ImportedLayerDocRefLike {
  get(): Promise<ImportedLayerDocSnapshotLike>;
  collection(name: string): ImportedLayerQueryLike;
}

export interface ImportedLayerCollectionRefLike {
  doc(id: string): ImportedLayerDocRefLike;
}

export interface ImportedLayerFirestoreLike {
  collection(name: string): ImportedLayerCollectionRefLike;
}

export type ReferenceLayerGeoJsonProvider = () =>
  | GeoJSON.FeatureCollection
  | null
  | undefined
  | Promise<GeoJSON.FeatureCollection | null | undefined>;

export interface ImportedLayerTileServiceOptions {
  maxBucketCacheEntries?: number;
  maxPbfCacheEntries?: number;
  maxParentMetaCacheEntries?: number;
  ttlMs?: number;
  parentMetaTtlMs?: number;
  bucketZoom?: number;
  legacyFallbackLimit?: number;
  now?: () => number;
  logger?: Pick<Console, 'warn'>;
  referenceProviders?: Partial<
    Record<Exclude<VectorLayerProvider, 'properties_tile_service' | 'imported_geojson'>, ReferenceLayerGeoJsonProvider>
  >;
}

export interface ImportedLayerTileRequest {
  db: ImportedLayerFirestoreLike | null | undefined;
  layerId: string;
  z: number | string;
  x: number | string;
  y: number | string;
  callerTenant: string | null;
  isSuper: boolean;
}

export type ImportedLayerTileResult =
  | { status: 'ok'; pbf: Buffer; sourceLayer: string }
  | { status: 'empty' }
  | { status: 'invalid_coords'; error: string }
  | { status: 'forbidden'; code: 'TENANT_MISMATCH'; error: string };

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

interface CachedParentMeta {
  exists: boolean;
  tenantId: string | null;
  featuresVersion: number;
  inlineGeoJson: GeoJSON.FeatureCollection | null;
}

interface LegacyFallbackCacheEntry {
  status: 'backfilled' | 'unbackfilled';
  featuresByBucket: Map<string, KeyedFeature[]>;
  allFeatures: KeyedFeature[];
}

export interface ImportedLayerTileService {
  getTilePbf(req: ImportedLayerTileRequest): Promise<ImportedLayerTileResult>;
  invalidateLayers(layerIds: readonly string[]): number;
  clearCaches(): void;
  getCacheStats(): {
    parentMeta: CacheStats;
    buckets: CacheStats;
    pbf: CacheStats;
    referenceIndexes: CacheStats;
    inFlightBuckets: number;
  };
}

function isIndexNotReadyError(err: unknown): boolean {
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

function snapshotDocs(snap: ImportedLayerSnapshotLike): ImportedLayerFeatureDocLike[] {
  if (Array.isArray(snap.docs)) {
    return snap.docs;
  }
  const docs: ImportedLayerFeatureDocLike[] = [];
  snap.forEach?.((doc) => docs.push(doc));
  return docs;
}

function isValidGeoJsonGeometry(geometry: unknown): geometry is GeoJSON.Geometry {
  if (!geometry || typeof geometry !== 'object') return false;
  const geom = geometry as { type?: unknown; coordinates?: unknown; geometries?: unknown };
  if (typeof geom.type !== 'string') return false;
  if (geom.type === 'GeometryCollection') {
    return Array.isArray(geom.geometries);
  }
  return Array.isArray(geom.coordinates);
}

function extractFeatureFromDoc(doc: ImportedLayerFeatureDocLike): KeyedFeature | null {
  const data = doc.data();
  if (!data || typeof data !== 'object') return null;

  const embedded = data.feature;
  if (embedded && typeof embedded === 'object') {
    const feat = embedded as {
      type?: unknown;
      geometry?: unknown;
      properties?: unknown;
      id?: unknown;
    };
    if (isValidGeoJsonGeometry(feat.geometry)) {
      const properties =
        feat.properties && typeof feat.properties === 'object'
          ? (feat.properties as GeoJSON.GeoJsonProperties)
          : {};
      return {
        key: doc.id,
        feature: {
          type: 'Feature',
          id: typeof feat.id === 'string' || typeof feat.id === 'number' ? feat.id : doc.id,
          geometry: feat.geometry,
          properties,
        },
      };
    }
  }

  if (isValidGeoJsonGeometry(data.geometry)) {
    const properties =
      data.properties && typeof data.properties === 'object'
        ? (data.properties as GeoJSON.GeoJsonProperties)
        : {};
    return {
      key: doc.id,
      feature: {
        type: 'Feature',
        id: doc.id,
        geometry: data.geometry,
        properties,
      },
    };
  }

  return null;
}

function extractInlineGeoJson(data: Record<string, unknown> | undefined): GeoJSON.FeatureCollection | null {
  if (!data) return null;
  const rawGeoJson = data.geojson;
  if (
    rawGeoJson &&
    typeof rawGeoJson === 'object' &&
    (rawGeoJson as { type?: unknown }).type === 'FeatureCollection' &&
    Array.isArray((rawGeoJson as { features?: unknown }).features)
  ) {
    return rawGeoJson as GeoJSON.FeatureCollection;
  }
  if (Array.isArray(data.features) && data.features.length > 0) {
    return {
      type: 'FeatureCollection',
      features: data.features as GeoJSON.Feature[],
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
  const validFeatures = features.filter((f) => f && isValidGeoJsonGeometry(f.geometry));
  const geojson: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: validFeatures,
  };
  return new geojsonvt(geojson, {
    maxZoom: MAX_IMPORTED_TILE_ZOOM,
    indexMaxZoom: 7,
  }) as unknown as GeoJsonVtIndexLike;
}

function matchesLayerPrefix(cacheKey: string, targetLayerIds: ReadonlySet<string>): boolean {
  const sepIdx = cacheKey.indexOf(':');
  const keyLayerId = sepIdx === -1 ? cacheKey : cacheKey.slice(0, sepIdx);
  return targetLayerIds.has(keyLayerId);
}

export function createImportedLayerTileService(
  options: ImportedLayerTileServiceOptions = {},
): ImportedLayerTileService {
  const ttlMs = options.ttlMs ?? DEFAULT_IMPORTED_TILE_TTL_MS;
  const parentMetaTtlMs = options.parentMetaTtlMs ?? DEFAULT_PARENT_META_TTL_MS;
  const bucketZoom = options.bucketZoom ?? SPATIAL_BUCKET_ZOOM;
  const legacyFallbackLimit =
    options.legacyFallbackLimit ?? DEFAULT_IMPORTED_LEGACY_FALLBACK_LIMIT;
  const now = options.now ?? (() => Date.now());
  const logger = options.logger ?? console;
  const referenceProviders = options.referenceProviders ?? {};

  const parentMetaCache = new BoundedTtlLruCache<string, CachedParentMeta>(
    options.maxParentMetaCacheEntries ?? DEFAULT_MAX_PARENT_META_CACHE_ENTRIES,
    parentMetaTtlMs,
    now,
  );
  const bucketCache = new BoundedTtlLruCache<string, CachedBucket>(
    options.maxBucketCacheEntries ?? DEFAULT_MAX_IMPORTED_BUCKET_CACHE_ENTRIES,
    ttlMs,
    now,
  );
  const pbfCache = new BoundedTtlLruCache<string, Buffer | null>(
    options.maxPbfCacheEntries ?? DEFAULT_MAX_IMPORTED_PBF_CACHE_ENTRIES,
    ttlMs,
    now,
  );
  const legacyFallbackCache = new BoundedTtlLruCache<string, LegacyFallbackCacheEntry>(
    64,
    ttlMs,
    now,
  );
  const referenceIndexCache = new BoundedTtlLruCache<string, GeoJsonVtIndexLike | null>(
    32,
    ttlMs,
    now,
  );

  const inFlightParentMeta = new Map<string, Promise<CachedParentMeta>>();
  const inFlightBuckets = new Map<string, Promise<CachedBucket>>();
  const inFlightLegacyProbes = new Map<string, Promise<LegacyFallbackCacheEntry>>();
  const inFlightReferenceIndexes = new Map<string, Promise<GeoJsonVtIndexLike | null>>();

  async function loadParentMetadata(
    db: ImportedLayerFirestoreLike,
    layerId: string,
  ): Promise<CachedParentMeta> {
    const cached = parentMetaCache.get(layerId);
    if (cached) return cached;

    const existing = inFlightParentMeta.get(layerId);
    if (existing) return existing;

    const promise = (async (): Promise<CachedParentMeta> => {
      const snap = await db.collection('imported_geojson').doc(layerId).get();
      if (!snap.exists) {
        const meta: CachedParentMeta = {
          exists: false,
          tenantId: null,
          featuresVersion: 0,
          inlineGeoJson: null,
        };
        parentMetaCache.set(layerId, meta);
        return meta;
      }

      const data = snap.data();
      const tenantId =
        typeof data?.tenantId === 'string' && data.tenantId.trim().length > 0
          ? data.tenantId.trim()
          : null;
      const featuresVersion =
        typeof data?.featuresVersion === 'number' && Number.isFinite(data.featuresVersion)
          ? data.featuresVersion
          : 0;
      const inlineGeoJson = extractInlineGeoJson(data);

      const meta: CachedParentMeta = {
        exists: true,
        tenantId,
        featuresVersion,
        inlineGeoJson,
      };
      parentMetaCache.set(layerId, meta);
      return meta;
    })().finally(() => {
      inFlightParentMeta.delete(layerId);
    });

    inFlightParentMeta.set(layerId, promise);
    return promise;
  }

  async function loadLegacyFallbackForLayer(
    db: ImportedLayerFirestoreLike,
    layerId: string,
    tenantScope: string,
    featuresVersion: number,
    forceFallback: boolean,
  ): Promise<LegacyFallbackCacheEntry> {
    const probeKey = `${layerId}:${tenantScope}:v${featuresVersion}:${forceFallback ? 'forced' : 'auto'}`;
    const cached = legacyFallbackCache.get(probeKey);
    if (cached) return cached;

    const existing = inFlightLegacyProbes.get(probeKey);
    if (existing) return existing;

    const promise = (async (): Promise<LegacyFallbackCacheEntry> => {
      const featuresCol = db.collection('imported_geojson').doc(layerId).collection('features');

      if (!forceFallback) {
        // Cheap 1-doc probe to detect whether this layer's features have spatialBuckets + featuresVersion.
        const probeSnap = await featuresCol.limit(1).get();
        const probeDocs = snapshotDocs(probeSnap);
        if (probeDocs.length === 0) {
          const entry: LegacyFallbackCacheEntry = {
            status: 'backfilled',
            featuresByBucket: new Map(),
            allFeatures: [],
          };
          legacyFallbackCache.set(probeKey, entry);
          return entry;
        }

        const firstData = probeDocs[0].data();
        const hasBuckets =
          Array.isArray(firstData.spatialBuckets) && firstData.spatialBuckets.length > 0;
        const hasMatchingVersionField =
          featuresVersion === 0 || typeof firstData.featuresVersion === 'number';

        if (hasBuckets && hasMatchingVersionField) {
          const entry: LegacyFallbackCacheEntry = {
            status: 'backfilled',
            featuresByBucket: new Map(),
            allFeatures: [],
          };
          legacyFallbackCache.set(probeKey, entry);
          return entry;
        }
      }

      // Bounded unbucketed subcollection read for legacy layers or missing composite index rollout.
      let fallbackQuery: ImportedLayerQueryLike = featuresCol;
      if (featuresVersion > 0) {
        fallbackQuery = fallbackQuery.where('featuresVersion', '==', featuresVersion);
      }
      const snap = await fallbackQuery.limit(legacyFallbackLimit).get();
      const docs = snapshotDocs(snap);
      const featuresByBucket = new Map<string, KeyedFeature[]>();
      const allFeatures: KeyedFeature[] = [];

      for (const doc of docs) {
        const data = doc.data();
        if (featuresVersion > 0 && data.featuresVersion !== featuresVersion) {
          continue;
        }

        const keyed = extractFeatureFromDoc(doc);
        if (!keyed) continue;

        allFeatures.push(keyed);
        const docBuckets = computeDocumentSpatialBuckets(
          { geometry: keyed.feature.geometry as { type?: unknown; coordinates?: unknown } },
          bucketZoom,
        );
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
        allFeatures,
      };
      legacyFallbackCache.set(probeKey, entry);
      return entry;
    })().finally(() => {
      inFlightLegacyProbes.delete(probeKey);
    });

    inFlightLegacyProbes.set(probeKey, promise);
    return promise;
  }

  async function queryFeaturesForBucket(
    db: ImportedLayerFirestoreLike,
    layerId: string,
    tenantScope: string,
    featuresVersion: number,
    bucketKey: string,
  ): Promise<KeyedFeature[]> {
    const featuresCol = db.collection('imported_geojson').doc(layerId).collection('features');

    try {
      let query: ImportedLayerQueryLike = featuresCol;
      if (featuresVersion > 0) {
        query = query.where('featuresVersion', '==', featuresVersion);
      }
      query = query.where('spatialBuckets', 'array-contains', bucketKey);

      const snapshot = await query.get();
      const docs = snapshotDocs(snapshot);

      if (docs.length === 0) {
        try {
          const fallback = await loadLegacyFallbackForLayer(
            db,
            layerId,
            tenantScope,
            featuresVersion,
            false,
          );
          if (fallback.status === 'unbackfilled') {
            return fallback.featuresByBucket.get(bucketKey) ?? [];
          }
        } catch (probeErr: unknown) {
          logger.warn('[IMPORTED_TILES] Unbackfilled probe failed', {
            layerId: sanitizeLogValue(layerId),
            error: sanitizeLogValue(probeErr instanceof Error ? probeErr.message : probeErr),
          });
        }
        return [];
      }

      const results: KeyedFeature[] = [];
      for (const doc of docs) {
        const keyed = extractFeatureFromDoc(doc);
        if (keyed) results.push(keyed);
      }
      return results;
    } catch (err: unknown) {
      if (isIndexNotReadyError(err)) {
        logger.warn('[IMPORTED_TILES] Composite index not ready, using bounded fallback', {
          layerId: sanitizeLogValue(layerId),
          error: sanitizeLogValue(err instanceof Error ? err.message : err),
        });
        try {
          const fallback = await loadLegacyFallbackForLayer(
            db,
            layerId,
            tenantScope,
            featuresVersion,
            true,
          );
          return fallback.featuresByBucket.get(bucketKey) ?? [];
        } catch (fallbackErr: unknown) {
          logger.warn('[IMPORTED_TILES] Fallback query failed', {
            layerId: sanitizeLogValue(layerId),
            error: sanitizeLogValue(
              fallbackErr instanceof Error ? fallbackErr.message : fallbackErr,
            ),
          });
          return [];
        }
      }

      logger.warn('[IMPORTED_TILES] Failed to query features bucket', {
        bucketKey: sanitizeLogValue(bucketKey),
        layerId: sanitizeLogValue(layerId),
        error: sanitizeLogValue(err instanceof Error ? err.message : err),
      });
      return [];
    }
  }

  async function loadBucket(
    db: ImportedLayerFirestoreLike,
    layerId: string,
    tenantScope: string,
    featuresVersion: number,
    bucketKey: string,
  ): Promise<CachedBucket> {
    const cacheKey = `${layerId}:${tenantScope}:v${featuresVersion}:${bucketKey}`;
    const cached = bucketCache.get(cacheKey);
    if (cached) return cached;

    const inFlight = inFlightBuckets.get(cacheKey);
    if (inFlight) return inFlight;

    const promise = (async (): Promise<CachedBucket> => {
      const features = deduplicateKeyedFeatures(
        await queryFeaturesForBucket(db, layerId, tenantScope, featuresVersion, bucketKey),
      );
      const tileIndex = createTileIndex(features.map((item) => item.feature));
      const entry: CachedBucket = {
        keyedFeatures: features,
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

  async function loadOverviewBucket(
    db: ImportedLayerFirestoreLike,
    layerId: string,
    tenantScope: string,
    featuresVersion: number,
  ): Promise<CachedBucket> {
    const cacheKey = `${layerId}:${tenantScope}:v${featuresVersion}:overview`;
    const cached = bucketCache.get(cacheKey);
    if (cached) return cached;

    const inFlight = inFlightBuckets.get(cacheKey);
    if (inFlight) return inFlight;

    const promise = (async (): Promise<CachedBucket> => {
      const featuresCol = db.collection('imported_geojson').doc(layerId).collection('features');
      let docs: ImportedLayerFeatureDocLike[] = [];
      try {
        let query: ImportedLayerQueryLike = featuresCol;
        if (featuresVersion > 0) {
          query = query.where('featuresVersion', '==', featuresVersion);
        }
        const snap = await query.limit(legacyFallbackLimit).get();
        docs = snapshotDocs(snap);

        if (docs.length === 0 && featuresVersion > 0) {
          const fallback = await loadLegacyFallbackForLayer(
            db,
            layerId,
            tenantScope,
            featuresVersion,
            false,
          );
          if (fallback.status === 'unbackfilled') {
            const tileIndex = createTileIndex(fallback.allFeatures.map((item) => item.feature));
            const entry: CachedBucket = {
              keyedFeatures: fallback.allFeatures,
              tileIndex,
            };
            bucketCache.set(cacheKey, entry);
            return entry;
          }
        }
      } catch (err: unknown) {
        if (isIndexNotReadyError(err)) {
          const fallback = await loadLegacyFallbackForLayer(
            db,
            layerId,
            tenantScope,
            featuresVersion,
            true,
          );
          const tileIndex = createTileIndex(fallback.allFeatures.map((item) => item.feature));
          const entry: CachedBucket = {
            keyedFeatures: fallback.allFeatures,
            tileIndex,
          };
          bucketCache.set(cacheKey, entry);
          return entry;
        }
        throw err;
      }

      const features = deduplicateKeyedFeatures(
        docs
          .map(extractFeatureFromDoc)
          .filter((item): item is KeyedFeature => item !== null),
      );
      const tileIndex = createTileIndex(features.map((item) => item.feature));
      const entry: CachedBucket = {
        keyedFeatures: features,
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

  const PUBLIC_REFERENCE_CACHE_SCOPE = 'public';

  async function loadReferenceLayerIndex(
    canonicalLayerId: string,
    provider: Exclude<VectorLayerProvider, 'properties_tile_service' | 'imported_geojson'>,
  ): Promise<GeoJsonVtIndexLike | null> {
    const cacheKey = `${canonicalLayerId}:${PUBLIC_REFERENCE_CACHE_SCOPE}`;
    if (referenceIndexCache.has(cacheKey)) {
      return referenceIndexCache.get(cacheKey) ?? null;
    }

    const existing = inFlightReferenceIndexes.get(cacheKey);
    if (existing) return existing;

    const promise = (async (): Promise<GeoJsonVtIndexLike | null> => {
      const providerFn = referenceProviders[provider];
      if (!providerFn) {
        referenceIndexCache.set(cacheKey, null);
        return null;
      }
      const geojson = await providerFn();
      if (!geojson || !Array.isArray(geojson.features) || geojson.features.length === 0) {
        referenceIndexCache.set(cacheKey, null);
        return null;
      }
      const idx = createTileIndex(geojson.features);
      referenceIndexCache.set(cacheKey, idx);
      return idx;
    })().finally(() => {
      inFlightReferenceIndexes.delete(cacheKey);
    });

    inFlightReferenceIndexes.set(cacheKey, promise);
    return promise;
  }

  async function getTilePbf(req: ImportedLayerTileRequest): Promise<ImportedLayerTileResult> {
    // 1. Validate z/x/y strictly before touching Firestore or caches.
    const coords = parseAndValidateTileCoords(req.z, req.x, req.y);
    if ('error' in coords) {
      return { status: 'invalid_coords', error: coords.error };
    }

    const { z, x, y } = coords;
    const { db, layerId, callerTenant, isSuper } = req;
    if (!layerId || FORBIDDEN_LAYER_KEYS.has(layerId)) {
      return { status: 'empty' };
    }
    const tenantScope = buildTileCacheScope(isSuper, callerTenant);

    // 2. Check canonical vector-layer registry for built-in reference layers.
    const canonical = getCanonicalVectorLayer(layerId);
    if (canonical && canonical.provider !== 'imported_geojson' && canonical.provider !== 'properties_tile_service') {
      const hasCustomProvider = Boolean(referenceProviders[canonical.provider]);
      if (!canonical.available && !hasCustomProvider) {
        return { status: 'empty' };
      }

      const pbfKey = `${canonical.layerId}:${PUBLIC_REFERENCE_CACHE_SCOPE}:ref:${z}/${x}/${y}`;
      if (pbfCache.has(pbfKey)) {
        const cachedPbf = pbfCache.get(pbfKey) ?? null;
        return cachedPbf
          ? { status: 'ok', pbf: cachedPbf, sourceLayer: canonical.sourceLayer }
          : { status: 'empty' };
      }

      const tileIndex = await loadReferenceLayerIndex(
        canonical.layerId,
        canonical.provider,
      );
      if (!tileIndex) {
        pbfCache.set(pbfKey, null);
        return { status: 'empty' };
      }

      const tile = tileIndex.getTile(z, x, y);
      if (!tile) {
        pbfCache.set(pbfKey, null);
        return { status: 'empty' };
      }

      const pbf = encodeSingleLayerPbf(
        canonical.sourceLayer,
        tile as { features: unknown[] },
      );
      pbfCache.set(pbfKey, pbf);
      return { status: 'ok', pbf, sourceLayer: canonical.sourceLayer };
    }

    // 3. Imported Firestore layer: fetch parent metadata and enforce tenant isolation.
    if (!db) {
      return { status: 'empty' };
    }

    const meta = await loadParentMetadata(db, layerId);
    if (!meta.exists) {
      return { status: 'empty' };
    }

    const normalizedCallerTenant =
      typeof callerTenant === 'string' && callerTenant.trim().length > 0
        ? callerTenant.trim()
        : null;
    if (!isSuper && (!meta.tenantId || !normalizedCallerTenant || meta.tenantId !== normalizedCallerTenant)) {
      return {
        status: 'forbidden',
        code: 'TENANT_MISMATCH',
        error: 'Forbidden: Tenant mismatch for imported layer',
      };
    }

    const resolvedLayer = resolveVectorLayerOrImported(layerId);
    const sourceLayer = resolvedLayer.sourceLayer;
    const featuresVersion = meta.featuresVersion;

    const pbfKey = `${layerId}:${tenantScope}:v${featuresVersion}:${z}/${x}/${y}`;
    if (pbfCache.has(pbfKey)) {
      const cachedPbf = pbfCache.get(pbfKey) ?? null;
      return cachedPbf
        ? { status: 'ok', pbf: cachedPbf, sourceLayer }
        : { status: 'empty' };
    }

    let tileIndex: GeoJsonVtIndexLike;

    if (meta.inlineGeoJson) {
      // Legacy inline GeoJSON stored directly on the parent document.
      const inlineKey = `${layerId}:${tenantScope}:v${featuresVersion}:inline`;
      const cachedInline = bucketCache.get(inlineKey);
      if (cachedInline) {
        tileIndex = cachedInline.tileIndex;
      } else {
        const inlineIndex = createTileIndex(meta.inlineGeoJson.features ?? []);
        bucketCache.set(inlineKey, { keyedFeatures: [], tileIndex: inlineIndex });
        tileIndex = inlineIndex;
      }
    } else {
      const bucketKeys = tileToSpatialBucketKeys(z, x, y, bucketZoom);
      if (bucketKeys.length === 0) {
        // Zoomed-out overview tile (z < bucketZoom - 2): use coalesced bounded overview bucket.
        const overview = await loadOverviewBucket(db, layerId, tenantScope, featuresVersion);
        tileIndex = overview.tileIndex;
      } else if (bucketKeys.length === 1) {
        const bucket = await loadBucket(db, layerId, tenantScope, featuresVersion, bucketKeys[0]);
        tileIndex = bucket.tileIndex;
      } else {
        const buckets = await Promise.all(
          bucketKeys.map((bKey) => loadBucket(db, layerId, tenantScope, featuresVersion, bKey)),
        );
        const merged = deduplicateKeyedFeatures(buckets.flatMap((b) => b.keyedFeatures));
        tileIndex = createTileIndex(merged.map((item) => item.feature));
      }
    }

    const tile = tileIndex.getTile(z, x, y);
    if (!tile) {
      pbfCache.set(pbfKey, null);
      return { status: 'empty' };
    }

    const pbf = encodeSingleLayerPbf(
      sourceLayer,
      tile as { features: unknown[] },
    );
    pbfCache.set(pbfKey, pbf);
    return { status: 'ok', pbf, sourceLayer };
  }

  function invalidateLayers(layerIds: readonly string[]): number {
    if (!Array.isArray(layerIds) || layerIds.length === 0) return 0;

    const expanded = new Set<string>();
    for (const id of layerIds) {
      if (!id) continue;
      for (const aliasOrCanonical of getCanonicalLayerInvalidationIds(id)) {
        expanded.add(aliasOrCanonical);
      }
    }

    let removed = 0;
    removed += parentMetaCache.deleteWhere((key) => expanded.has(key));
    removed += bucketCache.deleteWhere((key) => matchesLayerPrefix(key, expanded));
    removed += pbfCache.deleteWhere((key) => matchesLayerPrefix(key, expanded));
    removed += legacyFallbackCache.deleteWhere((key) => matchesLayerPrefix(key, expanded));
    removed += referenceIndexCache.deleteWhere((key) => matchesLayerPrefix(key, expanded));
    return removed;
  }

  function clearCaches(): void {
    parentMetaCache.clear();
    bucketCache.clear();
    pbfCache.clear();
    legacyFallbackCache.clear();
    referenceIndexCache.clear();
    inFlightParentMeta.clear();
    inFlightBuckets.clear();
    inFlightLegacyProbes.clear();
    inFlightReferenceIndexes.clear();
  }

  function getCacheStats() {
    return {
      parentMeta: parentMetaCache.getStats(),
      buckets: bucketCache.getStats(),
      pbf: pbfCache.getStats(),
      referenceIndexes: referenceIndexCache.getStats(),
      inFlightBuckets: inFlightBuckets.size,
    };
  }

  return {
    getTilePbf,
    invalidateLayers,
    clearCaches,
    getCacheStats,
  };
}
