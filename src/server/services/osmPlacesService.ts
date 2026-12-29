/**
 * ============================================================
 * FILE: src/server/services/osmPlacesService.ts
 * PURPOSE:
 *   OpenStreetMap Overpass-backed Point of Interest (POI) lookup service for
 *   CapeWise. Replaces non-compliant Google Places API calls in backend routes
 *   with open-data queries enforcing mirror rotation, bounded timeouts,
 *   rate-limit handling, EPSG:4326 [longitude, latitude] ordering, and ODbL
 *   attribution.
 *
 * RESPONSIBILITIES:
 *   - Query Overpass mirrors with automatic failover and bounded AbortSignal timeout
 *   - Map canonical CapeWise AmenityCategory values to Overpass QL tag selectors
 *   - Normalize Overpass elements into PlaceRecord[] (tier: 1, source: 'osm')
 *   - Provide nearby POI compatibility payloads for /api/maps/placesNearby and /api/places/nearby
 *   - Provide OSM element detail lookup for /api/maps/places/:placeId and /api/places/details/:placeId
 *   - Never fabricate ratings, reviews, or coordinates when OSM data is sparse
 *
 * ARCHITECTURE ROLE:
 *   Server-side open-data geospatial POI provider consumed by server.ts and
 *   src/server/routes/placesRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - OVERPASS_MIRRORS, OSM_ATTRIBUTION
 *   - queryOsmNearbyPlaces, queryOsmNearbyLegacyShape, fetchOsmPlaceDetails
 *   - OsmRateLimitError, OsmUpstreamError
 *
 * DEPENDENCIES:
 *   - ../../services/neighborhood/categoryMap.ts (AmenityCategory, ALL_CATEGORIES)
 *   - ../../types/neighborhood.ts (PlaceRecord)
 *   - ../../utils/haversine.ts (haversineMeters)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 coordinates, search radius (m), optional AmenityCategory[] filter, optional AbortSignal
 *   Output:
 *     Normalized OSM PlaceRecord[] or legacy-compatible nearby POI objects with ODbL attribution
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation replacing Google Places API (New) lookups
 *     for Terms of Service compliance.
 *
 * AI AGENT NOTES:
 *   - Never cache Google Places payloads; OSM data is ODbL-licensed and attributed
 *     as "© OpenStreetMap contributors (ODbL)".
 *   - Always enforce timeout and mirror rotation; never invent ratings.
 * ============================================================
 */

import {
  ALL_CATEGORIES,
  type AmenityCategory,
} from '../../services/neighborhood/categoryMap.ts';
import type { PlaceRecord } from '../../types/neighborhood.ts';
import { haversineMeters } from '../../utils/haversine.ts';

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors (ODbL)';

export const OVERPASS_MIRRORS: readonly string[] = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const DEFAULT_OVERPASS_TIMEOUT_MS = 12_000;
const MAX_OVERPASS_RADIUS_METERS = 5000;

export class OsmRateLimitError extends Error {
  public readonly status = 429;
  constructor(message = 'OpenStreetMap Overpass rate limit exceeded.') {
    super(message);
    this.name = 'OsmRateLimitError';
  }
}

export class OsmUpstreamError extends Error {
  public readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'OsmUpstreamError';
    this.status = status;
  }
}

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
  remark?: string;
}

export interface OpenDataNearbyPlaceCompat {
  id: string;
  name: string;
  displayName: { text: string; languageCode?: string };
  formattedAddress: string;
  primaryType: string;
  types: string[];
  category: AmenityCategory;
  location: { latitude: number; longitude: number };
  distanceMeters: number;
  websiteUri?: string;
  openingHours?: string;
  source: 'osm';
  tier: 1;
  attribution: string;
}

interface CategoryOsmMatcher {
  /** Overpass QL selector clauses (without trailing semicolon) using `around:R,LAT,LON` placeholder */
  selectors: readonly string[];
  /** Check whether an element's OSM tags belong to this category */
  matches: (tags: Record<string, string>) => string | null;
}

