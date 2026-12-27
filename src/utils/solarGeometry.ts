/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/utils/solarGeometry.ts
 * PURPOSE:
 *   Browser- and server-safe EPSG:4326 / UTM Zone 34S (EPSG:32734) roof
 *   polygon validation, topology checking, metric area calculation, parcel
 *   search coordinate normalization, and kWp capacity estimation.
 *
 * RESPONSIBILITIES:
 *   - Project WGS84 [lng, lat] to UTM Zone 34S [easting, northing]
 *   - Compute metric roof polygon area in square meters
 *   - Validate roof rings against Null Island [0, 0], Cape Town bounds,
 *     minimum distinct vertices, ring closure, self-intersections (@turf/kinks),
 *     and statutory area thresholds
 *   - Parse and format accessible coordinate text for keyboard/non-WebGL fallback
 *   - Normalize /api/search parcel hit coordinates into validated [lng, lat]
 *   - Estimate suggested PV system size (kWp) from total roof area (m²)
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility consumed by SolarSiteService (server), SitesTab,
 *   SolarRoofMapEditor, and InsightsTab (client).
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/helpers, @turf/kinks (modular Turf imports)
 *   - src/types/solar.ts, src/utils/coordinateGuards.ts
 * ============================================================
 */

import turfArea from '@turf/area';
import { polygon as turfHelpersPolygon } from '@turf/helpers';
import turfKinks from '@turf/kinks';
import {
  isWithinCapeTownBounds,
  SOLAR_GEOMETRY_CONSTRAINTS,
  type Position2D,
} from '../types/solar.ts';
import {
  isNullIsland,
  NULL_ISLAND_EPSILON_1E4,
} from './coordinateGuards.ts';

export type RoofGeometryValidationCode =
  | 'EMPTY_COORDINATES'
  | 'INSUFFICIENT_VERTICES'
  | 'INVALID_COORDINATES'
  | 'NULL_ISLAND'
  | 'OUT_OF_BOUNDS'
  | 'UNCLOSED_POLYGON'
  | 'SELF_INTERSECTING_POLYGON'
  | 'MIN_AREA_VIOLATION'
  | 'MAX_AREA_VIOLATION';

export interface RoofGeometryValidationResult {
  valid: boolean;
  areaM2?: number;
  center?: Position2D;
  code?: RoofGeometryValidationCode;
  error?: string;
  details?: Record<string, unknown>;
}

/**
 * Forward projects WGS84 [lon, lat] (degrees) to UTM Zone 34S (EPSG:32734) [easting, northing] (meters).
 * Central meridian 21°E, scale factor 0.9996, false easting 500,000m, false northing 10,000,000m.
 */
export function projectWgs84ToUtm34S([lon, lat]: Position2D): [number, number] {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const lambda0 = 21 * (Math.PI / 180);
  const falseEasting = 500000.0;
  const falseNorthing = 10000000.0;

  const phi = lat * (Math.PI / 180);
  const lambda = lon * (Math.PI / 180);
  const e2 = 2 * f - f * f;
  const ePrime2 = e2 / (1 - e2);

  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) * Math.sin(phi));
  const T = Math.tan(phi) * Math.tan(phi);
  const C = ePrime2 * Math.cos(phi) * Math.cos(phi);
  const A = (lambda - lambda0) * Math.cos(phi);

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * phi));

  const x =
    falseEasting +
    k0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ePrime2) * Math.pow(A, 5)) / 120);

  const y =
    falseNorthing +
    k0 *
      (M +
        N *
          Math.tan(phi) *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * ePrime2) * Math.pow(A, 6)) / 720));

  return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
}

/**
 * Calculates planar polygon area in square meters using Shoelace formula on UTM 34S coordinates.
 */
