/**
 * ============================================================
 * FILE: src/services/neighborhood/categoryMap.ts
 * PURPOSE:
 *   Single source of truth for Google Places API (New) category mappings,
 *   field masks, radius allowlist, and Cape Town transit coverage caveats.
 *   Enforces strict Context7-verified Table A place types and standardized
 *   response field masks to prevent billing escalation and drift.
 *
 * RESPONSIBILITIES:
 *   - Define canonical CATEGORY_PLACE_TYPES mapping (9 categories)
 *   - Define immutable NEARBY_FIELD_MASK and DETAILS_FIELD_MASK
 *   - Define ALLOWED_RADII allowlist (800m, 1500m, 3000m) and DEFAULT_RADIUS
 *   - Document Cape Town transport coverage nuances (minibus taxi caveats)
 *   - Provide helper for category classification and validation
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts (/api/places/nearbySearch), neighborhoodProfile.ts,
 *   and UI components for consistent category filtering and provider requests.
 *
 * KEY ELEMENTS:
 *   - CATEGORY_PLACE_TYPES (const mapping)
 *   - NEARBY_FIELD_MASK (const comma-separated string)
 *   - DETAILS_FIELD_MASK (const comma-separated string)
 *   - ALLOWED_RADII (readonly tuple [800, 1500, 3000])
 *   - DEFAULT_RADIUS (1500)
 *   - MAX_RESULTS_PER_CATEGORY (20)
 *   - MAX_CATEGORY_REQUEST_BUDGET (9)
 *   - CATEGORY_COVERAGE_CAVEATS (transport gap notes)
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript constant module)
 *
 * DATA FLOW:
 *   Input:
 *     Category identifier or place types array
 *   Output:
 *     Table A Google place types, field masks, or canonical category ID
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation per CapeWise Neighborhood Profile
 *     Operating Contract §3.
 *
 * AI AGENT NOTES:
 *   - Every type string in CATEGORY_PLACE_TYPES is verified against Table A.
 *   - NEARBY_FIELD_MASK MUST use 'places.' prefix; DETAILS_FIELD_MASK does not.
 *   - Radius must only be 800, 1500, or 3000. All others rejected with HTTP 400.
 * ============================================================
 */

export const CATEGORY_PLACE_TYPES = {
  education:          ['school', 'primary_school', 'secondary_school', 'university'],
  healthcare:         ['hospital', 'doctor', 'pharmacy'],
  public_transport:   ['transit_station', 'bus_station', 'train_station', 'light_rail_station'],
  parks:              ['park'],
  shopping:           ['shopping_mall', 'supermarket', 'grocery_store'],
  food:               ['restaurant', 'cafe'],
  government:         ['local_government_office', 'city_hall'],
  recreation:         ['gym', 'stadium'],
  emergency_services: ['police', 'fire_station'],
} as const;

export type AmenityCategory = keyof typeof CATEGORY_PLACE_TYPES;

export const ALL_CATEGORIES = Object.keys(CATEGORY_PLACE_TYPES) as AmenityCategory[];

export const NEARBY_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.types',
  'places.primaryType',
].join(',');

export const DETAILS_FIELD_MASK = [
  'id',
  'displayName',
  'formattedAddress',
  'location',
  'primaryType',
  'types',
  'websiteUri',
  'regularOpeningHours',
].join(',');

export const ALLOWED_RADII = [800, 1500, 3000] as const;
export type AllowedRadius = typeof ALLOWED_RADII[number];

export const DEFAULT_RADIUS: AllowedRadius = 1500;
export const MAX_RESULTS_PER_CATEGORY = 20;
export const MAX_CATEGORY_REQUEST_BUDGET = 9;

export const CATEGORY_LABELS: Record<AmenityCategory, string> = {
  education:          'Education',
  healthcare:         'Healthcare',
  public_transport:   'Public Transport',
  parks:              'Parks & Green Spaces',
  shopping:           'Shopping & Groceries',
  food:               'Food & Dining',
  government:         'Civic & Government',
  recreation:         'Recreation & Sports',
  emergency_services: 'Emergency Services',
};

export const CATEGORY_COVERAGE_CAVEATS: Partial<Record<AmenityCategory, string>> = {
  public_transport: 'Minibus taxi ranks and informal routes are the dominant transit mode across Cape Town and may be partially mapped in OpenStreetMap. Mapped MyCiTi, Metrorail, and taxi rank nodes are reflected.',
  emergency_services: 'CoCT Law Enforcement outposts and Neighbourhood Watch mobile stations may not be fully indexed in OpenStreetMap.',
};

/**
 * Validates whether a given radius number is in the allowed set {800, 1500, 3000}.
 */
export function isAllowedRadius(radius: number): radius is AllowedRadius {
  return (ALLOWED_RADII as readonly number[]).includes(radius);
}

/**
 * ⚡ Performance Optimization:
 * Pre-computed hash map for O(1) place type to AmenityCategory lookup.
 * Replaces O(N * M) nested loops over category entries and candidate types arrays.
 */
const PLACE_TYPE_TO_CATEGORY_MAP = new Map<string, AmenityCategory>();
(Object.entries(CATEGORY_PLACE_TYPES) as [AmenityCategory, readonly string[]][]).forEach(([category, placeTypes]) => {
  placeTypes.forEach(pt => {
    PLACE_TYPE_TO_CATEGORY_MAP.set(pt.toLowerCase(), category);
  });
});

/**
 * Classifies Google Places / OSM types into a canonical AmenityCategory.
 * Utilizes pre-built Map lookup for O(1) classification per place candidate.
 */
export function classifyPlaceTypes(
  types?: string[],
  primaryType?: string
): AmenityCategory | null {
  if (primaryType) {
    const match = PLACE_TYPE_TO_CATEGORY_MAP.get(primaryType.toLowerCase());
    if (match) return match;
  }

  if (types && types.length > 0) {
    for (let i = 0; i < types.length; i++) {
      const match = PLACE_TYPE_TO_CATEGORY_MAP.get(types[i].toLowerCase());
      if (match) return match;
    }
  }

  return null;
}
