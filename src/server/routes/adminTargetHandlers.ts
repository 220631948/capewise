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
 *   - 2026-12-28: Migrated console.* logging calls to centralized structured
 *     JSON logging via src/server/logger.ts.
 *   - 2026-12-21: Created to enforce target-privilege checks in impersonateHandler
 *     and POST /api/admin/force-password-reset (CWE-269 privilege escalation fix).
 *
 * AI AGENT NOTES:
 *   - Never bypass evaluateAdminTargetAccess for non-super-admin callers.
 *   - Always return 403 before mutating logs, revoking tokens, or issuing links/tokens.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import {
  evaluateAdminTargetAccess,
  type AuthedRequest,
  type TargetClaimsLike,
} from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { createServerLogger } from '../logger.ts';

const adminTargetLogger = createServerLogger('admin-target');

export interface TargetUserRecord {
  uid: string;
  email?: string;
  customClaims?: TargetClaimsLike;
}

export interface ImpersonateHandlerDeps {
  isInitialized: () => boolean;
  verifyOrProvisionUser?: (targetUid: string) => Promise<TargetUserRecord | null>;
  getUser: (uid: string) => Promise<TargetUserRecord>;
  logImpersonation: (entry: { adminUid: string; targetUid: string }) => Promise<void>;
  createCustomToken: (uid: string, claims: Record<string, unknown>) => Promise<string>;
  forbiddenRoleError?: (role: string | null) => string;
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
    const { targetUid } = req.body ?? {};

    if (!targetUid) {
      return res.status(400).json({ error: 'Missing targetUid or authorization header' });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const adminUid = decodedToken.uid;

      const { role, isSuperAdmin: isSuper } = identity;
      const isTenantAdmin = role === 'tenant_admin' || role === 'owner';

      if (!isSuper && !isTenantAdmin) {
        adminTargetLogger.warn('Rejected impersonation request from non-admin caller', {
          adminUid,
          role,
        });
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
          adminTargetLogger.warn('verifyOrProvisionUser warning during impersonation', {
            targetUid,
            error: msg,
          });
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

      await deps.logImpersonation({
        adminUid,
        targetUid: targetUser.uid,
      });

      const extraClaims = {
        impersonatedBy: adminUid,
        impersonatorRole: role,
        tenantId: targetTenantId,
        role: targetClaims.role || 'user',
      };

      const customToken = await deps.createCustomToken(targetUser.uid, extraClaims);

      res.json({ customToken });
    } catch (err: unknown) {
      adminTargetLogger.error('Impersonation handler failed', { error: err });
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
      adminTargetLogger.error('Force password reset handler failed', { error: err });
      sendSafeError(res, err);
    }
  };
}
