/**
 * ============================================================
 * FILE: functions/src/spatialMonitoringGeometry.ts
 * PURPOSE:
 *   Self-contained EPSG:4326 [longitude, latitude] coordinate validation,
 *   Area of Interest (AOI) validation, and spatial intersection helpers
 *   for scheduled Cloud Function spatial monitoring agents.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 coordinates and reject non-finite, out-of-bounds,
 *     and Null-Island [0, 0] inputs (matching src/utils/coordinateGuards.ts)
 *   - Validate polygon and radius AOI definitions before persistence or query
 *   - Convert polygon or radius AOIs into ArcGIS FeatureServer EPSG:4326
 *     polygon geometry JSON
 *   - Evaluate EPSG:4326 spatial intersection for points, lines, polygons,
 *     and multi-geometries against polygon and radius AOIs
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency spatial utility inside functions/src/ so functions/tsconfig.json
 *   remains self-contained without cross-root imports from src/.
 *
 * KEY ELEMENTS:
 *   - SpatialAoi, PolygonSpatialAoi, RadiusSpatialAoi, MonitoredRegister, MonitoringCadence
 *   - isValidLngLat, validateSpatialAoi, aoiToEsriPolygonGeometry, aoiToSpatialBuckets
 *   - haversineMeters, isPointInPolygon, geometryIntersectsAoi
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / ES2022)
 *
 * DATA FLOW:
 *   Input:
 *     Raw AOI definitions and GeoJSON or ArcGIS JSON feature geometries in EPSG:4326
 *   Output:
 *     Validation verdicts, normalized Esri polygon payloads, zoom-13 spatial
 *     bucket keys (`z13/{x}/{y}`), and boolean spatial intersection results
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Extended canonical SpatialAoi to support bounding boxes
 *     (`type: 'bbox'`), added canonical MonitoredRegister normalization
 *     (mapping legacy `zoning` -> `coct_property_zoning`), and added
 *     `aoiToEsriQueryGeometry` supporting esriGeometryEnvelope for bbox
 *     and esriGeometryPolygon for radius/polygon.
 *   - 2026-12-30: Added `aoiToSpatialBuckets` matching `src/server/tiles/spatialBuckets.ts`
 *     (`z13/{x}/{y}`) for indexed `erfs` queries (supporting bbox, polygon, and radius AOIs).
 *   - 2026-12-29: Initial self-contained EPSG:4326 spatial monitoring geometry module.
 *
 * AI AGENT NOTES:
 *   - Always enforce [lng, lat] axis order and reject [0, 0] Null Island.
 *   - Keep this module free of cross-root imports from src/.
 * ============================================================
 */

export const NULL_ISLAND_EPSILON = 1e-4;
export const MAX_RADIUS_METERS = 50_000;
export const SPATIAL_BUCKET_ZOOM = 13;
export const MAX_MERCATOR_LAT = 85.05112878;
export const MAX_AOI_SPATIAL_BUCKETS = 256;
const EARTH_RADIUS_METERS = 6_371_008.8;
const RADIUS_POLYGON_SIDES = 32;

export type MonitoredRegister =
  | 'building_plans'
  | 'hpoz_gazette'
  | 'coct_property_zoning'
  | 'erf_valuations';

export const CANONICAL_MONITORED_REGISTERS: readonly MonitoredRegister[] = [
  'building_plans',
  'hpoz_gazette',
  'coct_property_zoning',
  'erf_valuations',
] as const;

const CANONICAL_REGISTER_SET = new Set<string>(CANONICAL_MONITORED_REGISTERS);

export function normalizeMonitoredRegister(raw: unknown): MonitoredRegister | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === 'zoning') {
    return 'coct_property_zoning';
  }
  if (CANONICAL_REGISTER_SET.has(trimmed)) {
    return trimmed as MonitoredRegister;
  }
  return null;
}

