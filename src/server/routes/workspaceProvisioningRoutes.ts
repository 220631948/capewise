/**
 * ============================================================
 * FILE: src/server/routes/workspaceProvisioningRoutes.ts
 * PURPOSE:
 *   Idempotent personal workspace provisioning handler for newly signed-up
 *   accounts. Ensures every authenticated user resolves a valid tenantId
 *   without creating duplicate tenant documents on retries, double-clicks,
 *   or repeat logins.
 *
 * RESPONSIBILITIES:
 *   - POST /api/provision-personal-workspace — idempotently provision a
 *     personal tenant document (tenants/personal_{uid}), write/merge
 *     users/{uid} and user_profiles/{uid} with tenantId and
 *     workspaceType: 'personal', assign custom claims (role: 'tenant_admin',
 *     tenantId), and return a customToken for immediate client claim refresh.
 *   - Preserve existing tenantId, workspaceType, and elevated roles (e.g.
 *     super_admin) when the caller already belongs to a workspace.
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable.
 *
 * ARCHITECTURE ROLE:
 *   Handler factory consumed by server.ts, which owns registration with
 *   requireAuth() and registerTenantLimiter.
 *
 * KEY ELEMENTS:
 *   - WorkspaceProvisioningDependencies
 *   - createProvisionPersonalWorkspaceHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input:
 *     Bearer-authenticated request; identity derived strictly from verified
 *     decodedToken (uid, email, name).
 *   Output:
 *     { message, tenantId, tenantName, workspaceType, customToken, alreadyExisted }
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to auto-provision personal workspaces on sign-up
 *     with deterministic personal_{uid} tenant IDs for strict per-uid idempotency.
 *
 * AI AGENT NOTES:
 *   - Do not drop requireAuth() or registerTenantLimiter at the registration site.
 *   - Never accept uid or role from req.body; derive identity strictly from decodedToken.
 *   - Never downgrade an existing super_admin or overwrite an existing organization tenantId.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export interface WorkspaceProvisioningDependencies {
  getDb: () => any;
  getAdminApp: () => any;
}

function derivePersonalWorkspaceName(displayName: string | undefined, email: string): string {
  const cleanedName = typeof displayName === 'string' ? displayName.trim() : '';
  if (cleanedName) {
    return `${cleanedName}'s Workspace`;
  }
  const emailPrefix = email.split('@')[0]?.trim();
  if (emailPrefix) {
    return `${emailPrefix}'s Workspace`;
  }
  return 'Personal Workspace';
}

/**
 * POST /api/provision-personal-workspace — idempotently provision a personal
 * tenant workspace for the authenticated caller and return a customToken with
 * refreshed custom claims.
 */
export function createProvisionPersonalWorkspaceHandler(
  deps: WorkspaceProvisioningDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const adminApp = deps.getAdminApp();
    if (!adminApp || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    try {
      const { decodedToken } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const email = decodedToken.email || '';
      const displayName = typeof decodedToken.name === 'string' ? decodedToken.name : '';

      const userRef = db.collection('users').doc(uid);
      const profileRef = db.collection('user_profiles').doc(uid);

      const [userSnap, profileSnap] = await Promise.all([
        userRef.get(),
        profileRef.get(),
      ]);

      const userData = userSnap?.exists ? (userSnap.data() || {}) : {};
      const profileData = profileSnap?.exists ? (profileSnap.data() || {}) : {};

      let existingClaims: Record<string, unknown> = {};
      try {
        const authUser = await adminApp.auth().getUser(uid);
        if (authUser?.customClaims && typeof authUser.customClaims === 'object') {
          existingClaims = { ...authUser.customClaims };
        }
      } catch {
        // If getUser is unavailable in a minimal environment, fall back to token claims.
        if (decodedToken.role) existingClaims.role = decodedToken.role;
        if (decodedToken.tenantId) existingClaims.tenantId = decodedToken.tenantId;
        if (decodedToken.superadmin) existingClaims.superadmin = decodedToken.superadmin;
      }

      const existingTenantId =
        (typeof userData.tenantId === 'string' && userData.tenantId.trim()) ||
        (typeof profileData.tenantId === 'string' && profileData.tenantId.trim()) ||
        (typeof existingClaims.tenantId === 'string' && existingClaims.tenantId.trim()) ||
        '';

      const existingRole =
        (typeof existingClaims.role === 'string' && existingClaims.role) ||
        (typeof userData.role === 'string' && userData.role) ||
        (typeof profileData.role === 'string' && profileData.role) ||
        '';

      const isSuperAdmin =
        existingClaims.superadmin === true ||
        existingRole === 'super_admin' ||
        userData.isSuperAdmin === true;

      // Preserve super_admin and any existing tenant-scoped role; new personal workspace owners receive tenant_admin.
      const resolvedRole = isSuperAdmin
        ? 'super_admin'
        : existingTenantId && existingRole && existingRole !== 'standard_user'
          ? existingRole
          : 'tenant_admin';

      // Deterministic tenant ID keyed by uid guarantees concurrent retries never create duplicate tenant docs.
      const tenantId = existingTenantId || `personal_${uid}`;
      const tenantRef = db.collection('tenants').doc(tenantId);
      const tenantSnap = await tenantRef.get();
      const tenantData = tenantSnap?.exists ? (tenantSnap.data() || {}) : null;

      const alreadyExisted = Boolean(existingTenantId || tenantSnap?.exists);
      const workspaceType: 'personal' | 'organization' =
        tenantData?.workspaceType === 'organization' ||
        profileData.workspaceType === 'organization' ||
        userData.workspaceType === 'organization'
          ? 'organization'
          : 'personal';

      const tenantName =
        (typeof tenantData?.name === 'string' && tenantData.name.trim()) ||
        (typeof profileData.tenantName === 'string' && profileData.tenantName.trim()) ||
        derivePersonalWorkspaceName(displayName, email);

      const nowIso = new Date().toISOString();

      if (!tenantSnap?.exists) {
        await tenantRef.set({
          id: tenantId,
          tenantId,
          name: tenantName,
          ownerId: uid,
          workspaceType,
          status: 'active',
          maxUsers: workspaceType === 'personal' ? 1 : 50,
          currentUsers: 1,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }

      await Promise.all([
        userRef.set(
          {
            uid,
            email,
            role: resolvedRole,
            tenantId,
            workspaceType,
            isSuperAdmin,
            updatedAt: nowIso,
          },
          { merge: true },
        ),
        profileRef.set(
          {
            uid,
            fullName:
              (typeof profileData.fullName === 'string' && profileData.fullName.trim()) ||
              displayName ||
              email.split('@')[0] ||
              'User Profile',
            role: resolvedRole,
            tenantId,
            tenantName,
            workspaceType,
            updatedAt: nowIso,
          },
          { merge: true },
        ),
      ]);

      const nextClaims: Record<string, unknown> = {
        ...existingClaims,
        role: resolvedRole,
        tenantId,
      };
      if (isSuperAdmin) {
        nextClaims.superadmin = true;
      }

      await adminApp.auth().setCustomUserClaims(uid, nextClaims);
      const customToken = await adminApp.auth().createCustomToken(uid, nextClaims);

      return res.json({
        message: alreadyExisted
          ? 'Personal workspace already provisioned'
          : 'Personal workspace provisioned successfully',
        tenantId,
        tenantName,
        workspaceType,
        customToken,
        alreadyExisted,
      });
    } catch (err: any) {
      console.error('PROVISION_PERSONAL_WORKSPACE_ERROR', err?.stack || err);
      sendSafeError(res, err, { message: 'Failed to provision personal workspace.' });
    }
  };
}
