/**
 * ============================================================
 * FILE: src/lib/apiClient.ts
 * PURPOSE:
 *   Unified typed frontend API client for CapeWise. Combines bounded 503/500
 *   exponential backoff, AbortSignal-aware delay cancellation, unread stream
 *   cleanup, single-flight 401/403 Firebase ID-token refresh, and scoped
 *   useApiErrorStore error/onRetry registration into one canonical transport.
 *
 * RESPONSIBILITIES:
 *   - Resolve /api/* URLs via resolveApiUrl while supporting external URLs
 *   - Attach cached Firebase Bearer tokens without clobbering caller headers
 *     or FormData multipart boundaries
 *   - Coalesce concurrent 401/403 token refreshes through refreshIdTokenSingleFlight
 *   - Retry transient 503 and (at most once) 500 responses with full jitter;
 *     never retry 429 rate-limit responses
 *   - Release unread response body streams immediately before every retry
 *   - Cancel retry waits immediately when AbortSignal triggers
 *   - Populate useApiErrorStore with optional scoped onRetry handlers while
 *     honoring silentAuthProbe for guest/public routes
 *
 * ARCHITECTURE ROLE:
 *   Canonical HTTP client for all frontend /api/* callers. Enforced by ESLint
 *   rule `custom-rules/no-raw-api-fetch`.
 *
 * KEY ELEMENTS:
 *   - ApiRequestOptions
 *   - apiFetch, apiJson, apiClient
 *   - cancelResponseBody, abortableDelay
 *
 * DEPENDENCIES:
 *   - @/lib/apiError (ApiError, useApiErrorStore)
 *   - @/utils/apiConfig (resolveApiUrl, getCachedIdToken, refreshIdTokenSingleFlight)
 *   - @/lib/firebase (lazy dynamic import for failure diagnostics)
 *
 * DATA FLOW:
 *   Input:  endpoint path or URL + ApiRequestOptions
 *   Output: Response (apiFetch) or typed parsed JSON payload (apiJson/apiClient.*),
 *           updating useApiErrorStore on unrecoverable failures.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unified frontend API client combining robustFetch
 *     resilience with single-flight 401/403 refresh and scoped onRetry support.
 * ============================================================
 */
import { ApiError, useApiErrorStore } from '@/lib/apiError';
import {
  getCachedIdToken,
  refreshIdTokenSingleFlight,
  resolveApiUrl,
} from '@/utils/apiConfig';
import { abortableDelay, cancelResponseBody } from './robustFetch';

export { abortableDelay, cancelResponseBody };

export interface ApiRequestOptions extends RequestInit {
  /**
   * When true, suppresses global ApiErrorBanner reporting on 401/403 and
   * avoids escalating unauthenticated guest probes into re-auth prompts.
   */
  silentAuthProbe?: boolean;
  /**
   * Enable or disable 503/500/network backoff retries.
   * Defaults to false for apiFetch (opt-in via retryOn5xx: true or robustFetch/apiJson)
   * so callers with explicit 503/network error UI states surface failures immediately.
   */
  retryOn5xx?: boolean;
  /**
   * Scoped retry callback registered in useApiErrorStore when this request
   * surfaces an error to ApiErrorBanner.
   */
  onRetry?: () => void;
  /**
   * Skip reading the cached ID token on the first attempt (parity with
   * fetchWithAuthRetry).
   */
  forceRefresh?: boolean;
  /**
   * Skip attaching a Firebase Bearer Authorization header altogether.
   */
  skipAuth?: boolean;
  /**
   * Explicitly control whether failures populate useApiErrorStore.
   * Defaults to true for apiJson and for unrecoverable 401s in apiFetch
   * (unless silentAuthProbe is true).
   */
  reportError?: boolean;
  /**
   * Override maximum retry attempts for 5xx/network backoff (default: 5).
   */
  maxRetries?: number;
  /**
   * Override base retry delay in milliseconds for 5xx/network backoff (default: 2000).
   */
  retryDelayMs?: number;
  /**
   * Disable Firestore diagnostics logging on exhausted retries (default: false).
   */
  skipDiagnostics?: boolean;
}