export function normalizeMonitoredRegisters(
  raw: unknown,
  fallback: readonly MonitoredRegister[] = []
): MonitoredRegister[] {
  if (!Array.isArray(raw)) {
    return [...fallback];
  }
  const seen = new Set<MonitoredRegister>();
  for (const item of raw) {
    const normalized = normalizeMonitoredRegister(item);
    if (normalized) {
      seen.add(normalized);
    }
  }
  return seen.size > 0 ? Array.from(seen) : [...fallback];
}

export type MonitoringCadence = 'daily' | 'weekly' | 'paused';

export type Wgs84Bbox = [number, number, number, number];

export interface BboxSpatialAoi {
  type: 'bbox';
  /** EPSG:4326 [minLng, minLat, maxLng, maxLat] */
  bbox: Wgs84Bbox;
}

export interface PolygonSpatialAoi {
  type: 'polygon';
  /** EPSG:4326 [lng, lat] rings (exterior ring + optional holes) */
  rings: Array<Array<[number, number]>>;
}

export interface RadiusSpatialAoi {
  type: 'radius';
  /** EPSG:4326 [lng, lat] center point */
  center: [number, number];
  /** Radius in meters (> 0 and <= 50,000) */
  radiusMeters: number;
}

export type SpatialAoi = BboxSpatialAoi | PolygonSpatialAoi | RadiusSpatialAoi;

export interface AoiValidationResult {
  valid: boolean;
  error?: string;
  normalized?: SpatialAoi;
}

export function isValidLongitude(lng: unknown): lng is number {
  return typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

export function isValidLatitude(lat: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90;
}

export function isNullIsland(lng: number, lat: number, tolerance = NULL_ISLAND_EPSILON): boolean {
  if (tolerance <= 0) {
    return lng === 0 && lat === 0;
  }
  return Math.abs(lng) < tolerance && Math.abs(lat) < tolerance;
}

export function isValidLngLat(
  lng: unknown,
  lat: unknown,
  tolerance = NULL_ISLAND_EPSILON
): boolean {
  if (!isValidLongitude(lng) || !isValidLatitude(lat)) {
    return false;
  }
  return !isNullIsland(lng, lat, tolerance);
}

export function extractValidLngLat(
  input: unknown,
  tolerance = NULL_ISLAND_EPSILON
): [number, number] | null {
  let lng: number | null = null;
  let lat: number | null = null;

  if (Array.isArray(input) && input.length >= 2) {
    lng = typeof input[0] === 'number' ? input[0] : Number(input[0]);
    lat = typeof input[1] === 'number' ? input[1] : Number(input[1]);
  } else if (typeof input === 'object' && input !== null) {
    const obj = input as Record<string, unknown>;
    if ('lng' in obj && 'lat' in obj) {
      lng = typeof obj.lng === 'number' ? obj.lng : Number(obj.lng);
      lat = typeof obj.lat === 'number' ? obj.lat : Number(obj.lat);
    } else if ('longitude' in obj && 'latitude' in obj) {
      lng = typeof obj.longitude === 'number' ? obj.longitude : Number(obj.longitude);
      lat = typeof obj.latitude === 'number' ? obj.latitude : Number(obj.latitude);
    } else if ('x' in obj && 'y' in obj) {
      lng = typeof obj.x === 'number' ? obj.x : Number(obj.x);
      lat = typeof obj.y === 'number' ? obj.y : Number(obj.y);
    }
  }

  if (lng === null || lat === null || !isValidLngLat(lng, lat, tolerance)) {
    return null;
  }
  return [lng, lat];
}

function closeRing(ring: Array<[number, number]>): Array<[number, number]> {
  if (ring.length === 0) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) {
    return ring;
  }
  return [...ring, [first[0], first[1]]];
}

