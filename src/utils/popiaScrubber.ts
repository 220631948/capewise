/**
 * ============================================================
 * FILE: src/utils/popiaScrubber.ts
 * PURPOSE:
 *   Pure, zero-dependency POPIA text redaction utility shared across UI
 *   display helpers, client Sentry, and server Sentry. Redacts 13-digit
 *   South African ID numbers, email addresses, and South African phone
 *   numbers using explicit token and email-pattern profiles.
 *
 * RESPONSIBILITIES:
 *   - Define canonical SA ID and SA phone regex patterns
 *   - Define client and server POPIA redaction profiles (tokens + email regex)
 *   - Scrub free-text strings in deterministic order (ID -> email -> phone)
 *
 * ARCHITECTURE ROLE:
 *   Pure utility module under src/utils/ with zero third-party or framework
 *   dependencies so both browser and Node runtimes can import it safely.
 *
 * KEY ELEMENTS:
 *   - PopiaScrubTokens, PopiaScrubOptions
 *   - SA_ID_PATTERN, SA_PHONE_PATTERN
 *   - CLIENT_EMAIL_PATTERN, SERVER_EMAIL_PATTERN
 *   - CLIENT_POPIA_TOKENS, SERVER_POPIA_TOKENS
 *   - CLIENT_POPIA_PROFILE, SERVER_POPIA_PROFILE
 *   - SCRUB_KEYS (canonical 11-key LLM PII denylist)
 *   - scrubPopiaText, scrubLlmPayload (exported)
 *
 * DEPENDENCIES:
 *   - None (zero third-party or runtime-specific imports)
 *
 * DATA FLOW:
 *   Input:
 *     Free-text string or structured LLM payload and PopiaScrubOptions profile
 *   Output:
 *     Redacted string or cloned payload with SCRUB_KEYS stripped and string
 *     leaves scrubbed using configured POPIA tokens
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted pure POPIA text scrubbing from src/lib/utils.ts
 *     and src/server/sentry.ts to eliminate regex duplication across runtimes.
 *   - 2026-12-28: Exported canonical SCRUB_KEYS and recursive scrubLlmPayload()
 *     for all outbound LLM gateways; extended SA_PHONE_PATTERN to match
 *     space- and hyphen-formatted South African phone numbers.
 *   - 2026-12-28: Hardened scrubLlmPayload() against prototype-pollution keys
 *     (__proto__, constructor, prototype) and replaced bracket writes with
 *     Object.defineProperty() to satisfy CodeQL remote-property-injection.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of clsx, tailwind-merge, and Sentry SDK imports.
 *   - Preserve replacement order (SA ID -> email -> phone) and existing profiles.
 *   - Keep functions/src/popiaScrubber.ts in exact parity with SCRUB_KEYS and regexes.
 * ============================================================
 */

export interface PopiaScrubTokens {
  id: string;
  email: string;
  phone: string;
}

export interface PopiaScrubOptions {
  tokens: PopiaScrubTokens;
  emailPattern: RegExp;
}

export const SA_ID_PATTERN = /\b\d{13}\b/g;
export const SA_PHONE_PATTERN =
  /(?<!\d)(?:\+27[\s-]?(?:\(0\)[\s-]?)?|0)\d{2}[\s-]?\d{3}[\s-]?\d{4}(?!\d)/g;

export const CLIENT_EMAIL_PATTERN =
  /([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/gi;
export const SERVER_EMAIL_PATTERN =
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

export const CLIENT_POPIA_TOKENS: PopiaScrubTokens = {
  id: '[REDACTED ID]',
  email: '[REDACTED EMAIL]',
  phone: '[REDACTED PHONE]',
};

export const SERVER_POPIA_TOKENS: PopiaScrubTokens = {
  id: '[REDACTED_ID]',
  email: '[REDACTED_EMAIL]',
  phone: '[REDACTED_PHONE]',
};

export const CLIENT_POPIA_PROFILE: PopiaScrubOptions = {
  tokens: CLIENT_POPIA_TOKENS,
  emailPattern: CLIENT_EMAIL_PATTERN,
};

export const SERVER_POPIA_PROFILE: PopiaScrubOptions = {
  tokens: SERVER_POPIA_TOKENS,
  emailPattern: SERVER_EMAIL_PATTERN,
};

/**
 * Canonical denylist of structured parcel/owner PII keys that must never be
 * sent to external LLMs (POPIA / tenant isolation).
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

/**
 * Redact 13-digit SA IDs, email addresses, and South African phone numbers
 * from a text string using the provided POPIA token and email-pattern profile.
 */
export function scrubPopiaText(
  text: string,
  options: PopiaScrubOptions = CLIENT_POPIA_PROFILE
): string {
  let scrubbed = text;
  // Remove 13-digit SA ID patterns
  scrubbed = scrubbed.replace(SA_ID_PATTERN, options.tokens.id);
  // Remove emails
  scrubbed = scrubbed.replace(options.emailPattern, options.tokens.email);
  // Remove phone numbers e.g. 0821234567, 082 123 4567, 082-123-4567, +27821234567
  scrubbed = scrubbed.replace(SA_PHONE_PATTERN, options.tokens.phone);
  return scrubbed;
}

function scrubLlmPayloadInternal(
  value: unknown,
  profile: PopiaScrubOptions,
  seen: WeakMap<object, unknown>
): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return scrubPopiaText(value, profile);
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  if (seen.has(value)) {
    return seen.get(value);
  }

  if (Array.isArray(value)) {
    const cleanedArray: unknown[] = [];
    seen.set(value, cleanedArray);
    for (const item of value) {
      cleanedArray.push(scrubLlmPayloadInternal(item, profile, seen));
    }
    return cleanedArray;
  }

  const cleanedObject: Record<string, unknown> = {};
  seen.set(value, cleanedObject);
  for (const [key, entryValue] of Object.entries(value as Record<string, unknown>)) {
    if (
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype' ||
      SCRUB_KEYS.has(key)
    ) {
      continue;
    }
    Object.defineProperty(cleanedObject, key, {
      value: scrubLlmPayloadInternal(entryValue, profile, seen),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return cleanedObject;
}

/**
 * Recursively clone and sanitize any outbound LLM payload (string, array, or
 * nested object): strips all canonical SCRUB_KEYS and redacts free-text POPIA
 * identifiers on every string leaf using SERVER_POPIA_PROFILE by default.
 */
export function scrubLlmPayload<T>(
  payload: T,
  profile: PopiaScrubOptions = SERVER_POPIA_PROFILE
): T {
  return scrubLlmPayloadInternal(payload, profile, new WeakMap<object, unknown>()) as T;
}
