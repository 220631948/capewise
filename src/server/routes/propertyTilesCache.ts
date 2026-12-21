/**
 * ============================================================
 * FILE: src/server/routes/propertyTilesCache.ts
 * PURPOSE:
 *   Coalesced, tenant-isolated vector tile index cache for
 *   GET /api/tiles/properties/:z/:x/:y.pbf. Deduplicates concurrent
 *   cache misses, runs field-projected tenant Firestore queries in
 *   parallel, reuses a shared public parcel fallback cache, and
 *   refreshes expired entries via stale-while-revalidate with
 *   bounded LRU eviction.
 *
 * RESPONSIBILITIES:
 *   - Build isolated cache keys separating super_admin ('all'),
 *     tenant-scoped callers, and public callers
 *   - Coalesce concurrent cold misses and background refreshes via an
 *     in-flight Promise map cleared in a finally block on completion/error
 *   - Query property_data and erfs in parallel with .select() projections
 *     and single-field .where('tenantId', '==', callerTenant) filtering
 *   - Enforce allowedTenant() defense-in-depth on all returned documents
 *   - Cache converted CADASTRE_PARCELS_STORE fallback polygon features
 *     once in a shared public cache
 *   - Track TTL with timestamps (no overlapping setTimeout timers),
 *     serve stale indexes immediately while refreshing in the background,
 *     and bound memory with LRU eviction
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts for GET /api/tiles/properties/:z/:x/:y.pbf.
 *   All external collaborators (Firestore handle, parcel fixture store,
 *   geojson-vt index factory, clock) are injectable for unit testing.
 *
 * KEY ELEMENTS:
 *   - buildPropertyTileCacheKey()
 *   - PropertyTileCache
 *   - PROPERTY_TILES_CACHE_TTL_MS, PROPERTY_TILES_MAX_ENTRIES
 *   - PROPERTY_DATA_SELECT_FIELDS, ERFS_SELECT_FIELDS, ERFS_QUERY_LIMIT
 *
 * DEPENDENCIES:
 *   - geojson (GeoJSON.Feature, GeoJSON.FeatureCollection types)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore instance + caller scope ({ callerTenant, isSuper, allowedTenant })
 *   Output:
 *     GeoJSON-VT tile index serving Mapbox Vector Tile 'properties' layer
 *
 * CHANGE NOTES:
 *   - Single-field equality on tenantId uses Firestore automatic single-field
 *     indexes; no composite index in firestore.indexes.json is required.
 *   - Partial collection failure (one of property_data or erfs rejects) logs a
 *     warning and degrades gracefully; total failure (both reject) throws so
 *     transient outages do not poison the cache or overwrite stale entries.
 *   - Preserves exact PBF feature property names and defaults from server.ts.
 *
 * AI AGENT NOTES:
 *   - Do not remove allowedTenant defense-in-depth checks or weaken cache key
 *     separation between super_admin ('all') and standard tenants.
 *   - Never reintroduce setTimeout-based cache deletion.
 * ============================================================
 */

import type * as GeoJSON from 'geojson';

export const PROPERTY_TILES_CACHE_TTL_MS = 15 * 60 * 1000;
export const PROPERTY_TILES_MAX_ENTRIES = 64;
export const ERFS_QUERY_LIMIT = 500;

export const PROPERTY_DATA_SELECT_FIELDS = [
  'tenantId',
  'coordinates',
  'location',
  'erfNumber',
  'valuation',
  'risk',
  'propertyType',
] as const;

export const ERFS_SELECT_FIELDS = [
  'tenantId',
  'coordinates',
  'erfNumber',
  'valuationZar',
  'propertyType',
  'allotmentArea',
] as const;

export interface GeojsonVtOptions {
  maxZoom: number;
  indexMaxZoom: number;
}

export interface GeojsonVtIndex {
  getTile: (z: number, x: number, y: number) => unknown;
}

export interface CadastreParcelFixtureLike {
  id: string;
  objectId: number | string;
  erfNumber: string;
  suburb: string;
  zoningDescription: string;
  valuationZar: number;
  address: string;
  coordinates: unknown;
}

export interface PropertyTileDocSnapshot {
  id: string;
  data: () => Record<string, unknown>;
}

export interface PropertyTileQuerySnapshot {
  forEach: (callback: (doc: PropertyTileDocSnapshot) => void) => void;
}

export interface PropertyTileQuery {
  where: (fieldPath: string, opStr: '==', value: unknown) => PropertyTileQuery;
  select: (...fields: string[]) => PropertyTileQuery;
  limit: (limit: number) => PropertyTileQuery;
  get: () => Promise<PropertyTileQuerySnapshot>;
}

export interface PropertyTilesFirestore {
  collection: (collectionPath: string) => PropertyTileQuery;
}

export interface PropertyTileCacheScope {
  callerTenant: string | null;
  isSuper: boolean;
  allowedTenant: (docTenantId: string | undefined | null) => boolean;
}

