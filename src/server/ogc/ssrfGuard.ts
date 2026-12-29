/**
 * ============================================================
 * FILE: src/server/ogc/ssrfGuard.ts
 * PURPOSE:
 *   SSRF validation and hardened fetch helper for server-side OGC
 *   capability inspection and tile/GeoJSON proxying. Blocks private
 *   IPv4/IPv6 ranges, DNS rebinding, non-HTTP schemes, embedded
 *   credentials, redirects to private hosts, and oversized responses.
 *
 * RESPONSIBILITIES:
 *   - Validate URL syntax, protocol (http/https), and hostnames
 *   - Classify private, loopback, link-local, CGNAT, ULA, multicast,
 *     and IPv4-mapped IPv6 addresses
 *   - Resolve all DNS A/AAAA records and reject if any record is private
 *   - Pin TCP/TLS connections to the validated public IP (eliminating DNS rebinding TOCTOU)
 *   - Follow redirects manually with full SSRF re-validation per hop
 *   - Enforce strict timeouts and streaming response byte caps
 *
 * ARCHITECTURE ROLE:
 *   Security boundary shared by POST /api/ogc/inspect and GET /api/ogc/proxy.
 *
 * KEY ELEMENTS:
 *   - isBlockedIpAddress, validateOgcTargetUrl, resolveAndValidateOgcHost
 *   - safeFetchWithSsrfGuard, readResponseBodyWithCap
 *
 * DEPENDENCIES:
 *   - node:dns/promises (lookup)
 *   - node:http / node:https (DNS-pinned transport)
 *   - node:net (isIP)
 *
 * DATA FLOW:
 *   Input: Untrusted external OGC service URL
 *   Output: Validated response Buffer/headers or typed SSRF/fetch error
 * ============================================================
 */

import { lookup as dnsLookup } from 'node:dns/promises';
import http, { type IncomingHttpHeaders } from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';

export interface DnsLookupAddress {
  address: string;
  family: number;
}

export type DnsLookupAllFn = (hostname: string) => Promise<DnsLookupAddress[]>;
export type FetchImplFn = (input: string, init?: RequestInit) => Promise<globalThis.Response>;

export type UrlValidationResult =
  | { ok: true; parsedUrl: URL }
  | { ok: false; status: 400 | 403; code: string; error: string };

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
];

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

function isBlockedIpv4(ip: string): boolean {
  const num = parseIpv4ToUint32(ip);
  if (num === null) return true;

  const first = (num >>> 24) & 0xff;
  const second = (num >>> 16) & 0xff;
  const third = (num >>> 8) & 0xff;

  // 0.0.0.0/8 ("this network")
  if (first === 0) return true;
  // 10.0.0.0/8 (RFC 1918)
  if (first === 10) return true;
  // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (first === 100 && second >= 64 && second <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (first === 127) return true;
  // 169.254.0.0/16 (link-local + cloud metadata 169.254.169.254)
  if (first === 169 && second === 254) return true;
  // 172.16.0.0/12 (RFC 1918)
  if (first === 172 && second >= 16 && second <= 31) return true;
  // 192.0.0.0/24 (IETF protocol assignments)
  if (first === 192 && second === 0 && third === 0) return true;
  // 192.0.2.0/24 (TEST-NET-1)
  if (first === 192 && second === 0 && third === 2) return true;
  // 192.168.0.0/16 (RFC 1918)
  if (first === 192 && second === 168) return true;
  // 198.18.0.0/15 (benchmarking)
  if (first === 198 && (second === 18 || second === 19)) return true;
  // 198.51.100.0/24 (TEST-NET-2)
  if (first === 198 && second === 51 && third === 100) return true;
  // 203.0.113.0/24 (TEST-NET-3)
  if (first === 203 && second === 0 && third === 113) return true;
  // 224.0.0.0/4 (multicast) & 240.0.0.0/4 (reserved/broadcast)
  if (first >= 224) return true;

  return false;
}

