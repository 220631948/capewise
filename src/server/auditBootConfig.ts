/**
 * ============================================================
 * FILE: src/server/auditBootConfig.ts
 * PURPOSE:
 *   Fail-fast startup validation for CapeWise's audit hashing salt
 *   (AUDIT_IP_SALT) and optional external SIEM / Sentry alerting sink
 *   configuration. Called during server boot in server.ts before the
 *   HTTP listener accepts traffic.
 *
 * RESPONSIBILITIES:
 *   - Reject missing, empty, or weak default AUDIT_IP_SALT at boot
 *   - Validate optional SIEM_WEBHOOK_URL (HTTPS required in production;
 *     loopback HTTP permitted only outside production for local testing)
 *   - Validate optional SIEM timeout, retry, and circuit-breaker thresholds
 *   - Validate AUDIT_SENTRY_ALERTS_ENABLED requires a configured Sentry DSN
 *
 * ARCHITECTURE ROLE:
 *   Boot-time configuration guardrail imported by server.ts and tested
 *   offline via pure env objects.
 *
 * KEY ELEMENTS:
 *   - AuditBootConfig, SiemWebhookConfig
 *   - validateAuditBootConfig
 *
 * DEPENDENCIES:
 *   - ../services/audit/AuditLogService.ts (DEFAULT_AUDIT_IP_SALT)
 *
 * DATA FLOW:
 *   Input: process.env (or injected env map in tests)
 *   Output: Validated AuditBootConfig or throws descriptive boot Error
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created fail-fast startup validator for audit & SIEM config.
 * ============================================================
 */

import { DEFAULT_AUDIT_IP_SALT } from '../services/audit/AuditLogService.ts';

export interface SiemWebhookConfig {
  url: string;
  authToken?: string;
  apiKeyHeader?: string;
  apiKey?: string;
  timeoutMs: number;
  maxRetries: number;
  circuitBreakerThreshold: number;
  circuitBreakerResetMs: number;
}

export interface AuditBootConfig {
  auditIpSalt: string;
  siemWebhook?: SiemWebhookConfig;
  sentryAlertsEnabled: boolean;
}

function parsePositiveInt(
  raw: string | undefined,
  name: string,
  fallback: number,
  options: { min?: number; max?: number } = {}
): number {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw);
  const min = options.min ?? 1;
  const max = options.max ?? Number.MAX_SAFE_INTEGER;
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`[AUDIT_BOOT] ${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
}

/**
 * Validate AUDIT_IP_SALT and optional SIEM / Sentry alerting sink configuration.
 * Throws synchronously on any invalid configuration so server boot fails fast.
 */
export function validateAuditBootConfig(
  env: Record<string, string | undefined> = process.env
): AuditBootConfig {
  const rawSalt = env.AUDIT_IP_SALT;
  const trimmedSalt = typeof rawSalt === 'string' ? rawSalt.trim() : '';

  if (!trimmedSalt || trimmedSalt === DEFAULT_AUDIT_IP_SALT) {
    throw new Error(
      `[AUDIT_BOOT] AUDIT_IP_SALT environment variable is required and must not equal '${DEFAULT_AUDIT_IP_SALT}'`
    );
  }

  const isProd = env.NODE_ENV === 'production';
  const webhookUrlRaw = (env.SIEM_WEBHOOK_URL || env.AUDIT_SIEM_WEBHOOK_URL || '').trim();
  let siemWebhook: SiemWebhookConfig | undefined;

  if (webhookUrlRaw) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(webhookUrlRaw);
    } catch {
      throw new Error('[AUDIT_BOOT] SIEM_WEBHOOK_URL must be a valid URL');
    }

    const isHttps = parsedUrl.protocol === 'https:';
    const isAllowedLocalHttp = !isProd && parsedUrl.protocol === 'http:' && isLoopbackHost(parsedUrl.hostname);
    if (!isHttps && !isAllowedLocalHttp) {
      throw new Error(
        '[AUDIT_BOOT] SIEM_WEBHOOK_URL must use https:// (loopback http:// is permitted only outside production)'
      );
    }

    const authToken = (env.SIEM_WEBHOOK_AUTH_TOKEN || env.AUDIT_SIEM_AUTH_TOKEN || '').trim() || undefined;
    const apiKey = (env.SIEM_WEBHOOK_API_KEY || '').trim() || undefined;
    const apiKeyHeader = (env.SIEM_WEBHOOK_API_KEY_HEADER || (apiKey ? 'x-api-key' : '')).trim() || undefined;

    siemWebhook = {
      url: parsedUrl.toString(),
      authToken,
      apiKeyHeader,
      apiKey,
      timeoutMs: parsePositiveInt(env.SIEM_TIMEOUT_MS, 'SIEM_TIMEOUT_MS', 3000, { min: 100, max: 30_000 }),
      maxRetries: parsePositiveInt(env.SIEM_MAX_RETRIES, 'SIEM_MAX_RETRIES', 2, { min: 0, max: 5 }),
      circuitBreakerThreshold: parsePositiveInt(
        env.SIEM_CIRCUIT_BREAKER_THRESHOLD,
        'SIEM_CIRCUIT_BREAKER_THRESHOLD',
        5,
        { min: 1, max: 100 }
      ),
      circuitBreakerResetMs: parsePositiveInt(
        env.SIEM_CIRCUIT_BREAKER_RESET_MS,
        'SIEM_CIRCUIT_BREAKER_RESET_MS',
        60_000,
        { min: 1000, max: 3_600_000 }
      ),
    };
  }

  const rawSentryFlag = (env.AUDIT_SENTRY_ALERTS_ENABLED || '').trim().toLowerCase();
  const sentryDsn = (env.SENTRY_DSN || env.VITE_SENTRY_DSN || '').trim();
  const sentryAlertsEnabled = rawSentryFlag === 'true' || (rawSentryFlag !== 'false' && Boolean(sentryDsn));

  if (rawSentryFlag === 'true' && !sentryDsn) {
    throw new Error(
      '[AUDIT_BOOT] AUDIT_SENTRY_ALERTS_ENABLED=true requires SENTRY_DSN (or VITE_SENTRY_DSN) to be configured'
    );
  }

  return {
    auditIpSalt: trimmedSalt,
    siemWebhook,
    sentryAlertsEnabled,
  };
}
