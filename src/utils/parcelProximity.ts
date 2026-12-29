/**
 * ============================================================
 * FILE: src/utils/parcelProximity.ts
 * PURPOSE:
 *   Pure geospatial proximity utilities for ParcelDetailPage. Computes
 *   great-circle distances from live POST /api/maps/placesNearby results
 *   to extract nearest transit and safety services without hardcoded values.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 coordinates and reject Null Island (0, 0)
 *   - Compute Haversine distance in meters between two coordinates
 *   - Format distances consistently (meters < 1km, kilometers >= 1km)
 *   - Identify nearest transit and safety places from Google Places results
 *
 * ARCHITECTURE ROLE:
 *   Pure domain utility consumed by ParcelDetailPage and unit tests.
 *
 * KEY ELEMENTS:
 *   - isValidCoordinate
 *   - haversineDistanceMeters
 *   - formatDistanceMeters
 *   - extractNearestProximity
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript math)
 *
 * DATA FLOW:
 *   Input:
 *     Parcel origin { lat, lng } and NearbyPlaceRecord[] from /api/maps/placesNearby
 *   Output:
 *     Nearest transit and safety NearbyProximityMatch | null
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to replace hardcoded MyCiTi (450m) and SAPS (1.2km)
 *     proximity rows in ParcelDetailPage with live distance computation.
 *
 * AI AGENT NOTES:
 *   - Never invent distances when places are empty or missing coordinates.
 *   - Always reject Null Island (0, 0) coordinates.
 * ============================================================
 */

import { haversineMeters } from './haversine';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface NearbyPlaceRecord {
  id?: string;
  name?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  primaryType?: string;
  types?: string[];
  location?:
    | {
        latitude?: number;
        longitude?: number;
      }
    | [number, number];
}

export interface NearbyProximityMatch {
  name: string;
  distanceMeters: number;
  distanceLabel: string;
  primaryType: string;
}

export interface ParcelProximitySummary {
  transit: NearbyProximityMatch | null;
  safety: NearbyProximityMatch | null;
}

const TRANSIT_TYPE_PATTERNS = [
  'transit_station',
  'bus_stop',
  'bus_station',
  'subway_station',
  'train_station',
  'light_rail_station',
  'ferry_terminal',
];

const SAFETY_TYPE_PATTERNS = [
  'police',
  'fire_station',
  'hospital',
  'emergency',
];

/**
 * Validates latitude/longitude bounds and rejects Null Island (0, 0).
 */
export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  return true;
}

/**
 * Computes the great-circle Haversine distance in meters between two points.
 */
export function haversineDistanceMeters(a: LatLngPoint, b: LatLngPoint): number {
  return haversineMeters(a.lat, a.lng, b.lat, b.lng);
}

/**
 * Formats a distance in meters as e.g. "450m" or "1.2km".
 */
export function formatDistanceMeters(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return 'Unknown distance';
  if (meters < 1000) {
    return `${Math.round(meters)}m`;
  }
  return `${(meters / 1000).toFixed(1)}km`;
}

function placeMatchesPatterns(place: NearbyPlaceRecord, patterns: string[]): boolean {
  const candidates: string[] = [];
  if (typeof place.primaryType === 'string') {
    candidates.push(place.primaryType.toLowerCase());
  }
  if (Array.isArray(place.types)) {
    for (const t of place.types) {
      if (typeof t === 'string') candidates.push(t.toLowerCase());
    }
  }
  return candidates.some((candidate) =>
    patterns.some((pattern) => candidate.includes(pattern))
  );
}

/**
 * Finds the nearest transit and safety places from /api/maps/placesNearby results.
 * Returns null for either category when no valid matching place exists.
 */
export function extractNearestProximity(
  places: NearbyPlaceRecord[],
  origin: LatLngPoint | null | undefined
): ParcelProximitySummary {
  if (!origin || !isValidCoordinate(origin.lat, origin.lng) || !Array.isArray(places)) {
    return { transit: null, safety: null };
  }

  let nearestTransit: NearbyProximityMatch | null = null;
  let nearestSafety: NearbyProximityMatch | null = null;

  for (const place of places) {
    const lat = Array.isArray(place.location) ? place.location[1] : place.location?.latitude;
    const lng = Array.isArray(place.location) ? place.location[0] : place.location?.longitude;
    if (!isValidCoordinate(lat, lng)) continue;

    const distanceMeters = haversineDistanceMeters(origin, {
      lat: lat as number,
      lng: lng as number,
    });
    const name = place.displayName?.text?.trim() || place.name?.trim();
    if (!name) continue;

    const match: NearbyProximityMatch = {
      name,
      distanceMeters,
      distanceLabel: formatDistanceMeters(distanceMeters),
      primaryType: place.primaryType || 'unknown',
    };

    if (placeMatchesPatterns(place, TRANSIT_TYPE_PATTERNS)) {
      if (!nearestTransit || distanceMeters < nearestTransit.distanceMeters) {
        nearestTransit = match;
      }
    }

    if (placeMatchesPatterns(place, SAFETY_TYPE_PATTERNS)) {
      if (!nearestSafety || distanceMeters < nearestSafety.distanceMeters) {
        nearestSafety = match;
      }
    }
  }

  return { transit: nearestTransit, safety: nearestSafety };
}
