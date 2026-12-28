/**
 * ============================================================
 * FILE: src/services/SolarShadowService.ts
 * PURPOSE:
 *   Deterministic Southern Hemisphere solar geometry calculator and
 *   ground-plane shadow polygon projector for Cape Town 3D massing envelopes.
 *
 * RESPONSIBILITIES:
 *   - Compute continuous solar declination, altitude, azimuth, and cast
 *     shadow bearing for Cape Town (-33.92, 18.42, SAST UTC+2) on solstice,
 *     equinox, and arbitrary dates/hours
 *   - Enforce WGS84 EPSG:4326 [lng, lat] ordering and reject Null-Island
 *     [0,0] or non-finite coordinates via validateCoordinateTuple
 *   - Project multi-tier 3D massing footprints along the solar shadow vector
 *     using @turf/destination and union overlapping tier shadows using
 *     @turf/union so podium and tower shadows render without double-blending
 *
 * ARCHITECTURE ROLE:
 *   Pure domain spatial service consumed by MapPage.tsx (ground-plane shadow
 *   layer beneath capewise-zoning-envelope-extrusion) and MassingSimulator.tsx
 *   (live solar altitude, azimuth, and shadow length readouts).
 *
 * KEY ELEMENTS:
 *   - CAPE_TOWN_SOLAR_COORDS, SOLAR_DATE_PRESETS
 *   - calculateSolarPosition(options)
 *   - projectTierShadowPolygon(geometry, heightMeters, solarPosition)
 *   - projectMassingShadows(massingCollection, solarOptions)
 *
 * DEPENDENCIES:
 *   - geojson (Feature, FeatureCollection, Polygon, MultiPolygon, Position)
 *   - @turf/destination, @turf/union, @turf/helpers (modular imports only)
 *   - @/services/ZoningEnvelopeMassingService (validateCoordinateTuple, assertValidGeometry)
 *
 * DATA FLOW:
 *   Input: Massing FeatureCollection + date/hour solar parameters
 *   Output: SolarPosition metrics and unified EPSG:4326 shadow FeatureCollection
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for Cape Town solstice & equinox
 *     shadow projection and multi-tier shadow unioning.
 *
 * AI AGENT NOTES:
 *   - Import only per-module @turf/* packages; never import @turf/turf barrel.
 *   - Coordinates must remain strictly EPSG:4326 [lng, lat].
 * ============================================================
 */

import type { Feature, FeatureCollection, Polygon, MultiPolygon, Position } from 'geojson';
import destination from '@turf/destination';
import union from '@turf/union';
import { featureCollection, point, polygon as turfPolygon } from '@turf/helpers';
import {
  assertValidGeometry,
  validateCoordinateTuple,
  type ZoningEnvelopeFeatureProperties,
} from './ZoningEnvelopeMassingService';

// ============================================================================
// CONSTANTS & PRESETS
// ============================================================================

export const CAPE_TOWN_SOLAR_COORDS = {
  latitude: -33.92,
  longitude: 18.42,
  timezoneOffsetHours: 2, // SAST (UTC+2)
} as const;

export type SolarDatePresetId =
  | 'winter-solstice'
  | 'summer-solstice'
  | 'march-equinox'
  | 'september-equinox'
  | 'custom';

export interface SolarDatePreset {
  id: Exclude<SolarDatePresetId, 'custom'>;
  label: string;
  shortLabel: string;
  month: number;
  day: number;
}

export const SOLAR_DATE_PRESETS: readonly SolarDatePreset[] = [
  {
    id: 'winter-solstice',
    label: 'June 21 · Winter Solstice',
    shortLabel: 'Jun 21',
    month: 6,
    day: 21,
  },
  {
    id: 'summer-solstice',
    label: 'Dec 21 · Summer Solstice',
    shortLabel: 'Dec 21',
    month: 12,
    day: 21,
  },
  {
    id: 'march-equinox',
    label: 'Mar 20 · Autumn Equinox',
    shortLabel: 'Mar 20',
    month: 3,
    day: 20,
  },
  {
    id: 'september-equinox',
    label: 'Sep 22 · Spring Equinox',
    shortLabel: 'Sep 22',
    month: 9,
    day: 22,
  },
] as const;