export function validateBboxTuple(
  input: unknown,
  tolerance = NULL_ISLAND_EPSILON
): { valid: true; bbox: Wgs84Bbox } | { valid: false; error: string } {
  if (!Array.isArray(input) || input.length !== 4) {
    return {
      valid: false,
      error: 'Bounding box must be a 4-element [minLng, minLat, maxLng, maxLat] tuple.',
    };
  }
  const minLng = Number(input[0]);
  const minLat = Number(input[1]);
  const maxLng = Number(input[2]);
  const maxLat = Number(input[3]);
  if (
    typeof input[0] === 'boolean' ||
    typeof input[1] === 'boolean' ||
    typeof input[2] === 'boolean' ||
    typeof input[3] === 'boolean' ||
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat)
  ) {
    return {
      valid: false,
      error: 'Bounding box coordinates must be finite numeric values.',
    };
  }
  if (
    !isValidLongitude(minLng) ||
    !isValidLatitude(minLat) ||
    !isValidLongitude(maxLng) ||
    !isValidLatitude(maxLat)
  ) {
    return {
      valid: false,
      error: 'Bounding box coordinates must be within EPSG:4326 bounds (lng [-180, 180], lat [-90, 90]).',
    };
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    return {
      valid: false,
      error: 'Bounding box must have minLng < maxLng and minLat < maxLat.',
    };
  }
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (
    isNullIsland(minLng, minLat, tolerance) ||
    isNullIsland(maxLng, maxLat, tolerance) ||
    isNullIsland(centerLng, centerLat, tolerance)
  ) {
    return {
      valid: false,
      error: 'Null-Island bounding box rejected.',
    };
  }
  return {
    valid: true,
    bbox: [minLng, minLat, maxLng, maxLat],
  };
}

