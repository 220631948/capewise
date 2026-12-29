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
 *   - 2026-12-24: Added resolveEffectiveTargetClaims for fail-closed merging of
 *     Firebase Auth customClaims and Firestore users/{uid} profile data in
 *     POST /api/add-member target authorization checks.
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
  impersonatedBy?: string | null;
  impersonatorRole?: string | null;
  impersonationReadOnly?: boolean;
  impersonationExpiresAt?: number | null;
  impersonationSessionId?: string | null;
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
  isSessionRevoked?: (sessionId: string) => Promise<boolean>;
  nowSeconds?: () => number;
}

const MUTATING_HTTP_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const STOP_IMPERSONATION_PATHS = new Set([
  '/api/stop-impersonation',
  '/api/auth/stop-impersonation',
]);

export interface ImpersonationGuardDecision {
  allowed: boolean;
  status?: 401 | 403;
  code?: 'IMPERSONATION_EXPIRED' | 'IMPERSONATION_REVOKED' | 'IMPERSONATION_READ_ONLY';
  error?: string;
}

function getNormalizedRequestPath(req: Request): string {
  const raw =
    (typeof req.originalUrl === 'string' && req.originalUrl) ||
    `${typeof req.baseUrl === 'string' ? req.baseUrl : ''}${typeof req.path === 'string' ? req.path : ''}`;
  const withoutQuery = raw.split('?')[0] || '';
  return withoutQuery.endsWith('/') && withoutQuery.length > 1
    ? withoutQuery.slice(0, -1)
    : withoutQuery;
}

