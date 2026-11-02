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
import centroid from '@turf/centroid';
import { point, polygon } from '@turf/helpers';
import type { Feature, FeatureCollection, Polygon, MultiPolygon } from 'geojson';
import type {
  HazardType,
  HazardCitation,
  HazardZoneProperties,
  HazardIntersectionDetail,
  EnvironmentalHazardResult,
  IEnvironmentalHazardService,
} from '@/types/environmentalHazard';
import {
  HAZARD_CITATIONS,
  ENVIRONMENTAL_DISCLAIMERS,
} from '@/types/environmentalHazard';
import { EnvironmentalHazardRepository } from './EnvironmentalHazardRepository';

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

/**
 * Validates South African cadastre SG26 identifiers.
 */
export function isValidSg26(code: string): boolean {
  if (!code || typeof code !== 'string') return false;
  const clean = code.trim().toUpperCase();
  return /^[A-Z0-9]{18,26}$/.test(clean);
}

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
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined
  ): EnvironmentalHazardResult {
    const evaluatedAt = new Date().toISOString();

    let lng: number | null = null;
    let lat: number | null = null;

    if (Array.isArray(lngLat) && lngLat.length >= 2) {
      lng = Number(lngLat[0]);
      lat = Number(lngLat[1]);
    } else if (
      typeof lngLat === 'object' &&
      lngLat !== null &&
      'lng' in lngLat &&
      'lat' in lngLat
    ) {
      lng = Number((lngLat as { lng: number; lat: number }).lng);
      lat = Number((lngLat as { lng: number; lat: number }).lat);
    }

    // Guard against invalid coordinates and Null Island [0, 0]
    if (
      lng === null ||
      lat === null ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90 ||
      (Math.abs(lng) < 1e-4 && Math.abs(lat) < 1e-4)
    ) {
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
      };
    }

    try {
      const evalPt = point([lng, lat]);
      const hazardFeatures = this.repository.getAllHazards();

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
        citations: [HAZARD_CITATIONS.flood_1_100, HAZARD_CITATIONS.coastal_setback_25yr],
        evaluatedAt,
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

      for (const hazard of hazardFeatures) {
        const hazardPoly = polygon(hazard.geometry.coordinates);
        if (booleanIntersects(feature, hazardPoly)) {
          intersectingHazards.push({
            hazardId: hazard.properties.hazardId,
            hazardType: hazard.properties.hazardType,
            category: hazard.properties.category,
            recurrenceIntervalYears: hazard.properties.recurrenceIntervalYears,
            watercourseOrReach: hazard.properties.watercourseOrReach,
            distanceMeters: 0,
            developmentRestricted: hazard.properties.developmentRestricted,
            citation: HAZARD_CITATIONS[hazard.properties.hazardType],
          });
        }
      }

      if (intersectingHazards.length > 0) {
        intersectingHazards.sort((a, b) => {
          const rankA = HAZARD_PRECEDENCE[a.hazardType] ?? 99;
          const rankB = HAZARD_PRECEDENCE[b.hazardType] ?? 99;
          return rankA - rankB;
        });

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
        };
      }

      // If not directly intersecting, evaluate centroid
      const c = centroid(feature);
      return this.evaluateCoordinate(c.geometry.coordinates as [number, number]);
    } catch {
      return this.evaluateCoordinate(null);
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
    lngLat: [number, number] | { lat: number; lng: number } | null | undefined
  ): EnvironmentalHazardResult {
    return new EnvironmentalHazardService().evaluateCoordinate(lngLat);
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
   * Adapts an EnvironmentalHazardResult to StatutoryHardBlockerService subScreeners format.
   */
  public static toBlockerContext(result: EnvironmentalHazardResult): {
    verdict: 'HAZARD_INTERSECTS' | 'BUFFER_PROXIMITY' | 'NO_MAPPED_INTERSECTION';
    hazardTypes: Array<'100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'>;
  } {
    const hazardTypes: Array<'100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'> = [];

    for (const h of result.allHazards) {
      if (h.hazardType === 'flood_1_100') {
        hazardTypes.push('100YR_FLOOD');
      } else if (h.hazardType === 'coastal_setback_25yr') {
        hazardTypes.push('COASTAL_HIGH_HAZARD');
      } else if (h.hazardType === 'coastal_setback_100yr' || h.hazardType === 'hwm_buffer_100m') {
        hazardTypes.push('COASTAL_CPZ');
      }
    }

    const verdict =
      result.verdict === 'HAZARD_INTERSECTS'
        ? 'HAZARD_INTERSECTS'
        : result.verdict === 'BUFFER_PROXIMITY'
          ? 'BUFFER_PROXIMITY'
          : 'NO_MAPPED_INTERSECTION';

    return {
      verdict,
      hazardTypes,
    };
  }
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

  // 3. Extract coordinates: prefer request body coordinates, fallback to parcelsStore
  let coords: [number, number] | null = null;
  if (
    Array.isArray(req.body?.coordinates) &&
    req.body.coordinates.length >= 2 &&
    Number.isFinite(req.body.coordinates[0]) &&
    Number.isFinite(req.body.coordinates[1])
  ) {
    coords = [req.body.coordinates[0], req.body.coordinates[1]];
  } else if (deps?.parcelsStore) {
    if (Array.isArray(deps.parcelsStore)) {
      const match = deps.parcelsStore.find(
        (p) =>
          p.id === rawSg26 ||
          p.properties?.SG26_CODE === rawSg26 ||
          p.properties?.prcl_key === rawSg26
      );
      if (match?.center && Number.isFinite(match.center.lng) && Number.isFinite(match.center.lat)) {
        coords = [match.center.lng, match.center.lat];
      } else if (match?.centroidLng && match?.centroidLat) {
        coords = [match.centroidLng, match.centroidLat];
      } else if (match?.lngLat) {
        coords = [match.lngLat[0], match.lngLat[1]];
      }
    } else if (typeof deps.parcelsStore.getBySg26 === 'function') {
      const parcel = deps.parcelsStore.getBySg26(rawSg26);
      if (parcel?.center && Number.isFinite(parcel.center.lng) && Number.isFinite(parcel.center.lat)) {
        coords = [parcel.center.lng, parcel.center.lat];
      }
    }
  }

  const service = deps?.service ?? new EnvironmentalHazardService();
  const evaluation = service.evaluateCoordinate(coords);

  res.status(200).json(evaluation);
}
