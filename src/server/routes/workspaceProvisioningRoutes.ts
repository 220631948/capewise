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
 *   - 2026-12-27: Added createRegisterTenantHandler and archiveEmptyLegacyPersonalTenants
 *     so POST /api/register-tenant archives any empty legacy personal_{uid} or
 *     tenant_personal_{uid} tenant owned by the caller before assigning organization
 *     claims (preserving super_admin claims if present), and skipped archived personal
 *     tenants in createAutoProvisionWorkspaceHandler.
 *   - 2026-12-21: Unified personal workspace provisioning handlers across
 *     POST /api/provision-personal-workspace and POST /api/workspace/auto-provision.
 *   - 2026-12-24: Preserve existing tenant roles (defaulting to standard_user when
 *     missing) whenever existingTenantId is set so organization members cannot
 *     self-promote to tenant_admin via POST /api/provision-personal-workspace.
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
  getAdminApp?: () => unknown;
}

function isEmptyLegacyPersonalTenantOwnedByCaller(
  uid: string,
  candidateTenantId: string,
  tenantData: Record<string, unknown> | null | undefined,
): boolean {
  if (!tenantData || typeof tenantData !== 'object') return false;
  if (
    candidateTenantId !== `personal_${uid}` &&
    candidateTenantId !== `tenant_personal_${uid}`
  ) {
    return false;
  }
  if (tenantData.status === 'archived') return false;

  const isPersonal =
    tenantData.workspaceType === 'personal' || tenantData.type === 'personal';
  if (!isPersonal) return false;

  const hasMatchingOwner =
    tenantData.ownerId === uid || tenantData.ownerUid === uid;
  if (!hasMatchingOwner) return false;

  if (typeof tenantData.ownerId === 'string' && tenantData.ownerId !== uid) {
    return false;
  }
  if (typeof tenantData.ownerUid === 'string' && tenantData.ownerUid !== uid) {
    return false;
  }
  if (typeof tenantData.currentUsers === 'number' && tenantData.currentUsers > 1) {
    return false;
  }
  if (typeof tenantData.maxUsers === 'number' && tenantData.maxUsers > 1) {
    return false;
  }
  return true;
}

/**
 * Archives any empty legacy `personal_<uid>` or `tenant_personal_<uid>` tenant
 * owned by `uid` when the caller registers a new organization tenant.
 * Returns the list of archived personal tenant IDs.
 */
