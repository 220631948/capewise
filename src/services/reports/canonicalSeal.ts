/**
 * ============================================================
 * FILE: src/services/reports/canonicalSeal.ts
 * PURPOSE:
 *   Pure, browser-safe canonical JSON serialization and CW- short-code
 *   derivation shared between Node (ReportSealEngine.ts) and browser
 *   (browserSealDigest.ts) report sealing pipelines.
 *
 * RESPONSIBILITIES:
 *   - Deterministically serialize plain objects with recursive lexicographic key sorting
 *   - Derive verifiable CW- prefixed 8-character uppercase hex short codes from SHA-256 digests
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency shared core inside src/services/reports/ consumed and
 *   re-exported by ReportSealEngine.ts (server) and browserSealDigest.ts (client).
 *
 * KEY ELEMENTS:
 *   - canonicalizeObject
 *   - deriveShortCode
 *
 * DEPENDENCIES:
 *   - None (pure JavaScript/TypeScript; zero Node built-ins)
 *
 * DATA FLOW:
 *   Input:
 *     Arbitrary plain object records or full hex SHA-256 digest strings
 *   Output:
 *     Deterministic canonical JSON strings and CW-XXXXXXXX short codes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from ReportSealEngine.ts and browserSealDigest.ts
 *     to eliminate browser-to-server sealing drift while keeping Vite bundles
 *     free of node:crypto.
 *
 * AI AGENT NOTES:
 *   - NEVER import node:crypto, ReportSealEngine, or any Node built-in here;
 *     this module is bundled into the browser via browserSealDigest.ts.
 *   - Preserve exact recursive Object.keys().sort() + JSON.stringify semantics
 *     and CW- short-code formatting so client and server digests stay byte-identical.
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
