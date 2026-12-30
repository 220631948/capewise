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
 *   - 2026-12-29: Hardened with canonical 32-bit IPv4 and 128-bit IPv6
 *     parsing (blocking reserved IPv4 ranges, expanded loopback/unspecified,
 *     IPv4-mapped, NAT64, multicast, link-local, and ULA) and fail-closed
 *     required resolveHost (EGRESS_DNS_RESOLVER_REQUIRED).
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

function parseIpv4ToUint32(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return null;
  }

  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return null;
    }
    value = ((value << 8) | octet) >>> 0;
  }

  return value >>> 0;
}

function isPrivateIpv4Uint32(ip: number): boolean {
  const a = (ip >>> 24) & 0xff;
  const b = (ip >>> 16) & 0xff;
  const c = (ip >>> 8) & 0xff;

  return (
    a === 0 || // 0.0.0.0/8 unspecified
    a === 10 || // 10.0.0.0/8 private
    a === 127 || // 127.0.0.0/8 loopback
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 CGNAT
    (a === 169 && b === 254) || // 169.254.0.0/16 link-local / metadata
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 private
    (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24 IETF protocol assignments
    (a === 192 && b === 168) || // 192.168.0.0/16 private
    (a === 198 && (b === 18 || b === 19)) || // 198.18.0.0/15 benchmarking
    a >= 224 // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved & broadcast
  );
}

function parseIpv6ToBigInt(address: string): bigint | null {
  if (!address || !address.includes(':')) {
    return null;
  }

  let normalized = address;

  // Expand trailing embedded IPv4 dotted-quad (e.g. ::ffff:127.0.0.1, 64:ff9b::169.254.169.254)
  if (normalized.includes('.')) {
    const lastColon = normalized.lastIndexOf(':');
    if (lastColon === -1) {
      return null;
    }
    const ipv4Part = normalized.slice(lastColon + 1);
    const ipv4 = parseIpv4ToUint32(ipv4Part);
    if (ipv4 === null) {
      return null;
    }
    const hi = ((ipv4 >>> 16) & 0xffff).toString(16);
    const lo = (ipv4 & 0xffff).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) {
    return null;
  }

  let groups: string[];
  if (halves.length === 2) {
    const left = halves[0] === '' ? [] : halves[0].split(':');
    const right = halves[1] === '' ? [] : halves[1].split(':');
    const missing = 8 - (left.length + right.length);
    if (missing < 1) {
      return null;
    }
    groups = [...left, ...new Array<string>(missing).fill('0'), ...right];
  } else {
    groups = normalized.split(':');
    if (groups.length !== 8) {
      return null;
    }
  }

  let value = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) {
      return null;
    }
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }

  return value;
}

const IPV6_IPV4_MAPPED_PREFIX = 0xffffn; // ::ffff:0:0/96
const IPV6_NAT64_WELL_KNOWN_PREFIX = 0x0064ff9b0000000000000000n; // 64:ff9b::/96
const IPV6_NAT64_LOCAL_PREFIX = 0x0064ff9b0001n; // 64:ff9b:1::/48

function isPrivateIpv6BigInt(v6: bigint): boolean {
  if (v6 === 0n || v6 === 1n) {
    // ::/128 unspecified and ::1/128 loopback
    return true;
  }

  const upper96 = v6 >> 32n;
  if (
    upper96 === IPV6_IPV4_MAPPED_PREFIX ||
    upper96 === IPV6_NAT64_WELL_KNOWN_PREFIX
  ) {
    return true;
  }

  if ((v6 >> 80n) === IPV6_NAT64_LOCAL_PREFIX) {
    return true;
  }

  if ((v6 >> 121n) === 0x7en) {
    // fc00::/7 Unique Local Addresses (fc00..fdff)
    return true;
  }

  if ((v6 >> 118n) === 0x3fan) {
    // fe80::/10 Link-Local Addresses (fe80..febf)
    return true;
  }

  if ((v6 >> 120n) === 0xffn) {
    // ff00::/8 Multicast
    return true;
  }

  return false;
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, CGNAT, unspecified, reserved, NAT64, multicast, or IPv6 ULA range.
 * Uses canonical 32-bit IPv4 and 128-bit IPv6 parsing in pure TypeScript.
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

  const ipv4 = parseIpv4ToUint32(normalized);
  if (ipv4 !== null) {
    return isPrivateIpv4Uint32(ipv4);
  }
  if (family === 4) {
    return true;
  }

  const isV6 = family === 6 || normalized.includes(':');
  if (!isV6) {
    return false;
  }

  const ipv6 = parseIpv6ToBigInt(normalized);
  if (ipv6 === null) {
    return true;
  }

  return isPrivateIpv6BigInt(ipv6);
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
  if (typeof resolveHost !== 'function') {
    throw new EgressPolicyError(
      'EGRESS_DNS_RESOLVER_REQUIRED',
      toolName,
      `Tool "${toolName}" requires a resolveHost DNS resolver for egress SSRF validation`
    );
  }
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