export function validateSpatialAoi(input: unknown): AoiValidationResult {
  if (!input || typeof input !== 'object') {
    return { valid: false, error: 'Spatial AOI must be a valid bbox, polygon, or radius object.' };
  }

  const candidate = input as Record<string, unknown>;

  if (candidate.type === 'bbox') {
    const bboxCheck = validateBboxTuple(candidate.bbox);
    if (bboxCheck.valid === false) {
      return { valid: false, error: bboxCheck.error };
    }
    return {
      valid: true,
      normalized: {
        type: 'bbox',
        bbox: bboxCheck.bbox,
      },
    };
  }

  if (candidate.type === 'radius') {
    if (!Array.isArray(candidate.center) || candidate.center.length < 2) {
      return { valid: false, error: 'Radius AOI requires a [lng, lat] center coordinate.' };
    }
    const lng = Number(candidate.center[0]);
    const lat = Number(candidate.center[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return { valid: false, error: 'Radius AOI center must contain finite coordinates.' };
    }
    if (!isValidLongitude(lng) || !isValidLatitude(lat)) {
      return {
        valid: false,
        error: `Radius AOI center out of EPSG:4326 bounds: [${lng}, ${lat}].`,
      };
    }
    if (isNullIsland(lng, lat)) {
      return {
        valid: false,
        error: 'Radius AOI center cannot be on Null Island [0, 0].',
      };
    }
    const radiusMeters = Number(candidate.radiusMeters);
    if (!Number.isFinite(radiusMeters) || radiusMeters <= 0 || radiusMeters > MAX_RADIUS_METERS) {
      return {
        valid: false,
        error: `Radius AOI must be a finite distance between 1 and ${MAX_RADIUS_METERS} meters.`,
      };
    }
    return {
      valid: true,
      normalized: {
        type: 'radius',
        center: [lng, lat],
        radiusMeters,
      },
    };
  }

  if (candidate.type === 'polygon') {
    if (!Array.isArray(candidate.rings) || candidate.rings.length === 0) {
      return { valid: false, error: 'Polygon AOI must include at least one coordinate ring.' };
    }
    const normalizedRings: Array<Array<[number, number]>> = [];
    for (let r = 0; r < candidate.rings.length; r += 1) {
      const rawRing = candidate.rings[r];
      if (!Array.isArray(rawRing) || rawRing.length < 3) {
        return {
          valid: false,
          error: `Polygon ring ${r} must contain at least 3 [lng, lat] vertices.`,
        };
      }
      const parsedRing: Array<[number, number]> = [];
      for (const rawCoord of rawRing) {
        if (!Array.isArray(rawCoord) || rawCoord.length < 2) {
          return {
            valid: false,
            error: 'Each polygon vertex must be a [lng, lat] coordinate pair.',
          };
        }
        const lng = Number(rawCoord[0]);
        const lat = Number(rawCoord[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          return { valid: false, error: 'Polygon AOI contains non-finite coordinates.' };
        }
        if (!isValidLongitude(lng) || !isValidLatitude(lat)) {
          return {
            valid: false,
            error: `Polygon AOI vertex out of EPSG:4326 bounds: [${lng}, ${lat}].`,
          };
        }
        if (isNullIsland(lng, lat)) {
          return {
            valid: false,
            error: 'Polygon AOI cannot contain Null Island [0, 0] coordinates.',
          };
        }
        parsedRing.push([lng, lat]);
      }

      const distinctKeys = new Set(parsedRing.map(([x, y]) => `${x},${y}`));
      if (distinctKeys.size < 3) {
        return {
          valid: false,
          error: 'Polygon AOI ring must have at least 3 distinct vertices.',
        };
      }
      normalizedRings.push(closeRing(parsedRing));
    }

    return {
      valid: true,
      normalized: {
        type: 'polygon',
        rings: normalizedRings,
      },
    };
  }

  return { valid: false, error: 'Spatial AOI type must be "bbox", "polygon", or "radius".' };
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineMeters(a: [number, number], b: [number, number]): number {
  const [lng1, lat1] = a;
  const [lng2, lat2] = b;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const sinHalfLat = Math.sin(dLat / 2);
  const sinHalfLng = Math.sin(dLng / 2);
  const h =
    sinHalfLat * sinHalfLat +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * sinHalfLng * sinHalfLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function radiusAoiToPolygonRings(aoi: RadiusSpatialAoi): Array<Array<[number, number]>> {
  const [centerLng, centerLat] = aoi.center;
  const latRad = toRadians(centerLat);
  const angularDist = aoi.radiusMeters / EARTH_RADIUS_METERS;
  const ring: Array<[number, number]> = [];

  for (let i = 0; i < RADIUS_POLYGON_SIDES; i += 1) {
    const bearing = (2 * Math.PI * i) / RADIUS_POLYGON_SIDES;
    const destLatRad = Math.asin(
      Math.sin(latRad) * Math.cos(angularDist) +
        Math.cos(latRad) * Math.sin(angularDist) * Math.cos(bearing)
    );
    const destLngRad =
      toRadians(centerLng) +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angularDist) * Math.cos(latRad),
        Math.cos(angularDist) - Math.sin(latRad) * Math.sin(destLatRad)
      );
    const destLng = (destLngRad * 180) / Math.PI;
    const destLat = (destLatRad * 180) / Math.PI;
    ring.push([Number(destLng.toFixed(6)), Number(destLat.toFixed(6))]);
  }
  return [closeRing(ring)];
}

export function bboxToPolygonRings(bbox: Wgs84Bbox): Array<Array<[number, number]>> {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  return [
    [
      [minLng, minLat],
      [maxLng, minLat],
      [maxLng, maxLat],
      [minLng, maxLat],
      [minLng, minLat],
    ],
  ];
}

export function aoiToEsriPolygonGeometry(aoi: SpatialAoi): string {
  const rings =
    aoi.type === 'polygon'
      ? aoi.rings.map(closeRing)
      : aoi.type === 'bbox'
        ? bboxToPolygonRings(aoi.bbox)
        : radiusAoiToPolygonRings(aoi);
  return JSON.stringify({
    rings,
    spatialReference: { wkid: 4326 },
  });
}

export function aoiToEsriQueryGeometry(aoi: SpatialAoi): {
  geometryType: 'esriGeometryEnvelope' | 'esriGeometryPolygon';
  geometry: string;
} {
  if (aoi.type === 'bbox') {
    const [xmin, ymin, xmax, ymax] = aoi.bbox;
    return {
      geometryType: 'esriGeometryEnvelope',
      geometry: JSON.stringify({
        xmin,
        ymin,
        xmax,
        ymax,
        spatialReference: { wkid: 4326 },
      }),
    };
  }
  return {
    geometryType: 'esriGeometryPolygon',
    geometry: aoiToEsriPolygonGeometry(aoi),
  };
}

function isPointOnSegment(
  point: [number, number],
  a: [number, number],
  b: [number, number]
): boolean {
  const [px, py] = point;
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-24) {
    return Math.abs(px - ax) <= 1e-12 && Math.abs(py - ay) <= 1e-12;
  }
  const cross = (py - ay) * dx - (px - ax) * dy;
  if (Math.abs(cross) > 1e-12) return false;
  const dot = (px - ax) * dx + (py - ay) * dy;
  if (dot < -1e-12) return false;
  return dot <= lenSq + 1e-12;
}

export function isPointInRing(point: [number, number], ring: Array<[number, number]>): boolean {
  const closed = closeRing(ring);
  if (closed.length < 4) return false;
  const [x, y] = point;
  let inside = false;

  for (let i = 0; i < closed.length - 1; i += 1) {
    const a = closed[i];
    const b = closed[i + 1];
    const xi = a[0];
    const yi = a[1];
    const xj = b[0];
    const yj = b[1];

    if (isPointOnSegment(point, a, b)) {
      return true;
    }

    const intersects =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

export function isPointInPolygon(
  point: [number, number],
  rings: Array<Array<[number, number]>>
): boolean {
  if (rings.length === 0) return false;
  if (!isPointInRing(point, rings[0])) return false;
  for (let i = 1; i < rings.length; i += 1) {
    if (isPointInRing(point, rings[i])) {
      return false;
    }
  }
  return true;
}

function orientation(p: [number, number], q: [number, number], r: [number, number]): number {
  const val = (q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1]);
  if (Math.abs(val) <= 1e-12) return 0;
  return val > 0 ? 1 : 2;
}

function segmentsIntersect(
  p1: [number, number],
  q1: [number, number],
  p2: [number, number],
  q2: [number, number]
): boolean {
  const o1 = orientation(p1, q1, p2);
  const o2 = orientation(p1, q1, q2);
  const o3 = orientation(p2, q2, p1);
  const o4 = orientation(p2, q2, q1);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && isPointOnSegment(p2, p1, q1)) return true;
  if (o2 === 0 && isPointOnSegment(q2, p1, q1)) return true;
  if (o3 === 0 && isPointOnSegment(p1, p2, q2)) return true;
  if (o4 === 0 && isPointOnSegment(q1, p2, q2)) return true;
  return false;
}

function distancePointToSegmentMeters(
  point: [number, number],
  a: [number, number],
  b: [number, number]
): number {
  const [px, py] = point;
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    return haversineMeters(point, a);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projected: [number, number] = [ax + t * dx, ay + t * dy];
  return haversineMeters(point, projected);
}

function ringsIntersect(
  ringsA: Array<Array<[number, number]>>,
  ringsB: Array<Array<[number, number]>>
): boolean {
  if (ringsA.length === 0 || ringsB.length === 0) return false;
  const outerA = closeRing(ringsA[0]);
  const outerB = closeRing(ringsB[0]);

  for (const pt of outerA) {
    if (isPointInPolygon(pt, ringsB)) return true;
  }
  for (const pt of outerB) {
    if (isPointInPolygon(pt, ringsA)) return true;
  }
  for (let i = 0; i < outerA.length - 1; i += 1) {
    for (let j = 0; j < outerB.length - 1; j += 1) {
      if (segmentsIntersect(outerA[i], outerA[i + 1], outerB[j], outerB[j + 1])) {
        return true;
      }
    }
  }
  return false;
}

export function pointIntersectsAoi(point: [number, number], aoi: SpatialAoi): boolean {
  if (!isValidLngLat(point[0], point[1])) {
    return false;
  }
  if (aoi.type === 'bbox') {
    const [minLng, minLat, maxLng, maxLat] = aoi.bbox;
    return point[0] >= minLng && point[0] <= maxLng && point[1] >= minLat && point[1] <= maxLat;
  }
  if (aoi.type === 'radius') {
    return haversineMeters(point, aoi.center) <= aoi.radiusMeters;
  }
  return isPointInPolygon(point, aoi.rings);
}

function polygonRingsIntersectAoi(
  rings: Array<Array<[number, number]>>,
  aoi: SpatialAoi
): boolean {
  if (rings.length === 0) return false;
  if (aoi.type === 'bbox') {
    return ringsIntersect(rings, bboxToPolygonRings(aoi.bbox));
  }
  if (aoi.type === 'polygon') {
    return ringsIntersect(rings, aoi.rings);
  }
  if (isPointInPolygon(aoi.center, rings)) {
    return true;
  }
  const outer = closeRing(rings[0]);
  for (const vertex of outer) {
    if (haversineMeters(vertex, aoi.center) <= aoi.radiusMeters) {
      return true;
    }
  }
  for (let i = 0; i < outer.length - 1; i += 1) {
    if (distancePointToSegmentMeters(aoi.center, outer[i], outer[i + 1]) <= aoi.radiusMeters) {
      return true;
    }
  }
  return false;
}

function parseRingCoords(rawRing: unknown): Array<[number, number]> | null {
  if (!Array.isArray(rawRing) || rawRing.length < 3) return null;
  const coords: Array<[number, number]> = [];
  for (const item of rawRing) {
    const pt = extractValidLngLat(item);
    if (!pt) return null;
    coords.push(pt);
  }
  return coords;
}

/**
 * Evaluates spatial intersection in EPSG:4326 for GeoJSON or ArcGIS JSON
 * geometry payloads against a validated polygon or radius AOI.
 */
export function geometryIntersectsAoi(geometry: unknown, aoi: SpatialAoi): boolean {
  if (!geometry || typeof geometry !== 'object') {
    return false;
  }
  const geom = geometry as Record<string, unknown>;

  // ArcGIS JSON point { x, y }
  if (typeof geom.x === 'number' && typeof geom.y === 'number') {
    const pt = extractValidLngLat([geom.x, geom.y]);
    return pt ? pointIntersectsAoi(pt, aoi) : false;
  }

  // ArcGIS JSON polygon { rings }
  if (Array.isArray(geom.rings)) {
    const parsedRings = geom.rings
      .map(parseRingCoords)
      .filter((r): r is Array<[number, number]> => r !== null);
    return parsedRings.length > 0 && polygonRingsIntersectAoi(parsedRings, aoi);
  }

  // GeoJSON geometries
  if (geom.type === 'Point') {
    const pt = extractValidLngLat(geom.coordinates);
    return pt ? pointIntersectsAoi(pt, aoi) : false;
  }

  if (geom.type === 'MultiPoint' && Array.isArray(geom.coordinates)) {
    return geom.coordinates.some((coord) => {
      const pt = extractValidLngLat(coord);
      return pt ? pointIntersectsAoi(pt, aoi) : false;
    });
  }

  if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
    const pts = geom.coordinates
      .map((coord) => extractValidLngLat(coord))
      .filter((p): p is [number, number] => p !== null);
    if (pts.length === 0) return false;
    if (pts.some((pt) => pointIntersectsAoi(pt, aoi))) return true;
    if (aoi.type === 'radius') {
      for (let i = 0; i < pts.length - 1; i += 1) {
        if (distancePointToSegmentMeters(aoi.center, pts[i], pts[i + 1]) <= aoi.radiusMeters) {
          return true;
        }
      }
      return false;
    }
    const aoiOuter =
      aoi.type === 'bbox' ? closeRing(bboxToPolygonRings(aoi.bbox)[0]) : closeRing(aoi.rings[0]);
    for (let i = 0; i < pts.length - 1; i += 1) {
      for (let j = 0; j < aoiOuter.length - 1; j += 1) {
        if (segmentsIntersect(pts[i], pts[i + 1], aoiOuter[j], aoiOuter[j + 1])) {
          return true;
        }
      }
    }
    return false;
  }

  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
    const parsedRings = geom.coordinates
      .map(parseRingCoords)
      .filter((r): r is Array<[number, number]> => r !== null);
    return parsedRings.length > 0 && polygonRingsIntersectAoi(parsedRings, aoi);
  }

  if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
    for (const rawPoly of geom.coordinates) {
      if (!Array.isArray(rawPoly)) continue;
      const parsedRings = rawPoly
        .map(parseRingCoords)
        .filter((r): r is Array<[number, number]> => r !== null);
      if (parsedRings.length > 0 && polygonRingsIntersectAoi(parsedRings, aoi)) {
        return true;
      }
    }
    return false;
  }

  return false;
}

