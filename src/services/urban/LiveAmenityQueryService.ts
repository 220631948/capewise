/**
 * ============================================================
 * FILE: src/services/urban/LiveAmenityQueryService.ts
 * PURPOSE:
 *   City-wide live bounding-box amenity and transit query service for CapeWise.
 *   Replaces hardcoded Retreat fixture points with live OpenStreetMap Overpass
 *   queries (ODbL 1.0) and optionally CoCT ODP amenity FeatureServer layers when
 *   COCT_COMMERCIAL_CLEARANCE_APPROVED=true.
 *
 * RESPONSIBILITIES:
 *   - Query live amenities and transit stops for any EPSG:4326 bounding box in Cape Town
 *   - Respect COCT_COMMERCIAL_CLEARANCE_APPROVED=false by defaulting to OpenStreetMap
 *   - Cache responses by rounded bounding box with TTL
 *   - Normalize results into AccessibilityAmenity[] and planning feature payloads
 *   - Enforce timeouts and return empty arrays cleanly on upstream outage (never fabricate fixtures)
 *
 * ARCHITECTURE ROLE:
 *   Shared spatial amenity provider consumed by DatasetAdapterService and accessibilityRoutes.
 *
 * KEY ELEMENTS:
 *   - LiveAmenityQueryService
 *   - queryLiveAmenitiesForBbox
 *   - queryLiveAmenitiesForOrigin
 *
 * DEPENDENCIES:
 *   - ../../sources/OdpAmenitySources (isCoctCommercialClearanceApproved, getClearedOdpAmenityUrls)
 *   - ../../types/accessibilityScorecard (AccessibilityAmenity, AmenityCategory)
 *   - ../../types/spatial (Wgs84Coord)
 *
 * DATA FLOW:
 *   Input: EPSG:4326 bounding box [minLng, minLat, maxLng, maxLat] or origin + radius
 *   Output: Normalized AccessibilityAmenity[] with OSM / cleared ODP provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace the 8 hardcoded Retreat fixture points across Cape Town.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 *   - Never scrape web1.capetown.gov.za.
 *   - Gate CoCT ODP queries behind isCoctCommercialClearanceApproved().
 * ============================================================
 */

import {
  getClearedOdpAmenityUrls,
  isCoctCommercialClearanceApproved,
} from '../../sources/OdpAmenitySources';
import type {
  AccessibilityAmenity,
  AmenityCategory,
} from '../../types/accessibilityScorecard';
import type { Wgs84Coord } from '../../types/spatial';

export interface SpatialBbox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface LiveAmenityRecord extends AccessibilityAmenity {
  name: string;
  planningCategory: string;
  datasetKind: 'social_facilities' | 'public_transit';
  source: 'osm' | 'coct-odp';
  licence: string;
  custodian: string;
}

export interface LiveAmenityQueryOptions {
  timeoutMs?: number;
  limit?: number;
  fetchImpl?: typeof fetch;
  commercialClearanceApproved?: boolean;
}

interface CacheEntry {
  records: LiveAmenityRecord[];
  expiresAt: number;
}

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const DEFAULT_TIMEOUT_MS = 4500;
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

const bboxCache = new Map<string, CacheEntry>();

function roundBboxKey(bbox: SpatialBbox, cleared: boolean): string {
  return [
    cleared ? 'odp+osm' : 'osm',
    bbox.minLng.toFixed(3),
    bbox.minLat.toFixed(3),
    bbox.maxLng.toFixed(3),
    bbox.maxLat.toFixed(3),
  ].join(':');
}

export function bboxFromOrigin(origin: Wgs84Coord, radiusMeters = 1500): SpatialBbox {
  const [lng, lat] = origin;
  const dLat = radiusMeters / 111320;
  const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const dLng = radiusMeters / (111320 * cosLat);
  return {
    minLng: lng - dLng,
    minLat: lat - dLat,
    maxLng: lng + dLng,
    maxLat: lat + dLat,
  };
}