export interface SolarPositionInput {
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // Continuous local solar hour in SAST (e.g. 9.0, 12.0, 15.5)
  latitude?: number;
  longitude?: number;
}

export interface SolarPosition {
  latitude: number;
  longitude: number;
  dayOfYear: number;
  declinationDeg: number;
  altitudeDeg: number;
  azimuthDeg: number; // Degrees clockwise from true North (0 = N, 90 = E, 180 = S, 270 = W)
  shadowBearingDeg: number; // Opposite of sun azimuth: (azimuthDeg + 180) % 360
  shadowDirectionLabel: string; // Compass label (e.g. 'South', 'South-West', 'South-East')
  shadowLengthMultiplier: number; // 1 / tan(altitude) when above horizon, else 0
  isAboveHorizon: boolean;
}

export interface ShadowFeatureProperties {
  id: string;
  solarAltitudeDeg: number;
  solarAzimuthDeg: number;
  shadowBearingDeg: number;
  shadowDirectionLabel: string;
  maxHeightMeters: number;
  maxShadowLengthMeters: number;
  color: string;
  opacity: number;
}

export type ShadowFeature = Feature<Polygon | MultiPolygon, ShadowFeatureProperties>;
export type ShadowFeatureCollection = FeatureCollection<Polygon | MultiPolygon, ShadowFeatureProperties>;

// ============================================================================
// SOLAR GEOMETRY CALCULATOR
// ============================================================================

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MIN_SHADOW_ALTITUDE_DEG = 3;
const MAX_SHADOW_LENGTH_METERS = 600;

/**
 * Computes day of year (1..365) for a standard non-leap calendar year.
 */
export function getDayOfYear(month: number, day: number): number {
  const safeMonth = Math.max(1, Math.min(12, Math.floor(month)));
  const maxDay = DAYS_IN_MONTH[safeMonth - 1] ?? 30;
  const safeDay = Math.max(1, Math.min(maxDay, Math.floor(day)));
  let doy = safeDay;
  for (let i = 0; i < safeMonth - 1; i += 1) {
    doy += DAYS_IN_MONTH[i];
  }
  return doy;
}

/**
 * Computes solar declination in degrees using the Cooper/NOAA harmonic
 * approximation (accurate to < 0.35° on solstices and equinoxes).
 */
export function calculateSolarDeclinationDeg(dayOfYear: number): number {
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1);
  // Spencer (1971) Fourier series for solar declination (radians)
  const decRad =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);
  return decRad * RAD_TO_DEG;
}

/**
 * Maps a bearing in degrees [0, 360) clockwise from North to a readable compass direction.
 */
export function bearingToCompassLabel(bearingDeg: number): string {
  const normalized = ((bearingDeg % 360) + 360) % 360;
  if (normalized >= 337.5 || normalized < 22.5) return 'North';
  if (normalized < 67.5) return 'North-East';
  if (normalized < 112.5) return 'East';
  if (normalized < 157.5) return 'South-East';
  if (normalized < 202.5) return 'South';
  if (normalized < 247.5) return 'South-West';
  if (normalized < 292.5) return 'West';
  return 'North-West';
}

/**
 * Deterministic Southern Hemisphere solar position calculator.
 * Uses Cape Town coordinates (-33.92, 18.42) by default and solar-noon-aligned
 * SAST hours so 12:00 corresponds to solar meridian transit (due North sun,
 * due South shadow at 180°).
 */
