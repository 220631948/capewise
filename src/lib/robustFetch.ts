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
import type { ApiRequestOptions } from './apiClient';

/**
 * Safely cancels the body stream of a Response object that will not be consumed,
 * releasing the underlying HTTP TCP connection back to the socket pool immediately.
 */
export function cancelResponseBody(response: Response): void {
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
export function abortableDelay(ms: number, signal?: AbortSignal | null): Promise<void> {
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

export async function robustFetch(
  url: string,
  options: ApiRequestOptions = {},
): Promise<Response> {
  const { apiFetch } = await import('./apiClient');
  return apiFetch(url, {
    retryOn5xx: true,
    ...options,
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchJson<T = any>(
  url: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { apiJson } = await import('./apiClient');
  return apiJson<T>(url, {
    retryOn5xx: true,
    ...options,
  });
}