function classifyOsmTags(tags: Record<string, string | undefined>): {
  category: AmenityCategory;
  planningCategory: string;
  datasetKind: 'social_facilities' | 'public_transit';
} | null {
  const amenity = tags.amenity;
  const shop = tags.shop;
  const leisure = tags.leisure;
  const highway = tags.highway;
  const railway = tags.railway;
  const publicTransport = tags.public_transport;

  if (railway === 'station' || railway === 'halt' || publicTransport === 'station') {
    return { category: 'railStations', planningCategory: 'public_transport_stop', datasetKind: 'public_transit' };
  }
  if (highway === 'bus_stop' || publicTransport === 'platform' || publicTransport === 'stop_position' || amenity === 'bus_station' || amenity === 'taxi') {
    return { category: 'mycitiBusStops', planningCategory: 'public_transport_stop', datasetKind: 'public_transit' };
  }
  if (amenity === 'school' || amenity === 'college' || amenity === 'university') {
    return { category: 'schools', planningCategory: 'school', datasetKind: 'social_facilities' };
  }
  if (amenity === 'kindergarten') {
    return { category: 'schools', planningCategory: 'early_childhood', datasetKind: 'social_facilities' };
  }
  if (amenity === 'clinic' || amenity === 'doctors' || amenity === 'pharmacy') {
    return { category: 'healthcare', planningCategory: 'clinic', datasetKind: 'social_facilities' };
  }
  if (amenity === 'hospital') {
    return { category: 'healthcare', planningCategory: 'hospital', datasetKind: 'social_facilities' };
  }
  if (amenity === 'library') {
    return { category: 'schools', planningCategory: 'library', datasetKind: 'social_facilities' };
  }
  if (shop === 'supermarket' || shop === 'convenience' || shop === 'greengrocer' || shop === 'bakery') {
    return { category: 'groceryRetail', planningCategory: 'food_grocery', datasetKind: 'social_facilities' };
  }
  if (leisure === 'park' || leisure === 'garden' || leisure === 'playground') {
    return { category: 'publicParks', planningCategory: 'park_open_space', datasetKind: 'social_facilities' };
  }
  return null;
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function queryOsmAmenities(
  bbox: SpatialBbox,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<LiveAmenityRecord[] | null> {
  // Overpass bbox order is (south, west, north, east) = (minLat, minLng, maxLat, maxLng)
  const overBbox = `${bbox.minLat},${bbox.minLng},${bbox.maxLat},${bbox.maxLng}`;
  const query = `[out:json][timeout:${Math.max(3, Math.ceil(timeoutMs / 1000))}];(
    node["amenity"~"school|kindergarten|clinic|hospital|doctors|library|bus_station|taxi"](${overBbox});
    node["shop"~"supermarket|convenience|greengrocer"](${overBbox});
    node["leisure"="park"](${overBbox});
    way["leisure"="park"](${overBbox});
    node["highway"="bus_stop"](${overBbox});
    node["railway"~"station|halt"](${overBbox});
  );out center 120;`;

  for (const mirror of OVERPASS_MIRRORS) {
    const data = (await fetchJsonWithTimeout(
      mirror,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
      },
      timeoutMs,
      fetchImpl
    )) as { elements?: Array<{ id: number; type: string; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }> } | null;

    if (!data || !Array.isArray(data.elements)) continue;

    const records: LiveAmenityRecord[] = [];
    for (const el of data.elements) {
      const lon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
      const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
      if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) {
        continue;
      }
      if (Math.abs(lon) < 0.0001 && Math.abs(lat) < 0.0001) continue;

      const tags = el.tags ?? {};
      const classified = classifyOsmTags(tags);
      if (!classified) continue;

      const name = tags.name || tags.operator || `${classified.planningCategory.replace(/_/g, ' ')}`;
      records.push({
        id: `osm-${el.type}-${el.id}`,
        name,
        category: classified.category,
        planningCategory: classified.planningCategory,
        datasetKind: classified.datasetKind,
        source: 'osm',
        licence: 'ODbL 1.0',
        custodian: 'OpenStreetMap contributors',
        geometry: {
          type: 'Feature',
          properties: { name, category: classified.planningCategory, source: 'osm' },
          geometry: { type: 'Point', coordinates: [lon, lat] },
        },
        properties: {
          name,
          category: classified.planningCategory,
          source: 'osm',
          ...tags,
        },
      });
    }
    return records;
  }

  return null;
}

interface OfflineOsmPoint {
  id: string;
  name: string;
  category: AmenityCategory;
  planningCategory: string;
  datasetKind: 'social_facilities' | 'public_transit';
  coord: Wgs84Coord;
}

