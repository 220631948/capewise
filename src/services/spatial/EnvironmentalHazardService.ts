/**
 * ============================================================
 * FILE: src/services/spatial/EnvironmentalHazardService.ts
 * PURPOSE:
 *   Domain spatial evaluation service for Environmental Floodlines,
 *   Coastal Setback Lines, and High-Water Mark statutory screening
 *   under the National Water Act (Act 36 of 1998 §144), NEM:ICMA
 *   (Act 24 of 2008 §15), and the City of Cape Town Coastal Management
 *   By-Law 2020.
 *
 * RESPONSIBILITIES:
 *   - Evaluate EPSG:4326 parcel coordinates against promulgated CoCT environmental hazards
 *   - Determine canonical tri-state verdict model under QDR-088:
 *     'HAZARD_INTERSECTS' | 'BUFFER_PROXIMITY' | 'NO_MAPPED_INTERSECTION' | 'UNKNOWN'
 *   - Multi-hazard precedence ranking:
 *     coastal_setback_25yr > coastal_setback_100yr > flood_1_100 > flood_1_50 > hwm_buffer_100m
 *   - Enforce surveyor-grade metric buffer proximity checks (100m metric buffer)
 *   - Enforce non-negotiable safe-harbor notices (Outside mapped hazards is never "flood-clear")
 *   - Guard against Null Island [0, 0] and invalid coordinates with UNKNOWN verdict
 *   - Provide evaluateParcelGeometry for GeoJSON parcel features
 *   - Expose Express route handler handleEnvironmentalHazardRequest
 *   - Provide toBlockerContext adapter for StatutoryHardBlockerService integration
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by PropertyOverviewCard, RightDetailDrawer,
 *   server.ts spatial routes, StatutoryHardBlockerService, and PDF Dossiers.
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon
 *   - @turf/point-to-polygon-distance
 *   - @turf/boolean-intersects
 *   - @turf/centroid
 *   - @turf/helpers
 *   - @/data/coctEnvironmentalHazards
 *   - @/services/spatial/EnvironmentalHazardRepository
 *   - @/types/environmentalHazard
 *   - ../permitwise/sg26 (isValidSg26)
 *
 * AI AGENT NOTES:
 *   - Coordinate order is strictly [longitude, latitude] (WGS84).
 *   - Modular @turf subpackages only (PERF-005 tree shaking discipline).
 *   - Never claims a parcel is "Clear", "Flood-Clear", or "Climate-Safe".
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import booleanIntersects from '@turf/boolean-intersects';
import buffer from '@turf/buffer';
import centroid from '@turf/centroid';
import { point, polygon } from '@turf/helpers';
import type { Feature, FeatureCollection, Polygon, MultiPolygon } from 'geojson';
import type {
  HazardType,
  HazardCategory,
  HazardCitation,
  HazardZoneProperties,
  HazardIntersectionDetail,
  EnvironmentalHazardResult,
  EnvironmentalHazardVerdict,
  EnvironmentalHazardEvaluationOptions,
  IEnvironmentalHazardService,
} from '@/types/environmentalHazard';
import {
  HAZARD_CITATIONS,
  ENVIRONMENTAL_DISCLAIMERS,
} from '@/types/environmentalHazard';
import {
  EnvironmentalHazardRepository,
  type PostgisEnvironmentalHazardRow,
} from './EnvironmentalHazardRepository';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';
import { isValidSg26 } from '../permitwise/sg26';

export { isValidSg26 };

/**
 * Multi-hazard precedence ranking (1 = highest priority / most restrictive).
 * Acute wave action & erosion (25yr) takes priority over 100yr sea level rise,
 * which takes priority over 1:100 regional floodlines, etc.
 */
const HAZARD_PRECEDENCE: Record<HazardType, number> = {
  coastal_setback_25yr: 1,
  coastal_setback_100yr: 2,
  flood_1_100: 3,
  flood_1_50: 4,
  hwm_buffer_100m: 5,
};

export class EnvironmentalHazardService implements IEnvironmentalHazardService {
  private repository: EnvironmentalHazardRepository;

  constructor(repository: EnvironmentalHazardRepository = EnvironmentalHazardRepository.getInstance()) {
    this.repository = repository;
  }

