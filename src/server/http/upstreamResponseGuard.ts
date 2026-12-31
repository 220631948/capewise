/**
 * ============================================================
 * FILE: src/server/http/upstreamResponseGuard.ts
 * PURPOSE:
 *   Shared response cacheability guard for CapeWise GIS HTTP proxies
 *   (`/api/proxy` and `/api/cct-cadastre`). Prevents HTTP 200 JSON error
 *   envelopes (such as ArcGIS `{"error": ...}` payloads) and responses with
 *   explicit no-cache HTTP headers from entering `ProxyLruCache`.
 *
 * RESPONSIBILITIES:
 *   - Detect JSON error envelopes in parsed HTTP 200 payloads (`error` truthy
 *     or `fallback: true`) and extract optional error code/message metadata
 *   - Detect non-cacheable HTTP response headers (`Cache-Control: no-store |
 *     no-cache | private | max-age<=0`, `Pragma: no-cache`, and non-positive
 *     or expired `Expires` values per RFC 9111 Section 5.3)
 *   - Provide a single combined `evaluateUpstreamResponseCacheability` entry
 *     point used by both proxy gateways
 *
 * ARCHITECTURE ROLE:
 *   Pure server HTTP utility under `src/server/http/` with zero external
 *   dependencies, shared by `proxyCoordinator.ts` and `cctCadastreProxyRoute.ts`.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to stop ArcGIS HTTP 200 error payloads and no-cache
 *     responses from polluting ProxyLruCache for 5 minutes.
 * ============================================================
 */

export type CacheBypassReason =
  | 'json_error_payload'
  | 'cache_control_no_store'
  | 'cache_control_no_cache'
  | 'cache_control_private'
  | 'cache_control_max_age_zero'
  | 'pragma_no_cache'
  | 'expires_non_positive_or_past';

export interface JsonErrorEnvelopeInfo {
  isError: boolean;
  reason?: 'json_error_field' | 'json_fallback_flag';
  errorCode?: string;
  errorMessage?: string;
}

export interface UpstreamCacheHeaders {
  cacheControl?: string | null;
  pragma?: string | null;
  expires?: string | null;
}

export type HeaderSource = Pick<Headers, 'get'> | UpstreamCacheHeaders;

export interface UpstreamCacheabilityResult {
  cacheable: boolean;
  isJsonError: boolean;
  reasons: CacheBypassReason[];
  errorCode?: string;
  errorMessage?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeHeaderSource(headers?: HeaderSource | null): UpstreamCacheHeaders {
  if (!headers) {
    return {};
  }
  if (typeof (headers as Pick<Headers, 'get'>).get === 'function') {
    const headerGetter = headers as Pick<Headers, 'get'>;
    return {
      cacheControl: headerGetter.get('cache-control'),
      pragma: headerGetter.get('pragma'),
      expires: headerGetter.get('expires'),
    };
  }
  return headers as UpstreamCacheHeaders;
}

function stripOptionalQuotes(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).trim();
  }
  return value;
}

/**
 * Inspects a parsed HTTP 200 JSON payload for ArcGIS or fallback error envelopes.
 * Treats any plain object with a truthy `error` field (object, string, etc.)
 * or `fallback: true` as an error payload that must not be cached.
 */
export function inspectJsonErrorPayload(parsed: unknown): JsonErrorEnvelopeInfo {
  if (!isPlainRecord(parsed)) {
    return { isError: false };
  }

  const rawError = parsed.error;
  if (rawError) {
    let errorCode: string | undefined;
    let errorMessage: string | undefined;

    if (isPlainRecord(rawError)) {
      if (typeof rawError.code === 'number' && Number.isFinite(rawError.code)) {
        errorCode = String(rawError.code);
      } else if (typeof rawError.code === 'string' && rawError.code.trim().length > 0) {
        errorCode = rawError.code.trim();
      }

      if (typeof rawError.message === 'string' && rawError.message.trim().length > 0) {
        errorMessage = rawError.message.trim();
      }
    } else if (typeof rawError === 'string' && rawError.trim().length > 0) {
      errorMessage = rawError.trim();
    }

    return {
      isError: true,
      reason: 'json_error_field',
      ...(errorCode ? { errorCode } : {}),
      ...(errorMessage ? { errorMessage } : {}),
    };
  }

  if (parsed.fallback === true) {
    return {
      isError: true,
      reason: 'json_fallback_flag',
    };
  }

  return { isError: false };
}

