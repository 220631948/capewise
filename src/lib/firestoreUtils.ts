/**
 * ============================================================
 * FILE: src/lib/firestoreUtils.ts
 * PURPOSE:
 *   Provides zero-dependency Firestore data utilities:
 *   - sanitizeForFirestore: recursively converts undefined values to null
 *     so payloads can be written to Firestore without schema errors.
 *   - getFirestoreTimestampMillis: normalizes Firestore Timestamp-like values
 *     into epoch milliseconds.
 *   - compareByUpdatedAtDesc: descending comparator for records with updatedAt.
 *
 * RESPONSIBILITIES:
 *   - Recursively sanitize objects/arrays for Firestore compatibility
 *   - Convert undefined values to null
 *   - Normalize Firestore Timestamp-like objects/values to epoch milliseconds
 *   - Sort records newest-first by updatedAt without importing firebase/firestore
 *
 * ARCHITECTURE ROLE:
 *   Shared zero-dependency utility module used by safeFirestore, Firestore
 *   collection helpers, and workspace data hooks (including lazy-loaded
 *   Firebase hooks such as useProjects).
 *
 * KEY ELEMENTS:
 *   - sanitizeForFirestore (exported generic function)
 *   - HasUpdatedAt (exported interface)
 *   - FirestoreTimestampLike (exported interface)
 *   - getFirestoreTimestampMillis (exported pure function)
 *   - compareByUpdatedAtDesc (exported pure comparator)
 *
 * DEPENDENCIES:
 *   - None (no imports; preserves lazy Firebase loading boundaries)
 *
 * DATA FLOW:
 *   Input:
 *     arbitrary data (T), Firestore timestamp-like values, or records with updatedAt
 *   Output:
 *     sanitized data with undefined -> null, epoch millis, or sort order delta
 *
 * CHANGE NOTES:
 *   - Replaced the previous leading comment block with this header
 *   - Added pure getFirestoreTimestampMillis and compareByUpdatedAtDesc helpers
 *
 * AI AGENT NOTES:
 *   - Keep this module free of external/Firebase imports so callers with lazy
 *     Firebase loading boundaries (e.g. useProjects) can import it eagerly.
 *   - sanitizeForFirestore mutates a copy, not the original reference.
 * ============================================================
 */
export function sanitizeForFirestore<T>(data: T): T {
  if (data === undefined) return null as any;
  if (data === null || typeof data !== 'object') return data;

  if (Array.isArray(data)) {
    return data.map((item) => sanitizeForFirestore(item)) as any;
  }

  const sanitized: any = {};
  for (const key in data) {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      const value = data[key];
      if (value !== undefined) {
        sanitized[key] = sanitizeForFirestore(value);
      } else {
        // Explicitly set undefined to null for Firestore compatibility
        sanitized[key] = null;
      }
    }
  }
  return sanitized as T;
}

export interface HasUpdatedAt {
  updatedAt?: unknown;
}

export interface FirestoreTimestampLike {
  toMillis?: () => number;
  seconds?: number;
}

export function getFirestoreTimestampMillis(value: unknown): number {
  if (value === null || value === undefined) return 0;

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }

  if (typeof value === 'object') {
    const ts = value as FirestoreTimestampLike;
    if (typeof ts.toMillis === 'function') {
      const ms = ts.toMillis();
      return typeof ms === 'number' && Number.isFinite(ms) ? ms : 0;
    }
    if (typeof ts.seconds === 'number' && Number.isFinite(ts.seconds)) {
      return ts.seconds * 1000;
    }
  }

  return 0;
}

export function compareByUpdatedAtDesc(a: HasUpdatedAt, b: HasUpdatedAt): number {
  return getFirestoreTimestampMillis(b.updatedAt) - getFirestoreTimestampMillis(a.updatedAt);
}