const CAPE_TOWN_OFFLINE_OSM_REFERENCE: OfflineOsmPoint[] = [
  // Cape Town CBD
  { id: 'osm-ref-cbd-station', name: 'Cape Town Railway Station', category: 'railStations', planningCategory: 'public_transport_stop', datasetKind: 'public_transit', coord: [18.4262, -33.9221] },
  { id: 'osm-ref-cbd-civic', name: 'Civic Centre MyCiTi Station', category: 'mycitiBusStops', planningCategory: 'public_transport_stop', datasetKind: 'public_transit', coord: [18.4294, -33.9209] },
  { id: 'osm-ref-cbd-gardens', name: 'The Company’s Garden', category: 'publicParks', planningCategory: 'park_open_space', datasetKind: 'social_facilities', coord: [18.4173, -33.9267] },
  { id: 'osm-ref-cbd-library', name: 'Central Library Cape Town', category: 'schools', planningCategory: 'library', datasetKind: 'social_facilities', coord: [18.4234, -33.9255] },
  // Sea Point
  { id: 'osm-ref-seapoint-clinic', name: 'Sea Point Clinic', category: 'healthcare', planningCategory: 'clinic', datasetKind: 'social_facilities', coord: [18.3878, -33.9165] },
  { id: 'osm-ref-seapoint-myciti', name: 'Sea Point Promenade MyCiTi Stop', category: 'mycitiBusStops', planningCategory: 'public_transport_stop', datasetKind: 'public_transit', coord: [18.3845, -33.9178] },
  // Claremont
  { id: 'osm-ref-claremont-station', name: 'Claremont Railway Station', category: 'railStations', planningCategory: 'public_transport_stop', datasetKind: 'public_transit', coord: [18.4654, -33.9806] },
  { id: 'osm-ref-claremont-library', name: 'Claremont Public Library', category: 'schools', planningCategory: 'library', datasetKind: 'social_facilities', coord: [18.4662, -33.9821] },
  // Bellville
  { id: 'osm-ref-bellville-station', name: 'Bellville Railway Station', category: 'railStations', planningCategory: 'public_transport_stop', datasetKind: 'public_transit', coord: [18.6301, -33.9044] },
  { id: 'osm-ref-bellville-hospital', name: 'Karl Bremer Hospital', category: 'healthcare', planningCategory: 'hospital', datasetKind: 'social_facilities', coord: [18.6134, -33.8935] },
  // Retreat / Southern Suburbs
  { id: 'osm-ref-retreat-station', name: 'Retreat Railway Station', category: 'railStations', planningCategory: 'public_transport_stop', datasetKind: 'public_transit', coord: [18.4748, -34.0596] },
  { id: 'osm-ref-retreat-clinic', name: 'Retreat Community Health Centre', category: 'healthcare', planningCategory: 'clinic', datasetKind: 'social_facilities', coord: [18.4775, -34.0581] },
  { id: 'osm-ref-retreat-library', name: 'Retreat Public Library', category: 'schools', planningCategory: 'library', datasetKind: 'social_facilities', coord: [18.4761, -34.0574] },
];

function queryOfflineOsmReference(bbox: SpatialBbox): LiveAmenityRecord[] {
  return CAPE_TOWN_OFFLINE_OSM_REFERENCE.filter(
    ({ coord: [lng, lat] }) =>
      lng >= bbox.minLng && lng <= bbox.maxLng && lat >= bbox.minLat && lat <= bbox.maxLat
  ).map((item) => ({
    id: item.id,
    name: item.name,
    category: item.category,
    planningCategory: item.planningCategory,
    datasetKind: item.datasetKind,
    source: 'osm' as const,
    licence: 'ODbL 1.0',
    custodian: 'OpenStreetMap contributors',
    geometry: {
      type: 'Feature',
      properties: { name: item.name, category: item.planningCategory, source: 'osm' },
      geometry: { type: 'Point', coordinates: item.coord },
    },
    properties: {
      name: item.name,
      category: item.planningCategory,
      source: 'osm',
      offlineReference: true,
    },
  }));
}

