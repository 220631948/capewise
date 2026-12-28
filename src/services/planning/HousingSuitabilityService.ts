/**
 * ============================================================
 * FILE: src/services/planning/HousingSuitabilityService.ts
 * PURPOSE:
 *   Multi-Criteria Decision Analysis (MCDA) engine for identifying,
 *   evaluating, and ranking affordable housing development opportunities
 *   across the City of Cape Town. Evaluates parcels against real parcel
 *   attributes and live bounded spatial queries from DatasetAdapterService,
 *   explicitly marking unbacked criteria as UNAVAILABLE rather than
 *   inserting hardcoded Retreat scores or rationale.
 *
 * RESPONSIBILITIES:
 *   - Execute transparent, weighted scoring across 8 standardized criteria
 *   - Score parcel-attribute criteria (public land, extent, zoning) directly
 *   - Compute spatial criteria from live DatasetAdapterService queries when available
 *   - Flag unbacked spatial criteria as 'unavailable' and exclude them from
 *     the weighted composite score denominator
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0, 0]
 *   - Calculate projected affordable housing unit yields based on permissible density
 *
 * ARCHITECTURE ROLE:
 *   Domain service powering the Housing Suitability Studio in /app/planning,
 *   dossier generation routes, and parcel-level potential assessments.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_HOUSING_WEIGHTS
 *   - evaluateParcelSuitability(parcel, weights, scenarioId, liveEvidence)
 *   - evaluateParcelSuitabilityLive(parcel, weights, scenarioId, queryOptions)
 *
 * DEPENDENCIES:
 *   - @/types/planning (HousingSuitabilityWeights, HousingSuitabilityScore, CriteriaBreakdown)
 *   - @/types/spatial (ErfRecord)
 *   - ./DatasetAdapterService (DatasetAdapterService, DatasetOriginTier, DatasetQueryOptions)
 *   - @turf/circle, @turf/bbox, @/utils/haversine
 *
 * DATA FLOW:
 *   Input:
 *     ErfRecord, optional HousingSuitabilityWeights, optional live spatial query options
 *   Output:
 *     HousingSuitabilityScore with truthful per-criterion availability and provenance
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - 2026-12-28: Removed all five hardcoded Retreat MCDA scores (85, 78, 90, 72, 88),
 *     Keysers River rationale, and Retreat coordinate fallback. Added
 *     evaluateParcelSuitabilityLive() backed by bounded DatasetAdapterService queries
 *     and explicit UNAVAILABLE degradation for unbacked criteria.
 *
 * AI AGENT NOTES:
 *   - Never fabricate municipal scores or Retreat rationale when live datasets are absent.
 *   - Scores must be transparently explained and never presented as statutory approval.
 * ============================================================
 */

import turfCircle from '@turf/circle';
import turfBbox from '@turf/bbox';
import {
  HousingSuitabilityWeights,
  HousingSuitabilityScore,
  CriteriaBreakdown,
  DatasetOriginTier,
  PlanningDataStatus,
} from '@/types/planning';
import { ErfRecord } from '@/types/spatial';
import {
  DatasetAdapterService,
  BoundingBox,
  DatasetQueryOptions,
  NormalizedPlanningFeature,
} from './DatasetAdapterService';
import { haversineMeters } from '@/utils/haversine';

export const DEFAULT_HOUSING_WEIGHTS: HousingSuitabilityWeights = {
  publicLandFeasibility: 8,
  parcelExtent: 9,
  zoningCompatibility: 7,
  transportProximity: 10,
  socialInfrastructure: 8,
  environmentalSlopeSafety: 6,
  climateRiskBuffer: 7,
  spatialTransformationIndex: 9,
};

export interface LiveHousingCriterionInput {
  transitFeatures?: NormalizedPlanningFeature[];
  transitOrigin?: DatasetOriginTier;
  socialFeatures?: NormalizedPlanningFeature[];
  socialOrigin?: DatasetOriginTier;
  floodFeatures?: NormalizedPlanningFeature[];
  floodOrigin?: DatasetOriginTier;
  slopePercent?: number;
  slopeOrigin?: DatasetOriginTier;
  transformationIndexScore?: number;
  transformationOrigin?: DatasetOriginTier;
}

