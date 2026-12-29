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
 *   `/api/proxy` (`GET`, `POST`, `HEAD`) in `server.ts`. Zero external dependencies.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Enforced strict upstream Content-Type media-type allowlist
 *     (application/json, application/geo+json, text/plain, text/csv), rejected
 *     HTML/SVG/XML/other active types with HTTP 415 (or JSON fallback for JSON
 *     callers), and added sandbox CSP, X-Content-Type-Options: nosniff, and
 *     Content-Disposition: attachment headers on non-JSON responses.
 *   - 2026-12-28: Restricted methods to GET/POST/HEAD (HTTP 405 + Allow),
 *     replaced string/regex IP checks with node:net BlockList covering all
 *     RFC-reserved IPv4/IPv6 ranges + IPv4-mapped IPv6 unwrapping, resolved
 *     DNS with { all: true }, kept upstreamSignal abort listener attached
 *     through bounded single-buffer streaming body reads (HTTP 413 on cap
 *     exceeded), and skipped body buffering/JSON parsing for HEAD requests.
 * ============================================================
 */

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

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

export const ALLOWED_PROXY_METHODS: ReadonlySet<string> = new Set(['GET', 'POST', 'HEAD']);
export const ALLOWED_PROXY_METHODS_HEADER = 'GET, POST, HEAD';

