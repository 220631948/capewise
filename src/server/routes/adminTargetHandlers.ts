/**
 * ============================================================
 * FILE: src/server/routes/adminTargetHandlers.ts
 * PURPOSE:
 *   Dependency-injected Express handlers for admin operations that target
 *   another user account (user impersonation and forced password reset).
 *
 * RESPONSIBILITIES:
 *   - Enforce tenant scoping (non-empty matching tenantId) for non-super-admin callers
 *   - Enforce target privilege checks via evaluateAdminTargetAccess so non-super-admin
 *     callers cannot impersonate or reset passwords of super_admin or higher-privilege accounts
 *   - Keep side effects (impersonation logs, custom tokens, refresh token revocation,
 *     password reset links) strictly gated behind target authorization
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts for POST /api/impersonate, POST /api/auth/impersonate,
 *   and POST /api/admin/force-password-reset. Pure dependency injection allows
 *   HTTP regression tests in scripts/security-regression.test.ts to exercise the
 *   exact production handlers without live Firebase credentials.
 *
 * KEY ELEMENTS:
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
 *           404 on missing user (impersonate), 200 with customToken or resetLink on allow
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to enforce target-privilege checks in impersonateHandler
 *     and POST /api/admin/force-password-reset (CWE-269 privilege escalation fix).
 *
 * AI AGENT NOTES:
 *   - Never bypass evaluateAdminTargetAccess for non-super-admin callers.
 *   - Always return 403 before mutating logs, revoking tokens, or issuing links/tokens.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import type { Request, Response, RequestHandler } from 'express';
import {
  evaluateAdminTargetAccess,
  isSuperAdminClaims,
  normalizeRoleName,
  type AuthedRequest,
  type TargetClaimsLike,
} from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export const IMPERSONATION_TTL_SECONDS = 30 * 60; // 30 minutes
export const MAX_JUSTIFICATION_LENGTH = 500;

export interface TargetUserRecord {
  uid: string;
  email?: string;
  disabled?: boolean;
  customClaims?: TargetClaimsLike;
}

export interface ImpersonationStartLogEntry {
  eventType: 'impersonation_start';
  adminUid: string;
  adminEmail: string | null;
  targetUid: string;
  targetEmail: string | null;
  sessionId: string;
  justification: string;
  ip: string | null;
  userAgent: string | null;
  impersonatorRole: string | null;
  mode: 'read-only';
  expiresAt: number;
  startedAtMs: number;
}

export interface ImpersonationStopLogEntry {
  eventType: 'impersonation_stop';
  adminUid: string;
  adminEmail: string | null;
  targetUid: string;
  targetEmail: string | null;
  sessionId: string | null;
  justification: string | null;
  ip: string | null;
  userAgent: string | null;
  impersonatorRole: string | null;
  mode: 'read-only';
  durationMs: number;
}

export interface ImpersonationSessionRecord {
  sessionId: string;
  adminUid: string;
  adminEmail: string | null;
  targetUid: string;
  targetEmail: string | null;
  justification: string;
  startedAtMs: number;
  expiresAt: number;
  revoked?: boolean;
}

export interface ImpersonateHandlerDeps {
  isInitialized: () => boolean;
  verifyOrProvisionUser?: (targetUid: string) => Promise<TargetUserRecord | null>;
  getUser: (uid: string) => Promise<TargetUserRecord>;
  logImpersonation: (entry: ImpersonationStartLogEntry) => Promise<void>;
  createCustomToken: (uid: string, claims: Record<string, unknown>) => Promise<string>;
  forbiddenRoleError?: (role: string | null) => string;
  nowMs?: () => number;
  generateSessionId?: () => string;
}

export interface StopImpersonationHandlerDeps {
  isInitialized: () => boolean;
  getUser: (uid: string) => Promise<TargetUserRecord>;
  revokeRefreshTokens: (uid: string) => Promise<void>;
  getImpersonationSession?: (sessionId: string) => Promise<ImpersonationSessionRecord | null>;
  revokeImpersonationSession?: (sessionId: string) => Promise<void>;
  logImpersonationStop: (entry: ImpersonationStopLogEntry) => Promise<void>;
  createCustomToken: (uid: string) => Promise<string>;
  nowMs?: () => number;
}

export interface ForcePasswordResetHandlerDeps {
  isInitialized: () => boolean;
  getUser: (uid: string) => Promise<TargetUserRecord>;
  revokeRefreshTokens: (uid: string) => Promise<void>;
  generatePasswordResetLink: (email: string) => Promise<string>;
}

export function createImpersonateHandler(deps: ImpersonateHandlerDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }
    const { targetUid, justification } = (req.body ?? {}) as {
      targetUid?: unknown;
      justification?: unknown;
    };

    if (typeof targetUid !== 'string' || !targetUid.trim()) {
      return res.status(400).json({ error: 'Missing targetUid or authorization header' });
    }

    const trimmedJustification = typeof justification === 'string' ? justification.trim() : '';
    if (!trimmedJustification) {
      return res.status(400).json({
        error: 'A non-empty justification (e.g., support ticket ID or reason) is required to start impersonation',
      });
    }
    if (trimmedJustification.length > MAX_JUSTIFICATION_LENGTH) {
      return res.status(400).json({
        error: `Justification must be at most ${MAX_JUSTIFICATION_LENGTH} characters`,
      });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const adminUid = decodedToken.uid;

      if (identity.impersonatedBy || (decodedToken as Record<string, unknown>).impersonatedBy) {
        return res.status(403).json({ error: 'Cannot start impersonation while already impersonating another user' });
      }

      const { role, isSuperAdmin: isSuper } = identity;
      const isTenantAdmin = role === 'tenant_admin' || role === 'owner';

      if (!isSuper && !isTenantAdmin) {
        console.warn(`[IMPERSONATION] Rejected request from uid: ${adminUid}, role: ${role}`);
        const msg = deps.forbiddenRoleError
          ? deps.forbiddenRoleError(role)
          : `Only administrators can impersonate. Detected role: ${role}`;
        return res.status(403).json({ error: msg });
      }

      // Auto-provisioning creates new Auth accounts, so it is reserved for
      // platform admins. A tenant admin may only impersonate an account that
      // already exists inside their own tenant, checked just below.
      let targetUser: TargetUserRecord | null = null;
      if (isSuper && deps.verifyOrProvisionUser) {
        try {
          targetUser = await deps.verifyOrProvisionUser(targetUid);
        } catch (verifyErr: unknown) {
          const msg = verifyErr instanceof Error ? verifyErr.message : String(verifyErr);
          const safeTargetUid = targetUid.replace(/[\r\n\t]+/g, ' ');
          const safeMsg = msg.replace(/[\r\n\t]+/g, ' ');
          console.warn(
            '[IMPERSONATION] verifyOrProvisionUser warning for %s: %s',
            safeTargetUid,
            safeMsg
          );
        }
      }

      if (!targetUser) {
        try {
          targetUser = await deps.getUser(targetUid);
        } catch {
          return res.status(404).json({
            success: false,
            error: `User account '${targetUid}' does not exist or could not be provisioned. Impersonation aborted.`,
          });
        }
      }

      const targetClaims = targetUser.customClaims || {};
      const targetTenantId = targetClaims.tenantId;

      const access = evaluateAdminTargetAccess(identity, targetClaims, 'impersonate');
      if (!access.allowed) {
        return res.status(access.status ?? 403).json({ error: access.error ?? 'Forbidden' });
      }

      const startedAtMs = deps.nowMs ? deps.nowMs() : Date.now();
      const expiresAt = Math.floor(startedAtMs / 1000) + IMPERSONATION_TTL_SECONDS;
      const sessionId = deps.generateSessionId ? deps.generateSessionId() : randomUUID();
      const userAgent = typeof req.get === 'function' ? req.get('user-agent') || null : null;
      const adminEmail =
        identity.email ??
        (typeof decodedToken.email === 'string' ? decodedToken.email : null);

      await deps.logImpersonation({
        eventType: 'impersonation_start',
        adminUid,
        adminEmail,
        targetUid: targetUser.uid,
        targetEmail: targetUser.email ?? null,
        sessionId,
        justification: trimmedJustification,
        ip: req.ip || null,
        userAgent,
        impersonatorRole: role,
        mode: 'read-only',
        expiresAt,
        startedAtMs,
      });

      const extraClaims = {
        impersonatedBy: adminUid,
        impersonatorRole: role,
        impersonationReadOnly: true,
        impersonationExpiresAt: expiresAt,
        impersonationSessionId: sessionId,
        tenantId: targetTenantId,
        role: targetClaims.role || 'user',
      };

      const customToken = await deps.createCustomToken(targetUser.uid, extraClaims);

      res.json({
        customToken,
        sessionId,
        expiresAt,
        readOnly: true,
        justification: trimmedJustification,
      });
    } catch (err: unknown) {
      console.error('[IMPERSONATION_ERROR]', err);
      sendSafeError(res, err);
    }
  };
}

export function createStopImpersonationHandler(deps: StopImpersonationHandlerDeps): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    try {
      const { decodedToken } = (req as AuthedRequest).auth;
      const tokenRecord = decodedToken as Record<string, unknown>;
      const adminUid =
        typeof tokenRecord.impersonatedBy === 'string' && tokenRecord.impersonatedBy.trim()
          ? tokenRecord.impersonatedBy.trim()
          : null;

      if (!adminUid) {
        return res.status(400).json({ error: 'Not currently impersonating a user' });
      }

      let adminUser: TargetUserRecord;
      try {
        adminUser = await deps.getUser(adminUid);
      } catch {
        return res.status(403).json({
          error: 'Originating administrator account could not be verified',
        });
      }

      if (adminUser.disabled === true) {
        return res.status(403).json({
          error: 'Originating administrator account is disabled',
        });
      }

      const adminClaims = adminUser.customClaims || {};
      const normalizedAdminRole = normalizeRoleName(adminClaims.role);
      const isAuthorizedAdmin =
        isSuperAdminClaims(adminClaims) ||
        normalizedAdminRole === 'tenant_admin' ||
        normalizedAdminRole === 'owner';

      if (!isAuthorizedAdmin) {
        return res.status(403).json({
          error: 'Originating administrator no longer holds an authorized admin role',
        });
      }

      const targetUid = decodedToken.uid;
      const sessionId =
        typeof tokenRecord.impersonationSessionId === 'string' && tokenRecord.impersonationSessionId.trim()
          ? tokenRecord.impersonationSessionId.trim()
          : null;

      let sessionRecord: ImpersonationSessionRecord | null = null;
      if (sessionId && deps.getImpersonationSession) {
        try {
          sessionRecord = await deps.getImpersonationSession(sessionId);
        } catch (sessionErr) {
          console.warn('[STOP_IMPERSONATION] Could not load session metadata:', sessionErr);
        }
      }

      await deps.revokeRefreshTokens(targetUid);
      if (sessionId && deps.revokeImpersonationSession) {
        await deps.revokeImpersonationSession(sessionId);
      }

      const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
      let durationMs = 0;
      if (sessionRecord && Number.isFinite(sessionRecord.startedAtMs)) {
        durationMs = Math.max(0, nowMs - sessionRecord.startedAtMs);
      } else if (typeof tokenRecord.impersonationExpiresAt === 'number' && Number.isFinite(tokenRecord.impersonationExpiresAt)) {
        const estimatedStartMs = (tokenRecord.impersonationExpiresAt - IMPERSONATION_TTL_SECONDS) * 1000;
        durationMs = Math.max(0, nowMs - estimatedStartMs);
      }

      const userAgent = typeof req.get === 'function' ? req.get('user-agent') || null : null;
      const effectiveAdminRole = isSuperAdminClaims(adminClaims)
        ? 'super_admin'
        : normalizedAdminRole || null;

      await deps.logImpersonationStop({
        eventType: 'impersonation_stop',
        adminUid,
        adminEmail: adminUser.email ?? sessionRecord?.adminEmail ?? null,
        targetUid,
        targetEmail:
          sessionRecord?.targetEmail ??
          (typeof decodedToken.email === 'string' ? decodedToken.email : null),
        sessionId,
        justification: sessionRecord?.justification ?? null,
        ip: req.ip || null,
        userAgent,
        impersonatorRole: effectiveAdminRole,
        mode: 'read-only',
        durationMs,
      });

      const returnToken = await deps.createCustomToken(adminUid);
      res.json({ customToken: returnToken });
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
