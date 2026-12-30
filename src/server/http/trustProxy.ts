/**
 * ============================================================
 * FILE: src/server/http/trustProxy.ts
 * PURPOSE:
 *   Pure startup configuration resolver and Express applier for bounded
 *   `trust proxy` hop count. Ensures client IP resolution behind Azure App
 *   Service (and optional multi-hop reverse proxies such as Azure Front Door)
 *   is strictly bounded and never falls open to permissive `trust proxy: true`.
 *
 * RESPONSIBILITIES:
 *   - Read `TRUST_PROXY_HOPS` and `NODE_ENV` from server environment config
 *   - Default to `1` trusted reverse-proxy hop in production (Azure App Service)
 *     and `false` outside production (local direct connections)
 *   - Fail fast at startup on permissive (`true`) or malformed values (negative,
 *     fractional, non-numeric, or above `MAX_TRUST_PROXY_HOPS`)
 *   - Apply the resolved setting via `app.set('trust proxy', setting)`
 *
 * ARCHITECTURE ROLE:
 *   Pure zero-I/O server security utility imported by `server.ts` and applied
 *   immediately after `express()` creation, before mounting any routes or
 *   rate limiters, so `req.ip`, `express-rate-limit` v8.7.6, and
 *   `AuditLogService` all observe the real client IP.
 *
 * KEY ELEMENTS:
 *   - MAX_TRUST_PROXY_HOPS: upper bound (10) on configured proxy hops
 *   - TrustProxySetting: `false | number`
 *   - TrustProxyEnv: `{ TRUST_PROXY_HOPS?: string; NODE_ENV?: string }`
 *   - resolveTrustProxySetting(env): deterministic, fail-fast resolver
 *   - applyTrustProxy(app, env): resolves and applies `app.set('trust proxy', ...)`
 *
 * DEPENDENCIES:
 *   - express (type import only)
 *   - Env vars: `TRUST_PROXY_HOPS`, `NODE_ENV`
 *
 * DATA FLOW:
 *   Input:
 *     Server environment object (`process.env` by default) and Express app
 *   Output:
 *     `false` or a bounded positive integer (`1..MAX_TRUST_PROXY_HOPS`) applied
 *     to Express `app.set('trust proxy', ...)`
 *
 * CHANGE NOTES:
 *   - Never return boolean `true`: `express-rate-limit` v8 rejects permissive
 *     `trust proxy: true` and callers could spoof `X-Forwarded-For`.
 *   - Explicit `'0'` and `'false'` both resolve to `false` so local or direct
 *     deployments can disable proxy trust even when `NODE_ENV=production`.
 *
 * AI AGENT NOTES:
 *   - Keep this module pure and synchronous so `server.ts` fails fast before
 *     binding a socket or registering middleware.
 *   - Do not weaken validation to accept IP strings, subnets, or `'true'`.
 * ============================================================
 */

import type { Express } from 'express';

export const MAX_TRUST_PROXY_HOPS = 10;

export type TrustProxySetting = false | number;

export interface TrustProxyEnv {
  TRUST_PROXY_HOPS?: string;
  NODE_ENV?: string;
}

const STRICT_NON_NEGATIVE_INT_RE = /^\d+$/;

/**
 * Resolve the bounded Express `trust proxy` setting from environment config.
 *
 * - Unset / blank: `1` in production (single Azure App Service reverse proxy),
 *   `false` outside production.
 * - `'false'` (case-insensitive) or `'0'`: `false`.
 * - Positive integer `1..MAX_TRUST_PROXY_HOPS`: that integer hop count.
 * - Any other value (including `'true'`, negatives, floats, IP/subnet strings,
 *   or values above `MAX_TRUST_PROXY_HOPS`): throws an Error so startup fails fast.
 */
export function resolveTrustProxySetting(
  env: TrustProxyEnv = process.env,
): TrustProxySetting {
  const raw = env.TRUST_PROXY_HOPS;

  if (raw === undefined || raw.trim() === '') {
    return env.NODE_ENV === 'production' ? 1 : false;
  }

  const trimmed = raw.trim();
  const lowered = trimmed.toLowerCase();

  if (lowered === 'false') {
    return false;
  }

  if (lowered === 'true') {
    throw new Error(
      `Invalid TRUST_PROXY_HOPS="${raw}": boolean "true" is permissive and unsafe. ` +
        `Set TRUST_PROXY_HOPS to "false", "0", or a positive integer hop count (1-${MAX_TRUST_PROXY_HOPS}).`,
    );
  }

  if (!STRICT_NON_NEGATIVE_INT_RE.test(trimmed)) {
    throw new Error(
      `Invalid TRUST_PROXY_HOPS="${raw}": expected "false", "0", or a positive integer hop count (1-${MAX_TRUST_PROXY_HOPS}).`,
    );
  }

  const hops = Number(trimmed);
  if (!Number.isSafeInteger(hops) || hops < 0 || hops > MAX_TRUST_PROXY_HOPS) {
    throw new Error(
      `Invalid TRUST_PROXY_HOPS="${raw}": hop count must be between 0 and ${MAX_TRUST_PROXY_HOPS}.`,
    );
  }

  return hops === 0 ? false : hops;
}

/**
 * Resolves and applies the bounded `trust proxy` setting on an Express app.
 * Call immediately after `express()` before mounting rate limiters or routes.
 */
export function applyTrustProxy(
  app: Pick<Express, 'set'>,
  env: TrustProxyEnv = process.env,
): TrustProxySetting {
  const setting = resolveTrustProxySetting(env);
  app.set('trust proxy', setting);
  return setting;
}
