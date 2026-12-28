/**
 * ============================================================
 * FILE: src/server/http/osintFetch.ts
 * PURPOSE:
 *   Shared timeout-enforcing and fallback-capable HTTP client wrapper for
 *   CapeWise OSINT providers, driven by `osintEgressManifest.ts`.
 *
 * RESPONSIBILITIES:
 *   - Enforce a per-request `AbortController` timeout on every upstream attempt
 *     using the manifest's `defaultTimeoutMs` (or explicit caller override).
 *   - Combine caller-supplied `AbortSignal` instances with the per-request
 *     timeout signal via `AbortSignal.any` without leaking timers.
 *   - Support ordered fallback targets (e.g. Overpass mirror, Planetary
 *     Computer STAC fallback) while aborting immediately on caller cancellation.
 *   - Return the resolved host and manifest-defined attribution alongside the
 *     HTTP `Response` so tools and routes attach license credits consistently.
 *
 * ARCHITECTURE ROLE:
 *   Framework-free HTTP helper shared by `src/agent-core/tools/*`,
 *   `src/server/routes/placesRoutes.ts`, and `server.ts`. Does not duplicate
 *   or alter SSRF validation or redirect blocking in `proxyCoordinator.ts`.
 *
 * KEY ELEMENTS:
 *   - OsintFetchTarget, FetchWithOsintPolicyOptions, OsintFetchResult
 *   - fetchWithOsintPolicy()
 *
 * DEPENDENCIES:
 *   - ./osintEgressManifest (extractOsintHost, getOsintEgressEntry)
 *
 * DATA FLOW:
 *   Input:  One or more OsintFetchTarget descriptors + FetchWithOsintPolicyOptions
 *   Output: OsintFetchResult { response, url, host, attribution, timeoutMs, attemptIndex }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to eliminate missing AbortController timeouts and
 *     duplicated fallback loops across OSINT tools and server routes.
 *
 * AI AGENT NOTES:
 *   - Always clear the timeout timer in `finally` to prevent open handle leaks.
 *   - Caller aborts must NOT trigger fallback to secondary hosts.
 * ============================================================
 */

import {
  extractOsintHost,
  getOsintEgressEntry,
} from './osintEgressManifest';

const FALLBACK_DEFAULT_TIMEOUT_MS = 15_000;

export interface OsintFetchTarget {
  url: string;
  init?: RequestInit;
  /** Optional host override for manifest lookup (e.g. relative `/api/...` route backed by a direct-server host). */
  host?: string;
  /** Optional per-target timeout budget in milliseconds. */
  timeoutMs?: number;
}

export interface FetchWithOsintPolicyOptions {
  fetcher?: typeof fetch;
  /** Optional caller AbortSignal combined with per-attempt timeout via AbortSignal.any. */
  signal?: AbortSignal;
  /** Optional default timeout override in milliseconds for all targets. */
  timeoutMs?: number;
  /**
   * Predicate controlling whether a received Response satisfies the caller
   * when fallback targets remain. Defaults to `(res) => res.ok`.
   */
  isAcceptableResponse?: (response: Response) => boolean;
}

export interface OsintFetchResult {
  response: Response;
  url: string;
  host: string;
  attribution: string;
  timeoutMs: number;
  attemptIndex: number;
}

function normalizeTargets(
  targets: string | OsintFetchTarget | readonly (string | OsintFetchTarget)[]
): OsintFetchTarget[] {
  const list = Array.isArray(targets) ? targets : [targets];
  return list.map((item) => (typeof item === 'string' ? { url: item } : item));
}

function createTimeoutError(host: string, timeoutMs: number): Error {
  const err = new Error(`OSINT request to ${host || 'upstream'} timed out after ${timeoutMs}ms`);
  err.name = 'TimeoutError';
  return err;
}

function normalizeAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  const err = new Error(
    typeof signal.reason === 'string' && signal.reason.trim()
      ? signal.reason
      : 'OSINT request aborted by caller'
  );
  err.name = 'AbortError';
  return err;
}

export async function fetchWithOsintPolicy(
  targets: string | OsintFetchTarget | readonly (string | OsintFetchTarget)[],
  options: FetchWithOsintPolicyOptions = {}
): Promise<OsintFetchResult> {
  const normalizedTargets = normalizeTargets(targets);
  if (normalizedTargets.length === 0) {
    throw new Error('fetchWithOsintPolicy requires at least one target');
  }

  const fetcher = options.fetcher ?? fetch;
  const isAcceptable = options.isAcceptableResponse ?? ((res: Response) => res.ok);
  let lastError: Error | undefined;

  for (let i = 0; i < normalizedTargets.length; i++) {
    const target = normalizedTargets[i];
    const isLastTarget = i === normalizedTargets.length - 1;
    const callerSignal = options.signal ?? target.init?.signal ?? undefined;

    if (callerSignal?.aborted) {
      throw normalizeAbortError(callerSignal);
    }

    const resolvedHost = extractOsintHost(target.host ?? target.url);
    const manifestEntry = getOsintEgressEntry(resolvedHost);
    const timeoutMs =
      target.timeoutMs ??
      options.timeoutMs ??
      manifestEntry?.defaultTimeoutMs ??
      FALLBACK_DEFAULT_TIMEOUT_MS;
    const attribution = manifestEntry?.attribution ?? '';

    const timeoutController = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort(createTimeoutError(resolvedHost, timeoutMs));
    }, timeoutMs);

    const combinedSignal = callerSignal
      ? AbortSignal.any([callerSignal, timeoutController.signal])
      : timeoutController.signal;

    try {
      const response = await fetcher(target.url, {
        ...target.init,
        signal: combinedSignal,
      });

      if (isLastTarget || isAcceptable(response)) {
        return {
          response,
          url: target.url,
          host: resolvedHost,
          attribution,
          timeoutMs,
          attemptIndex: i,
        };
      }

      lastError = new Error(
        `OSINT upstream HTTP ${response.status} from ${resolvedHost || target.url}`
      );
    } catch (err) {
      if (callerSignal?.aborted && !timedOut) {
        throw normalizeAbortError(callerSignal);
      }

      if (timedOut) {
        lastError = createTimeoutError(resolvedHost, timeoutMs);
      } else {
        lastError = err instanceof Error ? err : new Error(String(err));
      }

      if (isLastTarget) {
        throw lastError;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError ?? new Error('OSINT fetch failed across all configured targets');
}
