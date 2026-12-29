/**
 * ============================================================
 * FILE: src/server/emailWebhookValidator.ts
 * PURPOSE:
 *   Shared outbound email webhook validator that enforces HTTPS transport,
 *   explicit operator enablement, hostname allowlisting, and SSRF / private-network
 *   blocking before InviteEmailService or CommercialRecoveryEmailService
 *   dispatches PII or signed tokens to an external webhook URL.
 *
 * RESPONSIBILITIES:
 *   - Enforce operator kill-switch / enablement via OUTBOUND_EMAIL_WEBHOOK_ENABLED
 *   - Parse and validate webhook URLs (reject credentials, malformed URLs, non-HTTPS)
 *   - Require exact hostname match against OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS
 *   - Block loopback, RFC1918 private, link-local, CGNAT, and IPv6 local IP literals
 *   - Support an explicit test-only loopback HTTP opt-in
 *     (OUTBOUND_EMAIL_WEBHOOK_ALLOW_LOOPBACK_HTTP=true) without relaxing
 *     production HTTPS enforcement for any non-loopback host
 *   - Sanitize webhook URLs for warning logs so tokens/queries never leak
 *
 * ARCHITECTURE ROLE:
 *   Server-side SSRF & PII egress guardrail consumed by InviteEmailService and
 *   CommercialRecoveryEmailService.
 *
 * KEY ELEMENTS:
 *   - WebhookValidationFailureReason, WebhookValidationResult
 *   - validateOutboundEmailWebhook, sanitizeWebhookTarget
 *
 * DEPENDENCIES:
 *   - node:net (isIP)
 *
 * DATA FLOW:
 *   Input: raw webhook URL string + env map
 *   Output: discriminated union indicating valid parsed URL or rejection reason
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to harden outbound email webhook dispatch against
 *     unvalidated HTTP/SSRF/unallowlisted PII egress.
 * ============================================================
 */

import { isIP } from 'node:net';

export type WebhookValidationFailureReason =
  | 'webhook_disabled'
  | 'missing_url'
  | 'invalid_url'
  | 'credentials_forbidden'
  | 'https_required'
  | 'private_network_blocked'
  | 'allowlist_unconfigured'
  | 'host_not_allowlisted';

export interface WebhookValidationSuccess {
  valid: true;
  url: URL;
  sanitizedTarget: string;
}

export interface WebhookValidationFailure {
  valid: false;
  reason: WebhookValidationFailureReason;
  message: string;
  sanitizedTarget: string;
}

export type WebhookValidationResult = WebhookValidationSuccess | WebhookValidationFailure;

export function isValidWebhookResult(
  result: WebhookValidationResult
): result is WebhookValidationSuccess {
  return result.valid === true;
}

function isTruthyEnvFlag(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

function parseIpv4Octets(ip: string): number[] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return nums;
}

function isLoopbackHost(rawHostname: string): boolean {
  const host = stripIpv6Brackets(rawHostname.trim().toLowerCase());
  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') {
    return true;
  }
  if (host.startsWith('::ffff:')) {
    const mapped = host.slice('::ffff:'.length);
    return isLoopbackHost(mapped);
  }
  const v4 = parseIpv4Octets(host);
  if (v4 && v4[0] === 127) {
    return true;
  }
  return false;
}

function isBlockedIpv4(octets: number[]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 unspecified
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isBlockedIpOrLoopback(rawHostname: string): boolean {
  const host = stripIpv6Brackets(rawHostname.trim().toLowerCase());

  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true;
  }

  const ipVersion = isIP(host);
  if (ipVersion === 4) {
    const octets = parseIpv4Octets(host);
    return octets ? isBlockedIpv4(octets) : true;
  }

  if (ipVersion === 6) {
    // Handle IPv4-mapped IPv6 addresses such as ::ffff:127.0.0.1 or ::ffff:7f00:1
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice('::ffff:'.length);
      if (isIP(mapped) === 4) {
        const octets = parseIpv4Octets(mapped);
        return octets ? isBlockedIpv4(octets) : true;
      }
      // Hex-encoded IPv4-mapped IPv6 (what WHATWG URL normalizes ::ffff:127.0.0.1 into, e.g. ::ffff:7f00:1)
      const hexParts = mapped.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0], 16);
        const lo = Number.parseInt(hexParts[1], 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const octets = [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
          return isBlockedIpv4(octets);
        }
      }
      return true;
    }

    if (host === '::' || host === '::1') return true;
    // Unique local fc00::/7 (fc.. or fd..)
    if (host.startsWith('fc') || host.startsWith('fd')) return true;
    // Link-local fe80::/10 (fe8..feb)
    if (/^fe[89ab]/i.test(host)) return true;
    // Multicast ff00::/8
    if (host.startsWith('ff')) return true;
    return false;
  }

  return false;
}

