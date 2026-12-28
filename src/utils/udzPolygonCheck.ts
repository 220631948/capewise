/**
 * ============================================================
 * FILE: src/utils/udzPolygonCheck.ts
 * PURPOSE:
 *   Lightweight, zero-heavy-dependency EPSG:4326 point-in-polygon and
 *   nearest-zone distance classifier for the public /udz calculator.
 *   Operates directly on the GeoJSON FeatureCollection served by
 *   GET /api/layers/udz without pulling MapLibre or monolithic GIS chunks.
 *
 * RESPONSIBILITIES:
 *   - Validate WGS84 [longitude, latitude] coordinates and reject Null Island [0, 0]
 *   - Run deterministic ray-casting point-in-polygon checks over Polygon and MultiPolygon features
 *   - Compute approximate geodesic distance (meters) to the nearest indicative UDZ boundary
 *   - Provide curated Cape Town reference coordinates for quick guest exploration
 *
 * ARCHITECTURE ROLE:
 *   Pure spatial helper consumed by UdzCalculatorPage and unit tests.
 *
 * KEY ELEMENTS:
 *   - UdzFeatureSummary
 *   - UdzPointClassification
 *   - UDZ_QUICK_PRESETS
 *   - isValidWgs84Point
 *   - extractUdzFeatureSummaries
 *   - classifyPointAgainstUdzGeoJson
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript + standard GeoJSON types)
 *
 * DATA FLOW:
 *   Input: [longitude, latitude] coordinate + GeoJSON.FeatureCollection from /api/layers/udz
 *   Output: Structured eligibility classification with matched/nearest zone metadata
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public /udz calculator route.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (EPSG:4326).
 *   - Null Island ([0, 0]) and out-of-range coordinates must always fail closed.
 * ============================================================
 */

export interface UdzFeatureSummary {
  id: string;
  name: string;
  subcouncils: string;
  description: string;
}

export interface UdzPointClassification {
  isEligible: boolean;
  zoneId: string | null;
  zoneName: string | null;
  subcouncils: string | null;
  description: string | null;
  nearestZoneName: string | null;
  approxDistanceMeters: number;
  coordinates: [number, number];
}

export interface UdzQuickPreset {
  id: string;
  label: string;
  suburb: string;
  erfHint: string;
  coordinates: [number, number];
}

export const UDZ_QUICK_PRESETS: readonly UdzQuickPreset[] = [
  {
    id: 'cbd-foreshore',
    label: 'Cape Town CBD / Foreshore',
    suburb: 'CAPE TOWN CITY CENTRE',
    erfHint: '',
    coordinates: [18.4241, -33.9249],
  },
  {
    id: 'woodstock-salt-river',
    label: 'Woodstock & Salt River',
    suburb: 'WOODSTOCK',
    erfHint: '',
    coordinates: [18.4525, -33.9315],
  },
  {
    id: 'bellville-voortrekker',
    label: 'Voortrekker Rd / Bellville CBD',
    suburb: 'BELLVILLE',
    erfHint: '',
    coordinates: [18.629, -33.9005],
  },
  {
    id: 'claremont-outside',
    label: 'Claremont (Outside UDZ)',
    suburb: 'CLAREMONT',
    erfHint: '',
    coordinates: [18.4648, -33.9806],
  },
] as const;

const EARTH_RADIUS_M = 6_371_000;

export function isValidWgs84Point(coord: unknown): coord is [number, number] {
  if (!Array.isArray(coord) || coord.length !== 2) return false;
  const [lng, lat] = coord;
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  return true;
}

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