async function logFailedRequest(
  url: string,
  method: string,
  status: number,
  latency: number,
  errorMsg: string,
): Promise<void> {
  try {
    const { db, auth } = await import('@/lib/firebase');
    const { collection, addDoc } = await import('firebase/firestore');

    const userId = auth?.currentUser?.uid || 'anonymous';
    await addDoc(collection(db, 'diagnostics'), {
      url,
      method,
      status,
      latency,
      userId,
      context: 'Centralized API Error Interceptor',
      error: errorMsg,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('[DIAGNOSTICS] Failed to write diagnostics log over Firestore:', err);
  }
}

function isApiPath(input: string): boolean {
  if (input.startsWith('/api/')) return true;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return input.startsWith(`${window.location.origin}/api/`);
  }
  return false;
}

function normalizeUrl(input: string): string {
  if (input.startsWith('/api/')) {
    const resolved = resolveApiUrl(input);
    if (
      typeof window !== 'undefined' &&
      window.location?.origin &&
      resolved === `${window.location.origin}${input}`
    ) {
      return input;
    }
    return resolved;
  }
  return input;
}

function isAbortError(error: unknown, signal?: AbortSignal | null): boolean {
  return Boolean(
    signal?.aborted ||
      (error instanceof Error && error.name === 'AbortError') ||
      (typeof DOMException !== 'undefined' &&
        error instanceof DOMException &&
        error.name === 'AbortError'),
  );
}

function sanitizeLogValue(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').slice(0, 200);
}

function buildRequestHeaders(
  baseHeaders: HeadersInit | undefined,
  token: string | null,
  overrideAuth: boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (baseHeaders instanceof Headers) {
    baseHeaders.forEach((value, key) => {
      out[key] = value;
    });
  } else if (Array.isArray(baseHeaders)) {
    for (const [key, value] of baseHeaders) {
      out[key] = value;
    }
  } else if (baseHeaders) {
    for (const [key, value] of Object.entries(baseHeaders)) {
      if (value !== undefined) {
        out[key] = String(value);
      }
    }
  }
  const existingAuthKey = Object.keys(out).find((k) => k.toLowerCase() === 'authorization');
  if (token && (overrideAuth || !existingAuthKey)) {
    if (existingAuthKey && existingAuthKey !== 'Authorization') {
      delete out[existingAuthKey];
    }
    out.Authorization = `Bearer ${token}`;
  }
  return out;
}

export async function apiFetch(
  input: string,
  options: ApiRequestOptions = {},
): Promise<Response> {
  const {
    silentAuthProbe = false,
    retryOn5xx,
    onRetry,
    forceRefresh = false,
    skipAuth = false,
    reportError,
    maxRetries = 5,
    retryDelayMs = 2000,
    skipDiagnostics = false,
    ...requestInit
  } = options;

  const method = (requestInit.method || 'GET').toUpperCase();
  const shouldRetry5xx = retryOn5xx ?? false;
  const signal = requestInit.signal;
  const resolvedUrl = normalizeUrl(input);
  const attachAuth = !skipAuth && (isApiPath(input) || !input.startsWith('http'));
  const callerProvidedAuth = new Headers(requestInit.headers).has('Authorization');

  const startTime = performance.now();
  let activeToken: string | null = null;
  let authRefreshAttempted = false;
  let serverErrorRetries = 0;

  if (attachAuth && !callerProvidedAuth && !forceRefresh) {
    activeToken = await getCachedIdToken();
  }

  const maxAttempts = shouldRetry5xx ? Math.max(1, maxRetries) : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
    }

    try {
      const headers = buildRequestHeaders(
        requestInit.headers,
        activeToken,
        authRefreshAttempted,
      );
      let response = await fetch(resolvedUrl, { ...requestInit, headers });

      // Single-flight 401/403 token refresh + one-shot retry.
      if (
        (response.status === 401 || response.status === 403) &&
        attachAuth &&
        !authRefreshAttempted &&
        !silentAuthProbe
      ) {
        authRefreshAttempted = true;
        const freshToken = await refreshIdTokenSingleFlight();
        if (freshToken && freshToken !== activeToken) {
          cancelResponseBody(response);
          activeToken = freshToken;
          if (signal?.aborted) {
            throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
          }
          const refreshedHeaders = buildRequestHeaders(requestInit.headers, freshToken, true);
          response = await fetch(resolvedUrl, { ...requestInit, headers: refreshedHeaders });
        }
      }

      // Report unrecoverable 401 to global store unless suppressed by silentAuthProbe or reportError: false.
      if (response.status === 401 && !silentAuthProbe && reportError !== false) {
        useApiErrorStore
          .getState()
          .setApiError(new ApiError(`HTTP 401 from ${input}`, 401), onRetry);
        return response;
      }

      // Report 403 if explicitly requested or an onRetry handler was supplied.
      if (
        response.status === 403 &&
        !silentAuthProbe &&
        (reportError === true || onRetry !== undefined)
      ) {
        useApiErrorStore
          .getState()
          .setApiError(new ApiError(`HTTP 403 from ${input}`, 403), onRetry);
        return response;
      }

      // Retry on 503 (Service Unavailable) and at most once on 500 (Internal Server Error).
      // Never retry 429: it is the proxy rate-limiter signaling backoff.
      if (shouldRetry5xx && (response.status === 503 || response.status === 500)) {
        if (response.status === 500) serverErrorRetries += 1;
        const canRetryStatus = response.status !== 500 || serverErrorRetries <= 1;
        if (canRetryStatus && attempt < maxAttempts - 1) {
          cancelResponseBody(response);
          const baseDelay = retryDelayMs * Math.pow(2, attempt);
          const delay = Math.floor(baseDelay * (0.5 + Math.random() * 0.5));
          console.warn('[apiClient] Retryable HTTP error', {
            url: sanitizeLogValue(input),
            status: response.status,
            delayMs: delay,
          });
          await abortableDelay(delay, signal);
          continue;
        }

        if (!skipDiagnostics) {
          const latency = performance.now() - startTime;
          void logFailedRequest(
            resolvedUrl,
            method,
            response.status,
            latency,
            `Retries exhausted. Status: ${response.status}`,
          );
        }
      }

      if (
        response.status >= 500 &&
        !silentAuthProbe &&
        (reportError === true || onRetry !== undefined)
      ) {
        useApiErrorStore
          .getState()
          .setApiError(new ApiError(`HTTP ${response.status} from ${input}`, response.status), onRetry);
      }

      return response;
    } catch (error: unknown) {
      if (isAbortError(error, signal)) {
        throw error;
      }

      const causeCode =
        error &&
        typeof error === 'object' &&
        'cause' in error &&
        (error as { cause?: { code?: string } }).cause?.code;
      if (causeCode === 'ERR_INVALID_URL') {
        throw error;
      }

      if (shouldRetry5xx && attempt < maxAttempts - 1) {
        const baseDelay = retryDelayMs * Math.pow(2, attempt);
        const delay = Math.floor(baseDelay * (0.5 + Math.random() * 0.5));
        console.warn('[apiClient] Retryable network error', {
          url: sanitizeLogValue(input),
          delayMs: delay,
          error,
        });
        await abortableDelay(delay, signal);
        continue;
      }

      if (shouldRetry5xx && !skipDiagnostics) {
        const latency = performance.now() - startTime;
        const errorMessage = error instanceof Error ? error.message : String(error);
        void logFailedRequest(resolvedUrl, method, 0, latency, `Fetch error: ${errorMessage}`);
      }

      if (!silentAuthProbe && (reportError === true || onRetry !== undefined)) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        useApiErrorStore
          .getState()
          .setApiError(new ApiError(`Network error calling ${input}: ${errorMessage}`, 503), onRetry);
      }

      throw error;
    }
  }

  // Unreachable in practice because maxAttempts >= 1, kept for TypeScript exhaustiveness.
  throw new ApiError(`Request to ${input} failed after ${maxAttempts} attempts`, 503);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function apiJson<T = any>(
  input: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { silentAuthProbe = false, reportError = true, onRetry, retryOn5xx = true } = options;
  const response = await apiFetch(input, {
    ...options,
    retryOn5xx,
    // apiJson handles store reporting uniformly below to avoid double-setting
    reportError: false,
  });
  const status = response.status;
  const shouldReport = reportError && !silentAuthProbe;
  const setApiError = useApiErrorStore.getState().setApiError;

  if (!response.ok) {
    const apiError = new ApiError(`HTTP ${status} from ${input}`, status);
    if (shouldReport) {
      setApiError(apiError, onRetry);
    }
    throw apiError;
  }

  const contentType = response.headers.get('content-type');
  const text = await response.text();
  if (
    !contentType ||
    (!contentType.includes('application/json') && !contentType.includes('application/geo+json'))
  ) {
    console.error('[apiClient] Expected JSON response', {
      url: sanitizeLogValue(input),
      contentType: sanitizeLogValue(contentType ?? ''),
    });
    const apiError = new ApiError(`Expected JSON but got ${contentType} from ${input}`, status);
    if (shouldReport) {
      setApiError(apiError, onRetry);
    }
    throw apiError;
  }

  try {
    return JSON.parse(text) as T;
  } catch (e) {
    console.error('[apiClient] Failed to parse JSON response', {
      url: sanitizeLogValue(input),
      error: e,
    });
    const apiError = new ApiError(`Failed to parse JSON from ${input}`, status);
    if (shouldReport) {
      setApiError(apiError, onRetry);
    }
    throw apiError;
  }
}

