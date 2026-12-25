/**
 * ============================================================
 * FILE: src/server/routes/workspaceProvisioningRoutes.ts
 * PURPOSE:
 *   Canonical idempotent personal workspace provisioning handler for newly
 *   signed-up accounts. Ensures every authenticated user resolves a valid
 *   tenantId without creating duplicate tenant documents on retries,
 *   double-clicks, or repeat logins.
 *
 * RESPONSIBILITIES:
 *   - POST /api/workspace/auto-provision — idempotently provision a personal
 *     workspace (tenants/tenant_personal_{uid}) for tenantless callers, write
 *     users/{uid} and user_profiles/{uid}, assign custom claims
 *     (role: 'tenant_admin', tenantId), and return a customToken for immediate
 *     client claim refresh.
 *   - Detect existing tenancy across verified token claims, Admin Auth claims,
 *     users/{uid}, user_profiles/{uid}, and existing tenants/tenant_personal_{uid}
 *     or legacy tenants/personal_{uid} documents before creating a new tenant.
 *   - Preserve existing organization tenantId and super_admin roles without
 *     overwriting or downgrading claims.
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable.
 *
 * ARCHITECTURE ROLE:
 *   Canonical handler factory consumed by server.ts, which owns registration
 *   with requireAuth() and autoProvisionLimiter.
 *
 * KEY ELEMENTS:
 *   - WorkspaceProvisioningDependencies
 *   - createAutoProvisionWorkspaceHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input:
 *     Bearer-authenticated request; identity derived strictly from verified
 *     decodedToken (uid, email, name) and req.auth.identity.
 *   Output:
 *     JSON provisioning result with tenantId and customToken when minted.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Consolidated personal workspace provisioning onto the single
 *     canonical POST /api/workspace/auto-provision handler; preserves existing
 *     organization tenantId/roles and super_admin claims without overwriting or
 *     promoting existing organization members.
 *
 * AI AGENT NOTES:
 *   - Do not drop requireAuth() or autoProvisionLimiter at the registration site.
 *   - Never accept uid or role from req.body; derive identity strictly from decodedToken.
 *   - Never downgrade an existing super_admin or overwrite an existing organization tenantId.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { Auth } from 'firebase-admin/auth';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export interface WorkspaceProvisioningDependencies {
  getDb: () => any;
  getAdminAuth: () => Auth | null;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function derivePersonalWorkspaceName(displayName: string | null | undefined, email: string): string {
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
 * POST /api/workspace/auto-provision
 * Idempotently provisions a personal workspace for an authenticated caller who
 * does not yet belong to a tenant.
 */
export function createAutoProvisionWorkspaceHandler(
  deps: WorkspaceProvisioningDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    if (!adminAuth || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const email = decodedToken.email || '';
      const displayName = nonEmptyString((decodedToken as Record<string, unknown>).name);

      const authService = adminAuth;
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

      // Check existing tenantId across verified token claims, Admin Auth claims, and Firestore.
      const claimTenantId =
        nonEmptyString(decodedToken.tenantId) ||
        nonEmptyString(identity?.tenantId) ||
        nonEmptyString(existingAuthClaims.tenantId);

      const [userSnap, profileSnap] = await Promise.all([
        db.collection('users').doc(uid).get().catch(() => null),
        db.collection('user_profiles').doc(uid).get().catch(() => null),
      ]);

      const userData = userSnap?.exists ? userSnap.data() : null;
      const profileData = profileSnap?.exists ? profileSnap.data() : null;

      const isSuperAdmin =
        decodedToken.superadmin === true ||
        decodedToken.role === 'super_admin' ||
        existingAuthClaims.superadmin === true ||
        existingAuthClaims.role === 'super_admin' ||
        identity?.isSuperAdmin === true ||
        userData?.isSuperAdmin === true ||
        userData?.role === 'super_admin' ||
        profileData?.role === 'super_admin';

      const firestoreTenantId =
        nonEmptyString(userData?.tenantId) ||
        nonEmptyString(profileData?.tenantId);

      // Deterministic per-uid personal tenant IDs (canonical + legacy personal_{uid}).
      const canonicalPersonalTenantId = `tenant_personal_${uid}`;
      const legacyPersonalTenantId = `personal_${uid}`;

      let existingPersonalTenantId: string | null = null;
      if (!claimTenantId && !firestoreTenantId) {
        const [canonicalTenantSnap, legacyTenantSnap] = await Promise.all([
          db.collection('tenants').doc(canonicalPersonalTenantId).get().catch(() => null),
          db.collection('tenants').doc(legacyPersonalTenantId).get().catch(() => null),
        ]);
        if (canonicalTenantSnap?.exists) {
          existingPersonalTenantId = canonicalPersonalTenantId;
        } else if (legacyTenantSnap?.exists) {
          existingPersonalTenantId = legacyPersonalTenantId;
        }
      }

      const existingTenantId = claimTenantId || firestoreTenantId || existingPersonalTenantId;

      if (isSuperAdmin || existingTenantId) {
        return res.json({
          message: 'Workspace already provisioned',
          tenantId: existingTenantId,
          provisioned: false,
        });
      }

      // Deterministic per-uid personal tenant ID guarantees idempotency even under concurrent requests.
      const tenantId = canonicalPersonalTenantId;
      const workspaceName = derivePersonalWorkspaceName(displayName, email);

      await db.collection('tenants').doc(tenantId).set(
        {
          id: tenantId,
          tenantId,
          name: workspaceName,
          type: 'personal',
          workspaceType: 'personal',
          ownerUid: uid,
          ownerId: uid,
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
            workspaceType: 'personal',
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
            workspaceType: 'personal',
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
        workspaceType: 'personal',
        customToken,
        provisioned: true,
      });
    } catch (err: any) {
      console.error('AUTO_PROVISION_WORKSPACE_ERROR', err?.stack || err);
      sendSafeError(res, err, { message: 'Failed to provision workspace.' });
    }
  };
}
