/**
 * ============================================================
 * FILE: src/server/http/proxyCoordinator.ts
 * PURPOSE:
 *   Byte-bounded LRU cache and single-flight request coordinator for
 *   the `/api/proxy` Express route. Eliminates duplicate concurrent
 *   DNS lookups and upstream fetches on `GET` cache misses, tracks
 *   per-waiter abort lifecycles, and passes validated raw JSON UTF-8
 *   buffers directly via `res.send` without re-serialization.
 *
 * RESPONSIBILITIES:
 *   - ProxyLruCache: true LRU eviction with entry-count and total-byte caps
 *   - SingleFlightProxyCoordinator: coalesces concurrent validated GET misses
 *     with shared AbortController that cancels only when all waiters leave
 *   - validateProxyTargetUrl / isPrivateIpAddress: SSRF guardrails
 *   - createProxyHandlers: Express pre-limiter and post-limiter route handlers
 *
 * ARCHITECTURE ROLE:
 *   Extracted HTTP infrastructure module under `src/server/http/` wired into
 *   `app.all('/api/proxy', ...)` in `server.ts`. Zero external dependencies.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Enforced strict upstream Content-Type media-type allowlist
 *     (application/json, application/geo+json, text/plain, text/csv), rejected
 *     HTML/SVG/XML/other active types with HTTP 415 (or JSON fallback for JSON
 *     callers), and added sandbox CSP, X-Content-Type-Options: nosniff, and
 *     Content-Disposition: attachment headers on non-JSON responses.
 *   - 2026-12-28: Added allowlisted CoCT GIS host failover (preferring
 *     citymaps.capetown.gov.za over esapqa.capetown.gov.za for /agsext/rest/services)
 *     and bounded ArcGIS HTTP-200 { error } inspection returning HTTP 502 without
 *     populating ProxyLruCache.
 * ============================================================
 */

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { lookup as dnsLookup } from 'node:dns/promises';
import {
  COCT_GIS_FALLBACK_HOST,
  COCT_GIS_PRIMARY_HOST,
} from '../../config/cctOpenDataConfig.ts';

export interface CachedProxyEntry {
  contentType: string;
  body: Buffer;
  byteLength: number;
  expiresAt: number;
  cacheControl?: string;
  expires?: string;
}

export interface ProxyLruCacheOptions {
  maxEntries?: number;
  maxTotalBytes?: number;
  maxEntryBytes?: number;
  ttlMs?: number;
  now?: () => number;
}

export interface ProxyLruCacheSetInput {
  contentType: string;
  body: Buffer | string;
  cacheControl?: string;
  expires?: string;
  ttlMs?: number;
}

export const DEFAULT_PROXY_CACHE_MAX_ENTRIES = 300;
export const DEFAULT_PROXY_CACHE_MAX_TOTAL_BYTES = 64 * 1024 * 1024; // 64 MiB
export const DEFAULT_PROXY_CACHE_MAX_ENTRY_BYTES = 5 * 1024 * 1024; // 5 MiB
export const DEFAULT_PROXY_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export class ProxyLruCache {
  private readonly entries = new Map<string, CachedProxyEntry>();
  private totalBytes = 0;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly maxEntryBytes: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: ProxyLruCacheOptions = {}) {
    this.maxEntries = options.maxEntries ?? DEFAULT_PROXY_CACHE_MAX_ENTRIES;
    this.maxTotalBytes = options.maxTotalBytes ?? DEFAULT_PROXY_CACHE_MAX_TOTAL_BYTES;
    this.maxEntryBytes = options.maxEntryBytes ?? DEFAULT_PROXY_CACHE_MAX_ENTRY_BYTES;
    this.ttlMs = options.ttlMs ?? DEFAULT_PROXY_CACHE_TTL_MS;
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.entries.size;
  }

  get bytes(): number {
    return this.totalBytes;
  }

  get maxBytes(): number {
    return this.maxTotalBytes;
  }

  get entryByteCeiling(): number {
    return this.maxEntryBytes;
  }

  get(key: string): CachedProxyEntry | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;

    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      this.totalBytes -= entry.byteLength;
      return undefined;
    }

    // Refresh LRU recency by moving key to the most-recently-used tail.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  set(key: string, input: ProxyLruCacheSetInput): boolean {
    const buffer = Buffer.isBuffer(input.body)
      ? input.body
      : Buffer.from(input.body, 'utf8');
    const byteLength = buffer.byteLength;

    const existing = this.entries.get(key);
    if (existing) {
      this.entries.delete(key);
      this.totalBytes -= existing.byteLength;
    }

    if (
      this.maxEntries <= 0 ||
      byteLength > this.maxEntryBytes ||
      byteLength > this.maxTotalBytes
    ) {
      return false;
    }

    while (
      this.entries.size >= this.maxEntries ||
      this.totalBytes + byteLength > this.maxTotalBytes
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) {
        this.totalBytes -= oldest.byteLength;
      }
    }

    const entry: CachedProxyEntry = {
      contentType: input.contentType,
      body: buffer,
      byteLength,
      expiresAt: this.now() + (input.ttlMs ?? this.ttlMs),
      ...(input.cacheControl ? { cacheControl: input.cacheControl } : {}),
      ...(input.expires ? { expires: input.expires } : {}),
    };
    this.entries.set(key, entry);
    this.totalBytes += byteLength;
    return true;
  }

  delete(key: string): boolean {
    const existing = this.entries.get(key);
    if (!existing) return false;
    this.entries.delete(key);
    this.totalBytes -= existing.byteLength;
    return true;
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  keys(): IterableIterator<string> {
    return this.entries.keys();
  }
}

