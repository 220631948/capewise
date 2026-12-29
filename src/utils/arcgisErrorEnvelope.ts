/**
 * ============================================================
 * FILE: src/utils/arcgisErrorEnvelope.ts
 * PURPOSE:
 *   Pure, zero-dependency detector and typed error for ArcGIS REST
 *   HTTP 200 error envelopes (`{ error: { code, message, details } }`)
 *   and proxy fallback error envelopes (`{ error: string, fallback: true }`).
 *
 * RESPONSIBILITIES:
 *   - Detect ArcGIS REST error payloads returned with HTTP 200 OK
 *   - Extract normalized error code, message, and detail lines
 *   - Provide ArcGisEnvelopeError for explicit rejection in client wrappers
 *
 * ARCHITECTURE ROLE:
 *   Shared across client wrappers (`arcGisQuery.ts`, `cctOpenDataClient.ts`,
 *   `useViewportCadastreHydration.ts`) and Express server proxies
 *   (`cctCadastreProxyRoute.ts`, `proxyCoordinator.ts`,
 *   `coctLayerSchemaRegistry.ts`).
 *
 * KEY ELEMENTS:
 *   - extractArcGisError(): extracts normalized error details or null
 *   - isArcGisErrorEnvelope(): boolean predicate
 *   - formatArcGisErrorMessage(): safe human-readable error message
 *   - ArcGisEnvelopeError: typed Error subclass
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input:  Parsed JSON payload (unknown) from ArcGIS REST or proxy
 *   Output: ArcGisErrorDetails | null
 * ============================================================
 */

export interface ArcGisErrorDetails {
  code: number | null;
  message: string;
  details: string[];
}

export class ArcGisEnvelopeError extends Error {
  readonly code: number | null;
  readonly details: string[];

  constructor(message: string, code: number | null = null, details: string[] = []) {
    super(message);
    this.name = 'ArcGisEnvelopeError';
    this.code = code;
    this.details = details;
  }
}

/**
 * Inspects a parsed JSON payload for an ArcGIS REST HTTP 200 error envelope
 * (`{ error: { code, message, details } }`) or a structured proxy error
 * envelope (`{ error: "...", fallback: true }`).
 */
export function extractArcGisError(payload: unknown): ArcGisErrorDetails | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(record, 'error')) {
    return null;
  }

  const rawError = record.error;
  if (!rawError) {
    return null;
  }

  if (typeof rawError === 'object' && !Array.isArray(rawError)) {
    const errObj = rawError as Record<string, unknown>;
    const code =
      typeof errObj.code === 'number' && Number.isFinite(errObj.code)
        ? errObj.code
        : null;
    const message =
      typeof errObj.message === 'string' && errObj.message.trim().length > 0
        ? errObj.message.trim()
        : 'ArcGIS service error';
    const details = Array.isArray(errObj.details)
      ? errObj.details
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim())
      : [];
    return { code, message, details };
  }

  if (typeof rawError === 'string' && rawError.trim().length > 0) {
    const upstreamCode =
      typeof record.upstreamErrorCode === 'number' && Number.isFinite(record.upstreamErrorCode)
        ? record.upstreamErrorCode
        : null;
    return {
      code: upstreamCode,
      message: rawError.trim(),
      details: [],
    };
  }

  return null;
}

export function isArcGisErrorEnvelope(payload: unknown): boolean {
  return extractArcGisError(payload) !== null;
}

export function formatArcGisErrorMessage(error: ArcGisErrorDetails): string {
  const codePart = error.code !== null ? ` (${error.code})` : '';
  const detailPart = error.details.length > 0 ? `: ${error.details.join('; ')}` : '';
  return `ArcGIS query error${codePart}: ${error.message}${detailPart}`;
}