function expandIpv6Groups(ip: string): number[] | null {
  const withoutZone = ip.split('%')[0].toLowerCase();
  // Handle embedded IPv4 suffix (e.g. ::ffff:127.0.0.1)
  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const ipv4Part = normalized.slice(lastColon + 1);
    const ipv4Num = parseIpv4ToUint32(ipv4Part);
    if (ipv4Num === null) return null;
    const hi = ((ipv4Num >>> 16) & 0xffff).toString(16);
    const lo = (ipv4Num & 0xffff).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && missing < 0) return null;

  const fullParts =
    halves.length === 2
      ? [...left, ...Array<string>(missing).fill('0'), ...right]
      : left;

  if (fullParts.length !== 8) return null;
  const groups: number[] = [];
  for (const part of fullParts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

function isBlockedIpv6(ip: string): boolean {
  const groups = expandIpv6Groups(ip);
  if (!groups) return true;

  const isAllZero = groups.every((g) => g === 0);
  if (isAllZero) return true; // :: unspecified

  const isLoopback =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0 &&
    groups[7] === 1;
  if (isLoopback) return true; // ::1

  // IPv4-mapped IPv6 ::ffff:0:0/96 or IPv4-compatible ::/96
  const isIpv4Mapped =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    (groups[5] === 0xffff || groups[5] === 0x0000);
  if (isIpv4Mapped) {
    const a = (groups[6] >>> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >>> 8) & 0xff;
    const d = groups[7] & 0xff;
    return isBlockedIpv4(`${a}.${b}.${c}.${d}`);
  }

  // Unique local fc00::/7 (fc00:: - fdff::)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  // Site-local deprecated fec0::/10
  if ((groups[0] & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8
  if ((groups[0] & 0xff00) === 0xff00) return true;
  // Documentation 2001:db8::/32
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;
  // 6to4 2002::/16 embedding a private IPv4 address
  if (groups[0] === 0x2002) {
    const a = (groups[1] >>> 8) & 0xff;
    const b = groups[1] & 0xff;
    const c = (groups[2] >>> 8) & 0xff;
    const d = groups[2] & 0xff;
    if (isBlockedIpv4(`${a}.${b}.${c}.${d}`)) return true;
  }

  return false;
}

export function isBlockedIpAddress(rawAddress: string): boolean {
  const cleaned = rawAddress.trim().replace(/^\[|\]$/g, '');
  const family = isIP(cleaned);
  if (family === 4) return isBlockedIpv4(cleaned);
  if (family === 6) return isBlockedIpv6(cleaned);
  return true; // Fail closed on unparseable IP strings
}

function canonicalizePublicIpAddress(rawAddress: string): DnsLookupAddress | null {
  const cleaned = rawAddress.trim().replace(/^\[|\]$/g, '');
  const family = isIP(cleaned);
  if (family === 4) {
    const num = parseIpv4ToUint32(cleaned);
    if (num === null || isBlockedIpv4(cleaned)) return null;
    const canonical = `${(num >>> 24) & 0xff}.${(num >>> 16) & 0xff}.${(num >>> 8) & 0xff}.${num & 0xff}`;
    return { address: canonical, family: 4 };
  }
  if (family === 6) {
    const groups = expandIpv6Groups(cleaned);
    if (!groups || isBlockedIpv6(cleaned)) return null;
    const canonical = groups.map((g) => g.toString(16)).join(':');
    return { address: canonical, family: 6 };
  }
  return null;
}

export function validateOgcTargetUrl(rawUrl: string | undefined | null): UrlValidationResult {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return {
      ok: false,
      status: 400,
      code: 'MISSING_URL',
      error: 'Target URL is required',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl.trim());
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_URL',
      error: 'Invalid URL syntax',
    };
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_SCHEME',
      error: 'Only HTTP and HTTPS URLs are allowed',
    };
  }

  if (parsedUrl.username || parsedUrl.password) {
    return {
      ok: false,
      status: 403,
      code: 'CREDENTIALS_FORBIDDEN',
      error: 'Credentials in target URL are forbidden',
    };
  }

  const hostname = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!hostname) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_HOST',
      error: 'Target URL must include a hostname',
    };
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    return {
      ok: false,
      status: 403,
      code: 'PRIVATE_HOST_BLOCKED',
      error: 'Private or loopback destinations are not allowed',
    };
  }

  const ipFamily = isIP(hostname);
  if (ipFamily !== 0) {
    if (isBlockedIpAddress(hostname)) {
      return {
        ok: false,
        status: 403,
        code: 'PRIVATE_IP_BLOCKED',
        error: 'Private, loopback, or link-local IP destinations are not allowed',
      };
    }
  }

  return { ok: true, parsedUrl };
}

