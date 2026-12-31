/**
 * ============================================================
 * FILE: src/server/http/upstreamResponseGuard.ts
 * PURPOSE:
 *   Shared cacheability and JSON error-envelope guard for GIS proxy
 *   gateways (`/api/proxy` and `/api/cct-cadastre`). Prevents HTTP 200
 *   ArcGIS error payloads and non-cacheable upstream HTTP cache headers
 *   from poisoning `ProxyLruCache`.
 *
 * RESPONSIBILITIES:
 *   - Detect HTTP 200 JSON error envelopes (truthy `error` field or
 *     `fallback: true`) and extract optional error code/message metadata
 *   - Detect non-cacheable HTTP response headers (`Cache-Control`
 *     directives `no-store`, `no-cache`, `private`, `max-age<=0`,
 *     `s-maxage<=0`; `Pragma: no-cache`; non-positive or expired
 *     `Expires` values when not superseded by a positive `max-age`)
 *   - Return structured cacheability decisions so callers can skip
 *     `ProxyLruCache.set()`, emit `x-capewise-cache: BYPASS`, and
 *     record warning logs/telemetry
 *
 * ARCHITECTURE ROLE:
 *   Zero-dependency HTTP infrastructure helper under `src/server/http/`
 *   shared by `src/server/http/proxyCoordinator.ts` and
 *   `src/server/routes/cctCadastreProxyRoute.ts`.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to block caching of ArcGIS HTTP 200 error
 *     envelopes and `no-cache` responses across both GIS proxy routes.
 * ============================================================
 */

export interface HeaderLike {
  get(name: string): string | null;
}

export interface UpstreamJsonErrorInfo {
  isError: boolean;
  errorCode?: string;
  errorMessage?: string;
  isFallback?: boolean;
}

export type UpstreamCacheBypassReason = 'json_error' | 'no_cache_header';

export interface UpstreamCacheabilityResult {
  cacheable: boolean;
  reason?: UpstreamCacheBypassReason;
  jsonError?: UpstreamJsonErrorInfo;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Inspects a parsed HTTP 200 JSON payload for ArcGIS/proxy error envelopes:
 * any plain object with a truthy `error` field (object or non-empty string)
 * or `fallback: true`.
 */
export function detectJsonErrorEnvelope(payload: unknown): UpstreamJsonErrorInfo {
  if (!isPlainObject(payload)) {
    return { isError: false };
  }

  const rawError = payload.error;
  const hasErrorField =
    typeof rawError === 'string' ? rawError.trim().length > 0 : Boolean(rawError);
  const isFallback = payload.fallback === true;

  if (!hasErrorField && !isFallback) {
    return { isError: false };
  }

  let errorCode: string | undefined;
  let errorMessage: string | undefined;

  if (isPlainObject(rawError)) {
    const rawCode = rawError.code;
    if (typeof rawCode === 'number' && Number.isFinite(rawCode)) {
      errorCode = String(rawCode);
    } else if (typeof rawCode === 'string' && rawCode.trim().length > 0) {
      errorCode = rawCode.trim();
    }

    const rawMessage = rawError.message;
    if (typeof rawMessage === 'string' && rawMessage.trim().length > 0) {
      errorMessage = rawMessage.trim();
    }
  } else if (typeof rawError === 'string' && rawError.trim().length > 0) {
    errorMessage = rawError.trim();
  }

  return {
    isError: true,
    ...(errorCode ? { errorCode } : {}),
    ...(errorMessage ? { errorMessage } : {}),
    ...(isFallback ? { isFallback: true } : {}),
  };
}

/**
 * Checks whether upstream HTTP response headers forbid shared proxy caching.
 * Recognizes `Cache-Control` (`no-store`, `no-cache`, `private`, `max-age<=0`,
 * `s-maxage<=0`), `Pragma: no-cache`, and non-positive or expired `Expires`
 * values (ignoring `Expires` when a positive `max-age` or `s-maxage` directive
 * is present, per RFC 9111 Section 5.3).
 */
export function hasNonCacheableHeaders(
  headers: HeaderLike | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!headers) return false;

  let hasPositiveMaxAge = false;
  const cacheControl = headers.get('cache-control');
  if (cacheControl) {
    const directives = cacheControl.split(',');
    for (const rawDirective of directives) {
      const trimmed = rawDirective.trim().toLowerCase();
      if (!trimmed) continue;

      const eqIdx = trimmed.indexOf('=');
      const name = eqIdx === -1 ? trimmed : trimmed.slice(0, eqIdx).trim();
      const rawValue = eqIdx === -1 ? '' : trimmed.slice(eqIdx + 1).trim();

      if (name === 'no-store' || name === 'no-cache' || name === 'private') {
        return true;
      }

      if (name === 'max-age' || name === 's-maxage') {
        const unquoted =
          rawValue.startsWith('"') && rawValue.endsWith('"')
            ? rawValue.slice(1, -1).trim()
            : rawValue;
        const parsedSeconds = Number(unquoted);
        if (!unquoted || !Number.isFinite(parsedSeconds) || parsedSeconds <= 0) {
          return true;
        }
        hasPositiveMaxAge = true;
      }
    }
  }

  const pragma = headers.get('pragma');
  if (pragma) {
    const tokens = pragma.split(',');
    for (const token of tokens) {
      if (token.trim().toLowerCase() === 'no-cache') {
        return true;
      }
    }
  }

  if (!hasPositiveMaxAge) {
    const expires = headers.get('expires');
    if (expires) {
      const trimmed = expires.trim();
      if (trimmed.length > 0) {
        if (/^-?\d+$/.test(trimmed)) {
          if (Number(trimmed) <= 0) {
            return true;
          }
        } else {
          const parsedTimestamp = Date.parse(trimmed);
          if (Number.isNaN(parsedTimestamp) || parsedTimestamp <= nowMs) {
            return true;
          }
        }
      }
    }
  }

  return false;
}

/**
 * Evaluates both the parsed JSON body and upstream HTTP headers to decide
 * whether an HTTP 200 JSON response may be stored in `ProxyLruCache`.
 * JSON error detection runs first so error metadata is always surfaced even
 * when the upstream also sends `Cache-Control: no-cache`.
 */
export function evaluateUpstreamResponseCacheability(
  payload: unknown,
  headers?: HeaderLike,
  nowMs: number = Date.now()
): UpstreamCacheabilityResult {
  const jsonError = detectJsonErrorEnvelope(payload);
  if (jsonError.isError) {
    return {
      cacheable: false,
      reason: 'json_error',
      jsonError,
    };
  }

  if (hasNonCacheableHeaders(headers, nowMs)) {
    return {
      cacheable: false,
      reason: 'no_cache_header',
    };
  }

  return { cacheable: true };
}
