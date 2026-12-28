/**
 * ============================================================
 * FILE: src/lib/osint/poiTaxonomy.ts
 * PURPOSE:
 *   Canonical shared Point-of-Interest (POI) taxonomy mapper for CapeWise.
 *   Unifies OpenStreetMap Overpass tag classification (OsmTransportProvider)
 *   and Google Places primaryType categorization (GoogleNearbyPlaces) so
 *   transit scoring never counts non-transit amenities as bus stops and
 *   UI category filters (including "Other") stay strictly consistent.
 *
 * RESPONSIBILITIES:
 *   - Classify OSM element tag maps into canonical categories and optional
 *     transit kinds (bus_stop, train_station, taxi_rank, cycleway, pedestrian)
 *   - Exclude non-transit OSM amenities (schools, hospitals, supermarkets,
 *     parks, police, clinics, etc.) from transit scoring
 *   - Classify Google Places primaryType/types into canonical UI filter buckets
 *     ('transit' | 'school' | 'health' | 'retail' | 'food' | 'other')
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript leaf utility shared by OsmTransportProvider and
 *   GoogleNearbyPlaces. Zero framework or runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - CanonicalPoiCategory, OsmTransitKind, OsmPoiClassification
 *   - classifyOsmElement(), isTransitOsmElement()
 *   - GooglePlaceCategoryKey, classifyGooglePlaceCategory()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input:
 *     OSM tag dictionaries (Record<string, string | undefined>) or Google Place primaryType strings
 *   Output:
 *     Deterministic canonical category and transit classification
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to fix OsmTransportProvider mapping non-transit POIs
 *     to bus_stop and GoogleNearbyPlaces "Other" filter mismatching category counts.
 *
 * AI AGENT NOTES:
 *   - Keep this module pure TypeScript with zero framework imports.
 *   - Always use classifyGooglePlaceCategory() for both counting and filtering.
 * ============================================================
 */

export type CanonicalPoiCategory =
  | 'transit'
  | 'education'
  | 'health'
  | 'retail'
  | 'food'
  | 'civic'
  | 'recreation'
  | 'other';

export type OsmTransitKind =
  | 'bus_stop'
  | 'train_station'
  | 'taxi_rank'
  | 'cycleway'
  | 'pedestrian';

export interface OsmPoiClassification {
  category: CanonicalPoiCategory;
  transitKind: OsmTransitKind | null;
  defaultName: string;
}

export type OsmTagRecord = Record<string, string | undefined> | undefined;

/**
 * Classifies an OpenStreetMap element's tags into a canonical POI category.
 * Only genuine public-transport / pedestrian-transit tags produce a non-null
 * `transitKind`; schools, hospitals, supermarkets, parks, and civic POIs return
 * `transitKind: null` so they are never counted as bus stops.
 */