  /**
   * Evaluates coordinate against promulgated flood and coastal polygons.
   * Enforces EPSG:4326, guards against Null Island [0, 0], and never throws on bad inputs.
   */
  public evaluateCoordinate(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
    options?: EnvironmentalHazardEvaluationOptions
  ): EnvironmentalHazardResult {
    const evaluatedAt = new Date().toISOString();
    const includeCoastalSetback = options?.includeCoastalSetback ?? true;

    const coords = extractValidLngLat(lngLat, NULL_ISLAND_EPSILON_1E4);

    // Guard against invalid coordinates and Null Island [0, 0]
    if (!coords) {
      return {
        verdict: 'UNKNOWN',
        hazardIntersects: false,
        bufferProximity: false,
        primaryHazard: null,
        allHazards: [],
        nearestDistanceMeters: -1,
        statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.NULL_ISLAND_NOTICE,
        citations: [],
        evaluatedAt,
        datasetProvenance: {
          source: 'none://invalid-coordinates',
          mode: 'invalid_input',
          datasetVersion: 'n/a',
          authoritative: false,
          fallbackReason: 'Missing, out-of-range, or Null Island [0, 0] coordinates',
        },
      };
    }

    const [lng, lat] = coords;

    try {
      const evalPt = point([lng, lat]);
      const allFeatures = this.repository.getAllHazards();
      const hazardFeatures = includeCoastalSetback
        ? allFeatures
        : allFeatures.filter(
            (feature) =>
              feature.properties.category !== 'COASTAL_SETBACK' &&
              feature.properties.category !== 'HIGH_WATER_MARK'
          );

      const intersectingHazards: HazardIntersectionDetail[] = [];
      const proximalHazards: HazardIntersectionDetail[] = [];
      let minDistanceMeters = Infinity;

      for (const feature of hazardFeatures) {
        const poly = polygon(feature.geometry.coordinates);
        const isInside = booleanPointInPolygon(evalPt, poly);
        const distanceToBoundary = pointToPolygonDistance(evalPt, poly, { units: 'meters' });

        const citation = HAZARD_CITATIONS[feature.properties.hazardType];

        if (isInside || distanceToBoundary <= 0) {
          intersectingHazards.push({
            hazardId: feature.properties.hazardId,
            hazardType: feature.properties.hazardType,
            category: feature.properties.category,
            recurrenceIntervalYears: feature.properties.recurrenceIntervalYears,
            watercourseOrReach: feature.properties.watercourseOrReach,
            distanceMeters: 0,
            developmentRestricted: feature.properties.developmentRestricted,
            citation,
          });
          minDistanceMeters = 0;
        } else {
          if (distanceToBoundary < minDistanceMeters) {
            minDistanceMeters = distanceToBoundary;
          }

          if (distanceToBoundary <= 100.0) {
            proximalHazards.push({
              hazardId: feature.properties.hazardId,
              hazardType: feature.properties.hazardType,
              category: feature.properties.category,
              recurrenceIntervalYears: feature.properties.recurrenceIntervalYears,
              watercourseOrReach: feature.properties.watercourseOrReach,
              distanceMeters: Math.max(1, Math.round(distanceToBoundary)),
              developmentRestricted: false, // Proximity triggers heightened review, not automatic restriction
              citation,
            });
          }
        }
      }

      // Sort by precedence ranking (most restrictive first)
      const sortByPrecedence = (a: HazardIntersectionDetail, b: HazardIntersectionDetail) => {
        const rankA = HAZARD_PRECEDENCE[a.hazardType] ?? 99;
        const rankB = HAZARD_PRECEDENCE[b.hazardType] ?? 99;
        if (rankA !== rankB) return rankA - rankB;
        return a.distanceMeters - b.distanceMeters;
      };

      // Case 1: Direct Hazard Intersection
      if (intersectingHazards.length > 0) {
        intersectingHazards.sort(sortByPrecedence);
        const primary = intersectingHazards[0];
        const uniqueCitations = deduplicateCitations(intersectingHazards.map((h) => h.citation));

        return {
          verdict: 'HAZARD_INTERSECTS',
          hazardIntersects: true,
          bufferProximity: false,
          primaryHazard: primary,
          allHazards: intersectingHazards,
          nearestDistanceMeters: 0,
          statutoryNotice: `${ENVIRONMENTAL_DISCLAIMERS.HAZARD_INTERSECTS_NOTICE} [${primary.watercourseOrReach} - ${primary.citation.statute}].`,
          citations: uniqueCitations,
          evaluatedAt,
          datasetProvenance: this.repository.getInMemoryProvenance(),
        };
      }

      // Case 2: 100m Buffer Proximity
      if (proximalHazards.length > 0) {
        proximalHazards.sort(sortByPrecedence);
        const primary = proximalHazards[0];
        const uniqueCitations = deduplicateCitations(proximalHazards.map((h) => h.citation));

        return {
          verdict: 'BUFFER_PROXIMITY',
          hazardIntersects: false,
          bufferProximity: true,
          primaryHazard: primary,
          allHazards: proximalHazards,
          nearestDistanceMeters: Math.max(1, Math.round(minDistanceMeters)),
          statutoryNotice: `${ENVIRONMENTAL_DISCLAIMERS.BUFFER_PROXIMITY_NOTICE} [Nearest hazard: ${primary.watercourseOrReach} at ${primary.distanceMeters}m].`,
          citations: uniqueCitations,
          evaluatedAt,
          datasetProvenance: this.repository.getInMemoryProvenance(),
        };
      }

      // Case 3: Beyond 100m Mapped Hazards (Caveat Applies)
      return {
        verdict: 'NO_MAPPED_INTERSECTION',
        hazardIntersects: false,
        bufferProximity: false,
        primaryHazard: null,
        allHazards: [],
        nearestDistanceMeters: Number.isFinite(minDistanceMeters)
          ? Math.max(101, Math.round(minDistanceMeters))
          : 9999,
        statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT,
        citations: includeCoastalSetback
          ? [HAZARD_CITATIONS.flood_1_100, HAZARD_CITATIONS.coastal_setback_25yr]
          : [HAZARD_CITATIONS.flood_1_100],
        evaluatedAt,
        datasetProvenance: this.repository.getInMemoryProvenance(),
      };
    } catch {
      return {
        verdict: 'UNKNOWN',
        hazardIntersects: false,
        bufferProximity: false,
        primaryHazard: null,
        allHazards: [],
        nearestDistanceMeters: -1,
        statutoryNotice: 'Environmental spatial evaluation error degraded gracefully.',
        citations: [],
        evaluatedAt,
        datasetProvenance: {
          source: 'local://coctEnvironmentalHazards',
          mode: 'invalid_input',
          datasetVersion: 'CoCT-EnvironmentalHazards-Seed-2024.1',
          authoritative: false,
          fallbackReason: 'Unexpected spatial evaluation exception',
        },
      };
    }
  }

