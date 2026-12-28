/**
 * ============================================================
 * FILE: src/services/permitwise/permitwiseWebhookDispatcher.ts
 * PURPOSE:
 *   Validates and dispatches signed HTTPS webhook callbacks for
 *   PermitWise asynchronous feasibility jobs on terminal states
 *   (`COMPLETED` and `FAILED`), with SSRF private-IP blocking and
 *   bounded exponential retry backoff.
 *
 * RESPONSIBILITIES:
 *   - Enforce HTTPS-only webhook URLs without embedded credentials
 *   - Block loopback, private RFC1918, link-local, CGNAT, and IPv6 ULA/link-local
 *     addresses both on raw IP literals and resolved DNS records
 *   - Sign webhook payloads with HMAC-SHA256 (`X-PermitWise-Signature`)
 *   - Dispatch with bounded exponential retry backoff and redirect blocking
 *
 * ARCHITECTURE ROLE:
 *   Consumed by `PermitwiseJobService` at enqueue validation time and
 *   terminal job completion/failure boundaries.
 *
 * KEY ELEMENTS:
 *   - isBlockedWebhookIp(address, family)
 *   - validateWebhookUrl(rawUrl, deps?)
 *   - signPermitwiseWebhookPayload(rawBody, timestampSec, secret)
 *   - dispatchPermitwiseWebhook(job, deps?)
 *
 * DEPENDENCIES:
 *   - node:crypto, node:dns, node:net
 *   - ../../server/http/proxyCoordinator (isPrivateIpAddress)
 *   - type-only import of PermitwiseJobRecord
 *
 * DATA FLOW:
 *   Input: Webhook URL / completed or failed PermitwiseJobRecord
 *   Output: Validation result or signed HTTPS delivery outcome
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace silent webhook dropping in PermitwiseJobService.
 * ============================================================
 */

import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import { isPrivateIpAddress } from '../../server/http/proxyCoordinator';
import type { PermitwiseJobRecord } from './PermitwiseJobService';

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type WebhookDnsLookup = (hostname: string) => Promise<ResolvedAddress[]>;

export type WebhookFetchFn = (
  input: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    body: string;
    redirect: 'error';
    signal?: AbortSignal;
  }
) => Promise<{ ok: boolean; status: number }>;

export interface WebhookValidationDeps {
  lookup?: WebhookDnsLookup;
}

export interface WebhookDispatchDeps extends WebhookValidationDeps {
  fetchFn?: WebhookFetchFn;
  webhookSecret?: string;
  maxAttempts?: number;
  baseBackoffMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export type WebhookValidationResult =
  | { ok: true; url: URL; resolvedAddresses: ResolvedAddress[] }
  | { ok: false; code: 'INVALID_WEBHOOK_URL'; error: string };

export interface WebhookDispatchResult {
  delivered: boolean;
  attempts: number;
  statusCode?: number;
  error?: string;
}

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_BACKOFF_MS = 500;
const DEFAULT_TIMEOUT_MS = 5000;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  'ip6-localhost',
  'ip6-loopback',
]);

/**
 * Checks whether an IPv4 or IPv6 address belongs to a private, loopback,
 * link-local, unspecified, CGNAT, or IPv4-mapped private range.
 */
export function isBlockedWebhookIp(address: string, family?: number): boolean {
  const normalized = address.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!normalized) return true;

  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:10.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice('::ffff:'.length);
    if (net.isIP(mappedV4) === 4) {
      return isBlockedWebhookIp(mappedV4, 4);
    }
    return true;
  }

  const detectedFamily = family ?? net.isIP(normalized);
  if (detectedFamily !== 4 && detectedFamily !== 6) {
    return true;
  }

  if (isPrivateIpAddress(normalized, detectedFamily)) {
    return true;
  }

  if (detectedFamily === 4) {
    // Unspecified 0.0.0.0/8, full loopback 127.0.0.0/8, full CGNAT 100.64.0.0/10,
    // multicast/reserved >= 224.0.0.0
    const parts = normalized.split('.').map((octet) => Number(octet));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  // IPv6 checks: unspecified (::), loopback (::1), ULA (fc00::/7 => fc.. / fd..),
  // link-local (fe80::/10 => fe8.. / fe9.. / fea.. / feb..), multicast (ff00::/8)
  if (normalized === '::' || normalized === '0:0:0:0:0:0:0:0') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(normalized)) return true;
  if (normalized.startsWith('ff')) return true;

  return false;
}

async function defaultDnsLookup(hostname: string): Promise<ResolvedAddress[]> {
  const results = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({ address: entry.address, family: entry.family }));
}

/**
 * Validates that a webhook callback target is an external HTTPS URL whose
 * hostname and resolved IP addresses are strictly public (SSRF-safe).
 */
