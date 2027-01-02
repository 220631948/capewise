/**
 * ============================================================
 * FILE: src/types/accessibilityScorecard.ts
 * PURPOSE:   Contracts for network-backed 15-minute accessibility scorecards.
 * RESPONSIBILITIES:   - Define bounded network-provider request/results
 *   - Define scorecard status, contour, amenity, and provenance shapes
 * ARCHITECTURE ROLE:  Shared contract between the urban accessibility service,
 *   its provider adapter, and the Express route.
 * KEY ELEMENTS:       - AccessibilityScorecard
 *   - AccessibilityNetworkProvider
 *   - NetworkContourResult
 * DEPENDENCIES:       - GeoJSON and Wgs84Coord spatial contracts
 * DATA FLOW:  Input: origin, parcel identifier, amenities, provider result.
 *   Output: explicit available or unavailable accessibility scorecard.
 * CHANGE NOTES:  - Unavailable network data is represented explicitly.
 *   - Contours are limited to 5, 10, and 15 minutes.
 * AI AGENT NOTES:  - Coordinates are always EPSG:4326 [longitude, latitude].
 *   - Never synthesize Tier-0 network contours when the provider is unavailable.
 * ============================================================
 */

import type { Wgs84Coord } from './spatial';

export type AccessibilityMinutes = 5 | 10 | 15;
export type FreightMinutes = 15 | 30 | 45;
export type ValhallaCosting = 'pedestrian' | 'truck' | 'auto';
export type AccessibilityStatus = 'available' | 'unavailable' | 'timeout';
export type AccessibilityEvidenceTier = 'Tier 0' | 'unavailable';

export type AmenityCategory =
  | 'schools'
  | 'healthcare'
  | 'groceryRetail'
  | 'publicParks'
  | 'mycitiBusStops'
  | 'railStations'
  | 'universityCampuses';

export interface AccessibilityAmenity {
  id: string;
  category: AmenityCategory;
  geometry: GeoJSON.Feature<GeoJSON.Point>;
  properties?: Record<string, unknown>;
}

export interface AccessibilityNetworkRequest {
  origin: Wgs84Coord;
  minutes: readonly AccessibilityMinutes[];
  mode: 'walking';
  costing?: ValhallaCosting;
  timeoutMs: number;
}

export interface FreightNetworkRequest {
  origin: Wgs84Coord;
  minutes?: readonly FreightMinutes[];
  costing: 'truck' | 'auto';
  timeoutMs: number;
}

export interface FreightContourSet {
  minutes15: GeoJSON.Feature<GeoJSON.Polygon>;
  minutes30: GeoJSON.Feature<GeoJSON.Polygon>;
  minutes45: GeoJSON.Feature<GeoJSON.Polygon>;
  costing: 'truck' | 'auto';
  networkVersion: string;
}

export interface AvailableFreightContourResult {
  status: 'available';
  contours: FreightContourSet;
}

export type FreightContourResult =
  | AvailableFreightContourResult
  | UnavailableNetworkContourResult;

export interface ValhallaMatrixRequest {
  origin: Wgs84Coord;
  targets: ReadonlyArray<{ id: string; coordinates: Wgs84Coord }>;
  costing: 'truck' | 'auto';
  timeoutMs: number;
}

export interface ValhallaMatrixEntry {
  targetId: string;
  durationMinutes: number | null;
  distanceKm: number | null;
}

export type ValhallaMatrixResult =
  | {
      status: 'available';
      costing: 'truck' | 'auto';
      networkVersion: string;
      entries: ValhallaMatrixEntry[];
    }
  | {
      status: 'unavailable' | 'timeout';
      reason: string;
      networkVersion?: string;
    };

export interface NetworkContourSet {
  minutes5: GeoJSON.Feature<GeoJSON.Polygon>;
  minutes10: GeoJSON.Feature<GeoJSON.Polygon>;
  minutes15: GeoJSON.Feature<GeoJSON.Polygon>;
  networkVersion: string;
}

export interface AvailableNetworkContourResult {
  status: 'available';
  contours: NetworkContourSet;
}

export interface UnavailableNetworkContourResult {
  status: 'unavailable' | 'timeout';
  reason: string;
  networkVersion?: string;
}

export type NetworkContourResult =
  | AvailableNetworkContourResult
  | UnavailableNetworkContourResult;

export interface AccessibilityNetworkProvider {
  getContours(request: AccessibilityNetworkRequest): Promise<NetworkContourResult>;
}

export interface AccessibilityAmenityCounts {
  schools: number;
  healthcare: number;
  groceryRetail: number;
  publicParks: number;
  mycitiBusStops: number;
  railStations: number;
  universityCampuses?: number;
}

export interface AccessibilityScorecard {
  parcelSg26: string;
  status: AccessibilityStatus;
  walkScore15Min: number | null;
  transitScore15Min: number | null;
  amenitiesWithin15MinWalk: AccessibilityAmenityCounts;
  isochroneContours: NetworkContourSet | null;
  provenance: {
    networkVersion: string;
    evidenceTier: AccessibilityEvidenceTier;
  };
  unavailableReason?: string;
}

export interface PublicAccessibilityAmenityCounts {
  schools: number;
  healthcare: number;
  groceryRetail: number;
  publicParks: number;
  mycitiBusStops: number;
  railStations: number;
}

export interface PublicCampusWalkBandSummary {
  id: string;
  institution: 'UCT' | 'CPUT' | 'UWC' | 'Stellenbosch University';
  campusName: string;
  municipality: 'City of Cape Town' | 'Stellenbosch';
  walkBandMinutes: AccessibilityMinutes;
}

export interface PublicAccessibilitySummary {
  parcelSg26: string;
  status: AccessibilityStatus;
  walkScore15Min: number | null;
  transitScore15Min: number | null;
  amenitiesWithin15MinWalk: PublicAccessibilityAmenityCounts;
  campusesWithin15Min?: PublicCampusWalkBandSummary[];
  nearestWalkableCampus?: PublicCampusWalkBandSummary | null;
  provenance: {
    networkVersion: string;
  };
  unavailableReason?: string;
}
