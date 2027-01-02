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
 *   - Validate Polygon/MultiPolygon/Point geometries (ring depth, >= 4 positions,
 *     Web Mercator bounds, Null Island [0, 0] rejection) and isolate geojson-vt errors
 *   - Gate synthetic `parcelsStore` fixtures behind explicit `allowDemoFixtures`
 *     (defaulting to `env.CAPEWISE_DEMO_MODE === 'true'`) with demo provenance tags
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
 *   - ../tiles/propertyTileService (validatePolygonalGeometry, isValidMercatorPosition, createSafeTileIndex)
 *   - ../../services/cadastreProvenance (CADASTRE_PARCELS_STORE_PROVENANCE)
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
import vtpbf from 'vt-pbf';
import type { AuthedRequest } from '../authGuard';
import { buildPropertiesTileCacheKey } from '../http/tileCache';
import {
  createSafeTileIndex,
  isValidMercatorPosition,
  validatePolygonalGeometry,
  type GeoJsonVtFactory,
  type PropertyTileService,
} from '../tiles/propertyTileService';
import { CADASTRE_PARCELS_STORE_PROVENANCE } from '../../services/cadastreProvenance';
import type {
  FirestoreDbLike,
  FirestoreDocLike,
  FirestoreSnapshotLike,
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

export interface PropertiesTileFallbackDeps {
  getDb: () => FirestoreDbLike | null | undefined;
  parcelsStore?: readonly FallbackCadastreParcel[];
  allowDemoFixtures?: boolean;
  propertyTileService?: Pick<PropertyTileService, 'getTilePbf'>;
  env?: Record<string, string | undefined>;
  cacheTtlMs?: number;
  logger?: Pick<Console, 'warn' | 'error'>;
  geojsonVtFactory?: GeoJsonVtFactory;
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

export function createPropertiesTileFallbackHandler(
  deps: PropertiesTileFallbackDeps,
): RequestHandler {
  const tileCache = new Map<string, TileIndexLike>();
  const inFlightBuilds = new Map<string, Promise<TileIndexLike>>();
  const evictionTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const cacheTtlMs = deps.cacheTtlMs ?? 15 * 60 * 1000;
  const logger = deps.logger ?? console;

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

  const buildTileIndex = async (
    db: FirestoreDbLike,
    callerTenant: string | null,
    isSuper: boolean,
    allowDemoFixtures: boolean,
  ): Promise<TileIndexLike> => {
    const allowedTenant = (docTenantId: unknown): boolean => {
      if (isSuper) return true;
      if (!docTenantId) return true;
      return docTenantId === callerTenant;
    };

    const features: GeoJSON.Feature[] = [];

    // Run tenant-scoped Firestore queries in parallel instead of full scans
    const [propertyResult, erfsResult] = await Promise.allSettled([
      isSuper
        ? db.collection('property_data').get()
        : callerTenant
          ? db.collection('property_data').where('tenantId', '==', callerTenant).get()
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
        const geometry =
          data.coordinates !== undefined && data.coordinates !== null
            ? validatePolygonalGeometry(data.coordinates)
            : null;
        if (geometry) {
          features.push({
            type: 'Feature',
            geometry,
            properties: props,
          });
        } else {
          if (data.coordinates !== undefined && data.coordinates !== null) {
            logger.warn(`[TILES] Skipping invalid polygon coordinates for property_data/${doc.id}`);
          }
          const loc = data.location as Record<string, unknown> | undefined;
          if (loc && isValidMercatorPosition([loc.lng, loc.lat])) {
            features.push({
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [loc.lng as number, loc.lat as number] },
              properties: props,
            });
          } else if (loc) {
            logger.warn(`[TILES] Skipping invalid point location for property_data/${doc.id}`);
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
        const geometry = validatePolygonalGeometry(data.coordinates);
        if (geometry) {
          features.push({
            type: 'Feature',
            geometry,
            properties: {
              id: doc.id,
              erfNumber: typeof data.erfNumber === 'string' ? data.erfNumber : '',
              valuation: typeof data.valuationZar === 'number' ? data.valuationZar : 0,
              propertyType: typeof data.propertyType === 'string' ? data.propertyType : '',
              suburb: typeof data.allotmentArea === 'string' ? data.allotmentArea : '',
              tenantId: typeof data.tenantId === 'string' ? data.tenantId : '',
            },
          });
        } else {
          logger.warn(`[TILES] Skipping invalid geometry for erfs/${doc.id}`);
        }
      }
    } else {
      logger.warn('[TILES] Failed to query erfs collection:', erfsResult.reason);
    }

    // Gate synthetic demo fixtures behind explicit demo mode
    const hasPolygons = features.some(
      (f) => f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon',
    );
    if (!hasPolygons && allowDemoFixtures && Array.isArray(deps.parcelsStore)) {
      for (const p of deps.parcelsStore) {
        const geometry = validatePolygonalGeometry(p.coordinates);
        if (!geometry) continue;
        features.push({
          type: 'Feature',
          geometry,
          properties: {
            id: p.id,
            objectId: p.objectId ?? 0,
            erfNumber: p.erfNumber ?? '',
            suburb: p.suburb ?? '',
            zoning: p.zoningDescription ?? '',
            valuation: p.valuationZar ?? 0,
            address: p.address ?? '',
            tenantId: '',
            isDemoFixture: true,
            dataProvenance: CADASTRE_PARCELS_STORE_PROVENANCE,
          },
        });
      }
    }

    return createSafeTileIndex(
      features,
      { maxZoom: 20, indexMaxZoom: 5 },
      logger,
      deps.geojsonVtFactory,
    );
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

      const allowDemoFixtures =
        deps.allowDemoFixtures ?? (env.CAPEWISE_DEMO_MODE === 'true');
      const cacheKey = buildPropertiesTileCacheKey(isSuper, callerTenant);

      let tileIndex = tileCache.get(cacheKey);
      if (!tileIndex) {
        let pending = inFlightBuilds.get(cacheKey);
        if (!pending) {
          pending = buildTileIndex(db, callerTenant, isSuper, allowDemoFixtures)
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
}