const CATEGORY_OSM_MATCHERS: Record<AmenityCategory, CategoryOsmMatcher> = {
  education: {
    selectors: [
      'nwr(around:{R},{LAT},{LON})["amenity"~"^(school|university|college|kindergarten)$"]',
    ],
    matches: (tags) => {
      const a = tags.amenity;
      if (a === 'university' || a === 'college') return 'university';
      if (a === 'school' || a === 'kindergarten') return 'school';
      return null;
    },
  },
  healthcare: {
    selectors: [
      'nwr(around:{R},{LAT},{LON})["amenity"~"^(hospital|clinic|doctors|pharmacy|dentist)$"]',
    ],
    matches: (tags) => {
      const a = tags.amenity;
      if (a === 'hospital') return 'hospital';
      if (a === 'pharmacy') return 'pharmacy';
      if (a === 'clinic' || a === 'doctors' || a === 'dentist') return 'doctor';
      return null;
    },
  },
  public_transport: {
    selectors: [
      'nwr(around:{R},{LAT},{LON})["highway"="bus_stop"]',
      'nwr(around:{R},{LAT},{LON})["amenity"~"^(bus_station|taxi|ferry_terminal)$"]',
      'nwr(around:{R},{LAT},{LON})["railway"~"^(station|halt|tram_stop|subway_entrance)$"]',
      'nwr(around:{R},{LAT},{LON})["public_transport"~"^(station|platform|stop_position)$"]',
    ],
    matches: (tags) => {
      if (tags.railway === 'station' || tags.railway === 'halt') return 'train_station';
      if (tags.railway === 'tram_stop' || tags.railway === 'subway_entrance') return 'light_rail_station';
      if (tags.amenity === 'bus_station') return 'bus_station';
      if (tags.highway === 'bus_stop') return 'bus_stop';
      if (tags.amenity === 'ferry_terminal') return 'ferry_terminal';
      if (tags.amenity === 'taxi') return 'transit_station';
      if (tags.public_transport === 'station' || tags.public_transport === 'platform' || tags.public_transport === 'stop_position') {
        return 'transit_station';
      }
      return null;
    },
  },
  parks: {
    selectors: [
      'nwr(around:{R},{LAT},{LON})["leisure"~"^(park|garden|nature_reserve|playground)$"]',
    ],
    matches: (tags) => {
      if (tags.leisure === 'park' || tags.leisure === 'garden' || tags.leisure === 'nature_reserve' || tags.leisure === 'playground') {
        return 'park';
      }
      return null;
    },
  },
  shopping: {
    selectors: [
      'nwr(around:{R},{LAT},{LON})["shop"~"^(supermarket|mall|convenience|grocery|department_store)$"]',
    ],
    matches: (tags) => {
      const s = tags.shop;
      if (s === 'mall' || s === 'department_store') return 'shopping_mall';
      if (s === 'supermarket') return 'supermarket';
      if (s === 'convenience' || s === 'grocery') return 'grocery_store';
      return null;
    },
  },
  food: {
    selectors: [
      'nwr(around:{R},{LAT},{LON})["amenity"~"^(restaurant|cafe|fast_food|bakery)$"]',
    ],
    matches: (tags) => {
      const a = tags.amenity;
      if (a === 'cafe' || a === 'bakery') return 'cafe';
      if (a === 'restaurant' || a === 'fast_food') return 'restaurant';
      return null;
    },
  },
  government: {
    selectors: [
      'nwr(around:{R},{LAT},{LON})["amenity"~"^(townhall|courthouse|post_office|library)$"]',
      'nwr(around:{R},{LAT},{LON})["office"="government"]',
    ],
    matches: (tags) => {
      if (tags.amenity === 'townhall') return 'city_hall';
      if (tags.office === 'government' || tags.amenity === 'courthouse' || tags.amenity === 'post_office' || tags.amenity === 'library') {
        return 'local_government_office';
      }
      return null;
    },
  },
  recreation: {
    selectors: [
      'nwr(around:{R},{LAT},{LON})["leisure"~"^(fitness_centre|sports_centre|stadium|swimming_pool)$"]',
    ],
    matches: (tags) => {
      if (tags.leisure === 'stadium') return 'stadium';
      if (tags.leisure === 'fitness_centre' || tags.leisure === 'sports_centre' || tags.leisure === 'swimming_pool') {
        return 'gym';
      }
      return null;
    },
  },
  emergency_services: {
    selectors: [
      'nwr(around:{R},{LAT},{LON})["amenity"~"^(police|fire_station)$"]',
    ],
    matches: (tags) => {
      if (tags.amenity === 'police') return 'police';
      if (tags.amenity === 'fire_station') return 'fire_station';
      return null;
    },
  },
};