  /**
   * Evaluates an Erf parcel boundary GeoJSON feature against hazard polygons.
   */
  public evaluateParcelGeometry(
    feature: Feature<Polygon | MultiPolygon>
  ): EnvironmentalHazardResult {
    if (!feature || !feature.geometry) {
      return this.evaluateCoordinate(null);
    }

    try {
      const hazardFeatures = this.repository.getAllHazards();
      const intersectingHazards: HazardIntersectionDetail[] = [];
      const proximalHazards: HazardIntersectionDetail[] = [];
      let minDistanceMeters = Infinity;

      for (const hazard of hazardFeatures) {
        const hazardPoly = polygon(hazard.geometry.coordinates);
        const citation = HAZARD_CITATIONS[hazard.properties.hazardType];

        // 1. Direct boundary intersection check
        if (booleanIntersects(feature, hazardPoly)) {
          intersectingHazards.push({
            hazardId: hazard.properties.hazardId,
            hazardType: hazard.properties.hazardType,
            category: hazard.properties.category,
            recurrenceIntervalYears: hazard.properties.recurrenceIntervalYears,
            watercourseOrReach: hazard.properties.watercourseOrReach,
            distanceMeters: 0,
            developmentRestricted: hazard.properties.developmentRestricted,
            citation,
          });
          minDistanceMeters = 0;
        } else {
          // 2. Compute minimum boundary distance between parcel coordinates and hazard polygon
          let hazardDist = Infinity;
          const rings: [number, number][][] =
            feature.geometry.type === 'Polygon'
              ? (feature.geometry.coordinates as [number, number][][])
              : feature.geometry.type === 'MultiPolygon'
                ? (feature.geometry.coordinates as [number, number][][][]).flat()
                : [];

          for (const ring of rings) {
            for (const coord of ring) {
              const d = pointToPolygonDistance(point(coord), hazardPoly, { units: 'meters' });
              if (d > 0 && d < hazardDist) {
                hazardDist = d;
              }
            }
          }

          // Also probe hazard vertices distance to parcel boundary
          for (const ring of hazardPoly.geometry.coordinates) {
            for (const coord of ring) {
              const d = pointToPolygonDistance(point(coord), feature as any, { units: 'meters' });
              if (d > 0 && d < hazardDist) {
                hazardDist = d;
              }
            }
          }

          if (hazardDist < minDistanceMeters) {
            minDistanceMeters = hazardDist;
          }

          // 100m metric buffer proximity check
          const isBufferedIntersection =
            hazardDist <= 100.0 ||
            booleanIntersects(feature, buffer(hazardPoly, 100, { units: 'meters' }) as any);

          if (isBufferedIntersection) {
            proximalHazards.push({
              hazardId: hazard.properties.hazardId,
              hazardType: hazard.properties.hazardType,
              category: hazard.properties.category,
              recurrenceIntervalYears: hazard.properties.recurrenceIntervalYears,
              watercourseOrReach: hazard.properties.watercourseOrReach,
              distanceMeters: Math.max(1, Math.round(hazardDist <= 100 ? hazardDist : 100)),
              developmentRestricted: false,
              citation,
            });
          }
        }
      }

      // Precedence ranking
      const sortByPrecedence = (a: HazardIntersectionDetail, b: HazardIntersectionDetail) => {
        const rankA = HAZARD_PRECEDENCE[a.hazardType] ?? 99;
        const rankB = HAZARD_PRECEDENCE[b.hazardType] ?? 99;
        if (rankA !== rankB) return rankA - rankB;
        return a.distanceMeters - b.distanceMeters;
      };

      if (intersectingHazards.length > 0) {
        intersectingHazards.sort(sortByPrecedence);
        const primary = intersectingHazards[0];
        return {
          verdict: 'HAZARD_INTERSECTS',
          hazardIntersects: true,
          bufferProximity: false,
          primaryHazard: primary,
          allHazards: intersectingHazards,
          nearestDistanceMeters: 0,
          statutoryNotice: `${ENVIRONMENTAL_DISCLAIMERS.HAZARD_INTERSECTS_NOTICE} [${primary.watercourseOrReach} - ${primary.citation.statute}].`,
          citations: deduplicateCitations(intersectingHazards.map((h) => h.citation)),
          evaluatedAt: new Date().toISOString(),
          datasetProvenance: this.repository.getInMemoryProvenance(),
        };
      }

      if (proximalHazards.length > 0) {
        proximalHazards.sort(sortByPrecedence);
        const primary = proximalHazards[0];
        return {
          verdict: 'BUFFER_PROXIMITY',
          hazardIntersects: false,
          bufferProximity: true,
          primaryHazard: primary,
          allHazards: proximalHazards,
          nearestDistanceMeters: Math.max(1, Math.round(minDistanceMeters <= 100 ? minDistanceMeters : 100)),
          statutoryNotice: `${ENVIRONMENTAL_DISCLAIMERS.BUFFER_PROXIMITY_NOTICE} [Nearest hazard: ${primary.watercourseOrReach} at ${primary.distanceMeters}m].`,
          citations: deduplicateCitations(proximalHazards.map((h) => h.citation)),
          evaluatedAt: new Date().toISOString(),
          datasetProvenance: this.repository.getInMemoryProvenance(),
        };
      }

      return {
        verdict: 'NO_MAPPED_INTERSECTION',
        hazardIntersects: false,
        bufferProximity: false,
        primaryHazard: null,
        allHazards: [],
        nearestDistanceMeters: Number.isFinite(minDistanceMeters)
          ? Math.max(101, Math.round(minDistanceMeters))
          : 9999,
        statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT,
        citations: [HAZARD_CITATIONS.flood_1_100, HAZARD_CITATIONS.coastal_setback_25yr],
        evaluatedAt: new Date().toISOString(),
        datasetProvenance: this.repository.getInMemoryProvenance(),
      };
    } catch {
      return this.evaluateCoordinate(null);
    }
  }

