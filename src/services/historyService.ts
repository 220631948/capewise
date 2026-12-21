/**
 * ============================================================
 * FILE: src/services/historyService.ts
 * PURPOSE:
 *   Thin adapter that normalizes raw, loosely-typed historical property
 *   records into the typed TransactionEvent and ValuationTrend contracts
 *   used by the CapeWise parcel history UI.
 *
 * RESPONSIBILITIES:
 *   - Map raw feature-history rows into TransactionEvent[] (date, price,
 *     type, title deed, ownership change flag).
 *   - Map raw valuation-history rows into ValuationTrend[] (year, value,
 *     source).
 *   - Apply deterministic chronological ordering to both outputs.
 *   - Degrade gracefully to empty arrays on null/empty input.
 *
 * ARCHITECTURE ROLE:
 *   Pure data-transform helper consumed by parcel-inspector components and
 *   history panels that need typed, time-ordered history series. It holds
 *   no state and performs no I/O.
 *
 * KEY ELEMENTS:
 *   - getTransactionHistory(featureHistory): newest-first TransactionEvent[].
 *   - getValuationTrends(history): oldest-first ValuationTrend[].
 *
 * DEPENDENCIES:
 *   - ../types/history (TransactionEvent, ValuationTrend)
 *
 * DATA FLOW:
 *   Input:
 *     any[] arrays sourced from feature properties / Firestore history
 *     payloads (each row carrying date/price/type/titleDeedNumber/
 *     ownershipChange or year/value/source fields).
 *   Output:
 *     Typed TransactionEvent[] / ValuationTrend[] sorted chronologically.
 *
 * CHANGE NOTES:
 *   - getTransactionHistory sorts descending (newest first) while
 *     getValuationTrends sorts ascending by year — the opposite orders.
 *   - Inputs are unvalidated any[]; missing date/year fields will produce
 *     NaN orderings, so callers should pre-filter records.
 *
 * AI AGENT NOTES:
 *   - Do not add business logic here (ownership detection lives in
 *     ownershipService). Keep this file a pure type adapter.
 *   - If TransactionEvent/ValuationTrend shapes change, update both the
 *     types module and this mapper in the same commit.
 * ============================================================
 */

import { TransactionEvent, ValuationTrend } from '../types/history';

export function getTransactionHistory(featureHistory: any[]): TransactionEvent[] {
  if (!featureHistory || featureHistory.length === 0) return [];

  return featureHistory
    .map((h) => ({
      date: h.date,
      price: h.price,
      type: h.type,
      titleDeedNumber: h.titleDeedNumber,
      ownershipChange: h.ownershipChange,
    }))
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export function getValuationTrends(history: any[]): ValuationTrend[] {
  if (!history || history.length === 0) return [];
  return history
    .map((h) => ({
      year: h.year,
      value: h.value,
      source: h.source,
    }))
    .sort((a, b) => Number(a.year) - Number(b.year));
}
