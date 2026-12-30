/**
 * ============================================================
 * FILE: src/server/routes/cctCadastreProxyRoute.ts
 * PURPOSE:
 *   Hardened Express handler for the public /api/cct-cadastre proxy route.
 *   Restricts methods to GET/HEAD, validates and normalizes upstream paths
 *   strictly within the selected CCT_UPSTREAMS base prefix, blocks upstream
 *   HTTP redirects, enforces JSON-only responses, and sanitizes errors.
 *
 * RESPONSIBILITIES:
 *   - Validate ?upstream against the allowlisted CCT_UPSTREAMS map
 *   - Normalize candidate URLs with new URL(...) and reject dot-segment
 *     traversal, backslashes, protocol-relative/scheme overrides, and sibling
 *     path prefix escapes
 *   - Enforce JSON/GeoJSON format parameters and JSON-only upstream responses
 *   - Disable automatic redirect following (redirect: 'manual') and reject 3xx
 *   - Return sanitized generic JSON fallback responses on upstream failures
 *   - Cache validated UTF-8 JSON buffers in a byte-bounded LRU TTL cache
 *   - Coalesce concurrent identical GET/HEAD misses with per-waiter abort tracking
 *   - Serve cached and coalesced hits in preLimiterMiddleware before rate limiting
 *
 * ARCHITECTURE ROLE:
 *   Extracted from server.ts so the route can be unit- and integration-tested
 *   deterministically without bootstrapping Firebase/Firestore.
 *
 * KEY ELEMENTS:
 *   - CCT_UPSTREAMS: allowlisted CoCT & Western Cape GIS upstream bases
 *   - resolveCctCadastreTargetUrl(): URL validation & normalization helper
 *   - createCctCadastreProxyHandlers(): Express pre-limiter + post-limiter handler factory
 *   - createCctCadastreProxyHandler(): backward-compatible RequestHandler factory
 *
 * DEPENDENCIES:
 *   - express (NextFunction, Request, RequestHandler, Response)
 *   - ../http/proxyCoordinator.ts (ProxyLruCache, SingleFlightProxyCoordinator)
 *
 * DATA FLOW:
 *   Input: HTTP GET/HEAD /api/cct-cadastre[/*splat][?upstream=parcels|zoning|provincial&...]
 *   Output: Validated raw upstream JSON UTF-8 Buffer or sanitized JSON fallback { error, features: [], fallback: true }
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Extracted from server.ts and hardened against path traversal,
 *     open redirects, arbitrary HTTP methods, HTML/SVG reflection, and raw
 *     err.message disclosure.
 *   - 2026-12-25: Migrated timeout wrapper to native AbortSignal.timeout and
 *     constructed target URLs from the allowlisted upstream base with
 *     encodeURIComponent-encoded path segments to eliminate CodeQL
 *     js/request-forgery taint flow.
 *   - 2026-12-28: Reused ProxyLruCache and SingleFlightProxyCoordinator for
 *     5-minute bounded TTL caching, method-scoped single-flight coalescing,
 *     raw UTF-8 Buffer passthrough, Cache-Control headers, and pre-limiter bypass.
 *   - 2026-12-28: Replaced HTTP 200 error masking with 502/503/504 status codes
 *     and added POPIA-scrubbed Sentry telemetry on upstream failures.
 *
 * AI AGENT NOTES:
 *   - Never widen CCT_UPSTREAMS without explicit approval.
 *   - Never echo upstream Content-Type headers or raw non-JSON response bodies.
 *   - Never return raw err.message in client responses.
 * ============================================================
 */

import type { NextFunction, Request, RequestHandler, Response as ExpressResponse } from 'express';
import {
  DEFAULT_PROXY_CACHE_MAX_ENTRIES,
  DEFAULT_PROXY_CACHE_MAX_ENTRY_BYTES,
  DEFAULT_PROXY_CACHE_MAX_TOTAL_BYTES,
  DEFAULT_PROXY_CACHE_TTL_MS,
  ProxyLruCache,
  SingleFlightProxyCoordinator,
  type CachedProxyEntry,
  type LeaderTicket,
} from '../http/proxyCoordinator.ts';
import {
  captureServerException,
  captureServerMessage,
} from '../sentry.ts';

export const CCT_UPSTREAMS: Readonly<Record<string, string>> = Object.freeze({
  parcels:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
  zoning:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
  provincial: 'https://gis.westerncape.gov.za/server2/rest/services',
});

export const DEFAULT_CCT_CADASTRE_CACHE_CONTROL =
  'public, max-age=300, stale-while-revalidate=60';

