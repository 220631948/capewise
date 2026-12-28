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
 *   - 2026-12-27: Added AuthenticationError and resolveActiveAuthClaims so
 *     disabled/deleted accounts fail closed with 401 in createRequireAuth and
 *     enforceSearchAccess while unexpected provider errors propagate as 500.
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

export class AuthenticationError extends Error {
  readonly status = 401;
  readonly code: string;

  constructor(message: string, code = 'UNAUTHENTICATED') {
    super(message);
    this.name = 'AuthenticationError';
    this.code = code;
  }
}

export interface AuthUserLookupProvider {
  getUser: (uid: string) => Promise<{
    disabled?: boolean;
    customClaims?: Record<string, unknown>;
  }>;
}

/**
 * Resolves live custom claims for a verified token UID directly from Firebase
 * Auth, rejecting disabled or deleted accounts with AuthenticationError (401)
 * and propagating unexpected provider failures (500). Never falls back to stale
 * JWT claims or Firestore profiles.
 */
export async function resolveActiveAuthClaims(
  uid: unknown,
  adminAuth: AuthUserLookupProvider | null | undefined,
): Promise<Record<string, unknown>> {
  if (!adminAuth) {
    throw new Error('Firebase Admin Auth not initialized');
  }
  if (typeof uid !== 'string' || !uid.trim()) {
    throw new AuthenticationError('Invalid token: missing uid', 'auth/invalid-uid');
  }
  let authUser: { disabled?: boolean; customClaims?: Record<string, unknown> };
  try {
    authUser = await adminAuth.getUser(uid);
  } catch (err: unknown) {
    const errLike = err as { code?: unknown; errorInfo?: { code?: unknown } } | null;
    const errCode =
      typeof errLike?.code === 'string'
        ? errLike.code
        : typeof errLike?.errorInfo?.code === 'string'
          ? errLike.errorInfo.code
          : null;
    if (errCode === 'auth/user-not-found') {
      throw new AuthenticationError('User account no longer exists', 'auth/user-not-found');
    }
    throw err;
  }
  if (!authUser || authUser.disabled === true) {
    throw new AuthenticationError('User account is disabled', 'auth/user-disabled');
  }
  return authUser.customClaims && typeof authUser.customClaims === 'object'
    ? authUser.customClaims
    : {};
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
      let identity: RequesterIdentity;
      try {
        identity = await deps.resolveIdentity(decoded);
      } catch (err) {
        if (err instanceof AuthenticationError) {
          res.status(401).json({
            error: err.message,
            ...(options.structuredErrors ? { code: 'UNAUTHENTICATED' } : {}),
          });
          return;
        }
        throw err;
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
  let identity: RequesterIdentity;
  try {
    identity = await deps.resolveIdentity(decoded);
  } catch (err) {
    if (err instanceof AuthenticationError) {
      return { allowed: false, status: 401, error: err.message };
    }
    throw err;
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

