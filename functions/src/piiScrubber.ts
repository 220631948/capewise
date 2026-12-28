/**
 * ============================================================
 * FILE: functions/src/piiScrubber.ts
 * PURPOSE:
 *   Synced pure-TypeScript POPIA PII scrubber for the separate Firebase
 *   Cloud Functions package (functions/). Mirrors src/utils/piiScrubber.ts
 *   without cross-root TypeScript imports.
 *
 * RESPONSIBILITIES:
 *   - Maintain exact parity with src/utils/piiScrubber.ts for SCRUB_KEYS,
 *     PII_PATTERNS, and PII_REDACTION_TOKENS
 *   - Strip control characters and redact SA ID, email, and SA phone patterns
 *   - Provide non-mutating recursive object scrubbing for outbound payloads
 *
 * ARCHITECTURE ROLE:
 *   Package-local PII scrubber consumed by functions/src/gisAgent.ts.
 *   Parity with src/utils/piiScrubber.ts is enforced by
 *   src/utils/__tests__/piiScrubber.unit.test.ts.
 *
 * KEY ELEMENTS:
 *   - SCRUB_KEYS, PII_PATTERNS, PII_REDACTION_TOKENS
 *   - stripControlChars(value), scrubPiiText(text), scrubPiiObject(value)
 *
 * DEPENDENCIES:
 *   - None (zero Express, Firebase, or third-party imports)
 *
 * DATA FLOW:
 *   Input:  Raw user queries or nested objects in Cloud Functions
 *   Output: Control-char-stripped, PII-redacted text or scrubbed objects
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Hardened PII_PATTERNS.email with negative lookbehind and
 *     RFC-bounded label quantifiers to match src/utils/piiScrubber.ts (no ReDoS).
 *   - 2026-12-28: Initial synced Cloud Functions PII scrubber matching
 *     src/utils/piiScrubber.ts.
 *
 * AI AGENT NOTES:
 *   - Keep SCRUB_KEYS, PII_PATTERNS, and PII_REDACTION_TOKENS identical to
 *     src/utils/piiScrubber.ts; drift fails the automated parity test.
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
