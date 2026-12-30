/**
 * ============================================================
 * FILE: src/agent-core/security/egressGuard.ts
 * PURPOSE:
 *   Pure-TypeScript SSRF and per-tool egress enforcement wrapper for
 *   agent-core outbound tool fetches. Binds each tool's injected fetch
 *   to its declared `tool.egress` host allowlist, enforces HTTPS without
 *   embedded credentials, validates resolved IPs against private/reserved
 *   CIDR ranges via an injected HostResolver, and blocks 3xx redirects.
 *
 * RESPONSIBILITIES:
 *   - isPrivateIpAddress: IPv4/IPv6 private, loopback, link-local, CGNAT,
 *     ULA, and IPv4-mapped IPv6 detection aligned with proxyCoordinator.ts.
 *   - createToolEgressFetch: wraps a base fetch function with strict per-tool
 *     egress policy enforcement and `redirect: 'manual'`.
 *   - EgressPolicyError: structured error class for egress policy violations.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by src/agent-core/tools/registry.ts during per-request registry
 *   construction and re-exported from src/agent-core/index.ts. Zero Node,
 *   Express, or Firebase imports to preserve agent-core runtime portability.
 *
 * KEY ELEMENTS:
 *   - EgressPolicyError, EgressPolicyErrorCode
 *   - isPrivateIpAddress
 *   - createToolEgressFetch, ToolEgressFetchOptions
 *
 * DEPENDENCIES:
 *   - ../types (HostResolver, ResolvedHostAddress)
 *
 * DATA FLOW:
 *   Input:
 *     Outbound fetch(input, init) call from an agent tool handler.
 *   Output:
 *     Validated Response from baseFetch (non-3xx) or thrown EgressPolicyError.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial implementation enforcing declared tool.egress,
 *     HTTPS-only, credential rejection, DNS private-IP SSRF checks, and
 *     manual redirect blocking.
 *   - 2026-12-30: Replaced string-prefix IP checks with canonical IPv4/IPv6
 *     octet/hextet classification (covering NAT64, expanded IPv4-mapped IPv6,
 *     IPv6 multicast, and reserved IPv4 ranges) and made resolveHost mandatory
 *     with fail-closed EGRESS_DNS_RESOLVER_REQUIRED.
 *
 * AI AGENT NOTES:
 *   - Never import node:dns, undici, express, or firebase here; DNS resolution
 *     is injected via AgentEngineDeps.resolveHost from the host runtime.
 *   - Keep this module stateless across requests.
 * ============================================================
 */

import type { HostResolver, ResolvedHostAddress } from '../types';

export type EgressPolicyErrorCode =
  | 'EGRESS_DENIED'
  | 'EGRESS_INVALID_URL'
  | 'EGRESS_HTTPS_REQUIRED'
  | 'EGRESS_CREDENTIALS_FORBIDDEN'
  | 'EGRESS_HOST_NOT_ALLOWED'
  | 'EGRESS_DNS_RESOLVER_REQUIRED'
  | 'EGRESS_DNS_EMPTY'
  | 'EGRESS_PRIVATE_IP'
  | 'EGRESS_REDIRECT_BLOCKED';

export class EgressPolicyError extends Error {
  readonly code: EgressPolicyErrorCode;
  readonly toolName: string;

  constructor(code: EgressPolicyErrorCode, toolName: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'EgressPolicyError';
    this.code = code;
    this.toolName = toolName;
  }
}

function parseIpv4Octets(address: string): [number, number, number, number] | null {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) {
      return null;
    }
    octets.push(n);
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

function isPrivateIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  return (
    a === 0 || // 0.0.0.0/8 unspecified ("this network")
    a === 10 || // 10.0.0.0/8 RFC 1918 private
    a === 127 || // 127.0.0.0/8 loopback
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 RFC 6598 CGNAT
    (a === 169 && b === 254) || // 169.254.0.0/16 link-local / cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 RFC 1918 private
    (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24 RFC 6890 IETF protocol assignments
    (a === 192 && b === 168) || // 192.168.0.0/16 RFC 1918 private
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 RFC 2544 benchmarking
    a >= 224 // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved & 255.255.255.255 broadcast
  );
}

function parseHextetSequence(segment: string): number[] | null {
  if (segment === '') {
    return [];
  }
  const tokens = segment.split(':');
  const groups: number[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.includes('.')) {
      // Embedded IPv4 dotted-quad is only valid in the final token
      if (i !== tokens.length - 1) {
        return null;
      }
      const ipv4 = parseIpv4Octets(token);
      if (!ipv4) {
        return null;
      }
      groups.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
    } else {
      if (!/^[0-9a-f]{1,4}$/.test(token)) {
        return null;
      }
      groups.push(parseInt(token, 16));
    }
  }
  return groups;
}