const ALLOWED_METHODS = new Set(['GET', 'HEAD']);
const ALLOWED_FORMATS = new Set(['json', 'geojson', 'pjson']);
const DEFAULT_TIMEOUT_MS = 6000;
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
const FALLBACK_CACHE_CONTROL = 'no-store';

export type CctCadastreFetchOutcome =
  | {
      kind: 'ok_get';
      body: Buffer;
    }
  | {
      kind: 'ok_head';
    }
  | {
      kind: 'redirect';
      status: number;
    }
  | {
      kind: 'upstream_status';
      status: number;
    }
  | {
      kind: 'non_json';
      contentType: string;
    }
  | {
      kind: 'parse_error';
    }
  | {
      kind: 'timeout';
    }
  | {
      kind: 'unavailable';
    }
  | {
      kind: 'aborted';
    }
  | {
      kind: 'retry_through_limiter';
    };

export interface CctCadastreProxyDeps {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  cache?: ProxyLruCache;
  coordinator?: SingleFlightProxyCoordinator<CctCadastreFetchOutcome>;
  cacheControl?: string;
  captureException?: typeof captureServerException;
  captureMessage?: typeof captureServerMessage;
}

export interface CctCadastreProxyHandlers {
  preLimiterMiddleware: RequestHandler;
  proxyHandler: RequestHandler;
  cache: ProxyLruCache;
  coordinator: SingleFlightProxyCoordinator<CctCadastreFetchOutcome>;
}

export interface ResolveTargetResult {
  ok: boolean;
  targetUrl?: string;
  upstreamKey?: string;
  status?: number;
  error?: string;
}

function hasForbiddenPathSequence(rawPath: string): boolean {
  if (!rawPath) return false;

  // Reject raw backslashes, null bytes, fragments, or leading slashes (e.g. //evil.com).
  if (
    rawPath.includes('\\') ||
    rawPath.includes('\0') ||
    rawPath.includes('#') ||
    rawPath.startsWith('/') ||
    /%5c/i.test(rawPath) ||
    /%00/i.test(rawPath)
  ) {
    return true;
  }

  // Iteratively decode up to 2 passes to catch single- and double-encoded
  // dot-segments (%2e%2e, %252e%252e), backslashes (%5c), or leading slashes (%2f).
  let current = rawPath;
  for (let pass = 0; pass < 3; pass++) {
    if (
      current.includes('\\') ||
      current.includes('\0') ||
      current.startsWith('/') ||
      /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(current)
    ) {
      return true;
    }

    const segments = current.split('/');
    for (const seg of segments) {
      if (seg === '.' || seg === '..') {
        return true;
      }
    }

    if (pass < 2) {
      try {
        const decoded = decodeURIComponent(current);
        if (decoded === current) break;
        current = decoded;
      } catch {
        // Malformed percent-encoding is rejected.
        return true;
      }
    }
  }

  return false;
}

function isJsonMediaType(contentType: string): boolean {
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!mediaType) return false;
  if (mediaType === 'application/json' || mediaType === 'application/geo+json') {
    return true;
  }
  return mediaType.startsWith('application/') && mediaType.endsWith('+json');
}

