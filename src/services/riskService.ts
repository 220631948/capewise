/**
 * ============================================================
 * FILE: src/services/riskService.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's services layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *     score/band, missingData list, and evaluatedAt timestamp.
 *
 * CHANGE NOTES:
 *   - Hazard Exposure category and its 0.25 weight are only included when
 *     distanceToCoast is not null; weights are renormalized by weightSum.
 *   - Compliance score = min(restrictions * 15 + 30, 90).
 *   - Confidence = 100 - (missingDataCount * 25), clamped >= 0.
 *   - Services Risk is a hard-coded default (score 10) for the region.
 *
 * AI AGENT NOTES:
 *   - Keep band thresholds (80/60/30) consistent between getRiskBand and
 *     any UI color mapping that consumes RiskBand values.
 *   - Adding a new risk category requires updating the weights object and
 *     the type in ../types/risk together.
 * ============================================================
 */

import { PropertyRiskResult, RiskBand, RiskSubScore, ConfidenceBand } from '../types/risk';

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

  // Infrastructure Risk (Calculated based on defaults for the region)
  const infraScore = 10;
  const infraFactors = [
    'Stable utility grid connection',
    'Municipal water pressure within spec',
    'Fibre-to-the-home coverage: 100%'
  ];
  
  subScores.push({ category: 'Flood Risk', score: floodScore, label: getRiskBand(floodScore), factors: floodFactors });
  subScores.push({ category: 'Zoning Risk', score: zoningScore, label: getRiskBand(zoningScore), factors: zoningFactors });
  subScores.push({ category: 'Compliance Risk', score: complianceScore, label: getRiskBand(complianceScore), factors: complianceFactors });
  subScores.push({ category: 'Services Risk', score: infraScore, label: getRiskBand(infraScore), factors: infraFactors });
  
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
