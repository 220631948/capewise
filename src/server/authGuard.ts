/**
 * ============================================================
 * FILE: src/server/authGuard.ts
 * PURPOSE:
 *   Phase 1 shared authentication/authorization guard for the Express
 *   API surface. Wraps the claims-first identity resolver pattern
 *   (resolveRequesterIdentity in server.ts) behind a declarative
 *   middleware pair so routes adopt one auditable authorization path
 *   instead of ad-hoc inline checks.
 *
 * RESPONSIBILITIES:
 *   - Extract and verify Bearer tokens (401 on missing/invalid)
 *   - Resolve requester identity through an injected claims-first resolver
 *   - Enforce role allow-lists (403 on disallowed role)
 *   - Attach the decoded token and identity to the request for
 *     downstream tenant-ownership checks
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts route handlers (requireAuth/adminRequireRole
 *   middleware plus the Phase C inline enforceSearchAccess gate on
 *   /api/search). Verification and identity resolution are injected deps,
 *   so unit tests run without Firebase credentials or a live server.
 *
 * KEY ELEMENTS:
 *   - AuthGuardDeps { verifyToken, resolveIdentity }
 *   - RequesterIdentity, AuthedRequest
 *   - extractBearerToken, createRequireAuth, createRequireRole
 *   - SearchAccessDecision, enforceSearchAccess
 *
 * DEPENDENCIES:
 *   - express, firebase-admin/auth (type imports only; erased at runtime)
 *   - No runtime imports; all behaviour supplied via AuthGuardDeps
 *
 * DATA FLOW:
 *   Input: Authorization: Bearer <idToken> header on an Express request
 *   Output: req.auth = { decodedToken, identity } on success; 401/403
 *           JSON error responses on rejection; next() on pass; resolver
 *           failures forwarded to Express error handling (500).
 *
 * CHANGE NOTES:
 *   - 2026-10-15: PermitWise can opt into structured UNAUTHENTICATED
 *     codes and nonempty-uid validation; default callers retain their bodies.
 *   - Role decisions read resolver output (verified claims first), never
 *     email/address identity; isSuperAdmin from verified claims always
 *     satisfies createRequireRole.
 *   - A resolver failure after successful token verification surfaces as
 *     500 via next(err), not 401 - the token was valid, only the profile
 *     lookup failed.
 *   - RequesterIdentity.role is string|null to mirror the claims-first
 *     resolver: a deny-by-default caller with no role resolves to null
 *     and can never satisfy a role allow-list.
 *   - enforceSearchAccess (Phase C): tenant-scoped search needs a verified
 *     identity (401/403); the no-token + no-tenantId path stays anonymous
 *     for public municipal search. Deps are injected so behaviour tests
 *     run without Firebase Admin credentials (plan 2.5).
 *
 * AI AGENT NOTES:
 *   - Never reintroduce email-keyed role elevation (plan section 2.1).
 *   - Keep this module dependency-free of live Firebase initialisation so
 *     the node test runner can import it with zero side effects.
 * ============================================================
 */
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';

export interface RequesterIdentity {
  role: string | null;
  uid: string | null;
  email: string | null;
  isSuperAdmin: boolean;
  tenantId?: string | null;
}

export interface AuthedRequest extends Request {
  auth: {
    decodedToken: DecodedIdToken;
    identity: RequesterIdentity;
  };
}

export interface AuthGuardDeps {
  verifyToken: (idToken: string) => Promise<DecodedIdToken>;
  resolveIdentity: (decoded: DecodedIdToken) => Promise<RequesterIdentity>;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export function createRequireAuth(
  deps: AuthGuardDeps,
  options: { structuredErrors?: boolean } = {}
): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({
          error: 'missing bearer token',
          ...(options.structuredErrors ? { code: 'UNAUTHENTICATED' } : {}),
        });
        return;
      }
      let decoded: DecodedIdToken;
      try {
        decoded = await deps.verifyToken(token);
        if (options.structuredErrors && (typeof decoded?.uid !== 'string' || !decoded.uid.trim())) {
          throw new Error('Invalid verified principal');
        }
      } catch {
        res.status(401).json({
          error: 'invalid or expired token',
          ...(options.structuredErrors ? { code: 'UNAUTHENTICATED' } : {}),
        });
        return;
      }
      const identity = await deps.resolveIdentity(decoded);
      (req as AuthedRequest).auth = { decodedToken: decoded, identity };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function createRequireRole(roles: readonly string[], deps: AuthGuardDeps): RequestHandler {
  const authenticate = createRequireAuth(deps);
  return (req: Request, res: Response, next: NextFunction) => {
    authenticate(req, res, (err?: unknown) => {
      if (err) {
        next(err);
        return;
      }
      if (res.headersSent) return;
      const { identity } = (req as AuthedRequest).auth;
      if (!identity.isSuperAdmin && (identity.role === null || !roles.includes(identity.role))) {
        res.status(403).json({ error: 'insufficient role' });
        return;
      }
      next();
    });
  };
}

export type SearchAccessDecision =
  | { allowed: true; identity: RequesterIdentity | null; decodedToken?: DecodedIdToken }
  | { allowed: false; status: number; error: string };

/**
 * Verified-identity gate for tenant-scoped search (plan 2.5).
 *
 * No token: allowed only for the public municipal path (no tenantId);
 * a tenantId without credentials is 401. Invalid token is 401. Identity
 * that does not match the requested tenant (unless super_admin) is 403.
 * resolveIdentity failures are NOT mapped to 401 — they surface as 500
 * via the caller (authentication fault ≠ absence of credentials).
 */
export async function enforceSearchAccess(
  req: Request,
  tenantId: string | undefined,
  deps: AuthGuardDeps
): Promise<SearchAccessDecision> {
  const token = extractBearerToken(req);
  if (!token) {
    if (tenantId) {
      return {
        allowed: false,
        status: 401,
        error: 'authentication required for tenant-scoped search',
      };
    }
    return { allowed: true, identity: null };
  }
  let decoded: DecodedIdToken;
  try {
    decoded = await deps.verifyToken(token);
  } catch {
    return { allowed: false, status: 401, error: 'invalid or expired token' };
  }
  const identity = await deps.resolveIdentity(decoded);
  if (tenantId && !identity.isSuperAdmin && identity.tenantId !== tenantId) {
    return {
      allowed: false,
      status: 403,
      error: 'requester identity does not match requested tenant',
    };
  }
  return { allowed: true, identity, decodedToken: decoded };
}