function extractParcelLngLat(parcel: ErfRecord): [number, number] {
  const center = parcel.center as unknown;
  let lng: number | undefined;
  let lat: number | undefined;

  if (Array.isArray(center) && center.length >= 2) {
    lng = Number(center[0]);
    lat = Number(center[1]);
  } else if (center && typeof center === 'object') {
    const obj = center as { lng?: number; lon?: number; longitude?: number; lat?: number; latitude?: number };
    lng = Number(obj.lng ?? obj.lon ?? obj.longitude);
    lat = Number(obj.lat ?? obj.latitude);
  }

  if (lng === undefined || lat === undefined || Number.isNaN(lng) || Number.isNaN(lat)) {
    throw new Error('[Spatial Validation Error] Parcel is missing valid EPSG:4326 [lng, lat] center coordinates.');
  }

  DatasetAdapterService.validateCoordinates([lng, lat]);
  return [lng, lat];
}

function buildSearchBbox(center: [number, number], radiusMeters: number): BoundingBox {
  const disc = turfCircle(center, radiusMeters, { units: 'meters', steps: 32 });
  const [minLng, minLat, maxLng, maxLat] = turfBbox(disc);
  return { minLng, minLat, maxLng, maxLat };
}

function featureCentroidCoord(f: NormalizedPlanningFeature): [number, number] | null {
  if (f.geometryType === 'Point' && Array.isArray(f.coordinates) && f.coordinates.length >= 2) {
    return [Number(f.coordinates[0]), Number(f.coordinates[1])];
  }
  const flat: Array<[number, number]> = [];
  const collect = (node: unknown): void => {
    if (Array.isArray(node) && node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
      flat.push([node[0], node[1]]);
      return;
    }
    if (Array.isArray(node)) node.forEach(collect);
  };
  collect(f.coordinates);
  if (flat.length === 0) return null;
  const sum = flat.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0]);
  return [sum[0] / flat.length, sum[1] / flat.length];
}

function minDistanceToFeaturesMeters(origin: [number, number], features: NormalizedPlanningFeature[]): number | null {
  let minD = Infinity;
  for (const f of features) {
    const pt = featureCentroidCoord(f);
    if (!pt) continue;
    const d = haversineMeters(origin[1], origin[0], pt[1], pt[0]);
    if (d < minD) minD = d;
  }
  return Number.isFinite(minD) ? Math.round(minD) : null;
}

export class HousingSuitabilityService {
  /**
   * Queries verified live spatial layers within the parcel's geodesic bounding box
   * and evaluates MCDA housing suitability without hardcoded Retreat defaults.
   */
  public static async evaluateParcelSuitabilityLive(
    parcel: ErfRecord,
    weights: HousingSuitabilityWeights = DEFAULT_HOUSING_WEIGHTS,
    scenarioId?: string,
    queryOptions: DatasetQueryOptions = {}
  ): Promise<HousingSuitabilityScore> {
    const origin = extractParcelLngLat(parcel);
    const searchBbox = buildSearchBbox(origin, 1500);

    const [transitRes, socialRes, floodRes] = await Promise.all([
      DatasetAdapterService.queryFeaturesWithMeta('coct_public_transit', searchBbox, 25, queryOptions),
      DatasetAdapterService.queryFeaturesWithMeta('coct_social_facilities', searchBbox, 50, queryOptions),
      DatasetAdapterService.queryFeaturesWithMeta('coct_flood_zones', searchBbox, 25, queryOptions),
    ]);

    return this.evaluateParcelSuitability(parcel, weights, scenarioId, {
      transitFeatures: transitRes.features,
      transitOrigin: transitRes.originTier,
      socialFeatures: socialRes.features,
      socialOrigin: socialRes.originTier,
      floodFeatures: floodRes.features,
      floodOrigin: floodRes.originTier,
    });
  }

