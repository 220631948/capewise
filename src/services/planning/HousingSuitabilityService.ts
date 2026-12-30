/**
 * ============================================================
 * FILE: src/services/planning/HousingSuitabilityService.ts
 * PURPOSE:
 *   Multi-Criteria Decision Analysis (MCDA) engine for identifying,
 *   evaluating, and ranking affordable housing development opportunities
 *   across the City of Cape Town. Evaluates parcels against public land
 *   ownership, transit proximity, social amenities, topographical slope,
 *   biodiversity sensitivity, and climate risk buffers.
 *
 * RESPONSIBILITIES:
 *   - Execute transparent, weighted scoring across 8 standardized criteria
 *   - Expose configurable criteria weights and allow scenario comparisons
 *   - Deconstruct raw vs. weighted contributions with positive/negative notes
 *   - Rank parcels into actionable priority tiers (High Priority, Moderate, Constrained, Unsuitable)
 *   - Calculate projected affordable housing unit yields based on permissible density
 *
 * ARCHITECTURE ROLE:
 *   Domain service powering the Housing Suitability Studio in /app/planning
 *   and parcel-level potential assessments.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_HOUSING_WEIGHTS
 *   - evaluateParcelSuitability(parcel, weights)
 *   - runSuitabilityScenario(parcels, scenarioInput)
 *
 * DEPENDENCIES:
 *   - @/types/planning (HousingSuitabilityWeights, HousingSuitabilityScore, CriteriaBreakdown)
 *   - @/types/spatial (ErfRecord)
 *
 * DATA FLOW:
 *   Input:
 *     Array of candidate ErfRecords and customized criteria weights
 *   Output:
 *     Ranked list of HousingSuitabilityScore records with complete criteria breakdowns
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Supports CoCT spatial transformation priorities (TOD corridors & public land).
 *
 * AI AGENT NOTES:
 *   - Scores must be transparently explained and never presented as an automated eviction or zoning override.
 * ============================================================
 */

import {
  HousingSuitabilityWeights,
  HousingSuitabilityScore,
  CriteriaBreakdown,
  HousingSuitabilitySpatialContext,
} from '@/types/planning';
import { ErfRecord } from '@/types/spatial';

export type { HousingSuitabilitySpatialContext };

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

function isValidWgs84Pair(lng: unknown, lat: unknown): boolean {
  if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) {
    return false;
  }
  if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) return false; // Reject Null Island [0,0]
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