  /**
   * Async server-aware coordinate evaluation. Queries PostGIS
   * `public.evaluate_parcel_environmental_hazards` when a server database pool
   * is configured, degrading fail-closed to `UNKNOWN` on query failure rather
   * than claiming `NO_MAPPED_INTERSECTION`. Falls back explicitly to the
   * in-memory `COCT_ENVIRONMENTAL_HAZARDS` seed when no server pool is configured.
   */
  public async evaluateCoordinateAsync(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
    options?: EnvironmentalHazardEvaluationOptions
  ): Promise<EnvironmentalHazardResult> {
    const evaluatedAt = new Date().toISOString();
    const includeCoastalSetback = options?.includeCoastalSetback ?? true;
    const coords = extractValidLngLat(lngLat, NULL_ISLAND_EPSILON_1E4);

    if (!coords) {
      return this.evaluateCoordinate(lngLat, options);
    }

    if (!this.repository.isPostgisConfigured() || !includeCoastalSetback) {
      return this.evaluateCoordinate(coords, options);
    }

    const [lng, lat] = coords;
    const outcome = await this.repository.evaluateCoordinatePostgis(lng, lat);

    if (outcome.status === 'not_configured') {
      const fallback = this.evaluateCoordinate(coords, options);
      return {
        ...fallback,
        datasetProvenance: outcome.provenance,
      };
    }

    if (outcome.status === 'error') {
      return {
        verdict: 'UNKNOWN',
        hazardIntersects: false,
        bufferProximity: false,
        primaryHazard: null,
        allHazards: [],
        nearestDistanceMeters: -1,
        statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.POSTGIS_UNAVAILABLE_NOTICE,
        citations: [],
        evaluatedAt,
        datasetProvenance: outcome.provenance,
      };
    }

    return mapPostgisRowToHazardResult(outcome.row, outcome.provenance, evaluatedAt);
  }