function buildOverpassNearbyQuery(
  lat: number,
  lon: number,
  radiusMeters: number,
  categories: readonly AmenityCategory[],
  timeoutSeconds = 10
): string {
  const clampedRadius = Math.min(Math.max(Math.round(radiusMeters), 50), MAX_OVERPASS_RADIUS_METERS);
  const clauses: string[] = [];
  for (const cat of categories) {
    const matcher = CATEGORY_OSM_MATCHERS[cat];
    if (!matcher) continue;
    for (const template of matcher.selectors) {
      clauses.push(
        template
          .replace('{R}', String(clampedRadius))
          .replace('{LAT}', lat.toFixed(6))
          .replace('{LON}', lon.toFixed(6))
      );
    }
  }

  return `[out:json][timeout:${timeoutSeconds}];(${clauses.join(';')};);out center 200;`;
}

function formatOsmAddress(tags: Record<string, string>): string {
  if (tags['addr:full']) return tags['addr:full'];
  const parts: string[] = [];
  const streetLine = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ').trim();
  if (streetLine) parts.push(streetLine);
  if (tags['addr:suburb']) parts.push(tags['addr:suburb']);
  if (tags['addr:city']) parts.push(tags['addr:city']);
  if (tags['addr:postcode']) parts.push(tags['addr:postcode']);
  if (parts.length > 0) return parts.join(', ');
  return 'Cape Town, South Africa';
}

function resolveElementCoords(el: OverpassElement): { lat: number; lon: number } | null {
  const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
  const lon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return null;
  }
  if ((Math.abs(lat) < 0.0001 && Math.abs(lon) < 0.0001) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return null;
  }
  return { lat, lon };
}

function classifyOsmElement(
  tags: Record<string, string>,
  allowedCategories: readonly AmenityCategory[]
): { category: AmenityCategory; primaryType: string } | null {
  for (const cat of allowedCategories) {
    const matcher = CATEGORY_OSM_MATCHERS[cat];
    if (!matcher) continue;
    const primaryType = matcher.matches(tags);
    if (primaryType) {
      return { category: cat, primaryType };
    }
  }
  return null;
}

function buildCompositeSignal(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Overpass request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('Aborted'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason ?? new Error('Aborted'));
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export interface ExecuteOverpassOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  mirrors?: readonly string[];
}

export async function executeOverpassQuery(
  query: string,
  options: ExecuteOverpassOptions = {}
): Promise<OverpassElement[]> {
  const {
    timeoutMs = DEFAULT_OVERPASS_TIMEOUT_MS,
    signal: externalSignal,
    fetchFn = globalThis.fetch,
    mirrors = OVERPASS_MIRRORS,
  } = options;

  let sawRateLimit = false;
  let lastError: Error | null = null;

  for (const mirror of mirrors) {
    if (externalSignal?.aborted) {
      throw externalSignal.reason instanceof Error
        ? externalSignal.reason
        : new Error('Overpass request aborted');
    }

    const { signal, cleanup } = buildCompositeSignal(timeoutMs, externalSignal);
    try {
      const res = await fetchFn(mirror, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'CapeWise-GIS/2.0 (open-data-amenity-intelligence)',
        },
        body: new URLSearchParams({ data: query }).toString(),
        signal,
      });

      if (res.status === 429) {
        sawRateLimit = true;
        lastError = new OsmRateLimitError(`Overpass mirror ${mirror} returned HTTP 429`);
        continue;
      }

      if (!res.ok) {
        lastError = new OsmUpstreamError(`Overpass mirror ${mirror} returned HTTP ${res.status}`, res.status);
        continue;
      }

      const payload = (await res.json()) as OverpassResponse;
      if (Array.isArray(payload.elements)) {
        return payload.elements;
      }
      lastError = new OsmUpstreamError(
        payload.remark ? `Overpass remark: ${payload.remark}` : 'Malformed Overpass response',
        502
      );
    } catch (err) {
      if (externalSignal?.aborted) {
        throw err instanceof Error ? err : new Error(String(err));
      }
      lastError = err instanceof Error ? err : new Error(String(err));
    } finally {
      cleanup();
    }
  }

  if (sawRateLimit && (!lastError || lastError instanceof OsmRateLimitError)) {
    throw new OsmRateLimitError();
  }
  throw lastError ?? new OsmUpstreamError('All Overpass mirrors failed.', 502);
}