export type ProxyUrlValidationResult =
  | { ok: true; parsedUrl: URL }
  | { ok: false; status: 400 | 403; error: string; invalidSyntax?: boolean };

export function validateProxyTargetUrl(
  url: string | undefined,
  allowedDomains: ReadonlySet<string>
): ProxyUrlValidationResult {
  if (!url) {
    return { ok: false, status: 400, error: 'Missing url parameter' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return {
      ok: false,
      status: 400,
      error: 'Invalid URL',
      invalidSyntax: true,
    };
  }

  if (parsedUrl.protocol !== 'https:') {
    return {
      ok: false,
      status: 403,
      error: 'Only HTTPS URLs are allowed',
    };
  }

  if (!allowedDomains.has(parsedUrl.hostname)) {
    return {
      ok: false,
      status: 403,
      error: `Domain not allowlisted: ${parsedUrl.hostname}`,
    };
  }

  if (parsedUrl.username || parsedUrl.password) {
    return {
      ok: false,
      status: 403,
      error: 'Credentials in proxied URL forbidden',
    };
  }

  return { ok: true, parsedUrl };
}

export function isPrivateIpAddress(address: string, family: number): boolean {
  return (
    address.startsWith('10.') ||
    address.startsWith('192.168.') ||
    /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(address) ||
    address === '127.0.0.1' ||
    address === '::1' ||
    address.startsWith('169.254.') || // link-local
    address.startsWith('100.64.') || // CGNAT
    (family === 6 && address.startsWith('fc00:')) || // ULA
    (family === 6 && address.startsWith('fe80:')) // link-local IPv6
  );
}

export const ALLOWED_JSON_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'application/json',
  'application/geo+json',
]);

export const ALLOWED_NON_JSON_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'text/plain',
  'text/csv',
]);

export interface ProxyHostFailoverPolicy {
  readonly primaryHost: string;
  readonly fallbackHost: string;
  /** Only paths matching one of these prefixes trigger host rewrite/failover. */
  readonly pathPrefixes: readonly string[];
}

export const DEFAULT_COCT_FAILOVER_POLICY: ProxyHostFailoverPolicy = {
  primaryHost: COCT_GIS_PRIMARY_HOST,
  fallbackHost: COCT_GIS_FALLBACK_HOST,
  pathPrefixes: ['/agsext/rest/services'],
};

export const DEFAULT_ARCGIS_ERROR_HOSTS: ReadonlySet<string> = new Set([
  COCT_GIS_PRIMARY_HOST,
  COCT_GIS_FALLBACK_HOST,
  'services6.arcgis.com',
  'gis.westerncape.gov.za',
]);

export const DEFAULT_ARCGIS_ERROR_INSPECT_MAX_BYTES = 64 * 1024; // 64 KiB

export interface ArcGisErrorDetail {
  code?: number;
  message?: string;
  details?: unknown[];
}

export function extractArcGisErrorPayload(parsed: unknown): ArcGisErrorDetail | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const candidate = (parsed as Record<string, unknown>).error;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
  const errObj = candidate as Record<string, unknown>;
  const code = typeof errObj.code === 'number' ? errObj.code : undefined;
  const message = typeof errObj.message === 'string' ? errObj.message : undefined;
  const details = Array.isArray(errObj.details) ? errObj.details : undefined;
  return {
    ...(code !== undefined ? { code } : {}),
    ...(message !== undefined ? { message } : {}),
    ...(details !== undefined ? { details } : {}),
  };
}

export interface FailoverCandidate {
  url: string;
  parsedUrl: URL;
}

