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
 *   - POPIA_SCRUB_KEYS
 *   - scrubPopiaText, scrubPopiaObject (exported)
 *
 * DEPENDENCIES:
 *   - None (zero third-party or runtime-specific imports)
 *
 * DATA FLOW:
 *   Input:
 *     Free-text string or nested object/array and PopiaScrubOptions profile
 *   Output:
 *     Redacted string or cloned object/array with POPIA identifiers and keys removed
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted pure POPIA text scrubbing from src/lib/utils.ts
 *     and src/server/sentry.ts to eliminate regex duplication across runtimes.
 *   - 2026-12-28: Expanded SA_PHONE_PATTERN to redact space- and hyphen-formatted
 *     South African phone numbers and exported canonical POPIA_SCRUB_KEYS and
 *     recursive scrubPopiaObject helper.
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

export const SA_ID_PATTERN = /\b\d{13}\b/g;
// Matches contiguous (0821234567, +27821234567) as well as space- or hyphen-formatted
// South African phone numbers (082 123 4567, 082-123-4567, +27 82 123 4567,
// +27-82-123-4567, +27 (0)82 123 4567) while avoiding embedded digit runs and
// zero-padded cadastral codes.
export const SA_PHONE_PATTERN =
  /(?<!\d)(?:\+27[ -]?(?:\(0\)[ -]?)?|0)[1-9]\d(?:[ -]?\d{3}[ -]?\d{4}|\d{7})(?!\d)/g;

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
 * Canonical denylist of parcel/owner PII keys that must never be sent to LLMs.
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
  // Remove phone numbers e.g. 0821234567, +27821234567, 082 123 4567, +27-82-123-4567
  scrubbed = scrubbed.replace(SA_PHONE_PATTERN, options.tokens.phone);
  return scrubbed;
}

function scrubPopiaValueInternal(
  value: unknown,
  options: PopiaScrubOptions,
  seen: WeakSet<object>
): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return scrubPopiaText(value, options);
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return undefined;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => scrubPopiaValueInternal(item, options, seen));
  }

  const clean: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (POPIA_SCRUB_KEYS.has(key)) {
      continue;
    }
    clean[key] = scrubPopiaValueInternal(entry, options, seen);
  }
  return clean;
}

/**
 * Non-mutating recursive POPIA scrubber for objects and arrays.
 * Strips all keys in POPIA_SCRUB_KEYS at every depth and redacts free-text PII
 * in all string values and array elements.
 */
export function scrubPopiaObject<T>(
  value: T,
  options: PopiaScrubOptions = CLIENT_POPIA_PROFILE
): T {
  return scrubPopiaValueInternal(value, options, new WeakSet<object>()) as T;
}
