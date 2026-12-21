/**
 * ============================================================
 * FILE: src/services/neighborhoodProfile.ts
 * PURPOSE:
 *   Domain service for spatial computation, proximity derivation,
 *   and evidence-backed aggregation for CapeWise Neighborhood Profile
 *   and Accessibility Intelligence.
 *
 * RESPONSIBILITIES:
 *   - Extract representative WGS84 point from parcel geometry using Turf pointOnFeature
 *   - Generate search buffer polygon using Turf circle in EPSG:4326
 *   - Calculate exact straight-line geodesic distance (meters) via Turf distance
 *   - Identify nearest place per canonical category and assemble NearestCategoryIndicator
 *   - Group places into CategorySummary with count, nearest distance, and transit caveats
 *   - Generate GeoJSON FeatureCollection for MapLibre canvas rendering with category styling
 *   - Generate structured EvidenceItem records with provenance and tier classification
 *   - Enforce routeDistanceMeters: null with routeUnavailableReason: 'routes_api_unconfigured'
 *   - Enforce zero composite scores in v1 (only transparent per-category indicators)
 *
 * ARCHITECTURE ROLE:
 *   Core domain computation layer bridging raw Places/OSM data from server routes
 *   or fixtures to client UI components (NeighborhoodStudio) and agent tools.
 *
 * KEY ELEMENTS:
 *   - extractRepresentativePoint
 *   - generateSearchBufferCircle
 *   - calculateStraightLineDistanceMeters
 *   - buildCategorySummaries
 *   - buildNearestCategoryIndicators
 *   - buildAmenityGeoJson
 *   - calculateNeighborhoodProfile
 *
 * DEPENDENCIES:
 *   - @turf/point-on-feature (pointOnFeature), @turf/circle (circle),
 *     @turf/distance (distance), @turf/helpers (point)
 *   - src/types/neighborhood (PlaceRecord, CategorySummary, NearestCategoryIndicator, NeighborhoodProfileResult)
 *   - src/services/neighborhood/categoryMap (CATEGORY_PLACE_TYPES, CATEGORY_LABELS, CATEGORY_COVERAGE_CAVEATS)
 *
 * DATA FLOW:
 *   Input: Parcel feature or centroid [lon, lat], radiusMeters {800, 1500, 3000}, PlaceRecord[]
 *   Output: Complete NeighborhoodProfileResult and MapLibre GeoJSON FeatureCollection
 *
 * CHANGE NOTES:
 *   - 2026-11-01 (PERF-005): the four Turf functions are imported from their own
 *     `@turf/*` subpackages instead of the `@turf/turf` barrel. Binding names are
 *     unchanged, so every call site is byte-identical (tree-shaking only).
 *   - 2026-09-13: Initial implementation per Operating Contract §2, §3, & Slice 2.
 *     Enforces routeDistanceMeters: null with explicit reason. Zero composite score.
 *     Categorizes Google Places POIs as 'provider' tier.
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly be [longitude, latitude] (EPSG:4326).
 *   - Reject Null-Island [0,0] coordinates before any spatial calculations.
 *   - Turf distance takes [lon, lat] and computes geodesic distance using WGS84 earth.
 * ============================================================
 */

import pointOnFeature from '@turf/point-on-feature';
import circle from '@turf/circle';
import distance from '@turf/distance';
import { point } from '@turf/helpers';
import type { Feature, FeatureCollection, Geometry, Point, Polygon } from 'geojson';
import {
  assertValidWgs84Coord,
  PlaceRecord,
  CategorySummary,
  NearestCategoryIndicator,
  NeighborhoodProfileResult,
  AllowedRadius,
  ALLOWED_RADII,
} from '../types/neighborhood';
import {
  AmenityCategory,
  CATEGORY_PLACE_TYPES,
  CATEGORY_LABELS,
  CATEGORY_COVERAGE_CAVEATS,
  isAllowedRadius,
} from './neighborhood/categoryMap';

/**
 * Extracts a representative coordinate [lon, lat] guaranteed to lie on or within
 * the parcel geometry using Turf.js pointOnFeature. Falls back to centroid or
 * raw coordinates if already a Point.
 */
