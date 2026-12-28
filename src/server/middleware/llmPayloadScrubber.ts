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
 *   - none
 *
 * DATA FLOW:
 *   Input: a payload object (req.body.payload, or a handler-built packet)
 *   Output: the same object with SCRUB_KEYS removed at every depth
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
 *   - 2026-12-28: Delegated SCRUB_KEYS and scrubObject() to src/utils/popiaScrubber.ts
 *     so both restricted keys and free-text strings (SA IDs, emails, formatted SA
 *     phone numbers) are redacted recursively at every nesting depth.
 *
 * AI AGENT NOTES:
 *   - Field list is a DENYLIST owned by src/utils/popiaScrubber.ts (POPIA_SCRUB_KEYS).
 *     Both server routes and client scrubParcelData share that canonical set.
 *   - Never log the scrubbed values.
 * ============================================================
 */

import {
  POPIA_SCRUB_KEYS,
  SERVER_POPIA_PROFILE,
  scrubPopiaObjectInPlace,
} from '../../utils/popiaScrubber';

// Canonical POPIA denylist shared across server routes, agent planner, Cloud Functions, and client.
const SCRUB_KEYS = POPIA_SCRUB_KEYS;

/**
 * Recursively remove SCRUB_KEYS and redact free-text POPIA identifiers
 * (13-digit SA IDs, emails, formatted SA phone numbers) from any object,
 * array, or string. Mutates objects/arrays in place and returns the result.
 */
export function scrubObject<T>(obj: T): T {
  return scrubPopiaObjectInPlace(obj, { popia: SERVER_POPIA_PROFILE });
}

// Export SCRUB_KEYS for testing/inspection
export { SCRUB_KEYS };