/**
 * Formats a canonical Web Mercator spatial bucket key (e.g. `z13/4515/4922`),
 * matching `src/server/tiles/spatialBuckets.ts`.
 */
export function formatSpatialBucketKey(z: number, x: number, y: number): string {
  return `z${z}/${x}/${y}`;
}

/**
 * Projects a validated EPSG:4326 [lng, lat] point to Web Mercator slippy-map
 * tile coordinates at `zoom`. Throws on invalid coordinates or Null Island.
 */
export function lonLatToTileXY(
  lng: number,
  lat: number,
  zoom: number = SPATIAL_BUCKET_ZOOM
): { x: number; y: number } {
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > 22) {
    throw new RangeError(`Invalid tile zoom level: ${zoom}`);
  }
  if (
    !isValidLngLat(lng, lat) ||
    lat < -MAX_MERCATOR_LAT ||
    lat > MAX_MERCATOR_LAT
  ) {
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
 * Computes the deterministic, sorted list of zoom-13 `z13/{x}/{y}` spatial
 * bucket keys covering a validated bbox, polygon, or radius AOI bounding box.
 * Returns `[]` if the AOI exceeds `maxBuckets` or has invalid coordinates.
 */
export function aoiToSpatialBuckets(
  aoi: SpatialAoi,
  bucketZoom: number = SPATIAL_BUCKET_ZOOM,
  maxBuckets: number = MAX_AOI_SPATIAL_BUCKETS
): string[] {
  const rings =
    aoi.type === 'polygon'
      ? aoi.rings
      : aoi.type === 'bbox'
        ? bboxToPolygonRings(aoi.bbox)
        : radiusAoiToPolygonRings(aoi);
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let hasPoints = false;

  for (const ring of rings) {
    for (const [lng, lat] of ring) {
      if (!isValidLngLat(lng, lat) || lat < -MAX_MERCATOR_LAT || lat > MAX_MERCATOR_LAT) {
        continue;
      }
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      hasPoints = true;
    }
  }

  if (!hasPoints) {
    return [];
  }

  const nw = lonLatToTileXY(minLng, maxLat, bucketZoom);
  const se = lonLatToTileXY(maxLng, minLat, bucketZoom);
  const minX = Math.min(nw.x, se.x);
  const maxX = Math.max(nw.x, se.x);
  const minY = Math.min(nw.y, se.y);
  const maxY = Math.max(nw.y, se.y);

  const totalTiles = (maxX - minX + 1) * (maxY - minY + 1);
  if (totalTiles <= 0 || totalTiles > maxBuckets) {
    return [];
  }

  const keys: string[] = [];
  for (let bx = minX; bx <= maxX; bx += 1) {
    for (let by = minY; by <= maxY; by += 1) {
      keys.push(formatSpatialBucketKey(bucketZoom, bx, by));
    }
  }
  return keys.sort();
}