export function calculateSolarPosition(input: SolarPositionInput): SolarPosition {
  const latitude = input.latitude ?? CAPE_TOWN_SOLAR_COORDS.latitude;
  const longitude = input.longitude ?? CAPE_TOWN_SOLAR_COORDS.longitude;

  // Enforce EPSG:4326 [lng, lat] and Null-Island rejection
  validateCoordinateTuple([longitude, latitude]);

  const dayOfYear = getDayOfYear(input.month, input.day);
  const declinationDeg = calculateSolarDeclinationDeg(dayOfYear);

  // Hour angle: negative in morning (sun East), 0 at solar noon, positive in afternoon (sun West)
  const hourAngleDeg = (input.hour - 12) * 15;

  const latRad = latitude * DEG_TO_RAD;
  const decRad = declinationDeg * DEG_TO_RAD;
  const haRad = hourAngleDeg * DEG_TO_RAD;

  // Solar altitude angle
  const sinAlt =
    Math.sin(latRad) * Math.sin(decRad) +
    Math.cos(latRad) * Math.cos(decRad) * Math.cos(haRad);
  const clampedSinAlt = Math.max(-1, Math.min(1, sinAlt));
  const altRad = Math.asin(clampedSinAlt);
  const altitudeDeg = altRad * RAD_TO_DEG;

  // Solar azimuth angle clockwise from true North [0, 360)
  const cosAlt = Math.cos(altRad);
  const cosLat = Math.cos(latRad);
  let azimuthDeg = 0;

  if (Math.abs(cosAlt * cosLat) > 1e-9) {
    const cosAz = (Math.sin(decRad) - Math.sin(altRad) * Math.sin(latRad)) / (cosAlt * cosLat);
    const clampedCosAz = Math.max(-1, Math.min(1, cosAz));
    const azBaseDeg = Math.acos(clampedCosAz) * RAD_TO_DEG;
    if (Math.abs(hourAngleDeg) < 1e-6) {
      azimuthDeg = azBaseDeg < 90 ? 0 : 180;
    } else if (hourAngleDeg > 0) {
      azimuthDeg = (360 - azBaseDeg) % 360;
    } else {
      azimuthDeg = azBaseDeg % 360;
    }
  }

  const shadowBearingDeg = (azimuthDeg + 180) % 360;
  const isAboveHorizon = altitudeDeg > 0;
  const shadowLengthMultiplier =
    altitudeDeg >= MIN_SHADOW_ALTITUDE_DEG ? 1 / Math.tan(altRad) : 0;

  return {
    latitude,
    longitude,
    dayOfYear,
    declinationDeg: Math.round(declinationDeg * 100) / 100,
    altitudeDeg: Math.round(altitudeDeg * 100) / 100,
    azimuthDeg: Math.round(azimuthDeg * 100) / 100,
    shadowBearingDeg: Math.round(shadowBearingDeg * 100) / 100,
    shadowDirectionLabel: bearingToCompassLabel(shadowBearingDeg),
    shadowLengthMultiplier: Math.round(shadowLengthMultiplier * 1000) / 1000,
    isAboveHorizon,
  };
}

// ============================================================================
// GROUND-PLANE SHADOW PROJECTION
// ============================================================================

/**
 * 2D cross product of OA and OB vectors in [lng, lat] space.
 */
function cross2D(o: [number, number], a: [number, number], b: [number, number]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/**
 * Computes Andrew's Monotone Chain 2D convex hull as a closed GeoJSON linear ring.
 */
function computeConvexHullRing(points: [number, number][]): [number, number][] | null {
  if (points.length < 3) return null;

  const sorted = [...points].sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));

  const lower: [number, number][] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: [number, number][] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  if (hull.length < 3) return null;

  return [...hull, [hull[0][0], hull[0][1]]];
}

/**
 * Checks whether a closed ring (last point == first point) is convex.
 */