export function extractRepresentativePoint(
  geometryOrFeature: Feature<Geometry> | Geometry | [number, number]
): [number, number] {
  // Direct [lon, lat] array
  if (
    Array.isArray(geometryOrFeature) &&
    geometryOrFeature.length === 2 &&
    typeof geometryOrFeature[0] === 'number' &&
    typeof geometryOrFeature[1] === 'number'
  ) {
    const coord: [number, number] = [geometryOrFeature[0], geometryOrFeature[1]];
    assertValidWgs84Coord(coord);
    return coord;
  }

  // Feature or Geometry object
  const geom: Geometry =
    (geometryOrFeature as Feature<Geometry>).type === 'Feature'
      ? (geometryOrFeature as Feature<Geometry>).geometry
      : (geometryOrFeature as Geometry);

  if (!geom || !geom.type) {
    throw new Error('SpatialBoundaryFailure: invalid or undefined geometry object');
  }

  if (geom.type === 'Point') {
    const coords = (geom as Point).coordinates;
    const coord: [number, number] = [coords[0], coords[1]];
    assertValidWgs84Coord(coord);
    return coord;
  }

  // Polygon, MultiPolygon, etc. -> pointOnFeature ensures point is inside geometry
  const featureWrapper: Feature<Geometry> = {
    type: 'Feature',
    properties: {},
    geometry: geom,
  };

  const representative = pointOnFeature(featureWrapper);
  const coords = representative.geometry.coordinates;
  const coord: [number, number] = [coords[0], coords[1]];
  assertValidWgs84Coord(coord);
  return coord;
}

/**
 * Generates an EPSG:4326 GeoJSON Polygon circle around a representative point
 * for visualization on MapLibre.
 */
export function generateSearchBufferCircle(
  center: [number, number],
  radiusMeters: AllowedRadius
): Feature<Polygon> {
  assertValidWgs84Coord(center);
  if (!isAllowedRadius(radiusMeters)) {
    throw new Error(`Invalid radius ${radiusMeters}. Allowed values: ${ALLOWED_RADII.join(', ')}`);
  }

  // Turf circle takes radius in kilometers
  const radiusKm = radiusMeters / 1000;
  return circle(center, radiusKm, {
    steps: 64,
    units: 'kilometers',
    properties: {
      radiusMeters,
      center,
      type: 'neighborhood_search_buffer',
    },
  });
}

/**
 * Calculates straight-line geodesic distance between two EPSG:4326 coordinates in meters.
 * Uses Turf.js distance (Haversine formula on WGS84 ellipsoid).
 */
export function calculateStraightLineDistanceMeters(
  from: [number, number],
  to: [number, number]
): number {
  assertValidWgs84Coord(from);
  assertValidWgs84Coord(to);

  const fromPt = point(from);
  const toPt = point(to);
  const distKm = distance(fromPt, toPt, { units: 'kilometers' });
  return Math.round(distKm * 1000);
}

/**
 * Groups places into category summaries with counts, nearest distance, and transit caveats.
 */
export function buildCategorySummaries(
  center: [number, number],
  places: PlaceRecord[]
): CategorySummary[] {
  assertValidWgs84Coord(center);

  const categories = Object.keys(CATEGORY_PLACE_TYPES) as AmenityCategory[];

  return categories.map((cat) => {
    const label = CATEGORY_LABELS[cat] || cat;
    const catPlaces = places
      .filter((p) => p.category === cat)
      .map((p) => {
        // Recalculate straight-line distance relative to parcel center
        const straightDist = calculateStraightLineDistanceMeters(center, p.location);
        return {
          ...p,
          straightLineDistanceMeters: straightDist,
          routeDistanceMeters: null,
          routeDurationMinutes: null,
          routeUnavailableReason: 'routes_api_unconfigured',
        };
      })
      .sort((a, b) => a.straightLineDistanceMeters - b.straightLineDistanceMeters);

    const nearestPlace = catPlaces[0] || null;
    const nearestStraightLineDistanceMeters = nearestPlace
      ? nearestPlace.straightLineDistanceMeters
      : null;

    return {
      category: cat,
      label,
      count: catPlaces.length,
      nearestPlace,
      nearestStraightLineDistanceMeters,
      routeDistanceMeters: null,
      routeUnavailableReason: 'routes_api_unconfigured',
      places: catPlaces,
      caveat: CATEGORY_COVERAGE_CAVEATS[cat],
    };
  });
}

