/**
 * ============================================================
 * FILE: src/server/routes/adminTargetHandlers.ts
 * PURPOSE:
 *   Dependency-injected Express handlers for admin operations that target
 *   another user account (user impersonation, forced password reset, and
 *   dataset CRUD permission updates).
 *
 * RESPONSIBILITIES:
 *   - Enforce tenant scoping (non-empty matching tenantId) for non-super-admin callers
 *   - Enforce target privilege checks via evaluateAdminTargetAccess (and
 *     resolveEffectiveTargetClaims when merging Auth claims + Firestore profiles)
 *     so non-super-admin callers cannot mutate super_admin or higher-privilege accounts
 *   - Validate target document identifiers and request parameters before any DB/Auth read
 *   - Keep side effects (impersonation logs, custom tokens, refresh token revocation,
 *     password reset links, Firestore crudPermissions writes) strictly gated behind
 *     target authorization
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts for POST /api/impersonate, POST /api/auth/impersonate,
 *   POST /api/admin/force-password-reset, and POST /api/user/permissions. Pure
 *   dependency injection allows HTTP regression tests in scripts/security-regression.test.ts
 *   to exercise the exact production handlers without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - createImpersonateHandler(deps)
 *   - createForcePasswordResetHandler(deps)
 *   - createUpdateUserPermissionsHandler(deps)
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

import type { Request, Response, RequestHandler } from 'express';
import {
  evaluateAdminTargetAccess,
  resolveEffectiveTargetClaims,
  type AuthedRequest,
  type TargetClaimsLike,
} from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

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

export interface TargetUserPermissionsProfile extends TargetClaimsLike {
  crudPermissions?: unknown;
}

export interface UpdateUserPermissionsHandlerDeps {
  isInitialized: () => boolean;
  getTargetUserDoc: (uid: string) => Promise<TargetUserPermissionsProfile | null>;
  getTargetAuthClaims?: (uid: string) => Promise<TargetClaimsLike | null>;
  updateTargetUserPermissions: (uid: string, crudPermissions: string[]) => Promise<void>;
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
          console.warn(
            `[IMPERSONATION] verifyOrProvisionUser warning for '${targetUid}':`,
            msg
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
      console.error('[IMPERSONATION_ERROR]', err);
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

export function createUpdateUserPermissionsHandler(
  deps: UpdateUserPermissionsHandlerDeps
): RequestHandler {
  return async (req: Request, res: Response) => {
    if (!deps.isInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const { userId, datasetId, permissionType, value } = body as Record<string, unknown>;

    const trimmedUserId = typeof userId === 'string' ? userId.trim() : '';
    const trimmedDatasetId = typeof datasetId === 'string' ? datasetId.trim() : '';
    const trimmedPermissionType = typeof permissionType === 'string' ? permissionType.trim() : '';

    if (
      !trimmedUserId ||
      trimmedUserId === '.' ||
      trimmedUserId === '..' ||
      trimmedUserId.includes('/') ||
      !trimmedDatasetId ||
      !trimmedPermissionType ||
      typeof value !== 'boolean'
    ) {
      return res.status(400).json({ error: 'Missing or invalid parameters' });
    }

    try {
      const identity = (req as AuthedRequest).auth.identity;
      const { role: reqRole, isSuperAdmin: isSuper } = identity;
      const isTenantAdmin = reqRole === 'tenant_admin' || reqRole === 'owner';

      if (!isSuper && !isTenantAdmin) {
        return res.status(403).json({
          error: 'Forbidden: Insufficient privileges to update permissions',
        });
      }

      const targetUserData = await deps.getTargetUserDoc(trimmedUserId);
      if (!targetUserData) {
        return res.status(404).json({ error: 'Target user not found' });
      }

      if (!isSuper) {
        let authClaims: TargetClaimsLike | null = null;
        if (deps.getTargetAuthClaims) {
          try {
            authClaims = await deps.getTargetAuthClaims(trimmedUserId);
          } catch {
            authClaims = null;
          }
        }
        const effectiveTargetClaims = resolveEffectiveTargetClaims(authClaims, targetUserData);
        const access = evaluateAdminTargetAccess(
          identity,
          effectiveTargetClaims,
          'update permissions for'
        );
        if (!access.allowed) {
          return res.status(access.status ?? 403).json({
            error: access.error ?? 'Forbidden: Insufficient privileges to update permissions',
          });
        }
      }

      let currentPerms: string[] = Array.isArray(targetUserData.crudPermissions)
        ? targetUserData.crudPermissions.filter((p): p is string => typeof p === 'string')
        : [];
      const permissionStr = `${trimmedPermissionType}:${trimmedDatasetId}`;

      if (value) {
        if (!currentPerms.includes(permissionStr)) {
          currentPerms.push(permissionStr);
        }
      } else {
        currentPerms = currentPerms.filter((p: string) => p !== permissionStr);
      }

      await deps.updateTargetUserPermissions(trimmedUserId, currentPerms);

      res.json({ success: true, crudPermissions: currentPerms });
    } catch (err: unknown) {
      console.error('[API] Update user permissions failed:', err);
      sendSafeError(res, err, { message: 'Failed to update user permissions' });
    }
  };
}
