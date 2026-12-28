/**
 * ============================================================
 * FILE: src/services/reports/canonicalSeal.ts
 * PURPOSE:
 *   Pure, dependency-free canonical JSON serialization and CW- short-code
 *   derivation shared across browser and server report sealing and solar
 *   evidence manifests.
 *
 * RESPONSIBILITIES:
 *   - Deterministically serialize plain objects with recursively sorted keys
 *   - Derive verifiable CW- 8-character uppercase hex short codes from SHA-256 digests
 *   - Remain strictly free of Node built-in and server-only imports for Vite browser safety
 *
 * ARCHITECTURE ROLE:
 *   Authoritative pure utility layer consumed by ReportSealEngine.ts,
 *   browserSealDigest.ts, and solarManifestGenerator.ts.
 *
 * KEY ELEMENTS:
 *   - canonicalizeObject(obj): recursive key-sorted JSON serialization
 *   - deriveShortCode(fullHexDigest): CW-XXXXXXXX short-code formatter
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript / ECMAScript standard library only)
 *
 * DATA FLOW:
 *   Input:
 *     Plain object payload or 64-char SHA-256 hex digest string
 *   Output:
 *     Canonical JSON string or CW-XXXXXXXX short-code string
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from ReportSealEngine.ts, browserSealDigest.ts,
 *     and solarManifestGenerator.ts to eliminate duplicate canonicalization
 *     and short-code logic while preserving Vite browser bundle isolation.
 *
 * AI AGENT NOTES:
 *   - Never import node:crypto or ReportSealEngine.ts in this module.
 *   - Preserve exact recursive key-sorting and JSON.stringify behavior so
 *     existing SHA-256 seals remain byte-for-byte verifiable.
 * ============================================================
 */

export function canonicalizeObject(obj: Record<string, unknown>): string {
  const sortedKeys = Object.keys(obj).sort();
  const sortedObj: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    const val = obj[key];
    if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      sortedObj[key] = JSON.parse(canonicalizeObject(val as Record<string, unknown>));
    } else {
      sortedObj[key] = val;
    }
  }
  return JSON.stringify(sortedObj);
}

export function deriveShortCode(fullHexDigest: string): string {
  const clean = fullHexDigest.toLowerCase().replace(/[^a-f0-9]/g, '');
  const prefix = clean.slice(0, 8).toUpperCase();
  return `CW-${prefix}`;
}
