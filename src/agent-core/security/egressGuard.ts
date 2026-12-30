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
  | 'EGRESS_REDIRECT_BLOCKED'
  | 'EGRESS_RESPONSE_TOO_LARGE';

export const DEFAULT_EGRESS_MAX_RESPONSE_BYTES = 2_000_000;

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

function isPrivateIpv4(address: string): boolean {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return false;
  }
  const octets = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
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

  // IPv4-mapped IPv6 in dotted-quad form (::ffff:127.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice('::ffff:'.length);
    if (isPrivateIpv4(mapped)) {
      return true;
    }
    // IPv4-mapped IPv6 in hex form (::ffff:7f00:1 or ::ffff:7f00:0001)
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      if (isPrivateIpv4(dotted)) {
        return true;
      }
    }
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
  /** Maximum response body size in bytes (defaults to DEFAULT_EGRESS_MAX_RESPONSE_BYTES = 2 MB). */
  maxResponseBytes?: number;
  /** Optional caller AbortSignal to combine with init.signal via AbortSignal.any. */
  signal?: AbortSignal;
}

const NULL_BODY_STATUS_CODES = new Set([204, 205, 304]);

function createAbortError(toolName: string, reason?: unknown): Error {
  if (reason instanceof Error && reason.name === 'AbortError') {
    return reason;
  }
  const err = new Error(`Tool "${toolName}" egress fetch aborted`);
  err.name = 'AbortError';
  return err;
}

function combineSignals(
  callerSignal?: AbortSignal,
  initSignal?: AbortSignal | null
): AbortSignal | undefined {
  if (callerSignal && initSignal) {
    return AbortSignal.any([callerSignal, initSignal]);
  }
  return callerSignal ?? initSignal ?? undefined;
}

function enforceBoundedResponse(
  response: Response,
  toolName: string,
  maxResponseBytes: number
): Response {
  const rawContentLength = response.headers?.get?.('content-length');
  if (
    rawContentLength !== null &&
    rawContentLength !== undefined &&
    rawContentLength.trim() !== ''
  ) {
    const contentLength = Number(rawContentLength);
    if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
      void response.body?.cancel().catch(() => {});
      throw new EgressPolicyError(
        'EGRESS_RESPONSE_TOO_LARGE',
        toolName,
        `Tool "${toolName}" response Content-Length (${contentLength} bytes) exceeded maximum response size of ${maxResponseBytes} bytes`
      );
    }
  }

  if (
    NULL_BODY_STATUS_CODES.has(response.status) ||
    !response.body ||
    typeof response.body.getReader !== 'function'
  ) {
    return response;
  }

  const reader = response.body.getReader();
  let totalBytes = 0;

  const boundedStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxResponseBytes) {
            await reader.cancel().catch(() => {});
            controller.error(
              new EgressPolicyError(
                'EGRESS_RESPONSE_TOO_LARGE',
                toolName,
                `Tool "${toolName}" response stream exceeded maximum response size of ${maxResponseBytes} bytes`
              )
            );
            return;
          }
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).catch(() => {});
    },
  });

  return new Response(boundedStream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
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
 * Wraps `baseFetch` with strict per-tool egress, SSRF, cancellation, and byte-cap checks:
 * 1. Denies all outbound requests if `allowedHosts` is empty.
 * 2. Requires a valid absolute `https:` URL with no embedded credentials.
 * 3. Requires an exact hostname match against `allowedHosts`.
 * 4. Blocks private/loopback/link-local/CGNAT/ULA literal IPs and DNS resolutions.
 * 5. Composes caller `signal` with `init.signal` via `AbortSignal.any`.
 * 6. Forces `redirect: 'manual'` and rejects any `3xx` redirect response.
 * 7. Enforces `maxResponseBytes` via `Content-Length` pre-check and a streaming
 *    byte-counting `ReadableStream` wrapper.
 */
export function createToolEgressFetch(
  options: ToolEgressFetchOptions
): typeof fetch {
  const { toolName, baseFetch, resolveHost, signal: callerSignal } = options;
  const maxResponseBytes =
    typeof options.maxResponseBytes === 'number' &&
    Number.isFinite(options.maxResponseBytes) &&
    options.maxResponseBytes > 0
      ? Math.floor(options.maxResponseBytes)
      : DEFAULT_EGRESS_MAX_RESPONSE_BYTES;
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

    if (callerSignal?.aborted) {
      throw createAbortError(toolName, callerSignal.reason);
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

    if (resolveHost) {
      const records = normalizeResolvedAddresses(await resolveHost(hostname));
      if (callerSignal?.aborted) {
        throw createAbortError(toolName, callerSignal.reason);
      }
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
    }

    const effectiveSignal = combineSignals(callerSignal, init?.signal);
    const response = await baseFetch(input, {
      ...init,
      ...(effectiveSignal ? { signal: effectiveSignal } : {}),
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

    return enforceBoundedResponse(response, toolName, maxResponseBytes);
  }) as typeof fetch;
}