export function resolveFailoverCandidates(
  url: string,
  parsedUrl: URL,
  allowedDomains: ReadonlySet<string>,
  policies: readonly ProxyHostFailoverPolicy[]
): FailoverCandidate[] {
  const matchedPolicy = policies.find(
    (p) =>
      (parsedUrl.hostname === p.primaryHost || parsedUrl.hostname === p.fallbackHost) &&
      p.pathPrefixes.some((prefix) => parsedUrl.pathname.startsWith(prefix))
  );

  if (!matchedPolicy) {
    return [{ url, parsedUrl }];
  }

  const orderedHosts = [matchedPolicy.primaryHost, matchedPolicy.fallbackHost];
  const candidates: FailoverCandidate[] = [];
  const seenUrls = new Set<string>();

  for (const host of orderedHosts) {
    const candidateParsed = new URL(parsedUrl.toString());
    candidateParsed.hostname = host;
    const candidateUrl = candidateParsed.toString();
    if (seenUrls.has(candidateUrl)) continue;
    const validation = validateProxyTargetUrl(candidateUrl, allowedDomains);
    if (validation.ok) {
      seenUrls.add(candidateUrl);
      candidates.push({ url: candidateUrl, parsedUrl: validation.parsedUrl });
    }
  }

  return candidates.length > 0 ? candidates : [{ url, parsedUrl }];
}

const PROXY_SANDBOX_CSP = "default-src 'none'; sandbox";

export function parseMediaType(contentType: string | null | undefined): string {
  if (!contentType) return '';
  return contentType.split(';', 1)[0].trim().toLowerCase();
}

export type ProxyFetchOutcome =
  | {
      kind: 'ok';
      contentType: string;
      cacheControl?: string;
      expires?: string;
      body: Buffer;
      isContentJson: boolean;
      jsonValid: boolean;
    }
  | {
      kind: 'disallowed_content_type';
      mediaType: string;
      contentType: string;
    }
  | {
      kind: 'private_ip';
      hostname: string;
      ip: string;
    }
  | {
      kind: 'redirect';
      status: number;
    }
  | {
      kind: 'upstream_status';
      status: number;
      cacheControl?: string;
      expires?: string;
    }
  | {
      kind: 'arcgis_error';
      code?: number;
      message: string;
      arcgisError: ArcGisErrorDetail;
      upstreamHost: string;
    }
  | {
      kind: 'unavailable';
      detail: string;
    }
  | {
      kind: 'aborted';
    }
  | {
      kind: 'retry_through_limiter';
    };

export interface LeaderTicket<T> {
  readonly started: boolean;
  start: (executor: (upstreamSignal: AbortSignal) => Promise<T>) => Promise<T>;
  cancelBeforeStart: () => void;
}

export type ReserveOrJoinResult<T> =
  | { role: 'leader'; ticket: LeaderTicket<T>; promise: Promise<T> }
  | { role: 'waiter'; promise: Promise<T> }
  | { role: 'aborted' };

interface InFlightRecord<T> {
  upstreamAbort: AbortController;
  activeWaiters: number;
  started: boolean;
  settled: boolean;
  promise: Promise<T>;
  resolve: (value: T) => void;
}

export class SingleFlightProxyCoordinator<T = ProxyFetchOutcome> {
  private readonly inFlight = new Map<string, InFlightRecord<T>>();
  private readonly abortedOutcome: T;
  private readonly retryOutcome: T;

  constructor(abortedOutcome: T, retryOutcome: T) {
    this.abortedOutcome = abortedOutcome;
    this.retryOutcome = retryOutcome;
  }

  get inFlightCount(): number {
    return this.inFlight.size;
  }

  hasInFlight(key: string): boolean {
    return this.inFlight.has(key);
  }

  private attachWaiter(
    key: string,
    record: InFlightRecord<T>,
    waiterSignal: AbortSignal
  ): Promise<T> {
    return new Promise<T>((resolve) => {
      let detached = false;

      const onAbort = () => {
        if (detached) return;
        detached = true;
        record.activeWaiters = Math.max(0, record.activeWaiters - 1);
        if (record.activeWaiters === 0 && !record.settled) {
          record.upstreamAbort.abort();
          if (!record.started) {
            record.settled = true;
            if (this.inFlight.get(key) === record) {
              this.inFlight.delete(key);
            }
            record.resolve(this.abortedOutcome);
          }
        }
        resolve(this.abortedOutcome);
      };

      waiterSignal.addEventListener('abort', onAbort, { once: true });

      record.promise.then((value) => {
        waiterSignal.removeEventListener('abort', onAbort);
        if (!detached) {
          detached = true;
          resolve(value);
        }
      });
    });
  }

