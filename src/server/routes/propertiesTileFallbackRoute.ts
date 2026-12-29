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
import {
  BoundedTtlStore,
  type BoundedTtlStoreStats,
} from '../http/boundedTtlStore';
import type { PropertyTileService } from '../tiles/propertyTileService';
import {
  isValidLonLatPosition,
  type FirestoreDbLike,
  type FirestoreDocLike,
  type FirestoreSnapshotLike,
} from '../../backend/tenantOverlayWorker';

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

export const DEFAULT_TILE_CACHE_MAX_ENTRIES = 64;
export const DEFAULT_FALLBACK_QUERY_LIMIT = 500;

export interface PropertiesTileFallbackDeps {
  getDb: () => FirestoreDbLike | null | undefined;
  parcelsStore?: readonly FallbackCadastreParcel[];
  propertyTileService?: Pick<PropertyTileService, 'getTilePbf'>;
  env?: Record<string, string | undefined>;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  sweepIntervalMs?: number;
  queryLimit?: number;
  now?: () => number;
  logger?: Pick<Console, 'warn' | 'error'>;
}

export type PropertiesTileFallbackHandler = RequestHandler & {
  getStoreStats: () => BoundedTtlStoreStats;
};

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
): PropertiesTileFallbackHandler {
  const inFlightBuilds = new Map<string, Promise<TileIndexLike>>();
  const evictionTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const cacheTtlMs = deps.cacheTtlMs ?? 15 * 60 * 1000;
  const maxCacheEntries = deps.maxCacheEntries ?? DEFAULT_TILE_CACHE_MAX_ENTRIES;
  const sweepIntervalMs = deps.sweepIntervalMs ?? Math.min(cacheTtlMs, 60 * 1000);
  const queryLimit = Math.max(1, Math.floor(deps.queryLimit ?? DEFAULT_FALLBACK_QUERY_LIMIT));
  const logger = deps.logger ?? console;

  const clearEvictionTimer = (cacheKey: string) => {
    const existing = evictionTimers.get(cacheKey);
    if (existing) {
      clearTimeout(existing);
      evictionTimers.delete(cacheKey);
    }
  };

  const tileCache = new BoundedTtlStore<string, TileIndexLike>({
    name: 'propertiesTileFallbackCache',
    maxEntries: maxCacheEntries,
    ttlMs: cacheTtlMs,
    sweepIntervalMs,
    now: deps.now,
    onEvict: (cacheKey) => {
      clearEvictionTimer(cacheKey);
    },
  });

  const scheduleEviction = (cacheKey: string) => {
    clearEvictionTimer(cacheKey);
    const timer = setTimeout(() => {
      evictionTimers.delete(cacheKey);
      tileCache.delete(cacheKey);
    }, cacheTtlMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    evictionTimers.set(cacheKey, timer);
  };

  const buildTileIndex = async (
    db: FirestoreDbLike,
    callerTenant: string | null,
    isSuper: boolean,
  ): Promise<TileIndexLike> => {
    const allowedTenant = (docTenantId: unknown): boolean => {
      if (isSuper) return true;
      if (!docTenantId) return true;
      return docTenantId === callerTenant;
    };

    const features: GeoJSON.Feature[] = [];

    // Run tenant-scoped Firestore queries in parallel with hard document limits
    const [propertyResult, erfsResult] = await Promise.allSettled([
      isSuper
        ? db.collection('property_data').limit(queryLimit).get()
        : callerTenant
          ? db.collection('property_data').where('tenantId', '==', callerTenant).limit(queryLimit).get()
          : Promise.resolve({ docs: [] } as FirestoreSnapshotLike),
      isSuper
        ? db.collection('erfs').limit(queryLimit).get()
        : callerTenant
          ? db.collection('erfs').where('tenantId', '==', callerTenant).limit(queryLimit).get()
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

    return new geojsonvt(geojson, { maxZoom: 20, indexMaxZoom: 5 }) as unknown as TileIndexLike;
  };

  const handler: RequestHandler = async (req, res) => {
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

      let tileIndex = tileCache.get(cacheKey);
      if (!tileIndex) {
        let pending = inFlightBuilds.get(cacheKey);
        if (!pending) {
          pending = buildTileIndex(db, callerTenant, isSuper)
            .then((built) => {
              tileCache.set(cacheKey, built);
              scheduleEviction(cacheKey);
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

  return Object.assign(handler, {
    getStoreStats: () => tileCache.getStats(),
  });
}
