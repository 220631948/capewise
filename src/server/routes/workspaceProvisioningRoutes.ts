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
 *   - 2026-12-27: Added createRegisterTenantHandler for POST /api/register-tenant
 *     with safe archival of empty auto-provisioned personal tenants (personal_{uid}
 *     / tenant_personal_{uid}) when no other members or active billing records exist,
 *     while preserving existing organization tenants and super_admin claims.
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
import {
  isEligiblePersonalWorkspaceUpgrade,
  isPersonalTenantIdForUser,
} from '../../services/tenancy/inviteClaimHelpers.ts';

export interface WorkspaceProvisioningDependencies {
  getDb: () => any;
  getAdminAuth: () => Auth | null;
  getAdminApp?: () => unknown;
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

const TERMINAL_SUBSCRIPTION_STATUSES = new Set([
  'canceled',
  'cancelled',
  'expired',
  'inactive',
  'revoked',
]);

const TERMINAL_TRANSACTION_STATUSES = new Set([
  'failed',
  'canceled',
  'cancelled',
  'refunded',
  'void',
]);

async function hasOtherTenantMembers(
  db: any,
  tenantId: string,
  ownerUid: string,
): Promise<boolean> {
  try {
    const usersCol = db.collection('users');
    if (typeof usersCol?.where !== 'function') {
      return false;
    }
    const snap = await usersCol.where('tenantId', '==', tenantId).limit(5).get();
    const docs = Array.isArray(snap?.docs) ? snap.docs : [];
    return docs.some((doc: any) => {
      const docId = typeof doc?.id === 'string' ? doc.id : '';
      const docUid = typeof doc?.data === 'function' ? doc.data()?.uid : undefined;
      if (docId && docId !== ownerUid) return true;
      if (typeof docUid === 'string' && docUid && docUid !== ownerUid) return true;
      return false;
    });
  } catch (err) {
    console.warn('[RegisterTenant] Member check failed; skipping personal tenant archive:', err);
    return true;
  }
}

async function hasActiveTenantBillingRecords(
  db: any,
  tenantId: string,
): Promise<boolean> {
  try {
    const subCol = db.collection('subscriptions');
    if (subCol && typeof subCol.doc === 'function') {
      const subSnap = await subCol.doc(tenantId).get();
      if (subSnap?.exists) {
        const subData = subSnap.data() || {};
        const status = typeof subData.status === 'string' ? subData.status.trim().toLowerCase() : '';
        if (!status || !TERMINAL_SUBSCRIPTION_STATUSES.has(status)) {
          return true;
        }
      }
    }

    const txCol = db.collection('commercial_transactions');
    if (txCol && typeof txCol.where === 'function') {
      const txSnap = await txCol.where('tenantId', '==', tenantId).limit(5).get();
      const docs = Array.isArray(txSnap?.docs) ? txSnap.docs : [];
      const hasActiveTx = docs.some((doc: any) => {
        const data = typeof doc?.data === 'function' ? doc.data() || {} : {};
        const status = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';
        return !status || !TERMINAL_TRANSACTION_STATUSES.has(status);
      });
      if (hasActiveTx) {
        return true;
      }
    }

    return false;
  } catch (err) {
    console.warn('[RegisterTenant] Billing check failed; skipping personal tenant archive:', err);
    return true;
  }
}

/**
 * POST /api/register-tenant — create a new organization tenant for the
 * authenticated caller, safely archive any empty auto-provisioned personal
 * tenant (personal_{uid} or tenant_personal_{uid}) owned solely by the caller
 * with no active billing records, and bind claims/user docs without ever
 * overwriting an organization tenant or downgrading a super_admin claim.
 */
export function createRegisterTenantHandler(
  deps: WorkspaceProvisioningDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    const adminAppReady = deps.getAdminApp ? Boolean(deps.getAdminApp()) : true;
    if (!adminAppReady || !adminAuth || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const tenantName = nonEmptyString(req.body?.tenantName);
    if (!tenantName) {
      return res.status(400).json({ error: 'Missing tenantName' });
    }

    try {
      // Bearer verify + identity resolution handled by requireAuth (Phase 2).
      const { decodedToken } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const email = decodedToken.email || '';

      const userRef = db.collection('users').doc(uid);
      const profileRef = db.collection('user_profiles').doc(uid);

      const [userSnap, profileSnap] = await Promise.all([
        userRef.get().catch(() => null),
        profileRef.get().catch(() => null),
      ]);

      const userData = userSnap?.exists ? (userSnap.data() || {}) : {};
      const profileData = profileSnap?.exists ? (profileSnap.data() || {}) : {};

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
      } else {
        if (decodedToken.role) existingClaims.role = decodedToken.role;
        if (decodedToken.tenantId) existingClaims.tenantId = decodedToken.tenantId;
        if (decodedToken.superadmin) existingClaims.superadmin = decodedToken.superadmin;
      }

      const isSuperAdmin =
        existingClaims.superadmin === true ||
        decodedToken.superadmin === true ||
        existingClaims.role === 'super_admin' ||
        decodedToken.role === 'super_admin' ||
        userData.isSuperAdmin === true ||
        userData.role === 'super_admin' ||
        profileData.role === 'super_admin';

      const candidatePreviousTenantIds = Array.from(
        new Set(
          [
            nonEmptyString(decodedToken.tenantId),
            nonEmptyString(existingClaims.tenantId),
            nonEmptyString(userData.tenantId),
            nonEmptyString(profileData.tenantId),
          ].filter((value): value is string => Boolean(value)),
        ),
      );

      const nowIso = new Date().toISOString();
      const tenantId = 'tenant_' + Math.random().toString(36).slice(2, 11);

      // Create the new organization tenant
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

      // Safely archive any empty auto-provisioned personal tenant belonging solely
      // to this caller before binding the user to the new organization tenant.
      // Never delete or overwrite an existing organization tenant.
      const archivedPersonalTenantIds: string[] = [];
      for (const previousTenantId of candidatePreviousTenantIds) {
        if (!isPersonalTenantIdForUser(previousTenantId, uid)) {
          continue;
        }
        const prevTenantRef = db.collection('tenants').doc(previousTenantId);
        const prevTenantSnap = await prevTenantRef.get().catch(() => null);
        if (!prevTenantSnap?.exists) {
          continue;
        }
        const prevTenantData = prevTenantSnap.data() || {};
        if (
          prevTenantData.status === 'archived' ||
          !isEligiblePersonalWorkspaceUpgrade(uid, previousTenantId, prevTenantData)
        ) {
          continue;
        }

        const [otherMembers, activeBilling] = await Promise.all([
          hasOtherTenantMembers(db, previousTenantId, uid),
          hasActiveTenantBillingRecords(db, previousTenantId),
        ]);
        if (otherMembers || activeBilling) {
          continue;
        }

        await prevTenantRef.set(
          {
            status: 'archived',
            currentUsers: 0,
            archivedAt: nowIso,
            archivedReason: 'organization_registered',
            supersededByTenantId: tenantId,
            updatedAt: nowIso,
          },
          { merge: true },
        );
        archivedPersonalTenantIds.push(previousTenantId);
      }

      // Preserve super_admin role/claim if present; otherwise assign tenant_admin.
      const resolvedRole = isSuperAdmin ? 'super_admin' : 'tenant_admin';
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
        userRef.set(firestoreUser, { merge: true }),
        profileRef.set(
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

      // Mint a fresh custom token so the client immediately receives the updated claims.
      const customToken = await adminAuth.createCustomToken(uid, claims);

      res.json({
        message: 'Tenant registered successfully',
        tenantId,
        customToken,
        ...(archivedPersonalTenantIds.length > 0
          ? { archivedPersonalTenantId: archivedPersonalTenantIds[0] }
          : {}),
      });
    } catch (err: unknown) {
      console.error('REGISTER_TENANT_ERROR', (err as Error)?.stack || err);
      sendSafeError(res, err);
    }
  };
}
