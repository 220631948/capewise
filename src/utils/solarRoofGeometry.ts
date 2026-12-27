/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/utils/solarRoofGeometry.ts
 * PURPOSE:
 *   Pure client-side geometry helpers for seeding closed EPSG:4326
 *   [longitude, latitude] rooftop polygons from Cape Town parcel
 *   lookup results and simple roof dimension controls, plus roof-area
 *   to PV system capacity (kWp) estimation.
 *
 * RESPONSIBILITIES:
 *   - Normalize parcel centroids and polygons from /api/search and
 *     /api/parcels/detail/:identifier into EPSG:4326 [lng, lat]
 *   - Reject Null Island [0, 0] and out-of-bounds coordinates
 *   - Generate closed rectangular roof polygons from center, width,
 *     length, and orientation degrees
 *   - Parse and format polygon vertex text for advanced coordinate editing
 *   - Estimate recommended PV capacity (kWp) from total roof area (m²)
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility consumed by SitesTab and InsightsTab in /app/solar.
 *
 * KEY ELEMENTS:
 *   - normalizeParcelCoordinate, extractParcelSeed
 *   - buildRoofPolygonFromDimensions, parsePolygonVertices, formatRingToVertexText
 *   - suggestSystemKwpFromRoofArea, deriveSiteDefaults
 *
 * DEPENDENCIES:
 *   - @/types/solar (CAPE_TOWN_BOUNDS, isWithinCapeTownBounds, isNullIslandCoordinate)
 *
 * DATA FLOW:
 *   Input:  Raw parcel lookup record or roof dimensions / vertex text
 *   Output: Validated EPSG:4326 closed ring, centroid, or PV sizing defaults
 * ============================================================
 */

import {
  CAPE_TOWN_BOUNDS,
  SOLAR_GEOMETRY_CONSTRAINTS,
  isNullIslandCoordinate,
  isWithinCapeTownBounds,
  type Position2D,
  type SolarSite,
} from '@/types/solar';

export const DEFAULT_CAPE_TOWN_CENTER: Position2D = [18.42425, -33.925];
export const DEFAULT_ROOF_WIDTH_M = 18;
export const DEFAULT_ROOF_LENGTH_M = 22;

const METERS_PER_DEG_LAT = 111_320;

export interface ParcelLookupHit {
  id: string;
  objectId?: number;
  name: string;
  address: string;
  erfNumber: string;
  suburb?: string;
  center: Position2D | null;
  geometryRing?: Position2D[];
  isDemo?: boolean;
}

/**
 * Normalizes a coordinate candidate into EPSG:4326 [longitude, latitude] within Cape Town bounds.
 * Explicitly rejects Null Island [0, 0] and handles legacy [lat, lng] fixture pairs when unambiguous.
 */
export function normalizeParcelCoordinate(raw: unknown): Position2D | null {
  let first: number;
  let second: number;

  if (Array.isArray(raw) && raw.length >= 2) {
    first = Number(raw[0]);
    second = Number(raw[1]);
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const lngVal = obj.lng ?? obj.lon ?? obj.longitude ?? obj.x;
    const latVal = obj.lat ?? obj.latitude ?? obj.y;
    if (lngVal === undefined || latVal === undefined) return null;
    first = Number(lngVal);
    second = Number(latVal);
  } else {
    return null;
  }

  if (!Number.isFinite(first) || !Number.isFinite(second)) return null;
  const direct: Position2D = [first, second];
  if (isNullIslandCoordinate(direct)) return null;
  if (isWithinCapeTownBounds(direct)) {
    return [Number(first.toFixed(6)), Number(second.toFixed(6))];
  }

  // Detect swapped [lat, lng] pairs (e.g., [-33.92, 18.42]) from legacy search fixtures
  const swapped: Position2D = [second, first];
  if (
    !isNullIslandCoordinate(swapped) &&
    first >= CAPE_TOWN_BOUNDS.minLat &&
    first <= CAPE_TOWN_BOUNDS.maxLat &&
    second >= CAPE_TOWN_BOUNDS.minLon &&
    second <= CAPE_TOWN_BOUNDS.maxLon &&
    isWithinCapeTownBounds(swapped)
  ) {
    return [Number(second.toFixed(6)), Number(first.toFixed(6))];
  }

  return null;
}