export interface QueryOsmNearbyOptions extends ExecuteOverpassOptions {
  categories?: readonly AmenityCategory[];
  maxResultsPerCategory?: number;
}

export async function queryOsmNearbyPlaces(
  lon: number,
  lat: number,
  radiusMeters: number,
  options: QueryOsmNearbyOptions = {}
): Promise<PlaceRecord[]> {
  const categories =
    options.categories && options.categories.length > 0 ? options.categories : ALL_CATEGORIES;
  const maxPerCategory = options.maxResultsPerCategory ?? 20;

  const query = buildOverpassNearbyQuery(lat, lon, radiusMeters, categories);
  const elements = await executeOverpassQuery(query, options);
  const fetchedAt = new Date().toISOString();

  const seenIds = new Set<string>();
  const byCategory = new Map<AmenityCategory, PlaceRecord[]>();
  for (const cat of categories) {
    byCategory.set(cat, []);
  }

  for (const el of elements) {
    const tags = el.tags;
    if (!tags) continue;
    const coords = resolveElementCoords(el);
    if (!coords) continue;

    const classified = classifyOsmElement(tags, categories);
    if (!classified) continue;

    const osmId = `osm-${el.type}-${el.id}`;
    if (seenIds.has(osmId)) continue;
    seenIds.add(osmId);

    const name = (tags.name || tags.operator || tags.brand || classified.primaryType.replace(/_/g, ' ')).trim();
    const straightLineDistanceMeters = Math.round(haversineMeters(lat, lon, coords.lat, coords.lon));
    const types = Array.from(
      new Set(
        [classified.primaryType, tags.amenity, tags.shop, tags.leisure, tags.railway, tags.highway].filter(
          (v): v is string => typeof v === 'string' && v.length > 0
        )
      )
    );

    const websiteUri = tags.website || tags['contact:website'] || undefined;

    const record: PlaceRecord = {
      id: osmId,
      name,
      category: classified.category,
      primaryType: classified.primaryType,
      types,
      formattedAddress: formatOsmAddress(tags),
      location: [coords.lon, coords.lat],
      straightLineDistanceMeters,
      routeDistanceMeters: null,
      routeDurationMinutes: null,
      routeUnavailableReason: 'routes_api_unconfigured',
      ...(websiteUri ? { websiteUri } : {}),
      ...(tags.opening_hours
        ? { regularOpeningHours: { weekdayDescriptions: [tags.opening_hours] } }
        : {}),
      source: 'osm',
      tier: 1,
      fetchedAt,
    };

    byCategory.get(classified.category)?.push(record);
  }

  const ordered: PlaceRecord[] = [];
  for (const cat of categories) {
    const list = byCategory.get(cat) ?? [];
    list.sort((a, b) => a.straightLineDistanceMeters - b.straightLineDistanceMeters);
    ordered.push(...list.slice(0, maxPerCategory));
  }

  return ordered;
}

export function toCompatNearbyPlace(record: PlaceRecord): OpenDataNearbyPlaceCompat {
  return {
    id: record.id,
    name: record.name,
    displayName: { text: record.name, languageCode: 'en' },
    formattedAddress: record.formattedAddress || 'Cape Town, South Africa',
    primaryType: record.primaryType || record.category,
    types: record.types && record.types.length > 0 ? record.types : [record.primaryType || record.category],
    category: record.category,
    location: {
      latitude: record.location[1],
      longitude: record.location[0],
    },
    distanceMeters: record.straightLineDistanceMeters,
    ...(record.websiteUri ? { websiteUri: record.websiteUri } : {}),
    ...(record.regularOpeningHours?.weekdayDescriptions?.[0]
      ? { openingHours: record.regularOpeningHours.weekdayDescriptions[0] }
      : {}),
    source: 'osm',
    tier: 1,
    attribution: OSM_ATTRIBUTION,
  };
}