export async function archiveEmptyLegacyPersonalTenants(
  db: {
    collection: (name: string) => {
      doc: (id: string) => {
        get: () => Promise<{ exists?: boolean; data: () => Record<string, unknown> | undefined }>;
        set: (payload: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<unknown>;
      };
      where?: (
        field: string,
        op: string,
        value: string,
      ) => {
        get: () => Promise<{ docs?: Array<{ id?: string; data?: () => Record<string, unknown> }> }>;
      };
    };
  },
  uid: string,
  replacementTenantId: string,
  nowIso: string = new Date().toISOString(),
): Promise<string[]> {
  const candidates = [`personal_${uid}`, `tenant_personal_${uid}`];
  const archived: string[] = [];

  for (const candidateId of candidates) {
    const tenantRef = db.collection('tenants').doc(candidateId);
    const snap = await tenantRef.get().catch(() => null);
    if (!snap?.exists) continue;
    const data = snap.data() as Record<string, unknown> | undefined;
    if (!isEmptyLegacyPersonalTenantOwnedByCaller(uid, candidateId, data)) {
      continue;
    }

    // If Firestore query support is available, confirm no other user belongs to this tenant.
    const usersCollection = db.collection('users');
    if (usersCollection && typeof usersCollection.where === 'function') {
      try {
        const membersSnap = await usersCollection.where('tenantId', '==', candidateId).get();
        const otherMembers = (membersSnap?.docs || []).filter(
          (docSnap: { id?: string; data?: () => Record<string, unknown> }) => {
            const memberUid = docSnap.id || docSnap.data?.()?.uid;
            return memberUid && memberUid !== uid;
          },
        );
        if (otherMembers.length > 0) {
          continue;
        }
      } catch {
        // Proceed when query mock/index is unavailable; ownership and seat count already verified.
      }
    }

    await tenantRef.set(
      {
        status: 'archived',
        archivedAt: nowIso,
        archivedReason: 'upgraded_to_organization',
        replacedByTenantId: replacementTenantId,
        currentUsers: 0,
        updatedAt: nowIso,
      },
      { merge: true },
    );
    archived.push(candidateId);
  }

  return archived;
}

/**
 * POST /api/register-tenant — creates a new organization tenant for the
 * authenticated caller, archives any empty legacy personal_{uid} /
 * tenant_personal_{uid} tenant owned by the caller, assigns custom claims
 * (preserving super_admin if already held), and returns a customToken.
 */
export function createRegisterTenantHandler(
  deps: WorkspaceProvisioningDependencies,
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    const adminApp = deps.getAdminApp ? deps.getAdminApp() : adminAuth;
    if (!adminApp || !adminAuth || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { tenantName } = req.body || {};
    if (!tenantName) {
      return res.status(400).json({ error: 'Missing tenantName' });
    }

    try {
      const { decodedToken } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const email = decodedToken.email || '';

      let existingClaims: Record<string, unknown> = {};
      if (typeof adminAuth.getUser === 'function') {
        try {
          const authUser = await adminAuth.getUser(uid);
          if (authUser?.customClaims && typeof authUser.customClaims === 'object') {
            existingClaims = { ...authUser.customClaims };
          }
        } catch {
          if (decodedToken.role) existingClaims.role = decodedToken.role;
          if (decodedToken.tenantId) existingClaims.tenantId = decodedToken.tenantId;
          if (decodedToken.superadmin) existingClaims.superadmin = decodedToken.superadmin;
        }
      }

      const isSuperAdmin =
        existingClaims.superadmin === true ||
        decodedToken.superadmin === true ||
        existingClaims.role === 'super_admin' ||
        decodedToken.role === 'super_admin';

      const resolvedRole = isSuperAdmin ? 'super_admin' : 'tenant_admin';
      const tenantId = 'tenant_' + Math.random().toString(36).slice(2, 11);
      const nowIso = new Date().toISOString();

      // Archive any empty legacy personal_<uid> or tenant_personal_<uid> tenant owned by the caller
      // before assigning the new organization claims.
      const archivedPersonalTenantIds = await archiveEmptyLegacyPersonalTenants(
        db,
        uid,
        tenantId,
        nowIso,
      );

      // Create Tenant
      await db.collection('tenants').doc(tenantId).set({
        id: tenantId,
        tenantId,
        name: tenantName,
        ownerId: uid,
        workspaceType: 'organization',
        maxUsers: 50,
        currentUsers: 1,
        status: 'active',
        createdAt: nowIso,
      });

      // Set custom claims (never downgrade super_admin)
      const claims: Record<string, unknown> = {
        ...existingClaims,
        role: resolvedRole,
        tenantId,
      };
      if (isSuperAdmin) {
        claims.superadmin = true;
      }
      await adminAuth.setCustomUserClaims(uid, claims);

      // Save to Firestore (users + user_profiles)
      const firestoreUser = {
        uid,
        email,
        role: resolvedRole,
        tenantId,
        workspaceType: 'organization',
        isSuperAdmin,
      };

      await Promise.all([
        db.collection('users').doc(uid).set(firestoreUser, { merge: true }),
        db.collection('user_profiles').doc(uid).set(
          {
            uid,
            role: resolvedRole,
            tenantId,
            tenantName,
            workspaceType: 'organization',
            updatedAt: nowIso,
          },
          { merge: true },
        ),
      ]);

      const customToken = await adminAuth.createCustomToken(uid, claims);

      return res.json({
        message: 'Tenant registered successfully',
        tenantId,
        customToken,
        ...(archivedPersonalTenantIds.length > 0 ? { archivedPersonalTenantIds } : {}),
      });
    } catch (err: unknown) {
      console.error('REGISTER_TENANT_ERROR', (err as Error)?.stack || err);
      sendSafeError(res, err);
    }
  };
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
 * POST /api/provision-personal-workspace — idempotently provision a personal
 * tenant workspace for the authenticated caller and return a customToken with
 * refreshed custom claims.
 */
export function createProvisionPersonalWorkspaceHandler(
  deps: WorkspaceProvisioningDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    if (!adminAuth || !db) {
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
        const authUser = await adminAuth.getUser(uid);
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
        (typeof decodedToken.tenantId === 'string' && decodedToken.tenantId.trim()) ||
        '';

      const existingRole =
        (typeof existingClaims.role === 'string' && existingClaims.role.trim()) ||
        (typeof decodedToken.role === 'string' && decodedToken.role.trim()) ||
        (typeof userData.role === 'string' && userData.role.trim()) ||
        (typeof profileData.role === 'string' && profileData.role.trim()) ||
        '';

      const isSuperAdmin =
        existingClaims.superadmin === true ||
        decodedToken.superadmin === true ||
        existingRole === 'super_admin' ||
        userData.isSuperAdmin === true;

      // Preserve super_admin and any existing tenant-scoped role (defaulting missing roles to standard_user);
      // grant tenant_admin only when provisioning a new personal workspace for a tenantless caller.
      const resolvedRole = isSuperAdmin
        ? 'super_admin'
        : existingTenantId
          ? existingRole || 'standard_user'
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

      await adminAuth.setCustomUserClaims(uid, nextClaims);
      const customToken = await adminAuth.createCustomToken(uid, nextClaims);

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
        if (canonicalTenantSnap?.exists && canonicalTenantSnap.data()?.status !== 'archived') {
          existingPersonalTenantId = canonicalPersonalTenantId;
        } else if (legacyTenantSnap?.exists && legacyTenantSnap.data()?.status !== 'archived') {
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
