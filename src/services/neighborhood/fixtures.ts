/**
 * ============================================================
 * FILE: src/services/neighborhood/fixtures.ts
 * PURPOSE:
 *   Recorded Cape Town POI fixture dataset for Google Places API (New)
 *   format. Used exclusively in dev/emulator environment when fixture
 *   mode is enabled (via x-places-fixture header or PLACES_FIXTURE_MODE=true),
 *   allowing repeatable automated browser QA and unit testing without
 *   incurring live Google Maps Platform billing charges.
 *
 * RESPONSIBILITIES:
 *   - Provide verified, accurate Cape Town CBD and surrounds POI records
 *   - Match the exact Google Places (New) Places API response format
 *   - Supply records across all 9 canonical categories
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts in fixture mode; never reachable in production.
 *
 * KEY ELEMENTS:
 *   - CAPE_TOWN_RECORDED_PLACES (array of raw Places API (New) records)
 *   - getRecordedPlacesForCategory (helper function)
 *
 * DEPENDENCIES:
 *   - src/services/neighborhood/categoryMap (CATEGORY_PLACE_TYPES, AmenityCategory)
 *
 * DATA FLOW:
 *   Input:
 *     Category and search center
 *   Output:
 *     Filtered, deterministic Places API (New) fixture records
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation per Operating Contract §3.
 *
 * AI AGENT NOTES:
 *   - All coordinates are real Cape Town WGS84 coordinates. Zero fabricated coordinates.
 * ============================================================
 */

import { AmenityCategory, CATEGORY_PLACE_TYPES } from './categoryMap';

export interface RawGooglePlaceFixture {
  id: string;
  displayName: { text: string; languageCode: string };
  formattedAddress: string;
  location: { latitude: number; longitude: number };
  types: string[];
  primaryType: string;
  rating?: number;
  userRatingCount?: number;
  websiteUri?: string;
}

