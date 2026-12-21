/**
 * ============================================================
 * FILE: src/lib/firestoreUtils.ts
 * PURPOSE:
 *   Provides sanitizeForFirestore, which recursively converts undefined values
 *   to null so payloads can be written to Firestore without schema errors.
 *   Traverses nested objects and arrays.
 *
 * RESPONSIBILITIES:
 *   - Recursively sanitize objects/arrays for Firestore compatibility
 *   - Convert undefined values to null
 *
 * ARCHITECTURE ROLE:
 *   Shared data-sanitization utility used by safeFirestore and other write
 *   paths before persisting documents.
 *
 * KEY ELEMENTS:
 *   - sanitizeForFirestore (exported generic function)
 *
 * DEPENDENCIES:
 *   - None (no imports)
 *
 * DATA FLOW:
 *   Input:
 *     arbitrary data (T)
 *   Output:
 *     sanitized data with undefined -> null, suitable for Firestore writes
 *
 * CHANGE NOTES:
 *   - Replaced the previous leading comment block with this header
 *
 * AI AGENT NOTES:
 *   - Mutates a copy, not the original reference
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
