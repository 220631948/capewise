/**
 * ============================================================
 * FILE: src/server/routes/contextFetchHelper.ts
 * PURPOSE:
 *   Shared bounded-timeout fetch wrapper and HTTP caching/unavailable-provenance
 *   response helpers for the public /api/context/* OSINT handlers
 *   (weather, air-quality, fires, seismic).
 *
 * RESPONSIBILITIES:
 *   - Enforce a configurable AbortSignal.timeout (default 10,000 ms) on upstream fetches
 *   - Classify thrown fetch errors into 'timeout' (TimeoutError / AbortError) vs 'upstream_error'
 *   - Emit Cache-Control: public, max-age=<ttl> only on healthy HTTP 200 responses
 *   - Emit HTTP 503 with Cache-Control: no-store and uniform unavailable provenance
 *     (status, reason, source, retrievedAt, safe error/message) on upstream failures
 *
 * ARCHITECTURE ROLE:
 *   Internal server helper shared by src/server/routes/contextRoutes.ts and
 *   src/server/connectors/openAqV3Connector.ts so all OSINT context routes
 *   enforce one resilience, caching, and provenance contract.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_CONTEXT_FETCH_TIMEOUT_MS
 *   - classifyFetchError()
 *   - fetchWithTimeout()
 *   - sendCachedJson()
 *   - sendContextUnavailable()
 *
 * DEPENDENCIES:
 *   - express (Response type)
 *   - ../http/sendSafeError.ts (safeErrorMessage)
 *
 * DATA FLOW:
 *   Input: upstream URL + fetch options, or Express Response + payload/failure metadata.
 *   Output: bounded fetch Response, cached HTTP 200 JSON, or no-store HTTP 503 JSON.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extracted to unify AbortSignal.timeout, Cache-Control: no-store,
 *     and structured unavailable provenance across weather, air-quality, fires,
 *     and seismic context routes.
 * ============================================================
 */

import type { Response as ExpressResponse } from 'express';
import { safeErrorMessage } from '../http/sendSafeError.ts';

export const DEFAULT_CONTEXT_FETCH_TIMEOUT_MS = 10_000;

export type ContextFetchFailureReason = 'timeout' | 'upstream_error';
export type ContextUnavailableReason = ContextFetchFailureReason | 'missing_api_key';

export interface BoundedFetchOptions extends Omit<RequestInit, 'signal'> {
  /** Timeout budget in milliseconds. Defaults to DEFAULT_CONTEXT_FETCH_TIMEOUT_MS (10,000 ms). */
  timeoutMs?: number;
  /** Optional caller-supplied AbortSignal combined with the timeout signal. */
  signal?: AbortSignal;
  /** Optional fetch implementation override for testing. */
  fetchImpl?: typeof fetch;
}

export interface ContextUnavailableProvenance {
  source: string;
  status: 'unavailable';
  reason: ContextUnavailableReason;
  retrievedAt: string;
  upstreamStatus?: number;
  note?: string;
}

export interface ContextUnavailableOptions {
  /** Upstream source attribution string (e.g. 'Open-Meteo', 'NASA EOSDIS FIRMS'). */
  source: string;
  /** Machine-readable failure classification. */
  reason: ContextUnavailableReason;
  /** Optional thrown error redacted via safeErrorMessage in production. */
  error?: unknown;
  /** Production-safe fallback message when error is omitted or redacted. */
  fallbackMessage: string;
  /** Optional upstream HTTP status code when the upstream returned non-OK. */
  upstreamStatus?: number;
  /** Optional provenance note (e.g. configuration guidance for missing API keys). */
  note?: string;
  /** Optional accumulated provider warnings. */
  warnings?: string[];
  /** Optional compatibility fields merged into the top-level JSON body (e.g. FeatureCollection). */
  extra?: Record<string, unknown>;
}

/**
 * Classifies a thrown fetch error into 'timeout' (TimeoutError or AbortError)
 * versus 'upstream_error'.
 */
export function classifyFetchError(err: unknown): ContextFetchFailureReason {
  if (err !== null && typeof err === 'object' && 'name' in err) {
    const name = (err as { name?: unknown }).name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      return 'timeout';
    }
  }
  return 'upstream_error';
}

/**
 * Wraps fetch with a bounded AbortSignal.timeout (default 10,000 ms).
 * If a caller signal is also provided, both signals are combined via AbortSignal.any.
 */
export async function fetchWithTimeout(
  url: string | URL,
  opts: BoundedFetchOptions = {},
): Promise<globalThis.Response> {
  const {
    timeoutMs = DEFAULT_CONTEXT_FETCH_TIMEOUT_MS,
    signal: callerSignal,
    fetchImpl = globalThis.fetch,
    ...requestInit
  } = opts;

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, timeoutSignal])
    : timeoutSignal;

  return fetchImpl(url, {
    ...requestInit,
    signal,
  });
}

/**
 * Sends a healthy HTTP 200 JSON response with public max-age caching.
 */
export function sendCachedJson(
  res: ExpressResponse,
  payload: unknown,
  ttlSeconds: number,
): ExpressResponse {
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', `public, max-age=${ttlSeconds}`);
  return res.status(200).json(payload);
}

/**
 * Sends an HTTP 503 unavailable response with Cache-Control: no-store and
 * uniform structured provenance. Never emits public cache headers or Tier-1 badges.
 */
export function sendContextUnavailable(
  res: ExpressResponse,
  opts: ContextUnavailableOptions,
): ExpressResponse {
  const retrievedAt = new Date().toISOString();
  const resolvedMessage =
    opts.error !== undefined
      ? safeErrorMessage(opts.error, { status: 503, message: opts.fallbackMessage })
      : opts.fallbackMessage;

  const provenance: ContextUnavailableProvenance = {
    source: opts.source,
    status: 'unavailable',
    reason: opts.reason,
    retrievedAt,
    ...(opts.upstreamStatus !== undefined ? { upstreamStatus: opts.upstreamStatus } : {}),
    ...(opts.note !== undefined ? { note: opts.note } : {}),
  };

  const body: Record<string, unknown> = {
    ...(opts.extra ?? {}),
    status: 'unavailable',
    reason: opts.reason,
    source: opts.source,
    retrievedAt,
    error: resolvedMessage,
    message: resolvedMessage,
    ...(opts.upstreamStatus !== undefined ? { upstreamStatus: opts.upstreamStatus } : {}),
    ...(opts.warnings !== undefined ? { warnings: opts.warnings } : {}),
    provenance,
  };

  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  return res.status(503).json(body);
}
