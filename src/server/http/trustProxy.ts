/**
 * ============================================================
 * FILE: src/server/http/trustProxy.ts
 * PURPOSE:
 *   Environment-driven, bounded Express `trust proxy` configuration resolver.
 *   Resolves real client IPs behind Azure App Service (or other reverse
 *   proxies) while rejecting permissive `trust proxy: true` and invalid hop
 *   counts at startup to prevent `X-Forwarded-For` spoofing.
 *
 * RESPONSIBILITIES:
 *   - Parse and validate `TRUST_PROXY_HOPS` with fail-closed startup errors
 *   - Default to `1` in production (`NODE_ENV === 'production'`) and `false`
 *     in non-production environments when `TRUST_PROXY_HOPS` is unset
 *   - Reject permissive boolean `'true'`, negative/non-integer values, and
 *     unbounded hop counts above `MAX_TRUST_PROXY_HOPS`
 *   - Apply the resolved setting via `app.set('trust proxy', setting)`
 *
 * ARCHITECTURE ROLE:
 *   Pure zero-I/O HTTP security utility called in `server.ts` immediately
 *   after `express()` initialization so `req.ip`, `express-rate-limit` v8.7.6,
 *   and `AuditLogService` all observe the real client IP.
 *
 * KEY ELEMENTS:
 *   - MAX_TRUST_PROXY_HOPS
 *   - TrustProxySetting
 *   - resolveTrustProxySetting
 *   - applyTrustProxy
 *
 * DEPENDENCIES:
 *   - express (type import only)
 *
 * DATA FLOW:
 *   Input:  `process.env` (`TRUST_PROXY_HOPS`, `NODE_ENV`) and Express app
 *   Output: Bounded `false | number` setting applied to `app.set('trust proxy', ...)`
 *
 * AI AGENT NOTES:
 *   - Never allow boolean `true` as a `trust proxy` setting; it trusts the
 *     entire `X-Forwarded-For` chain and allows trivial rate-limit and audit
 *     IP spoofing.
 * ============================================================
 */

import type { Express } from 'express';

export const MAX_TRUST_PROXY_HOPS = 10;

export type TrustProxySetting = false | number;

const POSITIVE_INTEGER_RE = /^\d+$/;

/**
 * Resolves the Express `trust proxy` setting from environment variables.
 *
 * Rules:
 * - Unset or blank `TRUST_PROXY_HOPS`: defaults to `1` in production
 *   (`NODE_ENV === 'production'`) and `false` in non-production.
 * - `'false'` or `'0'`: disables `trust proxy` (`false`).
 * - `'true'` (any case): rejected with an Error to prevent `X-Forwarded-For` spoofing.
 * - Integer `1..MAX_TRUST_PROXY_HOPS`: returns that numeric hop count.
 * - Any other value (negative, float, CIDR, list, > MAX_TRUST_PROXY_HOPS): throws.
 */
export function resolveTrustProxySetting(
  env: NodeJS.ProcessEnv = process.env,
): TrustProxySetting {
  const raw = env.TRUST_PROXY_HOPS;
  const trimmed = typeof raw === 'string' ? raw.trim() : '';

  if (trimmed === '') {
    return env.NODE_ENV === 'production' ? 1 : false;
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'false' || trimmed === '0') {
    return false;
  }

  if (lower === 'true') {
    throw new Error(
      'Invalid TRUST_PROXY_HOPS="true": permissive boolean trust proxy is rejected to prevent X-Forwarded-For spoofing. Use a bounded integer hop count (1..10) or "false".',
    );
  }

  if (!POSITIVE_INTEGER_RE.test(trimmed)) {
    throw new Error(
      `Invalid TRUST_PROXY_HOPS="${trimmed}": expected "false", "0", or an integer hop count between 1 and ${MAX_TRUST_PROXY_HOPS}.`,
    );
  }

  const hops = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(hops) || hops < 1 || hops > MAX_TRUST_PROXY_HOPS) {
    throw new Error(
      `Invalid TRUST_PROXY_HOPS="${trimmed}": hop count must be an integer between 1 and ${MAX_TRUST_PROXY_HOPS}.`,
    );
  }

  return hops;
}

/**
 * Resolves and applies the bounded `trust proxy` setting on an Express app.
 * Call immediately after `express()` before mounting rate limiters or routes.
 */
export function applyTrustProxy(
  app: Pick<Express, 'set'>,
  env: NodeJS.ProcessEnv = process.env,
): TrustProxySetting {
  const setting = resolveTrustProxySetting(env);
  app.set('trust proxy', setting);
  return setting;
}