  /**
   * Evaluates a single parcel against configurable MCDA criteria weights.
   * Parcel-attribute criteria are scored directly; spatial criteria are scored
   * only when backed by live evidence and otherwise marked UNAVAILABLE and
   * excluded from the composite weighted average.
   */
  public static evaluateParcelSuitability(
    parcel: ErfRecord,
    weights: HousingSuitabilityWeights = DEFAULT_HOUSING_WEIGHTS,
    scenarioId?: string,
    liveEvidence?: LiveHousingCriterionInput
  ): HousingSuitabilityScore {
    const [lng, lat] = extractParcelLngLat(parcel);
    const extentM2 = Number(parcel.areaSqm || (parcel.properties as any)?.['SHAPE.STArea()'] || 500);
    const zoning = String(parcel.zoning || parcel.zoningCategory || 'SR1').toUpperCase();
    const address = parcel.address || `${parcel.erfNumber || parcel.id} ${parcel.allotmentArea || 'Cape Town'}`;
    const suburb = parcel.suburb || parcel.allotmentArea || 'Cape Town Metro';

    const breakdowns: CriteriaBreakdown[] = [];
    const provenance: Record<string, DatasetOriginTier> = {};

    // 1. Public Land Feasibility (from parcel ownership attribute)
    const isPublic =
      Boolean((parcel as any).isPublicLand) ||
      String(parcel.owner || '').toLowerCase().includes('city') ||
      String(parcel.owner || '').toLowerCase().includes('municipality');
    const publicScore = isPublic ? 95 : 60;
    breakdowns.push({
      criterion: 'publicLandFeasibility',
      rawScore: publicScore,
      weight: weights.publicLandFeasibility,
      weightedScore: publicScore * weights.publicLandFeasibility,
      contributionNote: isPublic
        ? 'Municipal/State-owned parcel allows direct public housing delivery'
        : 'Private ownership requires standard land acquisition negotiations',
      status: isPublic ? 'favourable' : 'neutral',
      availability: 'available',
    });

    // 2. Parcel Extent (from parcel area attribute)
    let extentScore = 40;
    if (extentM2 >= 2000) extentScore = 95;
    else if (extentM2 >= 1000) extentScore = 80;
    else if (extentM2 >= 500) extentScore = 65;
    breakdowns.push({
      criterion: 'parcelExtent',
      rawScore: extentScore,
      weight: weights.parcelExtent,
      weightedScore: extentScore * weights.parcelExtent,
      contributionNote: `Extent of ${extentM2.toLocaleString()}m² provides ${extentM2 >= 1000 ? 'efficient economies of scale' : 'moderate infill development capacity'}`,
      status: extentScore >= 75 ? 'favourable' : 'neutral',
      availability: 'available',
    });

    // 3. Zoning Compatibility (from parcel zoning attribute)
    let zoningScore = 55;
    if (zoning.includes('MU') || zoning.includes('GB')) zoningScore = 90;
    else if (zoning.includes('SR2')) zoningScore = 80;
    else if (zoning.includes('SR1')) zoningScore = 65;
    breakdowns.push({
      criterion: 'zoningCompatibility',
      rawScore: zoningScore,
      weight: weights.zoningCompatibility,
      weightedScore: zoningScore * weights.zoningCompatibility,
      contributionNote: `Zoning rights (${zoning}) support ${zoningScore >= 80 ? 'immediate multi-unit development' : 'infill rezoning or departure potential'}`,
      status: zoningScore >= 75 ? 'favourable' : 'neutral',
      availability: 'available',
    });

    // 4. Transport Proximity (live transit dataset only)
    const transitOrigin = liveEvidence?.transitOrigin ?? 'unavailable';
    provenance.transportProximity = transitOrigin;
    if (transitOrigin !== 'unavailable' && liveEvidence?.transitFeatures) {
      const nearestM = minDistanceToFeaturesMeters([lng, lat], liveEvidence.transitFeatures);
      const transportScore =
        nearestM === null
          ? 20
          : nearestM <= 400
            ? 95
            : nearestM <= 800
              ? 80
              : nearestM <= 1200
                ? 60
                : 35;
      breakdowns.push({
        criterion: 'transportProximity',
        rawScore: transportScore,
        weight: weights.transportProximity,
        weightedScore: transportScore * weights.transportProximity,
        contributionNote:
          nearestM === null
            ? `No verified public transit stops found within 1,500m of ${suburb} parcel.`
            : `Nearest verified public transit stop is ${nearestM}m away (${transitOrigin}).`,
        status: transportScore >= 75 ? 'favourable' : transportScore >= 50 ? 'neutral' : 'restrictive',
        availability: 'available',
        originTier: transitOrigin,
      });
    } else {
      breakdowns.push({
        criterion: 'transportProximity',
        rawScore: 0,
        weight: weights.transportProximity,
        weightedScore: 0,
        contributionNote: 'UNAVAILABLE: No verified live public transit layer is connected for this parcel.',
        status: 'unavailable',
        availability: 'unavailable',
        originTier: 'unavailable',
      });
    }

    // 5. Social Infrastructure (live social facilities dataset only)
    const socialOrigin = liveEvidence?.socialOrigin ?? 'unavailable';
    provenance.socialInfrastructure = socialOrigin;
    if (socialOrigin !== 'unavailable' && liveEvidence?.socialFeatures) {
      const within1km = liveEvidence.socialFeatures.filter((f) => {
        const pt = featureCentroidCoord(f);
        return pt !== null && haversineMeters(lat, lng, pt[1], pt[0]) <= 1000;
      });
      const socialScore =
        within1km.length >= 4
          ? 90
          : within1km.length >= 2
            ? 75
            : within1km.length === 1
              ? 55
              : 25;
      breakdowns.push({
        criterion: 'socialInfrastructure',
        rawScore: socialScore,
        weight: weights.socialInfrastructure,
        weightedScore: socialScore * weights.socialInfrastructure,
        contributionNote: `${within1km.length} verified community/social facility record(s) within 1,000m (${socialOrigin}).`,
        status: socialScore >= 75 ? 'favourable' : socialScore >= 50 ? 'neutral' : 'restrictive',
        availability: 'available',
        originTier: socialOrigin,
      });
    } else {
      breakdowns.push({
        criterion: 'socialInfrastructure',
        rawScore: 0,
        weight: weights.socialInfrastructure,
        weightedScore: 0,
        contributionNote: 'UNAVAILABLE: No verified live social facilities layer is connected for this parcel.',
        status: 'unavailable',
        availability: 'unavailable',
        originTier: 'unavailable',
      });
    }

    // 6. Environmental Slope Safety (requires verified DEM/slope metric)
    const slopeOrigin = liveEvidence?.slopeOrigin ?? 'unavailable';
    provenance.environmentalSlopeSafety = slopeOrigin;
    if (slopeOrigin !== 'unavailable' && typeof liveEvidence?.slopePercent === 'number' && Number.isFinite(liveEvidence.slopePercent)) {
      const slopePct = Math.max(0, liveEvidence.slopePercent);
      const slopeScore = slopePct < 5 ? 90 : slopePct < 10 ? 75 : slopePct < 15 ? 55 : 25;
      breakdowns.push({
        criterion: 'environmentalSlopeSafety',
        rawScore: slopeScore,
        weight: weights.environmentalSlopeSafety,
        weightedScore: slopeScore * weights.environmentalSlopeSafety,
        contributionNote: `Measured parcel slope gradient of ${slopePct.toFixed(1)}% (${slopeOrigin}).`,
        status: slopeScore >= 75 ? 'favourable' : slopeScore >= 50 ? 'neutral' : 'restrictive',
        availability: 'available',
        originTier: slopeOrigin,
      });
    } else {
      breakdowns.push({
        criterion: 'environmentalSlopeSafety',
        rawScore: 0,
        weight: weights.environmentalSlopeSafety,
        weightedScore: 0,
        contributionNote: 'UNAVAILABLE: No verified elevation or slope dataset is connected for this parcel.',
        status: 'unavailable',
        availability: 'unavailable',
        originTier: 'unavailable',
      });
    }

    // 7. Climate Risk Buffer (live flood zone layer only)
    const floodOrigin = liveEvidence?.floodOrigin ?? 'unavailable';
    provenance.climateRiskBuffer = floodOrigin;
    if (floodOrigin !== 'unavailable' && liveEvidence?.floodFeatures) {
      const nearestFloodM = minDistanceToFeaturesMeters([lng, lat], liveEvidence.floodFeatures);
      const climateScore =
        nearestFloodM === null
          ? 85
          : nearestFloodM < 50
            ? 25
            : nearestFloodM < 200
              ? 55
              : 75;
      breakdowns.push({
        criterion: 'climateRiskBuffer',
        rawScore: climateScore,
        weight: weights.climateRiskBuffer,
        weightedScore: climateScore * weights.climateRiskBuffer,
        contributionNote:
          nearestFloodM === null
            ? `No mapped flood zone polygons intersected within 1,500m query extent (${floodOrigin}).`
            : `Nearest mapped flood zone feature is approximately ${nearestFloodM}m away (${floodOrigin}).`,
        status: climateScore >= 75 ? 'favourable' : climateScore >= 50 ? 'neutral' : 'restrictive',
        availability: 'available',
        originTier: floodOrigin,
      });
    } else {
      breakdowns.push({
        criterion: 'climateRiskBuffer',
        rawScore: 0,
        weight: weights.climateRiskBuffer,
        weightedScore: 0,
        contributionNote: 'UNAVAILABLE: No verified live flood or climate hazard layer is connected for this parcel.',
        status: 'unavailable',
        availability: 'unavailable',
        originTier: 'unavailable',
      });
    }

    // 8. Spatial Transformation Index (requires verified MSDF priority zone layer)
    const transformationOrigin = liveEvidence?.transformationOrigin ?? 'unavailable';
    provenance.spatialTransformationIndex = transformationOrigin;
    if (
      transformationOrigin !== 'unavailable' &&
      typeof liveEvidence?.transformationIndexScore === 'number' &&
      Number.isFinite(liveEvidence.transformationIndexScore)
    ) {
      const transformationScore = Math.min(100, Math.max(0, Math.round(liveEvidence.transformationIndexScore)));
      breakdowns.push({
        criterion: 'spatialTransformationIndex',
        rawScore: transformationScore,
        weight: weights.spatialTransformationIndex,
        weightedScore: transformationScore * weights.spatialTransformationIndex,
        contributionNote: `Spatial transformation index derived from verified MSDF dataset (${transformationOrigin}).`,
        status: transformationScore >= 75 ? 'favourable' : transformationScore >= 50 ? 'neutral' : 'restrictive',
        availability: 'available',
        originTier: transformationOrigin,
      });
    } else {
      breakdowns.push({
        criterion: 'spatialTransformationIndex',
        rawScore: 0,
        weight: weights.spatialTransformationIndex,
        weightedScore: 0,
        contributionNote: 'UNAVAILABLE: No verified MSDF spatial transformation dataset is connected for this parcel.',
        status: 'unavailable',
        availability: 'unavailable',
        originTier: 'unavailable',
      });
    }

    // Aggregate Weighted Composite Score ONLY across backed (available) criteria
    const backedBreakdowns = breakdowns.filter((b) => b.status !== 'unavailable');
    const unbackedCriteria = breakdowns
      .filter((b) => b.status === 'unavailable')
      .map((b) => b.criterion);

    const backedWeight = backedBreakdowns.reduce((sum, b) => sum + b.weight, 0);
    const backedWeightedScore = backedBreakdowns.reduce((sum, b) => sum + b.weightedScore, 0);
    const compositeScore = backedWeight > 0 ? Math.round(backedWeightedScore / backedWeight) : 0;

    const dataStatus: PlanningDataStatus =
      unbackedCriteria.length === 0
        ? 'AVAILABLE'
        : backedBreakdowns.length > 0
          ? 'PARTIAL'
          : 'DATA_UNAVAILABLE';

    const tier: 'High Priority' | 'Moderate Suitability' | 'Constrained' | 'Unsuitable' =
      compositeScore >= 80
        ? 'High Priority'
        : compositeScore >= 65
          ? 'Moderate Suitability'
          : compositeScore >= 50
            ? 'Constrained'
            : 'Unsuitable';

    const densityFactorPerHa = zoning.includes('MU') || zoning.includes('GB') ? 120 : 75;
    const estimatedHousingYieldUnits = Math.max(2, Math.round((extentM2 / 10000) * densityFactorPerHa));

    return {
      parcelId: String(parcel.id || parcel.erfNumber),
      erfNumber: String(parcel.erfNumber || parcel.id),
      address,
      suburb,
      coordinates: [lng, lat],
      extentM2,
      compositeScore,
      tier,
      estimatedHousingYieldUnits,
      breakdown: breakdowns,
      unbackedCriteria,
      dataStatus,
      provenance,
      scenarioId,
      evaluatedAt: new Date().toISOString(),
    };
  }
}
