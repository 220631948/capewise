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
 *   - 2026-12-28: Replaced string/regex IP checks with node:net BlockList +
 *     IPv4-mapped IPv6 unwrapping, added DNS-pinned HTTPS/HTTP transport using
 *     { all: true } lookup, restricted methods to GET/POST/HEAD (HTTP 405),
 *     kept upstreamSignal attached across bounded Buffer body reads (HTTP 413),
 *     and switched upstream failures to HTTP 502/503/504 error responses.
 * ============================================================
 */

import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, isIPv4 } from 'node:net';
import { Readable } from 'node:stream';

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
export const PROXY_ALLOW_HEADER = 'GET, POST, HEAD';
export const DEFAULT_PROXY_MAX_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MiB

const RESERVED_IP_BLOCKLIST = new BlockList();

// RFC-reserved IPv4 CIDRs
RESERVED_IP_BLOCKLIST.addSubnet('0.0.0.0', 8, 'ipv4'); // RFC 1122 "This network" / unspecified
RESERVED_IP_BLOCKLIST.addSubnet('10.0.0.0', 8, 'ipv4'); // RFC 1918 private
RESERVED_IP_BLOCKLIST.addSubnet('100.64.0.0', 10, 'ipv4'); // RFC 6598 CGNAT / shared address space
RESERVED_IP_BLOCKLIST.addSubnet('127.0.0.0', 8, 'ipv4'); // RFC 1122 loopback
RESERVED_IP_BLOCKLIST.addSubnet('169.254.0.0', 16, 'ipv4'); // RFC 3927 link-local / cloud metadata
RESERVED_IP_BLOCKLIST.addSubnet('172.16.0.0', 12, 'ipv4'); // RFC 1918 private
RESERVED_IP_BLOCKLIST.addSubnet('192.0.0.0', 24, 'ipv4'); // RFC 6890 IETF protocol assignments
RESERVED_IP_BLOCKLIST.addSubnet('192.0.2.0', 24, 'ipv4'); // RFC 5737 TEST-NET-1
RESERVED_IP_BLOCKLIST.addSubnet('192.168.0.0', 16, 'ipv4'); // RFC 1918 private
RESERVED_IP_BLOCKLIST.addSubnet('198.18.0.0', 15, 'ipv4'); // RFC 2544 benchmarking
RESERVED_IP_BLOCKLIST.addSubnet('198.51.100.0', 24, 'ipv4'); // RFC 5737 TEST-NET-2
RESERVED_IP_BLOCKLIST.addSubnet('203.0.113.0', 24, 'ipv4'); // RFC 5737 TEST-NET-3
RESERVED_IP_BLOCKLIST.addSubnet('224.0.0.0', 4, 'ipv4'); // RFC 5771 multicast
RESERVED_IP_BLOCKLIST.addSubnet('240.0.0.0', 4, 'ipv4'); // RFC 1112 reserved + broadcast (255.255.255.255)

// RFC-reserved IPv6 CIDRs
RESERVED_IP_BLOCKLIST.addAddress('::', 'ipv6'); // RFC 4291 unspecified
RESERVED_IP_BLOCKLIST.addAddress('::1', 'ipv6'); // RFC 4291 loopback
RESERVED_IP_BLOCKLIST.addSubnet('100::', 64, 'ipv6'); // RFC 6666 discard-only
RESERVED_IP_BLOCKLIST.addSubnet('64:ff9b::', 96, 'ipv6'); // RFC 6052 NAT64 well-known prefix
RESERVED_IP_BLOCKLIST.addSubnet('64:ff9b:1::', 48, 'ipv6'); // RFC 8215 NAT64 local-use
RESERVED_IP_BLOCKLIST.addSubnet('2001::', 32, 'ipv6'); // RFC 4380 Teredo
RESERVED_IP_BLOCKLIST.addSubnet('2001:2::', 48, 'ipv6'); // RFC 5180 benchmarking
RESERVED_IP_BLOCKLIST.addSubnet('2001:db8::', 32, 'ipv6'); // RFC 3849 documentation
RESERVED_IP_BLOCKLIST.addSubnet('2002::', 16, 'ipv6'); // RFC 3056 6to4
RESERVED_IP_BLOCKLIST.addSubnet('fc00::', 7, 'ipv6'); // RFC 4193 Unique Local Addresses (fc00::/8 + fd00::/8)
RESERVED_IP_BLOCKLIST.addSubnet('fe80::', 10, 'ipv6'); // RFC 4291 link-local (fe80:: - febf::)
RESERVED_IP_BLOCKLIST.addSubnet('fec0::', 10, 'ipv6'); // RFC 3879 deprecated site-local
RESERVED_IP_BLOCKLIST.addSubnet('ff00::', 8, 'ipv6'); // RFC 4291 multicast