export function calculateUtm34SPlanarArea(ring: Position2D[]): number {
  if (ring.length < 4) return 0;
  const projected = ring.map(projectWgs84ToUtm34S);
  let area = 0;
  for (let i = 0; i < projected.length - 1; i++) {
    const [x1, y1] = projected[i];
    const [x2, y2] = projected[i + 1];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

/**
 * Calculates metric roof area in square meters using UTM Zone 34S or turfArea fallback.
 */
export function calculateRoofAreaM2(coordinates: Position2D[][]): number {
  if (!coordinates || coordinates.length === 0 || !coordinates[0] || coordinates[0].length < 4) {
    return 0;
  }
  const utmArea = calculateUtm34SPlanarArea(coordinates[0]);
  if (utmArea > 0) {
    return Math.round(utmArea * 100) / 100;
  }
  const poly = turfHelpersPolygon(coordinates);
  return Math.round(turfArea(poly) * 100) / 100;
}

/**
 * Computes the average [lng, lat] center of a closed exterior ring.
 */
export function computeRingCenter(ring: Position2D[]): Position2D {
  const distinct = ring.length > 1 ? ring.slice(0, -1) : ring;
  if (distinct.length === 0) return [18.4241, -33.9249];
  const avgLon = distinct.reduce((sum, pt) => sum + pt[0], 0) / distinct.length;
  const avgLat = distinct.reduce((sum, pt) => sum + pt[1], 0) / distinct.length;
  return [Number(avgLon.toFixed(6)), Number(avgLat.toFixed(6))];
}

/**
 * Ensures an exterior ring is closed by appending the first coordinate if needed.
 */
export function ensureClosedRing(ring: Position2D[]): Position2D[] {
  if (ring.length === 0) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  const isClosed =
    Math.abs(first[0] - last[0]) <= 1e-7 && Math.abs(first[1] - last[1]) <= 1e-7;
  return isClosed ? ring : [...ring, [first[0], first[1]]];
}

/**
 * Validates GeoJSON polygon coordinates ([exteriorRing, ...interiorRings]) in EPSG:4326 [lng, lat].
 * Rejects Null Island [0, 0], vertices outside Cape Town bounds, unclosed rings,
 * fewer than 3 distinct vertices, self-intersecting rings (@turf/kinks), and out-of-range areas.
 */
export function validateRoofPolygonCoordinates(
  coordinates: Position2D[][],
): RoofGeometryValidationResult {
  if (!Array.isArray(coordinates) || coordinates.length === 0) {
    return {
      valid: false,
      code: 'EMPTY_COORDINATES',
      error: 'Roof capture must contain at least one linear ring.',
    };
  }

  const exteriorRing = coordinates[0];
  if (!Array.isArray(exteriorRing) || exteriorRing.length < SOLAR_GEOMETRY_CONSTRAINTS.minVertices) {
    return {
      valid: false,
      code: 'INSUFFICIENT_VERTICES',
      error: `Exterior ring must contain at least ${SOLAR_GEOMETRY_CONSTRAINTS.minVertices} coordinates (3 distinct vertices plus closure).`,
    };
  }

  // Check closure before bounds/kinks so unclosed rings report a clear closure error
  const first = exteriorRing[0];
  const last = exteriorRing[exteriorRing.length - 1];
  if (
    !Array.isArray(first) ||
    !Array.isArray(last) ||
    first.length < 2 ||
    last.length < 2 ||
    !Number.isFinite(first[0]) ||
    !Number.isFinite(first[1]) ||
    !Number.isFinite(last[0]) ||
    !Number.isFinite(last[1])
  ) {
    return {
      valid: false,
      code: 'INVALID_COORDINATES',
      error: 'Polygon vertices must be finite [longitude, latitude] coordinate pairs.',
    };
  }

  if (Math.abs(first[0] - last[0]) > 1e-7 || Math.abs(first[1] - last[1]) > 1e-7) {
    return {
      valid: false,
      code: 'UNCLOSED_POLYGON',
      error: 'Roof polygon exterior ring is not closed (first and last coordinate must match).',
    };
  }

  // Count distinct vertices in exterior ring
  const distinctKeys = new Set(
    exteriorRing.slice(0, -1).map((pt) => `${Number(pt[0]).toFixed(7)},${Number(pt[1]).toFixed(7)}`),
  );
  if (distinctKeys.size < 3) {
    return {
      valid: false,
      code: 'INSUFFICIENT_VERTICES',
      error: 'Roof polygon must have at least 3 distinct vertices.',
    };
  }

  // Validate finite numbers, Null Island [0, 0] rejection, and Cape Town bounds
  for (const ring of coordinates) {
    if (!Array.isArray(ring)) {
      return {
        valid: false,
        code: 'INVALID_COORDINATES',
        error: 'Each polygon linear ring must be an array of [longitude, latitude] pairs.',
      };
    }
    for (const pt of ring) {
      if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
        return {
          valid: false,
          code: 'INVALID_COORDINATES',
          error: 'Every vertex must contain finite numeric [longitude, latitude] coordinates.',
        };
      }
      if (isNullIsland(pt[0], pt[1], NULL_ISLAND_EPSILON_1E4)) {
        return {
          valid: false,
          code: 'NULL_ISLAND',
          error: 'Null Island [0, 0] coordinates are not allowed. Place vertices within Cape Town.',
        };
      }
      if (!isWithinCapeTownBounds(pt)) {
        return {
          valid: false,
          code: 'OUT_OF_BOUNDS',
          error: `Coordinate [${pt[0]}, ${pt[1]}] is outside City of Cape Town spatial bounds (-34.5 to -33.5 lat, 18.2 to 19.2 lon).`,
        };
      }
    }
  }

  // Self-intersection check via @turf/kinks
  try {
    const poly = turfHelpersPolygon(coordinates);
    const kinks = turfKinks(poly);
    if (kinks.features.length > 0) {
      return {
        valid: false,
        code: 'SELF_INTERSECTING_POLYGON',
        error: 'Roof polygon edges cross each other (self-intersecting ring). Drag vertices to remove the crossover.',
        details: { intersectionCount: kinks.features.length },
      };
    }
  } catch {
    return {
      valid: false,
      code: 'INVALID_COORDINATES',
      error: 'Unable to validate roof polygon topology. Check vertex ordering and ring closure.',
    };
  }

  const areaM2 = calculateRoofAreaM2(coordinates);
  if (areaM2 < SOLAR_GEOMETRY_CONSTRAINTS.minAreaM2) {
    return {
      valid: false,
      code: 'MIN_AREA_VIOLATION',
      error: `Roof area (${areaM2} m²) is below the required minimum of ${SOLAR_GEOMETRY_CONSTRAINTS.minAreaM2} m².`,
      details: { areaM2, minRequired: SOLAR_GEOMETRY_CONSTRAINTS.minAreaM2 },
    };
  }
  if (areaM2 > SOLAR_GEOMETRY_CONSTRAINTS.maxAreaM2) {
    return {
      valid: false,
      code: 'MAX_AREA_VIOLATION',
      error: `Roof area (${areaM2} m²) exceeds the maximum allowed area of ${SOLAR_GEOMETRY_CONSTRAINTS.maxAreaM2.toLocaleString()} m².`,
      details: { areaM2, maxAllowed: SOLAR_GEOMETRY_CONSTRAINTS.maxAreaM2 },
    };
  }

  return {
    valid: true,
    areaM2,
    center: computeRingCenter(exteriorRing),
  };
}

/**
 * Parses multiline "longitude, latitude" coordinate text (accessible fallback)
 * and runs full EPSG:4326 + Null Island + Cape Town bounds + @turf/kinks + area validation.
 */
export function parsePolygonVerticesText(raw: string): {
  ring?: Position2D[];
  center?: Position2D;
  areaM2?: number;
  error?: string;
} {
  const lines = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 3) {
    return { error: 'Enter at least 3 distinct vertices (one "longitude, latitude" pair per line).' };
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
    if (isNullIsland(lon, lat, NULL_ISLAND_EPSILON_1E4)) {
      return { error: `Line ${i + 1} is Null Island [0, 0], which is rejected. Use Cape Town coordinates.` };
    }
    const coord: Position2D = [lon, lat];
    if (!isWithinCapeTownBounds(coord)) {
      return {
        error: `Vertex ${i + 1} [${lon}, ${lat}] is outside Cape Town bounds (-34.5 to -33.5 lat, 18.2 to 19.2 lon).`,
      };
    }
    points.push(coord);
  }

  const closedRing = ensureClosedRing(points);
  const validation = validateRoofPolygonCoordinates([closedRing]);
  if (!validation.valid) {
    return { error: validation.error };
  }

  return {
    ring: closedRing,
    center: validation.center,
    areaM2: validation.areaM2,
  };
}

