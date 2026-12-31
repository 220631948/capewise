/**
 * ============================================================
 * FILE: src/server/routes/layerTileRoute.ts
 * PURPOSE:
 *   Modular Express vector-tile route handler for
 *   GET /api/tiles/:layerId/:z/:x/:y.pbf. Validates Web Mercator tile
 *   coordinates, enforces tenant ownership, loads imported GeoJSON
 *   features from the `imported_geojson/{layerId}/features` subcollection
 *   (with legacy parent-doc fallbacks), coalesces concurrent cold-cache
 *   builds per privilege/tenant cacheKey, and serves PBF tiles.
 *
 * RESPONSIBILITIES:
 *   - Validate `z`, `x`, and `y` as non-negative Web Mercator integers
 *     (`0 <= z <= 20`, `0 <= x < 2^z`, `0 <= y < 2^z`) and return HTTP 400
 *     JSON before any Firestore lookup or index build
 *   - Isolate cache entries by privilege and tenant via
 *     `buildLayerTileCacheKey` and enforce HTTP 403 `TENANT_MISMATCH`
 *   - Reconstruct features from `imported_geojson/{layerId}/features`
 *     (`doc.feature` or `{ type, geometry, properties }`) while preserving
 *     legacy `data.geojson` and `data.features` fallbacks
 *   - Coalesce concurrent cold-cache requests per `cacheKey` via
 *     `inFlightBuilds` (always cleaned up in `finally`)
 *   - Preserve fallback datasets for Western Cape provincial cadastre,
 *     CoCT UDZ boundaries, and Topographic Contours
 *   - Return HTTP 204 for unpopulated layers or out-of-extent valid tiles
 *
 * ARCHITECTURE ROLE:
 *   Mounted in `server.ts` on `GET /api/tiles/:layerId/:z/:x/:y.pbf`
 *   behind `layerTileLimiter` + `requireAuth()`, sharing `tileCache` with
 *   `createImportRouter` and provincial cadastre background hydration for
 *   immediate invalidation.
 *
 * KEY ELEMENTS:
 *   - MAX_TILE_ZOOM
 *   - validateLayerId
 *   - validateTileCoords
 *   - reconstructImportedTileFeature
 *   - LayerTileRouteDeps
 *   - createLayerTileHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - geojson-vt, vt-pbf
 *   - ../authGuard (AuthedRequest)
 *   - ../http/tileCache (buildLayerTileCacheKey, setTileCacheEntry)
 *
 * DATA FLOW:
 *   Input:  Authenticated `:layerId/:z/:x/:y.pbf` tile request
 *   Output: 400 JSON (invalid coords), 403 JSON (tenant mismatch),
 *           204 empty (unpopulated or empty tile), or 200 PBF vector tile
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Extracted from `server.ts` with coordinate validation,
 *     `features` subcollection reconstruction, single-flight coalescing,
 *     and `contours` fallback dataset support.
 *
 * AI AGENT NOTES:
 *   - Never log raw `req.params.layerId` to avoid log-injection findings.
 *   - Keep `TENANT_MISMATCH` 403 check before reading the `features`
 *     subcollection and never cache 403 or empty results.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import type { AuthedRequest } from '../authGuard';
import {
  buildLayerTileCacheKey,
  setTileCacheEntry,
  TILE_CACHE_TTL_MS,
} from '../http/tileCache';

export const MAX_TILE_ZOOM = 20;

export interface ParsedTileCoords {
  z: number;
  x: number;
  y: number;
}

export interface TileIndexLike {
  getTile: (z: number, x: number, y: number) => unknown;
}

interface FirestoreFeatureDocLike {
  id: string;
  data: () => Record<string, unknown> | undefined;
}

interface FirestoreFeatureSnapshotLike {
  docs?: FirestoreFeatureDocLike[];
  forEach?: (cb: (doc: FirestoreFeatureDocLike) => void) => void;
}

interface FirestoreLayerDocRefLike {
  get: () => Promise<{
    exists: boolean;
    data: () => Record<string, unknown> | undefined;
  }>;
  collection: (name: string) => {
    get: () => Promise<FirestoreFeatureSnapshotLike>;
  };
}

export interface LayerTileFirestoreLike {
  collection: (name: string) => {
    doc: (id: string) => FirestoreLayerDocRefLike;
  };
}

export interface LayerTileRouteDeps {
  getDb: () => LayerTileFirestoreLike | null | undefined;
  tileCache: Record<string, TileIndexLike>;
  getProvincialCadastreGeoJson?: () => unknown;
  getUdzGeoJson?: () => unknown;
  getContoursGeoJson?: () => unknown;
  createTileIndex?: (geojson: GeoJSON.FeatureCollection) => TileIndexLike;
  cacheTtlMs?: number;
  logger?: Pick<Console, 'warn' | 'error'>;
}

type TileLoadResult =
  | { status: 'ok'; tileIndex: TileIndexLike }
  | { status: 'forbidden' }
  | { status: 'empty' };

const NON_NEGATIVE_INT_RE = /^\d+$/;
const VALID_LAYER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const FORBIDDEN_LAYER_IDS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Validate a vector-tile `:layerId` parameter.
 * Rejects empty strings, prototype-pollution keys, path traversal characters,
 * and overly long identifiers.
 */
