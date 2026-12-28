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
 *   - SCRUB_KEYS
 *   - scrubObject
 *
 * DEPENDENCIES:
 *   - ../../utils/popiaScrubber.ts (SCRUB_KEYS, SERVER_POPIA_PROFILE, scrubPopiaText)
 *
 * DATA FLOW:
 *   Input: a payload object (req.body.payload, or a handler-built packet)
 *   Output: the same object with SCRUB_KEYS removed at every depth and all
 *           string leaves redacted with SERVER_POPIA_PROFILE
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
 *   - 2026-12-28: Delegated SCRUB_KEYS to src/utils/popiaScrubber.ts and added
 *     recursive free-text POPIA scrubbing on all string leaves.
 *   - 2026-12-28: Hardened scrubObject() against prototype-pollution keys
 *     (__proto__, constructor, prototype) and replaced bracket writes with
 *     Object.defineProperty() to satisfy CodeQL remote-property-injection.
 *
 * AI AGENT NOTES:
 *   - SCRUB_KEYS is owned canonically by src/utils/popiaScrubber.ts and shared
 *     with src/services/geminiService.ts:scrubParcelData so lists cannot drift.
 *   - Never log the scrubbed values.
 * ============================================================
 */

import {
  SCRUB_KEYS,
  SERVER_POPIA_PROFILE,
  scrubPopiaText,
} from '../../utils/popiaScrubber.ts';

function scrubObjectInternal(obj: unknown, seen: WeakSet<object>): unknown {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (typeof obj === 'string') {
    return scrubPopiaText(obj, SERVER_POPIA_PROFILE);
  }

  if (typeof obj !== 'object') {
    return obj;
  }

  if (seen.has(obj)) {
    return obj;
  }
  seen.add(obj);

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      const item = obj[i];
      if (typeof item === 'string') {
        obj[i] = scrubPopiaText(item, SERVER_POPIA_PROFILE);
      } else if (item && typeof item === 'object') {
        scrubObjectInternal(item, seen);
      }
    }
    return obj;
  }

  const record = obj as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype' ||
      SCRUB_KEYS.has(key)
    ) {
      delete record[key];
    } else {
      const value = record[key];
      if (typeof value === 'string') {
        Object.defineProperty(record, key, {
          value: scrubPopiaText(value, SERVER_POPIA_PROFILE),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      } else if (value && typeof value === 'object') {
        scrubObjectInternal(value, seen);
      }
    }
  }

  return obj;
}

/**
 * Recursively remove SCRUB_KEYS and redact POPIA identifiers in string leaves
 * across any object, array, or string. Mutates objects/arrays in place and
 * returns the sanitized value.
 */
export function scrubObject<T>(obj: T): T {
  return scrubObjectInternal(obj, new WeakSet<object>()) as T;
}

// Re-export canonical SCRUB_KEYS for testing/inspection
export { SCRUB_KEYS };