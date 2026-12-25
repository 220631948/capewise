/**
 * ============================================================
 * FILE: src/lib/fetchWithTimeout.ts
 * PURPOSE:
 *   Zero-dependency isomorphic fetch timeout utility shared across
 *   Express server routes, agent-core tools, domain services, utilities,
 *   React contexts, and UI pages. Centralizes AbortController timer
 *   lifecycle and optional parent AbortSignal forwarding so every caller
 *   clears timers and event listeners in a single finally block.
 *
 * RESPONSIBILITIES:
 *   - Manage AbortController + setTimeout lifecycle for async callbacks
 *     spanning fetch and response body reading (withTimeoutSignal)
 *   - Provide a thin fetch wrapper for single-attempt requests whose
 *     timeout ends when fetch resolves (fetchWithTimeout)
 *   - Forward optional parent AbortSignal aborts without leaking listeners
 *   - Preserve standard AbortController.abort() AbortError semantics
 *
 * ARCHITECTURE ROLE:
 *   Foundational isomorphic HTTP utility in src/lib/. Consumed by
 *   src/server/, src/services/, src/agent-core/, src/utils/, src/contexts/,
 *   and src/pages/. Deliberately independent of robustFetch.ts, Zustand,
 *   and Firebase so it runs cleanly in Node 24 server/agent-core and browsers.
 *
 * KEY ELEMENTS:
 *   - TimeoutSignalOptions: optional parent AbortSignal configuration
 *   - FetchWithTimeoutOptions: RequestInit extended with timeoutMs and fetchImpl
 *   - withTimeoutSignal: executes async work with a managed AbortSignal
 *   - fetchWithTimeout: executes fetch (or injected fetchImpl) with timeout
 *
 * DEPENDENCIES:
 *   - None (uses standard ES2022 / DOM / Node 24 Web Fetch & AbortController globals)
 *
 * DATA FLOW:
 *   Input:
 *     timeoutMs, async callback or RequestInfo/URL + RequestInit options,
 *     optional fetchImpl and parent AbortSignal
 *   Output:
 *     Promise resolving to callback result or Response, or rejecting with
 *     AbortError on timeout / parent cancellation
 *
 * CHANGE NOTES:
 *   - Calls controller.abort() with no argument on timeout so Node and
 *     browser runtimes produce error.name === 'AbortError' (not TimeoutError).
 *   - Always clears timeout timers and removes parent abort listeners in finally.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly zero-dependency (never import Express,
 *     Firebase, Zustand, or robustFetch.ts) because src/agent-core/ imports it.
 *   - Do not replace controller.abort() with AbortSignal.timeout() without
 *     updating all callers that check error.name === 'AbortError'.
 * ============================================================
 */

export interface TimeoutSignalOptions {
  signal?: AbortSignal | null;
}

export interface FetchWithTimeoutOptions extends RequestInit {
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/**
 * Runs an async operation with a managed AbortSignal that aborts after
 * `timeoutMs` milliseconds (or immediately when an optional parent `signal`
 * aborts). Guarantees timer and abort-listener cleanup in `finally`.
 */
export async function withTimeoutSignal<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
  options?: TimeoutSignalOptions,
): Promise<T> {
  const controller = new AbortController();
  const parentSignal = options?.signal ?? undefined;
  let onParentAbort: (() => void) | undefined;

  const abortFromParent = () => {
    if (parentSignal && parentSignal.reason !== undefined) {
      controller.abort(parentSignal.reason);
    } else {
      controller.abort();
    }
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      abortFromParent();
    } else {
      onParentAbort = abortFromParent;
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timeoutId = controller.signal.aborted
    ? undefined
    : setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fn(controller.signal);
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
 * Thin wrapper over `withTimeoutSignal` for single-attempt fetch requests
 * whose timeout ends once `fetchImpl` settles.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  options: FetchWithTimeoutOptions,
): Promise<Response> {
  const { timeoutMs, fetchImpl = fetch, signal, ...requestInit } = options;
  return withTimeoutSignal(
    timeoutMs,
    (timeoutSignal) => fetchImpl(input, { ...requestInit, signal: timeoutSignal }),
    { signal },
  );
}