export async function validateWebhookUrl(
  rawUrl: unknown,
  deps: WebhookValidationDeps = {}
): Promise<WebhookValidationResult> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return {
      ok: false,
      code: 'INVALID_WEBHOOK_URL',
      error: 'Webhook URL must be a non-empty HTTPS URL.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return {
      ok: false,
      code: 'INVALID_WEBHOOK_URL',
      error: 'Webhook URL is malformed.',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'INVALID_WEBHOOK_URL',
      error: 'Webhook URL must use the HTTPS protocol.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: 'INVALID_WEBHOOK_URL',
      error: 'Webhook URL must not contain embedded credentials.',
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost')
  ) {
    return {
      ok: false,
      code: 'INVALID_WEBHOOK_URL',
      error: 'Webhook URL targeting local or internal hostnames is forbidden.',
    };
  }

  const ipFamily = net.isIP(hostname);
  if (ipFamily === 4 || ipFamily === 6) {
    if (isBlockedWebhookIp(hostname, ipFamily)) {
      return {
        ok: false,
        code: 'INVALID_WEBHOOK_URL',
        error: 'Webhook URL targeting private, loopback, or link-local IP addresses is forbidden.',
      };
    }
    return {
      ok: true,
      url: parsed,
      resolvedAddresses: [{ address: hostname, family: ipFamily }],
    };
  }

  const lookup = deps.lookup ?? defaultDnsLookup;
  let resolved: ResolvedAddress[];
  try {
    resolved = await lookup(hostname);
  } catch {
    return {
      ok: false,
      code: 'INVALID_WEBHOOK_URL',
      error: 'Webhook hostname could not be resolved.',
    };
  }

  if (!Array.isArray(resolved) || resolved.length === 0) {
    return {
      ok: false,
      code: 'INVALID_WEBHOOK_URL',
      error: 'Webhook hostname resolved to no IP addresses.',
    };
  }

  for (const addr of resolved) {
    if (isBlockedWebhookIp(addr.address, addr.family)) {
      return {
        ok: false,
        code: 'INVALID_WEBHOOK_URL',
        error: 'Webhook URL resolved to a private, loopback, or link-local IP address and was blocked.',
      };
    }
  }

  return { ok: true, url: parsed, resolvedAddresses: resolved };
}

/**
 * Computes an HMAC-SHA256 webhook signature over `${timestampSec}.${rawBody}`.
 */
export function signPermitwiseWebhookPayload(
  rawBody: string,
  timestampSec: number,
  secret: string
): string {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`)
    .digest('hex');
  return `sha256=${digest}`;
}

function resolveWebhookSigningSecret(explicitSecret?: string): string {
  const candidate =
    explicitSecret ??
    process.env.PERMITWISE_WEBHOOK_SECRET ??
    process.env.WEBHOOK_SIGNING_SECRET ??
    '';
  if (candidate.trim().length > 0) {
    return candidate.trim();
  }
  // Ephemeral per-process fallback key if operator has not configured a secret yet
  return crypto.createHash('sha256').update(`permitwise-webhook-${process.pid}`).digest('hex');
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Dispatches a signed HTTPS webhook callback for a terminal (`COMPLETED` or `FAILED`)
 * PermitWise job with SSRF re-validation and bounded exponential retry backoff.
 */
export async function dispatchPermitwiseWebhook(
  job: PermitwiseJobRecord,
  deps: WebhookDispatchDeps = {}
): Promise<WebhookDispatchResult> {
  if (!job.webhookUrl) {
    return { delivered: false, attempts: 0, error: 'No webhookUrl configured' };
  }

  if (job.status !== 'COMPLETED' && job.status !== 'FAILED') {
    return { delivered: false, attempts: 0, error: 'Webhook only dispatches on terminal job states' };
  }

  const validation = await validateWebhookUrl(job.webhookUrl, deps);
  if (validation.ok === false) {
    return {
      delivered: false,
      attempts: 0,
      error: validation.error,
    };
  }

  const eventName =
    job.status === 'COMPLETED' ? 'permitwise.job.completed' : 'permitwise.job.failed';

  const payload = {
    event: eventName,
    jobId: job.jobId,
    tenantId: job.tenantId,
    sg26: job.sg26,
    status: job.status,
    currentStage: job.currentStage,
    completedAt: job.completedAt,
    executionDurationMs: job.executionDurationMs,
    result: job.result,
    error: job.error,
  };

  const rawBody = JSON.stringify(payload);
  const timestampSec = Math.floor(Date.now() / 1000);
  const secret = resolveWebhookSigningSecret(deps.webhookSecret);
  const signature = signPermitwiseWebhookPayload(rawBody, timestampSec, secret);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-PermitWise-Event': eventName,
    'X-PermitWise-Job-Id': job.jobId,
    'X-PermitWise-Timestamp': String(timestampSec),
    'X-PermitWise-Signature': signature,
  };

  const maxAttempts = Math.min(Math.max(1, deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS), 5);
  const baseBackoffMs = Math.max(0, deps.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS);
  const timeoutMs = Math.max(100, deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const sleep = deps.sleep ?? defaultSleep;
  const fetchFn: WebhookFetchFn =
    deps.fetchFn ??
    (async (input, init) => {
      const response = await fetch(input, init);
      return { ok: response.ok, status: response.status };
    });

  let lastError: string | undefined;
  let lastStatus: number | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await fetchFn(validation.url.toString(), {
        method: 'POST',
        headers,
        body: rawBody,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });

      lastStatus = response.status;
      if (response.ok) {
        return {
          delivered: true,
          attempts: attempt,
          statusCode: response.status,
        };
      }

      lastError = `Webhook endpoint responded with HTTP ${response.status}`;
      const isRetryableStatus = response.status === 429 || response.status >= 500;
      if (!isRetryableStatus || attempt === maxAttempts) {
        return {
          delivered: false,
          attempts: attempt,
          statusCode: response.status,
          error: lastError,
        };
      }
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt === maxAttempts) {
        return {
          delivered: false,
          attempts: attempt,
          statusCode: lastStatus,
          error: lastError,
        };
      }
    }

    const backoffMs = baseBackoffMs * 2 ** (attempt - 1);
    if (backoffMs > 0) {
      await sleep(backoffMs);
    }
  }

  return {
    delivered: false,
    attempts: maxAttempts,
    statusCode: lastStatus,
    error: lastError ?? 'Webhook delivery failed',
  };
}