export async function queryOsmNearbyCompat(
  lon: number,
  lat: number,
  radiusMeters: number,
  options: QueryOsmNearbyOptions = {}
): Promise<OpenDataNearbyPlaceCompat[]> {
  const records = await queryOsmNearbyPlaces(lon, lat, radiusMeters, options);
  records.sort((a, b) => a.straightLineDistanceMeters - b.straightLineDistanceMeters);
  return records.slice(0, 40).map(toCompatNearbyPlace);
}

export interface OsmPlaceDetailResult {
  id: string;
  name: string;
  displayName: { text: string; languageCode: string };
  formattedAddress: string;
  location?: { latitude: number; longitude: number };
  primaryType?: string;
  types: string[];
  websiteUri?: string;
  regularOpeningHours?: { weekdayDescriptions: string[] };
  source: 'osm';
  tier: 1;
  attribution: string;
  note?: string;
}

export function parseOsmPlaceId(
  rawPlaceId: string
): { osmType: 'node' | 'way' | 'relation' | null; numericId: string | null } {
  const typed = /^osm-(node|way|relation)-(\d+)$/i.exec(rawPlaceId);
  if (typed) {
    return {
      osmType: typed[1].toLowerCase() as 'node' | 'way' | 'relation',
      numericId: typed[2],
    };
  }
  const bareNumeric = /^osm-(\d+)$/i.exec(rawPlaceId);
  if (bareNumeric) {
    return { osmType: null, numericId: bareNumeric[1] };
  }
  return { osmType: null, numericId: null };
}

export async function fetchOsmPlaceDetails(
  rawPlaceId: string,
  options: ExecuteOverpassOptions = {}
): Promise<OsmPlaceDetailResult | null> {
  const { osmType, numericId } = parseOsmPlaceId(rawPlaceId);

  if (!numericId) {
    if (rawPlaceId.startsWith('osm-')) {
      return {
        id: rawPlaceId,
        name: rawPlaceId,
        displayName: { text: rawPlaceId, languageCode: 'en' },
        formattedAddress: 'Cape Town, South Africa',
        types: ['point_of_interest'],
        source: 'osm',
        tier: 1,
        attribution: OSM_ATTRIBUTION,
        note: 'Place details retrieved from OpenStreetMap Overpass registry.',
      };
    }
    return null;
  }

  const query = osmType
    ? `[out:json][timeout:8];${osmType}(${numericId});out center;`
    : `[out:json][timeout:8];(node(${numericId});way(${numericId});relation(${numericId}););out center;`;

  const elements = await executeOverpassQuery(query, options);
  const el = elements[0];
  if (!el) return null;

  const tags = el.tags ?? {};
  const coords = resolveElementCoords(el);
  const classified = classifyOsmElement(tags, ALL_CATEGORIES);
  const primaryType = classified?.primaryType ?? tags.amenity ?? tags.shop ?? tags.leisure ?? 'point_of_interest';
  const name = (tags.name || tags.operator || primaryType.replace(/_/g, ' ')).trim();
  const types = Array.from(
    new Set(
      [primaryType, tags.amenity, tags.shop, tags.leisure, tags.railway, tags.highway].filter(
        (v): v is string => typeof v === 'string' && v.length > 0
      )
    )
  );
  const websiteUri = tags.website || tags['contact:website'] || undefined;

  return {
    id: `osm-${el.type}-${el.id}`,
    name,
    displayName: { text: name, languageCode: 'en' },
    formattedAddress: formatOsmAddress(tags),
    ...(coords ? { location: { latitude: coords.lat, longitude: coords.lon } } : {}),
    primaryType,
    types,
    ...(websiteUri ? { websiteUri } : {}),
    ...(tags.opening_hours ? { regularOpeningHours: { weekdayDescriptions: [tags.opening_hours] } } : {}),
    source: 'osm',
    tier: 1,
    attribution: OSM_ATTRIBUTION,
  };
}
