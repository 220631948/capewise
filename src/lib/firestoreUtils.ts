/**
 * ============================================================
 * FILE: src/lib/firestoreUtils.ts
 * PURPOSE:
 *   Provides zero-dependency Firestore helpers: sanitizeForFirestore for
 *   recursively converting undefined values to null, plus
 *   getFirestoreTimestampMillis and compareByUpdatedAtDesc for consistent
 *   client-side sorting by updatedAt across workspace hooks.
 *
 * RESPONSIBILITIES:
 *   - Recursively sanitize objects/arrays for Firestore compatibility
 *   - Convert undefined values to null
 *   - Normalize Firestore Timestamp-like values (toMillis / seconds) to epoch ms
 *   - Sort records descending by updatedAt without importing firebase/firestore
 *
 * ARCHITECTURE ROLE:
 *   Shared zero-dependency data utility used by safeFirestore, write paths,
 *   and workspace collection hooks (including lazy-loaded hooks like useProjects).
 *
 * KEY ELEMENTS:
 *   - sanitizeForFirestore (exported generic function)
 *   - FirestoreTimestampLike (exported interface)
 *   - getFirestoreTimestampMillis (exported pure function)
 *   - compareByUpdatedAtDesc (exported pure comparator)
 *
 * DEPENDENCIES:
 *   - None (no imports)
 *
 * DATA FLOW:
 *   Input:
 *     arbitrary write payloads (T) or Firestore timestamp-like values / records
 *   Output:
 *     sanitized payloads with undefined -> null, epoch milliseconds, or sort order
 *
 * CHANGE NOTES:
 *   - Replaced the previous leading comment block with this header
 *   - Added pure getFirestoreTimestampMillis and compareByUpdatedAtDesc helpers
 *
 * AI AGENT NOTES:
 *   - Mutates a copy, not the original reference
 *   - Must remain free of firebase/firestore imports to preserve lazy chunk boundaries
 * ============================================================
 */
export interface FirestoreTimestampLike {
  toMillis?: () => number;
  seconds?: number;
}

export function getFirestoreTimestampMillis(timestamp: unknown): number {
  if (!timestamp || typeof timestamp !== 'object') {
    return 0;
  }

  const candidate = timestamp as FirestoreTimestampLike;
  if (typeof candidate.toMillis === 'function') {
    return candidate.toMillis();
  }
  if (typeof candidate.seconds === 'number') {
    return candidate.seconds * 1000;
  }
  return 0;
}

export function compareByUpdatedAtDesc(
  a: { updatedAt?: unknown },
  b: { updatedAt?: unknown },
): number {
  return getFirestoreTimestampMillis(b.updatedAt) - getFirestoreTimestampMillis(a.updatedAt);
}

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
