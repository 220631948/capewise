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
 *   - ComparableSale (price, areaSqm, date, distanceMeter, zoning?, address?, erfNumber?, coordinates?)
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
  zoning?: string;
  address?: string;
  erfNumber?: string;
  coordinates?: [number, number]; // [longitude, latitude] EPSG:4326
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
