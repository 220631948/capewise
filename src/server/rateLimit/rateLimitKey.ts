/**
 * ============================================================
 * FILE: src/server/rateLimit/rateLimitKey.ts
 * PURPOSE:
 *   Provides post-auth identity key generators for express-rate-limit so
 *   authenticated high-cost endpoints enforce fair per-tenant and per-user
 *   quotas independent of shared corporate NAT IP addresses.
 *
 * RESPONSIBILITIES:
 *   - Extract verified tenantId and uid from Express req.auth populated by
 *     requireAuth() or adminRequireRole()
 *   - Produce deterministic, scoped rate-limit keys that isolate tenants and
 *     users behind shared office IPs
 *
 * ARCHITECTURE ROLE:
 *   Consumed by post-auth tiered rate limiters in server.ts (AI analysis,
 *   property dossier, tile recomputation, admin mutations).
 *
 * KEY ELEMENTS:
 *   - AuthenticatedRateLimitRequest
 *   - createTenantUserKeyGenerator(scope)
 *   - createTenantKeyGenerator(scope)
 *
 * DEPENDENCIES:
 *   - express (Request type only)
 *
 * DATA FLOW:
 *   Input: Express Request with req.auth populated by authGuard middleware
 *   Output: Deterministic string key (`<scope>:t:<tenantId>:u:<uid>`)
 *
 * CHANGE NOTES:
 *   - Never reads caller-supplied headers (x-tenant-id, x-user-id) or req.body;
 *     keys strictly from verified Firebase Auth claims attached to req.auth.
 *   - Matches and extends the verified identity keying precedent in
 *     src/server/routes/importRoutes.ts.
 *
 * AI AGENT NOTES:
 *   - Post-auth limiters using these key generators MUST be mounted AFTER
 *     requireAuth() or adminRequireRole(), paired with a pre-auth IP limiter
 *     mounted BEFORE auth.
 * ============================================================
 */

import type { Request } from 'express';

export interface AuthenticatedRateLimitRequest extends Request {
  auth?: {
    decodedToken?: {
      uid?: string;
    };
    identity?: {
      uid?: string | null;
      tenantId?: string | null;
    };
  };
}

function sanitizeKeySegment(value: string): string {
  return value.trim().replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 128);
}

/**
 * Generates a post-auth rate-limit key scoped by verified tenantId and uid.
 * Prevents one user or tenant behind a shared corporate NAT IP from starving
 * another tenant on expensive AI, dossier, or admin mutation endpoints.
 */
export function createTenantUserKeyGenerator(scope: string): (req: Request) => string {
  const safeScope = sanitizeKeySegment(scope) || 'default';
  return (req: Request): string => {
    const auth = (req as AuthenticatedRateLimitRequest).auth;
    const rawTenant = auth?.identity?.tenantId;
    const rawUid = auth?.identity?.uid || auth?.decodedToken?.uid;

    const tenantPart =
      typeof rawTenant === 'string' && rawTenant.trim().length > 0
        ? sanitizeKeySegment(rawTenant)
        : 'no-tenant';
    const uidPart =
      typeof rawUid === 'string' && rawUid.trim().length > 0
        ? sanitizeKeySegment(rawUid)
        : 'anonymous';

    return `${safeScope}:t:${tenantPart}:u:${uidPart}`;
  };
}

/**
 * Generates a post-auth rate-limit key scoped strictly by verified workspace
 * tenantId (falling back to verified uid for personal/tenantless accounts).
 */
export function createTenantKeyGenerator(scope: string): (req: Request) => string {
  const safeScope = sanitizeKeySegment(scope) || 'default';
  return (req: Request): string => {
    const auth = (req as AuthenticatedRateLimitRequest).auth;
    const rawTenant = auth?.identity?.tenantId;
    if (typeof rawTenant === 'string' && rawTenant.trim().length > 0) {
      return `${safeScope}:t:${sanitizeKeySegment(rawTenant)}`;
    }
    const rawUid = auth?.identity?.uid || auth?.decodedToken?.uid;
    if (typeof rawUid === 'string' && rawUid.trim().length > 0) {
      return `${safeScope}:u:${sanitizeKeySegment(rawUid)}`;
    }
    return `${safeScope}:anonymous`;
  };
}
