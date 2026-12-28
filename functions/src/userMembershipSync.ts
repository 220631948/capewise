/**
 * ============================================================
 * FILE: functions/src/userMembershipSync.ts
 * PURPOSE:
 *   Firestore `onDocumentUpdated` trigger on `/users/{uid}` that synchronizes
 *   tenant member role updates and member removals to Firebase Auth custom
 *   claims, `/user_profiles/{uid}`, refresh token revocation, and authoritative
 *   tenant `currentUsers` counts.
 *
 * RESPONSIBILITIES:
 *   - Exit immediately with zero RPCs when membership fields (`tenantId`,
 *     `role`, `crudPermissions`) did not change
 *   - On member removal (`tenantId` transitions from non-empty string to null/empty):
 *     clear Auth custom claims (`tenantId`, `role`), call `revokeRefreshTokens(uid)`,
 *     sync `/user_profiles/{uid}` to `{ tenantId: null, role: null }`, and
 *     reconcile `/tenants/{previousTenantId}.currentUsers` from active members
 *   - On role or permission change within a tenant: sync Auth custom claims
 *     (preserving `superadmin` when set) and `/user_profiles/{uid}`, revoking
 *     refresh tokens when downgrading from `tenant_admin`
 *   - Guarantee idempotency on Cloud Function retries by checking live user
 *     state and existing Auth claims before revoking tokens and by reconciling
 *     `currentUsers` from the authoritative member count instead of blind decrements
 *
 * ARCHITECTURE ROLE:
 *   Background authorization enforcement leg pairing with scoped `firestore.rules`
 *   on `/users/{uid}` and client-side member management in `src/lib/tenancy.ts`.
 *   Re-exported from `functions/src/index.ts`.
 *
 * KEY ELEMENTS:
 *   - UserMembershipSyncDeps — injectable Firestore/Auth adapter for unit tests
 *   - handleUserMembershipUpdate — testable core trigger handler
 *   - onUserMembershipUpdated — deployed `onDocumentUpdated('users/{uid}')` trigger
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/firestore (`onDocumentUpdated`)
 *   - firebase-admin/auth (`Auth`)
 *   - firebase-admin/firestore (`Firestore`)
 *   - ./admin (`getAdminAuth`, `getAdminDb`)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore update event on `users/{uid}` (`before` and `after` snapshots)
 *   Output:
 *     Updated Firebase Auth custom claims, refresh token revocation when needed,
 *     synchronized `/user_profiles/{uid}`, and reconciled `/tenants/{tenantId}.currentUsers`
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created idempotent `/users/{uid}` membership sync and revocation
 *     trigger to close the Auth claim revocation gap on member removal and role edits.
 *
 * AI AGENT NOTES:
 *   - Never use blind `FieldValue.increment(-1)` in this trigger; always reconcile
 *     `currentUsers` from the authoritative count of active `/users` in the tenant
 *     so client decrements + trigger retries never corrupt seat counts.
 *   - Never strip `superadmin` claims from a super_admin user during sync.
 * ============================================================
 */

import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { getAdminAuth, getAdminDb } from './admin';

export interface UserMembershipDoc {
  tenantId?: string | null;
  role?: string | null;
  crudPermissions?: string[] | null;
  isSuperAdmin?: boolean;
  superadmin?: boolean;
  [key: string]: unknown;
}

export interface UserMembershipSyncDeps {
  getAuthUser: (uid: string) => Promise<{ customClaims?: Record<string, unknown> } | null>;
  setCustomUserClaims: (uid: string, claims: Record<string, unknown>) => Promise<void>;
  revokeRefreshTokens: (uid: string) => Promise<void>;
  getLiveUserDoc: (uid: string) => Promise<UserMembershipDoc | null>;
  getUserProfileDoc: (uid: string) => Promise<Record<string, unknown> | null>;
  updateUserProfile: (uid: string, data: Record<string, unknown>) => Promise<void>;
  countActiveTenantMembers: (tenantId: string) => Promise<number>;
  getTenantDoc: (tenantId: string) => Promise<Record<string, unknown> | null>;
  updateTenantCurrentUsers: (tenantId: string, currentUsers: number) => Promise<void>;
  nowIso?: () => string;
}

export interface UserMembershipSyncResult {
  action: 'noop' | 'stale_skip' | 'member_removed' | 'role_synced';
  claimsUpdated: boolean;
  tokensRevoked: boolean;
  profileUpdated: boolean;
  tenantCountReconciled: boolean;
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === 'string');
}

