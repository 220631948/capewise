/**
 * ============================================================
 * FILE: src/lib/firestoreUtils.ts
 * PURPOSE:
 *   Provides zero-dependency Firestore data utilities:
 *   - sanitizeForFirestore: recursively converts undefined values to null
 *     so payloads can be written to Firestore without schema errors.
 *   - toFirestoreTimestampMillis / getFirestoreTimestampMillis: normalize
 *     Firestore Timestamp-like values into epoch milliseconds (nullable or 0-fallback).
 *   - toFirestoreDate: normalizes Firestore Timestamp-like values into valid Date | null.
 *   - getFirestoreTimestampCacheKey: derives a stable cache-version string preserving
 *     arbitrary strings and nanosecond precision.
 *   - compareByUpdatedAtDesc / compareByCreatedAtDesc: descending comparators.
 *
 * RESPONSIBILITIES:
 *   - Recursively sanitize objects/arrays for Firestore compatibility
 *   - Convert undefined values to null
 *   - Normalize Firestore Timestamp-like objects/values to epoch milliseconds, Date, or cache keys
 *   - Sort records newest-first by updatedAt or createdAt without importing firebase/firestore
 *
 * ARCHITECTURE ROLE:
 *   Shared zero-dependency utility module used by safeFirestore, Firestore
 *   collection helpers, server routes, UI components, and workspace data hooks
 *   (including lazy-loaded Firebase hooks such as useProjects).
 *
 * KEY ELEMENTS:
 *   - sanitizeForFirestore (exported generic function)
 *   - HasUpdatedAt, HasCreatedAt (exported interfaces)
 *   - FirestoreTimestampLike, FirestoreTimestampParseOptions (exported interfaces)
 *   - toFirestoreTimestampMillis, getFirestoreTimestampMillis (exported pure functions)
 *   - toFirestoreDate, getFirestoreTimestampCacheKey (exported pure functions)
 *   - compareByUpdatedAtDesc, compareByCreatedAtDesc (exported pure comparators)
 *
 * DEPENDENCIES:
 *   - None (no imports; preserves lazy Firebase loading boundaries)
 *
 * DATA FLOW:
 *   Input:
 *     arbitrary data (T), Firestore timestamp-like values, or records with updatedAt/createdAt
 *   Output:
 *     sanitized data with undefined -> null, epoch millis, valid Date, cache key, or sort order delta
 *
 * CHANGE NOTES:
 *   - Replaced the previous leading comment block with this header
 *   - Added pure getFirestoreTimestampMillis and compareByUpdatedAtDesc helpers
 *   - Extended FirestoreTimestampLike and added toFirestoreTimestampMillis, toFirestoreDate,
 *     compareByCreatedAtDesc, and getFirestoreTimestampCacheKey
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
    return data.map(item => sanitizeForFirestore(item)) as any;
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

export interface HasCreatedAt {
  createdAt?: unknown;
}

export interface FirestoreTimestampLike {
  toMillis?: () => number;
  toDate?: () => Date;
  seconds?: number;
  nanoseconds?: number;
  _seconds?: number;
  _nanoseconds?: number;
}

export interface FirestoreTimestampParseOptions {
  allowString?: boolean;
}

export function toFirestoreTimestampMillis(
  value: unknown,
  options?: FirestoreTimestampParseOptions,
): number | null {
  if (value === null || value === undefined) return null;

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === 'string') {
    if (!options?.allowString) return null;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof value === 'object') {
    const ts = value as FirestoreTimestampLike;
    if (typeof ts.toMillis === 'function') {
      const ms = ts.toMillis();
      return typeof ms === 'number' && Number.isFinite(ms) ? ms : null;
    }
    if (typeof ts.toDate === 'function') {
      const date = ts.toDate();
      if (date instanceof Date) {
        const ms = date.getTime();
        return Number.isFinite(ms) ? ms : null;
      }
      return null;
    }
    if (typeof ts.seconds === 'number' && Number.isFinite(ts.seconds)) {
      const nanos =
        typeof ts.nanoseconds === 'number' && Number.isFinite(ts.nanoseconds)
          ? ts.nanoseconds
          : 0;
      return ts.seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
    if (typeof ts._seconds === 'number' && Number.isFinite(ts._seconds)) {
      const nanos =
        typeof ts._nanoseconds === 'number' && Number.isFinite(ts._nanoseconds)
          ? ts._nanoseconds
          : 0;
      return ts._seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }

  return null;
}

export function getFirestoreTimestampMillis(value: unknown): number {
  return toFirestoreTimestampMillis(value) ?? 0;
}

export function toFirestoreDate(
  value: unknown,
  options?: FirestoreTimestampParseOptions,
): Date | null {
  const ms = toFirestoreTimestampMillis(value, options);
  if (ms === null) return null;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function getFirestoreTimestampCacheKey(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  if (typeof value === 'string') return value;

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : null;
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? String(ms) : null;
  }

  if (typeof value === 'object') {
    const ts = value as FirestoreTimestampLike;
    if (typeof ts.toMillis === 'function') {
      const ms = ts.toMillis();
      return typeof ms === 'number' && Number.isFinite(ms) ? String(ms) : null;
    }
    if (typeof ts.seconds === 'number' && Number.isFinite(ts.seconds)) {
      const nanos =
        typeof ts.nanoseconds === 'number' && Number.isFinite(ts.nanoseconds)
          ? ts.nanoseconds
          : 0;
      return `${ts.seconds}.${nanos}`;
    }
    if (typeof ts._seconds === 'number' && Number.isFinite(ts._seconds)) {
      const nanos =
        typeof ts._nanoseconds === 'number' && Number.isFinite(ts._nanoseconds)
          ? ts._nanoseconds
          : 0;
      return `${ts._seconds}.${nanos}`;
    }
    if (typeof ts.toDate === 'function') {
      const date = ts.toDate();
      if (date instanceof Date) {
        const ms = date.getTime();
        return Number.isFinite(ms) ? String(ms) : null;
      }
      return null;
    }
  }

  return null;
}

export function compareByUpdatedAtDesc(a: HasUpdatedAt, b: HasUpdatedAt): number {
  return getFirestoreTimestampMillis(b.updatedAt) - getFirestoreTimestampMillis(a.updatedAt);
}

export function compareByCreatedAtDesc(a: HasCreatedAt, b: HasCreatedAt): number {
  return getFirestoreTimestampMillis(b.createdAt) - getFirestoreTimestampMillis(a.createdAt);
}
