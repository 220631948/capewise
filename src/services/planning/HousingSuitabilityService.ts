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

function scoreTransitProximity(
  distanceM: number | null | undefined,
  parkingZone: 'Standard' | 'PT1' | 'PT2' | null | undefined,
  stopName?: string | null,
): { rawScore: number; status: CriteriaBreakdown['status']; note: string } {
  const hasDistance = typeof distanceM === 'number' && Number.isFinite(distanceM) && distanceM >= 0;
  const hasParking = parkingZone === 'PT1' || parkingZone === 'PT2' || parkingZone === 'Standard';

  if (!hasDistance && !hasParking) {
    return {
      rawScore: 0,
      status: 'unavailable',
      note: 'Unavailable — no live MyCiTi transit or parking zone join supplied.',
    };
  }

  let score = 50;
  if (hasDistance) {
    if (distanceM <= 400) score = 95;
    else if (distanceM <= 800) score = 85;
    else if (distanceM <= 1500) score = 70;
    else if (distanceM <= 3000) score = 50;
    else score = 30;
  } else if (parkingZone === 'PT2') {
    score = 90;
  } else if (parkingZone === 'PT1') {
    score = 78;
  } else {
    score = 50;
  }

  // Apply deterministic PT1/PT2 transit-oriented development bonus when both are present
  if (hasDistance && parkingZone === 'PT2') {
    score = Math.min(100, score + 8);
  } else if (hasDistance && parkingZone === 'PT1') {
    score = Math.min(100, score + 4);
  }

  const distLabel = hasDistance
    ? `${Math.round(distanceM)}m to ${stopName || 'nearest MyCiTi stop'}`
    : 'MyCiTi distance not measured';
  const ptLabel = hasParking ? `Parking zone ${parkingZone}` : 'Parking zone unmeasured';

  return {
    rawScore: score,
    status: score >= 75 ? 'favourable' : score >= 50 ? 'neutral' : 'restrictive',
    note: `${distLabel}; ${ptLabel}.`,
  };
}