  /**
   * Async server-aware parcel geometry evaluation. Uses PostGIS when configured
   * (evaluating the parcel centroid and degrading fail-closed to `UNKNOWN` on DB
   * error), or falls back to synchronous polygon evaluation against the in-memory seed.
   */
  public async evaluateParcelGeometryAsync(
    feature: Feature<Polygon | MultiPolygon>
  ): Promise<EnvironmentalHazardResult> {
    if (!feature || !feature.geometry) {
      return this.evaluateCoordinate(null);
    }

    if (!this.repository.isPostgisConfigured()) {
      return this.evaluateParcelGeometry(feature);
    }

    try {
      const centerFeature = centroid(feature);
      const centerCoords = centerFeature?.geometry?.coordinates;
      if (!Array.isArray(centerCoords) || centerCoords.length < 2) {
        return this.evaluateCoordinate(null);
      }
      return await this.evaluateCoordinateAsync([centerCoords[0], centerCoords[1]]);
    } catch {
      return {
        verdict: 'UNKNOWN',
        hazardIntersects: false,
        bufferProximity: false,
        primaryHazard: null,
        allHazards: [],
        nearestDistanceMeters: -1,
        statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.POSTGIS_UNAVAILABLE_NOTICE,
        citations: [],
        evaluatedAt: new Date().toISOString(),
        datasetProvenance: {
          source: 'postgis://public.planning_environmental_hazard_zones',
          mode: 'postgis_error',
          datasetVersion: 'PostGIS-planning_environmental_hazard_zones',
          authoritative: false,
          fallbackReason: 'Failed to derive parcel centroid for PostGIS evaluation',
        },
      };
    }
  }

  /**
   * Returns complete Environmental Hazard GeoJSON FeatureCollection for MapLibre rendering.
   */
  public getHazardBoundariesGeoJson(): FeatureCollection<Polygon, HazardZoneProperties> {
    return this.repository.getFeatureCollection();
  }

  /**
   * Static evaluation shortcut for coordinate.
   */
  public static evaluateCoordinate(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
    options?: EnvironmentalHazardEvaluationOptions
  ): EnvironmentalHazardResult {
    return new EnvironmentalHazardService().evaluateCoordinate(lngLat, options);
  }

  /**
   * Static evaluation shortcut for parcel geometry.
   */
  public static evaluateParcelGeometry(
    feature: Feature<Polygon | MultiPolygon>
  ): EnvironmentalHazardResult {
    return new EnvironmentalHazardService().evaluateParcelGeometry(feature);
  }

  /**
   * Static async evaluation shortcut for coordinate (PostGIS-backed on server).
   */
  public static async evaluateCoordinateAsync(
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined,
    options?: EnvironmentalHazardEvaluationOptions
  ): Promise<EnvironmentalHazardResult> {
    return new EnvironmentalHazardService().evaluateCoordinateAsync(lngLat, options);
  }

  /**
   * Static async evaluation shortcut for parcel geometry (PostGIS-backed on server).
   */
  public static async evaluateParcelGeometryAsync(
    feature: Feature<Polygon | MultiPolygon>
  ): Promise<EnvironmentalHazardResult> {
    return new EnvironmentalHazardService().evaluateParcelGeometryAsync(feature);
  }

