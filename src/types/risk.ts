/**
 * ============================================================
 * FILE: src/types/risk.ts
 * PURPOSE:
 *   Defines contracts for property risk scoring — the overall risk band,
 *   per-category sub-scores, and confidence/missing-data metadata.
 *
 * RESPONSIBILITIES:
 *   - Shape risk bands, confidence bands, sub-scores, and the result.
 *
 * ARCHITECTURE ROLE:
 *   Produced by src/services/riskService.ts, loaded via
 *   src/hooks/usePropertyRisk.ts, and rendered by
 *   src/components/risk/PropertyRiskPanel.tsx.
 *
 * KEY ELEMENTS:
 *   - RiskBand ('Low' | 'Moderate' | 'High' | 'Critical')
 *   - ConfidenceBand ('High' | 'Moderate' | 'Low')
 *   - RiskSubScore (category, score: number | null, label: RiskBand | 'Unknown', factors)
 *   - PropertyRiskResult (totalScore, band, subScores, confidenceScore,
 *     confidenceBand, missingData, evaluatedAt)
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * DATA FLOW:
 *   Input:
 *     riskService computes totalScore and per-category subScores.
 *   Output:
 *     PropertyRiskPanel renders the band, sub-scores, and influencing factors.
 *
 * CHANGE NOTES:
 *   - 2026-11-11 (Priority 1B Truth Hygiene): Widened RiskSubScore.score (number | null)
 *     and label (RiskBand | 'Unknown') for unassessed infrastructure categories.
 *   - Band unions drive coloring; adding bands breaks styling switches.
 *   - missingData feeds the 'insufficient data' messaging.
 *
 * AI AGENT NOTES:
 *   - Scores stay on the 0-100 scale.
 *   - Keep category strings stable for chart/legend colors.
 * ============================================================
 */
export type RiskBand = 'Low' | 'Moderate' | 'High' | 'Critical';
export type ConfidenceBand = 'High' | 'Moderate' | 'Low';

export interface RiskSubScore {
  category: string;
  score: number | null; // 0-100 when assessed; null when Unknown / Not Assessed
  label: RiskBand | 'Unknown';
  factors: string[];
}

export interface PropertyRiskResult {
  totalScore: number; // 0-100
  band: RiskBand;
  subScores: RiskSubScore[];
  confidenceScore: number;
  confidenceBand: ConfidenceBand;
  missingData: string[];
  evaluatedAt: string;
}