  reserveOrJoin(key: string, waiterSignal: AbortSignal): ReserveOrJoinResult<T> {
    if (waiterSignal.aborted) {
      return { role: 'aborted' };
    }

    const existing = this.inFlight.get(key);
    if (existing && !existing.settled) {
      existing.activeWaiters += 1;
      const promise = this.attachWaiter(key, existing, waiterSignal);
      return { role: 'waiter', promise };
    }

    let resolveRecord!: (value: T) => void;
    const sharedPromise = new Promise<T>((resolve) => {
      resolveRecord = resolve;
    });

    const record: InFlightRecord<T> = {
      upstreamAbort: new AbortController(),
      activeWaiters: 1,
      started: false,
      settled: false,
      promise: sharedPromise,
      resolve: resolveRecord,
    };

    this.inFlight.set(key, record);
    const waiterPromise = this.attachWaiter(key, record, waiterSignal);

    const ticket: LeaderTicket<T> = {
      get started() {
        return record.started;
      },
      start: (executor: (upstreamSignal: AbortSignal) => Promise<T>): Promise<T> => {
        if (record.started) {
          return waiterPromise;
        }
        record.started = true;

        if (record.upstreamAbort.signal.aborted || record.activeWaiters === 0) {
          if (!record.settled) {
            record.settled = true;
            if (this.inFlight.get(key) === record) {
              this.inFlight.delete(key);
            }
            record.resolve(this.abortedOutcome);
          }
          return waiterPromise;
        }

        let executionPromise: Promise<T>;
        try {
          executionPromise = Promise.resolve(executor(record.upstreamAbort.signal));
        } catch {
          if (!record.settled) {
            record.settled = true;
            if (this.inFlight.get(key) === record) {
              this.inFlight.delete(key);
            }
            record.resolve(this.abortedOutcome);
          }
          return waiterPromise;
        }

        void executionPromise.then(
          (result) => {
            if (!record.settled) {
              record.settled = true;
              if (this.inFlight.get(key) === record) {
                this.inFlight.delete(key);
              }
              record.resolve(result);
            }
          },
          () => {
            if (!record.settled) {
              record.settled = true;
              if (this.inFlight.get(key) === record) {
                this.inFlight.delete(key);
              }
              record.resolve(this.abortedOutcome);
            }
          }
        );

        return waiterPromise;
      },
      cancelBeforeStart: () => {
        if (record.started || record.settled) return;
        record.settled = true;
        if (this.inFlight.get(key) === record) {
          this.inFlight.delete(key);
        }
        record.resolve(this.retryOutcome);
      },
    };

    return { role: 'leader', ticket, promise: waiterPromise };
  }
}

export type DnsLookupFn = (hostname: string) => Promise<{ address: string; family: number }>;
export type FetchFn = (input: string, init?: RequestInit) => Promise<globalThis.Response>;

export interface CreateProxyHandlersOptions {
  allowedDomains: ReadonlySet<string>;
  cache?: ProxyLruCache;
  coordinator?: SingleFlightProxyCoordinator<ProxyFetchOutcome>;
  lookup?: DnsLookupFn;
  fetchImpl?: FetchFn;
  maxAttempts?: number;
  initialRetryDelayMs?: number;
  attemptTimeoutMs?: number;
  failoverPolicies?: readonly ProxyHostFailoverPolicy[];
  arcgisErrorHosts?: ReadonlySet<string>;
  maxArcgisErrorInspectBytes?: number;
}

export interface ProxyHandlers {
  cache: ProxyLruCache;
  coordinator: SingleFlightProxyCoordinator<ProxyFetchOutcome>;
  preLimiterMiddleware: RequestHandler;
  proxyHandler: RequestHandler;
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function sanitizeForLog(value: string): string {
  return value.replace(/[\r\n]/g, '');
}

function buildSafeProxyFetchUrl(
  parsedUrl: URL,
  allowedDomains: ReadonlySet<string>
): string | null {
  let trustedHost: string | undefined;
  for (const domain of allowedDomains) {
    if (domain === parsedUrl.hostname) {
      trustedHost = domain;
      break;
    }
  }
  if (!trustedHost) return null;

  const rawSegments = parsedUrl.pathname.split('/');
  const encodedSegments: string[] = [];
  for (const seg of rawSegments) {
    if (seg === '' || seg === '.') {
      encodedSegments.push(seg);
      continue;
    }
    if (seg === '..') {
      return null;
    }
    try {
      encodedSegments.push(encodeURIComponent(decodeURIComponent(seg)));
    } catch {
      encodedSegments.push(encodeURIComponent(seg));
    }
  }

  const safePath = encodedSegments.join('/') || '/';
  const portNum = parsedUrl.port ? Number.parseInt(parsedUrl.port, 10) : NaN;
  const safePort = Number.isInteger(portNum) && portNum > 0 && portNum <= 65535 ? `:${portNum}` : '';
  const query = parsedUrl.search.startsWith('?') ? parsedUrl.search.slice(1) : '';
  return query
    ? `https://${trustedHost}${safePort}${safePath}?${query}`
    : `https://${trustedHost}${safePort}${safePath}`;
}

function extractProxyUrl(req: Request): string | undefined {
  const queryUrl = req.query?.url;
  if (typeof queryUrl === 'string' && queryUrl.length > 0) return queryUrl;
  const body = req.body as Record<string, unknown> | undefined;
  if (body && typeof body.url === 'string' && body.url.length > 0) return body.url;
  return undefined;
}

function attachClientAbort(res: Response): AbortController {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });
  return controller;
}

