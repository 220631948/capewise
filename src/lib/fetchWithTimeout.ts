/**
 * ============================================================
 * FILE: src/lib/fetchWithTimeout.ts
 * PURPOSE:
 *   Zero-dependency isomorphic fetch timeout utility providing a
 *   managed AbortSignal lifecycle with guaranteed timer and listener
 *   cleanup across Node 24 server routes, agent tools, services, and
 *   browser code.
 *
 * RESPONSIBILITIES:
 *   - Run async operations with a timeout-bounded AbortSignal
 *   - Forward optional parent AbortSignal cancellations without leaks
 *   - Provide a thin fetch wrapper supporting injectable fetchImpl
 *   - Always clear timers and remove abort listeners in finally
 *
 * ARCHITECTURE ROLE:
 *   Shared leaf utility under src/lib/ consumed by server routes,
 *   server services, agent-core tools, domain services, utilities,
 *   React pages, and React contexts.
 *
 * KEY ELEMENTS:
 *   - WithTimeoutSignalOptions
 *   - FetchWithTimeoutOptions
 *   - withTimeoutSignal
 *   - fetchWithTimeout
 *
 * DEPENDENCIES:
 *   - None (uses standard global AbortController, AbortSignal, setTimeout,
 *     clearTimeout, and fetch)
 *
 * DATA FLOW:
 *   Input:
 *     timeoutMs, async callback or fetch input/RequestInit, optional
 *     parent AbortSignal and injectable fetchImpl
 *   Output:
 *     Resolved callback result or fetch Response; rejects with AbortError
 *     when aborted by timeout or parent signal
 *
 * CHANGE NOTES:
 *   - Uses AbortController.abort() (not AbortSignal.timeout) so callers
 *     checking error.name === 'AbortError' and signal.aborted preserve
 *     exact existing timeout classification semantics.
 *   - Must remain zero-dependency (never import zustand, Firebase, or
 *     Express) so it runs safely in src/agent-core/, server.ts, and browser.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly isomorphic with zero runtime imports.
 *   - Always clean up both timeout timers and parent abort listeners in
 *     a single finally block.
 * ============================================================
 */

export interface WithTimeoutSignalOptions {
  /** Optional parent signal whose abort is forwarded to the internal controller. */
  signal?: AbortSignal | null;
}

export interface FetchWithTimeoutOptions extends RequestInit {
  /** Timeout duration in milliseconds before aborting the fetch request. */
  timeoutMs: number;
  /** Optional fetch implementation override (defaults to globalThis.fetch). */
  fetchImpl?: typeof fetch;
}

/**
 * Executes an async operation with a managed AbortSignal that aborts after
 * `timeoutMs` milliseconds (or when an optional parent `signal` aborts).
 * Guarantees timer and parent listener cleanup in `finally`.
 */
export async function withTimeoutSignal<T>(
  timeoutMs: number,
  operation: (signal: AbortSignal) => Promise<T>,
  options?: WithTimeoutSignalOptions,
): Promise<T> {
  const controller = new AbortController();
  const parentSignal = options?.signal ?? null;

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let onParentAbort: (() => void) | undefined;

  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason);
  } else {
    if (parentSignal) {
      onParentAbort = () => {
        controller.abort(parentSignal.reason);
      };
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
    timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  }

  try {
    return await operation(controller.signal);
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    if (parentSignal && onParentAbort) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }
}

/**
 * Thin wrapper around `withTimeoutSignal` for single-attempt `fetch` calls
 * where the timeout covers receiving the `Response` headers.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  options: FetchWithTimeoutOptions,
): Promise<Response> {
  const { timeoutMs, fetchImpl = globalThis.fetch, signal, ...requestInit } = options;
  return withTimeoutSignal(
    timeoutMs,
    (timeoutSignal) =>
      fetchImpl(input, {
        ...requestInit,
        signal: timeoutSignal,
      }),
    { signal },
  );
}
