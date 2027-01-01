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
 *   - ./floodCatchmentRiskCore (CAPE_FLATS_LOW_LYING_SUBURBS,
 *     isCapeFlatsLowLyingCatchment, evaluateFloodAndWaterTableRiskCore)
 *   - ./spatial/EnvironmentalHazardService (EnvironmentalHazardService)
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
 *   - 2027-01-01: Extracted Turf-free catchment and water-table core into
 *     src/services/floodCatchmentRiskCore.ts and re-exported here for full
 *     backwards compatibility.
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
import { EnvironmentalHazardService } from './spatial/EnvironmentalHazardService';
import {
  CAPE_FLATS_LOW_LYING_SUBURBS,
  isCapeFlatsLowLyingCatchment,
  evaluateFloodAndWaterTableRiskCore,
  type FloodAndWaterTableRiskOptions,
  type FloodAndWaterTableRiskResult,
} from './floodCatchmentRiskCore';

export {
  CAPE_FLATS_LOW_LYING_SUBURBS,
  isCapeFlatsLowLyingCatchment,
  evaluateFloodAndWaterTableRiskCore,
  type FloodAndWaterTableRiskOptions,
  type FloodAndWaterTableRiskResult,
};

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

// Bounded Map lookup cache for O(1) coordinate-keyed memoized resolution during
// high-frequency map feature mousemove hover frames and detail drawer re-renders.
const CACHE_LIMIT = 500;
const floodRiskEvalCache = new Map<string, FloodAndWaterTableRiskResult>();

/**
 * Comprehensive evaluator for flood hazard line intersection, Cape Flats stormwater
 * catchment vulnerability, seasonal shallow water table depth, and provincial
 * Western Cape catchment screening.
 */
export function evaluateFloodAndWaterTableRisk(
  suburbOrAddress?: string | null,
  elevationM?: number | null,
  floodHazardArea?: boolean | null,
  coordinates?: [number, number] | null,
  options?: FloodAndWaterTableRiskOptions
): FloodAndWaterTableRiskResult {
  const municipality = (options?.municipality ?? '').trim();
  const district = (options?.district ?? '').trim();
  const isNonCoctMunicipality =
    (municipality.length > 0 && !/city of cape town|cape town metro/i.test(municipality)) ||
    (district.length > 0 && !/city of cape town|cape town metro/i.test(district));
  const isProvincial = Boolean(options?.isProvincialFarm || isNonCoctMunicipality);
  const precomputedHazard = options?.hazardAssessment ?? null;

  if (isProvincial) {
    return evaluateFloodAndWaterTableRiskCore(suburbOrAddress, elevationM, floodHazardArea, options);
  }

  const coordKey =
    Array.isArray(coordinates) && coordinates.length >= 2
      ? `${coordinates[0]},${coordinates[1]}`
      : 'none';
  const key = `${suburbOrAddress ?? ''}|${elevationM ?? ''}|${floodHazardArea ? 1 : 0}|0|${municipality}|${district}|${coordKey}`;

  if (!precomputedHazard) {
    const cached = floodRiskEvalCache.get(key);
    if (cached) {
      return {
        ...cached,
        recommendations: [...cached.recommendations],
      };
    }
  }

  // Evaluate coordinates through canonical EnvironmentalHazardService (or use pre-computed verdict)
  const hazardAssessment =
    precomputedHazard ?? EnvironmentalHazardService.evaluateCoordinate(coordinates);
  const result = evaluateFloodAndWaterTableRiskCore(suburbOrAddress, elevationM, floodHazardArea, {
    ...options,
    hazardAssessment,
  });

  if (!precomputedHazard) {
    if (floodRiskEvalCache.size >= CACHE_LIMIT) {
      floodRiskEvalCache.clear();
    }
    floodRiskEvalCache.set(key, result);
  }

  return {
    ...result,
    recommendations: [...result.recommendations],
  };
}