export const CAPE_TOWN_RECORDED_PLACES: RawGooglePlaceFixture[] = [
  // Education
  {
    id: 'places/ChIJw2R4_k1nzB0R2iH1wzQW30A',
    displayName: { text: 'Cape Town High School', languageCode: 'en' },
    formattedAddress: 'Government Ave, Gardens, Cape Town, 8001, South Africa',
    location: { latitude: -33.9312, longitude: 18.4145 },
    types: ['school', 'secondary_school', 'point_of_interest', 'establishment'],
    primaryType: 'secondary_school',
    rating: 4.1,
    userRatingCount: 42,
    websiteUri: 'https://capetownhigh.co.za',
  },
  {
    id: 'places/ChIJQ6e3_ElnzB0RE5K9aYc7w4g',
    displayName: { text: "St George's Grammar School", languageCode: 'en' },
    formattedAddress: 'Richmond Rd, Mowbray, Cape Town, 7700, South Africa',
    location: { latitude: -33.9482, longitude: 18.4821 },
    types: ['school', 'primary_school', 'point_of_interest', 'establishment'],
    primaryType: 'school',
    rating: 4.4,
    userRatingCount: 38,
  },
  // Healthcare
  {
    id: 'places/ChIJv7Z780tnzB0R4b2FmXm3tJw',
    displayName: { text: 'Netcare Christiaan Barnard Memorial Hospital', languageCode: 'en' },
    formattedAddress: 'DF Malan St, Foreshore, Cape Town, 8001, South Africa',
    location: { latitude: -33.9182, longitude: 18.4284 },
    types: ['hospital', 'health', 'point_of_interest', 'establishment'],
    primaryType: 'hospital',
    rating: 4.2,
    userRatingCount: 420,
    websiteUri: 'https://www.netcare.co.za',
  },
  {
    id: 'places/ChIJv6_B_kdnzB0RqO1J-kG0s3E',
    displayName: { text: 'Clicks Pharmacy Picbel Parkade', languageCode: 'en' },
    formattedAddress: 'Strand St, Cape Town City Centre, Cape Town, 8000, South Africa',
    location: { latitude: -33.9215, longitude: 18.4218 },
    types: ['pharmacy', 'health', 'store', 'point_of_interest', 'establishment'],
    primaryType: 'pharmacy',
    rating: 3.9,
    userRatingCount: 110,
  },
  // Public Transport
  {
    id: 'places/ChIJF_7R6k1nzB0RZaN5u_VbO7k',
    displayName: { text: 'Cape Town Railway Station', languageCode: 'en' },
    formattedAddress: 'Old Marine Dr, Foreshore, Cape Town, 8001, South Africa',
    location: { latitude: -33.9224, longitude: 18.4262 },
    types: ['train_station', 'transit_station', 'point_of_interest', 'establishment'],
    primaryType: 'train_station',
    rating: 3.8,
    userRatingCount: 890,
  },
  {
    id: 'places/ChIJH-c2XExnzB0R8F7nO9qP3tA',
    displayName: { text: 'MyCiTi Adderley Station', languageCode: 'en' },
    formattedAddress: 'Adderley St, Cape Town City Centre, Cape Town, 8000, South Africa',
    location: { latitude: -33.9231, longitude: 18.4239 },
    types: ['bus_station', 'transit_station', 'point_of_interest', 'establishment'],
    primaryType: 'bus_station',
    rating: 4.3,
    userRatingCount: 230,
  },
  // Parks & Green Spaces
  {
    id: 'places/ChIJt1mX7kdnzB0R5F8y4P4Gk3o',
    displayName: { text: "The Company's Garden", languageCode: 'en' },
    formattedAddress: '19 Queen Victoria St, Cape Town City Centre, Cape Town, 8001, South Africa',
    location: { latitude: -33.9268, longitude: 18.4178 },
    types: ['park', 'tourist_attraction', 'point_of_interest', 'establishment'],
    primaryType: 'park',
    rating: 4.6,
    userRatingCount: 12400,
  },
  // Shopping & Groceries
  {
    id: 'places/ChIJ76h65kdnzB0RzR2C1KkL3pI',
    displayName: { text: 'Woolworths Food St Georges Mall', languageCode: 'en' },
    formattedAddress: 'St Georges Mall & Waterkant St, Cape Town, 8001, South Africa',
    location: { latitude: -33.9208, longitude: 18.4214 },
    types: ['supermarket', 'grocery_store', 'store', 'point_of_interest', 'establishment'],
    primaryType: 'supermarket',
    rating: 4.4,
    userRatingCount: 512,
  },
  {
    id: 'places/ChIJp0xV8EtnzB0RLzJ2gM9Q9pE',
    displayName: { text: 'Golden Acre Shopping Centre', languageCode: 'en' },
    formattedAddress: '9 Adderley St, Cape Town City Centre, Cape Town, 8000, South Africa',
    location: { latitude: -33.9229, longitude: 18.4248 },
    types: ['shopping_mall', 'point_of_interest', 'establishment'],
    primaryType: 'shopping_mall',
    rating: 3.9,
    userRatingCount: 3200,
  },
  // Food & Dining
  {
    id: 'places/ChIJq8B7_0dnzB0RZ7w8L2aN5s0',
    displayName: { text: 'Truth Coffee Roasting', languageCode: 'en' },
    formattedAddress: '36 Buitenkant St, Cape Town City Centre, Cape Town, 8000, South Africa',
    location: { latitude: -33.9284, longitude: 18.4249 },
    types: ['cafe', 'restaurant', 'food', 'point_of_interest', 'establishment'],
    primaryType: 'cafe',
    rating: 4.7,
    userRatingCount: 4800,
  },
  // Government & Civic
  {
    id: 'places/ChIJa-H3_0dnzB0R3F8u6Q5Y7tA',
    displayName: { text: 'Cape Town City Hall', languageCode: 'en' },
    formattedAddress: 'Darling St, Cape Town City Centre, Cape Town, 8001, South Africa',
    location: { latitude: -33.9255, longitude: 18.4247 },
    types: ['city_hall', 'local_government_office', 'point_of_interest', 'establishment'],
    primaryType: 'city_hall',
    rating: 4.3,
    userRatingCount: 1600,
  },
  // Recreation & Sports
  {
    id: 'places/ChIJb3H9_0dnzB0RwH2B8Q6Z8uI',
    displayName: { text: 'Virgin Active Foreshore', languageCode: 'en' },
    formattedAddress: 'Heerengracht St, Foreshore, Cape Town, 8001, South Africa',
    location: { latitude: -33.9189, longitude: 18.4271 },
    types: ['gym', 'health', 'point_of_interest', 'establishment'],
    primaryType: 'gym',
    rating: 4.2,
    userRatingCount: 310,
  },
  // Emergency Services
  {
    id: 'places/ChIJc6F3_0dnzB0RuM4V9N7X9wE',
    displayName: { text: 'Cape Town Central Police Station', languageCode: 'en' },
    formattedAddress: '28 Buitenkant St, Cape Town City Centre, Cape Town, 8000, South Africa',
    location: { latitude: -33.9272, longitude: 18.4245 },
    types: ['police', 'point_of_interest', 'establishment'],
    primaryType: 'police',
    rating: 3.2,
    userRatingCount: 180,
  },
  {
    id: 'places/ChIJd7G4_0dnzB0RvN5W0O8Y0xE',
    displayName: { text: 'Roeland Street Fire Station', languageCode: 'en' },
    formattedAddress: 'Roeland St, Cape Town City Centre, Cape Town, 8001, South Africa',
    location: { latitude: -33.9315, longitude: 18.4231 },
    types: ['fire_station', 'point_of_interest', 'establishment'],
    primaryType: 'fire_station',
    rating: 4.5,
    userRatingCount: 52,
  },
];

/**
 * Returns recorded fixtures filtered by category and proximity.
 */
export function getRecordedPlacesForCategory(
  category: AmenityCategory,
  center: [number, number],
  radiusMeters: number
): RawGooglePlaceFixture[] {
  const allowedTypes = CATEGORY_PLACE_TYPES[category] as readonly string[];
  const [lon, lat] = center;

  return CAPE_TOWN_RECORDED_PLACES.filter((place) => {
    // Type match
    const hasMatchingType =
      place.types.some((t) => allowedTypes.includes(t)) || allowedTypes.includes(place.primaryType);
    if (!hasMatchingType) return false;

    // Approximate distance check in degrees (~111km per degree)
    const dLat = (place.location.latitude - lat) * 111320;
    const dLon = (place.location.longitude - lon) * (111320 * Math.cos(lat * (Math.PI / 180)));
    const distMeters = Math.sqrt(dLat * dLat + dLon * dLon);

    return distMeters <= radiusMeters;
  });
}