/**
 * Generates a closed 5-vertex EPSG:4326 [lng, lat] rectangular roof polygon centered at `center`.
 */
export function buildRoofPolygonFromDimensions(
  center: Position2D,
  widthM: number,
  lengthM: number,
  orientationDeg = 0
): Position2D[] {
  const safeWidth = Number.isFinite(widthM) ? Math.max(2.5, Math.min(220, widthM)) : DEFAULT_ROOF_WIDTH_M;
  const safeLength = Number.isFinite(lengthM) ? Math.max(2.5, Math.min(220, lengthM)) : DEFAULT_ROOF_LENGTH_M;
  const safeOrientation = Number.isFinite(orientationDeg) ? orientationDeg : 0;

  const [centerLon, centerLat] = center;
  const rad = (safeOrientation * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos((centerLat * Math.PI) / 180);

  const halfW = safeWidth / 2;
  const halfL = safeLength / 2;
  const localCorners: Array<[number, number]> = [
    [-halfW, halfL],
    [halfW, halfL],
    [halfW, -halfL],
    [-halfW, -halfL],
  ];

  const ring: Position2D[] = localCorners.map(([x, y]) => {
    // Rotate clockwise by orientationDeg around roof center
    const rx = x * cosR + y * sinR;
    const ry = -x * sinR + y * cosR;
    const lon = Number((centerLon + rx / metersPerDegLon).toFixed(6));
    const lat = Number((centerLat + ry / METERS_PER_DEG_LAT).toFixed(6));
    return [lon, lat];
  });

  ring.push([ring[0][0], ring[0][1]]);
  return ring;
}

/**
 * Estimates approximate width and length (in meters) from a closed EPSG:4326 ring.
 */
export function estimateRingDimensionsM(ring: Position2D[]): { widthM: number; lengthM: number; center: Position2D } {
  const distinct = ring.length > 1 ? ring.slice(0, -1) : ring;
  if (distinct.length === 0) {
    return { widthM: DEFAULT_ROOF_WIDTH_M, lengthM: DEFAULT_ROOF_LENGTH_M, center: DEFAULT_CAPE_TOWN_CENTER };
  }

  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let sumLon = 0;
  let sumLat = 0;

  for (const [lon, lat] of distinct) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    sumLon += lon;
    sumLat += lat;
  }

  const centerLon = sumLon / distinct.length;
  const centerLat = sumLat / distinct.length;
  const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos((centerLat * Math.PI) / 180);
  const widthM = Math.max(3, Math.round((maxLon - minLon) * metersPerDegLon * 10) / 10);
  const lengthM = Math.max(3, Math.round((maxLat - minLat) * METERS_PER_DEG_LAT * 10) / 10);

  return {
    widthM: Math.min(220, widthM),
    lengthM: Math.min(220, lengthM),
    center: [Number(centerLon.toFixed(6)), Number(centerLat.toFixed(6))],
  };
}

/**
 * Extracts a valid closed exterior ring in EPSG:4326 from GeoJSON Polygon/MultiPolygon or raw rings.
 */