function parseIpv6Groups(address: string): number[] | null {
  const doubleColonParts = address.split('::');
  if (doubleColonParts.length > 2) {
    return null;
  }

  if (doubleColonParts.length === 1) {
    const groups = parseHextetSequence(doubleColonParts[0]);
    if (!groups || groups.length !== 8) {
      return null;
    }
    return groups;
  }

  const left = parseHextetSequence(doubleColonParts[0]);
  const right = parseHextetSequence(doubleColonParts[1]);
  if (!left || !right) {
    return null;
  }
  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPrivateIpv6Groups(groups: readonly number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;

  // ::/128 (unspecified) and ::1/128 (loopback)
  const firstSixZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (firstSixZero && g6 === 0 && (g7 === 0 || g7 === 1)) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6, canonical or expanded)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    const embedded: [number, number, number, number] = [
      (g6 >> 8) & 0xff,
      g6 & 0xff,
      (g7 >> 8) & 0xff,
      g7 & 0xff,
    ];
    return isPrivateIpv4Octets(embedded);
  }

  // ::ffff:0:0:0/96 (RFC 2765 IPv4-translated)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    const embedded: [number, number, number, number] = [
      (g6 >> 8) & 0xff,
      g6 & 0xff,
      (g7 >> 8) & 0xff,
      g7 & 0xff,
    ];
    return isPrivateIpv4Octets(embedded);
  }

  // ::/96 (deprecated IPv4-compatible IPv6)
  if (firstSixZero) {
    const embedded: [number, number, number, number] = [
      (g6 >> 8) & 0xff,
      g6 & 0xff,
      (g7 >> 8) & 0xff,
      g7 & 0xff,
    ];
    return isPrivateIpv4Octets(embedded);
  }

  // 64:ff9b::/96 (RFC 6052 well-known NAT64 prefix) and 64:ff9b:1::/48 (RFC 8215 local-use NAT64)
  if (g0 === 0x0064 && g1 === 0xff9b && ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 0x0001)) {
    return true;
  }

  // 100::/64 (RFC 6666 discard-only prefix)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
    return true;
  }

  // fc00::/7 (RFC 4193 Unique Local Addresses: fc00..fdff)
  if ((g0 & 0xfe00) === 0xfc00) {
    return true;
  }

  // fe80::/10 (RFC 4291 Link-Local: fe80..febf)
  if ((g0 & 0xffc0) === 0xfe80) {
    return true;
  }

  // fec0::/10 (RFC 3879 deprecated Site-Local: fec0..feff)
  if ((g0 & 0xffc0) === 0xfec0) {
    return true;
  }

  // ff00::/8 (RFC 4291 Multicast: ff00..ffff)
  if ((g0 & 0xff00) === 0xff00) {
    return true;
  }

  return false;
}

/**
 * Canonical pure-TypeScript classifier for IPv4 and IPv6 addresses.
 * Returns true for all RFC private, loopback, link-local, CGNAT, unspecified,
 * reserved, multicast, ULA, NAT64 (64:ff9b::/96), and private IPv4-mapped
 * (::ffff:0:0/96) addresses regardless of compressed/expanded notation.
 * Shared with `src/server/http/proxyCoordinator.ts` and `pinnedEgressFetch.ts`.
 */
export function isPrivateIpAddress(address: string, family?: number): boolean {
  const raw = address.trim().toLowerCase();
  if (!raw) {
    return true;
  }

  // Strip IPv6 brackets and zone index (e.g. "[fe80::1%eth0]" -> "fe80::1")
  const unbracketed =
    raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  const normalized = unbracketed.split('%')[0];
  if (!normalized) {
    return true;
  }

  const ipv4Octets = parseIpv4Octets(normalized);
  if (ipv4Octets) {
    return isPrivateIpv4Octets(ipv4Octets);
  }
  if (family === 4) {
    // Explicit IPv4 family with non-canonical/malformed address fails closed.
    return true;
  }

  const isV6 = family === 6 || normalized.includes(':');
  if (!isV6) {
    return false;
  }

  const ipv6Groups = parseIpv6Groups(normalized);
  if (!ipv6Groups) {
    // Malformed IPv6 literal fails closed.
    return true;
  }

  return isPrivateIpv6Groups(ipv6Groups);
}

export interface ToolEgressFetchOptions {
  toolName: string;
  allowedHosts: readonly string[];
  baseFetch: typeof fetch;
  resolveHost: HostResolver;
}