  /**
   * Adapts an EnvironmentalHazardResult to StatutoryHardBlockerService subScreeners format.
   * Preserves UNKNOWN verdicts fail-closed without coercing to NO_MAPPED_INTERSECTION
   * and maps flood_1_50 into the dedicated 50YR_FLOOD hazard type.
   */
  public static toBlockerContext(result: EnvironmentalHazardResult): {
    verdict: 'HAZARD_INTERSECTS' | 'BUFFER_PROXIMITY' | 'NO_MAPPED_INTERSECTION' | 'UNKNOWN';
    hazardTypes: Array<'50YR_FLOOD' | '100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'>;
  } {
    const hazardTypes: Array<'50YR_FLOOD' | '100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'> = [];

    for (const h of result.allHazards) {
      if (h.hazardType === 'flood_1_50' && !hazardTypes.includes('50YR_FLOOD')) {
        hazardTypes.push('50YR_FLOOD');
      } else if (h.hazardType === 'flood_1_100' && !hazardTypes.includes('100YR_FLOOD')) {
        hazardTypes.push('100YR_FLOOD');
      } else if (h.hazardType === 'coastal_setback_25yr' && !hazardTypes.includes('COASTAL_HIGH_HAZARD')) {
        hazardTypes.push('COASTAL_HIGH_HAZARD');
      } else if (
        (h.hazardType === 'coastal_setback_100yr' || h.hazardType === 'hwm_buffer_100m') &&
        !hazardTypes.includes('COASTAL_CPZ')
      ) {
        hazardTypes.push('COASTAL_CPZ');
      }
    }

    const verdict: 'HAZARD_INTERSECTS' | 'BUFFER_PROXIMITY' | 'NO_MAPPED_INTERSECTION' | 'UNKNOWN' =
      result.verdict === 'HAZARD_INTERSECTS'
        ? 'HAZARD_INTERSECTS'
        : result.verdict === 'BUFFER_PROXIMITY'
          ? 'BUFFER_PROXIMITY'
          : result.verdict === 'NO_MAPPED_INTERSECTION'
            ? 'NO_MAPPED_INTERSECTION'
            : 'UNKNOWN';

    return {
      verdict,
      hazardTypes,
    };
  }
}

function hazardCategoryFromType(hazardType: HazardType): HazardCategory {
  if (hazardType === 'flood_1_50' || hazardType === 'flood_1_100') {
    return 'RIVERINE_FLOOD';
  }
  if (hazardType === 'hwm_buffer_100m') {
    return 'HIGH_WATER_MARK';
  }
  return 'COASTAL_SETBACK';
}

function isKnownHazardType(value: string | null | undefined): value is HazardType {
  return (
    value === 'flood_1_50' ||
    value === 'flood_1_100' ||
    value === 'coastal_setback_25yr' ||
    value === 'coastal_setback_100yr' ||
    value === 'hwm_buffer_100m'
  );
}

function isKnownVerdict(value: string | null | undefined): value is EnvironmentalHazardVerdict {
  return (
    value === 'HAZARD_INTERSECTS' ||
    value === 'BUFFER_PROXIMITY' ||
    value === 'NO_MAPPED_INTERSECTION' ||
    value === 'UNKNOWN'
  );
}

