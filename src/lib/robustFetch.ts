/**
 * ============================================================
 * FILE: src/lib/robustFetch.ts
 * PURPOSE:
 *   Robust fetch wrapper for the CapeWise client. Retries transient HTTP
 *   status codes (503, 500) with exponential backoff and jitter,
 *   enforces AbortSignal-aware delay cancellation and immediate body stream
 *   resource release on retried responses, and logs request diagnostics to
 *   a Firestore diagnostics collection for observability.
 *
 * RESPONSIBILITIES:
 *   - Wrap window.fetch with bounded retries on transient statuses
 *   - Immediately release unread response body streams on retries to free TCP sockets
 *   - Cancel retry delay loops instantly when AbortSignal triggers
 *   - Parse JSON/plain responses with grace on empty bodies
 *   - Persist request diagnostics to Firestore (opt-out-able)
 *   - Throw structured ApiError with HTTP status code for UI state mapping
 *     (Unauthorized 401, Forbidden 403, Partial failure)
 *
 * ARCHITECTURE ROLE:
 *   Shared HTTP resilience utility consumed by API client modules across the
 *   app so network hiccups degrade gracefully instead of hard-failing.
 *
 * KEY ELEMENTS:
 *   - robustFetch (exported generic async function)
 *   - fetchJson (exported JSON-parsing wrapper)
 *   - cancelResponseBody, abortableDelay (internal resilience helpers)
 *
 * DEPENDENCIES:
 *   - window.fetch, AbortSignal
 *   - firebase/firestore (doc, setDoc, serverTimestamp)
 *   - @/lib/firebase (db), @/lib/safeFirestore (setDoc)
 *   - @/lib/apiError (ApiError, useApiErrorStore)
 *
 * DATA FLOW:
 *   Input:
 *     url, fetch options, retry/backoff configuration
 *   Output:
 *     parsed response body, or rethrown error after retries exhausted;
 *     Firestore diagnostics doc on failure
 *
 * CHANGE NOTES:
 *   - Retries only 503 and 500 by default. 429 is returned immediately: it is
 *     the local /api/proxy limiter saying no, and each retry would consume
 *     another limiter token inside the same window and 429 again.
 *   - Status 500 is retried at most ONCE: upstream outages (e.g. ArcGIS
 *     "Service not started") are deterministic, so repeated 500 retries
 *     only add latency and console noise during municipal API downtime.
 *   - Unread retry response body streams are explicitly canceled via
 *     response.body?.cancel() to release underlying sockets back to pool.
 *   - Retry backoff delays check and listen to AbortSignal to abort instantly.
 *   - Random jitter added to exponential backoff to smooth traffic spikes.
 *   - Days 8-15: fetchJson throws ApiError with HTTP status; populates
 *     global apiErrorStore so ApiErrorBanner can render Unauthorized,
 *     Forbidden, Partial failure UI states.
 * ============================================================
 */
import { ApiError, useApiErrorStore } from './apiError';
import {
  isNonReplayableBody,
  isSafeIdempotentMethod,
  markManagedApiFetchInit,
  refreshIdTokenSingleFlight,
} from '@/utils/apiConfig';

export interface RobustFetchOptions extends RequestInit {
  onRetry?: () => void;
}
async function logFailedRequest(url: string, method: string, status: number, latency: number, errorMsg: string) {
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
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    console.warn('[DIAGNOSTICS] Failed to write diagnostics log over Firestore:', err);
  }
}

/**
 * Safely cancels the body stream of a Response object that will not be consumed,
 * releasing the underlying HTTP TCP connection back to the socket pool immediately.
 */
function cancelResponseBody(response: Response): void {
  try {
    if (response.body && typeof response.body.cancel === 'function' && !response.bodyUsed) {
      response.body.cancel().catch(() => {});
    }
  } catch {
    // Ignore stream cancellation failures on synthetic or non-standard Response objects
  }
}

/**
 * Waits for a given delay in milliseconds, or rejects immediately with an
 * AbortError if the provided AbortSignal is or becomes aborted during wait.
 */
function abortableDelay(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const error = signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
      return reject(error);
    }

    let timer: ReturnType<typeof setTimeout> | null = null;

    const onAbort = () => {
      if (timer !== null) clearTimeout(timer);
      const error = signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError');
      reject(error);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);
  });
}