/**
 * Builds non-composite, transparent nearest category proximity indicators.
 * Per Operating Contract §2, no weighted composite score is computed in v1.
 */
export function buildNearestCategoryIndicators(
  summaries: CategorySummary[]
): NearestCategoryIndicator[] {
  return summaries.map((s) => ({
    category: s.category,
    label: s.label,
    nearestPlaceName: s.nearestPlace ? s.nearestPlace.name : null,
    straightLineDistanceMeters: s.nearestStraightLineDistanceMeters,
    routeDistanceMeters: null,
    routeDurationMinutes: null,
    routeUnavailableReason: 'routes_api_unconfigured',
  }));
}

/**
 * Generates a GeoJSON FeatureCollection of Point features from places for MapLibre rendering.
 */
export function buildAmenityGeoJson(places: PlaceRecord[]): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: places.map((p) => ({
      type: 'Feature',
      id: p.id,
      geometry: {
        type: 'Point',
        coordinates: p.location,
      },
      properties: {
        id: p.id,
        name: p.name,
        category: p.category,
        primaryType: p.primaryType,
        formattedAddress: p.formattedAddress,
        straightLineDistanceMeters: p.straightLineDistanceMeters,
        routeDistanceMeters: null,
        routeUnavailableReason: 'routes_api_unconfigured',
        rating: p.rating,
        userRatingCount: p.userRatingCount,
        websiteUri: p.websiteUri,
        tier: p.tier,
        source: p.source,
      },
    })),
  };
}

/**
 * Computes complete NeighborhoodProfileResult from a parcel representative point,
 * search radius, and raw or fetched PlaceRecord entries.
 */
export function calculateNeighborhoodProfile(
  parcelId: string,
  center: [number, number],
  radiusMeters: AllowedRadius,
  places: PlaceRecord[],
  provider: 'google-places' | 'osm' | 'fixture' | 'hybrid' = 'google-places',
  cached: boolean = false
): NeighborhoodProfileResult {
  assertValidWgs84Coord(center);
  if (!isAllowedRadius(radiusMeters)) {
    throw new Error(
      `Invalid radius ${radiusMeters}. Allowed search radii are: ${ALLOWED_RADII.join(', ')}`
    );
  }

  const summaries = buildCategorySummaries(center, places);
  const nearestIndicators = buildNearestCategoryIndicators(summaries);
  const totalAmenitiesCount = summaries.reduce((acc, s) => acc + s.count, 0);

  // Generate structured EvidenceItem records for evidence engine
  const evidence: Array<{
    id: string;
    tier: 0 | 1 | 2 | 'provider';
    source: string;
    claim: string;
  }> = [];

  // Tier-0 evidence: straight-line distance computed locally via Turf
  evidence.push({
    id: `ev-straightline-${parcelId}-${radiusMeters}`,
    tier: 0,
    source: 'computed-turf',
    claim: `Straight-line geodesic distance computed using Turf.js on WGS84 mean earth radius within ${radiusMeters}m buffer.`,
  });

  // Provider evidence: Google Places or OSM POI records
  for (const s of summaries) {
    if (s.nearestPlace) {
      evidence.push({
        id: `ev-amenity-${s.category}-${s.nearestPlace.id}`,
        tier: s.nearestPlace.tier,
        source: s.nearestPlace.source,
        claim: `Nearest ${s.label.toLowerCase()} is ${s.nearestPlace.name} located ${s.nearestStraightLineDistanceMeters}m straight-line distance from parcel centroid.`,
      });
    }
  }

  return {
    parcelId,
    center,
    radiusMeters,
    categories: summaries,
    nearestIndicators,
    totalAmenitiesCount,
    provider,
    generatedAt: new Date().toISOString(),
    cached,
    evidence,
  };
}