export function validateLayerId(layerIdRaw: string | undefined): string | null {
  if (
    typeof layerIdRaw !== 'string' ||
    !VALID_LAYER_ID_RE.test(layerIdRaw) ||
    FORBIDDEN_LAYER_IDS.has(layerIdRaw)
  ) {
    return null;
  }
  return layerIdRaw;
}

/**
 * Encode a single geojson-vt tile into an MVT PBF Buffer without using the
 * caller-supplied `layerName` as an object property key (avoiding prototype
 * pollution / remote property injection in both this module and `vt-pbf`).
 */
function encodeSingleLayerPbf(layerName: string, tile: unknown): Buffer {
  const geojsonTile = tile as { features?: unknown[] };
  const wrapper = new vtpbf.GeoJSONWrapper(geojsonTile.features ?? [], {});
  wrapper.name = layerName;
  return Buffer.from(vtpbf.fromVectorTileJs({ layers: { layer: wrapper } }));
}

/**
 * Validate Web Mercator tile coordinates (`0 <= z <= 20`, `0 <= x < 2^z`, `0 <= y < 2^z`).
 * Rejects non-integer strings, negative numbers, floats, scientific notation, and out-of-range values.
 */
export function validateTileCoords(
  zRaw: string | undefined,
  xRaw: string | undefined,
  yRaw: string | undefined,
): ParsedTileCoords | null {
  if (
    typeof zRaw !== 'string' ||
    typeof xRaw !== 'string' ||
    typeof yRaw !== 'string' ||
    !NON_NEGATIVE_INT_RE.test(zRaw) ||
    !NON_NEGATIVE_INT_RE.test(xRaw) ||
    !NON_NEGATIVE_INT_RE.test(yRaw)
  ) {
    return null;
  }

  const z = Number.parseInt(zRaw, 10);
  const x = Number.parseInt(xRaw, 10);
  const y = Number.parseInt(yRaw, 10);

  if (
    !Number.isSafeInteger(z) ||
    !Number.isSafeInteger(x) ||
    !Number.isSafeInteger(y) ||
    z < 0 ||
    z > MAX_TILE_ZOOM
  ) {
    return null;
  }

  const maxCoord = 2 ** z;
  if (x < 0 || x >= maxCoord || y < 0 || y >= maxCoord) {
    return null;
  }

  return { z, x, y };
}

function toDocs(snap: FirestoreFeatureSnapshotLike | null | undefined): FirestoreFeatureDocLike[] {
  if (!snap) return [];
  if (Array.isArray(snap.docs)) return snap.docs;
  const collected: FirestoreFeatureDocLike[] = [];
  snap.forEach?.((doc) => collected.push(doc));
  return collected;
}

/**
 * Reconstruct a GeoJSON Feature from an `imported_geojson/{layerId}/features`
 * document, supporting both wrapped `{ feature }` docs (server CSV/GIS imports)
 * and direct `{ type, geometry, properties }` docs (client GeoJSON imports),
 * matching `src/hooks/useImportedGeoJsonLayers.ts`.
 */
export function reconstructImportedTileFeature(
  docId: string,
  rawData: Record<string, unknown> | undefined,
): GeoJSON.Feature | null {
  if (!rawData || typeof rawData !== 'object') return null;

  const rawFeature = rawData.feature;
  const source =
    rawFeature && typeof rawFeature === 'object'
      ? (rawFeature as Record<string, unknown>)
      : rawData;

  const geometry = source.geometry as GeoJSON.Geometry | null | undefined;
  if (!geometry || typeof geometry !== 'object' || typeof geometry.type !== 'string') {
    return null;
  }

  const properties =
    source.properties && typeof source.properties === 'object'
      ? (source.properties as GeoJSON.GeoJsonProperties)
      : {};

  const feature: GeoJSON.Feature = {
    type: 'Feature',
    geometry,
    properties,
  };

  if (docId.length > 0) {
    feature.id = docId;
  } else if (typeof source.id === 'string' || typeof source.id === 'number') {
    feature.id = source.id;
  }

  return feature;
}

function hasFeatures(geojson: unknown): geojson is GeoJSON.FeatureCollection {
  if (!geojson || typeof geojson !== 'object') return false;
  const fc = geojson as { type?: unknown; features?: unknown };
  if (fc.type === 'FeatureCollection' && Array.isArray(fc.features)) {
    return fc.features.length > 0;
  }
  return fc.type === 'Feature';
}