export function extractValidExteriorRing(rawGeometry: unknown): Position2D[] | undefined {
  let candidateRing: unknown[] | undefined;

  if (Array.isArray(rawGeometry) && Array.isArray(rawGeometry[0])) {
    candidateRing = rawGeometry[0] as unknown[];
  } else if (rawGeometry && typeof rawGeometry === 'object') {
    const geom = rawGeometry as Record<string, unknown>;
    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates) && Array.isArray(geom.coordinates[0])) {
      candidateRing = geom.coordinates[0] as unknown[];
    } else if (
      geom.type === 'MultiPolygon' &&
      Array.isArray(geom.coordinates) &&
      Array.isArray(geom.coordinates[0]) &&
      Array.isArray((geom.coordinates[0] as unknown[])[0])
    ) {
      candidateRing = (geom.coordinates[0] as unknown[][])[0];
    }
  }

  if (!candidateRing || candidateRing.length < 3) return undefined;

  const normalized: Position2D[] = [];
  for (const pt of candidateRing) {
    const coord = normalizeParcelCoordinate(pt);
    if (!coord) return undefined;
    normalized.push(coord);
  }

  const first = normalized[0];
  const last = normalized[normalized.length - 1];
  const isClosed = Math.abs(first[0] - last[0]) <= 1e-7 && Math.abs(first[1] - last[1]) <= 1e-7;
  const closed = isClosed ? normalized : [...normalized, [first[0], first[1]] as Position2D];
  if (closed.length < SOLAR_GEOMETRY_CONSTRAINTS.minVertices) return undefined;

  return closed;
}

/**
 * Normalizes a single search hit from /api/search or /api/parcels/detail/:identifier.
 */
export function normalizeParcelLookupHit(raw: Record<string, unknown>): ParcelLookupHit | null {
  const idRaw = raw.objectId ?? raw.objectID ?? raw.id;
  const id = typeof idRaw === 'number' || typeof idRaw === 'string' ? String(idRaw) : '';
  const numericObjectId = Number(id);
  const objectId =
    Number.isFinite(numericObjectId) && Number.isInteger(numericObjectId) && numericObjectId >= 1 && numericObjectId <= 999_999_999
      ? numericObjectId
      : undefined;

  const erfNumber = typeof raw.erfNumber === 'string' ? raw.erfNumber.trim() : typeof raw.erfNumber === 'number' ? String(raw.erfNumber) : '';
  let address = '';
  if (typeof raw.address === 'string') {
    address = raw.address.trim();
  } else if (raw.address && typeof raw.address === 'object') {
    const addrObj = raw.address as Record<string, unknown>;
    const street = typeof addrObj.street === 'string' ? addrObj.street.trim() : '';
    const city = typeof addrObj.city === 'string' ? addrObj.city.trim() : '';
    address = [street, city].filter(Boolean).join(', ');
  } else if (typeof raw.formattedAddress === 'string') {
    address = raw.formattedAddress.trim();
  }

  const name =
    (typeof raw.name === 'string' && raw.name.trim()) ||
    address ||
    (erfNumber ? `ERF ${erfNumber}` : '');

  if (!name && !erfNumber) return null;

  const geometryRing = extractValidExteriorRing(raw.geometry ?? raw.coordinates);
  let center = normalizeParcelCoordinate(raw.center);
  if (!center && raw.lng !== undefined && raw.lat !== undefined) {
    center = normalizeParcelCoordinate([raw.lng, raw.lat]);
  }
  if (!center && geometryRing) {
    center = estimateRingDimensionsM(geometryRing).center;
  }

  const suburb = typeof raw.suburb === 'string' ? raw.suburb.trim() : typeof raw.allotmentArea === 'string' ? raw.allotmentArea.trim() : undefined;

  const hit: ParcelLookupHit = {
    id: id || `${erfNumber || name}`,
    name,
    address: address || name,
    erfNumber: erfNumber ? (erfNumber.toUpperCase().startsWith('ERF') ? erfNumber : `ERF ${erfNumber}`) : '',
    center,
  };
  if (objectId !== undefined) hit.objectId = objectId;
  if (suburb) hit.suburb = suburb;
  if (geometryRing) hit.geometryRing = geometryRing;
  if (raw.isDemo === true) hit.isDemo = true;
  return hit;
}

/**
 * Formats a closed or open ring into newline-delimited "longitude, latitude" text.
 */
export function formatRingToVertexText(ring: Position2D[]): string {
  return ring.map(([lon, lat]) => `${lon.toFixed(6)}, ${lat.toFixed(6)}`).join('\n');
}