export class HousingSuitabilityService {
  /**
   * Evaluates a single parcel against the configurable MCDA criteria weights.
   * Accepts optional live transit, parking, disposal, and spatial context inputs;
   * criteria without live spatial inputs are marked `unavailable` with rawScore 0
   * rather than emitting hardcoded Retreat constants.
   */
  public static evaluateParcelSuitability(
    parcel: ErfRecord,
    weights: HousingSuitabilityWeights = DEFAULT_HOUSING_WEIGHTS,
    scenarioId?: string,
    spatialContext?: HousingSuitabilitySpatialContext
  ): HousingSuitabilityScore {
    const rawExtent = Number(parcel.areaSqm ?? (parcel.properties as Record<string, unknown> | undefined)?.['SHAPE.STArea()'] ?? 0);
    const hasExtent = Number.isFinite(rawExtent) && rawExtent > 0;
    const extentM2 = hasExtent ? rawExtent : 0;
    const rawZoning = String(parcel.zoning || parcel.zoningCategory || '').trim().toUpperCase();
    const hasZoning = rawZoning.length > 0 && rawZoning !== 'UNSPECIFIED' && rawZoning !== 'UNVERIFIED';
    const zoning = hasZoning ? rawZoning : '';
    const address = parcel.address || `${parcel.erfNumber || parcel.id} ${parcel.allotmentArea || 'Cape Town'}`;
    const suburb = parcel.suburb || parcel.allotmentArea || 'Cape Town Metro';

    const breakdowns: CriteriaBreakdown[] = [];

    // 1. Public Land Feasibility (Municipal disposal or government/municipal ownership)
    const ownerStr = String(parcel.owner || '').toLowerCase();
    const isDisposal = Boolean(spatialContext?.isMunicipalDisposal);
    const isPublic =
      isDisposal ||
      Boolean((parcel as { isPublicLand?: boolean }).isPublicLand) ||
      ownerStr.includes('city') ||
      ownerStr.includes('municipality') ||
      ownerStr.includes('state');
    const publicScore = isPublic ? 95 : 60;
    const disposalDetail = spatialContext?.disposalMethod
      ? ` (${spatialContext.disposalMethod})`
      : '';
    breakdowns.push({
      criterion: 'publicLandFeasibility',
      rawScore: publicScore,
      weight: weights.publicLandFeasibility,
      weightedScore: publicScore * weights.publicLandFeasibility,
      contributionNote: isDisposal
        ? `City of Cape Town municipal disposal parcel${disposalDetail} under MATR`
        : isPublic
          ? 'Municipal/State-owned parcel allows direct public housing delivery'
          : 'Private ownership requires standard land acquisition negotiations',
      status: isPublic ? 'favourable' : 'neutral',
    });

    // 2. Parcel Extent (Scale: >1,000m² optimal for multi-unit housing)
    if (hasExtent) {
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
      });
    } else {
      breakdowns.push({
        criterion: 'parcelExtent',
        rawScore: 0,
        weight: weights.parcelExtent,
        weightedScore: 0,
        contributionNote: 'Unavailable — cadastral parcel extent (m²) not present on record',
        status: 'unavailable',
      });
    }

    // 3. Zoning Compatibility (MU, GB, GR, SR2 have higher baseline density)
    if (hasZoning) {
      let zoningScore = 55;
      if (zoning.includes('MU') || zoning.includes('GB')) zoningScore = 90;
      else if (zoning.includes('GR')) zoningScore = 85;
      else if (zoning.includes('SR2')) zoningScore = 80;
      else if (zoning.includes('SR1')) zoningScore = 65;
      breakdowns.push({
        criterion: 'zoningCompatibility',
        rawScore: zoningScore,
        weight: weights.zoningCompatibility,
        weightedScore: zoningScore * weights.zoningCompatibility,
        contributionNote: `Zoning rights (${zoning}) support ${zoningScore >= 80 ? 'immediate multi-unit development' : 'infill rezoning or departure potential'}`,
        status: zoningScore >= 75 ? 'favourable' : 'neutral',
      });
    } else {
      breakdowns.push({
        criterion: 'zoningCompatibility',
        rawScore: 0,
        weight: weights.zoningCompatibility,
        weightedScore: 0,
        contributionNote: 'Unavailable — DMS zoning classification not present on record',
        status: 'unavailable',
      });
    }

    // 4. Transport Proximity (Live MyCiTi station distance & PT1/PT2 parking zone)
    const transitDist = spatialContext?.nearestTransitDistanceMeters ?? spatialContext?.nearestTransitDistanceM;
    const hasTransitDistance = typeof transitDist === 'number' && Number.isFinite(transitDist) && transitDist >= 0;
    const parkingZone = spatialContext?.parkingZone ?? null;
    const stationName = spatialContext?.nearestTransitStationName ?? spatialContext?.nearestTransitStopName;
    if (hasTransitDistance) {
      let transportScore = 35;
      if (transitDist <= 400) transportScore = 95;
      else if (transitDist <= 800) transportScore = 85;
      else if (transitDist <= 1200) transportScore = 72;
      else if (transitDist <= 2000) transportScore = 55;
      if (parkingZone === 'PT2') transportScore = Math.min(100, transportScore + 5);
      else if (parkingZone === 'PT1') transportScore = Math.min(100, transportScore + 3);

      const stationLabel = stationName ? ` (${stationName})` : '';
      const stopCountNote =
        typeof spatialContext?.transitStopsWithin800m === 'number'
          ? `; ${spatialContext.transitStopsWithin800m} stop(s) within 800m`
          : '';
      const ptNote = parkingZone && parkingZone !== 'Standard' ? `; ${parkingZone} parking relief zone` : '';

      breakdowns.push({
        criterion: 'transportProximity',
        rawScore: transportScore,
        weight: weights.transportProximity,
        weightedScore: transportScore * weights.transportProximity,
        contributionNote: `Nearest MyCiTi stop is ${Math.round(transitDist).toLocaleString()}m away${stationLabel}${stopCountNote}${ptNote}`,
        status: transportScore >= 75 ? 'favourable' : transportScore >= 55 ? 'neutral' : 'restrictive',
      });
    } else if (parkingZone === 'PT1' || parkingZone === 'PT2' || parkingZone === 'Standard') {
      const transportScore = parkingZone === 'PT2' ? 85 : parkingZone === 'PT1' ? 75 : 50;
      breakdowns.push({
        criterion: 'transportProximity',
        rawScore: transportScore,
        weight: weights.transportProximity,
        weightedScore: transportScore * weights.transportProximity,
        contributionNote: `Parcel lies in CoCT ${parkingZone} public transport parking zone${spatialContext?.parkingZoneName ? ` (${spatialContext.parkingZoneName})` : ''}; nearest MyCiTi stop distance unavailable`,
        status: transportScore >= 75 ? 'favourable' : 'neutral',
      });
    } else {
      breakdowns.push({
        criterion: 'transportProximity',
        rawScore: 0,
        weight: weights.transportProximity,
        weightedScore: 0,
        contributionNote: 'Unavailable — live MyCiTi transit and parking zone spatial inputs not provided',
        status: 'unavailable',
      });
    }

    // 5. Social Infrastructure (Live civic amenities count when supplied)
    const socialCount = spatialContext?.socialFacilitiesCountWithin1km ?? spatialContext?.socialAmenitiesWithin1km;
    if (typeof socialCount === 'number' && Number.isFinite(socialCount) && socialCount >= 0) {
      const socialScore = socialCount >= 5 ? 90 : socialCount >= 2 ? 75 : socialCount >= 1 ? 60 : 35;
      breakdowns.push({
        criterion: 'socialInfrastructure',
        rawScore: socialScore,
        weight: weights.socialInfrastructure,
        weightedScore: socialScore * weights.socialInfrastructure,
        contributionNote: `${socialCount} municipal clinic/library/school facility(ies) detected within 1km`,
        status: socialScore >= 75 ? 'favourable' : socialScore >= 55 ? 'neutral' : 'restrictive',
      });
    } else {
      breakdowns.push({
        criterion: 'socialInfrastructure',
        rawScore: 0,
        weight: weights.socialInfrastructure,
        weightedScore: 0,
        contributionNote: 'Unavailable — live social infrastructure spatial layer not joined',
        status: 'unavailable',
      });
    }

    // 6. Environmental Slope Safety (Live terrain slope when supplied)
    const slopePct = spatialContext?.slopePercent;
    if (typeof slopePct === 'number' && Number.isFinite(slopePct) && slopePct >= 0) {
      const slopeScore = slopePct <= 3 ? 92 : slopePct <= 8 ? 78 : slopePct <= 15 ? 58 : 30;
      breakdowns.push({
        criterion: 'environmentalSlopeSafety',
        rawScore: slopeScore,
        weight: weights.environmentalSlopeSafety,
        weightedScore: slopeScore * weights.environmentalSlopeSafety,
        contributionNote: `Measured parcel slope gradient of ${slopePct.toFixed(1)}%`,
        status: slopeScore >= 75 ? 'favourable' : slopeScore >= 55 ? 'neutral' : 'restrictive',
      });
    } else {
      breakdowns.push({
        criterion: 'environmentalSlopeSafety',
        rawScore: 0,
        weight: weights.environmentalSlopeSafety,
        weightedScore: 0,
        contributionNote: 'Unavailable — live topographic slope dataset not joined',
        status: 'unavailable',
      });
    }

    // 7. Climate Risk Buffer (Live hazard risk score or flood zone join when supplied)
    const hazardRisk = spatialContext?.climateHazardRiskScore;
    if (typeof hazardRisk === 'number' && Number.isFinite(hazardRisk) && hazardRisk >= 0) {
      const clampedRisk = Math.max(0, Math.min(100, hazardRisk));
      const climateScore = Math.round(100 - clampedRisk);
      breakdowns.push({
        criterion: 'climateRiskBuffer',
        rawScore: climateScore,
        weight: weights.climateRiskBuffer,
        weightedScore: climateScore * weights.climateRiskBuffer,
        contributionNote: `Live climate hazard exposure index ${Math.round(clampedRisk)}/100 (suitability buffer ${climateScore}/100)`,
        status: climateScore >= 75 ? 'favourable' : climateScore >= 50 ? 'neutral' : 'restrictive',
      });
    } else if (typeof spatialContext?.inFloodZone === 'boolean') {
      const climateScore = spatialContext.inFloodZone ? 25 : 85;
      breakdowns.push({
        criterion: 'climateRiskBuffer',
        rawScore: climateScore,
        weight: weights.climateRiskBuffer,
        weightedScore: climateScore * weights.climateRiskBuffer,
        contributionNote: spatialContext.inFloodZone
          ? 'Parcel intersects mapped flood hazard zone — mitigation required.'
          : 'Parcel lies outside mapped 1:100 year floodway buffer.',
        status: spatialContext.inFloodZone ? 'restrictive' : 'favourable',
      });
    } else {
      breakdowns.push({
        criterion: 'climateRiskBuffer',
        rawScore: 0,
        weight: weights.climateRiskBuffer,
        weightedScore: 0,
        contributionNote: 'Unavailable — live flood/wildfire hazard spatial layer not joined',
        status: 'unavailable',
      });
    }

    // 8. Spatial Transformation Index (Live MSDF/UDZ priority zone flag or UDZ/PT join when supplied)
    const hasUdz = typeof spatialContext?.inUdz === 'boolean';
    const hasPt = parkingZone === 'PT1' || parkingZone === 'PT2';
    if (typeof spatialContext?.inPriorityTransformationZone === 'boolean') {
      const transformationScore = spatialContext.inPriorityTransformationZone ? 90 : 55;
      breakdowns.push({
        criterion: 'spatialTransformationIndex',
        rawScore: transformationScore,
        weight: weights.spatialTransformationIndex,
        weightedScore: transformationScore * weights.spatialTransformationIndex,
        contributionNote: spatialContext.inPriorityTransformationZone
          ? 'Parcel lies within a promulgated CoCT urban restructuring / UDZ priority zone'
          : 'Parcel lies outside promulgated CoCT UDZ restructuring boundaries',
        status: spatialContext.inPriorityTransformationZone ? 'favourable' : 'neutral',
      });
    } else if (hasUdz || hasPt || isDisposal) {
      let transformationScore = 60;
      if (spatialContext?.inUdz) transformationScore = 94;
      else if (parkingZone === 'PT2') transformationScore = 88;
      else if (parkingZone === 'PT1') transformationScore = 80;
      else if (
        typeof spatialContext?.udzDistanceM === 'number' &&
        Number.isFinite(spatialContext.udzDistanceM) &&
        spatialContext.udzDistanceM <= 1000
      ) {
        transformationScore = 76;
      } else if (isDisposal) {
        transformationScore = 72;
      }

      const reasons: string[] = [];
      if (spatialContext?.inUdz) reasons.push('inside Section 13quat UDZ');
      else if (hasUdz) reasons.push('outside UDZ boundary');
      if (hasPt) reasons.push(`parking relief ${parkingZone}`);
      if (isDisposal) reasons.push('municipal land release');

      breakdowns.push({
        criterion: 'spatialTransformationIndex',
        rawScore: transformationScore,
        weight: weights.spatialTransformationIndex,
        weightedScore: transformationScore * weights.spatialTransformationIndex,
        contributionNote: `Spatial integration signals: ${reasons.join(', ')}.`,
        status: transformationScore >= 75 ? 'favourable' : 'neutral',
      });
    } else {
      breakdowns.push({
        criterion: 'spatialTransformationIndex',
        rawScore: 0,
        weight: weights.spatialTransformationIndex,
        weightedScore: 0,
        contributionNote: 'Unavailable — live MSDF/UDZ spatial transformation overlay not joined',
        status: 'unavailable',
      });
    }

    // Aggregate Weighted Composite Score (0-100)
    const totalWeight = Object.values(weights).reduce((sum, w) => sum + w, 0);
    const totalWeightedScore = breakdowns.reduce((sum, b) => sum + b.weightedScore, 0);
    const compositeScore = totalWeight > 0 ? Math.round(totalWeightedScore / totalWeight) : 50;

    const tier: 'High Priority' | 'Moderate Suitability' | 'Constrained' | 'Unsuitable' =
      compositeScore >= 80
        ? 'High Priority'
        : compositeScore >= 65
          ? 'Moderate Suitability'
          : compositeScore >= 50
            ? 'Constrained'
            : 'Unsuitable';

    // Projected affordable housing units yield (approx 75-120 units/ha depending on zoning)
    const densityFactorPerHa = zoning.includes('MU') || zoning.includes('GB') ? 120 : 75;
    const estimatedHousingYieldUnits = hasExtent
      ? Math.max(2, Math.round((extentM2 / 10000) * densityFactorPerHa))
      : 0;

    const candidateLng = parcel.center?.lng ?? (Array.isArray(parcel.center) ? parcel.center[0] : undefined);
    const candidateLat = parcel.center?.lat ?? (Array.isArray(parcel.center) ? parcel.center[1] : undefined);
    const coords: [number, number] = isValidWgs84Pair(candidateLng, candidateLat)
      ? [Number(candidateLng), Number(candidateLat)]
      : [18.4241, -33.9249];

    return {
      parcelId: String(parcel.id || parcel.erfNumber),
      erfNumber: String(parcel.erfNumber || parcel.id),
      address,
      suburb,
      coordinates: coords,
      extentM2,
      compositeScore,
      tier,
      estimatedHousingYieldUnits,
      breakdown: breakdowns,
      scenarioId,
      evaluatedAt: new Date().toISOString(),
    };
  }
}
