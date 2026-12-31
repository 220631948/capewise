/**
 * ============================================================
 * FILE: src/server/http/arcgisErrorClassifier.ts
 * PURPOSE:
 *   Shared classifier for ArcGIS REST HTTP 200 JSON error envelopes and
 *   upstream HTTP cache-control directive guard used by `/api/proxy` and
 *   `/api/cct-cadastre`.
 *
 * RESPONSIBILITIES:
 *   - Detect top-level ArcGIS `error` objects and non-empty error strings in
 *     parsed JSON payloads
 *   - Map ArcGIS HTTP 200 error codes (400, 404, 498, 499, 500, 503, etc.) to
 *     semantic HTTP 4xx/5xx status codes per gateway
 *   - Inspect upstream `Cache-Control` and `Expires` headers to prevent
 *     caching non-cacheable responses in `ProxyLruCache`
 *
 * ARCHITECTURE ROLE:
 *   Pure zero-dependency HTTP infrastructure helper under `src/server/http/`
 *   shared by `proxyCoordinator.ts` and `cctCadastreProxyRoute.ts`.
 *
 * KEY ELEMENTS:
 *   - ArcGisProxyGateway: `'proxy' | 'cct-cadastre'`
 *   - ArcGisErrorClassification: normalized HTTP status, code label, message
 *   - classifyArcGisJsonError(): inspects parsed JSON for ArcGIS error envelopes
 *   - shouldBypassProxyCache(): checks `Cache-Control` and `Expires` directives
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: Parsed upstream JSON payload, gateway identifier, response cache headers
 *   Output: Structured ArcGIS error classification or null, and boolean cache bypass flag
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial implementation to stop ArcGIS HTTP 200 error cache
 *     poisoning and normalize error status codes across `/api/proxy` and
 *     `/api/cct-cadastre`.
 * ============================================================
 */

export type ArcGisProxyGateway = 'proxy' | 'cct-cadastre';

export interface ArcGisErrorClassification {
  httpStatus: number;
  upstreamCode?: number;
  upstreamCodeLabel: string;
  message: string;
}

function parseArcGisErrorCode(rawCode: unknown): number | undefined {
  if (typeof rawCode === 'number' && Number.isFinite(rawCode)) {
    return Math.trunc(rawCode);
  }
  if (typeof rawCode === 'string') {
    const trimmed = rawCode.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function mapArcGisErrorCodeToHttpStatus(
  code: number | undefined,
  gateway: ArcGisProxyGateway
): number {
  if (code === 503) {
    return 503;
  }

  if (gateway === 'proxy') {
    if (code === 400) return 400;
    if (code === 404) return 404;
  }

  // Map 498 (Invalid Token), 499 (Token Required), 500 (Service not started /
  // internal error), 400/404 on /api/cct-cadastre, and unknown codes to 502.
  return 502;
}

/**
 * Classifies a parsed JSON payload from an upstream HTTP 200 response to detect
 * ArcGIS REST error envelopes (`{"error": {...}}` or `{"error": "..."}`).
 * Returns `null` when the payload does not contain a top-level error.
 */
export function classifyArcGisJsonError(
  parsed: unknown,
  gateway: ArcGisProxyGateway
): ArcGisErrorClassification | null {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (!Object.prototype.hasOwnProperty.call(record, 'error')) {
    return null;
  }

  const rawError = record.error;
  if (typeof rawError === 'string') {
    const trimmed = rawError.trim();
    if (!trimmed) return null;
    return {
      httpStatus: mapArcGisErrorCodeToHttpStatus(undefined, gateway),
      upstreamCodeLabel: 'unknown',
      message: trimmed,
    };
  }

  if (typeof rawError === 'object' && rawError !== null && !Array.isArray(rawError)) {
    const errorObj = rawError as Record<string, unknown>;
    const upstreamCode = parseArcGisErrorCode(errorObj.code);
    const message =
      typeof errorObj.message === 'string' && errorObj.message.trim().length > 0
        ? errorObj.message.trim()
        : typeof errorObj.description === 'string' && errorObj.description.trim().length > 0
          ? errorObj.description.trim()
          : 'Upstream ArcGIS error';

    return {
      httpStatus: mapArcGisErrorCodeToHttpStatus(upstreamCode, gateway),
      ...(upstreamCode !== undefined ? { upstreamCode } : {}),
      upstreamCodeLabel: upstreamCode !== undefined ? String(upstreamCode) : 'unknown',
      message,
    };
  }

  return null;
}

/**
 * Returns true when upstream response caching headers disallow storing the
 * payload in `ProxyLruCache` (`Cache-Control: no-store`, `no-cache`,
 * `private`, `max-age<=0`, or `Expires: -1` / `0`).
 */
export function shouldBypassProxyCache(
  cacheControl?: string | null,
  expires?: string | null
): boolean {
  if (cacheControl) {
    const directives = cacheControl
      .split(',')
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean);

    for (const directive of directives) {
      if (
        directive === 'no-store' ||
        directive === 'no-cache' ||
        directive.startsWith('no-cache=') ||
        directive === 'private' ||
        directive.startsWith('private=')
      ) {
        return true;
      }
      const maxAgeMatch = /^max-age\s*=\s*"?(-?\d+)"?$/.exec(directive);
      if (maxAgeMatch && Number(maxAgeMatch[1]) <= 0) {
        return true;
      }
    }
  }

  if (expires) {
    const trimmedExpires = expires.trim();
    if (trimmedExpires === '-1' || trimmedExpires === '0') {
      return true;
    }
  }

  return false;
}
