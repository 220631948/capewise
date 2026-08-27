/**
 * ============================================================
 * FILE: src/types/history.ts
 * PURPOSE:
 *   Defines contracts for property history: individual sale/transfer
 *   transactions, year-over-year valuation trends, and detected ownership
 *   changes.
 *
 * RESPONSIBILITIES:
 *   - Shape transaction events, valuation trend rows, and ownership-change
 *     detection results.
 *
 * ARCHITECTURE ROLE:
 *   Produced by src/services/historyService.ts and
 *   src/services/ownershipService.ts; consumed by
 *   src/components/history/TransactionTimeline.tsx,
 *   src/components/charts/ValuationTrendChart.tsx, and
 *   src/components/ownership/OwnershipChangeAlert.tsx.
 *
 * KEY ELEMENTS:
 *   - TransactionEvent (date, price, type, titleDeedNumber, ownershipChange)
 *   - ValuationTrend (year, value, source)
 *   - OwnershipChangeEvent (detected, owner/category before-after,
 *     transferDate, eventType)
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * DATA FLOW:
 *   Input:
 *     historyService maps raw feature rows into TransactionEvent[] /
 *     ValuationTrend[]; ownershipService detects ownership changes.
 *   Output:
 *     Timeline/chart components render the typed series; alert components
 *     react to OwnershipChangeEvent.
 *
 * CHANGE NOTES:
 *   - eventType is a closed union; adding transfer kinds breaks the alert
 *     logic and any switches.
 *   - Most OwnershipChangeEvent fields are optional because source data is
 *     sparse — do not make them required.
 *
 * AI AGENT NOTES:
 *   - Keep optional fields optional; upstream data is incomplete by design.
 *   - Do not duplicate history shapes in service or component layers.
 * ============================================================
 */
export interface TransactionEvent {
  date: string;
  price: number;
  type: string;
  titleDeedNumber?: string;
  ownershipChange?: boolean;
}

export interface ValuationTrend {
  year: string;
  value: number;
  source: string;
}

export interface OwnershipChangeEvent {
  detected: boolean;
  previousOwnerType?: string;
  newOwnerType?: string;
  previousOwnerCategory?: string;
  newOwnerCategory?: string;
  transferDate?: string;
  eventType?: 'Sale' | 'Inheritance' | 'Subdivision' | 'Consolidation' | 'Transfer';
}