export function resolveCctCadastreTargetUrl(
  reqUrl: string,
  upstreamParam: unknown
): ResolveTargetResult {
  if (upstreamParam !== undefined && typeof upstreamParam !== 'string') {
    return {
      ok: false,
      status: 400,
      error: 'Invalid upstream parameter. Use upstream=parcels|zoning|provincial.',
    };
  }

  const rawUpstream = typeof upstreamParam === 'string' ? upstreamParam : '';
  const upstreamKey = (rawUpstream || 'parcels').toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(CCT_UPSTREAMS, upstreamKey)) {
    return {
      ok: false,
      status: 400,
      error: 'Unknown upstream. Use upstream=parcels|zoning|provincial.',
    };
  }

  const upstreamBase = CCT_UPSTREAMS[upstreamKey];
  const parsedBase = new URL(upstreamBase);
  const basePathNormalized = parsedBase.pathname.replace(/\/+$/, '');

  const queryIndex = reqUrl.indexOf('?');
  const rawPathname = queryIndex === -1 ? reqUrl : reqUrl.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? '' : reqUrl.slice(queryIndex + 1);

  const relativeRawPath = rawPathname.replace(/^\/api\/cct-cadastre\/?/, '');
  if (hasForbiddenPathSequence(relativeRawPath)) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid cadastre proxy path.',
    };
  }

  const parsedTarget = new URL(upstreamBase);
  try {
    if (relativeRawPath) {
      const encodedSegments = relativeRawPath
        .split('/')
        .map((segment) => (segment ? encodeURIComponent(decodeURIComponent(segment)) : ''));
      parsedTarget.pathname = `${basePathNormalized}/${encodedSegments.join('/')}`;
    }
  } catch {
    return {
      ok: false,
      status: 400,
      error: 'Invalid cadastre proxy URL.',
    };
  }

  const targetPathNormalized = parsedTarget.pathname.replace(/\/+$/, '');
  const isExactBase = targetPathNormalized === basePathNormalized;
  const isChildOfBase = parsedTarget.pathname.startsWith(`${basePathNormalized}/`);

  if (parsedTarget.origin !== parsedBase.origin || (!isExactBase && !isChildOfBase)) {
    return {
      ok: false,
      status: 400,
      error: 'Requested path escapes allowed cadastre upstream prefix.',
    };
  }

  const searchParams = new URLSearchParams(rawQuery);
  searchParams.delete('upstream');

  const formatValues = searchParams.getAll('f');
  if (formatValues.length === 0) {
    searchParams.set('f', 'json');
  } else {
    for (const value of formatValues) {
      if (!ALLOWED_FORMATS.has(value.trim().toLowerCase())) {
        return {
          ok: false,
          status: 400,
          error: 'Unsupported format parameter. Use f=json or f=geojson.',
        };
      }
    }
  }

  parsedTarget.search = searchParams.toString();

  return {
    ok: true,
    targetUrl: parsedTarget.toString(),
    upstreamKey,
  };
}

interface CctCadastreLocals {
  cctCadastreLeaderTicket?: LeaderTicket<CctCadastreFetchOutcome>;
  cctCadastreTargetUrl?: string;
  cctCadastreUpstreamKey?: string;
  cctCadastreClientAbort?: AbortController;
}

function attachClientAbort(res: ExpressResponse): AbortController {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller;
}

function sendFallbackJson(res: ExpressResponse, status: number, error: string): void {
  res.setHeader('Cache-Control', FALLBACK_CACHE_CONTROL);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(status).json({
    error,
    features: [],
    fallback: true,
  });
}

