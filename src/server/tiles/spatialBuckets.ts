/**
 * ============================================================
 * FILE: src/server/tiles/spatialBuckets.ts
 * PURPOSE:
 *   Deterministic Web Mercator spatial-bucket coordinate utilities for
 *   indexing and querying Firestore `property_data` and `erfs` documents
 *   by zoom-13 slippy-map tile buckets.
 *
 * RESPONSIBILITIES:
 *   - Convert EPSG:4326 [lng, lat] coordinates to slippy-map (x, y) tiles
 *   - Reject Null Island [0, 0] and out-of-bounds Web Mercator latitudes
 *   - Map incoming z/x/y vector tile requests to covering z13 bucket keys
 *   - Compute deterministic sorted `spatialBuckets` arrays for points,
 *     polygons, multi-polygons, and GeoJSON geometries
 *   - Provide `withSpatialBuckets` helper for live write and seed paths
 *
 * ARCHITECTURE ROLE:
 *   Shared spatial indexing contract consumed by the property vector tile
 *   service, seed scripts, and the one-time Firestore backfill script.
 *
 * KEY ELEMENTS:
 *   - SPATIAL_BUCKET_ZOOM (13)
 *   - formatSpatialBucketKey
 *   - lonLatToTileXY
 *   - tileToSpatialBucketKeys
 *   - computeDocumentSpatialBuckets
 *   - withSpatialBuckets
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript math; zero runtime dependencies)
 *
 * DATA FLOW:
 *   Input:
 *     EPSG:4326 [lng, lat] pairs, GeoJSON geometries, or Firestore doc shapes
 *   Output:
 *     Deterministic sorted arrays of `z13/{x}/{y}` spatial bucket keys
 *
 * CHANGE NOTES:
 *   - Web Mercator tile Y increases southward: maxLat maps to minY and
 *     minLat maps to maxY when computing polygon bounding-box coverage.
 *   - Uses Math.pow(2, ...) instead of bit shifts to avoid 32-bit overflow
 *     at high zoom levels (z >= 20).
 *
 * AI AGENT NOTES:
 *   - Preserve EPSG:4326 [longitude, latitude] ordering and [0, 0] rejection.
 *   - Never change SPATIAL_BUCKET_ZOOM or key format without re-running
 *     the Firestore backfill script.
 * ============================================================
 */

export const SPATIAL_BUCKET_ZOOM = 13;
export const MAX_MERCATOR_LAT = 85.05112878;
export const MAX_BUCKETS_PER_DOCUMENT = 256;
export const MAX_PARENT_FANOUT_ZOOM_DELTA = 2;
export const TILE_INDEX_STATUS_COLLECTION = 'tile_index_status';

export type TileIndexBackfillStatus = 'in_progress' | 'complete';

export interface TileIndexStatusDocument {
  collection: string;
  status: TileIndexBackfillStatus;
  bucketZoom: number;
  startedAt?: string;
  completedAt?: string;
  updatedAt?: string;
  scanned?: number;
  updated?: number;
  skippedUpToDate?: number;
  skippedNoGeometry?: number;
  batchesCommitted?: number;
}

export interface TileXY {
  x: number;
  y: number;
}

export interface LatLngLike {
  lat?: unknown;
  lng?: unknown;
}

export interface SpatialBucketableDocument {
  coordinates?: unknown;
  geometry?: {
    type?: unknown;
    coordinates?: unknown;
  } | null;
  location?: LatLngLike | null;
  center?: LatLngLike | null;
  spatialBuckets?: unknown;
  [key: string]: unknown;
}

/**
 * Formats a canonical spatial bucket key (e.g. `z13/4515/4922`).
 */
export function formatSpatialBucketKey(z: number, x: number, y: number): string {
  return `z${z}/${x}/${y}`;
}

/**
 * Validates an EPSG:4326 [lng, lat] pair for Web Mercator projection,
 * rejecting non-finite numbers, Null Island [0, 0], and out-of-range coordinates.
 */
export function isValidMercatorLonLat(lng: number, lat: number): boolean {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (Math.abs(lng) < 1e-6 && Math.abs(lat) < 1e-6) return false;
  if (lng < -180 || lng > 180) return false;
  if (lat < -MAX_MERCATOR_LAT || lat > MAX_MERCATOR_LAT) return false;
  return true;
}

/**
 * Projects a validated EPSG:4326 [lng, lat] point to Web Mercator slippy-map
 * tile coordinates at `zoom`. Throws on invalid coordinates or Null Island.
 */
export function lonLatToTileXY(
  lng: number,
  lat: number,
  zoom: number = SPATIAL_BUCKET_ZOOM
): TileXY {
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 22) {
    throw new RangeError(`Invalid tile zoom level: ${zoom}`);
  }
  if (!isValidMercatorLonLat(lng, lat)) {
    throw new RangeError(`Invalid EPSG:4326 coordinate for Web Mercator: [${lng}, ${lat}]`);
  }

  const n = Math.pow(2, zoom);
  const rawX = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const rawY = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );

  return {
    x: Math.min(n - 1, Math.max(0, rawX)),
    y: Math.min(n - 1, Math.max(0, rawY)),
  };
}