export function classifyOsmElement(tags: OsmTagRecord): OsmPoiClassification {
  if (!tags) {
    return { category: 'other', transitKind: null, defaultName: 'Point of Interest' };
  }

  const railway = tags.railway;
  const highway = tags.highway;
  const amenity = tags.amenity;
  const publicTransport = tags.public_transport;
  const leisure = tags.leisure;
  const shop = tags.shop;

  // 1. Rail transit
  if (
    railway === 'station' ||
    railway === 'halt' ||
    railway === 'tram_stop' ||
    railway === 'subway_entrance'
  ) {
    return { category: 'transit', transitKind: 'train_station', defaultName: 'Rail Station' };
  }

  // 2. Minibus / metered taxi rank
  if (amenity === 'taxi') {
    return { category: 'transit', transitKind: 'taxi_rank', defaultName: 'Taxi Rank' };
  }

  // 3. Bus stops, bus stations, and public transport platforms/stations
  if (
    highway === 'bus_stop' ||
    amenity === 'bus_station' ||
    publicTransport === 'platform' ||
    publicTransport === 'stop_position' ||
    publicTransport === 'station'
  ) {
    return { category: 'transit', transitKind: 'bus_stop', defaultName: 'Bus Stop' };
  }

  // 4. Cycling / pedestrian infrastructure
  if (highway === 'cycleway' || amenity === 'bicycle_parking') {
    return { category: 'transit', transitKind: 'cycleway', defaultName: 'Cycleway' };
  }
  if (highway === 'pedestrian' || highway === 'footway') {
    return { category: 'transit', transitKind: 'pedestrian', defaultName: 'Pedestrian Corridor' };
  }

  // 5. Non-transit amenities (explicitly transitKind: null)
  if (amenity === 'school' || amenity === 'college' || amenity === 'university') {
    return { category: 'education', transitKind: null, defaultName: 'Education Facility' };
  }
  if (
    amenity === 'clinic' ||
    amenity === 'hospital' ||
    amenity === 'doctors' ||
    amenity === 'pharmacy'
  ) {
    return { category: 'health', transitKind: null, defaultName: 'Healthcare Facility' };
  }
  if (
    amenity === 'supermarket' ||
    amenity === 'convenience' ||
    shop === 'supermarket' ||
    shop === 'convenience' ||
    shop === 'mall'
  ) {
    return { category: 'retail', transitKind: null, defaultName: 'Retail Store' };
  }
  if (amenity === 'restaurant' || amenity === 'cafe' || amenity === 'fast_food') {
    return { category: 'food', transitKind: null, defaultName: 'Dining Venue' };
  }
  if (
    amenity === 'police' ||
    amenity === 'fire_station' ||
    amenity === 'place_of_worship' ||
    amenity === 'townhall'
  ) {
    return { category: 'civic', transitKind: null, defaultName: 'Civic Service' };
  }
  if (leisure === 'park' || leisure === 'playground' || leisure === 'nature_reserve') {
    return { category: 'recreation', transitKind: null, defaultName: 'Park / Open Space' };
  }

  return { category: 'other', transitKind: null, defaultName: 'Point of Interest' };
}

export function isTransitOsmElement(tags: OsmTagRecord): boolean {
  return classifyOsmElement(tags).transitKind !== null;
}

export type GooglePlaceCategoryKey =
  | 'transit'
  | 'school'
  | 'health'
  | 'retail'
  | 'food'
  | 'other';

const GOOGLE_TRANSIT_TOKENS = [
  'transit_station',
  'bus_stop',
  'bus_station',
  'subway_station',
  'train_station',
  'light_rail_station',
  'ferry_terminal',
  'taxi_stand',
] as const;

const GOOGLE_SCHOOL_TOKENS = [
  'school',
  'university',
  'college',
  'preschool',
] as const;

const GOOGLE_HEALTH_TOKENS = [
  'hospital',
  'doctor',
  'pharmacy',
  'clinic',
  'dentist',
  'medical',
] as const;

const GOOGLE_RETAIL_TOKENS = [
  'store',
  'shopping_mall',
  'supermarket',
  'market',
  'shop',
] as const;

const GOOGLE_FOOD_TOKENS = [
  'restaurant',
  'cafe',
  'bakery',
  'bar',
  'coffee_shop',
  'meal_takeaway',
] as const;

function matchesAnyToken(value: string, tokens: readonly string[]): boolean {
  for (let i = 0; i < tokens.length; i++) {
    if (value.includes(tokens[i])) {
      return true;
    }
  }
  return false;
}

/**
 * Maps a Google Places primaryType (and optional types array) to one canonical
 * UI category bucket. Used identically for both pill counts and list filtering
 * so "Other" always matches the exact complement of the named categories.
 */
export function classifyGooglePlaceCategory(
  primaryType?: string | null,
  types?: readonly string[]
): GooglePlaceCategoryKey {
  const candidates: string[] = [];
  if (typeof primaryType === 'string' && primaryType.trim().length > 0) {
    candidates.push(primaryType.toLowerCase());
  }
  if (Array.isArray(types)) {
    for (const t of types) {
      if (typeof t === 'string' && t.trim().length > 0) {
        candidates.push(t.toLowerCase());
      }
    }
  }

  for (const candidate of candidates) {
    if (matchesAnyToken(candidate, GOOGLE_TRANSIT_TOKENS)) return 'transit';
    if (matchesAnyToken(candidate, GOOGLE_SCHOOL_TOKENS)) return 'school';
    if (matchesAnyToken(candidate, GOOGLE_HEALTH_TOKENS)) return 'health';
    if (matchesAnyToken(candidate, GOOGLE_FOOD_TOKENS)) return 'food';
    if (matchesAnyToken(candidate, GOOGLE_RETAIL_TOKENS)) return 'retail';
  }

  return 'other';
}