function mapPostgisRowToHazardResult(
  row: PostgisEnvironmentalHazardRow,
  provenance: NonNullable<EnvironmentalHazardResult['datasetProvenance']>,
  evaluatedAt: string
): EnvironmentalHazardResult {
  if (!isKnownVerdict(row.verdict) || row.verdict === 'UNKNOWN') {
    return {
      verdict: 'UNKNOWN',
      hazardIntersects: false,
      bufferProximity: false,
      primaryHazard: null,
      allHazards: [],
      nearestDistanceMeters: -1,
      statutoryNotice:
        row.statutory_notice || ENVIRONMENTAL_DISCLAIMERS.POSTGIS_UNAVAILABLE_NOTICE,
      citations: [],
      evaluatedAt,
      datasetProvenance: provenance,
    };
  }

  const rawDist = typeof row.distance_meters === 'number' && Number.isFinite(row.distance_meters)
    ? row.distance_meters
    : Number(row.distance_meters);
  const validDist = Number.isFinite(rawDist) ? rawDist : -1;

  if (row.verdict === 'NO_MAPPED_INTERSECTION') {
    return {
      verdict: 'NO_MAPPED_INTERSECTION',
      hazardIntersects: false,
      bufferProximity: false,
      primaryHazard: null,
      allHazards: [],
      nearestDistanceMeters: validDist >= 0 ? Math.max(101, Math.round(validDist)) : -1,
      statutoryNotice:
        row.statutory_notice || ENVIRONMENTAL_DISCLAIMERS.NO_MAPPED_INTERSECTION_CAVEAT,
      citations: [HAZARD_CITATIONS.flood_1_100, HAZARD_CITATIONS.coastal_setback_25yr],
      evaluatedAt,
      datasetProvenance: provenance,
    };
  }

  if (!isKnownHazardType(row.hazard_type)) {
    return {
      verdict: 'UNKNOWN',
      hazardIntersects: false,
      bufferProximity: false,
      primaryHazard: null,
      allHazards: [],
      nearestDistanceMeters: -1,
      statutoryNotice: ENVIRONMENTAL_DISCLAIMERS.POSTGIS_UNAVAILABLE_NOTICE,
      citations: [],
      evaluatedAt,
      datasetProvenance: {
        ...provenance,
        mode: 'postgis_error',
        authoritative: false,
        fallbackReason: `Unrecognized PostGIS hazard_type "${String(row.hazard_type)}"`,
      },
    };
  }

  const citation = HAZARD_CITATIONS[row.hazard_type];
  const distanceMeters =
    row.verdict === 'HAZARD_INTERSECTS'
      ? 0
      : validDist > 0
        ? Math.max(1, Math.round(validDist))
        : 1;

  const detail: HazardIntersectionDetail = {
    hazardId: row.hazard_id ?? `postgis-${row.hazard_type}`,
    hazardType: row.hazard_type,
    category: hazardCategoryFromType(row.hazard_type),
    recurrenceIntervalYears: row.recurrence_interval ?? null,
    watercourseOrReach: row.watercourse_or_reach ?? 'Mapped Environmental Hazard Zone',
    distanceMeters,
    developmentRestricted:
      row.verdict === 'HAZARD_INTERSECTS' ? Boolean(row.development_restricted ?? true) : false,
    citation,
  };

  if (row.verdict === 'HAZARD_INTERSECTS') {
    return {
      verdict: 'HAZARD_INTERSECTS',
      hazardIntersects: true,
      bufferProximity: false,
      primaryHazard: detail,
      allHazards: [detail],
      nearestDistanceMeters: 0,
      statutoryNotice:
        row.statutory_notice ||
        `${ENVIRONMENTAL_DISCLAIMERS.HAZARD_INTERSECTS_NOTICE} [${detail.watercourseOrReach} - ${citation.statute}].`,
      citations: [citation],
      evaluatedAt,
      datasetProvenance: provenance,
    };
  }

  return {
    verdict: 'BUFFER_PROXIMITY',
    hazardIntersects: false,
    bufferProximity: true,
    primaryHazard: detail,
    allHazards: [detail],
    nearestDistanceMeters: distanceMeters,
    statutoryNotice:
      row.statutory_notice ||
      `${ENVIRONMENTAL_DISCLAIMERS.BUFFER_PROXIMITY_NOTICE} [Nearest hazard: ${detail.watercourseOrReach} at ${distanceMeters}m].`,
    citations: [citation],
    evaluatedAt,
    datasetProvenance: provenance,
  };
}

/**
 * Helper to deduplicate citations array by statute + section.
 */
