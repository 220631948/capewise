/**
 * ============================================================
 * FILE: src/types/neighborhood.ts
 * PURPOSE:
 *   Domain models, request/response contracts, and evidence schemas for
 *   CapeWise Neighborhood Profile & Amenity Intelligence.
 *   Enforces EPSG:4326 [longitude, latitude] spatial invariants,
 *   strict evidence tiers (Tier-0 locally computed Turf distance,
 *   Tier-1 authoritative municipal/OSM data, 'provider' for Google Places),
 *   radius allowlist {800, 1500, 3000}, and explicit separation between
 *   straight-line and route distance (no fabricated route estimates).
 *
 * RESPONSIBILITIES:
 *   - Define canonical AmenityCategory and display metadata
 *   - Define PlaceRecord schema with distinct provider vs municipal tiers
 *   - Define CategorySummary with count, nearest distance, and coverage caveats
 *   - Define NearestCategoryIndicator without fabricated composite scores
 *   - Define NeighborhoodProfileResult envelope with evidence provenance
 *   - Define structured NeighborhoodErrorResponse and reason codes
 *   - Provide assertValidWgs84Coord boundary and Null-Island guard
 *
 * ARCHITECTURE ROLE:
 *   Shared contract used by Express server endpoints (/api/places/nearbySearch,
 *   /api/places/details/:placeId), agent-core tool neighborhood_profile,
 *   and RightDetailDrawer neighborhood studio UI.
 *
 * KEY ELEMENTS:
 *   - AmenityCategory
 *   - PlaceRecord
 *   - CategorySummary
 *   - NearestCategoryIndicator
 *   - NeighborhoodProfileResult
 *   - NeighborhoodErrorCode, NeighborhoodErrorResponse
 *   - assertValidWgs84Coord
 *
 * DEPENDENCIES:
 *   - src/services/neighborhood/categoryMap (AllowedRadius, CATEGORY_PLACE_TYPES)
 *
 * DATA FLOW:
 *   Input:
 *     Validated parcel centroid [lon, lat] and radius {800, 1500, 3000}
 *   Output:
 *     Normalized PlaceRecord entries, category summaries, and nearest indicators
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Refactored for Operating Contract §2 & §3. Removed composite
 *     accessibility score from v1 in favor of transparent per-category indicators.
 *     Designated Google Places output as 'provider' tier (distinct from Tier 1).
 *     Enforced routeDistanceMeters: null with routeUnavailableReason.
 *
 * AI AGENT NOTES:
 *   - Coordinate order is ALWAYS [longitude, latitude] (EPSG:4326).
 *   - Reject Null-Island [0,0] coordinates before running spatial calculations.
 *   - Google Places evidence is tier: 'provider', never tier: 1.
 * ============================================================
 */

import {
  AmenityCategory,
  AllowedRadius,
  ALLOWED_RADII,
  DEFAULT_RADIUS,
} from '../services/neighborhood/categoryMap';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat as assertValidLngLatGuard,
} from '../utils/coordinateGuards';

export type { AmenityCategory, AllowedRadius };
export { ALLOWED_RADII, DEFAULT_RADIUS };

export type EvidenceTier = 0 | 1 | 2 | 'provider';

export interface PlaceRecord {
  id: string;
  name: string;
  category: AmenityCategory;
  primaryType?: string;
  types?: string[];
  formattedAddress?: string;
  location: [number, number]; // [lon, lat] EPSG:4326
  straightLineDistanceMeters: number;
  routeDistanceMeters: number | null; // null if Routes API unconfigured
  routeDurationMinutes: number | null; // null if Routes API unconfigured
  routeUnavailableReason?: string;
  rating?: number;
  userRatingCount?: number;
  websiteUri?: string;
  regularOpeningHours?: {
    openNow?: boolean;
    weekdayDescriptions?: string[];
  };
  source: 'google-places' | 'osm' | 'fixture';
  tier: 'provider' | 1; // Google Places is 'provider', OSM is Tier 1
  fetchedAt: string;
}

export interface CategorySummary {
  category: AmenityCategory;
  label: string;
  count: number;
  nearestPlace: PlaceRecord | null;
  nearestStraightLineDistanceMeters: number | null;
  routeDistanceMeters: number | null;
  routeDurationMinutes?: number | null;
  routeUnavailableReason?: string;
  places: PlaceRecord[];
  caveat?: string;
}

export interface NearestCategoryIndicator {
  category: AmenityCategory;
  label: string;
  nearestPlaceName: string | null;
  straightLineDistanceMeters: number | null;
  routeDistanceMeters: number | null;
  routeDurationMinutes: number | null;
  routeUnavailableReason?: string;
}

export interface NeighborhoodProfileResult {
  parcelId: string;
  center: [number, number]; // [lon, lat] EPSG:4326
  radiusMeters: AllowedRadius;
  categories: CategorySummary[];
  nearestIndicators: NearestCategoryIndicator[];
  totalAmenitiesCount: number;
  provider: 'google-places' | 'osm' | 'fixture' | 'hybrid';
  generatedAt: string;
  cached: boolean;
  evidence: Array<{
    id: string;
    tier: EvidenceTier;
    source: string;
    claim: string;
  }>;
}

export type NeighborhoodErrorCode =
  | 'spatial_threshold_failure'
  | 'spatial_boundary_failure'
  | 'invalid_radius'
  | 'budget_exceeded'
  | 'unauthorized'
  | 'provider_unavailable'
  | 'provider_quota_exceeded'
  | 'provider_error'
  | 'timeout'
  | 'malformed_response'
  | 'empty_result';

export interface NeighborhoodErrorResponse {
  error: string;
  code: NeighborhoodErrorCode;
  details?: string;
  statusCode: number;
  traceId?: string;
}

/**
 * Validates coordinate conforms to WGS84 range and rejects Null-Island [0,0].
 * Throws structured descriptive errors on violation.
 */
export function assertValidWgs84Coord(coord: [number, number]): void {
  assertValidLngLatGuard(coord, {
    tolerance: NULL_ISLAND_EPSILON_1E4,
    messages: {
      nonFinite: () => 'SpatialBoundaryFailure: coordinate elements must be finite numbers',
      outOfBounds: (lon, lat) =>
        `SpatialBoundaryFailure: coordinate [${lon}, ${lat}] out of EPSG:4326 bounds`,
      nullIsland: () => 'SpatialThresholdFailure: Null-Island [0,0] coordinate rejected',
    },
  });
}
