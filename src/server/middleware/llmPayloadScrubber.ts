/**
 * ============================================================
 * FILE: src/server/middleware/llmPayloadScrubber.ts
 * PURPOSE:
 *   Shared PII scrubber and fail-closed Express middleware for LLM-bound
 *   payloads. Single source of truth for stripping denied parcel/owner keys
 *   and redacting free-text POPIA PII before outbound Gemini calls.
 *
 * RESPONSIBILITIES:
 *   - SCRUB_KEYS: the field names removed from any payload
 *   - scrubObject(): recursive, in-place scrubber for objects, arrays, and strings
 *   - createPopiaScrubMiddleware() / scrubAiRequestBody: fail-closed Express
 *     middleware that scrubs req.body before AI route handlers run
 *
 * ARCHITECTURE ROLE:
 *   Mounted on AI Express routes in server.ts (/api/gemini, /api/spatial-analyze,
 *   /api/gisAgent, /api/agent/run, /api/agent/stream, /api/analytics/area-summary)
 *   and also invoked directly inside route handlers for defense in depth.
 *
 * KEY ELEMENTS:
 *   - SCRUB_KEYS
 *   - scrubObject
 *   - createPopiaScrubMiddleware
 *   - scrubAiRequestBody
 *
 * DEPENDENCIES:
 *   - express (RequestHandler type)
 *   - ../../utils/popiaScrubber.ts (POPIA_SCRUB_KEYS, SERVER_POPIA_PROFILE, scrubPopiaText)
 *
 * DATA FLOW:
 *   Input: req.body or a payload object/array/string
 *   Output: payload with SCRUB_KEYS removed at every depth and all string
 *           values scrubbed with SERVER_POPIA_PROFILE (or HTTP 500 on error)
 *
 * CHANGE NOTES:
 *   - 2026-11-13: Created as single source replacing ad-hoc scrubParcelData calls.
 *   - 2026-12-17: Removed dead res.locals middleware that failed open.
 *   - 2026-12-28: Upgraded scrubObject to redact free-text PII via scrubPopiaText
 *     with SERVER_POPIA_PROFILE on every string property and array element, and
 *     added fail-closed req.body Express middleware (scrubAiRequestBody).
 *
 * AI AGENT NOTES:
 *   - Field list is sourced from POPIA_SCRUB_KEYS in src/utils/popiaScrubber.ts.
 *   - Never log the scrubbed values.
 *   - Fail closed (HTTP 500) if scrubbing throws an error.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import {
  POPIA_SCRUB_KEYS,
  SERVER_POPIA_PROFILE,
  scrubPopiaText,
} from '../../utils/popiaScrubber.ts';

// Fields that must never be sent to LLMs (POPIA / tenant isolation)
const SCRUB_KEYS = new Set<string>(POPIA_SCRUB_KEYS);
const UNSAFE_PROPERTY_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);

function scrubObjectInternal<T>(obj: T, seen: WeakSet<object>): T {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (typeof obj === 'string') {
    return scrubPopiaText(obj, SERVER_POPIA_PROFILE) as unknown as T;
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
  const scrubbedEntries: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(record)) {
    if (UNSAFE_PROPERTY_KEYS.has(key)) {
      continue;
    }
    if (SCRUB_KEYS.has(key)) {
      delete record[key];
    } else if (typeof value === 'string') {
      scrubbedEntries.push([key, scrubPopiaText(value, SERVER_POPIA_PROFILE)]);
    } else if (value && typeof value === 'object') {
      scrubObjectInternal(value, seen);
    }
  }
  if (scrubbedEntries.length > 0) {
    Object.assign(record, Object.fromEntries(scrubbedEntries));
  }

  return obj;
}

/**
 * Recursively remove SCRUB_KEYS from any object or array and redact free-text
 * POPIA PII (SA IDs, emails, formatted SA phone numbers) from all string values
 * and array elements using SERVER_POPIA_PROFILE.
 * Mutates objects/arrays in place and returns the scrubbed value.
 */
export function scrubObject<T>(obj: T): T {
  return scrubObjectInternal(obj, new WeakSet<object>());
}

/**
 * Fail-closed Express middleware factory that scrubs req.body in place before
 * AI route handlers execute. Rejects the request with HTTP 500 if scrubbing throws.
 */
export function createPopiaScrubMiddleware(
  scrubber: <T>(payload: T) => T = scrubObject
): RequestHandler {
  return (req, res, next) => {
    try {
      if (req.body !== undefined && req.body !== null && typeof req.body === 'object') {
        scrubber(req.body);
      }
      next();
    } catch {
      res.status(500).json({ error: 'Payload could not be sanitised; request rejected.' });
    }
  };
}

/** Shared fail-closed Express middleware for AI routes. */
export const scrubAiRequestBody: RequestHandler = createPopiaScrubMiddleware();

// Export SCRUB_KEYS for testing/inspection
export { SCRUB_KEYS };