/**
 * ============================================================
 * FILE: src/server/http/fetchWithTimeout.ts
 * PURPOSE:
 *   Shared server-side outbound HTTP helper that enforces explicit
 *   AbortSignal.timeout() budgets per upstream provider and maps
 *   timeout aborts into structured UpstreamTimeoutError instances.
 *
 * RESPONSIBILITIES:
 *   - Attach AbortSignal.timeout() to every outbound server fetch() call
 *   - Provide per-provider timeout budgets aligned with existing server routes
 *   - Compose caller-supplied AbortSignals via AbortSignal.any() when present
 *   - Map timeout aborts to structured UpstreamTimeoutError (HTTP 504)
 *
 * ARCHITECTURE ROLE:
 *   Centralized server HTTP transport wrapper consumed by server.ts and
 *   src/server/routes/* to eliminate unbounded 300-second socket stalls.
 *
 * KEY ELEMENTS:
 *   - UpstreamProvider, PROVIDER_TIMEOUT_MS
 *   - UpstreamTimeoutError, isUpstreamTimeoutError
 *   - FetchWithTimeoutOptions, fetchWithTimeout
 *
 * DEPENDENCIES:
 *   - Node.js global fetch and AbortSignal.timeout / AbortSignal.any
 *
 * DATA FLOW:
 *   Input: Request URL/RequestInfo + FetchWithTimeoutOptions (provider, timeoutMs, RequestInit)
 *   Output: Resolved Response or thrown UpstreamTimeoutError
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to centralize outbound fetch timeouts across server.ts and src/server/routes/.
 * ============================================================
 */

export type UpstreamProvider =
  | 'google_maps'
  | 'google_places'
  | 'google_routes'
  | 'google_tiles'
  | 'google_solar'
  | 'google_address_validation'
  | 'earth_engine'
  | 'open_meteo'
  | 'open_aq'
  | 'nasa_firms'
  | 'usgs_seismic'
  | 'wcg_arcgis'
  | 'default';

/**
 * Per-provider timeout budgets (milliseconds), aligned with existing bounded
 * routes such as geocodeRoutes.ts (8s) and csvEnrichmentService.ts.
 */
export const PROVIDER_TIMEOUT_MS: Readonly<Record<UpstreamProvider, number>> = {
  google_maps: 8_000,
  google_places: 8_000,
  google_routes: 10_000,
  google_tiles: 8_000,
  google_solar: 10_000,
  google_address_validation: 8_000,
  earth_engine: 10_000,
  open_meteo: 8_000,
  open_aq: 8_000,
  nasa_firms: 10_000,
  usgs_seismic: 10_000,
  wcg_arcgis: 10_000,
  default: 8_000,
};

export class UpstreamTimeoutError extends Error {
  public readonly code = 'UPSTREAM_TIMEOUT';
  public readonly status = 504;
  public readonly provider: string;
  public readonly timeoutMs: number;

  constructor(provider: string, timeoutMs: number, cause?: unknown) {
    super(`Upstream request to ${provider} timed out after ${timeoutMs}ms`);
    this.name = 'UpstreamTimeoutError';
    this.provider = provider;
    this.timeoutMs = timeoutMs;
    if (cause !== undefined) {
      (this as Error & { cause?: unknown }).cause = cause;
    }
  }
}

export function isUpstreamTimeoutError(err: unknown): err is UpstreamTimeoutError {
  return (
    err instanceof UpstreamTimeoutError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { code?: unknown }).code === 'UPSTREAM_TIMEOUT' &&
      (err as { name?: unknown }).name === 'UpstreamTimeoutError')
  );
}

export interface FetchWithTimeoutOptions extends RequestInit {
  /** Logical upstream provider name used to select a default timeout budget and tag errors. */
  provider?: UpstreamProvider | string;
  /** Explicit timeout budget in milliseconds. Overrides provider default when supplied. */
  timeoutMs?: number;
}

function resolveTimeoutMs(options?: FetchWithTimeoutOptions): { provider: string; timeoutMs: number } {
  const provider = options?.provider ?? 'default';
  if (typeof options?.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0) {
    return { provider, timeoutMs: options.timeoutMs };
  }
  const budget =
    provider in PROVIDER_TIMEOUT_MS
      ? PROVIDER_TIMEOUT_MS[provider as UpstreamProvider]
      : PROVIDER_TIMEOUT_MS.default;
  return { provider, timeoutMs: budget };
}

function isTimeoutAbortError(err: unknown, timeoutSignal: AbortSignal): boolean {
  if (timeoutSignal.aborted) {
    return true;
  }
  if (typeof err === 'object' && err !== null && 'name' in err) {
    const name = (err as { name?: unknown }).name;
    return name === 'TimeoutError';
  }
  return false;
}

/**
 * Executes an outbound HTTP request with an enforced AbortSignal.timeout() budget.
 * Maps timeout aborts to a structured UpstreamTimeoutError (status 504, code UPSTREAM_TIMEOUT).
 */
export async function fetchWithTimeout(
  input: string | URL | Request,
  options: FetchWithTimeoutOptions = {}
): Promise<Response> {
  const { provider, timeoutMs } = resolveTimeoutMs(options);
  const { provider: _provider, timeoutMs: _timeoutMs, signal: callerSignal, ...restInit } = options;

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal =
    callerSignal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : callerSignal ?? timeoutSignal;

  try {
    return await fetch(input, {
      ...restInit,
      signal: combinedSignal,
    });
  } catch (err: unknown) {
    if (isTimeoutAbortError(err, timeoutSignal)) {
      throw new UpstreamTimeoutError(provider, timeoutMs, err);
    }
    throw err;
  }
}