export function createLayerTileHandler(deps: LayerTileRouteDeps): RequestHandler {
  const { tileCache } = deps;
  const inFlightBuilds = new Map<string, Promise<TileLoadResult>>();
  const cacheTtlMs = deps.cacheTtlMs ?? TILE_CACHE_TTL_MS;
  const logger = deps.logger ?? console;
  const buildIndex =
    deps.createTileIndex ??
    ((geojson: GeoJSON.FeatureCollection) =>
      new geojsonvt(geojson, { maxZoom: MAX_TILE_ZOOM, indexMaxZoom: 7 }) as unknown as TileIndexLike);

  const loadAndBuildTileIndex = async (
    layerId: string,
    isSuper: boolean,
    callerTenant: string | null,
    cacheKey: string,
  ): Promise<TileLoadResult> => {
    let geojson: unknown = null;
    const db = deps.getDb();

    if (db) {
      try {
        const layerDocRef = db.collection('imported_geojson').doc(layerId);
        const doc = await layerDocRef.get();
        if (doc.exists) {
          const data = doc.data();
          // Tenant ownership check: only the owning tenant (or super_admin)
          // can render an imported layer's vector tiles.
          if (!isSuper && data?.tenantId && data.tenantId !== callerTenant) {
            return { status: 'forbidden' };
          }

          // Primary path: read features from the `features` subcollection
          // written by executeCsvImportJob and persistLayerFeaturesChunked.
          const featuresSnap = await layerDocRef.collection('features').get();
          const subcollectionFeatures: GeoJSON.Feature[] = [];
          for (const fDoc of toDocs(featuresSnap)) {
            const reconstructed = reconstructImportedTileFeature(fDoc.id, fDoc.data());
            if (reconstructed) {
              subcollectionFeatures.push(reconstructed);
            }
          }

          if (subcollectionFeatures.length > 0) {
            geojson = {
              type: 'FeatureCollection',
              features: subcollectionFeatures,
            };
          } else {
            // Legacy parent-document fallbacks
            if (data?.geojson) {
              geojson = data.geojson;
            } else if (Array.isArray(data?.features) && data.features.length > 0) {
              geojson = {
                type: 'FeatureCollection',
                features: data.features,
              };
            }
          }
        }
      } catch (e) {
        logger.warn('[Vector Tiles] Firestore lookup error for imported layer', e);
      }
    }

    // Fallback for Western Cape provincial cadastre & regional farms
    if (
      !geojson &&
      (layerId === 'wcg-provincial-cadastre' ||
        layerId === 'provincial_cadastre' ||
        layerId === 'wcg_cadastre')
    ) {
      geojson = deps.getProvincialCadastreGeoJson?.() ?? null;
    }

    // Fallback for CoCT Urban Development Zone (UDZ) boundaries
    if (!geojson && (layerId === 'cct-udz-boundary' || layerId === 'udz')) {
      geojson = deps.getUdzGeoJson?.() ?? null;
    }

    // Fallback for Topographic Contours
    if (!geojson && layerId === 'contours') {
      geojson = deps.getContoursGeoJson?.() ?? null;
    }

    if (!hasFeatures(geojson)) {
      return { status: 'empty' };
    }

    const tileIndex = buildIndex(geojson);
    setTileCacheEntry(tileCache, cacheKey, tileIndex, cacheTtlMs);
    return { status: 'ok', tileIndex };
  };

  return async (req, res) => {
    const { layerId: layerIdRaw, z: zRaw, x: xRaw, y: yRaw } = req.params as Record<string, string>;

    const layerId = validateLayerId(layerIdRaw);
    if (!layerId) {
      return res.status(400).json({
        error: 'Invalid layer ID',
        code: 'INVALID_LAYER_ID',
      });
    }

    const coords = validateTileCoords(zRaw, xRaw, yRaw);
    if (!coords) {
      return res.status(400).json({
        error: 'Invalid tile coordinates',
        code: 'INVALID_TILE_COORDINATES',
      });
    }

    const { identity } = (req as AuthedRequest).auth;
    const callerTenant = identity.tenantId || null;
    const isSuper = identity.isSuperAdmin;

    // Privilege- and tenant-scoped cache key so super_admin tiles never leak into
    // non-admin buckets and one tenant never renders another tenant's layer tiles.
    const cacheKey = buildLayerTileCacheKey(layerId, isSuper, callerTenant);

    try {
      let tileIndex: TileIndexLike | undefined = tileCache[cacheKey];
      if (!tileIndex) {
        let pending = inFlightBuilds.get(cacheKey);
        if (!pending) {
          pending = loadAndBuildTileIndex(layerId, isSuper, callerTenant, cacheKey).finally(() => {
            inFlightBuilds.delete(cacheKey);
          });
          inFlightBuilds.set(cacheKey, pending);
        }

        const result = await pending;
        if (result.status === 'forbidden') {
          return res.status(403).json({
            error: 'Forbidden: Tenant mismatch for imported layer',
            code: 'TENANT_MISMATCH',
          });
        }
        if (result.status === 'empty') {
          res.setHeader('Cache-Control', 'private, max-age=300');
          return res.status(204).end();
        }
        tileIndex = result.tileIndex;
      }

      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('Content-Type', 'application/x-protobuf');

      const tile = tileIndex.getTile(coords.z, coords.x, coords.y);
      if (!tile) {
        return res.status(204).end();
      }

      const pbfBuffer = encodeSingleLayerPbf(layerId, tile);
      return res.send(pbfBuffer);
    } catch (err) {
      logger.error('Vector Tile Error:', err);
      return res.status(500).send('Tile generation failed');
    }
  };
}
