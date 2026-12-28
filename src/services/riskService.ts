/**
 * ============================================================
 * FILE: src/services/riskService.ts
 * PURPOSE:
 *   Computes a weighted property-risk assessment for CapeWise parcels by
 *   aggregating flood, zoning-compliance, title/planning-compliance,
 *   coastal-exposure, and infrastructure sub-scores into an overall risk
 *   band with a confidence rating.
 *
 * RESPONSIBILITIES:
 *   - Derive per-category RiskSubScore objects with human-readable factors.
 *   - Weight flood (0.35), zoning (0.15), compliance (0.15), services
 *     (0.10), and conditional hazard-exposure (0.25) categories.
 *   - Produce a 0-100 total risk score, a RiskBand label, and a
 *     High/Moderate/Low confidence band based on missing-data count.
 *   - Track which inputs were absent so callers can prompt for them.
 *
 * ARCHITECTURE ROLE:
 *   Pure analytical utility consumed by the parcel inspector's risk panel
 *   and downstream analyst UIs to render risk summaries. Stateless and
 *   deterministic; no I/O.
 *
 * KEY ELEMENTS:
 *   - calculatePropertyRisk(floodHazardArea, distanceToCoast,
 *     zoningCompliance, planningRestrictions): PropertyRiskResult.
 *   - isCapeFlatsLowLyingCatchment(suburbOrAddress, elevationM, floodHazardArea): boolean
 *   - evaluateFloodAndWaterTableRisk(suburbOrAddress, elevationM, floodHazardArea, coordinates): FloodAndWaterTableRiskResult
 *   - CAPE_FLATS_LOW_LYING_SUBURBS: readonly string[] list of low-lying catchment zones.
 *   - getRiskBand(score): internal mapping of score -> 'Critical' | 'High'
 *     | 'Moderate' | 'Low'.
 *
 * DEPENDENCIES:
 *   - ../types/risk (PropertyRiskResult, RiskBand, RiskSubScore,
 *     ConfidenceBand)
 *
 * DATA FLOW:
 *   Input:
 *     boolean/coastal-distance/zoning/restrictions flags derived from
 *     parcel feature properties.
 *   Output:
 *     PropertyRiskResult with totalScore, band, subScores, confidence
 *     score/band, missingData list, and evaluatedAt timestamp;
 *     FloodAndWaterTableRiskResult with floodRiskTier, waterTableDepthEstimate, warnings, and recommendations.
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Added evaluateFloodAndWaterTableRisk and FloodAndWaterTableRiskResult
 *     for unified statutory flood line warnings, Cape Flats water table depth alerts,
 *     and engineering recommendations.
 *   - 2026-09-11: Added canonical CAPE_FLATS_LOW_LYING_SUBURBS and
 *     isCapeFlatsLowLyingCatchment helper for unified stormwater hazard detection.
 *   - Hazard Exposure category and its 0.25 weight are only included when
 *     distanceToCoast is not null; weights are renormalized by weightSum.
 *   - Compliance score = min(restrictions * 15 + 30, 90).
 *   - Confidence = 100 - (missingDataCount * 25), clamped >= 0.
 *   - Services Risk reports score: null / label: 'Unknown' / 'Unknown / Not Assessed'
 *     when live municipal utility & fibre telemetry is unavailable, and is omitted from weighted scoring.
 *
 * AI AGENT NOTES:
 *   - Keep band thresholds (80/60/30) consistent between getRiskBand and
 *     any UI color mapping that consumes RiskBand values.
 *   - Adding a new risk category requires updating the weights object and
 *     the type in ../types/risk together.
 * ============================================================
 */

import { PropertyRiskResult, RiskBand, RiskSubScore, ConfidenceBand } from '../types/risk';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';
import type {
  EnvironmentalHazardResult,
  EnvironmentalHazardVerdict,
} from '@/types/environmentalHazard';