export const defaultLookupAll: DnsLookupAllFn = async (hostname: string) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({
    address: entry.address,
    family: entry.family,
  }));
};

export type DnsValidationResult =
  | { ok: true; addresses: DnsLookupAddress[] }
  | { ok: false; status: 403 | 502; code: string; error: string };

export async function resolveAndValidateOgcHost(
  hostname: string,
  lookupAll: DnsLookupAllFn = defaultLookupAll,
): Promise<DnsValidationResult> {
  const cleaned = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (isIP(cleaned) !== 0) {
    const canonical = canonicalizePublicIpAddress(cleaned);
    if (!canonical) {
      return {
        ok: false,
        status: 403,
        code: 'PRIVATE_IP_BLOCKED',
        error: 'Private, loopback, or link-local IP destinations are not allowed',
      };
    }
    return { ok: true, addresses: [canonical] };
  }

  let addresses: DnsLookupAddress[];
  try {
    addresses = await lookupAll(cleaned);
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'DNS_LOOKUP_FAILED',
      error: 'Unable to resolve upstream hostname',
    };
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    return {
      ok: false,
      status: 502,
      code: 'DNS_EMPTY',
      error: 'Upstream hostname did not resolve to any IP address',
    };
  }

  // Reject if ANY resolved A/AAAA record points to a private/loopback/link-local address
  // to prevent DNS rebinding / split-horizon bypasses.
  const canonicalAddresses: DnsLookupAddress[] = [];
  for (const record of addresses) {
    const canonical = canonicalizePublicIpAddress(record.address);
    if (!canonical) {
      return {
        ok: false,
        status: 403,
        code: 'PRIVATE_IP_BLOCKED',
        error: 'Upstream host resolved to a blocked private or loopback IP address',
      };
    }
    canonicalAddresses.push(canonical);
  }

  return { ok: true, addresses: canonicalAddresses };
}

export interface SafeFetchOptions {
  method?: 'GET' | 'HEAD';
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
  lookupAll?: DnsLookupAllFn;
  fetchImpl?: FetchImplFn;
}

export type SafeFetchResult =
  | {
      ok: true;
      url: string;
      status: number;
      contentType: string;
      cacheControl: string | null;
      expires: string | null;
      corsHeader: string | null;
      body: Buffer;
    }
  | {
      ok: false;
      status: 400 | 403 | 413 | 502 | 504;
      code: string;
      error: string;
      upstreamStatus?: number;
    };

export async function readResponseBodyWithCap(
  response: globalThis.Response,
  maxBytes: number,
): Promise<{ ok: true; body: Buffer } | { ok: false; code: 'RESPONSE_TOO_LARGE'; error: string }> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      void response.body?.cancel?.().catch(() => {});
      return {
        ok: false,
        code: 'RESPONSE_TOO_LARGE',
        error: `Upstream response exceeds maximum allowed size (${maxBytes} bytes)`,
      };
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            void reader.cancel().catch(() => {});
            return {
              ok: false,
              code: 'RESPONSE_TOO_LARGE',
              error: `Upstream response exceeds maximum allowed size (${maxBytes} bytes)`,
            };
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }

    return { ok: true, body: Buffer.concat(chunks, totalBytes) };
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > maxBytes) {
    return {
      ok: false,
      code: 'RESPONSE_TOO_LARGE',
      error: `Upstream response exceeds maximum allowed size (${maxBytes} bytes)`,
    };
  }
  return { ok: true, body: Buffer.from(arrayBuffer) };
}

function getSingleHeader(headers: IncomingHttpHeaders, name: string): string | null {
  const raw = headers[name.toLowerCase()];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && raw.length > 0) return raw.join(', ');
  return null;
}

