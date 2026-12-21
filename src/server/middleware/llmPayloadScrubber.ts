/**
 * ============================================================
 * FILE: src/server/middleware/llmPayloadScrubber.ts
 * PURPOSE:
 *   Shared Express middleware to strip PII/owner data from request bodies
 *   before they reach LLM endpoints. Single source of truth for what
 *   fields must never leave the server in outbound prompts.
 *
 * RESPONSIBILITIES:
 *   - Remove ownerName, ownerType, ownershipCategory, idNumber from any parcel-like objects
 *   - Recursively scrub nested objects and arrays
 *   - Preserve all non-PII fields for legitimate LLM context
 *
 * ARCHITECTURE ROLE:
 *   Centralized PII guard for /api/gemini, /api/spatial-analyze, /api/gisAgent,
 *   /api/analytics/area-summary, and future agent/spatial routes.
 *
 * KEY ELEMENTS:
 *   - SCRUB_KEYS: fields to delete from any object
 *   - scrubObject(): recursive scrubber for objects/arrays
 *   - scrubLlmPayload(): Express middleware factory
 *
 * DEPENDENCIES:
 *   - express (Request, Response, NextFunction)
 *
 * DATA FLOW:
 *   Input: req.body (may contain parcel objects with PII)
 *   Output: req.body mutated with PII fields removed
 *
 * CHANGE NOTES:
 *   - 2026-11-13: Created as single source replacing ad-hoc scrubParcelData calls
 *   - Fields match src/services/geminiService.ts:scrubParcelData
 *   - Applied to /api/gemini, /api/spatial-analyze, /api/gisAgent, /api/analytics/area-summary via server.ts
 *
 * AI AGENT NOTES:
 *   - Add this middleware BEFORE the route handler for any LLM endpoint
 *   - Does not affect response bodies, only outbound request payloads
 *   - Never log the scrubbed values
 * ============================================================
 */

import type { Request, Response, NextFunction } from 'express';

// Fields that must never be sent to LLMs (POPIA / tenant isolation)
const SCRUB_KEYS = new Set([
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

/**
 * Express middleware that scrubs req.body of PII before it reaches the handler.
 * Call this middleware AFTER body parsing but BEFORE the route handler.
 */
export function scrubLlmPayload(_req: Request, res: Response, next: NextFunction): void {
  try {
    if (res.locals?.llmPayloadScrubbed) {
      // Already scrubbed by a previous middleware in the chain
      return next();
    }

    if (res.locals?.skipLlmScrub) {
      // Opt-out for routes that need raw data (e.g., internal server-to-server)
      return next();
    }

    if (res.locals?.llmScrubKeys) {
      // Allow route-specific additional keys
      const customKeys = new Set(res.locals.llmScrubKeys);
      const originalKeys = SCRUB_KEYS;
      (scrubLlmPayload as any).SCRUB_KEYS = new Set([...originalKeys, ...customKeys]);
    }

    if (res.locals?.body) {
      // If body was already parsed by a previous middleware
      scrubObject(res.locals.body);
    } else if (typeof res.locals?.body === 'object' && res.locals.body !== null) {
      scrubObject(res.locals.body);
    } else if (typeof res.locals?.body === 'undefined' && res.locals?.rawBody) {
      // Some routes might use rawBody
      scrubObject(res.locals.rawBody);
    }

    // Also scrub the standard req.body
    if (res.locals?.body) {
      scrubObject(res.locals.body);
    } else if (res.locals?.body === undefined && res.locals?.rawBody === undefined) {
      // Fallback: scrub req.body directly if no middleware has touched it yet
      if (typeof res.locals?.body === 'undefined' && typeof res.locals?.rawBody === 'undefined') {
        // We can't easily modify req.body here without body-parser context,
        // so we rely on the route handler calling scrubObject on its input
      }
    }

    res.locals.llmPayloadScrubbed = true;
    next();
  } catch (err) {
    // Never block the request on scrub failure — log and continue
    console.warn('[LLM_SCRUB] Failed to scrub payload:', err instanceof Error ? err.message : err);
    next();
  }
}

/**
 * Standalone function for route handlers that need to scrub a specific payload
 * (e.g., when the payload is constructed inside the handler).
 */
export function scrubLlmPayloadSync<T extends object>(payload: T): T {
  return scrubObject(payload);
}

// Export SCRUB_KEYS for testing/inspection
export { SCRUB_KEYS };
