/**
 * ============================================================
 * FILE: src/server/routes/propertiesTileFallbackRoute.ts
 * PURPOSE:
 *   Coalesced legacy vector-tile fallback handler for
 *   GET /api/tiles/properties/:z/:x/:y.pbf. Active ONLY when the PBI-051
 *   PMTiles kill switch (PMTILES_CADASTRE_ENABLED) is disabled; when PMTiles
 *   is enabled, rejects live tile generation without touching Firestore.
 *
 * RESPONSIBILITIES:
 *   - Fail closed (410) with zero Firestore reads when PMTiles is enabled
 *   - Coalesce concurrent cold-start / post-expiry builds per cacheKey so
 *     12–20 simultaneous viewport requests trigger at most one Firestore
 *     load and one geojson-vt index build
 *   - Enforce server-side tenantId filtering on property_data and erfs
 *   - Reject Null Island [0, 0] geometries before indexing
 *   - Manage a single non-overlapping 15-minute eviction timer per cacheKey
 *
 * ARCHITECTURE ROLE:
 *   Mounted inline in server.ts on GET /api/tiles/properties/:z/:x/:y.pbf
 *   behind requireAuth(). Replaces the uncoalesced full-scan handler.
 *
 * KEY ELEMENTS:
 *   - PropertiesTileFallbackDeps
 *   - createPropertiesTileFallbackHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - geojson-vt, vt-pbf
 *   - ../authGuard (AuthedRequest)
 *   - ../../backend/tenantOverlayWorker (isValidLonLatPosition)
 *
 * DATA FLOW:
 *   Input: authenticated z/x/y tile request
 *   Output: 410 JSON when PMTiles active; 200 PBF or 204 when fallback active
 *
 * AI AGENT NOTES:
 *   - Keep the kill-switch check strictly `env.PMTILES_CADASTRE_ENABLED === 'true'`
 *     matching src/services/tiles/pmtilesDescriptor.ts.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import type { AuthedRequest } from '../authGuard';
import { buildPropertiesTileCacheKey } from '../http/tileCache';
import type { PropertyTileService } from '../tiles/propertyTileService';
import {
  isValidLonLatPosition,
  type FirestoreDbLike,
  type FirestoreDocLike,
  type FirestoreSnapshotLike,
} from '../../backend/tenantOverlayWorker';
import {
  createAzureTileSnapshotBlobStore,
  resolveAzureStorageConfig,
  type TileSnapshotBlobStore,
} from '../storage/ephemeralBlobStore';

export const DEFAULT_TILE_CACHE_MAX_ENTRIES = 16;
export const DEFAULT_PROPERTY_DATA_QUERY_LIMIT = 2000;

export interface FallbackCadastreParcel {
  id: string;
  objectId?: number;
  erfNumber?: string;
  suburb?: string;
  zoningDescription?: string;
  valuationZar?: number;
  address?: string;
  coordinates: unknown;
}

export interface PropertiesTileFallbackDeps {
  getDb: () => FirestoreDbLike | null | undefined;
  parcelsStore?: readonly FallbackCadastreParcel[];
  propertyTileService?: Pick<PropertyTileService, 'getTilePbf'>;
  env?: Record<string, string | undefined>;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  propertyDataQueryLimit?: number;
  snapshotBlobStore?: TileSnapshotBlobStore | null;
  now?: () => number;
  logger?: Pick<Console, 'warn' | 'error'>;
}

interface TileIndexLike {
  getTile: (z: number, x: number, y: number) => unknown;
}

function toDocs(snap: FirestoreSnapshotLike): FirestoreDocLike[] {
  if (Array.isArray(snap.docs)) return snap.docs;
  const collected: FirestoreDocLike[] = [];
  snap.forEach?.((doc) => collected.push(doc));
  return collected;
}

function isValidPolygon(coords: unknown): coords is number[][][] {
  if (!Array.isArray(coords) || coords.length === 0) return false;
  for (const ring of coords) {
    if (!Array.isArray(ring) || ring.length < 4) return false;
    for (const pos of ring) {
      if (!isValidLonLatPosition(pos)) return false;
    }
  }
  return true;
}

export function createPropertiesTileFallbackHandler(
  deps: PropertiesTileFallbackDeps,
): RequestHandler {
  const tileCache = new Map<string, TileIndexLike>();
  const inFlightBuilds = new Map<string, Promise<TileIndexLike>>();
  const evictionTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const cacheTtlMs = deps.cacheTtlMs ?? 15 * 60 * 1000;
  const maxCacheEntries = Math.max(1, deps.maxCacheEntries ?? DEFAULT_TILE_CACHE_MAX_ENTRIES);
  const propertyDataQueryLimit = Math.max(
    1,
    deps.propertyDataQueryLimit ?? DEFAULT_PROPERTY_DATA_QUERY_LIMIT,
  );
  const logger = deps.logger ?? console;
  const nowFn = deps.now ?? (() => Date.now());

  const initialEnv = deps.env ?? process.env;
  const resolvedAzureConfig =
    deps.snapshotBlobStore === undefined ? resolveAzureStorageConfig(initialEnv) : null;
  const snapshotBlobStore: TileSnapshotBlobStore | null =
    deps.snapshotBlobStore !== undefined
      ? deps.snapshotBlobStore
      : resolvedAzureConfig
        ? createAzureTileSnapshotBlobStore({
            connectionString: resolvedAzureConfig.connectionString,
            container: resolvedAzureConfig.container,
            ttlMs: cacheTtlMs,
            now: nowFn,
          })
        : null;

  const deleteTileCacheEntry = (cacheKey: string) => {
    tileCache.delete(cacheKey);
    const existing = evictionTimers.get(cacheKey);
    if (existing) {
      clearTimeout(existing);
      evictionTimers.delete(cacheKey);
    }
  };

  const scheduleEviction = (cacheKey: string) => {
    const existing = evictionTimers.get(cacheKey);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      tileCache.delete(cacheKey);
      evictionTimers.delete(cacheKey);
    }, cacheTtlMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    evictionTimers.set(cacheKey, timer);
  };

  const getCachedTileIndex = (cacheKey: string): TileIndexLike | undefined => {
    const existing = tileCache.get(cacheKey);
    if (!existing) return undefined;
    // Refresh LRU recency by moving entry to the tail.
    tileCache.delete(cacheKey);
    tileCache.set(cacheKey, existing);
    return existing;
  };

  const setCachedTileIndex = (cacheKey: string, built: TileIndexLike) => {
    if (tileCache.has(cacheKey)) {
      tileCache.delete(cacheKey);
    } else {
      while (tileCache.size >= maxCacheEntries) {
        const oldestKey = tileCache.keys().next().value;
        if (oldestKey === undefined) break;
        deleteTileCacheEntry(oldestKey);
      }
    }
    tileCache.set(cacheKey, built);
    scheduleEviction(cacheKey);
  };

  const buildTileIndex = async (
    db: FirestoreDbLike,
    cacheKey: string,
    callerTenant: string | null,
    isSuper: boolean,
  ): Promise<TileIndexLike> => {
    if (snapshotBlobStore) {
      try {
        const cachedGeoJson = await snapshotBlobStore.getSnapshot(cacheKey);
        if (cachedGeoJson) {
          return new geojsonvt(cachedGeoJson, { maxZoom: 20, indexMaxZoom: 5 }) as unknown as TileIndexLike;
        }
      } catch (err: unknown) {
        logger.warn('[TILES] Failed to read GeoJSON snapshot from Blob Storage; falling back to Firestore:', err);
      }
    }

    const allowedTenant = (docTenantId: unknown): boolean => {
      if (isSuper) return true;
      if (!docTenantId) return true;
      return docTenantId === callerTenant;
    };

    const features: GeoJSON.Feature[] = [];

    // Run bounded tenant-scoped Firestore queries in parallel instead of unbounded scans
    const [propertyResult, erfsResult] = await Promise.allSettled([
      isSuper
        ? db.collection('property_data').limit(propertyDataQueryLimit).get()
        : callerTenant
          ? db.collection('property_data').where('tenantId', '==', callerTenant).limit(propertyDataQueryLimit).get()
          : Promise.resolve({ docs: [] } as FirestoreSnapshotLike),
      isSuper
        ? db.collection('erfs').limit(500).get()
        : callerTenant
          ? db.collection('erfs').where('tenantId', '==', callerTenant).limit(500).get()
          : Promise.resolve({ docs: [] } as FirestoreSnapshotLike),
    ]);

    if (propertyResult.status === 'fulfilled') {
      for (const doc of toDocs(propertyResult.value)) {
        const data = doc.data();
        if (!data || !allowedTenant(data.tenantId)) continue;
        const valuationObj = data.valuation as Record<string, unknown> | undefined;
        const riskObj = data.risk as Record<string, unknown> | undefined;
        const props = {
          id: doc.id,
          erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : '',
          valuation: typeof valuationObj?.estimatedValue === 'number' ? valuationObj.estimatedValue : 0,
          riskScore: typeof riskObj?.totalScore === 'number' ? riskObj.totalScore : 0,
          propertyType: typeof data.propertyType === 'string' ? data.propertyType : '',
          tenantId: typeof data.tenantId === 'string' ? data.tenantId : '',
        };
        if (isValidPolygon(data.coordinates)) {
          features.push({
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: data.coordinates },
            properties: props,
          });
        } else {
          const loc = data.location as Record<string, unknown> | undefined;
          if (loc && isValidLonLatPosition([loc.lng, loc.lat])) {
            features.push({
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [loc.lng as number, loc.lat as number] },
              properties: props,
            });
          }
        }
      }
    } else {
      logger.warn('[TILES] Failed to query property_data:', propertyResult.reason);
    }

    if (erfsResult.status === 'fulfilled') {
      for (const doc of toDocs(erfsResult.value)) {
        const data = doc.data();
        if (!data || !allowedTenant(data.tenantId)) continue;
        if (isValidPolygon(data.coordinates)) {
          features.push({
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: data.coordinates },
            properties: {
              id: doc.id,
              erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : '',
              valuation: typeof data.valuationZar === 'number' ? data.valuationZar : 0,
              propertyType: typeof data.propertyType === 'string' ? data.propertyType : '',
              suburb: typeof data.allotmentArea === 'string' ? data.allotmentArea : '',
              tenantId: typeof data.tenantId === 'string' ? data.tenantId : '',
            },
          });
        }
      }
    } else {
      logger.warn('[TILES] Failed to query erfs collection:', erfsResult.reason);
    }

    // Fallback to authoritative public reference polygon store when no tenant polygons exist
    const hasPolygons = features.some(
      (f) => f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon',
    );
    if (!hasPolygons && Array.isArray(deps.parcelsStore)) {
      for (const p of deps.parcelsStore) {
        if (!isValidPolygon(p.coordinates)) continue;
        features.push({
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: p.coordinates,
          },
          properties: {
            id: p.id,
            objectId: p.objectId ?? 0,
            erfNumber: p.erfNumber ?? '',
            suburb: p.suburb ?? '',
            zoning: p.zoningDescription ?? '',
            valuation: p.valuationZar ?? 0,
            address: p.address ?? '',
            tenantId: '',
          },
        });
      }
    }

    const geojson: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features,
    };

    if (snapshotBlobStore) {
      try {
        await snapshotBlobStore.putSnapshot(cacheKey, geojson);
      } catch (err: unknown) {
        logger.warn('[TILES] Failed to write GeoJSON snapshot to Blob Storage:', err);
      }
    }

    return new geojsonvt(geojson, { maxZoom: 20, indexMaxZoom: 5 }) as unknown as TileIndexLike;
  };

  return async (req, res) => {
    const env = deps.env ?? process.env;
    // Kill-switch gate: live fallback is ONLY active when PMTiles is explicitly disabled.
    if (env.PMTILES_CADASTRE_ENABLED === 'true') {
      res.setHeader('Cache-Control', 'private, no-store');
      res.status(410).json({
        code: 'PMTILES_ACTIVE_USE_STATIC_TILES',
        message:
          'Public cadastral tiles are served via PMTiles and tenant overlays via /api/tiles/tenant-overlay/descriptor.',
      });
      return;
    }

    const db = deps.getDb();
    if (!db) {
      res.status(500).json({ error: 'Firebase not initialized' });
      return;
    }

    const { z, x, y } = req.params;
    const { identity } = (req as AuthedRequest).auth;
    const callerTenant = identity.tenantId || null;
    const isSuper = identity.isSuperAdmin;

    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Type', 'application/x-protobuf');

    try {
      if (deps.propertyTileService) {
        const allowedTenant = (docTenantId: string | undefined | null): boolean => {
          if (isSuper) return true;
          if (!docTenantId) return true;
          return docTenantId === callerTenant;
        };
        const pbfBuffer = await deps.propertyTileService.getTilePbf({
          db: db as unknown as Parameters<PropertyTileService['getTilePbf']>[0]['db'],
          z: Number(z),
          x: Number(x),
          y: Number(y),
          callerTenant,
          isSuper,
          allowedTenant,
        });
        if (!pbfBuffer) {
          res.status(204).end();
          return;
        }
        res.send(pbfBuffer);
        return;
      }

      const cacheKey = buildPropertiesTileCacheKey(isSuper, callerTenant);

      let tileIndex = getCachedTileIndex(cacheKey);
      if (!tileIndex) {
        let pending = inFlightBuilds.get(cacheKey);
        if (!pending) {
          pending = buildTileIndex(db, cacheKey, callerTenant, isSuper)
            .then((built) => {
              setCachedTileIndex(cacheKey, built);
              return built;
            })
            .finally(() => {
              inFlightBuilds.delete(cacheKey);
            });
          inFlightBuilds.set(cacheKey, pending);
        }
        tileIndex = await pending;
      }

      const tile = tileIndex.getTile(Number(z), Number(x), Number(y));
      if (!tile) {
        res.status(204).end();
        return;
      }

      const pbfBuffer = Buffer.from(vtpbf.fromGeojsonVt({ properties: tile as never }));
      res.send(pbfBuffer);
    } catch (err: unknown) {
      logger.error('Properties Vector Tile Error:', err);
      res.status(500).send('Tile generation failed');
    }
  };
}