function buildJsonBodyInit(
  body: unknown,
  options?: ApiRequestOptions,
): ApiRequestOptions {
  if (
    body === undefined ||
    body === null ||
    body instanceof FormData ||
    body instanceof Blob ||
    body instanceof URLSearchParams ||
    body instanceof ArrayBuffer ||
    typeof body === 'string'
  ) {
    return {
      ...options,
      body: (body as BodyInit | null | undefined) ?? undefined,
    };
  }
  const headers = new Headers(options?.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return {
    ...options,
    headers,
    body: JSON.stringify(body),
  };
}

export const apiClient = {
  fetch: apiFetch,
  json: apiJson,
  get: <T = unknown>(input: string, options?: ApiRequestOptions) =>
    apiJson<T>(input, { ...options, method: 'GET' }),
  post: <T = unknown>(input: string, body?: unknown, options?: ApiRequestOptions) =>
    apiJson<T>(input, { ...buildJsonBodyInit(body, options), method: 'POST' }),
  put: <T = unknown>(input: string, body?: unknown, options?: ApiRequestOptions) =>
    apiJson<T>(input, { ...buildJsonBodyInit(body, options), method: 'PUT' }),
  patch: <T = unknown>(input: string, body?: unknown, options?: ApiRequestOptions) =>
    apiJson<T>(input, { ...buildJsonBodyInit(body, options), method: 'PATCH' }),
  delete: <T = unknown>(input: string, options?: ApiRequestOptions) =>
    apiJson<T>(input, { ...options, method: 'DELETE' }),
};