function extractRawUrl(input: Parameters<typeof fetch>[0]): string | null {
  if (typeof input === 'string') {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  if (input && typeof input === 'object' && 'url' in input && typeof input.url === 'string') {
    return input.url;
  }
  return null;
}

function normalizeResolvedAddresses(
  resolved: ResolvedHostAddress | ResolvedHostAddress[]
): ResolvedHostAddress[] {
  return Array.isArray(resolved) ? resolved : [resolved];
}

/**
 * Wraps `baseFetch` with strict per-tool egress and SSRF checks:
 * 1. Denies all outbound requests if `allowedHosts` is empty.
 * 2. Requires a valid absolute `https:` URL with no embedded credentials.
 * 3. Requires an exact hostname match against `allowedHosts`.
 * 4. Blocks private/loopback/link-local/CGNAT/ULA literal IPs and DNS resolutions.
 * 5. Forces `redirect: 'manual'` and rejects any `3xx` redirect response.
 */
export function createToolEgressFetch(
  options: ToolEgressFetchOptions
): typeof fetch {
  const { toolName, baseFetch, resolveHost } = options;
  const allowedHostSet = new Set(
    options.allowedHosts
      .map((host) => host.trim().toLowerCase())
      .filter((host) => host.length > 0)
  );

  return (async (
    input: Parameters<typeof fetch>[0],
    init?: Parameters<typeof fetch>[1]
  ): Promise<Response> => {
    if (allowedHostSet.size === 0) {
      throw new EgressPolicyError(
        'EGRESS_DENIED',
        toolName,
        `Tool "${toolName}" declares no allowed egress hosts and cannot perform outbound requests`
      );
    }

    const rawUrl = extractRawUrl(input);
    if (!rawUrl) {
      throw new EgressPolicyError(
        'EGRESS_INVALID_URL',
        toolName,
        `Tool "${toolName}" attempted outbound request with unsupported URL input`
      );
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      throw new EgressPolicyError(
        'EGRESS_INVALID_URL',
        toolName,
        `Tool "${toolName}" blocked non-absolute or invalid URL "${rawUrl}"`
      );
    }

    if (parsedUrl.protocol !== 'https:') {
      throw new EgressPolicyError(
        'EGRESS_HTTPS_REQUIRED',
        toolName,
        `Tool "${toolName}" blocked non-HTTPS protocol "${parsedUrl.protocol}" for host "${parsedUrl.hostname}"`
      );
    }

    if (parsedUrl.username || parsedUrl.password) {
      throw new EgressPolicyError(
        'EGRESS_CREDENTIALS_FORBIDDEN',
        toolName,
        `Tool "${toolName}" blocked URL with embedded credentials for host "${parsedUrl.hostname}"`
      );
    }

    const hostname = parsedUrl.hostname.toLowerCase();
    if (!allowedHostSet.has(hostname)) {
      throw new EgressPolicyError(
        'EGRESS_HOST_NOT_ALLOWED',
        toolName,
        `Tool "${toolName}" blocked egress to unallowlisted host "${hostname}"`
      );
    }

    if (isPrivateIpAddress(hostname)) {
      throw new EgressPolicyError(
        'EGRESS_PRIVATE_IP',
        toolName,
        `Tool "${toolName}" blocked private IP literal "${hostname}"`
      );
    }

    if (typeof resolveHost !== 'function') {
      throw new EgressPolicyError(
        'EGRESS_DNS_RESOLVER_REQUIRED',
        toolName,
        `Tool "${toolName}" requires a resolveHost DNS validator for outbound egress`
      );
    }

    const records = normalizeResolvedAddresses(await resolveHost(hostname));
    if (records.length === 0) {
      throw new EgressPolicyError(
        'EGRESS_DNS_EMPTY',
        toolName,
        `Tool "${toolName}" DNS resolution returned no addresses for "${hostname}"`
      );
    }
    for (const record of records) {
      if (isPrivateIpAddress(record.address, record.family)) {
        throw new EgressPolicyError(
          'EGRESS_PRIVATE_IP',
          toolName,
          `Tool "${toolName}" blocked private IP resolution ${hostname} -> ${record.address}`
        );
      }
    }

    const response = await baseFetch(input, {
      ...init,
      redirect: 'manual',
    });

    if (
      (response.status >= 300 && response.status < 400) ||
      response.type === 'opaqueredirect'
    ) {
      void response.body?.cancel().catch(() => {});
      throw new EgressPolicyError(
        'EGRESS_REDIRECT_BLOCKED',
        toolName,
        `Tool "${toolName}" blocked HTTP ${response.status} redirect from "${hostname}"`
      );
    }

    return response;
  }) as typeof fetch;
}