type PinnedRequestOutcome =
  | {
      ok: true;
      status: number;
      headers: IncomingHttpHeaders;
      body: Buffer;
    }
  | {
      ok: false;
      tooLarge: true;
    };

export async function pinnedHttpRequest(
  parsedUrl: URL,
  pinnedTarget: DnsLookupAddress,
  options: {
    method: 'GET' | 'HEAD';
    headers: Record<string, string>;
    maxBytes: number;
    signal: AbortSignal;
  },
): Promise<PinnedRequestOutcome> {
  const isHttps = parsedUrl.protocol === 'https:';
  const defaultPort = isHttps ? 443 : 80;
  let port = defaultPort;
  if (parsedUrl.port) {
    const parsedPort = Number.parseInt(parsedUrl.port, 10);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      throw new Error('Invalid port number');
    }
    port = parsedPort;
  }

  const originalHostname = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const requestPath = `${parsedUrl.pathname || '/'}${parsedUrl.search}`;
  const requestHeaders: Record<string, string> = {
    Host: parsedUrl.host,
    'User-Agent': 'CapeWise-OGC-Proxy/1.0',
    ...options.headers,
  };

  return new Promise<PinnedRequestOutcome>((resolve, reject) => {
    let settled = false;
    const finishResolve = (value: PinnedRequestOutcome) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const onResponse = (res: http.IncomingMessage) => {
      const status = res.statusCode ?? 502;
      const resHeaders = res.headers;

      // Redirect responses are handled by the caller's hop loop without reading body
      if (status >= 300 && status < 400) {
        res.destroy();
        finishResolve({ ok: true, status, headers: resHeaders, body: Buffer.alloc(0) });
        return;
      }

      const declaredLength = getSingleHeader(resHeaders, 'content-length');
      if (declaredLength) {
        const parsedLength = Number(declaredLength);
        if (Number.isFinite(parsedLength) && parsedLength > options.maxBytes) {
          res.destroy();
          finishResolve({ ok: false, tooLarge: true });
          return;
        }
      }

      const chunks: Buffer[] = [];
      let totalBytes = 0;

      res.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > options.maxBytes) {
          res.destroy();
          finishResolve({ ok: false, tooLarge: true });
          return;
        }
        chunks.push(buf);
      });

      res.on('end', () => {
        finishResolve({
          ok: true,
          status,
          headers: resHeaders,
          body: Buffer.concat(chunks, totalBytes),
        });
      });

      res.on('error', (err) => {
        finishReject(err);
      });
    };

    const req = isHttps
      ? https.request(
          {
            host: pinnedTarget.address,
            family: pinnedTarget.family,
            port,
            method: options.method,
            path: requestPath,
            headers: requestHeaders,
            servername: isIP(originalHostname) === 0 ? originalHostname : undefined,
            rejectUnauthorized: true,
            signal: options.signal,
          },
          onResponse,
        )
      : http.request(
          {
            host: pinnedTarget.address,
            family: pinnedTarget.family,
            port,
            method: options.method,
            path: requestPath,
            headers: requestHeaders,
            signal: options.signal,
          },
          onResponse,
        );

    req.on('error', (err) => {
      finishReject(err);
    });

    req.end();
  });
}

