/**
 * ============================================================
 * FILE: src/server/middleware/llmPayloadScrubber.ts
 * PURPOSE:
 *   Shared PII scrubber for LLM-bound payloads. Single source of truth for
 *   which fields must never leave the server in an outbound prompt.
 *
 * RESPONSIBILITIES:
 *   - SCRUB_KEYS: the field names removed from any payload
 *   - scrubObject(): recursive, in-place scrubber for objects/arrays
 *
 * ARCHITECTURE ROLE:
 *   A helper module, NOT a middleware. Enforcement is in the route handler
 *   that is about to call the model, because that is the only place that is
 *   guaranteed to run for every request:
 *     server.ts                -> POST /api/gemini (live route)
 *     src/server/routes/geminiRoutes.ts:createGeminiHandler() (extracted handler)
 *   Any new LLM-bound route must call scrubObject() the same way.
 *
 * KEY ELEMENTS:
 *   - SCRUB_KEYS (re-exported from src/utils/popiaScrubber.ts)
 *   - scrubObject (in-place key + free-text POPIA scrubber)
 *   - scrubLlmTextAndObject (re-exported from src/utils/popiaScrubber.ts)
 *
 * DEPENDENCIES:
 *   - ../../utils/popiaScrubber.ts (SCRUB_KEYS, SERVER_POPIA_PROFILE, scrubPopiaText, scrubLlmTextAndObject)
 *
 * DATA FLOW:
 *   Input: a payload object (req.body.payload, or a handler-built packet)
 *   Output: the same object with SCRUB_KEYS removed and free-text POPIA PII
 *           redacted at every depth
 *
 * CHANGE NOTES:
 *   - 2026-11-13: Created as single source replacing ad-hoc scrubParcelData calls.
 *   - 2026-12-17: Removed scrubLlmPayload()/scrubLlmPayloadSync(). The middleware
 *     was never mounted (no importer in server.ts) and only ever touched
 *     res.locals, so it could not scrub req.body and its catch block failed open.
 *     Its header also falsely claimed it was applied to four routes. Deleted
 *     rather than repaired: the handler-level scrubObject() is the enforcement
 *     point and dead code here was a documentation hazard.
 *   - 2026-12-17: Header corrected. This module does not defend any route by itself.
 *   - 2026-12-28: Delegated SCRUB_KEYS and free-text POPIA scrubbing to shared
 *     src/utils/popiaScrubber.ts so scrubObject() redacts both object keys and
 *     free-text strings (SA IDs, emails, phone numbers) in place.
 *
 * AI AGENT NOTES:
 *   - SCRUB_KEYS is owned by src/utils/popiaScrubber.ts and shared across client,
 *     server, agent-core, and Cloud Functions.
 *   - Never log the scrubbed values.
 * ============================================================
 */

import {
  SCRUB_KEYS,
  SERVER_POPIA_PROFILE,
  scrubLlmTextAndObject,
  scrubPopiaText,
} from '../../utils/popiaScrubber.ts';

function scrubInPlace(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return scrubPopiaText(value, SERVER_POPIA_PROFILE);
  }

  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return value;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      value[i] = scrubInPlace(value[i], seen);
    }
    return value;
  }

  const record = value as Record<string, unknown>;
  const updates: Array<[string, unknown]> = [];
  for (const [key, entryValue] of Object.entries(record)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    if (SCRUB_KEYS.has(key)) {
      Reflect.deleteProperty(record, key);
    } else {
      const scrubbed = scrubInPlace(entryValue, seen);
      if (scrubbed !== entryValue) {
        updates.push([key, scrubbed]);
      }
    }
  }
  if (updates.length > 0) {
    Object.assign(record, Object.fromEntries(updates));
  }

  return value;
}

/**
 * Recursively remove SCRUB_KEYS and redact free-text POPIA PII from any
 * string, object, or array. Mutates objects/arrays in place and returns them.
 */
export function scrubObject<T>(obj: T): T {
  return scrubInPlace(obj, new WeakSet()) as T;
}

// Re-export shared SCRUB_KEYS and scrubLlmTextAndObject for callers/tests
export { SCRUB_KEYS, scrubLlmTextAndObject };