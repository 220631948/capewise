/**
 * ============================================================
 * FILE: src/server/rateLimit/trustProxy.ts
 * PURPOSE:
 *   Resolves and validates Express `trust proxy` configuration from environment
 *   variables so `req.ip` reflects the real client IP behind the production
 *   load balancer without permitting `X-Forwarded-For` header spoofing.
 *
 * RESPONSIBILITIES:
 *   - Parse optional TRUST_PROXY_HOPS environment override with strict bounds
 *   - Reject permissive boolean `true` wildcard configurations
 *   - Default to 1 proxy hop in production (Azure App Service ARR front-end)
 *     and `false` in local development and test environments
 *
 * ARCHITECTURE ROLE:
 *   Imported by server.ts immediately after `express()` creation to configure
 *   `app.set('trust proxy', ...)` before any rate-limit or route middleware runs.
 *
 * KEY ELEMENTS:
 *   - TrustProxySetting (number | false)
 *   - resolveTrustProxySetting(env, logger?)
 *   - isValidTrustProxySetting(value)
 *
 * DEPENDENCIES:
 *   - None (pure runtime helper; reads NodeJS.ProcessEnv)
 *
 * DATA FLOW:
 *   Input: process.env (NODE_ENV, TRUST_PROXY_HOPS)
 *   Output: Bounded integer hop count (1..10) or false
 *
 * CHANGE NOTES:
 *   - Azure App Service terminates TLS at a single reverse proxy hop, so
 *     production defaults to `1` rather than permissive `true`.
 *   - Setting TRUST_PROXY_HOPS=true is intentionally rejected and falls back
 *     to the environment default with a warning log.
 *
 * AI AGENT NOTES:
 *   - Never return boolean `true` from resolveTrustProxySetting; Express treats
 *     `true` as trusting every hop, allowing trivial rate-limit bypasses via
 *     forged X-Forwarded-For headers.
 * ============================================================
 */

export type TrustProxySetting = number | false;

const MIN_PROXY_HOPS = 1;
const MAX_PROXY_HOPS = 10;

export interface TrustProxyLogger {
  warn: (message: string) => void;
}

export function isValidTrustProxySetting(value: unknown): value is TrustProxySetting {
  if (value === false) return true;
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_PROXY_HOPS &&
    value <= MAX_PROXY_HOPS
  );
}

/**
 * Computes an explicit, non-spoofable Express `trust proxy` setting.
 *
 * - Production default: `1` (Azure App Service single front-end proxy hop).
 * - Non-production default: `false` (direct loopback connections).
 * - Explicit `TRUST_PROXY_HOPS`: `'0'` / `'false'` -> `false`; integer `1..10` -> number.
 * - Any wildcard (`'true'`) or out-of-range value is rejected and falls back to the safe default.
 */
export function resolveTrustProxySetting(
  env: NodeJS.ProcessEnv = process.env,
  logger: TrustProxyLogger = console,
): TrustProxySetting {
  const isProduction = env.NODE_ENV === 'production';
  const defaultSetting: TrustProxySetting = isProduction ? 1 : false;

  const raw = env.TRUST_PROXY_HOPS?.trim();
  if (!raw) {
    return defaultSetting;
  }

  const normalized = raw.toLowerCase();
  if (normalized === 'false' || normalized === '0') {
    return false;
  }

  if (normalized === 'true') {
    logger.warn(
      `[RATE_LIMIT] Rejecting unsafe TRUST_PROXY_HOPS="${raw}" (wildcard trust allows X-Forwarded-For spoofing). Falling back to ${String(defaultSetting)}.`,
    );
    return defaultSetting;
  }

  if (/^\d+$/.test(normalized)) {
    const hops = Number.parseInt(normalized, 10);
    if (isValidTrustProxySetting(hops)) {
      return hops;
    }
  }

  logger.warn(
    `[RATE_LIMIT] Invalid TRUST_PROXY_HOPS="${raw}" (expected "false", "0", or integer ${MIN_PROXY_HOPS}..${MAX_PROXY_HOPS}). Falling back to ${String(defaultSetting)}.`,
  );
  return defaultSetting;
}