export async function safeFetchWithSsrfGuard(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const {
    method = 'GET',
    headers = {},
    timeoutMs = 10_000,
    maxBytes = 10 * 1024 * 1024,
    maxRedirects = 3,
    signal,
    lookupAll = defaultLookupAll,
    fetchImpl,
  } = options;

  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const urlCheck = validateOgcTargetUrl(currentUrl);
    if (urlCheck.ok === false) {
      return {
        ok: false,
        status: urlCheck.status,
        code: urlCheck.code,
        error: urlCheck.error,
      };
    }

    const dnsCheck = await resolveAndValidateOgcHost(urlCheck.parsedUrl.hostname, lookupAll);
    if (dnsCheck.ok === false) {
      return {
        ok: false,
        status: dnsCheck.status,
        code: dnsCheck.code,
        error: dnsCheck.error,
      };
    }

    const attemptAbort = new AbortController();
    const onParentAbort = () => attemptAbort.abort();
    const timer = setTimeout(() => attemptAbort.abort(), timeoutMs);
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        return { ok: false, status: 504, code: 'ABORTED', error: 'Request aborted' };
      }
      signal.addEventListener('abort', onParentAbort, { once: true });
    }

    let status: number;
    let locationHeader: string | null;
    let contentType: string;
    let cacheControl: string | null;
    let expires: string | null;
    let corsHeader: string | null;
    let body: Buffer | null = null;
    let tooLarge = false;

    try {
      if (fetchImpl) {
        const response = await fetchImpl(urlCheck.parsedUrl.toString(), {
          method,
          headers: {
            'User-Agent': 'CapeWise-OGC-Proxy/1.0',
            ...headers,
          },
          redirect: 'manual',
          signal: attemptAbort.signal,
        });
        status = response.status;
        locationHeader = response.headers.get('location');
        contentType = response.headers.get('content-type') || '';
        cacheControl = response.headers.get('cache-control');
        expires = response.headers.get('expires');
        corsHeader = response.headers.get('access-control-allow-origin');

        if (status >= 300 && status < 400) {
          void response.body?.cancel?.().catch(() => {});
        } else {
          const bodyResult = await readResponseBodyWithCap(response, maxBytes);
          if (bodyResult.ok === false) {
            tooLarge = true;
          } else {
            body = bodyResult.body;
          }
        }
      } else {
        const pinnedResult = await pinnedHttpRequest(urlCheck.parsedUrl, dnsCheck.addresses[0], {
          method,
          headers,
          maxBytes,
          signal: attemptAbort.signal,
        });
        if (pinnedResult.ok === false) {
          tooLarge = true;
          status = 413;
          locationHeader = null;
          contentType = '';
          cacheControl = null;
          expires = null;
          corsHeader = null;
        } else {
          status = pinnedResult.status;
          locationHeader = getSingleHeader(pinnedResult.headers, 'location');
          contentType = getSingleHeader(pinnedResult.headers, 'content-type') || '';
          cacheControl = getSingleHeader(pinnedResult.headers, 'cache-control');
          expires = getSingleHeader(pinnedResult.headers, 'expires');
          corsHeader = getSingleHeader(pinnedResult.headers, 'access-control-allow-origin');
          body = pinnedResult.body;
        }
      }
    } catch (err: unknown) {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParentAbort);
      const isTimeout =
        attemptAbort.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      return {
        ok: false,
        status: isTimeout ? 504 : 502,
        code: isTimeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_FETCH_FAILED',
        error: isTimeout
          ? 'Upstream OGC service timed out'
          : 'Unable to reach upstream OGC service',
      };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParentAbort);
    }

    // Handle redirects manually and re-validate target against SSRF on every hop
    if (status >= 300 && status < 400) {
      if (!locationHeader) {
        return {
          ok: false,
          status: 502,
          code: 'INVALID_REDIRECT',
          error: 'Upstream redirect missing Location header',
        };
      }
      if (hop === maxRedirects) {
        return {
          ok: false,
          status: 502,
          code: 'TOO_MANY_REDIRECTS',
          error: 'Upstream exceeded maximum redirect hops',
        };
      }
      try {
        currentUrl = new URL(locationHeader, urlCheck.parsedUrl).toString();
      } catch {
        return {
          ok: false,
          status: 403,
          code: 'REDIRECT_BLOCKED',
          error: 'Invalid redirect target URL',
        };
      }
      continue;
    }

    if (tooLarge || body === null) {
      return {
        ok: false,
        status: 413,
        code: 'RESPONSE_TOO_LARGE',
        error: `Upstream response exceeds maximum allowed size (${maxBytes} bytes)`,
      };
    }

    return {
      ok: true,
      url: urlCheck.parsedUrl.toString(),
      status,
      contentType,
      cacheControl,
      expires,
      corsHeader,
      body,
    };
  }

  return {
    ok: false,
    status: 502,
    code: 'TOO_MANY_REDIRECTS',
    error: 'Upstream exceeded maximum redirect hops',
  };
}