function parseAllowedHosts(rawAllowlist: string | undefined): Set<string> {
  if (!rawAllowlist) return new Set();
  const hosts = new Set<string>();
  for (const item of rawAllowlist.split(',')) {
    const normalized = stripIpv6Brackets(item.trim().toLowerCase());
    if (normalized) {
      hosts.add(normalized);
    }
  }
  return hosts;
}

/**
 * Produces a log-safe representation of a webhook URL (protocol + host + path)
 * with any embedded credentials, query strings, and hash fragments removed.
 */
export function sanitizeWebhookTarget(rawUrl: string | undefined): string {
  if (!rawUrl || !rawUrl.trim()) {
    return '(unset)';
  }
  try {
    const parsed = new URL(rawUrl.trim());
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return '(invalid-url)';
  }
}

/**
 * Validates an outbound email webhook URL against operator controls, HTTPS
 * transport requirements, private-network/SSRF blocks, and an explicit host allowlist.
 */
export function validateOutboundEmailWebhook(
  rawUrl: string | undefined,
  env: Record<string, string | undefined> = process.env
): WebhookValidationResult {
  const sanitizedTarget = sanitizeWebhookTarget(rawUrl);

  if (!rawUrl || !rawUrl.trim()) {
    return {
      valid: false,
      reason: 'missing_url',
      message: 'Outbound email webhook URL is empty.',
      sanitizedTarget,
    };
  }

  if (!isTruthyEnvFlag(env.OUTBOUND_EMAIL_WEBHOOK_ENABLED)) {
    return {
      valid: false,
      reason: 'webhook_disabled',
      message: 'Outbound email webhook dispatch is disabled (OUTBOUND_EMAIL_WEBHOOK_ENABLED is not true).',
      sanitizedTarget,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      valid: false,
      reason: 'invalid_url',
      message: 'Outbound email webhook URL is malformed.',
      sanitizedTarget,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: 'credentials_forbidden',
      message: 'Outbound email webhook URL must not embed userinfo credentials.',
      sanitizedTarget,
    };
  }

  const normalizedHost = stripIpv6Brackets(parsed.hostname.toLowerCase());
  const allowLoopbackHttp = isTruthyEnvFlag(env.OUTBOUND_EMAIL_WEBHOOK_ALLOW_LOOPBACK_HTTP);
  const loopbackTarget = isLoopbackHost(normalizedHost);

  if (parsed.protocol !== 'https:') {
    if (!(allowLoopbackHttp && parsed.protocol === 'http:' && loopbackTarget)) {
      return {
        valid: false,
        reason: 'https_required',
        message: 'Outbound email webhook URL must use https: transport.',
        sanitizedTarget,
      };
    }
  }

  if (isBlockedIpOrLoopback(normalizedHost)) {
    if (!(allowLoopbackHttp && loopbackTarget)) {
      return {
        valid: false,
        reason: 'private_network_blocked',
        message: 'Outbound email webhook URL must not target loopback, private, or link-local addresses.',
        sanitizedTarget,
      };
    }
  }

  const allowedHosts = parseAllowedHosts(env.OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS);
  if (allowedHosts.size === 0) {
    return {
      valid: false,
      reason: 'allowlist_unconfigured',
      message: 'OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS must list at least one approved hostname.',
      sanitizedTarget,
    };
  }

  if (!allowedHosts.has(normalizedHost)) {
    return {
      valid: false,
      reason: 'host_not_allowlisted',
      message: `Outbound email webhook host "${normalizedHost}" is not in OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS.`,
      sanitizedTarget,
    };
  }

  return {
    valid: true,
    url: parsed,
    sanitizedTarget,
  };
}
