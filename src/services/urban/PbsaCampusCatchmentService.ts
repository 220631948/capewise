/**
 * ============================================================
 * FILE: src/services/urban/PbsaCampusCatchmentService.ts
 * PURPOSE:
 *   Fail-closed 5, 10, and 15-minute pedestrian campus catchment evaluator
 *   for Purpose-Built Student Accommodation (PBSA) screening across Cape Town
 *   and Stellenbosch (UCT, CPUT, UWC, Stellenbosch University).
 *
 * RESPONSIBILITIES:
 *   - Validate parcel origin in EPSG:4326 [lng, lat] via isValidWgs84Coord and nullIslandGuard
 *   - Delegate 5/10/15-minute pedestrian isochrone routing to AccessibilityScorecardService
 *     (backed by ValhallaNetworkProvider)
 *   - Propagate explicit 'unavailable' or 'timeout' states without synthesizing radial buffers
 *   - Classify verified Western Cape university campus anchors into 5, 10, or 15-minute
 *     walking catchment bands
 *   - Attach canonical COCT_ODP_LAYERS transit and WCG_SERVICES.planningCadastre provenance
 *
 * ARCHITECTURE ROLE:
 *   Isomorphic urban domain service consumed by PBSA screening workflows,
 *   PbsaStudentWorkbenchTab, and unit test suites.
 *
 * KEY ELEMENTS:
 *   - PbsaCampusCatchmentService
 *   - evaluateCampusCatchmentFromScorecard
 *   - PBSA_GIS_SOURCE_ENDPOINTS
 *   - PbsaCampusCatchmentResult, CampusWalkBandMatch
 *
 * DEPENDENCIES:
 *   - @turf/boolean-point-in-polygon, @turf/helpers (point)
 *   - ./AccessibilityScorecardService (AccessibilityScorecardService, validateOrigin)
 *   - ./LocalAmenityCatalog (WESTERN_CAPE_UNIVERSITY_CAMPUSES, getWesternCapeCampusAmenities)
 *   - ../../registry/gisEndpoints (COCT_ODP_LAYERS, WCG_SERVICES)
 *   - ../../types/accessibilityScorecard, ../../types/spatial
 *
 * DATA FLOW:
 *   Input: parcelSg26, origin [lng, lat], optional extra amenities
 *   Output: PbsaCampusCatchmentResult ('available' | 'unavailable' | 'timeout')
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for PBSA parcel screener and NSFAS bed-yield workbench.
 *
 * AI AGENT NOTES:
 *   - Coordinates are always EPSG:4326 [longitude, latitude]; reject [0, 0] before any query.
 *   - Never synthesize radial circles or fallback distances when routing is unavailable.
 * ============================================================
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { point } from '@turf/helpers';
import {
  AccessibilityScorecardService,
  validateOrigin,
  type AccessibilityScorecardOptions,
} from './AccessibilityScorecardService';
import {
  getWesternCapeCampusAmenities,
  WESTERN_CAPE_UNIVERSITY_CAMPUSES,
  type UniversityCampusAnchor,
} from './LocalAmenityCatalog';
import {
  COCT_ODP_LAYERS,
  WCG_SERVICES,
  type ArcGisLayerEndpoint,
} from '../../registry/gisEndpoints';
import type {
  AccessibilityAmenity,
  AccessibilityMinutes,
  AccessibilityScorecard,
  AccessibilityStatus,
} from '../../types/accessibilityScorecard';
import type { Wgs84Coord } from '../../types/spatial';

export interface PbsaGisSourceEndpoints {
  mycitiStops: ArcGisLayerEndpoint;
  trainStations: ArcGisLayerEndpoint;
  taxiRoutes: ArcGisLayerEndpoint;
  parkingPt1: ArcGisLayerEndpoint;
  planningCadastre: ArcGisLayerEndpoint;
}

export const PBSA_GIS_SOURCE_ENDPOINTS: PbsaGisSourceEndpoints = Object.freeze({
  mycitiStops: COCT_ODP_LAYERS.mycitiStops,
  trainStations: COCT_ODP_LAYERS.trainStations,
  taxiRoutes: COCT_ODP_LAYERS.taxiRoutes,
  parkingPt1: COCT_ODP_LAYERS.parkingPt1,
  planningCadastre: WCG_SERVICES.planningCadastre,
});

export interface CampusWalkBandMatch {
  id: string;
  institution: UniversityCampusAnchor['institution'];
  campusName: string;
  municipality: UniversityCampusAnchor['municipality'];
  coordinates?: Wgs84Coord;
  walkBandMinutes: AccessibilityMinutes | null;
}

export interface PbsaTransitSummary {
  mycitiBusStops15Min: number;
  railStations15Min: number;
  transitScore15Min: number | null;
  walkScore15Min: number | null;
}

export interface PbsaCampusCatchmentResult {
  parcelSg26: string;
  status: AccessibilityStatus;
  campuses: CampusWalkBandMatch[];
  campusesWithin15Min: CampusWalkBandMatch[];
  nearestWalkableCampus: CampusWalkBandMatch | null;
  transitWithin15Min: PbsaTransitSummary | null;
  gisSources: PbsaGisSourceEndpoints;
  provenance: AccessibilityScorecard['provenance'];
  unavailableReason?: string;
}

/**
 * Classifies verified Western Cape university campuses against a routed
 * 5/10/15-minute AccessibilityScorecard without fabricating radial buffers.
 */