/**
 * Maps an incoming vector tile request (z, x, y) to the covering spatial
 * bucket keys at `bucketZoom` (default z13).
 *
 * - For z >= bucketZoom: returns the single parent bucket key.
 * - For bucketZoom - 2 <= z < bucketZoom (z11..z12): returns the 4 or 16 child bucket keys.
 * - For z < bucketZoom - 2 or invalid coordinates: returns [].
 */
export function tileToSpatialBucketKeys(
  z: number,
  x: number,
  y: number,
  bucketZoom: number = SPATIAL_BUCKET_ZOOM
): string[] {
  if (
    !Number.isInteger(z) ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    z < 0 ||
    z > 22 ||
    x < 0 ||
    y < 0
  ) {
    return [];
  }

  const maxCoord = Math.pow(2, z);
  if (x >= maxCoord || y >= maxCoord) {
    return [];
  }

  if (z >= bucketZoom) {
    const factor = Math.pow(2, z - bucketZoom);
    const bx = Math.floor(x / factor);
    const by = Math.floor(y / factor);
    return [formatSpatialBucketKey(bucketZoom, bx, by)];
  }

  const zoomDelta = bucketZoom - z;
  if (zoomDelta > MAX_PARENT_FANOUT_ZOOM_DELTA) {
    return [];
  }

  const factor = Math.pow(2, zoomDelta);
  const startX = x * factor;
  const startY = y * factor;
  const keys: string[] = [];

  for (let bx = startX; bx < startX + factor; bx++) {
    for (let by = startY; by < startY + factor; by++) {
      keys.push(formatSpatialBucketKey(bucketZoom, bx, by));
    }
  }

  return keys;
}

interface Bounds {
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
  hasPoints: boolean;
}

function createEmptyBounds(): Bounds {
  return {
    minLng: Infinity,
    maxLng: -Infinity,
    minLat: Infinity,
    maxLat: -Infinity,
    hasPoints: false,
  };
}

function extendBounds(bounds: Bounds, lng: number, lat: number): void {
  if (!isValidMercatorLonLat(lng, lat)) return;
  if (lng < bounds.minLng) bounds.minLng = lng;
  if (lng > bounds.maxLng) bounds.maxLng = lng;
  if (lat < bounds.minLat) bounds.minLat = lat;
  if (lat > bounds.maxLat) bounds.maxLat = lat;
  bounds.hasPoints = true;
}

function collectNestedCoordinates(node: unknown, bounds: Bounds): void {
  if (!Array.isArray(node) || node.length === 0) return;

  if (typeof node[0] === 'number' && typeof node[1] === 'number') {
    extendBounds(bounds, node[0], node[1]);
    return;
  }

  for (const child of node) {
    collectNestedCoordinates(child, bounds);
  }
}

function collectLatLngObject(point: LatLngLike | null | undefined, bounds: Bounds): void {
  if (!point || typeof point !== 'object') return;
  if (typeof point.lng === 'number' && typeof point.lat === 'number') {
    extendBounds(bounds, point.lng, point.lat);
  }
}

/**
 * Computes the deterministic, deduplicated, sorted list of zoom-13 spatial
 * bucket keys covering a `property_data`, `erfs`, or cadastre document's
 * geometry bounding box.
 */
export function computeDocumentSpatialBuckets(
  doc: SpatialBucketableDocument,
  bucketZoom: number = SPATIAL_BUCKET_ZOOM
): string[] {
  const bounds = createEmptyBounds();

  if (doc.coordinates !== undefined) {
    collectNestedCoordinates(doc.coordinates, bounds);
  }
  if (doc.geometry && typeof doc.geometry === 'object' && doc.geometry.coordinates !== undefined) {
    collectNestedCoordinates(doc.geometry.coordinates, bounds);
  }
  collectLatLngObject(doc.location, bounds);
  collectLatLngObject(doc.center, bounds);

  if (!bounds.hasPoints) {
    return [];
  }

  const nw = lonLatToTileXY(bounds.minLng, bounds.maxLat, bucketZoom);
  const se = lonLatToTileXY(bounds.maxLng, bounds.minLat, bucketZoom);

  const minX = Math.min(nw.x, se.x);
  const maxX = Math.max(nw.x, se.x);
  const minY = Math.min(nw.y, se.y);
  const maxY = Math.max(nw.y, se.y);

  const keys: string[] = [];
  for (let bx = minX; bx <= maxX; bx++) {
    for (let by = minY; by <= maxY; by++) {
      keys.push(formatSpatialBucketKey(bucketZoom, bx, by));
      if (keys.length >= MAX_BUCKETS_PER_DOCUMENT) {
        return keys.sort();
      }
    }
  }

  return keys.sort();
}

/**
 * Returns a shallow copy of a document with its deterministic `spatialBuckets`
 * array populated for Firestore writes and seed scripts.
 */
export function withSpatialBuckets<T extends SpatialBucketableDocument>(
  doc: T,
  bucketZoom: number = SPATIAL_BUCKET_ZOOM
): T & { spatialBuckets: string[] } {
  return {
    ...doc,
    spatialBuckets: computeDocumentSpatialBuckets(doc, bucketZoom),
  };
}