function arraysEqual(a: string[] | null, b: string[] | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isSuperAdminClaimOrDoc(
  claims: Record<string, unknown>,
  doc?: UserMembershipDoc | null,
): boolean {
  return (
    claims.superadmin === true ||
    claims.role === 'super_admin' ||
    doc?.superadmin === true ||
    doc?.isSuperAdmin === true ||
    doc?.role === 'super_admin'
  );
}

/**
 * Core idempotent handler for `/users/{uid}` updates.
 */
export async function handleUserMembershipUpdate(
  uid: string,
  beforeData: UserMembershipDoc | undefined,
  afterData: UserMembershipDoc | undefined,
  deps: UserMembershipSyncDeps,
): Promise<UserMembershipSyncResult> {
  const result: UserMembershipSyncResult = {
    action: 'noop',
    claimsUpdated: false,
    tokensRevoked: false,
    profileUpdated: false,
    tenantCountReconciled: false,
  };

  if (!uid || !beforeData || !afterData) {
    return result;
  }

  const beforeTenantId = normalizeOptionalString(beforeData.tenantId);
  const afterTenantId = normalizeOptionalString(afterData.tenantId);
  const beforeRole = normalizeOptionalString(beforeData.role);
  const afterRole = normalizeOptionalString(afterData.role);
  const beforePerms = normalizeStringArray(beforeData.crudPermissions);
  const afterPerms = normalizeStringArray(afterData.crudPermissions);

  const tenantChanged = beforeTenantId !== afterTenantId;
  const roleChanged = beforeRole !== afterRole;
  const permsChanged = !arraysEqual(beforePerms, afterPerms);

  if (!tenantChanged && !roleChanged && !permsChanged) {
    return result;
  }

  const nowIso = deps.nowIso ? deps.nowIso() : new Date().toISOString();

  // Check live user document so delayed retries never clobber a newer membership state
  // (e.g., if the user was re-invited into a new workspace after removal).
  const liveUser = await deps.getLiveUserDoc(uid);
  const liveTenantId = liveUser ? normalizeOptionalString(liveUser.tenantId) : afterTenantId;
  const liveRole = liveUser ? normalizeOptionalString(liveUser.role) : afterRole;

  if (liveTenantId !== afterTenantId || liveRole !== afterRole) {
    result.action = 'stale_skip';
    return result;
  }

  const authUser = await deps.getAuthUser(uid);
  const existingClaims: Record<string, unknown> =
    authUser?.customClaims && typeof authUser.customClaims === 'object'
      ? { ...authUser.customClaims }
      : {};

  // Case 1: Member removed from tenant (tenantId transitioned from non-empty -> null/empty)
  if (beforeTenantId && !afterTenantId) {
    result.action = 'member_removed';

    const existingClaimTenant = normalizeOptionalString(existingClaims.tenantId);
    const existingClaimRole = normalizeOptionalString(existingClaims.role);
    const preserveSuperAdmin = isSuperAdminClaimOrDoc(existingClaims, afterData);

    // Only clear claims and revoke refresh tokens if active tenant/role claims still exist.
    // This makes retries idempotent and avoids re-revoking fresh post-removal sessions.
    if (!preserveSuperAdmin && (existingClaimTenant !== null || existingClaimRole !== null)) {
      const nextClaims: Record<string, unknown> = { ...existingClaims };
      delete nextClaims.tenantId;
      delete nextClaims.role;
      await deps.setCustomUserClaims(uid, nextClaims);
      result.claimsUpdated = true;

      await deps.revokeRefreshTokens(uid);
      result.tokensRevoked = true;
    }

    // Sync /user_profiles/{uid} idempotently
    const profileDoc = await deps.getUserProfileDoc(uid);
    const profileTenant = normalizeOptionalString(profileDoc?.tenantId);
    const profileRole = normalizeOptionalString(profileDoc?.role);
    if (profileDoc && (profileTenant !== null || profileRole !== null)) {
      await deps.updateUserProfile(uid, {
        tenantId: null,
        role: null,
        updatedAt: nowIso,
      });
      result.profileUpdated = true;
    }

    // Reconcile tenant currentUsers from authoritative active member count.
    // Prevents double-decrement when client removeMemberFromTenant already ran increment(-1),
    // repairs drift if client decrement failed, and stays idempotent across retries.
    const tenantDoc = await deps.getTenantDoc(beforeTenantId);
    if (tenantDoc) {
      const activeCount = Math.max(0, await deps.countActiveTenantMembers(beforeTenantId));
      const storedCount =
        typeof tenantDoc.currentUsers === 'number' && Number.isFinite(tenantDoc.currentUsers)
          ? tenantDoc.currentUsers
          : null;
      if (storedCount !== activeCount) {
        await deps.updateTenantCurrentUsers(beforeTenantId, activeCount);
        result.tenantCountReconciled = true;
      }
    }

    return result;
  }

  // Case 2: Role or permission change for an active tenant member
  if (afterTenantId && (roleChanged || permsChanged || tenantChanged)) {
    result.action = 'role_synced';

    const preserveSuperAdmin = isSuperAdminClaimOrDoc(existingClaims, afterData);
    const targetClaimRole = preserveSuperAdmin
      ? 'super_admin'
      : afterRole || normalizeOptionalString(existingClaims.role) || 'standard_user';

    const existingClaimTenant = normalizeOptionalString(existingClaims.tenantId);
    const existingClaimRole = normalizeOptionalString(existingClaims.role);

    if (existingClaimTenant !== afterTenantId || existingClaimRole !== targetClaimRole) {
      const nextClaims: Record<string, unknown> = {
        ...existingClaims,
        tenantId: afterTenantId,
        role: targetClaimRole,
      };
      if (preserveSuperAdmin) {
        nextClaims.superadmin = true;
      }
      await deps.setCustomUserClaims(uid, nextClaims);
      result.claimsUpdated = true;

      // Revoke refresh tokens when demoting from tenant_admin so stale admin tokens expire promptly
      if (beforeRole === 'tenant_admin' && targetClaimRole !== 'tenant_admin' && !preserveSuperAdmin) {
        await deps.revokeRefreshTokens(uid);
        result.tokensRevoked = true;
      }
    }

    // Sync /user_profiles/{uid}
    const profileDoc = await deps.getUserProfileDoc(uid);
    const profileTenant = normalizeOptionalString(profileDoc?.tenantId);
    const profileRole = normalizeOptionalString(profileDoc?.role);
    const profilePerms = normalizeStringArray(profileDoc?.crudPermissions);

    const needsProfileUpdate =
      profileDoc !== null &&
      (profileTenant !== afterTenantId ||
        profileRole !== targetClaimRole ||
        (afterPerms !== null && !arraysEqual(profilePerms, afterPerms)));

    if (needsProfileUpdate) {
      const profileUpdate: Record<string, unknown> = {
        tenantId: afterTenantId,
        role: targetClaimRole,
        updatedAt: nowIso,
      };
      if (afterPerms !== null) {
        profileUpdate.crudPermissions = afterPerms;
      }
      await deps.updateUserProfile(uid, profileUpdate);
      result.profileUpdated = true;
    }

    return result;
  }

  return result;
}

export function createFirestoreUserMembershipDeps(
  db: Firestore,
  auth: Auth,
): UserMembershipSyncDeps {
  return {
    async getAuthUser(uid: string) {
      try {
        const userRecord = await auth.getUser(uid);
        return { customClaims: userRecord.customClaims as Record<string, unknown> | undefined };
      } catch {
        return null;
      }
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown>) {
      await auth.setCustomUserClaims(uid, claims);
    },
    async revokeRefreshTokens(uid: string) {
      await auth.revokeRefreshTokens(uid);
    },
    async getLiveUserDoc(uid: string) {
      const snap = await db.collection('users').doc(uid).get();
      return snap.exists ? ((snap.data() || {}) as UserMembershipDoc) : null;
    },
    async getUserProfileDoc(uid: string) {
      const snap = await db.collection('user_profiles').doc(uid).get();
      return snap.exists ? ((snap.data() || {}) as Record<string, unknown>) : null;
    },
    async updateUserProfile(uid: string, data: Record<string, unknown>) {
      await db.collection('user_profiles').doc(uid).set(data, { merge: true });
    },
    async countActiveTenantMembers(tenantId: string) {
      const snap = await db.collection('users').where('tenantId', '==', tenantId).get();
      return snap.size;
    },
    async getTenantDoc(tenantId: string) {
      const snap = await db.collection('tenants').doc(tenantId).get();
      return snap.exists ? ((snap.data() || {}) as Record<string, unknown>) : null;
    },
    async updateTenantCurrentUsers(tenantId: string, currentUsers: number) {
      await db.collection('tenants').doc(tenantId).set(
        {
          currentUsers,
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      );
    },
  };
}

export const onUserMembershipUpdated = onDocumentUpdated('users/{uid}', async (event) => {
  const uid = event.params.uid;
  const beforeData = event.data?.before.data() as UserMembershipDoc | undefined;
  const afterData = event.data?.after.data() as UserMembershipDoc | undefined;
  if (!beforeData || !afterData) return;

  const deps = createFirestoreUserMembershipDeps(getAdminDb(), getAdminAuth());
  await handleUserMembershipUpdate(uid, beforeData, afterData, deps);
});