export function evaluateCampusCatchmentFromScorecard(
  scorecard: AccessibilityScorecard
): PbsaCampusCatchmentResult {
  if (scorecard.status !== 'available' || !scorecard.isochroneContours) {
    return {
      parcelSg26: scorecard.parcelSg26,
      status: scorecard.status === 'available' ? 'unavailable' : scorecard.status,
      campuses: [],
      campusesWithin15Min: [],
      nearestWalkableCampus: null,
      transitWithin15Min: null,
      gisSources: PBSA_GIS_SOURCE_ENDPOINTS,
      provenance: scorecard.provenance,
      unavailableReason:
        scorecard.unavailableReason ??
        'Pedestrian routing contours are unavailable; no synthetic radial catchment was generated.',
    };
  }

  const { minutes5, minutes10, minutes15 } = scorecard.isochroneContours;

  const campuses: CampusWalkBandMatch[] = WESTERN_CAPE_UNIVERSITY_CAMPUSES.map((campus) => {
    const pt = point(campus.coordinates);
    let walkBandMinutes: AccessibilityMinutes | null = null;
    if (booleanPointInPolygon(pt, minutes5)) {
      walkBandMinutes = 5;
    } else if (booleanPointInPolygon(pt, minutes10)) {
      walkBandMinutes = 10;
    } else if (booleanPointInPolygon(pt, minutes15)) {
      walkBandMinutes = 15;
    }

    return {
      id: campus.id,
      institution: campus.institution,
      campusName: campus.campusName,
      municipality: campus.municipality,
      coordinates: campus.coordinates,
      walkBandMinutes,
    };
  });

  const campusesWithin15Min = campuses
    .filter((c) => c.walkBandMinutes !== null)
    .sort((a, b) => (a.walkBandMinutes ?? 99) - (b.walkBandMinutes ?? 99));

  return {
    parcelSg26: scorecard.parcelSg26,
    status: 'available',
    campuses,
    campusesWithin15Min,
    nearestWalkableCampus: campusesWithin15Min[0] ?? null,
    transitWithin15Min: {
      mycitiBusStops15Min: scorecard.amenitiesWithin15MinWalk.mycitiBusStops,
      railStations15Min: scorecard.amenitiesWithin15MinWalk.railStations,
      transitScore15Min: scorecard.transitScore15Min,
      walkScore15Min: scorecard.walkScore15Min,
    },
    gisSources: PBSA_GIS_SOURCE_ENDPOINTS,
    provenance: scorecard.provenance,
  };
}

export class PbsaCampusCatchmentService {
  private readonly scorecardService: AccessibilityScorecardService;

  public constructor(options: AccessibilityScorecardOptions = {}) {
    this.scorecardService = new AccessibilityScorecardService(options);
  }

  public async evaluateCatchment(
    parcelSg26: string,
    origin: Wgs84Coord,
    extraAmenities?: readonly AccessibilityAmenity[]
  ): Promise<PbsaCampusCatchmentResult> {
    // Enforce EPSG:4326 and Null Island validation before any routing call.
    validateOrigin(origin);

    const campusAmenities = getWesternCapeCampusAmenities();
    const combinedAmenities =
      extraAmenities !== undefined ? [...extraAmenities, ...campusAmenities] : undefined;

    const scorecard = await this.scorecardService.computeScorecard(
      parcelSg26,
      origin,
      combinedAmenities
    );

    return evaluateCampusCatchmentFromScorecard(scorecard);
  }
}