function sendCachedEntry(res: Response, cached: CachedProxyEntry): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('content-type', cached.contentType);
  if (cached.cacheControl) res.setHeader('cache-control', cached.cacheControl);
  if (cached.expires) res.setHeader('expires', cached.expires);
  res.setHeader('x-capewise-cache', 'HIT');
  res.send(cached.body);
}

function requestPrefersJson(req: Request, url: string): boolean {
  const accept = req.headers.accept;
  const body = req.body as Record<string, unknown> | undefined;
  return Boolean(
    accept?.includes('application/json') ||
      accept === '*/*' ||
      url.includes('f=json') ||
      url.includes('f=pjson') ||
      url.includes('f=geojson') ||
      (body && typeof body === 'object' && (body.f === 'json' || body.f === 'geojson'))
  );
}

function sendProxyOutcome(
  req: Request,
  res: Response,
  url: string,
  outcome: ProxyFetchOutcome,
  clientSignal: AbortSignal
): void {
  if (clientSignal.aborted || res.writableEnded) return;

  res.setHeader('X-Content-Type-Options', 'nosniff');

  switch (outcome.kind) {
    case 'aborted':
      return;
    case 'private_ip':
      res.status(403).json({
        error: 'Private IP destinations are not allowed',
        features: [],
        fallback: true,
      });
      return;
    case 'redirect':
      res.status(400).json({
        error: 'Upstream redirect not followed',
        features: [],
        fallback: true,
      });
      return;
    case 'upstream_status':
      if (outcome.cacheControl) res.setHeader('cache-control', outcome.cacheControl);
      if (outcome.expires) res.setHeader('expires', outcome.expires);
      res.status(200).json({
        error: `Upstream status ${outcome.status}`,
        features: [],
        fallback: true,
      });
      return;
    case 'arcgis_error':
      res.status(502).json({
        error: outcome.message,
        ...(outcome.code !== undefined ? { code: outcome.code } : {}),
        arcgisError: outcome.arcgisError,
        upstreamHost: outcome.upstreamHost,
        features: [],
        fallback: true,
      });
      return;
    case 'unavailable':
      res.status(200).json({
        error: 'Upstream data unavailable',
        features: [],
        fallback: true,
      });
      return;
    case 'disallowed_content_type': {
      const label = outcome.mediaType || 'unknown';
      res.setHeader('Content-Security-Policy', PROXY_SANDBOX_CSP);
      console.warn(`[PROXY] Rejected disallowed upstream Content-Type (${label}) for ${url}`);
      const status = requestPrefersJson(req, url) ? 200 : 415;
      res.status(status).json({
        error: `Unsupported upstream Content-Type: ${label}`,
        features: [],
        fallback: true,
      });
      return;
    }
    case 'ok': {
      if (outcome.cacheControl) res.setHeader('cache-control', outcome.cacheControl);
      if (outcome.expires) res.setHeader('expires', outcome.expires);

      if (outcome.isContentJson) {
        if (outcome.jsonValid) {
          if (outcome.contentType) res.setHeader('content-type', outcome.contentType);
          res.setHeader('x-capewise-cache', 'MISS');
          res.send(outcome.body);
        } else {
          res.status(200).json({
            error: 'Failed to parse JSON response from upstream service.',
            features: [],
            fallback: true,
          });
        }
      } else if (requestPrefersJson(req, url)) {
        console.warn(
          `[PROXY] Expected JSON from upstream but got ${outcome.contentType} for ${url}. Returning fallback.`
        );
        res.status(200).json({
          error: `Expected JSON from upstream but got Content-Type: ${outcome.contentType}`,
          features: [],
          fallback: true,
        });
      } else {
        const mediaType = parseMediaType(outcome.contentType);
        if (!ALLOWED_NON_JSON_MEDIA_TYPES.has(mediaType)) {
          res.setHeader('Content-Security-Policy', PROXY_SANDBOX_CSP);
          res.status(415).json({
            error: `Unsupported upstream Content-Type: ${mediaType || 'unknown'}`,
            features: [],
            fallback: true,
          });
          return;
        }
        res.setHeader('content-type', `${mediaType}; charset=utf-8`);
        res.setHeader('Content-Security-Policy', PROXY_SANDBOX_CSP);
        res.setHeader('Content-Disposition', 'attachment');
        res.send(outcome.body);
      }
      return;
    }
    case 'retry_through_limiter':
      return;
  }
}