export class HousingSuitabilityService {
  /**
   * Evaluates a single parcel against the configurable MCDA criteria weights.
   * Uses live spatial join context when provided; unmeasured criteria return
   * explicit `status: 'unavailable'` with `rawScore: 0` instead of hardcoded constants.
   */
  public static evaluateParcelSuitability(
    parcel: ErfRecord,
    weights: HousingSuitabilityWeights = DEFAULT_HOUSING_WEIGHTS,
    scenarioId?: string,
    spatialContext?: HousingSuitabilitySpatialContext
  ): HousingSuitabilityScore {
    const rawExtent = Number(parcel.areaSqm ?? (parcel.properties as Record<string, unknown> | undefined)?.['SHAPE.STArea()']);
    const hasExtent = Number.isFinite(rawExtent) && rawExtent > 0;
    const extentM2 = hasExtent ? rawExtent : 0;
    const rawZoning = String(parcel.zoning || parcel.zoningCategory || '').trim().toUpperCase();
    const hasZoning = rawZoning.length > 0 && rawZoning !== 'UNSPECIFIED' && rawZoning !== 'UNVERIFIED';
    const zoning = hasZoning ? rawZoning : 'UNAVAILABLE';
    const address = parcel.address || `${parcel.erfNumber || parcel.id} ${parcel.allotmentArea || 'Cape Town'}`;
    const suburb = parcel.suburb || parcel.allotmentArea || 'Cape Town Metro';

    const breakdowns: CriteriaBreakdown[] = [];

    // 1. Public Land Feasibility (Driven by municipal disposal status or municipal/state ownership)
    const isDisposal = Boolean(spatialContext?.isMunicipalDisposal);
    const ownerText = String(parcel.owner || '').toLowerCase();
    const isPublicOwner =
      Boolean((parcel as { isPublicLand?: boolean }).isPublicLand) ||
      ownerText.includes('city') ||
      ownerText.includes('municipality') ||
      ownerText.includes('state');
    const publicScore = isDisposal ? 98 : isPublicOwner ? 95 : 60;
    const publicNote = isDisposal
      ? `Active municipal disposal parcel${spatialContext?.disposalMethod ? ` (${spatialContext.disposalMethod})` : ''} eligible for public-land housing delivery`
      : isPublicOwner
        ? 'Municipal/State-owned parcel allows direct public housing delivery'
        : 'Private ownership requires standard land acquisition negotiations';
    breakdowns.push({
      criterion: 'publicLandFeasibility',
      rawScore: publicScore,
      weight: weights.publicLandFeasibility,
      weightedScore: publicScore * weights.publicLandFeasibility,
      contributionNote: publicNote,
      status: isDisposal || isPublicOwner ? 'favourable' : 'neutral',
    });

    // 2. Parcel Extent (Scale: >1,000m² optimal for multi-unit social housing)
    if (!hasExtent) {
      breakdowns.push({
        criterion: 'parcelExtent',
        rawScore: 0,
        weight: weights.parcelExtent,
        weightedScore: 0,
        contributionNote: 'Unavailable — verified cadastral erf extent is missing.',
        status: 'unavailable',
      });
    } else {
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
    }

    // 3. Zoning Compatibility (MU, GB, GR, SR2 have higher baseline density)
    if (!hasZoning) {
      breakdowns.push({
        criterion: 'zoningCompatibility',
        rawScore: 0,
        weight: weights.zoningCompatibility,
        weightedScore: 0,
        contributionNote: 'Unavailable — verified DMS 2015 zoning code is missing.',
        status: 'unavailable',
      });
    } else {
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
    }

    // 4. Transport Proximity (Driven by live cct-myciti-stations and cct-parking-zones joins)
    const transit = scoreTransitProximity(
      spatialContext?.nearestTransitDistanceM,
      spatialContext?.parkingZone,
      spatialContext?.nearestTransitStopName,
    );
    breakdowns.push({
      criterion: 'transportProximity',
      rawScore: transit.rawScore,
      weight: weights.transportProximity,
      weightedScore: transit.rawScore * weights.transportProximity,
      contributionNote: transit.note,
      status: transit.status,
    });

    // 5. Social Infrastructure (Driven by live amenity proximity count when supplied)
    if (
      typeof spatialContext?.socialAmenitiesWithin1km === 'number' &&
      Number.isFinite(spatialContext.socialAmenitiesWithin1km) &&
      spatialContext.socialAmenitiesWithin1km >= 0
    ) {
      const count = spatialContext.socialAmenitiesWithin1km;
      const socialScore = count >= 5 ? 92 : count >= 3 ? 80 : count >= 1 ? 65 : 35;
      breakdowns.push({
        criterion: 'socialInfrastructure',
        rawScore: socialScore,
        weight: weights.socialInfrastructure,
        weightedScore: socialScore * weights.socialInfrastructure,
        contributionNote: `${count} verified civic/social amenities within 1 km catchment.`,
        status: socialScore >= 75 ? 'favourable' : socialScore >= 50 ? 'neutral' : 'restrictive',
      });
    } else {
      breakdowns.push({
        criterion: 'socialInfrastructure',
        rawScore: 0,
        weight: weights.socialInfrastructure,
        weightedScore: 0,
        contributionNote: 'Unavailable — no live social infrastructure proximity join supplied.',
        status: 'unavailable',
      });
    }

    // 6. Environmental Slope Safety (Driven by measured slope gradient when supplied)
    if (
      typeof spatialContext?.slopePercent === 'number' &&
      Number.isFinite(spatialContext.slopePercent) &&
      spatialContext.slopePercent >= 0
    ) {
      const slope = spatialContext.slopePercent;
      const slopeScore = slope <= 3 ? 95 : slope <= 8 ? 80 : slope <= 15 ? 60 : 30;
      breakdowns.push({
        criterion: 'environmentalSlopeSafety',
        rawScore: slopeScore,
        weight: weights.environmentalSlopeSafety,
        weightedScore: slopeScore * weights.environmentalSlopeSafety,
        contributionNote: `Measured slope gradient of ${slope.toFixed(1)}% (${slope <= 8 ? 'low civil foundation overhead' : 'elevated earthworks cost'}).`,
        status: slopeScore >= 75 ? 'favourable' : slopeScore >= 50 ? 'neutral' : 'restrictive',
      });
    } else {
      breakdowns.push({
        criterion: 'environmentalSlopeSafety',
        rawScore: 0,
        weight: weights.environmentalSlopeSafety,
        weightedScore: 0,
        contributionNote: 'Unavailable — no live topographical slope measurement supplied.',
        status: 'unavailable',
      });
    }

    // 7. Climate Risk Buffer (Driven by live floodway/climate join when supplied)
    if (typeof spatialContext?.inFloodZone === 'boolean') {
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
        contributionNote: 'Unavailable — no live flood or climate hazard join supplied.',
        status: 'unavailable',
      });
    }

    // 8. Spatial Transformation Index (Driven by live UDZ & PT1/PT2 integration context)
    const hasUdz = typeof spatialContext?.inUdz === 'boolean';
    const hasPt = spatialContext?.parkingZone === 'PT1' || spatialContext?.parkingZone === 'PT2';
    if (hasUdz || hasPt || isDisposal) {
      let transformationScore = 60;
      if (spatialContext?.inUdz) transformationScore = 94;
      else if (spatialContext?.parkingZone === 'PT2') transformationScore = 88;
      else if (spatialContext?.parkingZone === 'PT1') transformationScore = 80;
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
      if (hasPt) reasons.push(`parking relief ${spatialContext?.parkingZone}`);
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
        contributionNote: 'Unavailable — no live UDZ or transit integration join supplied.',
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

    const lng = parcel.center?.lng ?? (Array.isArray(parcel.center) ? parcel.center[0] : 0);
    const lat = parcel.center?.lat ?? (Array.isArray(parcel.center) ? parcel.center[1] : 0);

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
      scenarioId,
      evaluatedAt: new Date().toISOString()
    };
  }
}