function expandIpv6ToGroups(ipv6: string): number[] | null {
  let addr = ipv6.toLowerCase();
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const ipv4Part = addr.slice(lastColon + 1);
    if (!isIPv4(ipv4Part)) return null;
    const octets = ipv4Part.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const parts = addr.split('::');
  if (parts.length > 2) return null;

  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const missing = 8 - (head.length + tail.length);
  if (parts.length === 1 ? missing !== 0 : missing < 1) return null;

  const full = [...head, ...Array<string>(missing).fill('0'), ...tail];
  const groups: number[] = [];
  for (const g of full) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(parseInt(g, 16));
  }
  return groups;
}

function unwrapIpv4MappedIpv6(address: string): string | null {
  const groups = expandIpv6ToGroups(address);
  if (!groups) return null;
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff
  ) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return `${a}.${b}.${c}.${d}`;
  }
  return null;
}

export function isPrivateIpAddress(address: string, _family?: number): boolean {
  const trimmed = address.trim();
  const zoneIdx = trimmed.indexOf('%');
  const normalized = zoneIdx === -1 ? trimmed : trimmed.slice(0, zoneIdx);
  const ipVersion = isIP(normalized);
  if (ipVersion === 0) {
    // Fail closed on malformed/unparseable IP strings.
    return true;
  }

  if (ipVersion === 4) {
    return RESERVED_IP_BLOCKLIST.check(normalized, 'ipv4');
  }

  // Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  // and check the embedded IPv4 address against the IPv4 BlockList.
  const mappedIpv4 = unwrapIpv4MappedIpv6(normalized);
  if (mappedIpv4) {
    return RESERVED_IP_BLOCKLIST.check(mappedIpv4, 'ipv4');
  }

  return RESERVED_IP_BLOCKLIST.check(normalized, 'ipv6');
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
      body: Buffer;
      isContentJson: boolean;
      jsonValid: boolean;
      isHead?: boolean;
    }
  | {
      kind: 'disallowed_content_type';
      mediaType: string;
      contentType: string;
    }
  | {
      kind: 'payload_too_large';
      maxBytes: number;
      actualBytes?: number;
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
      isTimeout?: boolean;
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

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (
  hostname: string,
  options?: { all?: boolean }
) => Promise<ResolvedAddress | ResolvedAddress[]>;
export type FetchFn = (input: string, init?: RequestInit) => Promise<globalThis.Response>;

export class PrivateIpBlockedError extends Error {
  readonly hostname: string;
  readonly ip: string;

  constructor(hostname: string, ip: string) {
    super(`Blocked private/reserved IP destination: ${hostname} -> ${ip}`);
    this.name = 'PrivateIpBlockedError';
    this.hostname = hostname;
    this.ip = ip;
  }
}

export const defaultDnsLookup: DnsLookupFn = (hostname) => dnsLookup(hostname, { all: true });

export async function resolveAndValidateHost(
  hostname: string,
  lookup: DnsLookupFn = defaultDnsLookup
): Promise<ResolvedAddress[]> {
  const raw = await lookup(hostname, { all: true });
  const records = Array.isArray(raw) ? raw : [raw];
  if (records.length === 0) {
    throw new Error(`DNS lookup returned no addresses for ${hostname}`);
  }
  for (const record of records) {
    if (!record || typeof record.address !== 'string' || isPrivateIpAddress(record.address, record.family)) {
      throw new PrivateIpBlockedError(hostname, record?.address ?? 'unknown');
    }
  }
  return records;
}

function normalizeRequestHeaders(
  headersInit: HeadersInit | undefined,
  defaultHost: string
): Record<string, string> {
  const out: Record<string, string> = {};
  if (headersInit) {
    const h = new Headers(headersInit);
    h.forEach((value, key) => {
      out[key] = value;
    });
  }
  const hasHost = Object.keys(out).some((k) => k.toLowerCase() === 'host');
  if (!hasHost) {
    out.host = defaultHost;
  }
  return out;
}

async function normalizeRequestBody(body: BodyInit | null | undefined): Promise<Buffer | null> {
  if (body === undefined || body === null) return null;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), 'utf8');
  throw new Error('Unsupported request body type for DNS-pinned transport');
}