function deduplicateCitations(citations: HazardCitation[]): HazardCitation[] {
  const seen = new Set<string>();
  const out: HazardCitation[] = [];
  for (const c of citations) {
    const key = `${c.statute}::${c.section}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(c);
    }
  }
  return out;
}

/**
 * Route handler dependencies interface.
 */
export interface EnvironmentalHazardRouteDeps {
  parcelsStore?:
    | Array<{
        id?: string;
        erfNumber?: string;
        center?: { lng: number; lat: number };
        centroidLng?: number;
        centroidLat?: number;
        lngLat?: [number, number];
        properties?: Record<string, any>;
      }>
    | {
        getBySg26?: (sg26: string) => { center?: { lng: number; lat: number }; geometry?: any } | undefined;
      };
  service?: EnvironmentalHazardService;
}

/**
 * Express Route Handler: POST /api/spatial/parcels/:sg26/environmental-hazard
 * Guards: Authenticated standard_user or bearer token, valid SG26, rate limited.
 */
export async function handleEnvironmentalHazardRequest(
  req: {
    params: { sg26?: string };
    query?: { lng?: string | number; lat?: string | number; coordinates?: string | [number, number] };
    headers?: Record<string, string | string[] | undefined>;
    body?: { coordinates?: [number, number] };
    user?: { uid: string; email?: string; role?: string };
    auth?: { decodedToken?: { uid?: unknown } };
  },
  res: {
    status: (code: number) => { json: (body: unknown) => unknown };
    json: (body: unknown) => unknown;
    setHeader?: (name: string, value: string) => void;
  },
  deps?: EnvironmentalHazardRouteDeps
): Promise<void> {
  // 1. Fail-closed authentication check
  const authHeader = req.headers?.authorization;
  const hasBearer =
    typeof authHeader === 'string' &&
    authHeader.startsWith('Bearer ') &&
    authHeader.slice(7).trim().length > 0;
  const hasUser = Boolean(req.user?.uid || req.auth?.decodedToken?.uid);

  if (!hasBearer && !hasUser) {
    res.status(401).json({
      error: 'UNAUTHENTICATED',
      message: 'Authentication required to evaluate environmental hazards.',
    });
    return;
  }

  // 2. Validate SG26 code
  const rawSg26 = req.params.sg26 ?? '';
  if (!isValidSg26(rawSg26)) {
    res.status(400).json({
      error: 'INVALID_SG26',
      message: `Invalid 26-character South African SG26 cadastre code: "${rawSg26}".`,
    });
    return;
  }

  // 3. Extract coordinates: prefer request body coordinates, then query coordinates
  let rawCoords: unknown = req.body?.coordinates;
  if (!rawCoords && req.query) {
    if (req.query.lng !== undefined && req.query.lat !== undefined) {
      rawCoords = [Number(req.query.lng), Number(req.query.lat)];
    } else if (req.query.coordinates) {
      if (Array.isArray(req.query.coordinates)) {
        rawCoords = req.query.coordinates;
      } else if (typeof req.query.coordinates === 'string') {
        const parts = req.query.coordinates.split(',').map((p) => Number(p.trim()));
        if (parts.length >= 2) rawCoords = parts;
      }
    }
  }

  let parcelGeometry: Feature<Polygon | MultiPolygon> | null = null;
  let coords: [number, number] | null = null;

  if (rawCoords !== undefined) {
    if (
      !Array.isArray(rawCoords) ||
      rawCoords.length < 2 ||
      !Number.isFinite(Number(rawCoords[0])) ||
      !Number.isFinite(Number(rawCoords[1]))
    ) {
      res.status(400).json({
        error: 'INVALID_COORDINATES',
        message: 'Invalid coordinate payload: expected [longitude, latitude] numbers.',
      });
      return;
    }

    const lng = Number(rawCoords[0]);
    const lat = Number(rawCoords[1]);

    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      res.status(400).json({
        error: 'INVALID_COORDINATES',
        message: `Coordinates [${lng}, ${lat}] out of valid WGS84 range: longitude [-180, 180], latitude [-90, 90].`,
      });
      return;
    }

    if (Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4) {
      res.status(400).json({
        error: 'NULL_ISLAND_COORDINATES',
        message: 'Coordinates [0, 0] hit Null Island; valid geospatial location required.',
      });
      return;
    }

    coords = [lng, lat];
  } else if (deps?.parcelsStore) {
    let matchedParcel: any = null;
    if (Array.isArray(deps.parcelsStore)) {
      matchedParcel = deps.parcelsStore.find(
        (p) =>
          p.id === rawSg26 ||
          p.erfNumber === rawSg26 ||
          p.properties?.SG26_CODE === rawSg26 ||
          p.properties?.prcl_key === rawSg26
      );
    } else if (typeof deps.parcelsStore.getBySg26 === 'function') {
      matchedParcel = deps.parcelsStore.getBySg26(rawSg26);
    }

    if (matchedParcel) {
      if (
        matchedParcel.geometry &&
        (matchedParcel.geometry.type === 'Polygon' || matchedParcel.geometry.type === 'MultiPolygon')
      ) {
        parcelGeometry = matchedParcel as Feature<Polygon | MultiPolygon>;
      } else if (matchedParcel.center && Number.isFinite(matchedParcel.center.lng) && Number.isFinite(matchedParcel.center.lat)) {
        coords = [matchedParcel.center.lng, matchedParcel.center.lat];
      } else if (matchedParcel.centroidLng && matchedParcel.centroidLat) {
        coords = [matchedParcel.centroidLng, matchedParcel.centroidLat];
      } else if (matchedParcel.lngLat) {
        coords = [matchedParcel.lngLat[0], matchedParcel.lngLat[1]];
      }
    } else {
      res.status(404).json({
        error: 'PARCEL_NOT_FOUND',
        message: `Parcel with SG26 code "${rawSg26}" not found in cadastre store and no coordinates provided.`,
      });
      return;
    }
  }

  if (!coords && !parcelGeometry) {
    res.status(404).json({
      error: 'PARCEL_NOT_FOUND',
      message: `Parcel with SG26 code "${rawSg26}" has no resolvable coordinates or geometry.`,
    });
    return;
  }

  const service = deps?.service ?? new EnvironmentalHazardService();
  const evaluation = parcelGeometry
    ? await service.evaluateParcelGeometryAsync(parcelGeometry)
    : await service.evaluateCoordinateAsync(coords);

  res.status(200).json(evaluation);
}