export function createProxyHandlers(options: CreateProxyHandlersOptions): ProxyHandlers {
  const {
    allowedDomains,
    cache = new ProxyLruCache(),
    coordinator = new SingleFlightProxyCoordinator<ProxyFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'retry_through_limiter' }
    ),
    lookup = dnsLookup,
    fetchImpl = fetch,
    maxAttempts = 3,
    initialRetryDelayMs = 1000,
    attemptTimeoutMs = 10000,
    failoverPolicies = [DEFAULT_COCT_FAILOVER_POLICY],
    arcgisErrorHosts = DEFAULT_ARCGIS_ERROR_HOSTS,
    maxArcgisErrorInspectBytes = DEFAULT_ARCGIS_ERROR_INSPECT_MAX_BYTES,
  } = options;

  const resolveCacheKey = (url: string, parsedUrl: URL): string => {
    const candidates = resolveFailoverCandidates(url, parsedUrl, allowedDomains, failoverPolicies);
    return candidates[0]?.url ?? url;
  };

  const executeSingleCandidateFetch = async (
    candidateParsedUrl: URL,
    cacheKey: string,
    method: string,
    req: Request,
    upstreamSignal: AbortSignal,
    candidateMaxAttempts: number
  ): Promise<ProxyFetchOutcome> => {
    const safeFetchUrl = buildSafeProxyFetchUrl(candidateParsedUrl, allowedDomains);
    if (!safeFetchUrl) {
      return { kind: 'unavailable', detail: 'Disallowed upstream target' };
    }
    const safeLogUrl = sanitizeForLog(safeFetchUrl);
    try {
      const { address, family } = await lookup(candidateParsedUrl.hostname);
      if (upstreamSignal.aborted) return { kind: 'aborted' };

      if (isPrivateIpAddress(address, family)) {
        console.warn(
          `[PROXY] Blocked private IP destination: ${sanitizeForLog(candidateParsedUrl.hostname)} -> ${address}`
        );
        return { kind: 'private_ip', hostname: candidateParsedUrl.hostname, ip: address };
      }

      const headers: Record<string, string> = {
        Accept: 'application/json, text/plain, */*',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      };

      const fetchOptions: RequestInit = {
        method,
        headers,
        // Do not follow redirects
        redirect: 'manual',
      };

      if (method === 'POST') {
        const contentType = req.headers['content-type'];
        if (contentType) {
          headers['Content-Type'] = contentType;
        }
        if (req.body) {
          if (contentType?.includes('application/x-www-form-urlencoded')) {
            if (typeof req.body === 'object') {
              const bodyParams = new URLSearchParams();
              for (const [k, v] of Object.entries(req.body as Record<string, unknown>)) {
                if (k !== 'url' && v !== undefined && v !== null) {
                  bodyParams.append(k, String(v));
                }
              }
              fetchOptions.body = bodyParams.toString();
            } else {
              fetchOptions.body = String(req.body);
            }
          } else if (contentType?.includes('application/json')) {
            const bodyCopy =
              typeof req.body === 'object'
                ? { ...(req.body as Record<string, unknown>) }
                : req.body;
            if (typeof bodyCopy === 'object' && bodyCopy !== null && 'url' in bodyCopy) {
              delete (bodyCopy as Record<string, unknown>).url;
            }
            fetchOptions.body = JSON.stringify(bodyCopy);
          } else {
            fetchOptions.body =
              typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
          }
        }
      }

      let response: globalThis.Response | undefined;
      let responseTimeout: ReturnType<typeof setTimeout> | undefined;
      let delayMs = initialRetryDelayMs;

      for (let attempt = 1; attempt <= candidateMaxAttempts; attempt++) {
        const attemptAbort = new AbortController();
        const abortAttempt = () => attemptAbort.abort();
        const timeout = setTimeout(abortAttempt, attemptTimeoutMs);
        upstreamSignal.addEventListener('abort', abortAttempt, { once: true });
        try {
          response = await fetchImpl(safeFetchUrl, { ...fetchOptions, signal: attemptAbort.signal });
          upstreamSignal.removeEventListener('abort', abortAttempt);

          if ((response.status === 503 || response.status === 502) && attempt < candidateMaxAttempts) {
            console.warn(
              `[PROXY] Upstream status ${response.status} for ${safeLogUrl}. Retrying attempt ${attempt}/${candidateMaxAttempts} in ${delayMs}ms...`
            );
            clearTimeout(timeout);
            await abortableDelay(delayMs, upstreamSignal);
            if (upstreamSignal.aborted) return { kind: 'aborted' };
            delayMs *= 2;
            continue;
          }
          responseTimeout = timeout;
          break;
        } catch (fetchErr: unknown) {
          clearTimeout(timeout);
          upstreamSignal.removeEventListener('abort', abortAttempt);
          if (upstreamSignal.aborted) return { kind: 'aborted' };
          if (attempt === candidateMaxAttempts) throw fetchErr;
          console.warn(
            `[PROXY] Fetch connection error for ${safeLogUrl}. Retrying attempt ${attempt}/${candidateMaxAttempts} in ${delayMs}ms...`
          );
          await abortableDelay(delayMs, upstreamSignal);
          if (upstreamSignal.aborted) return { kind: 'aborted' };
          delayMs *= 2;
        }
      }

      if (upstreamSignal.aborted || !response) {
        if (responseTimeout) clearTimeout(responseTimeout);
        return { kind: 'aborted' };
      }

      if (response.status >= 300 && response.status < 400) {
        if (responseTimeout) clearTimeout(responseTimeout);
        console.warn(`[PROXY] Upstream redirect (${response.status}) for ${safeLogUrl} - not following`);
        return { kind: 'redirect', status: response.status };
      }

      const responseContentType = response.headers.get('content-type') || '';
      const cacheControl = response.headers.get('cache-control') || undefined;
      const expires = response.headers.get('expires') || undefined;

      if (!response.ok) {
        if (responseTimeout) clearTimeout(responseTimeout);
        void response.body?.cancel?.().catch(() => {});
        console.warn(`[PROXY] Upstream status ${response.status} for ${safeLogUrl}`);
        return {
          kind: 'upstream_status',
          status: response.status,
          cacheControl,
          expires,
        };
      }

      const mediaType = parseMediaType(responseContentType);
      const isContentJson = ALLOWED_JSON_MEDIA_TYPES.has(mediaType);
      const isAllowedNonJson = ALLOWED_NON_JSON_MEDIA_TYPES.has(mediaType);

      if (!isContentJson && !isAllowedNonJson) {
        if (responseTimeout) clearTimeout(responseTimeout);
        void response.body?.cancel?.().catch(() => {});
        return {
          kind: 'disallowed_content_type',
          mediaType,
          contentType: responseContentType,
        };
      }

      let responseText: string;
      try {
        responseText = await response.text();
      } finally {
        if (responseTimeout) clearTimeout(responseTimeout);
      }

      const bodyBuffer = Buffer.from(responseText, 'utf8');

      if (isContentJson) {
        try {
          const parsedJson: unknown = JSON.parse(responseText);
          if (
            arcgisErrorHosts.has(candidateParsedUrl.hostname) &&
            bodyBuffer.byteLength <= maxArcgisErrorInspectBytes
          ) {
            const arcgisError = extractArcGisErrorPayload(parsedJson);
            if (arcgisError) {
              const errMsg = arcgisError.message
                ? `Upstream ArcGIS error (${arcgisError.code ?? 'unknown'}): ${arcgisError.message}`
                : `Upstream ArcGIS error (${arcgisError.code ?? 'unknown'}) from ${candidateParsedUrl.hostname}`;
              console.warn(`[PROXY] ${sanitizeForLog(errMsg)} for ${safeLogUrl}`);
              return {
                kind: 'arcgis_error',
                ...(arcgisError.code !== undefined ? { code: arcgisError.code } : {}),
                message: errMsg,
                arcgisError,
                upstreamHost: candidateParsedUrl.hostname,
              };
            }
          }

          if (method === 'GET') {
            cache.set(cacheKey, {
              contentType: responseContentType,
              body: bodyBuffer,
              cacheControl,
              expires,
            });
          }
          return {
            kind: 'ok',
            contentType: responseContentType,
            cacheControl,
            expires,
            body: bodyBuffer,
            isContentJson: true,
            jsonValid: true,
          };
        } catch {
          console.warn(`[PROXY] Failed to parse JSON from ${safeLogUrl}. Returning fallback.`);
          return {
            kind: 'ok',
            contentType: responseContentType,
            cacheControl,
            expires,
            body: bodyBuffer,
            isContentJson: true,
            jsonValid: false,
          };
        }
      }

      return {
        kind: 'ok',
        contentType: responseContentType,
        cacheControl,
        expires,
        body: bodyBuffer,
        isContentJson: false,
        jsonValid: false,
      };
    } catch (err: unknown) {
      if (upstreamSignal.aborted) return { kind: 'aborted' };
      const message = err instanceof Error ? err.message : String(err);
      console.warn('[PROXY_WARN] Upstream fetch unavailable:', sanitizeForLog(message), safeLogUrl);
      return { kind: 'unavailable', detail: message };
    }
  };

  const shouldFailoverOutcome = (outcome: ProxyFetchOutcome): boolean => {
    if (outcome.kind === 'arcgis_error' || outcome.kind === 'unavailable') {
      return true;
    }
    if (outcome.kind === 'upstream_status' && outcome.status >= 500) {
      return true;
    }
    return false;
  };

  const executeUpstreamFetch = async (
    url: string,
    parsedUrl: URL,
    cacheKey: string,
    method: string,
    req: Request,
    upstreamSignal: AbortSignal
  ): Promise<ProxyFetchOutcome> => {
    const candidates = resolveFailoverCandidates(url, parsedUrl, allowedDomains, failoverPolicies);
    let lastOutcome: ProxyFetchOutcome = { kind: 'unavailable', detail: 'No valid upstream candidates' };

    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      const hasFallback = i < candidates.length - 1;
      const candidateAttempts = hasFallback ? 1 : maxAttempts;

      const outcome = await executeSingleCandidateFetch(
        candidate.parsedUrl,
        cacheKey,
        method,
        req,
        upstreamSignal,
        candidateAttempts
      );

      if (outcome.kind === 'aborted' || !hasFallback || !shouldFailoverOutcome(outcome)) {
        return outcome;
      }

      lastOutcome = outcome;
      console.warn(
        `[PROXY] Failing over from ${candidate.parsedUrl.hostname} to ${candidates[i + 1].parsedUrl.hostname} after ${outcome.kind}`
      );
    }

    return lastOutcome;
  };

  interface ProxyLocals {
    proxyLeaderTicket?: LeaderTicket<ProxyFetchOutcome>;
    proxyParsedUrl?: URL;
    proxyUrl?: string;
    proxyCacheKey?: string;
    proxyClientAbort?: AbortController;
  }

  // A cached GET or a coalesced waiter on an already-validated GET URL must not
  // spend an extra proxyLimiter token: token spend belongs to shared upstream work.
  const preLimiterMiddleware: RequestHandler = async (
    req: Request,
    res: Response,
    next: NextFunction
  ) => {
    if (req.method !== 'GET') return next();
    const url = extractProxyUrl(req);
    if (!url) return next();

    const validation = validateProxyTargetUrl(url, allowedDomains);
    if (!validation.ok) {
      // Let invalid URLs proceed through proxyLimiter and standard 403/400 handling.
      return next();
    }

    const cacheKey = resolveCacheKey(url, validation.parsedUrl);
    const cached = cache.get(cacheKey);
    if (cached) {
      sendCachedEntry(res, cached);
      return;
    }

    const clientAbort = attachClientAbort(res);
    const reservation = coordinator.reserveOrJoin(cacheKey, clientAbort.signal);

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
      sendProxyOutcome(req, res, url, outcome, clientAbort.signal);
      return;
    }

    // Leader: store ticket for post-limiter handler and release waiters if
    // proxyLimiter terminates the response (e.g. HTTP 429) before start().
    const locals = res.locals as ProxyLocals;
    locals.proxyLeaderTicket = reservation.ticket;
    locals.proxyParsedUrl = validation.parsedUrl;
    locals.proxyUrl = url;
    locals.proxyCacheKey = cacheKey;
    locals.proxyClientAbort = clientAbort;

    res.once('finish', () => {
      if (!reservation.ticket.started) {
        reservation.ticket.cancelBeforeStart();
      }
    });

    next();
  };

  const proxyHandler: RequestHandler = async (req: Request, res: Response) => {
    const locals = res.locals as ProxyLocals;
    const url = locals.proxyUrl ?? extractProxyUrl(req);
    console.log(`[PROXY] Requesting: ${url}`);

    if (!url) {
      res.status(400).json({ error: 'Missing url parameter' });
      return;
    }

    const clientAbort = locals.proxyClientAbort ?? attachClientAbort(res);

    let parsedUrl = locals.proxyParsedUrl;
    if (!parsedUrl) {
      const validation = validateProxyTargetUrl(url, allowedDomains);
      if (validation.ok === false) {
        if (validation.invalidSyntax) {
          console.warn('[PROXY_WARN] Upstream fetch unavailable: Invalid URL', url);
          res
            .status(200)
            .json({ error: 'Upstream data unavailable', features: [], fallback: true });
          return;
        }
        if (validation.status === 403) {
          console.warn(`[PROXY] Blocked URL: ${validation.error} (${url})`);
          res.status(403).json({ error: validation.error, features: [], fallback: true });
          return;
        }
        res.status(validation.status).json({ error: validation.error });
        return;
      }
      parsedUrl = validation.parsedUrl;
    }

    const cacheKey = locals.proxyCacheKey ?? resolveCacheKey(url, parsedUrl);

    if (req.method === 'GET') {
      // Handle the rare case where a waiter fell through after a rate-limited leader.
      let ticket = locals.proxyLeaderTicket;
      if (!ticket) {
        const cached = cache.get(cacheKey);
        if (cached) {
          sendCachedEntry(res, cached);
          return;
        }
        const reservation = coordinator.reserveOrJoin(cacheKey, clientAbort.signal);
        if (reservation.role === 'aborted') return;
        if (reservation.role === 'waiter') {
          const outcome = await reservation.promise;
          sendProxyOutcome(req, res, url, outcome, clientAbort.signal);
          return;
        }
        ticket = reservation.ticket;
      }

      const outcome = await ticket.start((upstreamSignal) =>
        executeUpstreamFetch(url, parsedUrl, cacheKey, 'GET', req, upstreamSignal)
      );
      sendProxyOutcome(req, res, url, outcome, clientAbort.signal);
      return;
    }

    // Non-GET (e.g. POST): never cached or coalesced.
    const outcome = await executeUpstreamFetch(
      url,
      parsedUrl,
      cacheKey,
      req.method,
      req,
      clientAbort.signal
    );
    sendProxyOutcome(req, res, url, outcome, clientAbort.signal);
  };

  return {
    cache,
    coordinator,
    preLimiterMiddleware,
    proxyHandler,
  };
}