/**
 * Parses newline-delimited "longitude, latitude" text into a closed EPSG:4326 ring and centroid.
 * Explicitly rejects Null Island [0, 0] and coordinates outside Cape Town bounds.
 */
export function parsePolygonVertices(raw: string): { ring?: Position2D[]; center?: Position2D; error?: string } {
  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 3) {
    return { error: 'Enter at least 3 vertices (one "longitude, latitude" pair per line).' };
  }

  const points: Position2D[] = [];
  for (let i = 0; i < lines.length; i++) {
    const parts = lines[i].split(/[,\s]+/).filter(Boolean);
    if (parts.length !== 2) {
      return { error: `Line ${i + 1} must contain a longitude and latitude pair (e.g. 18.4241, -33.9249).` };
    }
    const lon = Number(parts[0]);
    const lat = Number(parts[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      return { error: `Line ${i + 1} contains non-numeric coordinates.` };
    }
    const coord: Position2D = [lon, lat];
    if (isNullIslandCoordinate(coord)) {
      return { error: `Vertex ${i + 1} [0, 0] (Null Island) is rejected. Use Cape Town EPSG:4326 coordinates.` };
    }
    if (!isWithinCapeTownBounds(coord)) {
      return {
        error: `Vertex ${i + 1} [${lon}, ${lat}] is outside Cape Town bounds (-34.5 to -33.5 lat, 18.2 to 19.2 lon).`,
      };
    }
    points.push(coord);
  }

  const first = points[0];
  const last = points[points.length - 1];
  const isClosed = Math.abs(first[0] - last[0]) <= 1e-7 && Math.abs(first[1] - last[1]) <= 1e-7;
  const closedRing: Position2D[] = isClosed ? points : [...points, [first[0], first[1]]];

  if (closedRing.length < SOLAR_GEOMETRY_CONSTRAINTS.minVertices) {
    return { error: 'Roof polygon must have at least 3 distinct vertices plus ring closure.' };
  }

  const distinct = closedRing.slice(0, -1);
  const avgLon = distinct.reduce((sum, pt) => sum + pt[0], 0) / distinct.length;
  const avgLat = distinct.reduce((sum, pt) => sum + pt[1], 0) / distinct.length;

  return {
    ring: closedRing,
    center: [Number(avgLon.toFixed(6)), Number(avgLat.toFixed(6))],
  };
}

/**
 * Estimates a practical PV system size (kWp) from cumulative roof area (m²).
 * Assumes ~70% usable roof factor and ~200 Wp/m² modern panel density (~0.14 kWp/m²),
 * rounded to the nearest 0.5 kWp (minimum 1.0 kWp).
 */
export function suggestSystemKwpFromRoofArea(totalRoofAreaM2: number): number {
  if (!Number.isFinite(totalRoofAreaM2) || totalRoofAreaM2 <= 0) {
    return 5;
  }
  const rawKwp = totalRoofAreaM2 * 0.14;
  const rounded = Math.round(rawKwp * 2) / 2;
  return Math.max(1, Math.min(5000, rounded));
}

/**
 * Derives Insights pre-fill defaults (systemKwp, tilt, azimuth) from a saved SolarSite.
 */
export function deriveSiteInsightsDefaults(site: SolarSite): {
  systemKwp: number;
  tilt: number;
  azimuth: number;
} {
  const primaryPlane = site.roofCaptures[0];
  const totalArea =
    site.totalRoofAreaM2 > 0
      ? site.totalRoofAreaM2
      : site.roofCaptures.reduce((sum, r) => sum + (r.estimatedAreaM2 || 0), 0);

  return {
    systemKwp: suggestSystemKwpFromRoofArea(totalArea),
    tilt: primaryPlane && Number.isFinite(primaryPlane.pitchDegrees) ? primaryPlane.pitchDegrees : 15,
    azimuth: primaryPlane && Number.isFinite(primaryPlane.azimuthDegrees) ? primaryPlane.azimuthDegrees : 0,
  };
}
