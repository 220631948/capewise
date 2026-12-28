/**
 * ============================================================
 * FILE: functions/src/popiaScrubber.ts
 * PURPOSE:
 *   Standalone Cloud Functions mirror of src/utils/popiaScrubber.ts so the
 *   independently deployed `functions/` npm package enforces identical
 *   canonical SCRUB_KEYS and SERVER_POPIA_PROFILE scrubbing before any
 *   outbound Gemini call.
 *
 * RESPONSIBILITIES:
 *   - Mirror canonical SCRUB_KEYS, SA_ID_PATTERN, SA_PHONE_PATTERN, and
 *     SERVER_EMAIL_PATTERN from src/utils/popiaScrubber.ts
 *   - Provide scrubPopiaText() and scrubLlmPayload() for Cloud Functions
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency helper inside the standalone `functions/` package.
 *   Parity with src/utils/popiaScrubber.ts is enforced by unit tests.
 *
 * KEY ELEMENTS:
 *   - SCRUB_KEYS
 *   - SA_ID_PATTERN, SA_PHONE_PATTERN, SERVER_EMAIL_PATTERN
 *   - SERVER_POPIA_TOKENS, SERVER_POPIA_PROFILE
 *   - scrubPopiaText, scrubLlmPayload
 *
 * DEPENDENCIES:
 *   - None (zero imports; standalone functions package boundary)
 *
 * DATA FLOW:
 *   Input: Outbound LLM prompt string or structured payload
 *   Output: Sanitized string or cloned object with SCRUB_KEYS removed and
 *           SA ID numbers, emails, and SA phone numbers redacted
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to enforce POPIA scrubbing inside Cloud Functions
 *     without breaking functions/lib/index.js rootDir compilation.
 *   - 2026-12-28: Hardened scrubLlmPayload() against prototype-pollution keys
 *     (__proto__, constructor, prototype) and replaced bracket writes with
 *     Object.defineProperty() for parity with src/utils/popiaScrubber.ts.
 *
 * AI AGENT NOTES:
 *   - Keep SCRUB_KEYS, regexes, and tokens strictly identical to
 *     src/utils/popiaScrubber.ts (enforced by llmPopiaGateway.unit.test.ts).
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

export function scrubLlmPayload<T>(
  payload: T,
  profile: PopiaScrubOptions = SERVER_POPIA_PROFILE
): T {
  return scrubLlmPayloadInternal(payload, profile, new WeakMap<object, unknown>()) as T;
}