export async function evaluateImpersonationGuard(
  req: Request,
  identity: RequesterIdentity,
  decodedToken: DecodedIdToken,
  deps?: Pick<AuthGuardDeps, 'isSessionRevoked' | 'nowSeconds'>
): Promise<ImpersonationGuardDecision> {
  const tokenRecord = (decodedToken ?? {}) as Record<string, unknown>;
  const impersonatedBy =
    (typeof identity.impersonatedBy === 'string' && identity.impersonatedBy.trim()) ||
    (typeof tokenRecord.impersonatedBy === 'string' && tokenRecord.impersonatedBy.trim()) ||
    null;

  if (!impersonatedBy) {
    return { allowed: true };
  }

  const sessionId =
    (typeof identity.impersonationSessionId === 'string' && identity.impersonationSessionId.trim()) ||
    (typeof tokenRecord.impersonationSessionId === 'string' && tokenRecord.impersonationSessionId.trim()) ||
    null;

  if (sessionId && deps?.isSessionRevoked) {
    const revoked = await deps.isSessionRevoked(sessionId);
    if (revoked) {
      return {
        allowed: false,
        status: 401,
        code: 'IMPERSONATION_REVOKED',
        error: 'Impersonation session has been revoked',
      };
    }
  }

  const requestPath = getNormalizedRequestPath(req);
  const isStopRoute = STOP_IMPERSONATION_PATHS.has(requestPath);

  const rawExpiresAt =
    typeof identity.impersonationExpiresAt === 'number'
      ? identity.impersonationExpiresAt
      : typeof tokenRecord.impersonationExpiresAt === 'number'
        ? tokenRecord.impersonationExpiresAt
        : null;

  const nowSec = deps?.nowSeconds ? deps.nowSeconds() : Math.floor(Date.now() / 1000);
  if (!isStopRoute && rawExpiresAt !== null && Number.isFinite(rawExpiresAt) && rawExpiresAt <= nowSec) {
    return {
      allowed: false,
      status: 401,
      code: 'IMPERSONATION_EXPIRED',
      error: 'Impersonation session has expired',
    };
  }

  const isReadOnly =
    identity.impersonationReadOnly === true || tokenRecord.impersonationReadOnly === true;
  const method = (typeof req.method === 'string' ? req.method : 'GET').toUpperCase();

  if (isReadOnly && MUTATING_HTTP_METHODS.has(method) && !isStopRoute) {
    return {
      allowed: false,
      status: 403,
      code: 'IMPERSONATION_READ_ONLY',
      error: 'Impersonation session is read-only; mutating operations are not permitted',
    };
  }

  return { allowed: true };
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
      const impDecision = await evaluateImpersonationGuard(req, identity, decoded, deps);
      if (!impDecision.allowed) {
        res.status(impDecision.status ?? 403).json({
          error: impDecision.error ?? 'Impersonation policy violation',
          ...(impDecision.code ? { code: impDecision.code } : {}),
        });
        return;
      }
      (req as AuthedRequest).auth = { decodedToken: decoded, identity };
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function createRequireRole(
  roles: readonly string[],
  deps: AuthGuardDeps
): RequestHandler {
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
      return { allowed: false, status: 401, error: 'authentication required for tenant-scoped search' };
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
  const impDecision = await evaluateImpersonationGuard(req, identity, decoded, deps);
  if (!impDecision.allowed) {
    return {
      allowed: false,
      status: impDecision.status ?? 403,
      error: impDecision.error ?? 'Impersonation policy violation',
    };
  }
  if (tenantId && !identity.isSuperAdmin && identity.tenantId !== tenantId) {
    return { allowed: false, status: 403, error: 'requester identity does not match requested tenant' };
  }
  return { allowed: true, identity, decodedToken: decoded };
}

export const SUPER_ADMIN_ROLES: readonly string[] = ['super_admin', 'superadmin'];

export interface TargetClaimsLike {
  role?: unknown;
  isSuperAdmin?: unknown;
  superadmin?: unknown;
  tenantId?: unknown;
  [key: string]: unknown;
}

export function normalizeRoleName(role: unknown): string {
  if (typeof role !== 'string') return '';
  const trimmed = role.trim().toLowerCase();
  return trimmed === 'superadmin' ? 'super_admin' : trimmed;
}

export function isSuperAdminClaims(claims: TargetClaimsLike | null | undefined): boolean {
  if (!claims || typeof claims !== 'object') return false;
  if (claims.isSuperAdmin === true || claims.superadmin === true) return true;
  const normalized = normalizeRoleName(claims.role);
  return SUPER_ADMIN_ROLES.includes(normalized);
}

/**
 * Numeric privilege tier for comparing caller and target claims.
 * Higher number = strictly higher privilege:
 *   4: super_admin (or isSuperAdmin/superadmin flag)
 *   3: owner
 *   2: tenant_admin
 *   1: standard_user / other non-admin role
 *   0: none / missing
 */
export function getPrivilegeTier(claims: TargetClaimsLike | null | undefined): number {
  if (!claims || typeof claims !== 'object') return 0;
  if (isSuperAdminClaims(claims)) return 4;
  const normalized = normalizeRoleName(claims.role);
  if (normalized === 'owner') return 3;
  if (normalized === 'tenant_admin') return 2;
  if (normalized) return 1;
  return 0;
}

export interface AdminTargetAccessDecision {
  allowed: boolean;
  status?: 403;
  reason?: 'tenant_mismatch' | 'target_super_admin' | 'target_higher_privilege';
  error?: string;
}

/**
 * Shared target-privilege and tenant-scoping guard for admin operations
 * targeting another user account (impersonation, forced password reset, etc.).
 *
 * Platform super_admin callers are always allowed. Non-super-admin callers
 * must have a non-empty tenantId matching the target's non-empty tenantId,
 * and may never target a super_admin or any account with a higher privilege tier.
 */
export function evaluateAdminTargetAccess(
  caller: Pick<RequesterIdentity, 'isSuperAdmin' | 'role' | 'tenantId'>,
  targetClaims: TargetClaimsLike | null | undefined,
  actionLabel = 'manage'
): AdminTargetAccessDecision {
  if (caller.isSuperAdmin) {
    return { allowed: true };
  }

  const callerTenantId =
    typeof caller.tenantId === 'string' && caller.tenantId.trim() ? caller.tenantId.trim() : null;
  const targetTenantId =
    typeof targetClaims?.tenantId === 'string' && targetClaims.tenantId.trim()
      ? targetClaims.tenantId.trim()
      : null;

  if (!callerTenantId || !targetTenantId || callerTenantId !== targetTenantId) {
    return {
      allowed: false,
      status: 403,
      reason: 'tenant_mismatch',
      error: `Forbidden: Cannot ${actionLabel} a user from a different tenant`,
    };
  }

  if (isSuperAdminClaims(targetClaims)) {
    return {
      allowed: false,
      status: 403,
      reason: 'target_super_admin',
      error: `Forbidden: Cannot ${actionLabel} a super_admin account`,
    };
  }

  const callerTier = getPrivilegeTier({
    role: caller.role,
    isSuperAdmin: caller.isSuperAdmin,
  });
  const targetTier = getPrivilegeTier(targetClaims);

  if (targetTier > callerTier) {
    return {
      allowed: false,
      status: 403,
      reason: 'target_higher_privilege',
      error: `Forbidden: Cannot ${actionLabel} a user with higher privileges`,
    };
  }

  return { allowed: true };
}

/**
 * Merges Firebase Auth customClaims and Firestore users/{uid} profile data
 * into a single fail-closed TargetClaimsLike view for evaluateAdminTargetAccess:
 * - Privilege takes the higher tier across both sources (treating super_admin /
 *   superadmin / isSuperAdmin in either source as authoritative).
 * - tenantId is preserved only when BOTH sources contain a non-empty tenantId
 *   and they match; otherwise tenantId is null so non-super-admin callers are
 *   denied fail-closed on unassigned or drifted accounts.
 */
export function resolveEffectiveTargetClaims(
  authClaims: TargetClaimsLike | null | undefined,
  profileClaims: TargetClaimsLike | null | undefined
): TargetClaimsLike {
  const authIsSuper = isSuperAdminClaims(authClaims);
  const profileIsSuper = isSuperAdminClaims(profileClaims);
  const isSuper = authIsSuper || profileIsSuper;

  const authTier = getPrivilegeTier(authClaims);
  const profileTier = getPrivilegeTier(profileClaims);

  let effectiveRole: unknown;
  if (isSuper) {
    effectiveRole = 'super_admin';
  } else if (profileTier > authTier) {
    effectiveRole = profileClaims?.role;
  } else {
    effectiveRole = authClaims?.role;
  }

  const authTenantId =
    typeof authClaims?.tenantId === 'string' && authClaims.tenantId.trim()
      ? authClaims.tenantId.trim()
      : null;
  const profileTenantId =
    typeof profileClaims?.tenantId === 'string' && profileClaims.tenantId.trim()
      ? profileClaims.tenantId.trim()
      : null;

  const effectiveTenantId =
    authTenantId && profileTenantId && authTenantId === profileTenantId ? authTenantId : null;

  return {
    role: effectiveRole,
    isSuperAdmin: isSuper,
    tenantId: effectiveTenantId,
  };
}

