/**
 * ============================================================
 * FILE: src/server/middleware/rateLimiters.ts
 * PURPOSE:
 *   Centralized Express rate-limiting middleware factories and tiered
 *   pre-auth instances for all /api routes in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Provide a baseline /api rate limiter mounted immediately after /api CORS
 *     with an explicit skip only for /api/health
 *   - Define domain-specific rate-limit tiers (AI compute, compute writes,
 *     admin writes/reads, payment webhooks, auth/invite actions, DB/CRM CRUD,
 *     authenticated vector tiles, and existing service-specific tiers)
 *   - Emit consistent JSON error payloads and standard RateLimit-* headers
 *     on HTTP 429 responses across all limiters
 *   - Keep express-rate-limit in-memory store behavior compatible with
 *     credential-free local and CI test runs
 *
 * ARCHITECTURE ROLE:
 *   Imported by server.ts to mount app.use('/api', apiBaselineLimiter) and
 *   apply domain-specific limiters ahead of requireAuth() / adminRequireRole().
 *   Factory functions are exported so automated HTTP tests can instantiate
 *   isolated limiters with deterministic low thresholds.
 *
 * KEY ELEMENTS:
 *   - createRateLimiter: shared express-rate-limit wrapper with standard headers
 *   - createApiBaselineLimiter / apiBaselineLimiter
 *   - createGeminiLimiter / geminiLimiter
 *   - createComputeWriteLimiter / computeWriteLimiter
 *   - createAdminWriteLimiter / adminWriteLimiter
 *   - createAdminReadLimiter / adminReadLimiter
 *   - createWebhookLimiter / webhookLimiter
 *   - createAuthActionLimiter / authActionLimiter
 *   - createDbCrudLimiter / dbCrudLimiter
 *   - createTileReadLimiter / tileReadLimiter
 *   - Existing service limiters (impersonateLimiter, proxyLimiter,
 *     cctCadastreLimiter, searchLimiter, adminBootstrapLimiter,
 *     tenantBrandingReadLimiter, registerTenantLimiter, autoProvisionLimiter,
 *     invitePreviewLimiter, billingLimiter, pmtilesDescriptorLimiter)
 *
 * DEPENDENCIES:
 *   - express (Request, RequestHandler types)
 *   - express-rate-limit
 *
 * DATA FLOW:
 *   Input: Incoming HTTP request on /api/*
 *   Output: Calls next() within quota or responds HTTP 429 with JSON error
 *           envelope and RateLimit-* headers
 * ============================================================
 */

import type { Request, RequestHandler } from 'express';
import { rateLimit, type Options } from 'express-rate-limit';

export interface RateLimitErrorBody {
  success: false;
  error: string;
  code: 'RATE_LIMITED';
  [key: string]: unknown;
}

export interface TierLimiterOverrides {
  windowMs?: number;
  max?: number;
  skip?: (req: Request) => boolean;
}

const DEFAULT_VALIDATE: Options['validate'] = {
  trustProxy: false,
  forwardedHeader: false,
};

export function buildRateLimitError(
  error: string,
  extra?: Record<string, unknown>,
): RateLimitErrorBody {
  return {
    success: false,
    error,
    code: 'RATE_LIMITED',
    ...extra,
  };
}

export function createRateLimiter(options: {
  windowMs: number;
  max: number;
  message: RateLimitErrorBody;
  skip?: (req: Request) => boolean;
}): RequestHandler {
  return rateLimit({
    windowMs: options.windowMs,
    max: options.max,
    standardHeaders: true,
    legacyHeaders: false,
    message: options.message,
    skip: options.skip,
    validate: DEFAULT_VALIDATE,
  });
}

/**
 * Returns true only for the public liveness health check endpoint (/api/health).
 * Handles both /api-mounted requests (req.path === '/health') and root-mounted
 * requests (req.path === '/api/health').
 */
export function isApiHealthPath(req: Request): boolean {
  const path = req.path;
  return (
    path === '/health' ||
    path === '/health/' ||
    path === '/api/health' ||
    path === '/api/health/'
  );
}

/**
 * Baseline /api limiter mounted right after /api CORS middleware.
 * High enough to absorb legitimate map viewport bursts (~130 req/min on proxy
 * plus tiles and UI reads) while bounding unauthenticated DoS across all routes.
 */
export function createApiBaselineLimiter(overrides?: TierLimiterOverrides): RequestHandler {
  return createRateLimiter({
    windowMs: overrides?.windowMs ?? 1 * 60 * 1000,
    max: overrides?.max ?? 600,
    message: buildRateLimitError('Too many API requests, please try again later.'),
    skip: overrides?.skip ?? isApiHealthPath,
  });
}

/**
 * AI compute tier for Gemini, agent runs/streams, spatial analysis, and
 * property dossier assembly.
 */
export function createGeminiLimiter(overrides?: TierLimiterOverrides): RequestHandler {
  return createRateLimiter({
    windowMs: overrides?.windowMs ?? 15 * 60 * 1000,
    max: overrides?.max ?? 60,
    message: buildRateLimitError(
      'Too many Gemini AI requests, please try again later.',
      { isQuotaExceeded: true },
    ),
    skip: overrides?.skip,
  });
}

/**
 * Heavy geospatial / tile recomputation and enrichment write tier.
 */
export function createComputeWriteLimiter(overrides?: TierLimiterOverrides): RequestHandler {
  return createRateLimiter({
    windowMs: overrides?.windowMs ?? 15 * 60 * 1000,
    max: overrides?.max ?? 30,
    message: buildRateLimitError('Too many geospatial processing requests, please try again later.'),
    skip: overrides?.skip,
  });
}