function isRingConvex(ring: Position[]): boolean {
  const n = ring.length - 1;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i += 1) {
    const p0: [number, number] = [ring[i][0], ring[i][1]];
    const p1: [number, number] = [ring[(i + 1) % n][0], ring[(i + 1) % n][1]];
    const p2: [number, number] = [ring[(i + 2) % n][0], ring[(i + 2) % n][1]];
    const c = cross2D(p0, p1, p2);
    if (Math.abs(c) > 1e-12) {
      const currentSign = c > 0 ? 1 : -1;
      if (sign === 0) {
        sign = currentSign;
      } else if (sign !== currentSign) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Projects a single outer ring vertically extruded to heightMeters onto the
 * ground plane along the solar shadow vector.
 */
function projectRingShadow(
  ring: Position[],
  shadowLengthMeters: number,
  shadowBearingDeg: number
): Feature<Polygon | MultiPolygon> | null {
  if (ring.length < 4 || shadowLengthMeters <= 0) return null;

  const distanceKm = Math.min(shadowLengthMeters, MAX_SHADOW_LENGTH_METERS) / 1000;
  const basePoints: [number, number][] = [];
  const shiftedPoints: [number, number][] = [];

  const uniqueCount = ring.length - 1;
  for (let i = 0; i < uniqueCount; i += 1) {
    const coord: [number, number] = [ring[i][0], ring[i][1]];
    basePoints.push(coord);
    const dest = destination(point(coord), distanceKm, shadowBearingDeg, { units: 'kilometers' });
    const [destLng, destLat] = dest.geometry.coordinates;
    shiftedPoints.push([destLng, destLat]);
  }

  // For convex footprints, the cast shadow of a vertical prism is exactly
  // the convex hull of (base vertices U shifted roof vertices).
  if (isRingConvex(ring)) {
    const hullRing = computeConvexHullRing([...basePoints, ...shiftedPoints]);
    if (!hullRing) return null;
    return turfPolygon([hullRing]);
  }

  // For concave footprints, union base polygon, shifted roof polygon, and
  // each edge's swept quadrilateral so concave notches remain faithful.
  const pieces: Feature<Polygon>[] = [];
  const closedBase: [number, number][] = [...basePoints, [basePoints[0][0], basePoints[0][1]]];
  const closedShifted: [number, number][] = [...shiftedPoints, [shiftedPoints[0][0], shiftedPoints[0][1]]];
  pieces.push(turfPolygon([closedBase]));
  pieces.push(turfPolygon([closedShifted]));

  for (let i = 0; i < uniqueCount; i += 1) {
    const next = (i + 1) % uniqueCount;
    const quad: [number, number][] = [
      basePoints[i],
      basePoints[next],
      shiftedPoints[next],
      shiftedPoints[i],
      basePoints[i],
    ];
    // Skip degenerate quads where edge is parallel to shadow vector
    const areaTwice = Math.abs(cross2D(quad[0], quad[1], quad[2])) + Math.abs(cross2D(quad[0], quad[2], quad[3]));
    if (areaTwice > 1e-13) {
      pieces.push(turfPolygon([quad]));
    }
  }

  try {
    const merged = union(featureCollection(pieces));
    if (merged && (merged.geometry.type === 'Polygon' || merged.geometry.type === 'MultiPolygon')) {
      return merged as Feature<Polygon | MultiPolygon>;
    }
  } catch {
    // Fallback to convex hull if union encounters degenerate slivers
  }

  const fallbackHull = computeConvexHullRing([...basePoints, ...shiftedPoints]);
  return fallbackHull ? turfPolygon([fallbackHull]) : null;
}

/**
 * Projects a Polygon or MultiPolygon building tier of heightMeters into a
 * ground-plane shadow polygon in EPSG:4326 [lng, lat] coordinates.
 */
export function projectTierShadowPolygon(
  geometry: Polygon | MultiPolygon,
  heightMeters: number,
  solarPosition: SolarPosition
): Feature<Polygon | MultiPolygon> | null {
  const cleanGeometry = assertValidGeometry(geometry);

  if (
    !solarPosition.isAboveHorizon ||
    solarPosition.altitudeDeg < MIN_SHADOW_ALTITUDE_DEG ||
    heightMeters <= 0 ||
    solarPosition.shadowLengthMultiplier <= 0
  ) {
    return null;
  }

  const shadowLengthMeters = heightMeters * solarPosition.shadowLengthMultiplier;
  const ringShadows: Feature<Polygon | MultiPolygon>[] = [];

  if (cleanGeometry.type === 'Polygon') {
    const shadow = projectRingShadow(
      cleanGeometry.coordinates[0],
      shadowLengthMeters,
      solarPosition.shadowBearingDeg
    );
    if (shadow) ringShadows.push(shadow);
  } else {
    for (const polyRings of cleanGeometry.coordinates) {
      if (polyRings[0] && polyRings[0].length >= 4) {
        const shadow = projectRingShadow(
          polyRings[0],
          shadowLengthMeters,
          solarPosition.shadowBearingDeg
        );
        if (shadow) ringShadows.push(shadow);
      }
    }
  }

  if (ringShadows.length === 0) return null;
  if (ringShadows.length === 1) return ringShadows[0];

  try {
    const combined = union(featureCollection(ringShadows));
    if (combined && (combined.geometry.type === 'Polygon' || combined.geometry.type === 'MultiPolygon')) {
      return combined as Feature<Polygon | MultiPolygon>;
    }
  } catch {
    // Return first valid shadow polygon on union failure
  }
  return ringShadows[0];
}

/**
 * Projects all tiers in a massing FeatureCollection onto the ground plane and
 * unions overlapping podium + upper-storey shadow hulls with @turf/union so
 * they render cleanly without dark double-blending artifacts.
 */
export function projectMassingShadows(
  massingCollection: FeatureCollection<Polygon | MultiPolygon, ZoningEnvelopeFeatureProperties>,
  solarInput: SolarPositionInput
): {
  solarPosition: SolarPosition;
  shadowCollection: ShadowFeatureCollection;
} {
  const solarPosition = calculateSolarPosition(solarInput);

  if (
    !solarPosition.isAboveHorizon ||
    solarPosition.altitudeDeg < MIN_SHADOW_ALTITUDE_DEG ||
    !massingCollection.features.length
  ) {
    return {
      solarPosition,
      shadowCollection: {
        type: 'FeatureCollection',
        features: [],
      },
    };
  }

  const tierShadows: Feature<Polygon | MultiPolygon>[] = [];
  let maxHeightMeters = 0;

  for (const feat of massingCollection.features) {
    const tierHeight = Number(feat.properties?.height ?? 0);
    if (tierHeight > maxHeightMeters) {
      maxHeightMeters = tierHeight;
    }
    const tierShadow = projectTierShadowPolygon(feat.geometry, tierHeight, solarPosition);
    if (tierShadow) {
      tierShadows.push(tierShadow);
    }
  }

  if (tierShadows.length === 0) {
    return {
      solarPosition,
      shadowCollection: {
        type: 'FeatureCollection',
        features: [],
      },
    };
  }

  let unifiedGeometry: Polygon | MultiPolygon = tierShadows[0].geometry;
  if (tierShadows.length > 1) {
    try {
      const merged = union(featureCollection(tierShadows));
      if (merged && (merged.geometry.type === 'Polygon' || merged.geometry.type === 'MultiPolygon')) {
        unifiedGeometry = merged.geometry;
      }
    } catch {
      // Retain largest or first tier shadow on degenerate union
      unifiedGeometry = tierShadows[0].geometry;
    }
  }

  const maxShadowLengthMeters =
    Math.round(maxHeightMeters * solarPosition.shadowLengthMultiplier * 100) / 100;

  const shadowFeature: ShadowFeature = {
    type: 'Feature',
    geometry: unifiedGeometry,
    properties: {
      id: `${massingCollection.features[0]?.properties?.id || 'parcel'}-shadow`,
      solarAltitudeDeg: solarPosition.altitudeDeg,
      solarAzimuthDeg: solarPosition.azimuthDeg,
      shadowBearingDeg: solarPosition.shadowBearingDeg,
      shadowDirectionLabel: solarPosition.shadowDirectionLabel,
      maxHeightMeters,
      maxShadowLengthMeters,
      color: '#0f172a',
      opacity: 0.34,
    },
  };

  return {
    solarPosition,
    shadowCollection: {
      type: 'FeatureCollection',
      features: [shadowFeature],
    },
  };
}
