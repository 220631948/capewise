/**
 * ============================================================
 * FILE: src/server/middleware/createRateLimiters.ts
 * PURPOSE:
 *   Factory constructors for all 23 express-rate-limit configurations used by
 *   server.ts. Allows production startup and in-process HTTP tests to create
 *   fresh, isolated rate-limiter instances with optional windowMs/max overrides.
 *
 * RESPONSIBILITIES:
 *   - Preserve exact windowMs, max, message, header, and validate settings
 *     for all 23 rate limiters from server.ts
 *   - Support per-limiter windowMs and max overrides for fast deterministic tests
 *   - Guarantee fresh in-memory stores on every factory call
 *
 * ARCHITECTURE ROLE:
 *   Shared server middleware module under src/server/middleware/ imported by
 *   server.ts and middleware/route contract tests.
 *
 * KEY ELEMENTS:
 *   - RATE_LIMITER_CONFIGS: canonical definitions for all 23 limiters
 *   - createRateLimiter(name, override?): builds a single fresh limiter
 *   - createRateLimiters(overrides?): builds all 23 fresh limiters
 *
 * DEPENDENCIES:
 *   - express-rate-limit
 *
 * DATA FLOW:
 *   Input:  Optional RateLimiterOverride ({ windowMs?, max? })
 *   Output: Fresh RateLimitRequestHandler instance(s)
 *
 * CHANGE NOTES:
 *   - Extracted from server.ts (13 top-level limiters at L706-L817 plus 10
 *     route-group limiters inside startServer()) without changing any runtime
 *     limits or response payloads.
 * ============================================================
 */

import { rateLimit, type Options, type RateLimitRequestHandler } from 'express-rate-limit';

export interface RateLimiterOverride {
  windowMs?: number;
  max?: number;
}

export type RateLimiterConfig = Partial<Options> & {
  windowMs: number;
  max: number;
};

export const RATE_LIMITER_CONFIGS = {
  impersonateLimiter: {
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 200, // limit each IP to 200 requests per windowMs
    message: { error: 'Too many impersonation requests, please try again later.' },
    validate: {
      trustProxy: false,
      forwardedHeader: false,
    },
  },
  geminiLimiter: {
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 60, // limit each IP to 60 requests per windowMs to protect quota (TD-1)
    message: {
      error: 'Too many Gemini AI requests, please try again later.',
      isQuotaExceeded: true,
    },
    validate: {
      trustProxy: false,
      forwardedHeader: false,
    },
  },
  proxyLimiter: {
    windowMs: 1 * 60 * 1000, // 1 minute
    // One all-layer viewport settle issues ~130 distinct POSTs (count + objectId
    // chunks per active layer), so 60/min guaranteed 429s for normal use. The
    // SSRF allowlist/DNS guard remains the security control; this limiter only
    // shapes load, and 300/min still bounds it.
    max: 300, // 300 requests per minute
    message: { code: 'RATE_LIMITED', message: 'Too many proxy requests, try again later.' },
    validate: {
      trustProxy: false,
      forwardedHeader: false,
    },
  },
  cctCadastreLimiter: {
    windowMs: 1 * 60 * 1000,
    max: 30,
    message: {
      success: false,
      error: 'Too many cadastre requests, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  searchLimiter: {
    windowMs: 1 * 60 * 1000,
    max: 60,
    message: {
      success: false,
      error: 'Too many search requests, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  adminBootstrapLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: {
      success: false,
      error: 'Too many bootstrap attempts, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  adminWriteLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: {
      success: false,
      error: 'Too many admin write requests, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  tenantBrandingReadLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 120,
    message: {
      success: false,
      error: 'Too many branding requests, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  registerTenantLimiter: {
    windowMs: 60 * 60 * 1000,
    max: 3,
    message: {
      success: false,
      error: 'Too many tenant registrations, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  autoProvisionLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: {
      success: false,
      error: 'Too many workspace provisioning attempts, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  invitePreviewLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: {
      valid: false,
      status: 'invalid',
      error: 'Too many invitation lookup attempts, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  billingLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      error: 'Too many billing requests, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  // Public metadata only (D-051.5-A): the archive URL is public CoCT data.
  pmtilesDescriptorLimiter: {
    windowMs: 1 * 60 * 1000,
    max: 120,
    message: {
      code: 'RATE_LIMITED',
      message: 'Too many cadastral tile descriptor requests, try again later.',
    },
    validate: {
      trustProxy: false,
      forwardedHeader: false,
    },
  },
  devLoginLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many dev-login attempts. Try again later.' },
  },
  mapsLimiter: {
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 100, // 100 requests per minute
    message: { error: 'Too many requests to Google Maps proxy.' },
    validate: {
      trustProxy: false,
      forwardedHeader: false,
    },
  },
  geocodeLimiter: {
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 60,
    message: {
      error: 'Too many geocoding requests, please try again later.',
      isQuotaExceeded: true,
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  importLimiter: {
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 30,
    message: {
      error: 'Too many import requests, please try again later.',
      isQuotaExceeded: true,
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  devSeedLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many bootstrap attempts. Try again later.' },
  },
  mcpLimiter: {
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 60, // 60 requests per minute (FEAT-DEV-001 standard limit)
    message: {
      error: 'Too many MCP requests. Rate limit is 60 req/min.',
      code: 'RATE_LIMIT_EXCEEDED',
    },
    validate: {
      trustProxy: false,
      forwardedHeader: false,
    },
  },
  azureStorageLimiter: {
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 200, // limit each IP to 200 requests per windowMs
    message: { error: 'Too many storage requests, please try again later.' },
    validate: {
      trustProxy: false,
      forwardedHeader: false,
    },
  },
  planningLimiter: {
    windowMs: 1 * 60 * 1000,
    max: 60,
    message: {
      success: false,
      error: 'Too many planning requests, try again later.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  supportLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: {
      success: false,
      error: 'Too many support requests. Please wait a few minutes and try again.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
  commercialRecoveryLimiter: {
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: {
      error: 'Too many recovery requests. Please wait a few minutes and try again.',
      code: 'RATE_LIMITED',
    },
    validate: { trustProxy: false, forwardedHeader: false },
  },
} as const satisfies Record<string, RateLimiterConfig>;

export type RateLimiterName = keyof typeof RATE_LIMITER_CONFIGS;

export type RateLimiters = Record<RateLimiterName, RateLimitRequestHandler>;

export type RateLimiterOverrides = Partial<Record<RateLimiterName, RateLimiterOverride>>;

/**
 * Instantiates a fresh express-rate-limit middleware for a single named limiter
 * with optional windowMs and max overrides.
 */
export function createRateLimiter(
  name: RateLimiterName,
  override?: RateLimiterOverride,
): RateLimitRequestHandler {
  const base = RATE_LIMITER_CONFIGS[name];
  return rateLimit({
    ...base,
    ...(override?.windowMs !== undefined ? { windowMs: override.windowMs } : {}),
    ...(override?.max !== undefined ? { max: override.max } : {}),
  });
}

/**
 * Instantiates fresh express-rate-limit middlewares for all 23 server.ts limiters,
 * optionally overriding windowMs/max for individual limiters in tests.
 */
export function createRateLimiters(overrides: RateLimiterOverrides = {}): RateLimiters {
  const names = Object.keys(RATE_LIMITER_CONFIGS) as RateLimiterName[];
  const result = {} as RateLimiters;
  for (const name of names) {
    result[name] = createRateLimiter(name, overrides[name]);
  }
  return result;
}