export interface PropertyTilesCacheOptions {
  parcelsStore?: readonly CadastreParcelFixtureLike[];
  createTileIndex: (geojson: GeoJSON.FeatureCollection, opts: GeojsonVtOptions) => GeojsonVtIndex;
  now?: () => number;
  ttlMs?: number;
  maxEntries?: number;
  logger?: Pick<Console, 'warn'>;
}

interface CacheEntry {
  tileIndex: GeojsonVtIndex;
  expiresAt: number;
}

export function buildPropertyTileCacheKey(callerTenant: string | null, isSuper: boolean): string {
  return `property_data_tiles_${isSuper ? 'all' : (callerTenant || 'public')}`;
}

export class PropertyTileCache {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<GeojsonVtIndex>>();
  private sharedPublicParcelFeatures: GeoJSON.Feature[] | null = null;
  private readonly parcelsStore: readonly CadastreParcelFixtureLike[];
  private readonly createTileIndex: (geojson: GeoJSON.FeatureCollection, opts: GeojsonVtOptions) => GeojsonVtIndex;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly logger: Pick<Console, 'warn'>;

  constructor(options: PropertyTilesCacheOptions) {
    this.parcelsStore = options.parcelsStore ?? [];
    this.createTileIndex = options.createTileIndex;
    this.now = options.now ?? (() => Date.now());
    this.ttlMs = options.ttlMs ?? PROPERTY_TILES_CACHE_TTL_MS;
    this.maxEntries = Math.max(1, options.maxEntries ?? PROPERTY_TILES_MAX_ENTRIES);
    this.logger = options.logger ?? console;
  }