function sendCachedHit(
  res: ExpressResponse,
  method: string,
  cached: CachedProxyEntry,
  defaultCacheControl: string
): void {
  res.setHeader('content-type', JSON_CONTENT_TYPE);
  res.setHeader('Cache-Control', cached.cacheControl ?? defaultCacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('x-capewise-cache', 'HIT');
  if (method === 'HEAD') {
    res.status(200).end();
    return;
  }
  res.status(200).send(cached.body);
}

function sendFetchOutcome(
  res: ExpressResponse,
  method: string,
  outcome: CctCadastreFetchOutcome,
  clientSignal: AbortSignal,
  cacheControl: string
): void {
  if (clientSignal.aborted || res.writableEnded) return;

  switch (outcome.kind) {
    case 'aborted':
    case 'retry_through_limiter':
      return;
    case 'redirect':
      sendFallbackJson(res, 400, 'Upstream redirect not followed');
      return;
    case 'upstream_status':
      sendFallbackJson(res, 502, `Upstream status ${outcome.status}`);
      return;
    case 'non_json':
      sendFallbackJson(res, 502, 'Expected JSON response from upstream service');
      return;
    case 'parse_error':
      sendFallbackJson(res, 502, 'JSON parse failure');
      return;
    case 'timeout':
      sendFallbackJson(res, 504, 'Timeout reaching CoCT MapServer');
      return;
    case 'unavailable':
      sendFallbackJson(res, 503, 'Upstream cadastre service unavailable');
      return;
    case 'ok_head':
      res.setHeader('content-type', JSON_CONTENT_TYPE);
      res.setHeader('Cache-Control', cacheControl);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('x-capewise-cache', 'MISS');
      res.status(200).end();
      return;
    case 'ok_get':
      res.setHeader('content-type', JSON_CONTENT_TYPE);
      res.setHeader('Cache-Control', cacheControl);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('x-capewise-cache', 'MISS');
      if (method === 'HEAD') {
        res.status(200).end();
        return;
      }
      res.status(200).send(outcome.body);
      return;
  }
}

export function createCctCadastreProxyHandlers(
  deps: CctCadastreProxyDeps = {}
): CctCadastreProxyHandlers {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cacheControl = deps.cacheControl ?? DEFAULT_CCT_CADASTRE_CACHE_CONTROL;
  const cache =
    deps.cache ??
    new ProxyLruCache({
      maxEntries: DEFAULT_PROXY_CACHE_MAX_ENTRIES,
      maxTotalBytes: DEFAULT_PROXY_CACHE_MAX_TOTAL_BYTES,
      maxEntryBytes: DEFAULT_PROXY_CACHE_MAX_ENTRY_BYTES,
      ttlMs: DEFAULT_PROXY_CACHE_TTL_MS,
    });
  const coordinator =
    deps.coordinator ??
    new SingleFlightProxyCoordinator<CctCadastreFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'retry_through_limiter' }
    );
  const captureException = deps.captureException ?? captureServerException;
  const captureMessage = deps.captureMessage ?? captureServerMessage;

  const reportException = (
    err: unknown,
    tags: Record<string, string>
  ): void => {
    try {
      captureException(err, { tags });
    } catch {
      // Telemetry must never break the proxy response path.
    }
  };

  const reportMessage = (
    message: string,
    tags: Record<string, string>
  ): void => {
    try {
      captureMessage(message, { level: 'warning', tags });
    } catch {
      // Telemetry must never break the proxy response path.
    }
  };

  const executeUpstreamFetch = async (
    targetUrl: string,
    upstreamKey: string,
    method: 'GET' | 'HEAD',
    upstreamSignal: AbortSignal
  ): Promise<CctCadastreFetchOutcome> => {
    if (upstreamSignal.aborted) {
      return { kind: 'aborted' };
    }

    console.log(`[CCT_CADASTRE_PROXY] Requesting: ${targetUrl}`);

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = AbortSignal.any([upstreamSignal, timeoutSignal]);

    try {
      const response = await fetchImpl(targetUrl, {
        method,
        headers: {
          Accept: 'application/json, application/geo+json',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        },
        redirect: 'manual',
        signal: combinedSignal,
      });

      if (upstreamSignal.aborted) {
        return { kind: 'aborted' };
      }

      if (response.status >= 300 && response.status < 400) {
        console.warn(
          `[CCT_CADASTRE_PROXY] Upstream redirect (${response.status}) for ${targetUrl} - not following`
        );
        return { kind: 'redirect', status: response.status };
      }

      const contentType = response.headers.get('content-type') || '';

      if (!response.ok) {
        reportMessage(
          `CCT cadastre upstream${method === 'HEAD' ? ' HEAD' : ''} returned status ${response.status}`,
          {
            route: '/api/cct-cadastre',
            upstream: upstreamKey,
            status: String(response.status),
          }
        );
        return { kind: 'upstream_status', status: response.status };
      }

      if (!isJsonMediaType(contentType)) {
        console.warn(
          `[CCT_CADASTRE_PROXY] Rejected non-JSON upstream Content-Type '${contentType}' for ${targetUrl}`
        );
        reportMessage(
          `CCT cadastre upstream${method === 'HEAD' ? ' HEAD' : ''} returned non-JSON content-type`,
          {
            route: '/api/cct-cadastre',
            upstream: upstreamKey,
            failureKind: 'non_json',
          }
        );
        return { kind: 'non_json', contentType };
      }

      if (method === 'HEAD') {
        return { kind: 'ok_head' };
      }

      const text = await response.text();
      try {
        JSON.parse(text);
      } catch (parseErr: unknown) {
        reportException(parseErr, {
          route: '/api/cct-cadastre',
          upstream: upstreamKey,
          failureKind: 'json_parse_error',
        });
        return { kind: 'parse_error' };
      }

      const bodyBuffer = Buffer.from(text, 'utf8');
      cache.set(targetUrl, {
        contentType: JSON_CONTENT_TYPE,
        body: bodyBuffer,
        cacheControl,
      });
      return { kind: 'ok_get', body: bodyBuffer };
    } catch (err: unknown) {
      if (upstreamSignal.aborted) {
        return { kind: 'aborted' };
      }
      const isAbort =
        timeoutSignal.aborted ||
        (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'));
      console.warn(
        '[CCT_CADASTRE_PROXY_WARN] Upstream CoCT server note:',
        err instanceof Error ? err.message : String(err)
      );
      reportException(err, {
        route: '/api/cct-cadastre',
        upstream: upstreamKey,
        failureKind: isAbort ? 'timeout' : 'network_error',
      });
      return isAbort ? { kind: 'timeout' } : { kind: 'unavailable' };
    }
  };

  // A cached GET/HEAD hit or coalesced waiter on a validated URL must not spend
  // a cctCadastreLimiter token: token spend belongs to shared upstream work,
  // while invalid requests still flow through the limiter before returning 400/405.
  const preLimiterMiddleware: RequestHandler = async (
    req: Request,
    res: ExpressResponse,
    next: NextFunction
  ) => {
    const method = req.method.toUpperCase();
    if (!ALLOWED_METHODS.has(method)) {
      next();
      return;
    }

    const upstreamParam = (req.query as Record<string, unknown>).upstream;
    const resolved = resolveCctCadastreTargetUrl(req.url, upstreamParam);
    if (!resolved.ok || !resolved.targetUrl) {
      next();
      return;
    }

    const targetUrl = resolved.targetUrl;
    const upstreamKey = resolved.upstreamKey ?? 'parcels';
    const cached = cache.get(targetUrl);
    if (cached) {
      sendCachedHit(res, method, cached, cacheControl);
      return;
    }

    const inFlightKey = `${method}:${targetUrl}`;
    const clientAbort = attachClientAbort(res);
    const reservation = coordinator.reserveOrJoin(inFlightKey, clientAbort.signal);

    if (reservation.role === 'aborted') {
      return;
    }

    if (reservation.role === 'waiter') {
      const outcome = await reservation.promise;
      if (outcome.kind === 'retry_through_limiter') {
        if (!clientAbort.signal.aborted && !res.writableEnded) {
          next();
        }
        return;
      }
      sendFetchOutcome(res, method, outcome, clientAbort.signal, cacheControl);
      return;
    }

    // Leader: store ticket for post-limiter handler and release waiters if
    // cctCadastreLimiter terminates the response (e.g. HTTP 429) before start().
    const locals = res.locals as CctCadastreLocals;
    locals.cctCadastreLeaderTicket = reservation.ticket;
    locals.cctCadastreTargetUrl = targetUrl;
    locals.cctCadastreUpstreamKey = upstreamKey;
    locals.cctCadastreClientAbort = clientAbort;

    const releaseIfUnstarted = () => {
      if (!reservation.ticket.started) {
        reservation.ticket.cancelBeforeStart();
      }
    };
    res.once('finish', releaseIfUnstarted);
    res.once('close', releaseIfUnstarted);

    next();
  };

  const proxyHandler: RequestHandler = async (req: Request, res: ExpressResponse) => {
    const method = req.method.toUpperCase();
    if (!ALLOWED_METHODS.has(method)) {
      res.setHeader('Allow', 'GET, HEAD');
      sendFallbackJson(res, 405, 'Method not allowed. Only GET and HEAD are supported.');
      return;
    }

    const locals = res.locals as CctCadastreLocals;
    let targetUrl = locals.cctCadastreTargetUrl;
    let upstreamKey = locals.cctCadastreUpstreamKey;
    if (!targetUrl) {
      const upstreamParam = (req.query as Record<string, unknown>).upstream;
      const resolved = resolveCctCadastreTargetUrl(req.url, upstreamParam);
      if (!resolved.ok || !resolved.targetUrl) {
        sendFallbackJson(
          res,
          resolved.status ?? 400,
          resolved.error ?? 'Invalid cadastre proxy request.'
        );
        return;
      }
      targetUrl = resolved.targetUrl;
      upstreamKey = resolved.upstreamKey ?? 'parcels';
    }

    const resolvedUpstreamKey = upstreamKey ?? 'parcels';
    const clientAbort = locals.cctCadastreClientAbort ?? attachClientAbort(res);
    let ticket = locals.cctCadastreLeaderTicket;

    if (!ticket) {
      const cached = cache.get(targetUrl);
      if (cached) {
        sendCachedHit(res, method, cached, cacheControl);
        return;
      }

      const inFlightKey = `${method}:${targetUrl}`;
      const reservation = coordinator.reserveOrJoin(inFlightKey, clientAbort.signal);
      if (reservation.role === 'aborted') {
        return;
      }
      if (reservation.role === 'waiter') {
        const outcome = await reservation.promise;
        sendFetchOutcome(res, method, outcome, clientAbort.signal, cacheControl);
        return;
      }
      ticket = reservation.ticket;
    }

    const fetchMethod = method as 'GET' | 'HEAD';
    const outcome = await ticket.start((upstreamSignal) =>
      executeUpstreamFetch(targetUrl, resolvedUpstreamKey, fetchMethod, upstreamSignal)
    );
    sendFetchOutcome(res, method, outcome, clientAbort.signal, cacheControl);
  };

  return {
    preLimiterMiddleware,
    proxyHandler,
    cache,
    coordinator,
  };
}

export function createCctCadastreProxyHandler(deps: CctCadastreProxyDeps = {}): RequestHandler {
  return createCctCadastreProxyHandlers(deps).proxyHandler;
}