function haversineDistanceMeters(a: [number, number], b: [number, number]): number {
  const dLat = toRadians(b[1] - a[1]);
  const dLng = toRadians(b[0] - a[0]);
  const lat1 = toRadians(a[1]);
  const lat2 = toRadians(b[1]);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function pointToSegmentDistanceMeters(
  pt: [number, number],
  segStart: [number, number],
  segEnd: [number, number]
): number {
  const cosLat = Math.cos(toRadians(pt[1]));
  const px = pt[0] * cosLat;
  const py = pt[1];
  const ax = segStart[0] * cosLat;
  const ay = segStart[1];
  const bx = segEnd[0] * cosLat;
  const by = segEnd[1];

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return haversineDistanceMeters(pt, segStart);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const closest: [number, number] = [
    segStart[0] + t * (segEnd[0] - segStart[0]),
    segStart[1] + t * (segEnd[1] - segStart[1]),
  ];
  return haversineDistanceMeters(pt, closest);
}

function isPointInRing(pt: [number, number], ring: number[][]): boolean {
  const [x, y] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects =
      yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || Number.EPSILON) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function isPointInPolygonRings(pt: [number, number], rings: number[][][]): boolean {
  if (rings.length === 0) return false;
  if (!isPointInRing(pt, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) {
    if (isPointInRing(pt, rings[i])) return false;
  }
  return true;
}

function minDistanceToPolygonRings(pt: [number, number], rings: number[][][]): number {
  let minMeters = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const a: [number, number] = [ring[i][0], ring[i][1]];
      const b: [number, number] = [ring[i + 1][0], ring[i + 1][1]];
      const dist = pointToSegmentDistanceMeters(pt, a, b);
      if (dist < minMeters) minMeters = dist;
    }
  }
  return minMeters;
}

function getFeaturePolygonList(geometry: GeoJSON.Geometry | null | undefined): number[][][][] {
  if (!geometry) return [];
  if (geometry.type === 'Polygon') {
    return [geometry.coordinates];
  }
  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates;
  }
  return [];
}

export function extractUdzFeatureSummaries(
  collection: GeoJSON.FeatureCollection | null | undefined
): UdzFeatureSummary[] {
  if (!collection || !Array.isArray(collection.features)) return [];
  return collection.features.map((feature, index) => {
    const props = (feature.properties || {}) as Record<string, unknown>;
    return {
      id: String(props.id ?? feature.id ?? `udz-zone-${index + 1}`),
      name: String(props.name ?? `Cape Town UDZ Node ${index + 1}`),
      subcouncils: String(props.subcouncils ?? 'City of Cape Town'),
      description: String(
        props.description ??
          'Indicative Urban Development Zone boundary under Section 13quat of the Income Tax Act.'
      ),
    };
  });
}

export function classifyPointAgainstUdzGeoJson(
  coord: [number, number],
  collection: GeoJSON.FeatureCollection | null | undefined
): UdzPointClassification {
  if (!isValidWgs84Point(coord)) {
    throw new Error('Invalid WGS84 [longitude, latitude] coordinate supplied for UDZ check.');
  }
  if (!collection || !Array.isArray(collection.features) || collection.features.length === 0) {
    return {
      isEligible: false,
      zoneId: null,
      zoneName: null,
      subcouncils: null,
      description: null,
      nearestZoneName: null,
      approxDistanceMeters: 0,
      coordinates: coord,
    };
  }

  let nearestZoneName: string | null = null;
  let nearestDistanceMeters = Infinity;

  for (const feature of collection.features) {
    const props = (feature.properties || {}) as Record<string, unknown>;
    const zoneId = String(props.id ?? feature.id ?? '');
    const zoneName = String(props.name ?? 'Cape Town UDZ');
    const subcouncils = String(props.subcouncils ?? 'City of Cape Town');
    const description = String(props.description ?? '');
    const polygons = getFeaturePolygonList(feature.geometry);

    for (const rings of polygons) {
      if (isPointInPolygonRings(coord, rings)) {
        return {
          isEligible: true,
          zoneId: zoneId || null,
          zoneName,
          subcouncils,
          description,
          nearestZoneName: zoneName,
          approxDistanceMeters: 0,
          coordinates: coord,
        };
      }
      const dist = minDistanceToPolygonRings(coord, rings);
      if (dist < nearestDistanceMeters) {
        nearestDistanceMeters = dist;
        nearestZoneName = zoneName;
      }
    }
  }

  return {
    isEligible: false,
    zoneId: null,
    zoneName: null,
    subcouncils: null,
    description: null,
    nearestZoneName,
    approxDistanceMeters: Number.isFinite(nearestDistanceMeters)
      ? Math.round(nearestDistanceMeters)
      : 0,
    coordinates: coord,
  };
}