/**
 * Privileged administrative write tier (user creation, invites, API keys,
 * permissions, password resets, audit writes, branding mutations).
 */
export function createAdminWriteLimiter(overrides?: TierLimiterOverrides): RequestHandler {
  return createRateLimiter({
    windowMs: overrides?.windowMs ?? 15 * 60 * 1000,
    max: overrides?.max ?? 10,
    message: buildRateLimitError('Too many admin write requests, try again later.'),
    skip: overrides?.skip,
  });
}

/**
 * Administrative read tier (audit logs, auth diagnostics).
 */
export function createAdminReadLimiter(overrides?: TierLimiterOverrides): RequestHandler {
  return createRateLimiter({
    windowMs: overrides?.windowMs ?? 15 * 60 * 1000,
    max: overrides?.max ?? 60,
    message: buildRateLimitError('Too many admin read requests, try again later.'),
    skip: overrides?.skip,
  });
}

/**
 * Payment webhook tier (PayFast ITN callbacks).
 * Generous per-minute burst budget for legitimate retries while blocking
 * unauthenticated floods before DB writes or PDF generation.
 */
export function createWebhookLimiter(overrides?: TierLimiterOverrides): RequestHandler {
  return createRateLimiter({
    windowMs: overrides?.windowMs ?? 1 * 60 * 1000,
    max: overrides?.max ?? 120,
    message: buildRateLimitError('Too many webhook requests, please try again later.'),
    skip: overrides?.skip,
  });
}

/**
 * Authentication, onboarding, and invite validation tier.
 */
export function createAuthActionLimiter(overrides?: TierLimiterOverrides): RequestHandler {
  return createRateLimiter({
    windowMs: overrides?.windowMs ?? 15 * 60 * 1000,
    max: overrides?.max ?? 30,
    message: buildRateLimitError('Too many authentication or invite requests, try again later.'),
    skip: overrides?.skip,
  });
}

/**
 * Authenticated database and CRM CRUD tier (property notes, field observations,
 * property leads, workspaces, user sync, quota increments, enrichment reads).
 */
export function createDbCrudLimiter(overrides?: TierLimiterOverrides): RequestHandler {
  return createRateLimiter({
    windowMs: overrides?.windowMs ?? 1 * 60 * 1000,
    max: overrides?.max ?? 120,
    message: buildRateLimitError('Too many database requests, please try again later.'),
    skip: overrides?.skip,
  });
}

/**
 * Authenticated vector tile read tier (allows bursty map viewport pans/zooms
 * while bounding unauthenticated Firebase Auth floods).
 */
export function createTileReadLimiter(overrides?: TierLimiterOverrides): RequestHandler {
  return createRateLimiter({
    windowMs: overrides?.windowMs ?? 1 * 60 * 1000,
    max: overrides?.max ?? 300,
    message: buildRateLimitError('Too many vector tile requests, please try again later.'),
    skip: overrides?.skip,
  });
}

// ---------------------------------------------------------------------------
// Pre-built default instances used by server.ts
// ---------------------------------------------------------------------------

export const apiBaselineLimiter = createApiBaselineLimiter();
export const geminiLimiter = createGeminiLimiter();
export const computeWriteLimiter = createComputeWriteLimiter();
export const adminWriteLimiter = createAdminWriteLimiter();
export const adminReadLimiter = createAdminReadLimiter();
export const webhookLimiter = createWebhookLimiter();
export const authActionLimiter = createAuthActionLimiter();
export const dbCrudLimiter = createDbCrudLimiter();
export const tileReadLimiter = createTileReadLimiter();

export const impersonateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: buildRateLimitError('Too many impersonation requests, please try again later.'),
});

export const proxyLimiter = createRateLimiter({
  windowMs: 1 * 60 * 1000,
  // One all-layer viewport settle issues ~130 distinct POSTs (count + objectId
  // chunks per active layer), so 60/min guaranteed 429s for normal use. The
  // SSRF allowlist/DNS guard remains the security control; this limiter only
  // shapes load, and 300/min still bounds it.
  max: 300,
  message: buildRateLimitError('Too many proxy requests, try again later.', {
    message: 'Too many proxy requests, try again later.',
  }),
});

export const cctCadastreLimiter = createRateLimiter({
  windowMs: 1 * 60 * 1000,
  max: 30,
  message: buildRateLimitError('Too many cadastre requests, try again later.'),
});

export const searchLimiter = createRateLimiter({
  windowMs: 1 * 60 * 1000,
  max: 60,
  message: buildRateLimitError('Too many search requests, try again later.'),
});

export const adminBootstrapLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: buildRateLimitError('Too many bootstrap attempts, try again later.'),
});

export const tenantBrandingReadLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 120,
  message: buildRateLimitError('Too many branding requests, try again later.'),
});

export const registerTenantLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 3,
  message: buildRateLimitError('Too many tenant registrations, try again later.'),
});

export const autoProvisionLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: buildRateLimitError('Too many workspace provisioning attempts, try again later.'),
});

export const invitePreviewLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: buildRateLimitError('Too many invitation lookup attempts, try again later.', {
    valid: false,
    status: 'invalid',
  }),
});

export const billingLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: buildRateLimitError('Too many billing requests, try again later.'),
});

// Public metadata only (D-051.5-A): the archive URL is public CoCT data. The
// limiter protects the descriptor read without coupling it to authenticated app
// traffic; the client falls back to /api/tiles on any non-200 response.
export const pmtilesDescriptorLimiter = createRateLimiter({
  windowMs: 1 * 60 * 1000,
  max: 120,
  message: buildRateLimitError('Too many cadastral tile descriptor requests, try again later.', {
    message: 'Too many cadastral tile descriptor requests, try again later.',
  }),
});
