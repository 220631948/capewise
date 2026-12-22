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
 *
 * AI AGENT NOTES:
 *   - Field list is a DENYLIST. A new parcel field must be added here AND to
 *     src/services/geminiService.ts:scrubParcelData, or it will reach the model.
 *   - Never log the scrubbed values.
 *   - Known limitation: free-text fields (payload.prompt, userPrompt) cannot be
 *     denylist-scrubbed. They are bounded by length caps in server.ts instead.
 * ============================================================
 */

// Fields that must never be sent to LLMs (POPIA / tenant isolation)
// NOTE: 'owner' is the field that actually exists on ErfRecord
// (src/types/spatial.ts) and the one the previous list missed - a review found
// that the four ownerName/ownerType/ownershipCategory/idNumber names deleted by
// the client scrubber do not exist on that type, so the real owner name was
// passing through. The legacy names are kept deliberately: they cost nothing and
// cover other parcel-shaped payloads.
const SCRUB_KEYS = new Set([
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
 * Recursively remove SCRUB_KEYS from any object or array.
 * Mutates the input in place and returns it.
 */
export function scrubObject<T>(obj: T): T {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (Array.isArray(obj)) {
    for (const item of obj) {
      scrubObject(item);
    }
    return obj;
  }

  if (typeof obj === 'object') {
    for (const key of Object.keys(obj)) {
      if (SCRUB_KEYS.has(key)) {
        delete (obj as any)[key];
      } else {
        const value = (obj as any)[key];
        if (value && typeof value === 'object') {
          scrubObject(value);
        }
      }
    }
  }

  return obj;
}

// Export SCRUB_KEYS for testing/inspection
export { SCRUB_KEYS };