  /**
   * Returns a cached or freshly built tile index for the caller's scope.
   * - Fresh hit: returns immediately and updates LRU recency.
   * - Stale hit: returns warm index immediately and triggers at most one
   *   deduplicated background refresh (stale-while-revalidate).
   * - Cold miss: coalesces concurrent callers onto a single build promise.
   */
  async getTileIndex(
    db: PropertyTilesFirestore,
    scope: PropertyTileCacheScope
  ): Promise<GeojsonVtIndex> {
    const cacheKey = buildPropertyTileCacheKey(scope.callerTenant, scope.isSuper);
    const entry = this.cache.get(cacheKey);

    if (entry) {
      // Mark as most-recently-used in O(1) via Map insertion order
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, entry);

      if (this.now() < entry.expiresAt) {
        return entry.tileIndex;
      }

      // Expired entry: serve warm index immediately and refresh in background
      const refreshPromise = this.startBuild(cacheKey, db, scope);
      void refreshPromise.catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn('[TILES] Background tile cache refresh failed:', cacheKey, message);
      });
      return entry.tileIndex;
    }

    return this.startBuild(cacheKey, db, scope);
  }

  /** Inspect cache keys (oldest -> newest) for diagnostics and tests. */
  getCachedKeys(): string[] {
    return Array.from(this.cache.keys());
  }

  /** Inspect active in-flight build count for diagnostics and tests. */
  getInFlightCount(): number {
    return this.inFlight.size;
  }

  /** Clear all cached tile indexes and public fallback feature cache. */
  clear(): void {
    this.cache.clear();
    this.inFlight.clear();
    this.sharedPublicParcelFeatures = null;
  }

  private startBuild(
    cacheKey: string,
    db: PropertyTilesFirestore,
    scope: PropertyTileCacheScope
  ): Promise<GeojsonVtIndex> {
    const existing = this.inFlight.get(cacheKey);
    if (existing) {
      return existing;
    }

    const buildPromise = this.buildAndStore(cacheKey, db, scope).finally(() => {
      if (this.inFlight.get(cacheKey) === buildPromise) {
        this.inFlight.delete(cacheKey);
      }
    });

    this.inFlight.set(cacheKey, buildPromise);
    return buildPromise;
  }

  private setCacheEntry(cacheKey: string, tileIndex: GeojsonVtIndex): void {
    this.cache.delete(cacheKey);
    this.cache.set(cacheKey, {
      tileIndex,
      expiresAt: this.now() + this.ttlMs,
    });

    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
  }

  private getSharedPublicParcelFeatures(): GeoJSON.Feature[] {
    if (this.sharedPublicParcelFeatures !== null) {
      return this.sharedPublicParcelFeatures;
    }

    const fallbackFeatures: GeoJSON.Feature[] = [];
    if (Array.isArray(this.parcelsStore)) {
      for (const p of this.parcelsStore) {
        fallbackFeatures.push({
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: p.coordinates as GeoJSON.Position[][],
          },
          properties: {
            id: p.id,
            objectId: p.objectId,
            erfNumber: p.erfNumber,
            suburb: p.suburb,
            zoning: p.zoningDescription,
            valuation: p.valuationZar,
            address: p.address,
            tenantId: '',
          },
        });
      }
    }

    this.sharedPublicParcelFeatures = fallbackFeatures;
    return fallbackFeatures;
  }

  private async buildAndStore(
    cacheKey: string,
    db: PropertyTilesFirestore,
    scope: PropertyTileCacheScope
  ): Promise<GeojsonVtIndex> {
    const { callerTenant, isSuper, allowedTenant } = scope;
    const isTenantScoped = !isSuper && Boolean(callerTenant);

    let propertyDataQuery = db.collection('property_data');
    let erfsQuery = db.collection('erfs');

    if (isTenantScoped && callerTenant) {
      propertyDataQuery = propertyDataQuery.where('tenantId', '==', callerTenant);
      erfsQuery = erfsQuery.where('tenantId', '==', callerTenant);
    }

    propertyDataQuery = propertyDataQuery.select(...PROPERTY_DATA_SELECT_FIELDS);
    erfsQuery = erfsQuery.select(...ERFS_SELECT_FIELDS).limit(ERFS_QUERY_LIMIT);

    // Run property_data and erfs queries concurrently
    const [propertyDataSettled, erfsSettled] = await Promise.allSettled([
      propertyDataQuery.get(),
      erfsQuery.get(),
    ]);

    if (propertyDataSettled.status === 'rejected' && erfsSettled.status === 'rejected') {
      const propErr: unknown = propertyDataSettled.reason;
      this.logger.warn(
        '[TILES] Both property_data and erfs queries failed:',
        propErr instanceof Error ? propErr.message : propErr
      );
      throw propErr instanceof Error ? propErr : new Error(String(propErr));
    }

    const features: GeoJSON.Feature[] = [];

    // 1. Extract property_data features (defense-in-depth tenant filter)
    if (propertyDataSettled.status === 'fulfilled') {
      propertyDataSettled.value.forEach((doc) => {
        const data = doc.data();
        const docTenantId = typeof data.tenantId === 'string' ? data.tenantId : (data.tenantId == null ? null : String(data.tenantId));
        if (!allowedTenant(docTenantId)) return;

        const valuationObj = data.valuation as { estimatedValue?: unknown } | undefined;
        const riskObj = data.risk as { totalScore?: unknown } | undefined;
        const locationObj = data.location as { lat?: unknown; lng?: unknown } | undefined;

        const baseProps = {
          id: doc.id,
          erfNumber: (data.erfNumber as string) || '',
          valuation: (valuationObj?.estimatedValue as number) || 0,
          riskScore: (riskObj?.totalScore as number) || 0,
          propertyType: (data.propertyType as string) || '',
          tenantId: docTenantId || '',
        };

        if (data.coordinates && Array.isArray(data.coordinates)) {
          features.push({
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: data.coordinates as GeoJSON.Position[][],
            },
            properties: baseProps,
          });
        } else if (typeof locationObj?.lat === 'number' && typeof locationObj?.lng === 'number' && locationObj.lat && locationObj.lng) {
          features.push({
            type: 'Feature',
            geometry: {
              type: 'Point',
              coordinates: [locationObj.lng, locationObj.lat],
            },
            properties: baseProps,
          });
        }
      });
    } else {
      const err: unknown = propertyDataSettled.reason;
      this.logger.warn('[TILES] Failed to query property_data:', err instanceof Error ? err.message : err);
    }

    // 2. Extract erfs polygon features (defense-in-depth tenant filter)
    if (erfsSettled.status === 'fulfilled') {
      erfsSettled.value.forEach((doc) => {
        const data = doc.data();
        const docTenantId = typeof data.tenantId === 'string' ? data.tenantId : (data.tenantId == null ? null : String(data.tenantId));
        if (!allowedTenant(docTenantId)) return;

        if (data.coordinates && Array.isArray(data.coordinates) && data.coordinates.length > 0) {
          features.push({
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: data.coordinates as GeoJSON.Position[][],
            },
            properties: {
              id: doc.id,
              erfNumber: (data.erfNumber as string) || '',
              valuation: (data.valuationZar as number) || 0,
              propertyType: (data.propertyType as string) || '',
              suburb: (data.allotmentArea as string) || '',
              tenantId: docTenantId || '',
            },
          });
        }
      });
    } else {
      const err: unknown = erfsSettled.reason;
      this.logger.warn('[TILES] Failed to query erfs collection:', err instanceof Error ? err.message : err);
    }

    // 3. Fallback to shared cached CADASTRE_PARCELS_STORE polygon features when no polygons exist
    const hasPolygons = features.some(
      (f) => f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'
    );
    if (!hasPolygons) {
      const fallbackFeatures = this.getSharedPublicParcelFeatures();
      if (fallbackFeatures.length > 0) {
        features.push(...fallbackFeatures);
      }
    }

    const geojson: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features,
    };

    // Generate index up to zoom 20 for full cadastral resolution
    const tileIndex = this.createTileIndex(geojson, { maxZoom: 20, indexMaxZoom: 5 });
    this.setCacheEntry(cacheKey, tileIndex);
    return tileIndex;
  }
}
