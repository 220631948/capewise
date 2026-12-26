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
export const SA_PHONE_PATTERN = /(?:\+27|0)\d{9}/g;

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
  // Remove phone numbers e.g. 0821234567, +27821234567
  scrubbed = scrubbed.replace(SA_PHONE_PATTERN, options.tokens.phone);
  return scrubbed;
}