export async function robustFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const MAX_RETRIES = 5;
  const RETRY_DELAY_MS = 2000;
  const startTime = performance.now();
  const method = options.method || 'GET';
  const signal = options.signal;
  let serverErrorRetries = 0;
  let authRetried = false;
  let currentOptions: RequestInit = options;

  for (let i = 0; i < MAX_RETRIES; i++) {
    if (signal?.aborted) {
      throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
    }

    try {
      const attemptOptions: RequestInit = { ...currentOptions };
      markManagedApiFetchInit(attemptOptions);
      const response = await fetch(url, attemptOptions);

      // One-shot single-flight 401 token refresh and immediate replay.
      // Never retry consumed/non-cloneable body streams, 403, or 429.
      if (response.status === 401 && !authRetried) {
        authRetried = true;
        if (!isNonReplayableBody(currentOptions.body) && !signal?.aborted) {
          const previousAuth = new Headers(currentOptions.headers).get('Authorization');
          const freshToken = await refreshIdTokenSingleFlight();
          const freshAuth = freshToken ? `Bearer ${freshToken}` : null;
          if (freshToken && freshAuth && freshAuth !== previousAuth) {
            cancelResponseBody(response);
            const retryHeaders = new Headers(currentOptions.headers);
            retryHeaders.set('Authorization', freshAuth);
            currentOptions = { ...currentOptions, headers: retryHeaders };
            i--;
            continue;
          }
        }
      }

      // Retry on 503 (Service Unavailable). Retry 500 at most once:
      // deterministic upstream failures (dead municipal services) must not
      // consume the full backoff ladder. 429 is NOT retried: it is the
      // server-side proxy rate limiter saying no, and every retry consumes
      // another limiter token inside the same window and 429s again.
      if (response.status === 503 || response.status === 500) {
        if (response.status === 500) serverErrorRetries++;
        const shouldRetry = response.status !== 500 || serverErrorRetries <= 1;
        if (shouldRetry && i < MAX_RETRIES - 1) {
          // Explicitly cancel unused response body stream to release TCP socket
          cancelResponseBody(response);

          // Exponential backoff with full jitter (0.5x - 1.0x factor)
          const baseDelay = RETRY_DELAY_MS * Math.pow(2, i);
          const delay = Math.floor(baseDelay * (0.5 + Math.random() * 0.5));
          console.warn(`Fetch to ${url} failed with status ${response.status}, retrying in ${delay}ms...`);

          await abortableDelay(delay, signal);
          continue;
        } else if (!shouldRetry || i >= MAX_RETRIES - 1) {
          const latency = performance.now() - startTime;
          logFailedRequest(url, method, response.status, latency, `Retries exhausted. Status: ${response.status}`);
        }
      }

      return response;
    } catch (error: unknown) {
      // Re-throw if error was caused by explicit signal abort
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw error;
      }

      if (i < MAX_RETRIES - 1) {
        const baseDelay = RETRY_DELAY_MS * Math.pow(2, i);
        const delay = Math.floor(baseDelay * (0.5 + Math.random() * 0.5));
        console.warn(`Fetch to ${url} failed, retrying in ${delay}ms...`, error);
        await abortableDelay(delay, signal);
        continue;
      }
      
      const latency = performance.now() - startTime;
      const errorMessage = error instanceof Error ? error.message : String(error);
      logFailedRequest(url, method, 0, latency, `Fetch error: ${errorMessage}`);
      throw error;
    }
  }

  // Final fallback attempt if we reached here
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
  }

  try {
    const fallbackOptions: RequestInit = { ...currentOptions };
    markManagedApiFetchInit(fallbackOptions);
    const response = await fetch(url, fallbackOptions);
    if (!response.ok) {
      const latency = performance.now() - startTime;
      logFailedRequest(url, method, response.status, latency, `Final fallback returned non-ok status: ${response.status}`);
    }
    return response;
  } catch (err: unknown) {
    const latency = performance.now() - startTime;
    const errorMessage = err instanceof Error ? err.message : String(err);
    logFailedRequest(url, method, 0, latency, `Final fallback failed: ${errorMessage}`);
    throw err;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchJson<T = any>(url: string, options: RobustFetchOptions = {}): Promise<T> {
    const { onRetry: customOnRetry, ...requestOptions } = options;
    const response = await robustFetch(url, requestOptions);
    const status = response.status;
    const setApiError = useApiErrorStore.getState().setApiError;

    const buildRetryHandler = (httpStatus: number): (() => void) | undefined => {
      if (httpStatus === 401 || httpStatus === 403) {
        return undefined;
      }
      if (customOnRetry) {
        return customOnRetry;
      }
      if (
        isSafeIdempotentMethod(requestOptions.method) &&
        !isNonReplayableBody(requestOptions.body) &&
        !requestOptions.signal?.aborted
      ) {
        return () => {
          const retryHeaders = new Headers(requestOptions.headers);
          retryHeaders.delete('Authorization');
          void fetchJson(url, { ...requestOptions, headers: retryHeaders }).catch(() => {});
        };
      }
      return undefined;
    };

    if (!response.ok) {
        const apiError = new ApiError(`HTTP ${status} from ${url}`, status);
        setApiError(apiError, buildRetryHandler(status));
        throw apiError;
    }

    const contentType = response.headers.get("content-type");
    const text = await response.text();
    // Allow geojson which often returns as application/geo+json
    if (!contentType || (!contentType.includes("application/json") && !contentType.includes("application/geo+json"))) {
        console.error(`Expected JSON but got ${contentType} from ${url}. Preview: ${text.substring(0, 500)}`);
        const apiError = new ApiError(`Expected JSON but got ${contentType} from ${url}`, status);
        setApiError(apiError, buildRetryHandler(status));
        throw apiError;
    }

    try {
        return JSON.parse(text);
    } catch (e) {
        console.error(`Failed to parse JSON from ${url}. Preview: ${text.substring(0, 500)}`, e);
        const apiError = new ApiError(`Failed to parse JSON from ${url}`, status);
        setApiError(apiError, buildRetryHandler(status));
        throw apiError;
    }
}
