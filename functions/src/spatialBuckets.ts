/**
 * ============================================================
 * FILE: functions/src/spatialBuckets.ts
 * PURPOSE:
 *   CommonJS-compatible Web Mercator spatial-bucket coordinate utilities for
 *   Cloud Functions triggers maintaining `spatialBuckets` on `erfs` and
 *   `property_data` documents.
 *
 * RESPONSIBILITIES:
 *   - Convert EPSG:4326 [lng, lat] coordinates to slippy-map (x, y) tiles
 *   - Reject Null Island [0, 0] and out-of-bounds Web Mercator latitudes
 *   - Compute deterministic sorted zoom-13 `spatialBuckets` arrays matching
 *     `src/server/tiles/spatialBuckets.ts`
 *   - Compare existing vs computed `spatialBuckets` arrays for trigger
 *     idempotency
 *
 * ARCHITECTURE ROLE:
 *   Package-local spatial bucket helper compiled by `functions/tsconfig.json`
 *   (CommonJS) so Cloud Functions remain self-contained without breaking ESM
 *   imports in `src/server/tiles/spatialBuckets.ts`.
 *
 * KEY ELEMENTS:
 *   - SPATIAL_BUCKET_ZOOM (13)
 *   - formatSpatialBucketKey
 *   - isValidMercatorLonLat
 *   - lonLatToTileXY
 *   - computeDocumentSpatialBuckets
 *   - spatialBucketsEqual
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript math; zero runtime dependencies)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore `erfs` or `property_data` document payloads with EPSG:4326
 *     coordinates, GeoJSON geometry, `location`, or `center`
 *   Output:
 *     Deterministic sorted arrays of `z13/{x}/{y}` spatial bucket keys
 *
 * CHANGE NOTES:
 *   - Mirrors `src/server/tiles/spatialBuckets.ts` exactly; parity is enforced
 *     by unit tests in `src/server/tiles/propertyTileService.test.ts`.
 *
 * AI AGENT NOTES:
 *   - Preserve EPSG:4326 [longitude, latitude] ordering and [0, 0] rejection.
 *   - Keep logic in sync with `src/server/tiles/spatialBuckets.ts`.
 * ============================================================
 */

export const SPATIAL_BUCKET_ZOOM = 13;
export const MAX_MERCATOR_LAT = 85.05112878;
export const MAX_BUCKETS_PER_DOCUMENT = 256;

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
 * bucket keys covering a `property_data` or `erfs` document's geometry
 * bounding box.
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
 * Returns true when an existing `spatialBuckets` field value is already an
 * exact element-for-element match for the newly computed sorted bucket array.
 */
export function spatialBucketsEqual(existing: unknown, computed: readonly string[]): boolean {
  if (!Array.isArray(existing) || existing.length !== computed.length) {
    return false;
  }
  for (let i = 0; i < computed.length; i++) {
    if (existing[i] !== computed[i]) {
      return false;
    }
  }
  return true;
}
