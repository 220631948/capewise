/**
 * ============================================================
 * FILE: src/lib/arcgisPayloadGuard.ts
 * PURPOSE:
 *   Shared ArcGIS REST payload validation and host failover helper.
 *   Detects ArcGIS HTTP-200 { error } responses (and proxy fallback error
 *   envelopes) and automatically fails over between primary and fallback
 *   CoCT GIS hosts on HTTP 5xx, timeouts, network errors, or ArcGIS errors.
 *
 * RESPONSIBILITIES:
 *   - Extract structured ArcGIS error details from parsed JSON payloads
 *   - Throw ArcGisPayloadError when an HTTP-200 response carries an { error } body
 *   - Execute JSON fetches across CoCT failover hosts with bounded timeouts
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript resilience utility shared by geospatial providers,
 *   openDataCatalogService, hpozLiveAdapter, cctOpenDataClient, src/lib/arcgis.ts,
 *   and server-side WCG cadastre hydration.
 *
 * KEY ELEMENTS:
 *   - ArcGisPayloadError
 *   - extractArcGisError(payload)
 *   - assertNoArcGisError(payload, upstreamUrl?)
 *   - fetchArcGisJsonWithFailover(url, options)
 *
 * DEPENDENCIES:
 *   - ../config/gisHostConfig (buildCoctFailoverUrls)
 *
 * DATA FLOW:
 *   Input:  Upstream ArcGIS URL or parsed JSON payload
 *   Output: Validated JSON payload with failover metadata, or ArcGisPayloadError
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to prevent ArcGIS HTTP-200 { error } responses from
 *     being mistaken for healthy or empty FeatureCollection payloads and to
 *     centralize CoCT primary-to-fallback host failover.
 *
 * AI AGENT NOTES:
 *   - Must remain zero external dependency (no react, maplibre, turf, express, firebase).
 * ============================================================
 */

import { buildCoctFailoverUrls } from '../config/gisHostConfig';

export interface ArcGisErrorDetail {
  code?: number | string;
  message: string;
  details?: string[];
}

export class ArcGisPayloadError extends Error {
  readonly code?: number | string;
  readonly details?: string[];
  readonly upstreamUrl?: string;
  readonly httpStatus?: number;

  constructor(
    message: string,
    options: {
      code?: number | string;
      details?: string[];
      upstreamUrl?: string;
      httpStatus?: number;
    } = {}
  ) {
    super(message);
    this.name = 'ArcGisPayloadError';
    this.code = options.code;
    this.details = options.details;
    this.upstreamUrl = options.upstreamUrl;
    this.httpStatus = options.httpStatus;
  }
}

/**
 * Inspects a parsed JSON payload from an ArcGIS REST endpoint or /api/proxy
 * and returns structured error info if the payload represents an error
 * (including HTTP-200 `{ error: { code, message } }` bodies).
 */
export function extractArcGisError(payload: unknown): ArcGisErrorDetail | null {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const rawError = record.error;

  if (rawError !== undefined && rawError !== null && rawError !== false) {
    if (typeof rawError === 'string') {
      const msg = rawError.trim() || 'ArcGIS upstream returned an error';
      return { message: msg };
    }
    if (typeof rawError === 'object') {
      const errObj = rawError as Record<string, unknown>;
      const code =
        typeof errObj.code === 'number' || typeof errObj.code === 'string'
          ? errObj.code
          : undefined;
      const details = Array.isArray(errObj.details)
        ? errObj.details.map((d) => String(d)).filter((d) => d.length > 0)
        : undefined;
      const message =
        typeof errObj.message === 'string' && errObj.message.trim().length > 0
          ? errObj.message.trim()
          : details && details.length > 0
            ? details.join('; ')
            : code !== undefined
              ? `ArcGIS error ${code}`
              : 'ArcGIS upstream returned an error';
      return { code, message, details };
    }
    return { message: String(rawError) };
  }

  if (record.fallback === true) {
    return {
      message: 'Upstream ArcGIS proxy returned fallback error state',
    };
  }

  return null;
}

/**
 * Throws ArcGisPayloadError if the parsed JSON payload contains an ArcGIS error.
 */
