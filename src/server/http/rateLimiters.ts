/**
 * ============================================================
 * FILE: src/server/http/rateLimiters.ts
 * PURPOSE:
 *   Shared Express rate-limiter factory supporting two explicit keying modes:
 *   - `'identity'`: keys authenticated routes strictly on verified `uid` or
 *     `tenantId` claims populated by `requireAuth()` / `adminRequireRole()` in
 *     `src/server/authGuard.ts`, with IPv6-safe `ipKeyGenerator(req.ip)`
 *     fallback when unauthenticated.
 *   - `'ip'`: keys public routes and coarse pre-auth flood shields by client
 *     IP resolved through Express's bounded `trust proxy` setting.
 *
 * RESPONSIBILITIES:
 *   - Provide a single audited `createRateLimiter` factory modeled on
 *     `gisUploadTenantLimiter` in `src/server/routes/importRoutes.ts`
 *   - Never trust unverified headers or request body fields for identity keys
 *   - Keep `express-rate-limit` v8.7.6 runtime proxy validation enabled (no
 *     `validate: { trustProxy: false, forwardedHeader: false }` suppressions)
 *   - Provide `createPreAuthIpLimiter` for coarse outer IP flood protection
 *     ahead of `requireAuth()`
 *
 * ARCHITECTURE ROLE:
 *   Consumed by `server.ts`, `src/server/routes/surveyRoutes.ts`,
 *   `src/server/routes/suburbRoutes.ts`, and `src/server/routes/importRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - RateLimiterMode, IdentityKeyScope, CreateRateLimiterOptions
 *   - createRateLimiter
 *   - createPreAuthIpLimiter
 *
 * DEPENDENCIES:
 *   - express (type import only)
 *   - express-rate-limit (`rateLimit`, `ipKeyGenerator`)
 *   - ../authGuard.ts (`AuthedRequest` type)
 *
 * DATA FLOW:
 *   Input:  Express `Request` (with `req.ip` and optional verified `req.auth`)
 *   Output: `RateLimitRequestHandler` enforcing isolated identity or IP quotas
 *
 * AI AGENT NOTES:
 *   - Never suppress `validate.trustProxy` or `validate.forwardedHeader`.
 *   - Always invoke `ipKeyGenerator(req.ip)` directly inside custom
 *     `keyGenerator` functions so `express-rate-limit` v8.7.6 IPv6 validation
 *     (`ERR_ERL_KEY_GEN_IPV6`) passes without disabling validation.
 * ============================================================
 */

import type { Request } from 'express';
import {
  rateLimit,
  ipKeyGenerator,
  type Options,
  type RateLimitRequestHandler,
} from 'express-rate-limit';
import type { AuthedRequest } from '../authGuard.ts';

export type RateLimiterMode = 'ip' | 'identity';
export type IdentityKeyScope = 'uid' | 'tenant';

export interface CreateRateLimiterOptions
  extends Omit<Partial<Options>, 'keyGenerator' | 'validate'> {
  mode: RateLimiterMode;
  /**
   * When `mode === 'identity'`, chooses whether to key primarily by verified
   * `uid` (default, isolating colleagues sharing both a tenant and a NAT IP)
   * or by verified `tenantId` (e.g., workspace-wide upload quotas).
   */
  identityScope?: IdentityKeyScope;
}

function readVerifiedIdentityKey(
  req: Request,
  identityScope: IdentityKeyScope,
): string | null {
  const auth = (req as Partial<AuthedRequest>).auth;
  if (!auth) {
    return null;
  }

  const rawUid =
    typeof auth.identity?.uid === 'string' && auth.identity.uid.trim().length > 0
      ? auth.identity.uid.trim()
      : typeof auth.decodedToken?.uid === 'string' && auth.decodedToken.uid.trim().length > 0
        ? auth.decodedToken.uid.trim()
        : null;

  const rawTenantId =
    typeof auth.identity?.tenantId === 'string' && auth.identity.tenantId.trim().length > 0
      ? auth.identity.tenantId.trim()
      : null;

  if (identityScope === 'tenant') {
    if (rawTenantId) return `tenant:${rawTenantId}`;
    if (rawUid) return `uid:${rawUid}`;
    return null;
  }

  if (rawUid) return `uid:${rawUid}`;
  if (rawTenantId) return `tenant:${rawTenantId}`;
  return null;
}

/**
 * Shared rate-limiter factory with full `express-rate-limit` v8.7.6 runtime
 * validation enabled (no `trustProxy` or `forwardedHeader` suppressions).
 */
export function createRateLimiter(
  options: CreateRateLimiterOptions,
): RateLimitRequestHandler {
  const { mode, identityScope = 'uid', ...rateLimitOptions } = options;

  if (mode === 'identity') {
    return rateLimit({
      ...rateLimitOptions,
      keyGenerator: (req: Request): string => {
        const verifiedKey = readVerifiedIdentityKey(req, identityScope);
        if (verifiedKey) {
          return verifiedKey;
        }
        const ip = typeof req.ip === 'string' && req.ip.trim().length > 0 ? req.ip : null;
        return ip ? `ip:${ipKeyGenerator(ip)}` : 'ip:anonymous';
      },
    });
  }

  return rateLimit({
    ...rateLimitOptions,
  });
}

/**
 * Coarse outer IP rate limiter mounted ahead of `requireAuth()` /
 * `adminRequireRole()` so unauthenticated traffic floods cannot overload
 * Firebase ID token verification while authenticated users behind a shared
 * corporate NAT IP remain isolated by their downstream identity-keyed limiter.
 */
export function createPreAuthIpLimiter(
  overrides: Omit<Partial<Options>, 'keyGenerator' | 'validate'> = {},
): RateLimitRequestHandler {
  return createRateLimiter({
    mode: 'ip',
    windowMs: 1 * 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: 'Too many requests from this network, please try again later.',
      code: 'RATE_LIMITED',
    },
    ...overrides,
  });
}