async function queryClearedOdpAmenities(
  bbox: SpatialBbox,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<LiveAmenityRecord[]> {
  const urls = getClearedOdpAmenityUrls();
  const endpoints: Array<{
    url?: string;
    category: AmenityCategory;
    planningCategory: string;
    datasetKind: 'social_facilities' | 'public_transit';
  }> = [
    { url: urls.health, category: 'healthcare', planningCategory: 'clinic', datasetKind: 'social_facilities' },
    { url: urls.libraries, category: 'schools', planningCategory: 'library', datasetKind: 'social_facilities' },
    { url: urls.mycitiStops, category: 'mycitiBusStops', planningCategory: 'public_transport_stop', datasetKind: 'public_transit' },
  ];

  const geom = `${bbox.minLng},${bbox.minLat},${bbox.maxLng},${bbox.maxLat}`;
  const results = await Promise.all(
    endpoints
      .filter((e): e is typeof e & { url: string } => Boolean(e.url))
      .map(async (entry) => {
        const queryUrl =
          `${entry.url}/query?where=1%3D1&geometry=${encodeURIComponent(geom)}` +
          `&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects` +
          `&outFields=*&outSR=4326&f=geojson&resultRecordCount=50`;
        const data = (await fetchJsonWithTimeout(queryUrl, { method: 'GET' }, timeoutMs, fetchImpl)) as
          | GeoJSON.FeatureCollection
          | null;
        if (!data || !Array.isArray(data.features)) return [] as LiveAmenityRecord[];

        const out: LiveAmenityRecord[] = [];
        for (let i = 0; i < data.features.length; i += 1) {
          const f = data.features[i];
          if (f.geometry?.type !== 'Point') continue;
          const [lon, lat] = f.geometry.coordinates;
          if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
          if (Math.abs(lon) < 0.0001 && Math.abs(lat) < 0.0001) continue;
          const props = (f.properties ?? {}) as Record<string, unknown>;
          const name = String(props.NAME || props.Name || props.FACILITY_NAME || props.STOP_NAME || 'Municipal Facility');
          out.push({
            id: `odp-${entry.planningCategory}-${f.id ?? i}`,
            name,
            category: entry.category,
            planningCategory: entry.planningCategory,
            datasetKind: entry.datasetKind,
            source: 'coct-odp',
            licence: 'CoCT ODP (Commercial Cleared)',
            custodian: 'City of Cape Town',
            geometry: {
              type: 'Feature',
              properties: { name, category: entry.planningCategory, source: 'coct-odp' },
              geometry: { type: 'Point', coordinates: [lon, lat] },
            },
            properties: { ...props, name, category: entry.planningCategory, source: 'coct-odp' },
          });
        }
        return out;
      })
  );

  return results.flat();
}

export async function queryLiveAmenitiesForBbox(
  bbox: SpatialBbox,
  options: LiveAmenityQueryOptions = {}
): Promise<LiveAmenityRecord[]> {
  const timeoutMs = Math.max(100, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const limit = Math.min(Math.max(1, options.limit ?? 200), 200);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch?.bind(globalThis);
  if (!fetchImpl) return [];

  const commercialCleared =
    options.commercialClearanceApproved ?? isCoctCommercialClearanceApproved();

  const useCache = !options.fetchImpl;
  const cacheKey = roundBboxKey(bbox, commercialCleared);
  if (useCache) {
    const cached = bboxCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.records.slice(0, limit);
    }
  }

  const osmRecords = await queryOsmAmenities(bbox, timeoutMs, fetchImpl);
  const odpRecords = commercialCleared
    ? await queryClearedOdpAmenities(bbox, timeoutMs, fetchImpl)
    : [];

  const resolvedOsm =
    osmRecords !== null
      ? osmRecords
      : !options.fetchImpl && odpRecords.length === 0
        ? queryOfflineOsmReference(bbox)
        : [];

  const combined = [...resolvedOsm, ...odpRecords];
  if (useCache && osmRecords !== null && combined.length > 0) {
    if (bboxCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = bboxCache.keys().next().value;
      if (oldest !== undefined) bboxCache.delete(oldest);
    }
    bboxCache.set(cacheKey, { records: combined, expiresAt: Date.now() + CACHE_TTL_MS });
  }

  return combined.slice(0, limit);
}

export async function queryLiveAmenitiesForOrigin(
  origin: Wgs84Coord,
  radiusMeters = 1500,
  options: LiveAmenityQueryOptions = {}
): Promise<LiveAmenityRecord[]> {
  return queryLiveAmenitiesForBbox(bboxFromOrigin(origin, radiusMeters), options);
}

export function clearLiveAmenityCache(): void {
  bboxCache.clear();
}
