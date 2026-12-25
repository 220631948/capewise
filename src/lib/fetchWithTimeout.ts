/**
 * ============================================================
 * FILE: src/lib/fetchWithTimeout.ts
 * PURPOSE:
 *   Zero-dependency isomorphic fetch timeout utility shared across Express
 *   server routes, agent-core tools, domain services, utilities, pages, and
 *   React contexts. Centralizes AbortController and setTimeout lifecycle
 *   management so timers and parent AbortSignal listeners are always cleaned
 *   up in a single finally block.
 *
 * RESPONSIBILITIES:
 *   - Manage AbortController + setTimeout lifecycle around async operations
 *     via withTimeoutSignal().
 *   - Provide a thin fetchWithTimeout() wrapper supporting RequestInit
 *     options, injectable fetch implementations, and optional parent signals.
 *   - Forward parent AbortSignal cancellations without leaking event listeners.
 *   - Preserve AbortController.abort() semantics (AbortError) on timeout.
 *
 * ARCHITECTURE ROLE:
 *   Pure shared library primitive in src/lib/ with zero runtime dependencies.
 *   Safe to import from Node 24 server routes, framework-free src/agent-core/,
 *   shared services, and browser code without pulling in Zustand or Firebase.
 *
 * KEY ELEMENTS:
 *   - FetchLike (type)
 *   - WithTimeoutSignalOptions (interface)
 *   - FetchWithTimeoutOptions (interface)
 *   - withTimeoutSignal()
 *   - fetchWithTimeout()
 *
 * DEPENDENCIES:
 *   - None (uses standard Web/Node 24 AbortController, AbortSignal, fetch,
 *     setTimeout, and clearTimeout globals)
 *
 * DATA FLOW:
 *   Input:
 *     timeoutMs, async callback or fetch RequestInfo/URL + RequestInit options,
 *     optional injectable fetchImpl, optional caller AbortSignal.
 *   Output:
 *     Resolved callback return value or fetch Response; rejects with
 *     AbortError when the timeout elapses or the caller signal aborts.
 *
 * CHANGE NOTES:
 *   - Calls controller.abort() without a custom reason on timeout so callers
 *     checking error.name === 'AbortError' and signal.aborted preserve exact
 *     pre-existing AbortController behavior.
 *   - Always awaits the callback inside try/finally so timers and external
 *     abort listeners are cleared only after the async work settles.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly zero-dependency (no Firebase, Zustand, or
 *     Express imports) so src/agent-core/ and server routes can import it safely.
 *   - Do not switch the timeout trigger to AbortSignal.timeout(), which emits
 *     TimeoutError instead of AbortError and would break callers checking
 *     error.name === 'AbortError'.
 * ============================================================
 */

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface WithTimeoutSignalOptions {
  signal?: AbortSignal | null;
}

export interface FetchWithTimeoutOptions extends Omit<RequestInit, 'signal'> {
  timeoutMs: number;
  fetchImpl?: FetchLike;
  signal?: AbortSignal | null;
}

/**
 * Runs an async operation with a timeout-managed AbortSignal and guarantees
 * timer and parent-signal listener cleanup in a single finally block.
 */
export async function withTimeoutSignal<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
  options?: WithTimeoutSignalOptions,
): Promise<T> {
  const controller = new AbortController();
  const externalSignal = options?.signal ?? null;

  const forwardExternalAbort = () => {
    if (externalSignal && externalSignal.reason !== undefined) {
      controller.abort(externalSignal.reason);
    } else {
      controller.abort();
    }
  };

  if (externalSignal?.aborted) {
    forwardExternalAbort();
    return await fn(controller.signal);
  }

  let onExternalAbort: (() => void) | null = null;
  if (externalSignal) {
    onExternalAbort = forwardExternalAbort;
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Thin wrapper around withTimeoutSignal for single-attempt fetch calls where
 * the timeout covers the fetch() promise and clears immediately once resolved.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  options: FetchWithTimeoutOptions,
): Promise<Response> {
  const { timeoutMs, fetchImpl = globalThis.fetch, signal, ...init } = options;
  return withTimeoutSignal(
    timeoutMs,
    (timeoutSignal) => fetchImpl(input, { ...init, signal: timeoutSignal }),
    { signal },
  );
}
