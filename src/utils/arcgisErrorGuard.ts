/**
 * ============================================================
 * FILE: src/utils/arcgisErrorGuard.ts
 * PURPOSE:
 *   Zero-dependency detector and guard for ArcGIS REST HTTP 200
 *   JSON error envelopes (`{ error: { code, message, details } }`).
 *
 * RESPONSIBILITIES:
 *   - Detect ArcGIS REST error objects in parsed JSON payloads without
 *     confusing them with CapeWise proxy `{ error: string, fallback: true }`
 *     fallback responses.
 *   - Extract structured error metadata (code, message, details).
 *   - Provide `ArcGisError` and `assertNoArcGisError()` so clients and
 *     agent tools fail loudly instead of caching or returning empty results.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure utility imported by client fetchers, hooks, agent-core
 *   FeatureServer queries, and Express proxy handlers.
 *
 * KEY ELEMENTS:
 *   - ArcGisError
 *   - isArcGisErrorEnvelope()
 *   - extractArcGisError()
 *   - assertNoArcGisError()
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: Parsed JSON payload (`unknown`) from an ArcGIS REST endpoint
 *   Output: Type guard boolean, structured error info, or thrown ArcGisError
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to stop silent cache poisoning and empty-result
 *     masking when ArcGIS Online returns HTTP 200 `{ error: { code: 400 } }`.
 *
 * AI AGENT NOTES:
 *   - Must remain zero-dependency so it can be safely imported by both
 *     server-side proxies and browser/agent-core bundles.
 * ============================================================
 */

export interface ArcGisErrorDetails {
  code?: number;
  message?: string;
  details?: string[];
}

export interface ArcGisErrorEnvelope {
  error: ArcGisErrorDetails;
}

export interface ExtractedArcGisError {
  code: number | null;
  message: string;
  details: string[];
}

export class ArcGisError extends Error {
  readonly code: number | null;
  readonly details: string[];

  constructor(code: number | null, message: string, details: string[] = []) {
    const codeSuffix = code !== null ? ` (code ${code})` : '';
    super(`ArcGIS error${codeSuffix}: ${message}`);
    this.name = 'ArcGisError';
    this.code = code;
    this.details = details;
  }
}

/**
 * Returns true when `payload` is an ArcGIS REST error envelope
 * (`{ error: { ... } }`). Proxy fallback envelopes with string `error`
 * values return false.
 */
export function isArcGisErrorEnvelope(payload: unknown): payload is ArcGisErrorEnvelope {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return false;
  }
  const candidate = (payload as Record<string, unknown>).error;
  return Boolean(candidate && typeof candidate === 'object' && !Array.isArray(candidate));
}

export function extractArcGisError(payload: unknown): ExtractedArcGisError | null {
  if (!isArcGisErrorEnvelope(payload)) {
    return null;
  }
  const raw = payload.error as Record<string, unknown>;
  const code =
    typeof raw.code === 'number' && Number.isFinite(raw.code) ? raw.code : null;
  const message =
    typeof raw.message === 'string' && raw.message.trim().length > 0
      ? raw.message.trim()
      : 'ArcGIS upstream error';
  const details = Array.isArray(raw.details)
    ? raw.details.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    : [];
  return { code, message, details };
}

export function assertNoArcGisError(payload: unknown): void {
  const err = extractArcGisError(payload);
  if (err) {
    throw new ArcGisError(err.code, err.message, err.details);
  }
}