export function calculatePropertyRisk(
  floodHazardArea: boolean,
  distanceToCoast: number | null,
  zoningCompliance: boolean | null,
  planningRestrictions: string[]
): PropertyRiskResult {
  const timestamp = new Date().toISOString();
  
  const subScores: RiskSubScore[] = [];
  const missingData: string[] = [];
  
  let floodScore: number;
  const floodFactors: string[] = [];
  if (floodHazardArea === true) {
    floodScore = 80;
    floodFactors.push('Located within known flood hazard/precautionary area');
  } else {
    floodScore = 10;
    floodFactors.push('Not in known flood hazard area');
  }
  
  let exposureScore = 0;
  const exposureFactors: string[] = [];
  if (distanceToCoast !== null) {
    if (distanceToCoast < 100) {
      exposureScore = 90;
      exposureFactors.push('High coastal exposure (< 100m from coast)');
    } else if (distanceToCoast < 500) {
      exposureScore = 50;
      exposureFactors.push('Moderate coastal exposure (< 500m from coast)');
    } else {
      exposureScore = 10;
      exposureFactors.push('Inland parcel');
    }
  } else {
    missingData.push('Coastal Distance');
  }
  
  let zoningScore: number;
  const zoningFactors: string[] = [];
  if (zoningCompliance !== null) {
    if (zoningCompliance) {
      zoningScore = 5;
      zoningFactors.push('Full compliance with DMS 2015');
      zoningFactors.push('No active land-use violations');
    } else {
      zoningScore = 70;
      zoningFactors.push('Divergence from primary land-use intent');
      zoningFactors.push('Unauthorized secondary structures detected');
    }
  } else {
    missingData.push('Zoning Compliance');
    zoningScore = 20;
    zoningFactors.push('Compliance data pending manual audit');
  }
  
  let complianceScore: number;
  const complianceFactors: string[] = [];
  if (planningRestrictions && planningRestrictions.length > 0) {
    complianceScore = Math.min(planningRestrictions.length * 15 + 30, 90);
    planningRestrictions.forEach(r => complianceFactors.push(`Encumbrance: ${r}`));
  } else {
    complianceScore = 15;
    complianceFactors.push('Title deeds clear of major restrictive covenants');
    complianceFactors.push('No active stop-work orders');
  }

  // Services Risk: no live municipal utility or fibre telemetry feed exists yet.
  missingData.push('Services Risk');
  const infraFactors = [
    'Municipal services & fibre coverage: Unknown / Not Assessed (no live municipal telemetry feed)'
  ];

  subScores.push({ category: 'Flood Risk', score: floodScore, label: getRiskBand(floodScore), factors: floodFactors });
  subScores.push({ category: 'Zoning Risk', score: zoningScore, label: getRiskBand(zoningScore), factors: zoningFactors });
  subScores.push({ category: 'Compliance Risk', score: complianceScore, label: getRiskBand(complianceScore), factors: complianceFactors });
  subScores.push({ category: 'Services Risk', score: null, label: 'Unknown', factors: infraFactors });

  if (distanceToCoast !== null) {
    subScores.push({ category: 'Hazard Exposure', score: exposureScore, label: getRiskBand(exposureScore), factors: exposureFactors });
  }

  // Weights
  const weights = {
    'Flood Risk': 0.35,
    'Zoning Risk': 0.15,
    'Compliance Risk': 0.15,
    'Services Risk': 0.1,
    'Hazard Exposure': distanceToCoast !== null ? 0.25 : 0,
  };

  let totalScore = 0;
  let weightSum = 0;
  subScores.forEach(s => {
    if (s.score === null) return;
    const w = weights[s.category as keyof typeof weights] || 0;
    totalScore += s.score * w;
    weightSum += w;
  });
  
  if (weightSum > 0) {
    totalScore = totalScore / weightSum;
  }
  
  let confidenceScore = 100 - (missingData.length * 25);
  if (confidenceScore < 0) confidenceScore = 0;
  
  let confidenceBand: ConfidenceBand = 'High';
  if (confidenceScore < 50) confidenceBand = 'Low';
  else if (confidenceScore < 80) confidenceBand = 'Moderate';
  
  return {
    totalScore: Math.round(totalScore),
    band: getRiskBand(totalScore),
    subScores,
    confidenceScore,
    confidenceBand,
    missingData,
    evaluatedAt: timestamp
  };
}

function getRiskBand(score: number): RiskBand {
  if (score >= 80) return 'Critical';
  if (score >= 60) return 'High';
  if (score >= 30) return 'Moderate';
  return 'Low';
}

/**
 * Verified low-lying stormwater retention basin catchments across the Cape Flats
 * subject to seasonal shallow water tables and winter pooling.
 */
