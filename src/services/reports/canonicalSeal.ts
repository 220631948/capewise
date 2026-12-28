/**
 * ============================================================
 * FILE: src/services/reports/canonicalSeal.ts
 * PURPOSE:
 *   Pure, browser-safe canonical JSON serialization and CW- short-code
 *   derivation shared across ReportSealEngine (Node.js), browserSealDigest
 *   (Web Crypto), and solarManifestGenerator.
 *
 * RESPONSIBILITIES:
 *   - Recursively normalize values with deterministic sorted object keys
 *     (including objects nested inside arrays)
 *   - Serialize Date instances to ISO 8601 strings instead of empty objects
 *   - Derive deterministic CW- 8-char uppercase hex short codes from SHA-256 digests
 *   - Remain strictly free of Node built-in and server-only imports for Vite browser safety
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency leaf module shared across browser and server seal paths
 *   (ReportSealEngine.ts, browserSealDigest.ts, solarManifestGenerator.ts).
 *   Never imports node:crypto, pdf-lib, or server-only modules.
 *
 * KEY ELEMENTS:
 *   - canonicalizeValue
 *   - canonicalizeObject
 *   - deriveShortCode
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / ECMAScript standard library only)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Unified canonicalization across ReportSealEngine.ts,
 *     browserSealDigest.ts, and solarManifestGenerator.ts; fixes array-element
 *     key sorting and Date ISO 8601 serialization.
 * ============================================================
 */

/**
 * Recursively normalizes a value for deterministic JSON serialization:
 * - Date instances -> ISO 8601 string (or null for Invalid Date)
 * - Arrays -> recursively normalized elements (preserving element order)
 * - Plain objects -> keys sorted lexicographically with undefined entries omitted
 * - Primitives -> returned unchanged
 */
export function canonicalizeValue(value: unknown): unknown {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }

  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const sortedObj: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const entry = record[key];
      if (entry !== undefined) {
        sortedObj[key] = canonicalizeValue(entry);
      }
    }
    return sortedObj;
  }

  return value;
}

/**
 * Produces deterministic canonical JSON for an object payload with recursive
 * key sorting across nested objects and arrays, and ISO 8601 Date serialization.
 */
export function canonicalizeObject(obj: Record<string, unknown>): string {
  return JSON.stringify(canonicalizeValue(obj));
}

/**
 * Derives the public "CW-" + 8-char uppercase hex short code from a SHA-256 digest.
 */
export function deriveShortCode(fullHexDigest: string): string {
  const clean = fullHexDigest.toLowerCase().replace(/[^a-f0-9]/g, '');
  const prefix = clean.slice(0, 8).toUpperCase();
  return `CW-${prefix}`;
}