export interface CreateDnsPinnedFetchOptions {
  lookup?: DnsLookupFn;
  /** Optional TLS options (e.g. ca/rejectUnauthorized for local HTTPS tests). */
  tlsOptions?: Pick<https.RequestOptions, 'ca' | 'rejectUnauthorized'>;
}

/**
 * DNS-pinned HTTP/HTTPS fetch implementation built on Node's `node:https` and
 * `node:http` modules (zero external dependencies, CJS/esbuild-safe).
 *
 * Resolves `hostname` once with `{ all: true }`, rejects the request if any
 * resolved IP is in `RESERVED_IP_BLOCKLIST`, and pins the socket `lookup` hook
 * to the validated address(es) while preserving TLS SNI (`servername`) and
 * certificate hostname verification.
 */
export function createDnsPinnedFetch(options: CreateDnsPinnedFetchOptions = {}): FetchFn {
  const lookup = options.lookup ?? defaultDnsLookup;
  const tlsOptions = options.tlsOptions;

  return async (input: string, init?: RequestInit): Promise<globalThis.Response> => {
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }

    const parsedUrl = new URL(input);
    const validatedAddresses = await resolveAndValidateHost(parsedUrl.hostname, lookup);

    if (signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }

    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = normalizeRequestHeaders(init?.headers, parsedUrl.host);
    const bodyBuffer = await normalizeRequestBody(init?.body);
    if (bodyBuffer && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
      headers['content-length'] = String(bodyBuffer.byteLength);
    }

    const pinnedLookup: http.RequestOptions['lookup'] = (
      _hostname,
      lookupOpts,
      callback
    ) => {
      const wantsAll =
        typeof lookupOpts === 'object' &&
        lookupOpts !== null &&
        Boolean((lookupOpts as { all?: boolean }).all);
      if (wantsAll) {
        (callback as (err: NodeJS.ErrnoException | null, addresses: ResolvedAddress[]) => void)(
          null,
          validatedAddresses
        );
        return;
      }
      const primary = validatedAddresses[0];
      callback(null, primary.address, primary.family);
    };

    const isHttps = parsedUrl.protocol === 'https:';
    const requestOptions: https.RequestOptions = {
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname,
      port: parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method,
      headers,
      agent: false,
      lookup: pinnedLookup,
      ...(isHttps
        ? {
            servername: parsedUrl.hostname,
            ...(tlsOptions ?? {}),
          }
        : {}),
    };

    return new Promise<globalThis.Response>((resolve, reject) => {
      let settled = false;
      const req = isHttps ? https.request(requestOptions) : http.request(requestOptions);

      const onAbort = () => {
        const abortErr = new DOMException('The operation was aborted.', 'AbortError');
        req.destroy(abortErr);
        if (!settled) {
          settled = true;
          reject(abortErr);
        }
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      req.on('error', (err) => {
        if (signal) signal.removeEventListener('abort', onAbort);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });

      req.on('response', (incoming) => {
        if (settled) {
          incoming.destroy();
          return;
        }
        settled = true;

        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(incoming.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) {
            for (const v of value) responseHeaders.append(key, v);
          } else {
            responseHeaders.set(key, value);
          }
        }

        const status = incoming.statusCode ?? 502;
        const statusText = incoming.statusMessage ?? '';
        const nullBodyStatus = status === 101 || status === 204 || status === 205 || status === 304;

        if (method === 'HEAD' || nullBodyStatus) {
          if (signal) signal.removeEventListener('abort', onAbort);
          incoming.resume();
          resolve(new globalThis.Response(null, { status, statusText, headers: responseHeaders }));
          return;
        }

        const onStreamAbort = () => {
          const abortErr = new DOMException('The operation was aborted.', 'AbortError');
          incoming.destroy(abortErr);
          req.destroy(abortErr);
        };

        if (signal) {
          signal.removeEventListener('abort', onAbort);
          if (signal.aborted) {
            onStreamAbort();
          } else {
            signal.addEventListener('abort', onStreamAbort, { once: true });
          }
        }

        const cleanupAbort = () => {
          if (signal) signal.removeEventListener('abort', onStreamAbort);
        };
        incoming.once('end', cleanupAbort);
        incoming.once('close', cleanupAbort);
        incoming.once('error', cleanupAbort);

        const webStream = Readable.toWeb(incoming) as ReadableStream<Uint8Array>;
        resolve(
          new globalThis.Response(webStream, {
            status,
            statusText,
            headers: responseHeaders,
          })
        );
      });

      if (bodyBuffer) {
        req.write(bodyBuffer);
      }
      req.end();
    });
  };
}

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
      res.status(502).json({
        error: `Upstream status ${outcome.status}`,
        features: [],
        fallback: true,
      });
      return;
    case 'unavailable':
      res.status(outcome.isTimeout ? 504 : 503).json({
        error: 'Upstream data unavailable',
        features: [],
        fallback: true,
      });
      return;
    case 'payload_too_large':
      res.status(413).json({
        error: `Upstream response exceeds maximum allowed size (${outcome.maxBytes} bytes)`,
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

      if (outcome.isHead) {
        if (outcome.isContentJson) {
          if (outcome.contentType) res.setHeader('content-type', outcome.contentType);
        } else {
          const mediaType = parseMediaType(outcome.contentType);
          if (ALLOWED_NON_JSON_MEDIA_TYPES.has(mediaType)) {
            res.setHeader('content-type', `${mediaType}; charset=utf-8`);
            res.setHeader('Content-Security-Policy', PROXY_SANDBOX_CSP);
            res.setHeader('Content-Disposition', 'attachment');
          }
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

function sendMethodNotAllowed(res: Response): void {
  res.setHeader('Allow', PROXY_ALLOW_HEADER);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(405).json({
    error: 'Method not allowed',
    features: [],
    fallback: true,
  });
}

async function readBoundedResponseBuffer(
  response: globalThis.Response,
  maxBytes: number,
  signal: AbortSignal
): Promise<{ ok: true; buffer: Buffer } | { ok: false; actualBytes: number }> {
  const body = response.body;
  if (!body) {
    return { ok: true, buffer: Buffer.alloc(0) };
  }

  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  if (signal.aborted) {
    onAbort();
    throw new DOMException('The operation was aborted.', 'AbortError');
  }
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {});
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        totalBytes += chunk.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, actualBytes: totalBytes };
        }
        chunks.push(chunk);
      }
    }
    if (signal.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    const buffer = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalBytes);
    return { ok: true, buffer };
  } finally {
    signal.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}

