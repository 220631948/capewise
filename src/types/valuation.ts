/**
 * ============================================================
 * FILE: src/types/valuation.ts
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
 * FILE: src/types/valuation.ts
 * PURPOSE:
 *   Defines contracts for automated property valuation (AVM) — comparable
 *   sale records and the resulting estimate with method, confidence, and
 *   optional cross-model metadata.
 *
 * RESPONSIBILITIES:
 *   - Shape comparable sales, confidence classification, and the result.
 *
 * ARCHITECTURE ROLE:
 *   Produced by src/services/valuationService.ts; consumed by
 *   src/components/valuation/ConfidenceScoreBadge.tsx and
 *   EstimatedValuePanel.tsx, and embedded as the optional valuation field
 *   of PropertyData in ./property.
 *
 * KEY ELEMENTS:
 *   - ComparableSale (price, areaSqm, date, distanceMeter)
 *   - ConfidenceCategory ('High' | 'Moderate' | 'Low')
 *   - ValuationResult (estimatedValue, valuationMethod, confidenceScore,
 *     confidenceCategory, valuationTimestamp, rentalEstimate?,
 *     marketSegment?, keyDrivers?)
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * DATA FLOW:
 *   Input:
 *     valuationService computes estimatedValue from comparable sales.
 *   Output:
 *     Valuation panels render estimate/confidence; property.ts aggregates it.
 *
 * CHANGE NOTES:
 *   - Core fields are nullable to represent failed valuation — keep them so.
 *   - Confidence category union drives badge styling.
 *   - ./property.ts imports ValuationResult; renaming fields breaks it.
 *
 * AI AGENT NOTES:
 *   - Keep field names stable; downstream aggregators depend on them.
 *   - Do not duplicate valuation types in service or components.
 * ============================================================
 */
export interface ComparableSale {
  id: string;
  price: number;
  areaSqm: number;
  date: string;
  distanceMeter: number;
}

export type ConfidenceCategory = 'High' | 'Moderate' | 'Low';

export interface ValuationResult {
  estimatedValue: number | null;
  valuationMethod: string;
  confidenceScore: number | null;
  confidenceCategory: ConfidenceCategory | null;
  valuationTimestamp: string;
  rentalEstimate?: number;
  marketSegment?: string;
  keyDrivers?: string[];
}