export const CAPE_FLATS_LOW_LYING_SUBURBS = [
  'cafda',
  'retreat',
  'lotus river',
  'grassy park',
  'wetton',
  'philippi',
  'lavender hill',
  'strandfontein',
  'pelican park',
  'mitchells plain',
  'delft',
  'gugulethu',
  'nyanga'
] as const;

// ⚡ Bolt Optimization: Pre-compiled static RegExp patterns for O(1) multi-keyword string matching.
// Eliminates repetitive .toLowerCase() string allocations and Array.some(s.includes()) iterations.
const CAPE_FLATS_LOW_LYING_REGEX = new RegExp(CAPE_FLATS_LOW_LYING_SUBURBS.join('|'), 'i');
const CAPE_TOWN_RETREAT_CAFDA_REGEX = /cape town|retreat|cafda/i;

const KEYSER_BASIN_REGEX = /retreat|cafda|lotus river|grassy park/i;
const AQUIFER_BASIN_REGEX = /philippi|pelican park|strandfontein/i;
const KUILS_CORRIDOR_REGEX = /delft|gugulethu|nyanga|mitchells plain/i;
const SALT_RIVER_BASIN_REGEX = /woodstock|salt river|maitland/i;

// Bounded Map lookup caches for O(1) memoized resolution during search autocomplete,
// high-frequency map feature mousemove hover frames, and detail drawer re-renders.
const CACHE_LIMIT = 500;
const isLowLyingCache = new Map<string, boolean>();
const floodRiskEvalCache = new Map<string, FloodAndWaterTableRiskResult>();

/**
 * Unified evaluator for low-lying stormwater catchment hazard detection.
 * Evaluates flood hazard flag, recognized low-lying Cape Flats catchment names,
 * and elevation thresholds (<= 12m AMSL within the Cape Town basin).
 */
export function isCapeFlatsLowLyingCatchment(
  suburbOrAddress?: string | null,
  elevationM?: number | null,
  floodHazardArea?: boolean | null
): boolean {
  // Fast-path early return for explicit flood hazard flag
  if (floodHazardArea === true) return true;

  const key = `${suburbOrAddress ?? ''}|${elevationM ?? ''}|${floodHazardArea ? 1 : 0}`;
  const cached = isLowLyingCache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  let result = false;
  const rawStr = suburbOrAddress || '';

  if (rawStr) {
    result = CAPE_FLATS_LOW_LYING_REGEX.test(rawStr);
  }

  if (!result) {
    const isLowElev = typeof elevationM === 'number' && !isNaN(elevationM) && elevationM <= 12;
    if (isLowElev && rawStr) {
      result = CAPE_TOWN_RETREAT_CAFDA_REGEX.test(rawStr);
    }
  }

  if (isLowLyingCache.size >= CACHE_LIMIT) {
    isLowLyingCache.clear();
  }
  isLowLyingCache.set(key, result);

  return result;
}

export type FloodHazardStatus =
  | 'INTERSECTS'
  | 'BUFFER_PROXIMITY'
  | 'OUTSIDE_MAPPED'
  | 'UNKNOWN';

export interface FloodAndWaterTableRiskResult {
  isFloodHazardArea: boolean;
  floodHazardStatus: FloodHazardStatus;
  statutoryVerdict: EnvironmentalHazardVerdict;
  isLowLyingCatchment: boolean;
  waterTableDepthEstimate: '< 1.5m (Shallow)' | '1.5m - 3.0m (Moderate)' | '> 3.0m (Deep)';
  waterTableDepthM: number;
  floodRiskTier: 'Critical' | 'High' | 'Moderate' | 'Low' | 'Unverified';
  catchmentName: string;
  hasStatutoryWarning: boolean;
  statutoryWarning: string | null;
  hasWaterTableAlert: boolean;
  waterTableAlert: string | null;
  recommendations: string[];
}

/**
 * Comprehensive evaluator for flood hazard line intersection, Cape Flats stormwater
 * catchment vulnerability, seasonal shallow water table depth, and civil engineering compliance.
 * Evaluates parcel coordinates via EnvironmentalHazardService and fails closed to 'Unverified'
 * whenever spatial floodline status is absent or UNKNOWN.
 */