/**
 * Formats an exterior ring into multiline "longitude, latitude" text (omitting duplicate closure point).
 */
export function formatPolygonRingText(ring: Position2D[]): string {
  if (!Array.isArray(ring) || ring.length === 0) return '';
  const first = ring[0];
  const last = ring[ring.length - 1];
  const isClosed =
    ring.length > 1 &&
    Math.abs(first[0] - last[0]) <= 1e-7 &&
    Math.abs(first[1] - last[1]) <= 1e-7;
  const vertices = isClosed ? ring.slice(0, -1) : ring;
  return vertices.map((pt) => `${pt[0].toFixed(6)}, ${pt[1].toFixed(6)}`).join('\n');
}

/**
 * Normalizes a search hit from /api/search into a validated Cape Town [lng, lat] tuple.
 * Handles both [lng, lat], legacy [lat, lng] fixtures (Cape Town lat ~ -33.9, lon ~ 18.4),
 * and { lat, lng } / _geoloc objects.
 */
export function normalizeSearchHitLngLat(hit: Record<string, unknown>): Position2D | null {
  const candidates: Array<[number, number]> = [];

  if (Array.isArray(hit.center) && hit.center.length >= 2) {
    const a = Number(hit.center[0]);
    const b = Number(hit.center[1]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      candidates.push([a, b], [b, a]);
    }
  }

  const geoloc = hit._geoloc as Record<string, unknown> | undefined;
  if (geoloc && typeof geoloc === 'object') {
    const lng = Number(geoloc.lng ?? geoloc.lon);
    const lat = Number(geoloc.lat);
    if (Number.isFinite(lng) && Number.isFinite(lat)) {
      candidates.push([lng, lat]);
    }
  }

  if (hit.lng !== undefined && hit.lat !== undefined) {
    const lng = Number(hit.lng);
    const lat = Number(hit.lat);
    if (Number.isFinite(lng) && Number.isFinite(lat)) {
      candidates.push([lng, lat]);
    }
  }

  for (const [lng, lat] of candidates) {
    if (!isNullIsland(lng, lat, NULL_ISLAND_EPSILON_1E4) && isWithinCapeTownBounds([lng, lat])) {
      return [lng, lat];
    }
  }

  return null;
}

/**
 * Estimates suggested PV system capacity (kWp) from total roof area (m²).
 * Uses a conservative 0.15 kWp/m² usable rooftop packing factor (accounting for
 * setbacks, walkways, and ~20% panel efficiency), rounded to 0.5 kWp increments.
 */
export function estimateSuggestedKwpFromRoofArea(totalRoofAreaM2: number): number {
  if (!Number.isFinite(totalRoofAreaM2) || totalRoofAreaM2 <= 0) {
    return 5;
  }
  const rawKwp = totalRoofAreaM2 * 0.15;
  const rounded = Math.round(rawKwp * 2) / 2;
  return Math.max(0.5, Math.min(2000, rounded));
}
