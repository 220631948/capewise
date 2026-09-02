/**
 * ============================================================
 * FILE: src/types/risk.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's types layer, contributing to overall system architecture.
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
 *   - RiskSubScore (category, score, label, factors)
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
  score: number; // 0-100
  label: RiskBand;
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