export function assertNoArcGisError(payload: unknown, upstreamUrl?: string): void {
  const err = extractArcGisError(payload);
  if (err) {
    const codeSuffix = err.code !== undefined ? ` (code ${err.code})` : '';
    throw new ArcGisPayloadError(`ArcGIS error${codeSuffix}: ${err.message}`, {
      code: err.code,
      details: err.details,
      upstreamUrl,
      httpStatus: 200,
    });
  }
}

export interface FetchArcGisFailoverOptions {
  fetchImpl?: typeof fetch;
  init?: RequestInit;
  timeoutMs?: number;
  useProxy?: boolean;
  proxyBaseUrl?: string;
}

export interface FetchArcGisFailoverResult<T> {
  data: T;
  resolvedUrl: string;
  usedFallback: boolean;
  attempts: number;
}

function buildEffectiveSignal(
  callerSignal?: AbortSignal | null,
  timeoutMs?: number
): AbortSignal | undefined {
  const timeoutSignal =
    timeoutMs && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? AbortSignal.timeout(timeoutMs)
      : undefined;

  if (callerSignal && timeoutSignal) {
    if (typeof AbortSignal.any === 'function') {
      return AbortSignal.any([callerSignal, timeoutSignal]);
    }
    return callerSignal;
  }
  return callerSignal ?? timeoutSignal;
}

function wrapProxyUrl(upstreamUrl: string, useProxy: boolean, proxyBaseUrl?: string): string {
  if (!useProxy) return upstreamUrl;
  const encoded = encodeURIComponent(upstreamUrl);
  if (proxyBaseUrl) {
    const trimmed = proxyBaseUrl.replace(/\/+$/, '');
    return `${trimmed}/api/proxy?url=${encoded}`;
  }
  return `/api/proxy?url=${encoded}`;
}

/**
 * Fetches JSON from an ArcGIS REST URL with automatic CoCT host failover
 * (citymaps.capetown.gov.za -> esapqa.capetown.gov.za) on HTTP 5xx, network
 * errors, timeouts, or HTTP-200 ArcGIS `{ error }` payloads.
 */
export async function fetchArcGisJsonWithFailover<T = unknown>(
  url: string,
  options: FetchArcGisFailoverOptions = {}
): Promise<FetchArcGisFailoverResult<T>> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetch is not available');
  }

  const candidates = buildCoctFailoverUrls(url);
  const useProxy = options.useProxy ?? false;
  const callerSignal = options.init?.signal;
  let lastError: unknown = null;

  for (let idx = 0; idx < candidates.length; idx++) {
    const candidateUrl = candidates[idx];
    const hasMoreCandidates = idx < candidates.length - 1;

    if (callerSignal?.aborted) {
      throw callerSignal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
    }

    const requestUrl = wrapProxyUrl(candidateUrl, useProxy, options.proxyBaseUrl);
    const signal = buildEffectiveSignal(callerSignal, options.timeoutMs);

    try {
      const response = await fetchImpl(requestUrl, {
        ...options.init,
        signal,
      });

      if (!response.ok) {
        const httpErr = new ArcGisPayloadError(
          `Upstream HTTP ${response.status}: ${response.statusText || 'Request failed'}`,
          { upstreamUrl: candidateUrl, httpStatus: response.status }
        );
        // Fail over on 5xx, 404 (missing path on primary), 408, or 429; otherwise fail fast on 4xx
        const shouldFailover =
          hasMoreCandidates &&
          (response.status >= 500 || response.status === 404 || response.status === 408);
        if (shouldFailover) {
          lastError = httpErr;
          continue;
        }
        throw httpErr;
      }

      const data = (await response.json()) as T;
      assertNoArcGisError(data, candidateUrl);

      return {
        data,
        resolvedUrl: candidateUrl,
        usedFallback: idx > 0,
        attempts: idx + 1,
      };
    } catch (err) {
      // Never swallow explicit caller cancellation
      if (callerSignal?.aborted) {
        throw err;
      }
      lastError = err;
      if (hasMoreCandidates) {
        continue;
      }
      throw err;
    }
  }

  throw lastError ?? new Error(`Failed to fetch ArcGIS payload from ${url}`);
}
