/**
 * ============================================================
 * FILE: src/server/routes/adminTargetHandlers.ts
 * PURPOSE:
 *   Dependency-injected Express handlers for admin operations that target
 *   another user account (user pre-flight existence check, user impersonation,
 *   and forced password reset).
 *
 * RESPONSIBILITIES:
 *   - Enforce tenant scoping (non-empty matching tenantId) for non-super-admin callers
 *   - Return uniform HTTP 200 { exists: false } for non-existent and cross-tenant
 *     UIDs in check-user-exists to prevent cross-tenant account enumeration (CWE-203)
 *   - Enforce target privilege checks via evaluateAdminTargetAccess so non-super-admin
 *     callers cannot impersonate or reset passwords of super_admin or higher-privilege accounts
 *   - Keep side effects (impersonation logs, custom tokens, refresh token revocation,
 *     password reset links) strictly gated behind target authorization
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts for POST /api/auth/check-user-exists, POST /api/impersonate,
 *   POST /api/auth/impersonate, and POST /api/admin/force-password-reset. Pure dependency
 *   injection allows HTTP regression tests in scripts/security-regression.test.ts to
 *   exercise the exact production handlers without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - createCheckUserExistsHandler(deps)
 *   - createImpersonateHandler(deps)
 *   - createForcePasswordResetHandler(deps)
 *
 * DEPENDENCIES:
 *   - express (type imports only)
 *   - ../authGuard (AuthedRequest, evaluateAdminTargetAccess)
 *   - ../http/sendSafeError (sendSafeError)
 *
 * DATA FLOW:
 *   Input: Authenticated Express request with targetUid or uid in req.body
 *   Output: 400 on missing target, 403 on unauthorized role/tenant/privilege,
 *           404 on missing user (impersonate), 200 with exists/uid, viewAsToken, or resetLink
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to enforce target-privilege checks in impersonateHandler
 *     and POST /api/admin/force-password-reset (CWE-269 privilege escalation fix).
 *   - 2026-12-29: Added createCheckUserExistsHandler returning uniform HTTP 200
 *     { exists: false } for missing and cross-tenant UIDs (CWE-203 fix).
 *
 * AI AGENT NOTES:
 *   - Never bypass evaluateAdminTargetAccess for non-super-admin callers.
 *   - Always return 403 before mutating logs, revoking tokens, or issuing links/tokens.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import {
  evaluateAdminTargetAccess,
  extractViewAsToken,
  type AuthedRequest,
  type TargetClaimsLike,
} from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  VIEW_AS_TTL_MS,
  createViewAsToken,
  generateViewAsSessionId,
  parseViewAsToken,
  type ViewAsSessionRecord,
} from '../viewAsSession.ts';

export interface TargetUserRecord {
  uid: string;
  email?: string;
  customClaims?: TargetClaimsLike;
}

export interface ImpersonationLogEntry {
  action: 'impersonation_start' | 'impersonation_stop';
  adminUid: string;
  targetUid: string;
  sessionId: string;
  justification: string;
  ip: string | null;
  userAgent: string | null;
  durationMs: number;
  extra: {
    adminEmail: string | null;
    targetEmail: string | null;
    mode: 'read-only';
  };
}

export interface ImpersonateHandlerDeps {
  isInitialized: () => boolean;
  verifyOrProvisionUser?: (targetUid: string) => Promise<TargetUserRecord | null>;
  getUser: (uid: string) => Promise<TargetUserRecord>;
  createSession: (session: ViewAsSessionRecord) => Promise<void>;
  logImpersonation: (entry: ImpersonationLogEntry) => Promise<void>;
  logAuditEvent?: (entry: ImpersonationLogEntry, adminRole: string | null, tenantId: string | null) => Promise<void>;
  forbiddenRoleError?: (role: string | null) => string;
  now?: () => number;
}

export interface StopImpersonationHandlerDeps {
  isInitialized: () => boolean;
  getSession: (sessionId: string) => Promise<ViewAsSessionRecord | null>;
  endSession: (sessionId: string, endedAt: string, durationMs: number) => Promise<void>;
  logImpersonation: (entry: ImpersonationLogEntry) => Promise<void>;
  logAuditEvent?: (entry: ImpersonationLogEntry, adminRole: string | null, tenantId: string | null) => Promise<void>;
  now?: () => number;
}

export interface ForcePasswordResetHandlerDeps {
  isInitialized: () => boolean;
  getUser: (uid: string) => Promise<TargetUserRecord>;
  revokeRefreshTokens: (uid: string) => Promise<void>;
  generatePasswordResetLink: (email: string) => Promise<string>;
}

export interface CheckUserExistsHandlerDeps {
  isInitialized: () => boolean;
  verifyOrProvisionUser: (targetUid: string) => Promise<TargetUserRecord | null>;
  getUser: (uid: string) => Promise<TargetUserRecord>;
}

const MAX_JUSTIFICATION_LENGTH = 500;

function extractClientIp(req: Request): string | null {
  if (typeof req.ip === 'string' && req.ip.trim()) {
    return req.ip.trim();
  }
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return null;
}

function extractUserAgent(req: Request): string | null {
  const ua = req.headers['user-agent'];
  if (typeof ua === 'string' && ua.trim()) {
    return ua.trim();
  }
  return null;
}

export function createImpersonateHandler(deps: ImpersonateHandlerDeps): RequestHandler {
  return async (req: Request, res: Response, _next) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }
    const { targetUid, justification: rawJustification } = (req.body ?? {}) as {
      targetUid?: unknown;
      justification?: unknown;
    };

    if (typeof targetUid !== 'string' || !targetUid.trim()) {
      return res.status(400).json({ error: 'Missing targetUid' });
    }

    const justification =
      typeof rawJustification === 'string' ? rawJustification.trim() : '';
    if (!justification) {
      return res.status(400).json({
        error: 'A non-empty justification or ticket reference is required to start a View-As session',
        code: 'JUSTIFICATION_REQUIRED',
      });
    }
    if (justification.length > MAX_JUSTIFICATION_LENGTH) {
      return res.status(400).json({
        error: `Justification must be at most ${MAX_JUSTIFICATION_LENGTH} characters`,
        code: 'JUSTIFICATION_TOO_LONG',
      });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const adminUid = decodedToken.uid;
      const adminEmail = identity.email ?? decodedToken.email ?? null;

      const { role, isSuperAdmin: isSuper } = identity;
      const isTenantAdmin = role === 'tenant_admin' || role === 'owner';

      if (!isSuper && !isTenantAdmin) {
        console.warn(`[IMPERSONATION] Rejected request from uid: ${adminUid}, role: ${role}`);
        const msg = deps.forbiddenRoleError
          ? deps.forbiddenRoleError(role)
          : `Only administrators can impersonate. Detected role: ${role}`;
        return res.status(403).json({ error: msg });
      }

      const trimmedTargetUid = targetUid.trim();

      // Auto-provisioning creates new Auth accounts, so it is reserved for
      // platform admins. A tenant admin may only impersonate an account that
      // already exists inside their own tenant, checked just below.
      let targetUser: TargetUserRecord | null = null;
      if (isSuper && deps.verifyOrProvisionUser) {
        try {
          targetUser = await deps.verifyOrProvisionUser(trimmedTargetUid);
        } catch (verifyErr: unknown) {
          const msg = verifyErr instanceof Error ? verifyErr.message : String(verifyErr);
          const safeTargetUidForLog = trimmedTargetUid.replace(/[\r\n]/g, '');
          console.warn(
            '[IMPERSONATION] verifyOrProvisionUser warning for %s: %s',
            safeTargetUidForLog,
            msg
          );
        }
      }

      if (!targetUser) {
        try {
          targetUser = await deps.getUser(trimmedTargetUid);
        } catch {
          return res.status(404).json({
            success: false,
            error: `User account '${trimmedTargetUid}' does not exist or could not be provisioned. View-As aborted.`,
          });
        }
      }

      const targetClaims = targetUser.customClaims || {};
      const targetTenantId =
        typeof targetClaims.tenantId === 'string' && targetClaims.tenantId.trim()
          ? targetClaims.tenantId.trim()
          : null;
      const targetRole =
        typeof targetClaims.role === 'string' && targetClaims.role.trim()
          ? targetClaims.role.trim()
          : 'standard_user';

      const access = evaluateAdminTargetAccess(identity, targetClaims, 'impersonate');
      if (!access.allowed) {
        return res.status(access.status ?? 403).json({ error: access.error ?? 'Forbidden' });
      }

      const nowMs = deps.now ? deps.now() : Date.now();
      const createdAt = new Date(nowMs).toISOString();
      const expiresAt = new Date(nowMs + VIEW_AS_TTL_MS).toISOString();
      const sessionId = generateViewAsSessionId();
      const viewAsToken = createViewAsToken(sessionId);
      const ip = extractClientIp(req);
      const userAgent = extractUserAgent(req);

      const sessionRecord: ViewAsSessionRecord = {
        sessionId,
        adminUid,
        adminEmail,
        adminRole: role,
        targetUid: targetUser.uid,
        targetEmail: targetUser.email ?? null,
        targetRole,
        targetTenantId,
        justification,
        mode: 'read-only',
        createdAt,
        expiresAt,
        status: 'active',
        ip,
        userAgent,
      };

      await deps.createSession(sessionRecord);

      const logEntry: ImpersonationLogEntry = {
        action: 'impersonation_start',
        adminUid,
        targetUid: targetUser.uid,
        sessionId,
        justification,
        ip,
        userAgent,
        durationMs: 0,
        extra: {
          adminEmail,
          targetEmail: targetUser.email ?? null,
          mode: 'read-only',
        },
      };

      await deps.logImpersonation(logEntry);
      if (deps.logAuditEvent) {
        await deps.logAuditEvent(logEntry, role, isSuper ? null : (identity.tenantId ?? null));
      }

      res.json({
        viewAsToken,
        sessionId,
        expiresAt,
        mode: 'read-only',
        justification,
        target: {
          uid: targetUser.uid,
          email: targetUser.email ?? null,
          role: targetRole,
          tenantId: targetTenantId,
        },
      });
    } catch (err: unknown) {
      console.error('[IMPERSONATION_ERROR]', err);
      sendSafeError(res, err);
    }
  };
}

export function createStopImpersonationHandler(
  deps: StopImpersonationHandlerDeps
): RequestHandler {
  return async (req: Request, res: Response, _next) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    try {
      const { decodedToken, identity, effectiveTarget } = (req as AuthedRequest).auth;
      const adminUid = decodedToken.uid;
      const body = (req.body ?? {}) as { viewAsToken?: unknown; sessionId?: unknown };

      let sessionId: string | null = effectiveTarget?.sessionId ?? null;
      if (!sessionId) {
        const headerToken = extractViewAsToken(req);
        const bodyToken =
          typeof body.viewAsToken === 'string' && body.viewAsToken.trim()
            ? body.viewAsToken.trim()
            : null;
        const rawToken = headerToken || bodyToken;
        if (rawToken) {
          const parsed = parseViewAsToken(rawToken);
          if (parsed.valid) {
            sessionId = parsed.sessionId;
          }
        } else if (typeof body.sessionId === 'string' && body.sessionId.trim()) {
          sessionId = body.sessionId.trim();
        }
      }

      if (!sessionId) {
        return res.status(400).json({ error: 'Missing active View-As session token or sessionId' });
      }

      const session = await deps.getSession(sessionId);
      if (!session) {
        return res.status(404).json({ error: 'View-As session not found' });
      }

      if (session.adminUid !== adminUid && !identity.isSuperAdmin) {
        return res.status(403).json({
          error: 'Forbidden: Cannot end another administrator\'s View-As session',
        });
      }

      const nowMs = deps.now ? deps.now() : Date.now();
      const endedAt = new Date(nowMs).toISOString();
      const createdAtMs = Date.parse(session.createdAt);
      const durationMs = Number.isFinite(createdAtMs) ? Math.max(0, nowMs - createdAtMs) : 0;

      if (session.status !== 'ended') {
        await deps.endSession(sessionId, endedAt, durationMs);
      }

      const ip = extractClientIp(req);
      const userAgent = extractUserAgent(req);
      const adminEmail = identity.email ?? decodedToken.email ?? session.adminEmail ?? null;

      const logEntry: ImpersonationLogEntry = {
        action: 'impersonation_stop',
        adminUid: session.adminUid,
        targetUid: session.targetUid,
        sessionId: session.sessionId,
        justification: session.justification,
        ip,
        userAgent,
        durationMs,
        extra: {
          adminEmail,
          targetEmail: session.targetEmail ?? null,
          mode: 'read-only',
        },
      };

      await deps.logImpersonation(logEntry);
      if (deps.logAuditEvent) {
        await deps.logAuditEvent(
          logEntry,
          identity.role,
          identity.isSuperAdmin ? null : (identity.tenantId ?? null)
        );
      }

      res.json({
        success: true,
        sessionId: session.sessionId,
        endedAt,
        durationMs,
      });
    } catch (err: unknown) {
      console.error('STOP_IMPERSONATION_ERROR', err);
      sendSafeError(res, err);
    }
  };
}

export function createForcePasswordResetHandler(
  deps: ForcePasswordResetHandlerDeps
): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const { uid } = req.body ?? {};
    if (!uid) {
      return res.status(400).json({ error: 'Missing required parameter: uid' });
    }

    try {
      const targetUserRecord = await deps.getUser(uid);
      const targetClaims = targetUserRecord.customClaims || {};

      const access = evaluateAdminTargetAccess(identity, targetClaims, 'reset password for');
      if (!access.allowed) {
        return res.status(access.status ?? 403).json({ error: access.error ?? 'Forbidden' });
      }

      await deps.revokeRefreshTokens(uid);

      const resetLink = await deps.generatePasswordResetLink(targetUserRecord.email as string);

      res.json({
        success: true,
        resetLink,
        message: 'Refresh tokens revoked and reset link generated',
      });
    } catch (err: unknown) {
      console.error('Password Reset Error', err);
      sendSafeError(res, err);
    }
  };
}

export function createCheckUserExistsHandler(
  deps: CheckUserExistsHandlerDeps
): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }
    const { targetUid } = (req.body ?? {}) as { targetUid?: unknown };
    if (typeof targetUid !== 'string' || !targetUid) {
      return res.status(400).json({ error: 'Missing targetUid or authorization header' });
    }

    // Bearer verify + identity resolution handled by requireAuth (Phase 2).
    try {
      const {
        role,
        tenantId: requesterTenantId,
        isSuperAdmin: isSuper,
      } = (req as AuthedRequest).auth.identity;
      const isTenantAdmin = role === 'tenant_admin' || role === 'owner';

      // Tenant admins are permitted here, but only for accounts inside their own
      // tenant (enforced below). Guarding on super-admin only would make the
      // tenant-scoping block below unreachable dead code.
      if (!isSuper && !isTenantAdmin) {
        return res.status(403).json({ error: 'Only administrators can perform user pre-flight checks.' });
      }

      // Auto-provisioning mints new Auth accounts, so it stays super-admin only.
      // A tenant admin may only pre-flight accounts that already exist; otherwise
      // the tenant scoping below could be side-stepped by creating a new account.
      let targetUser: TargetUserRecord | null = null;
      if (isSuper) {
        targetUser = await deps.verifyOrProvisionUser(targetUid);
      } else {
        try {
          targetUser = await deps.getUser(targetUid);
        } catch (err: unknown) {
          const code = (err as { code?: unknown } | null)?.code;
          if (code !== 'auth/user-not-found') throw err;
        }
      }

      if (!targetUser) {
        return res.json({ exists: false });
      }

      // Return the exact same HTTP 200 { exists: false } response for cross-tenant
      // and missing-tenant callers so tenant admins cannot enumerate UIDs outside
      // their own tenant (CWE-203).
      if (!isSuper && isTenantAdmin) {
        const targetClaims = targetUser.customClaims || {};
        const targetTenantId =
          typeof targetClaims.tenantId === 'string' && targetClaims.tenantId.trim()
            ? targetClaims.tenantId.trim()
            : null;
        const normalizedRequesterTenantId =
          typeof requesterTenantId === 'string' && requesterTenantId.trim()
            ? requesterTenantId.trim()
            : null;
        if (!normalizedRequesterTenantId || normalizedRequesterTenantId !== targetTenantId) {
          return res.json({ exists: false });
        }
      }

      return res.json({ exists: true, uid: targetUser.uid });
    } catch (err: unknown) {
      console.error('[CHECK_USER_EXISTS_ERROR]', err);
      sendSafeError(res, err);
    }
  };
}
