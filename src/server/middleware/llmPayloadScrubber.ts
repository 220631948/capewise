/**
 * ============================================================
 * FILE: src/server/middleware/llmPayloadScrubber.ts
 * PURPOSE:
 *   Shared PII scrubber for LLM-bound payloads. Single source of truth for
 *   which fields must never leave the server in an outbound prompt.
 *
 * RESPONSIBILITIES:
 *   - SCRUB_KEYS: the field names removed from any payload
 *   - scrubObject(): recursive POPIA scrubber returning a sanitized clone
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
 *   - ../../utils/popiaScrubber.ts (SCRUB_KEYS, SERVER_POPIA_PROFILE, scrubLlmPayload)
 *
 * DATA FLOW:
 *   Input: a payload object (req.body.payload, or a handler-built packet)
 *   Output: a sanitized clone with SCRUB_KEYS and prototype-pollution keys
 *           removed at every depth and all string leaves redacted with
 *           SERVER_POPIA_PROFILE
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
 *   - 2026-12-28: Delegated scrubObject() directly to scrubLlmPayload() (built
 *     via Object.fromEntries) to eliminate dynamic property delete/defineProperty
 *     sinks flagged by CodeQL remote-property-injection.
 *
 * AI AGENT NOTES:
 *   - SCRUB_KEYS is owned canonically by src/utils/popiaScrubber.ts and shared
 *     with src/services/geminiService.ts:scrubParcelData so lists cannot drift.
 *   - Never export scrubLlmPayload from this module (scripts/security-regression.test.ts).
 *   - Never log the scrubbed values.
 * ============================================================
 */

import {
  SCRUB_KEYS,
  SERVER_POPIA_PROFILE,
  scrubLlmPayload,
} from '../../utils/popiaScrubber.ts';

/**
 * Recursively remove SCRUB_KEYS and prototype-pollution keys, and redact POPIA
 * identifiers in string leaves across any object, array, or string. Returns a
 * sanitized clone without mutating via dynamic property writes.
 */
export function scrubObject<T>(obj: T): T {
  return scrubLlmPayload(obj, SERVER_POPIA_PROFILE);
}

// Re-export canonical SCRUB_KEYS for testing/inspection
export { SCRUB_KEYS };