/**
 * Strips carriage returns and newlines from dynamic values before logging to
 * prevent log-forging / log-injection (CWE-117).
 */
export function sanitizeLogValue(value: unknown): string {
  return String(value).replace(/[\r\n]/g, ' ');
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
    fetchImpl,
    maxAttempts = 3,
    initialRetryDelayMs = 1000,
    attemptTimeoutMs = 10000,
    maxResponseBytes = DEFAULT_PROXY_MAX_RESPONSE_BYTES,
  } = options;

  const hasCustomFetch = Boolean(fetchImpl);
  const resolvedFetch: FetchFn = fetchImpl ?? createDnsPinnedFetch({ lookup });

  const executeUpstreamFetch = async (
    url: string,
    parsedUrl: URL,
    method: string,
    req: Request,
    upstreamSignal: AbortSignal
  ): Promise<ProxyFetchOutcome> => {
    const safeUrl = sanitizeLogValue(url);
    let attemptTimedOut = false;
    try {
      if (hasCustomFetch) {
        // When a custom fetchImpl is injected (e.g. unit tests), validate all
        // DNS addresses via lookup({ all: true }) before invoking fetchImpl.
        await resolveAndValidateHost(parsedUrl.hostname, lookup);
        if (upstreamSignal.aborted) return { kind: 'aborted' };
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
      let activeAttemptAbort: AbortController | undefined;
      let activeAbortListener: (() => void) | undefined;
      let responseTimeout: ReturnType<typeof setTimeout> | undefined;
      let delayMs = initialRetryDelayMs;

      const cleanupActiveAttempt = () => {
        if (responseTimeout) {
          clearTimeout(responseTimeout);
          responseTimeout = undefined;
        }
        if (activeAbortListener) {
          upstreamSignal.removeEventListener('abort', activeAbortListener);
          activeAbortListener = undefined;
        }
      };

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        attemptTimedOut = false;
        const attemptAbort = new AbortController();
        const abortFromUpstream = () => attemptAbort.abort();
        const timeout = setTimeout(() => {
          attemptTimedOut = true;
          attemptAbort.abort();
        }, attemptTimeoutMs);
        upstreamSignal.addEventListener('abort', abortFromUpstream, { once: true });
        try {
          response = await resolvedFetch(url, { ...fetchOptions, signal: attemptAbort.signal });

          if ((response.status === 503 || response.status === 502) && attempt < maxAttempts) {
            console.warn(
              `[PROXY] Upstream status ${response.status} for ${safeUrl}. Retrying attempt ${attempt}/${maxAttempts} in ${delayMs}ms...`
            );
            clearTimeout(timeout);
            upstreamSignal.removeEventListener('abort', abortFromUpstream);
            void response.body?.cancel?.().catch(() => {});
            await abortableDelay(delayMs, upstreamSignal);
            if (upstreamSignal.aborted) return { kind: 'aborted' };
            delayMs *= 2;
            continue;
          }

          // Keep both timeout and upstreamSignal abort listener attached across
          // the full response body stream; cleaned up in the finally block below.
          activeAttemptAbort = attemptAbort;
          activeAbortListener = abortFromUpstream;
          responseTimeout = timeout;
          break;
        } catch (fetchErr: unknown) {
          clearTimeout(timeout);
          upstreamSignal.removeEventListener('abort', abortFromUpstream);
          if (fetchErr instanceof PrivateIpBlockedError) {
            console.warn(
              `[PROXY] Blocked private IP destination: ${sanitizeLogValue(fetchErr.hostname)} -> ${sanitizeLogValue(fetchErr.ip)}`
            );
            return { kind: 'private_ip', hostname: fetchErr.hostname, ip: fetchErr.ip };
          }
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
            body: Buffer.alloc(0),
            isContentJson,
            jsonValid: true,
            isHead: true,
          };
        }

        // Early Content-Length rejection before reading any stream bytes.
        const contentLengthHeader = response.headers.get('content-length');
        if (contentLengthHeader !== null) {
          const parsedLength = Number(contentLengthHeader.trim());
          if (Number.isFinite(parsedLength) && parsedLength > maxResponseBytes) {
            void response.body?.cancel?.().catch(() => {});
            console.warn(
              `[PROXY] Rejected oversized upstream response (Content-Length: ${parsedLength} > ${maxResponseBytes}) for ${safeUrl}`
            );
            return {
              kind: 'payload_too_large',
              maxBytes: maxResponseBytes,
              actualBytes: parsedLength,
            };
          }
        }

        const bodyResult = await readBoundedResponseBuffer(
          response,
          maxResponseBytes,
          activeAttemptAbort.signal
        );
        if (bodyResult.ok === false) {
          console.warn(
            `[PROXY] Aborted oversized upstream stream (${bodyResult.actualBytes} > ${maxResponseBytes}) for ${safeUrl}`
          );
          return {
            kind: 'payload_too_large',
            maxBytes: maxResponseBytes,
            actualBytes: bodyResult.actualBytes,
          };
        }

        const bodyBuffer = bodyResult.buffer;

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
        cleanupActiveAttempt();
      }
    } catch (err: unknown) {
      if (err instanceof PrivateIpBlockedError) {
        console.warn(
          `[PROXY] Blocked private IP destination: ${sanitizeLogValue(err.hostname)} -> ${sanitizeLogValue(err.ip)}`
        );
        return { kind: 'private_ip', hostname: err.hostname, ip: err.ip };
      }
      if (upstreamSignal.aborted) return { kind: 'aborted' };
      const message = err instanceof Error ? err.message : String(err);
      console.warn('[PROXY_WARN] Upstream fetch unavailable:', sanitizeLogValue(message), safeUrl);
      return { kind: 'unavailable', detail: message, isTimeout: attemptTimedOut };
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
    const method = req.method.toUpperCase();
    if (!ALLOWED_PROXY_METHODS.has(method)) {
      sendMethodNotAllowed(res);
      return;
    }
    if (method !== 'GET') return next();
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
      sendMethodNotAllowed(res);
      return;
    }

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

    // Non-GET (e.g. POST): never cached or coalesced.
    const outcome = await executeUpstreamFetch(
      url,
      parsedUrl,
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
