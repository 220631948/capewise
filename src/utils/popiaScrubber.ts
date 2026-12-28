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
 *   - scrubPopiaText (exported)
 *
 * DEPENDENCIES:
 *   - None (zero third-party or runtime-specific imports)
 *
 * DATA FLOW:
 *   Input:
 *     Free-text string and PopiaScrubOptions profile
 *   Output:
 *     Redacted string with POPIA identifiers replaced by configured tokens
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted pure POPIA text scrubbing from src/lib/utils.ts
 *     and src/server/sentry.ts to eliminate regex duplication across runtimes.
 *   - 2026-12-28: Expanded SA_PHONE_PATTERN for spaced/hyphenated SA numbers
 *     and added canonical POPIA_SCRUB_KEYS + recursive scrubPopiaValue /
 *     scrubPopiaObjectInPlace helpers for unified LLM payload sanitisation.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of clsx, tailwind-merge, and Sentry SDK imports.
 *   - Preserve replacement order (SA ID -> email -> phone) and existing profiles.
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

export interface PopiaPayloadScrubOptions {
  popia?: PopiaScrubOptions;
  extraScrubKeys?: Iterable<string>;
}

export const SA_ID_PATTERN = /\b\d{13}\b/g;
export const SA_PHONE_PATTERN = /(?<![\d.])(?:\+27(?:[ -]?\(0\))?[ -]?|0)[1-9]\d(?:[ -]?\d){7}(?!\d)/g;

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
 * Canonical denylist of parcel/owner keys that must never leave the server
 * in outbound LLM prompts or payloads (POPIA / tenant isolation).
 */
export const POPIA_SCRUB_KEYS: ReadonlySet<string> = new Set([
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
  // Remove phone numbers e.g. 0821234567, 082 123 4567, 082-123-4567, +27 82 123 4567
  scrubbed = scrubbed.replace(SA_PHONE_PATTERN, options.tokens.phone);
  return scrubbed;
}

function buildEffectiveKeySet(extraScrubKeys?: Iterable<string>): ReadonlySet<string> {
  if (!extraScrubKeys) {
    return POPIA_SCRUB_KEYS;
  }
  const merged = new Set<string>(POPIA_SCRUB_KEYS);
  for (const key of extraScrubKeys) {
    merged.add(key);
  }
  return merged;
}

const UNSAFE_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

/**
 * Recursively return a POPIA-scrubbed copy of any value:
 * - Removes all POPIA_SCRUB_KEYS (plus any extraScrubKeys) at every nesting depth
 * - Drops prototype-pollution keys (__proto__, constructor, prototype)
 * - Applies scrubPopiaText() to every string value at every nesting depth
 * - Safe against circular references
 */
export function scrubPopiaValue<T>(
  value: T,
  options: PopiaPayloadScrubOptions = {}
): T {
  const popiaProfile = options.popia ?? SERVER_POPIA_PROFILE;
  const scrubKeys = buildEffectiveKeySet(options.extraScrubKeys);
  const seen = new WeakMap<object, unknown>();

  const walk = (current: unknown): unknown => {
    if (current === null || current === undefined) {
      return current;
    }
    if (typeof current === 'string') {
      return scrubPopiaText(current, popiaProfile);
    }
    if (typeof current !== 'object') {
      return current;
    }
    if (current instanceof Date) {
      return new Date(current.getTime());
    }
    if (seen.has(current)) {
      return seen.get(current);
    }
    if (Array.isArray(current)) {
      const out: unknown[] = [];
      seen.set(current, out);
      for (const item of current) {
        out.push(walk(item));
      }
      return out;
    }
    const record = current as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    seen.set(current, out);
    const safeEntries: Array<[string, unknown]> = [];
    for (const [key, val] of Object.entries(record)) {
      if (UNSAFE_OBJECT_KEYS.has(key) || scrubKeys.has(key)) {
        continue;
      }
      safeEntries.push([key, walk(val)]);
    }
    Object.assign(out, Object.fromEntries(safeEntries));
    return out;
  };

  return walk(value) as T;
}

/**
 * Recursively scrub an object/array/string in place:
 * - Deletes all POPIA_SCRUB_KEYS (plus any extraScrubKeys) at every nesting depth
 * - Deletes prototype-pollution keys (__proto__, constructor, prototype)
 * - Replaces every string value at every nesting depth with scrubPopiaText()
 * - Safe against circular references
 */
export function scrubPopiaObjectInPlace<T>(
  value: T,
  options: PopiaPayloadScrubOptions = {}
): T {
  const popiaProfile = options.popia ?? SERVER_POPIA_PROFILE;
  const scrubKeys = buildEffectiveKeySet(options.extraScrubKeys);
  const seen = new WeakSet<object>();

  const walk = (current: unknown): unknown => {
    if (current === null || current === undefined) {
      return current;
    }
    if (typeof current === 'string') {
      return scrubPopiaText(current, popiaProfile);
    }
    if (typeof current !== 'object') {
      return current;
    }
    if (seen.has(current)) {
      return current;
    }
    seen.add(current);

    if (Array.isArray(current)) {
      for (let i = 0; i < current.length; i += 1) {
        current[i] = walk(current[i]);
      }
      return current;
    }

    const record = current as Record<string, unknown>;
    const updatedStringEntries: Array<[string, string]> = [];
    for (const [key, nextVal] of Object.entries(record)) {
      if (UNSAFE_OBJECT_KEYS.has(key) || scrubKeys.has(key)) {
        Reflect.deleteProperty(record, key);
      } else if (typeof nextVal === 'string') {
        updatedStringEntries.push([key, scrubPopiaText(nextVal, popiaProfile)]);
      } else if (nextVal && typeof nextVal === 'object') {
        walk(nextVal);
      }
    }
    if (updatedStringEntries.length > 0) {
      Object.assign(record, Object.fromEntries(updatedStringEntries));
    }
    return current;
  };

  return walk(value) as T;
}