/**
 * Evaluates HTTP caching headers (`Cache-Control`, `Pragma`, `Expires`) to
 * determine whether the upstream explicitly forbids caching.
 *
 * Follows RFC 9111 Section 5.3: a positive `Cache-Control: max-age` or
 * `s-maxage` directive takes precedence over `Expires`.
 */
export function evaluateCacheHeaderBypassReasons(
  headers?: HeaderSource | null,
  nowMs: number = Date.now()
): CacheBypassReason[] {
  const { cacheControl, pragma, expires } = normalizeHeaderSource(headers);
  const reasons: CacheBypassReason[] = [];
  let hasPositiveMaxAge = false;

  if (typeof cacheControl === 'string' && cacheControl.trim().length > 0) {
    const directives = cacheControl.split(',');
    for (const rawDirective of directives) {
      const trimmed = rawDirective.trim();
      if (!trimmed) continue;

      const eqIndex = trimmed.indexOf('=');
      const name = (eqIndex === -1 ? trimmed : trimmed.slice(0, eqIndex)).trim().toLowerCase();
      const rawValue =
        eqIndex === -1 ? undefined : stripOptionalQuotes(trimmed.slice(eqIndex + 1).trim());

      if (name === 'no-store') {
        if (!reasons.includes('cache_control_no_store')) {
          reasons.push('cache_control_no_store');
        }
      } else if (name === 'no-cache') {
        if (!reasons.includes('cache_control_no_cache')) {
          reasons.push('cache_control_no_cache');
        }
      } else if (name === 'private') {
        if (!reasons.includes('cache_control_private')) {
          reasons.push('cache_control_private');
        }
      } else if (name === 'max-age' || name === 's-maxage') {
        if (rawValue !== undefined && /^-?\d+$/.test(rawValue)) {
          const seconds = Number(rawValue);
          if (seconds <= 0) {
            if (!reasons.includes('cache_control_max_age_zero')) {
              reasons.push('cache_control_max_age_zero');
            }
          } else {
            hasPositiveMaxAge = true;
          }
        } else if (!reasons.includes('cache_control_max_age_zero')) {
          reasons.push('cache_control_max_age_zero');
        }
      }
    }
  }

  if (typeof pragma === 'string' && pragma.trim().length > 0) {
    const tokens = pragma.split(',');
    for (const token of tokens) {
      const normalized = token.trim().toLowerCase();
      if (normalized === 'no-cache' || normalized.startsWith('no-cache=')) {
        reasons.push('pragma_no_cache');
        break;
      }
    }
  }

  if (!hasPositiveMaxAge && typeof expires === 'string' && expires.trim().length > 0) {
    const trimmedExpires = expires.trim();
    if (/^-?\d+$/.test(trimmedExpires)) {
      if (Number(trimmedExpires) <= 0) {
        reasons.push('expires_non_positive_or_past');
      } else {
        // Non-HTTP-date numeric Expires values are invalid per RFC 9111 Section 5.3.
        reasons.push('expires_non_positive_or_past');
      }
    } else {
      const parsedExpiresMs = Date.parse(trimmedExpires);
      if (Number.isNaN(parsedExpiresMs) || parsedExpiresMs <= nowMs) {
        reasons.push('expires_non_positive_or_past');
      }
    }
  }

  return reasons;
}

/**
 * Evaluates both the parsed JSON payload and HTTP cache headers to decide
 * whether an HTTP 200 upstream response may be stored in `ProxyLruCache`.
 * Always inspects the JSON payload even if headers already forbid caching so
 * callers can log warnings and report ArcGIS error telemetry accurately.
 */
export function evaluateUpstreamResponseCacheability(
  parsedBody: unknown,
  headers?: HeaderSource | null,
  nowMs: number = Date.now()
): UpstreamCacheabilityResult {
  const jsonError = inspectJsonErrorPayload(parsedBody);
  const headerReasons = evaluateCacheHeaderBypassReasons(headers, nowMs);
  const reasons: CacheBypassReason[] = [
    ...(jsonError.isError ? (['json_error_payload'] as const) : []),
    ...headerReasons,
  ];

  return {
    cacheable: reasons.length === 0,
    isJsonError: jsonError.isError,
    reasons,
    ...(jsonError.errorCode ? { errorCode: jsonError.errorCode } : {}),
    ...(jsonError.errorMessage ? { errorMessage: jsonError.errorMessage } : {}),
  };
}
