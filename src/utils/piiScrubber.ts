/**
 * ============================================================
 * FILE: src/utils/piiScrubber.ts
 * PURPOSE:
 *   Shared, pure-TypeScript POPIA PII scrubber with zero framework or
 *   runtime dependencies. Provides a unified sensitive-key denylist,
 *   non-mutating recursive object scrubbing, control-character stripping,
 *   and free-text PII redaction for LLM and MCP egress boundaries.
 *
 * RESPONSIBILITIES:
 *   - Maintain the canonical SCRUB_KEYS denylist for parcel and owner fields
 *   - Maintain canonical free-text PII regex patterns (SA ID, email, SA phone)
 *   - Provide non-mutating recursive object scrubbing (scrubPiiObject)
 *   - Provide free-text control-char stripping and PII redaction (scrubPiiText)
 *
 * ARCHITECTURE ROLE:
 *   Framework-free utility under src/utils/ safe for import by src/agent-core/,
 *   src/mcp/, src/server/, and src/services/. Mirrored in functions/src/piiScrubber.ts
 *   with an automated parity test preventing drift across the npm package boundary.
 *
 * KEY ELEMENTS:
 *   - SCRUB_KEYS: canonical ReadonlySet<string> of sensitive field names
 *   - PII_PATTERNS: canonical regexes for 13-digit SA ID, email, and SA phone
 *   - PII_REDACTION_TOKENS: deterministic redaction placeholders
 *   - stripControlChars(value): removes ASCII control chars (preserving whitespace)
 *   - scrubPiiText(text): strips control chars and redacts SA ID / email / SA phone
 *   - scrubPiiObject(value): non-mutating recursive key scrubber with cycle guard
 *
 * DEPENDENCIES:
 *   - None (zero Express, Firebase, or third-party imports)
 *
 * DATA FLOW:
 *   Input:  Raw free-text strings or nested parcel/dossier JSON objects
 *   Output: Redacted strings or cloned objects with all SCRUB_KEYS stripped
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Hardened PII_PATTERNS.email with negative lookbehind and
 *     RFC-bounded label quantifiers to eliminate polynomial ReDoS (CodeQL).
 *   - 2026-12-28: Initial shared pure-TS PII scrubber unifying denylist keys
 *     and free-text redaction across agent-core, MCP, server, and client surfaces.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly pure TypeScript with zero imports.
 *   - Keep SCRUB_KEYS, PII_PATTERNS, and PII_REDACTION_TOKENS in exact parity
 *     with functions/src/piiScrubber.ts (enforced by piiScrubber.unit.test.ts).
 *   - Avoid over-redacting Cape Town ERF numbers, zoning codes, EPSG:4326
 *     coordinates, or 21-character SG26 parcel codes.
 * ============================================================
 */

export const SCRUB_KEYS: ReadonlySet<string> = new Set([
  'owner',
  'ownerName',
  'ownerType',
  'ownershipCategory',
  'idNumber',
  'owner_id',
  'owner_email',
  'titleDeedNumber',
  'bondAmount',
  'marketValue',
  'purchasePrice',
]);

export const PII_PATTERNS = {
  /** 13-digit South African ID number, avoiding decimal coordinate fractions. */
  saId: /(?<![0-9.])\b\d{13}\b/g,
  /**
   * Standard email address pattern with negative lookbehind and RFC-bounded
   * label quantifiers to guarantee linear-time matching (no polynomial ReDoS).
   */
  email: /(?<![a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]{1,64}@(?:[a-zA-Z0-9-]{1,63}\.){1,10}[a-zA-Z]{2,63}\b/g,
  /**
   * South African phone numbers (+27 or 0 prefix, optional spaces/dashes/parens),
   * avoiding matches inside SG26 codes or decimal coordinates.
   */
  saPhone: /(?<![0-9A-Za-z.])(?:\+27[\s-]?\d{2}[\s-]?\d{3}[\s-]?\d{4}|(?:\(0\d{2}\)|0\d{2})[\s-]?\d{3}[\s-]?\d{4})\b/g,
} as const;

export const PII_REDACTION_TOKENS = {
  id: '[REDACTED_ID]',
  email: '[REDACTED_EMAIL]',
  phone: '[REDACTED_PHONE]',
} as const;

/**
 * Strip ASCII control characters (0x00-0x08, 0x0B, 0x0C, 0x0E-0x1F)
 * while preserving tabs (\t), newlines (\n), and carriage returns (\r).
 */
export function stripControlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f)
    ) {
      continue;
    }
    out += value[i];
  }
  return out;
}

/**
 * Strip control characters and redact 13-digit SA IDs, email addresses,
 * and South African phone numbers in deterministic order (ID -> email -> phone).
 */
export function scrubPiiText(text: string): string {
  let scrubbed = stripControlChars(text);
  scrubbed = scrubbed.replace(PII_PATTERNS.saId, PII_REDACTION_TOKENS.id);
  scrubbed = scrubbed.replace(PII_PATTERNS.email, PII_REDACTION_TOKENS.email);
  scrubbed = scrubbed.replace(PII_PATTERNS.saPhone, PII_REDACTION_TOKENS.phone);
  return scrubbed;
}

function scrubPiiObjectInternal<T>(value: T, seen: WeakMap<object, unknown>): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  if (value instanceof Date) {
    return new Date(value.getTime()) as unknown as T;
  }

  const existing = seen.get(value as object);
  if (existing !== undefined) {
    return existing as T;
  }

  if (Array.isArray(value)) {
    const clonedArray: unknown[] = [];
    seen.set(value, clonedArray);
    for (let i = 0; i < value.length; i += 1) {
      clonedArray[i] = scrubPiiObjectInternal(value[i], seen);
    }
    return clonedArray as unknown as T;
  }

  const clonedObj: Record<string, unknown> = {};
  seen.set(value as object, clonedObj);
  for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
    if (SCRUB_KEYS.has(key)) {
      continue;
    }
    clonedObj[key] = scrubPiiObjectInternal(entryValue, seen);
  }
  return clonedObj as T;
}

/**
 * Non-mutating recursive object scrubber. Returns a deep-cloned structure
 * with all keys in SCRUB_KEYS omitted at every depth.
 */
export function scrubPiiObject<T>(value: T): T {
  return scrubPiiObjectInternal(value, new WeakMap<object, unknown>());
}
