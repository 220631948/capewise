/**
 * ============================================================
 * FILE: functions/src/popiaScrubber.ts
 * PURPOSE:
 *   Pure, zero-dependency POPIA text redaction utility for the standalone
 *   Firebase Cloud Functions package. Mirrors src/utils/popiaScrubber.ts so
 *   Cloud Functions can redact 13-digit SA IDs, email addresses, and formatted
 *   South African phone numbers without importing outside functions/src/.
 *
 * RESPONSIBILITIES:
 *   - Define canonical SA ID, email, and formatted SA phone regex patterns
 *   - Define SERVER_POPIA_PROFILE tokens and email pattern
 *   - Scrub outbound LLM prompts deterministically (SA ID -> email -> phone)
 *
 * ARCHITECTURE ROLE:
 *   Local helper inside functions/src/ imported by functions/src/gisAgent.ts.
 *
 * KEY ELEMENTS:
 *   - SA_ID_PATTERN, SA_PHONE_PATTERN, SERVER_EMAIL_PATTERN
 *   - SERVER_POPIA_PROFILE
 *   - scrubPopiaText
 *
 * DEPENDENCIES:
 *   - None
 *
 * DATA FLOW:
 *   Input: Untrusted prompt or query string
 *   Output: Redacted string with POPIA identifiers replaced by server tokens
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created standalone Cloud Functions POPIA text scrubber
 *     mirroring src/utils/popiaScrubber.ts.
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
  /(?<!\d)(?:\+27[ -]?(?:\(0\)[ -]?)?|0)[1-9]\d(?:[ -]?\d{3}[ -]?\d{4}|\d{7})(?!\d)/g;
export const SERVER_EMAIL_PATTERN =
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

export const SERVER_POPIA_TOKENS: PopiaScrubTokens = {
  id: '[REDACTED_ID]',
  email: '[REDACTED_EMAIL]',
  phone: '[REDACTED_PHONE]',
};

export const SERVER_POPIA_PROFILE: PopiaScrubOptions = {
  tokens: SERVER_POPIA_TOKENS,
  emailPattern: SERVER_EMAIL_PATTERN,
};

export function scrubPopiaText(
  text: string,
  options: PopiaScrubOptions = SERVER_POPIA_PROFILE
): string {
  let scrubbed = text;
  scrubbed = scrubbed.replace(SA_ID_PATTERN, options.tokens.id);
  scrubbed = scrubbed.replace(options.emailPattern, options.tokens.email);
  scrubbed = scrubbed.replace(SA_PHONE_PATTERN, options.tokens.phone);
  return scrubbed;
}
