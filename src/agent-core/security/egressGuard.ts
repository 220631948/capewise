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
 *
 * AI AGENT NOTES:
 *   - Never import node:dns, express, or firebase here; DNS resolution is
 *     injected via AgentEngineDeps.resolveHost from the host runtime.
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

const CLOUD_METADATA_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
]);

function parseIpv4Octets(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const octets = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return octets;
}

function isLinkLocalIpv4(address: string): boolean {
  const octets = parseIpv4Octets(address);
  if (!octets) {
    return false;
  }
  const [a, b] = octets;
  return a === 169 && b === 254; // 169.254.0.0/16 link-local / cloud metadata
}

function isPrivateIpv4(address: string): boolean {
  const octets = parseIpv4Octets(address);
  if (!octets) {
    return false;
  }

  const [a, b] = octets;
  return (
    a === 0 || // 0.0.0.0/8 unspecified
    a === 10 || // 10.0.0.0/8 private
    a === 127 || // 127.0.0.0/8 loopback
    (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 CGNAT
    (a === 169 && b === 254) || // 169.254.0.0/16 link-local / metadata
    (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 private
    (a === 192 && b === 168) // 192.168.0.0/16 private
  );
}

function extractMappedIpv4(normalizedV6: string): string | null {
  if (!normalizedV6.startsWith('::ffff:')) {
    return null;
  }
  const mapped = normalizedV6.slice('::ffff:'.length);
  if (parseIpv4Octets(mapped)) {
    return mapped;
  }
  const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
  if (hexMatch) {
    const hi = parseInt(hexMatch[1], 16);
    const lo = parseInt(hexMatch[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to cloud metadata or
 * link-local ranges (`169.254.0.0/16`, `169.254.169.254`, IPv4-mapped
 * `::ffff:169.254.0.0/16`, or IPv6 `fe80::/10`). These ranges are
 * unconditionally blocked even when private-host allowlists are configured.
 */
export function isCloudMetadataOrLinkLocalIp(address: string, family?: number): boolean {
  const raw = address.trim().toLowerCase();
  if (!raw) {
    return false;
  }

  const unbracketed =
    raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  const normalized = unbracketed.split('%')[0];

  if (isLinkLocalIpv4(normalized)) {
    return true;
  }

  const isV6 = family === 6 || normalized.includes(':');
  if (!isV6) {
    return false;
  }

  const mappedIpv4 = extractMappedIpv4(normalized);
  if (mappedIpv4 && isLinkLocalIpv4(mappedIpv4)) {
    return true;
  }

  // IPv6 Link-Local Addresses (fe80::/10 -> fe80..febf)
  if (/^fe[89ab][0-9a-f]:/.test(normalized)) {
    return true;
  }

  return false;
}

/**
 * Checks whether a hostname or IP literal targets cloud metadata endpoints or
 * link-local ranges (`169.254.0.0/16`, `fe80::/10`, `metadata.google.internal`,
 * `metadata.goog`).
 */
export function isCloudMetadataOrLinkLocalHost(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!normalized) {
    return false;
  }
  if (CLOUD_METADATA_HOSTNAMES.has(normalized)) {
    return true;
  }
  return isCloudMetadataOrLinkLocalIp(normalized);
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, CGNAT, unspecified, or IPv6 ULA range.
 * Mirrors and hardens `isPrivateIpAddress` in `src/server/http/proxyCoordinator.ts`.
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

  if (isPrivateIpv4(normalized)) {
    return true;
  }

  const isV6 = family === 6 || normalized.includes(':');
  if (!isV6) {
    return false;
  }

  // IPv6 loopback and unspecified
  if (
    normalized === '::1' ||
    normalized === '::' ||
    normalized === '0:0:0:0:0:0:0:1' ||
    normalized === '0:0:0:0:0:0:0:0'
  ) {
    return true;
  }

  // IPv4-mapped IPv6 in dotted-quad or hex form (::ffff:127.0.0.1 / ::ffff:7f00:1)
  const mappedIpv4 = extractMappedIpv4(normalized);
  if (mappedIpv4 && isPrivateIpv4(mappedIpv4)) {
    return true;
  }

  // IPv6 Unique Local Addresses (fc00::/7 -> fc00..fdff)
  if (/^f[cd][0-9a-f]{2}:/.test(normalized)) {
    return true;
  }

  // IPv6 Link-Local Addresses (fe80::/10 -> fe80..febf)
  if (/^fe[89ab][0-9a-f]:/.test(normalized)) {
    return true;
  }

  return false;
}

export interface ToolEgressFetchOptions {
  toolName: string;
  allowedHosts: readonly string[];
  baseFetch: typeof fetch;
  resolveHost?: HostResolver;
  /**
   * Explicit allowlist of trusted internal hostnames permitted to resolve to
   * private/loopback/ULA IPs. Cloud metadata and link-local ranges
   * (`169.254.0.0/16`, `fe80::/10`) remain unconditionally blocked.
   */
  allowedPrivateHosts?: readonly string[];
  /**
   * Explicit allowlist of trusted hostnames permitted to use cleartext `http:`.
   */
  allowedHttpHosts?: readonly string[];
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

function normalizeHostSet(hosts?: readonly string[]): Set<string> {
  return new Set(
    (hosts ?? [])
      .map((host) => host.trim().toLowerCase().replace(/\.+$/, ''))
      .filter((host) => host.length > 0)
  );
}

/**
 * Wraps `baseFetch` with strict per-tool egress and SSRF checks:
 * 1. Denies all outbound requests if `allowedHosts` is empty.
 * 2. Requires a valid absolute `https:` URL (or `http:` only for explicitly
 *    allowlisted `allowedHttpHosts`) with no embedded credentials.
 * 3. Requires an exact hostname match against `allowedHosts`.
 * 4. Unconditionally blocks cloud metadata and link-local ranges
 *    (`169.254.0.0/16`, `fe80::/10`, `metadata.google.internal`, `metadata.goog`).
 * 5. Blocks private/loopback/CGNAT/ULA literal IPs and DNS resolutions unless
 *    the hostname is explicitly listed in `allowedPrivateHosts`.
 * 6. Forces `redirect: 'manual'` and rejects any `3xx` redirect response.
 */
export function createToolEgressFetch(
  options: ToolEgressFetchOptions
): typeof fetch {
  const { toolName, baseFetch, resolveHost } = options;
  const allowedHostSet = normalizeHostSet(options.allowedHosts);
  const allowedPrivateHostSet = normalizeHostSet(options.allowedPrivateHosts);
  const allowedHttpHostSet = normalizeHostSet(options.allowedHttpHosts);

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

    const hostname = parsedUrl.hostname.toLowerCase().replace(/\.+$/, '');
    const isAllowlistedHttp =
      parsedUrl.protocol === 'http:' && allowedHttpHostSet.has(hostname);

    if (parsedUrl.protocol !== 'https:' && !isAllowlistedHttp) {
      throw new EgressPolicyError(
        'EGRESS_HTTPS_REQUIRED',
        toolName,
        `Tool "${toolName}" blocked non-HTTPS protocol "${parsedUrl.protocol}" for host "${hostname}"`
      );
    }

    if (parsedUrl.username || parsedUrl.password) {
      throw new EgressPolicyError(
        'EGRESS_CREDENTIALS_FORBIDDEN',
        toolName,
        `Tool "${toolName}" blocked URL with embedded credentials for host "${hostname}"`
      );
    }

    if (!allowedHostSet.has(hostname)) {
      throw new EgressPolicyError(
        'EGRESS_HOST_NOT_ALLOWED',
        toolName,
        `Tool "${toolName}" blocked egress to unallowlisted host "${hostname}"`
      );
    }

    if (isCloudMetadataOrLinkLocalHost(hostname)) {
      throw new EgressPolicyError(
        'EGRESS_PRIVATE_IP',
        toolName,
        `Tool "${toolName}" blocked cloud metadata or link-local target "${hostname}"`
      );
    }

    const isAllowlistedPrivateHost = allowedPrivateHostSet.has(hostname);

    if (isPrivateIpAddress(hostname) && !isAllowlistedPrivateHost) {
      throw new EgressPolicyError(
        'EGRESS_PRIVATE_IP',
        toolName,
        `Tool "${toolName}" blocked private IP literal "${hostname}"`
      );
    }

    if (resolveHost) {
      const records = normalizeResolvedAddresses(await resolveHost(hostname));
      if (records.length === 0) {
        throw new EgressPolicyError(
          'EGRESS_DNS_EMPTY',
          toolName,
          `Tool "${toolName}" DNS resolution returned no addresses for "${hostname}"`
        );
      }
      for (const record of records) {
        if (isCloudMetadataOrLinkLocalIp(record.address, record.family)) {
          throw new EgressPolicyError(
            'EGRESS_PRIVATE_IP',
            toolName,
            `Tool "${toolName}" blocked cloud metadata or link-local IP resolution ${hostname} -> ${record.address}`
          );
        }
        if (isPrivateIpAddress(record.address, record.family) && !isAllowlistedPrivateHost) {
          throw new EgressPolicyError(
            'EGRESS_PRIVATE_IP',
            toolName,
            `Tool "${toolName}" blocked private IP resolution ${hostname} -> ${record.address}`
          );
        }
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