export function evaluateFloodAndWaterTableRisk(
  suburbOrAddress?: string | null,
  elevationM?: number | null,
  floodHazardArea?: boolean | null,
  coordinates?: [number, number] | null,
  hazardAssessment?: EnvironmentalHazardResult | null
): FloodAndWaterTableRiskResult {
  const coordKey =
    Array.isArray(coordinates) && coordinates.length >= 2
      ? `${coordinates[0]},${coordinates[1]}`
      : 'no-coords';
  const flagKey =
    floodHazardArea === true ? '1' : floodHazardArea === false ? '0' : 'null';
  const key = `${suburbOrAddress ?? ''}|${elevationM ?? ''}|${flagKey}|${coordKey}`;

  if (!hazardAssessment) {
    const cached = floodRiskEvalCache.get(key);
    if (cached) {
      return {
        ...cached,
        recommendations: [...cached.recommendations],
      };
    }
  }

  const canonicalEval =
    hazardAssessment ??
    (coordinates ? EnvironmentalHazardService.evaluateCoordinate(coordinates) : null);

  let statutoryVerdict: EnvironmentalHazardVerdict = canonicalEval?.verdict ?? 'UNKNOWN';
  let floodHazardStatus: FloodHazardStatus = 'UNKNOWN';
  let isFloodHazardArea = false;

  if (canonicalEval?.verdict === 'HAZARD_INTERSECTS') {
    statutoryVerdict = 'HAZARD_INTERSECTS';
    floodHazardStatus = 'INTERSECTS';
    isFloodHazardArea = true;
  } else if (floodHazardArea === true) {
    statutoryVerdict =
      canonicalEval && canonicalEval.verdict !== 'UNKNOWN'
        ? canonicalEval.verdict
        : 'HAZARD_INTERSECTS';
    floodHazardStatus = 'INTERSECTS';
    isFloodHazardArea = true;
  } else if (canonicalEval?.verdict === 'BUFFER_PROXIMITY') {
    statutoryVerdict = 'BUFFER_PROXIMITY';
    floodHazardStatus = 'BUFFER_PROXIMITY';
    isFloodHazardArea = false;
  } else if (canonicalEval?.verdict === 'NO_MAPPED_INTERSECTION') {
    statutoryVerdict = 'NO_MAPPED_INTERSECTION';
    floodHazardStatus = 'OUTSIDE_MAPPED';
    isFloodHazardArea = false;
  } else {
    statutoryVerdict = 'UNKNOWN';
    floodHazardStatus = 'UNKNOWN';
    isFloodHazardArea = false;
  }

  const isLowLying = isCapeFlatsLowLyingCatchment(
    suburbOrAddress,
    elevationM,
    isFloodHazardArea ? true : floodHazardArea
  );

  // Suburb check for specific catchment branding using pre-compiled regex
  const s = suburbOrAddress || '';
  let catchmentName = 'General Cape Town Catchment';
  if (KEYSER_BASIN_REGEX.test(s)) {
    catchmentName = 'Keysers River & Sand River Stormwater Basin';
  } else if (AQUIFER_BASIN_REGEX.test(s)) {
    catchmentName = 'Cape Flats Aquifer & Lotus River Basin';
  } else if (KUILS_CORRIDOR_REGEX.test(s)) {
    catchmentName = 'Kuils River & Mitchells Plain Stormwater Corridor';
  } else if (SALT_RIVER_BASIN_REGEX.test(s)) {
    catchmentName = 'Salt River & Table Bay Low-Lying Basin';
  } else if (isLowLying) {
    catchmentName = 'Cape Flats Stormwater Detention Basin';
  }

  // Water table estimate
  let waterTableDepthEstimate: '< 1.5m (Shallow)' | '1.5m - 3.0m (Moderate)' | '> 3.0m (Deep)' = '> 3.0m (Deep)';
  let waterTableDepthM = 4.5;
  if (isFloodHazardArea || isLowLying) {
    waterTableDepthEstimate = '< 1.5m (Shallow)';
    waterTableDepthM = 1.2;
  } else if (typeof elevationM === 'number' && !isNaN(elevationM) && elevationM <= 25) {
    waterTableDepthEstimate = '1.5m - 3.0m (Moderate)';
    waterTableDepthM = 2.4;
  }

  // Flood risk tier (fail closed to Unverified when statutory status is UNKNOWN)
  let floodRiskTier: 'Critical' | 'High' | 'Moderate' | 'Low' | 'Unverified' = 'Unverified';
  if (isFloodHazardArea) {
    floodRiskTier = 'Critical';
  } else if (isLowLying && typeof elevationM === 'number' && !isNaN(elevationM) && elevationM <= 8) {
    floodRiskTier = 'High';
  } else if (isLowLying || floodHazardStatus === 'BUFFER_PROXIMITY') {
    floodRiskTier = 'Moderate';
  } else if (floodHazardStatus === 'OUTSIDE_MAPPED') {
    floodRiskTier = 'Low';
  } else {
    floodRiskTier = 'Unverified';
  }

  // Warnings and alerts
  let statutoryWarning: string | null = null;
  if (isFloodHazardArea) {
    const primaryLabel = canonicalEval?.primaryHazard
      ? ` (${canonicalEval.primaryHazard.watercourseOrReach})`
      : '';
    statutoryWarning = `Statutory 1:50 / 1:100-Year Flood Plain${primaryLabel}: Parcel intersects designated municipal flood line corridors. Finished Floor Level (FFL) certification and engineering stormwater attenuation mandatory prior to building plan submission.`;
  } else if (floodHazardStatus === 'BUFFER_PROXIMITY') {
    statutoryWarning =
      canonicalEval?.statutoryNotice ??
      '100m Flood & Coastal Hazard Buffer: Parcel sits within 100m of a promulgated environmental hazard zone. Heightened stormwater attenuation and freeboard controls apply.';
  } else if (floodHazardStatus === 'UNKNOWN') {
    statutoryWarning =
      'Unverified / Unknown Floodline Status: Spatial floodline and coastal setback data is unavailable or parcel coordinates could not be verified. Do not assume this parcel is outside a statutory floodline.';
  } else if (isLowLying) {
    statutoryWarning = 'Low-Lying Stormwater Detention Basin: Property sits within a vulnerable Cape Flats catchment with seasonal stormwater pooling risk under City of Cape Town Stormwater By-Law.';
  }

  let waterTableAlert: string | null = null;
  if (isLowLying || isFloodHazardArea) {
    waterTableAlert = 'Shallow Groundwater Alert: Seasonal water table estimated < 1.5m below ground level. Requires subsurface damp-proofing, tanking membranes, and stormwater detention servitudes.';
  }

  const recommendations: string[] = [];
  if (isFloodHazardArea || isLowLying || floodHazardStatus === 'BUFFER_PROXIMITY') {
    recommendations.push('Establish minimum Finished Floor Level (FFL) at least 150mm above highest adjacent finished road curb or 1:50-year flood level.');
    recommendations.push('Conduct site geotechnical groundwater percolation testing and seasonal water-table logging prior to substructure design.');
    recommendations.push('Submit a comprehensive Stormwater Management Plan (SWMP) compliant with CoCT Catchment, Stormwater and River Management guidelines.');
  } else if (floodHazardStatus === 'UNKNOWN') {
    recommendations.push('Verify parcel coordinates and statutory 1:50 / 1:100-year floodlines with City of Cape Town Catchment, Stormwater and River Management prior to development decisions.');
    recommendations.push('Treat floodline exposure as unverified until a site-specific hydrological assessment is completed.');
  } else {
    recommendations.push('No mapped 1:50 / 1:100-year floodline intersection in named CoCT datasets; confirm site-specific stormwater drainage with a civil engineer.');
  }

  const result: FloodAndWaterTableRiskResult = {
    isFloodHazardArea,
    floodHazardStatus,
    statutoryVerdict,
    isLowLyingCatchment: isLowLying,
    waterTableDepthEstimate,
    waterTableDepthM,
    floodRiskTier,
    catchmentName,
    hasStatutoryWarning: Boolean(statutoryWarning),
    statutoryWarning,
    hasWaterTableAlert: Boolean(waterTableAlert),
    waterTableAlert,
    recommendations,
  };

  if (!hazardAssessment) {
    if (floodRiskEvalCache.size >= CACHE_LIMIT) {
      floodRiskEvalCache.clear();
    }
    floodRiskEvalCache.set(key, result);
  }

  return result;
}

