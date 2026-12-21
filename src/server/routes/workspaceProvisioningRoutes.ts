/**
 * ============================================================
 * FILE: src/server/routes/workspaceProvisioningRoutes.ts
 * PURPOSE:
 *   Idempotent personal-workspace auto-provisioning handler mounted at
 *   POST /api/workspace/auto-provision alongside POST /api/register-tenant.
 *   Ensures newly signed-up self-serve users receive a real server-minted
 *   personal tenant workspace, custom claims, and user/profile records
 *   without hitting a manual tenant-registration wall.
 *
 * RESPONSIBILITIES:
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable
 *   - Preserve existing tenancy and super_admin claims without duplication
 *   - Deterministically provision a personal tenant document for tenantless callers
 *   - Set tenant_admin custom claims, merge users/{uid} and user_profiles/{uid},
 *     and mint a custom token for immediate client claim refresh
 *
 * ARCHITECTURE ROLE:
 *   Handler factory consumed by server.ts with requireAuth() and rate limiting.
 *   Dependencies are injected so unit tests execute without live Firebase.
 *
 * KEY ELEMENTS:
 *   - WorkspaceProvisioningDeps
 *   - createAutoProvisionWorkspaceHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated request (identity from verified token only)
 *   Output: { message, tenantId, tenantName?, customToken?, provisioned }
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Introduced idempotent personal workspace auto-provisioning.
 *
 * AI AGENT NOTES:
 *   - Never trust body-supplied uid, role, or tenantId; derive identity strictly
 *     from req.auth.decodedToken and req.auth.identity.
 *   - Never overwrite super_admin claims or existing tenant memberships.
 * ============================================================
 */

import { sendSafeError } from '../http/sendSafeError.ts';
import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';

export interface WorkspaceProvisioningDeps {
  getDb: () => any;
  getAdminApp: () => any;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function derivePersonalWorkspaceName(displayName: string | null, email: string): string {
  if (displayName) {
    return `${displayName}'s Workspace`;
  }
  const localPart = email.split('@')[0]?.trim();
  if (localPart) {
    return `${localPart}'s Workspace`;
  }
  return 'Personal Workspace';
}

/**
 * POST /api/workspace/auto-provision
 * Idempotently provisions a personal workspace for an authenticated caller who
 * does not yet belong to a tenant.
 */
export function createAutoProvisionWorkspaceHandler(
  deps: WorkspaceProvisioningDeps,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const adminApp = deps.getAdminApp();
    if (!adminApp || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const email = decodedToken.email || '';
      const displayName = nonEmptyString((decodedToken as Record<string, unknown>).name);

      const authService = adminApp.auth();
      let authUser: { customClaims?: Record<string, unknown> } | null = null;
      if (typeof authService.getUser === 'function') {
        try {
          authUser = await authService.getUser(uid);
        } catch {
          authUser = null;
        }
      }

      const existingAuthClaims =
        authUser?.customClaims && typeof authUser.customClaims === 'object'
          ? authUser.customClaims
          : {};

      const isSuperAdmin =
        decodedToken.superadmin === true ||
        decodedToken.role === 'super_admin' ||
        existingAuthClaims.superadmin === true ||
        existingAuthClaims.role === 'super_admin' ||
        identity.isSuperAdmin === true;

      // Check existing tenantId across verified token claims, Admin Auth claims, and Firestore.
      const claimTenantId =
        nonEmptyString(decodedToken.tenantId) ||
        nonEmptyString(identity.tenantId) ||
        nonEmptyString(existingAuthClaims.tenantId);

      const [userSnap, profileSnap] = await Promise.all([
        db.collection('users').doc(uid).get().catch(() => null),
        db.collection('user_profiles').doc(uid).get().catch(() => null),
      ]);

      const userData = userSnap?.exists ? userSnap.data() : null;
      const profileData = profileSnap?.exists ? profileSnap.data() : null;

      const firestoreTenantId =
        nonEmptyString(userData?.tenantId) ||
        nonEmptyString(profileData?.tenantId);

      const existingTenantId = claimTenantId || firestoreTenantId;

      if (isSuperAdmin || existingTenantId) {
        return res.json({
          message: 'Workspace already provisioned',
          tenantId: existingTenantId,
          provisioned: false,
        });
      }

      // Deterministic per-uid personal tenant ID guarantees idempotency even under concurrent requests.
      const tenantId = `tenant_personal_${uid}`;
      const workspaceName = derivePersonalWorkspaceName(displayName, email);

      await db.collection('tenants').doc(tenantId).set(
        {
          id: tenantId,
          tenantId,
          name: workspaceName,
          type: 'personal',
          ownerUid: uid,
          status: 'active',
          createdAt: new Date().toISOString(),
        },
        { merge: true },
      );

      const claims: Record<string, unknown> = {
        ...existingAuthClaims,
        role: 'tenant_admin',
        tenantId,
      };
      await authService.setCustomUserClaims(uid, claims);

      await Promise.all([
        db.collection('users').doc(uid).set(
          {
            uid,
            email,
            role: 'tenant_admin',
            tenantId,
            isSuperAdmin: false,
          },
          { merge: true },
        ),
        db.collection('user_profiles').doc(uid).set(
          {
            uid,
            fullName: displayName || (email ? email.split('@')[0] : 'Personal Workspace'),
            role: 'tenant_admin',
            tenantId,
            tenantName: workspaceName,
            defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
            defaultZoom: 14,
            defaultBasemap: 'maplibre-streets',
            preferredLayers: ['parcels', 'zoning'],
            units: 'metric',
            theme: 'system',
          },
          { merge: true },
        ),
      ]);

      const customToken = await authService.createCustomToken(uid, claims);

      return res.json({
        message: 'Personal workspace provisioned successfully',
        tenantId,
        tenantName: workspaceName,
        customToken,
        provisioned: true,
      });
    } catch (err: any) {
      console.error('AUTO_PROVISION_WORKSPACE_ERROR', err?.stack || err);
      sendSafeError(res, err, { message: 'Failed to provision workspace.' });
    }
  };
}
