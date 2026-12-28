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
 *   - ComparableFilterOptions (radiusMeters, maxRecencyMonths, sameZoningOnly)
 *   - FilteredComparableAnalysis (comparables, medianPricePerSqm, distanceWeightedValuationZar, valuationVariancePercent)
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

export interface ComparableFilterOptions {
  radiusMeters: number;
  maxRecencyMonths: number | null; // null means all recency
  sameZoningOnly: boolean;
  /** ISO date string anchoring time-adjustment & recency (defaults to GV2025 base date '2025-07-01'). */
  valuationBaseDate?: string;
}

export type ConfidenceGrade = 'A' | 'B' | 'C' | 'D' | 'E';

export interface FilteredComparableAnalysis {
  comparables: ComparableSale[];
  totalAvailable: number;
  filteredCount: number;
  medianPricePerSqm: number | null;
  timeAdjustedPricePerSqm?: number | null;
  distanceWeightedValuationZar: number | null;
  valuationRange?: {
    lowZar: number;
    expectedZar: number;
    highZar: number;
  };
  municipalValuationZar: number | null;
  valuationVariancePercent: number | null; // Market comp vs Municipal roll variance %
  confidenceScore: number;
  confidenceCategory: ConfidenceCategory;
  confidenceGrade?: ConfidenceGrade;
}

export type ConfidenceCategory = 'High' | 'Moderate' | 'Low';

export interface ValuationConfidenceBreakdown {
  dataVolume: number;
  recency: number;
  distance: number;
  similarity: number;
}

export interface ValuationResult {
  estimatedValue: number | null;
  valuationMethod: string;
  confidenceScore: number | null;
  confidenceCategory: ConfidenceCategory | null;
  confidenceBreakdown?: ValuationConfidenceBreakdown | null;
  valuationTimestamp: string;
  rentalEstimate?: number;
  marketSegment?: string;
  keyDrivers?: string[];
}
