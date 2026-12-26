/**
 * ============================================================
 * FILE: src/lib/firestoreDateFormat.ts
 * PURPOSE:
 *   Shared UI date-formatting helpers for Firestore Timestamp-like values.
 *   Centralizes recurring display patterns (card dates, audit timestamps,
 *   locale table dates, and ISO strings) while delegating all timestamp
 *   parsing to the zero-dependency converters in src/lib/firestoreUtils.ts.
 *
 * RESPONSIBILITIES:
 *   - Format card timestamps with date-fns ('MMM d, yyyy') and 'Recently' fallback
 *   - Format audit log timestamps with .toLocaleString() and current-time fallback
 *   - Format table dates with .toLocaleDateString() and 'N/A' fallback
 *   - Format ISO date strings with .toISOString() and caller-supplied fallback
 *
 * ARCHITECTURE ROLE:
 *   UI-only display formatting layer consumed by React components and pages.
 *   Kept separate from src/lib/firestoreUtils.ts so server routes, hooks, and
 *   lazy Firebase boundaries never pull date-fns or UI helpers into their bundles.
 *
 * KEY ELEMENTS:
 *   - formatFirestoreCardDate (exported function)
 *   - formatFirestoreAuditTimestamp (exported function)
 *   - formatFirestoreLocaleDate (exported function)
 *   - formatFirestoreIsoDate (exported function)
 *
 * DEPENDENCIES:
 *   - date-fns (format)
 *   - ./firestoreUtils (toFirestoreDate, FirestoreTimestampParseOptions)
 *
 * DATA FLOW:
 *   Input:
 *     Unknown Firestore timestamp-like value + optional fallback / parse options
 *   Output:
 *     Formatted display string preserving caller-expected fallback behavior
 *
 * CHANGE NOTES:
 *   - Created to eliminate duplicated UI date-formatting patterns across cards,
 *     audit trails, and admin tables without violating firestoreUtils.ts's
 *     zero-import boundary.
 *
 * AI AGENT NOTES:
 *   - Never import this module from src/server/ or src/hooks/ — non-UI layers
 *     must import pure converters directly from src/lib/firestoreUtils.ts.
 * ============================================================
 */

import { format } from 'date-fns';
import {
  toFirestoreDate,
  type FirestoreTimestampParseOptions,
} from './firestoreUtils';

export interface FormatFirestoreLocaleDateOptions extends FirestoreTimestampParseOptions {
  /** Fallback string returned when the value cannot be parsed into a valid Date. Defaults to 'N/A'. */
  fallback?: string;
}

/**
 * Formats a Firestore timestamp for card badges using `MMM d, yyyy`.
 * Returns `fallback` (default `'Recently'`) when missing or invalid.
 */
export function formatFirestoreCardDate(value: unknown, fallback = 'Recently'): string {
  const date = toFirestoreDate(value);
  return date ? format(date, 'MMM d, yyyy') : fallback;
}

/**
 * Formats an audit log timestamp using `.toLocaleString()`.
 * Falls back to `(fallbackDate ?? new Date()).toLocaleString()` when missing or invalid.
 */
export function formatFirestoreAuditTimestamp(value: unknown, fallbackDate?: Date): string {
  const date = toFirestoreDate(value);
  return (date ?? fallbackDate ?? new Date()).toLocaleString();
}

/**
 * Formats a Firestore timestamp for table cells using `.toLocaleDateString()`.
 * Returns `options.fallback` (default `'N/A'`) when missing or invalid.
 */
export function formatFirestoreLocaleDate(
  value: unknown,
  options?: FormatFirestoreLocaleDateOptions,
): string {
  const fallback = options?.fallback ?? 'N/A';
  const date = toFirestoreDate(value, { parseStrings: options?.parseStrings });
  return date ? date.toLocaleDateString() : fallback;
}

/**
 * Formats a Firestore timestamp as an ISO-8601 string using `.toISOString()`.
 * Returns caller-supplied `fallback` when missing or invalid.
 */
export function formatFirestoreIsoDate(
  value: unknown,
  fallback: string,
  options?: FirestoreTimestampParseOptions,
): string {
  const date = toFirestoreDate(value, options);
  return date ? date.toISOString() : fallback;
}
