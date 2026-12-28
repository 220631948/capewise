/**
 * ============================================================
 * FILE: functions/src/popiaScrubber.ts
 * PURPOSE:
 *   Zero-dependency POPIA text and object scrubber for Firebase Cloud Functions,
 *   kept in strict parity with src/utils/popiaScrubber.ts so functions/ remains
 *   self-contained and compiles cleanly to functions/lib/index.js.
 *
 * RESPONSIBILITIES:
 *   - Define canonical SCRUB_KEYS (all 11 sensitive parcel/owner fields)
 *   - Redact 13-digit SA IDs, email addresses, and SA phone numbers
 *   - Provide scrubLlmTextAndObject() for Cloud Functions LLM call sites
 *
 * ARCHITECTURE ROLE:
 *   Shared POPIA scrubber module for functions/src/ (consumed by gisAgent.ts).
 *
 * KEY ELEMENTS:
 *   - SA_ID_PATTERN, SA_PHONE_PATTERN, SERVER_EMAIL_PATTERN
 *   - SERVER_POPIA_TOKENS, SERVER_POPIA_PROFILE
 *   - SCRUB_KEYS
 *   - scrubPopiaText, scrubLlmTextAndObject
 *
 * DEPENDENCIES:
 *   - None (zero third-party or runtime-specific imports)
 *
 * DATA FLOW:
 *   Input:
 *     Free-text string or structured object/array before Gemini invocation
 *   Output:
 *     Redacted string or deep-scrubbed copy with SCRUB_KEYS removed and POPIA
 *     identifiers replaced by redaction tokens
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created Cloud Functions parity module matching
 *     src/utils/popiaScrubber.ts (verified by llmPopiaScrubbing.unit.test.ts).
 *
 * AI AGENT NOTES:
 *   - Keep SCRUB_KEYS, regex patterns, and scrubLlmTextAndObject() in sync with
 *     src/utils/popiaScrubber.ts.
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
  /(?:\+27(?:[\s-]?\(0\))?|(?<!\d)0)[\s-]?[1-9](?:[\s-]?\d){8}(?!\d)/g;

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

function scrubValueRecursive(
  value: unknown,
  options: PopiaScrubOptions,
  seen: WeakMap<object, unknown>
): unknown {
  if (typeof value === 'string') {
    return scrubPopiaText(value, options);
  }

  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return seen.get(value);
  }

  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(value, out);
    for (let i = 0; i < value.length; i += 1) {
      out.push(scrubValueRecursive(value[i], options, seen));
    }
    return out;
  }

  if (value instanceof Date) {
    return new Date(value.getTime());
  }

  const out: Record<string, unknown> = {};
  seen.set(value, out);
  const entries: Array<[string, unknown]> = [];
  for (const [key, entryValue] of Object.entries(value)) {
    if (
      SCRUB_KEYS.has(key) ||
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype'
    ) {
      continue;
    }
    entries.push([key, scrubValueRecursive(entryValue, options, seen)]);
  }
  Object.assign(out, Object.fromEntries(entries));
  return out;
}

export function scrubLlmTextAndObject<T>(
  input: T,
  options: PopiaScrubOptions = SERVER_POPIA_PROFILE
): T {
  return scrubValueRecursive(input, options, new WeakMap()) as T;
}