const PRIVATE_IP_BLOCKLIST = new BlockList();
PRIVATE_IP_BLOCKLIST.addSubnet('0.0.0.0', 8, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('100.64.0.0', 10, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('169.254.0.0', 16, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('224.0.0.0', 4, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('240.0.0.0', 4, 'ipv4');
PRIVATE_IP_BLOCKLIST.addSubnet('::', 128, 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('::1', 128, 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('fc00::', 7, 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('fe80::', 10, 'ipv6');
PRIVATE_IP_BLOCKLIST.addSubnet('ff00::', 8, 'ipv6');

const IPV4_MAPPED_V6_BLOCKLIST = new BlockList();
IPV4_MAPPED_V6_BLOCKLIST.addSubnet('::ffff:0:0', 96, 'ipv6');

function unwrapIpv4MappedIpv6(address: string): string | null {
  const dottedMatch = address.match(/:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dottedMatch && isIP(dottedMatch[1]) === 4) {
    return dottedMatch[1];
  }

  const parts = address.split('::');
  if (parts.length > 2) return null;

  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0) return null;

  const groups = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (groups.length !== 8) return null;

  const hi = Number.parseInt(groups[6], 16);
  const lo = Number.parseInt(groups[7], 16);
  if (Number.isNaN(hi) || Number.isNaN(lo)) return null;

  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isPrivateIpAddress(address: string, _family?: number): boolean {
  const normalized = address.split('%', 1)[0].trim();
  const version = isIP(normalized);
  if (version === 0) {
    // Fail closed on unparseable IP strings.
    return true;
  }

  if (version === 4) {
    return PRIVATE_IP_BLOCKLIST.check(normalized, 'ipv4');
  }

  if (IPV4_MAPPED_V6_BLOCKLIST.check(normalized, 'ipv6')) {
    const mappedV4 = unwrapIpv4MappedIpv6(normalized);
    return mappedV4 ? PRIVATE_IP_BLOCKLIST.check(mappedV4, 'ipv4') : true;
  }

  return PRIVATE_IP_BLOCKLIST.check(normalized, 'ipv6');
}

export const ALLOWED_JSON_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'application/json',
  'application/geo+json',
]);

export const ALLOWED_NON_JSON_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'text/plain',
  'text/csv',
]);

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
      contentLength?: string;
      body: Buffer;
      isContentJson: boolean;
      jsonValid: boolean;
      isHead?: boolean;
    }
  | {
      kind: 'payload_too_large';
      maxBytes: number;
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

export interface DnsLookupRecord {
  address: string;
  family: number;
}

export type DnsLookupFn = (
  hostname: string,
  options?: { all: true }
) => Promise<DnsLookupRecord | DnsLookupRecord[]>;
export type FetchFn = (input: string, init?: RequestInit) => Promise<globalThis.Response>;

const defaultDnsLookup: DnsLookupFn = (hostname) => dnsLookup(hostname, { all: true });

export interface CreateProxyHandlersOptions {
  allowedDomains: ReadonlySet<string>;
  cache?: ProxyLruCache;
  coordinator?: SingleFlightProxyCoordinator<ProxyFetchOutcome>;
  lookup?: DnsLookupFn;
  fetchImpl?: FetchFn;
  maxAttempts?: number;
  initialRetryDelayMs?: number;
  attemptTimeoutMs?: number;
  maxResponseBytes?: number;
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

function sanitizeLogValue(value: string): string {
  return value.replace(/[\r\n]/g, '');
}

function sendProxyOutcome(
  req: Request,
  res: Response,
  url: string,
  outcome: ProxyFetchOutcome,
  clientSignal: AbortSignal
): void {
  if (clientSignal.aborted || res.writableEnded) return;

  const safeUrl = sanitizeLogValue(url);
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
    case 'unavailable':
      res.status(200).json({
        error: 'Upstream data unavailable',
        features: [],
        fallback: true,
      });
      return;
    case 'payload_too_large':
      res.status(413).json({
        error: `Upstream response exceeded maximum allowed size of ${outcome.maxBytes} bytes`,
        features: [],
        fallback: true,
      });
      return;
    case 'disallowed_content_type': {
      const label = outcome.mediaType || 'unknown';
      res.setHeader('Content-Security-Policy', PROXY_SANDBOX_CSP);
      console.warn(`[PROXY] Rejected disallowed upstream Content-Type (${label}) for ${safeUrl}`);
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

      if (outcome.isHead) {
        if (outcome.contentLength) res.setHeader('content-length', outcome.contentLength);
        if (outcome.isContentJson) {
          if (outcome.contentType) res.setHeader('content-type', outcome.contentType);
          res.setHeader('x-capewise-cache', 'MISS');
        } else {
          const mediaType = parseMediaType(outcome.contentType);
          if (!ALLOWED_NON_JSON_MEDIA_TYPES.has(mediaType)) {
            res.setHeader('Content-Security-Policy', PROXY_SANDBOX_CSP);
            res.status(415).end();
            return;
          }
          res.setHeader('content-type', `${mediaType}; charset=utf-8`);
          res.setHeader('Content-Security-Policy', PROXY_SANDBOX_CSP);
          res.setHeader('Content-Disposition', 'attachment');
        }
        res.status(200).end();
        return;
      }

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
          `[PROXY] Expected JSON from upstream but got ${outcome.contentType} for ${safeUrl}. Returning fallback.`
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

type BoundedReadResult =
  | { ok: true; body: Buffer }
  | { ok: false; reason: 'too_large' | 'aborted' };

async function readBoundedResponseBody(
  response: globalThis.Response,
  maxBytes: number,
  signal: AbortSignal
): Promise<BoundedReadResult> {
  if (!response.body) {
    return { ok: true, body: Buffer.alloc(0) };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };

  if (signal.aborted) {
    onAbort();
    reader.releaseLock();
    return { ok: false, reason: 'aborted' };
  }

  signal.addEventListener('abort', onAbort, { once: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (signal.aborted) {
        void reader.cancel().catch(() => {});
        return { ok: false, reason: 'aborted' };
      }
      if (done) break;
      if (value && value.byteLength > 0) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          void reader.cancel().catch(() => {});
          return { ok: false, reason: 'too_large' };
        }
        chunks.push(value);
      }
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }

  const body =
    chunks.length === 0
      ? Buffer.alloc(0)
      : chunks.length === 1
        ? Buffer.from(chunks[0].buffer, chunks[0].byteOffset, chunks[0].byteLength)
        : Buffer.concat(chunks, totalBytes);
  return { ok: true, body };
}

export function createProxyHandlers(options: CreateProxyHandlersOptions): ProxyHandlers {
  const {
    allowedDomains,
    cache = new ProxyLruCache(),
    coordinator = new SingleFlightProxyCoordinator<ProxyFetchOutcome>(
      { kind: 'aborted' },
      { kind: 'retry_through_limiter' }
    ),
    lookup = defaultDnsLookup,
    fetchImpl = fetch,
    maxAttempts = 3,
    initialRetryDelayMs = 1000,
    attemptTimeoutMs = 10000,
    maxResponseBytes = DEFAULT_PROXY_CACHE_MAX_ENTRY_BYTES,
  } = options;

  const executeUpstreamFetch = async (
    url: string,
    parsedUrl: URL,
    method: string,
    req: Request,
    upstreamSignal: AbortSignal
  ): Promise<ProxyFetchOutcome> => {
    const safeUrl = sanitizeLogValue(url);
    try {
      const lookupResult = await lookup(parsedUrl.hostname, { all: true });
      if (upstreamSignal.aborted) return { kind: 'aborted' };

      const records = Array.isArray(lookupResult) ? lookupResult : [lookupResult];
      if (records.length === 0) {
        return {
          kind: 'unavailable',
          detail: `DNS lookup returned no addresses for ${parsedUrl.hostname}`,
        };
      }

      for (const record of records) {
        if (isPrivateIpAddress(record.address, record.family)) {
          console.warn(
            `[PROXY] Blocked private IP destination: ${parsedUrl.hostname} -> ${record.address}`
          );
          return { kind: 'private_ip', hostname: parsedUrl.hostname, ip: record.address };
        }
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
      let activeAttemptAbort: AbortController | undefined;
      let activeAbortListener: (() => void) | undefined;
      let delayMs = initialRetryDelayMs;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const attemptAbort = new AbortController();
        const abortAttempt = () => attemptAbort.abort();
        const timeout = setTimeout(abortAttempt, attemptTimeoutMs);
        upstreamSignal.addEventListener('abort', abortAttempt, { once: true });
        try {
          response = await fetchImpl(url, { ...fetchOptions, signal: attemptAbort.signal });

          if ((response.status === 503 || response.status === 502) && attempt < maxAttempts) {
            console.warn(
              `[PROXY] Upstream status ${response.status} for ${safeUrl}. Retrying attempt ${attempt}/${maxAttempts} in ${delayMs}ms...`
            );
            void response.body?.cancel?.().catch(() => {});
            clearTimeout(timeout);
            upstreamSignal.removeEventListener('abort', abortAttempt);
            await abortableDelay(delayMs, upstreamSignal);
            if (upstreamSignal.aborted) return { kind: 'aborted' };
            delayMs *= 2;
            continue;
          }
          responseTimeout = timeout;
          activeAttemptAbort = attemptAbort;
          activeAbortListener = abortAttempt;
          break;
        } catch (fetchErr: unknown) {
          clearTimeout(timeout);
          upstreamSignal.removeEventListener('abort', abortAttempt);
          if (upstreamSignal.aborted) return { kind: 'aborted' };
          if (attempt === maxAttempts) throw fetchErr;
          console.warn(
            `[PROXY] Fetch connection error for ${safeUrl}. Retrying attempt ${attempt}/${maxAttempts} in ${delayMs}ms...`
          );
          await abortableDelay(delayMs, upstreamSignal);
          if (upstreamSignal.aborted) return { kind: 'aborted' };
          delayMs *= 2;
        }
      }

      try {
        if (upstreamSignal.aborted || !response || !activeAttemptAbort) {
          void response?.body?.cancel?.().catch(() => {});
          return { kind: 'aborted' };
        }

        if (response.status >= 300 && response.status < 400) {
          void response.body?.cancel?.().catch(() => {});
          console.warn(`[PROXY] Upstream redirect (${response.status}) for ${safeUrl} - not following`);
          return { kind: 'redirect', status: response.status };
        }

        const responseContentType = response.headers.get('content-type') || '';
        const cacheControl = response.headers.get('cache-control') || undefined;
        const expires = response.headers.get('expires') || undefined;
        const contentLengthHeader = response.headers.get('content-length');

        if (!response.ok) {
          void response.body?.cancel?.().catch(() => {});
          console.warn(`[PROXY] Upstream status ${response.status} for ${safeUrl}`);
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
          void response.body?.cancel?.().catch(() => {});
          return {
            kind: 'disallowed_content_type',
            mediaType,
            contentType: responseContentType,
          };
        }

        if (method === 'HEAD') {
          void response.body?.cancel?.().catch(() => {});
          return {
            kind: 'ok',
            contentType: responseContentType,
            cacheControl,
            expires,
            contentLength: contentLengthHeader || undefined,
            body: Buffer.alloc(0),
            isContentJson,
            jsonValid: true,
            isHead: true,
          };
        }

        if (contentLengthHeader !== null) {
          const parsedLength = Number(contentLengthHeader.trim());
          if (Number.isFinite(parsedLength) && parsedLength > maxResponseBytes) {
            void response.body?.cancel?.().catch(() => {});
            console.warn(
              `[PROXY] Rejected oversized Content-Length (${parsedLength} > ${maxResponseBytes}) for ${safeUrl}`
            );
            return { kind: 'payload_too_large', maxBytes: maxResponseBytes };
          }
        }

        const readResult = await readBoundedResponseBody(
          response,
          maxResponseBytes,
          activeAttemptAbort.signal
        );

        if (readResult.ok === false) {
          if (readResult.reason === 'too_large') {
            console.warn(
              `[PROXY] Rejected oversized streamed response (> ${maxResponseBytes} bytes) for ${safeUrl}`
            );
            return { kind: 'payload_too_large', maxBytes: maxResponseBytes };
          }
          if (upstreamSignal.aborted) {
            return { kind: 'aborted' };
          }
          return { kind: 'unavailable', detail: 'Upstream response timed out' };
        }

        const bodyBuffer = readResult.body;

        if (isContentJson) {
          try {
            JSON.parse(bodyBuffer.toString('utf8'));
            if (method === 'GET') {
              cache.set(url, {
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
            console.warn(`[PROXY] Failed to parse JSON from ${safeUrl}. Returning fallback.`);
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
      } finally {
        if (responseTimeout) clearTimeout(responseTimeout);
        if (activeAbortListener) {
          upstreamSignal.removeEventListener('abort', activeAbortListener);
        }
      }
    } catch (err: unknown) {
      if (upstreamSignal.aborted) return { kind: 'aborted' };
      const message = err instanceof Error ? err.message : String(err);
      console.warn('[PROXY_WARN] Upstream fetch unavailable:', message, safeUrl);
      return { kind: 'unavailable', detail: message };
    }
  };

  interface ProxyLocals {
    proxyLeaderTicket?: LeaderTicket<ProxyFetchOutcome>;
    proxyParsedUrl?: URL;
    proxyUrl?: string;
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

    const cached = cache.get(url);
    if (cached) {
      sendCachedEntry(res, cached);
      return;
    }

    const validation = validateProxyTargetUrl(url, allowedDomains);
    if (!validation.ok) {
      // Let invalid URLs proceed through proxyLimiter and standard 403/400 handling.
      return next();
    }

    const clientAbort = attachClientAbort(res);
    const reservation = coordinator.reserveOrJoin(url, clientAbort.signal);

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
    locals.proxyClientAbort = clientAbort;

    res.once('finish', () => {
      if (!reservation.ticket.started) {
        reservation.ticket.cancelBeforeStart();
      }
    });

    next();
  };

  const proxyHandler: RequestHandler = async (req: Request, res: Response) => {
    const method = req.method.toUpperCase();
    if (!ALLOWED_PROXY_METHODS.has(method)) {
      res.setHeader('Allow', ALLOWED_PROXY_METHODS_HEADER);
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }

    const locals = res.locals as ProxyLocals;
    const url = locals.proxyUrl ?? extractProxyUrl(req);
    const safeUrl = url ? sanitizeLogValue(url) : '';
    console.log(`[PROXY] Requesting: ${safeUrl}`);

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
          console.warn('[PROXY_WARN] Upstream fetch unavailable: Invalid URL', safeUrl);
          res
            .status(200)
            .json({ error: 'Upstream data unavailable', features: [], fallback: true });
          return;
        }
        if (validation.status === 403) {
          console.warn(`[PROXY] Blocked URL: ${validation.error} (${safeUrl})`);
          res.status(403).json({ error: validation.error, features: [], fallback: true });
          return;
        }
        res.status(validation.status).json({ error: validation.error });
        return;
      }
      parsedUrl = validation.parsedUrl;
    }

    if (req.method === 'GET') {
      // Handle the rare case where a waiter fell through after a rate-limited leader.
      let ticket = locals.proxyLeaderTicket;
      if (!ticket) {
        const cached = cache.get(url);
        if (cached) {
          sendCachedEntry(res, cached);
          return;
        }
        const reservation = coordinator.reserveOrJoin(url, clientAbort.signal);
        if (reservation.role === 'aborted') return;
        if (reservation.role === 'waiter') {
          const outcome = await reservation.promise;
          sendProxyOutcome(req, res, url, outcome, clientAbort.signal);
          return;
        }
        ticket = reservation.ticket;
      }

      const outcome = await ticket.start((upstreamSignal) =>
        executeUpstreamFetch(url, parsedUrl, 'GET', req, upstreamSignal)
      );
      sendProxyOutcome(req, res, url, outcome, clientAbort.signal);
      return;
    }

    // Non-GET allowlisted methods (POST, HEAD): never cached or coalesced.
    const outcome = await executeUpstreamFetch(
      url,
      parsedUrl,
      method,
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
