/**
 * ============================================================
 * FILE: src/server/routes/tenantMemberRoutes.ts
 * PURPOSE:
 *   Transactional server API handlers for tenant member lifecycle mutations:
 *   role updates (PATCH /api/tenants/:tenantId/members/:uid/role) and
 *   member removal (DELETE /api/tenants/:tenantId/members/:uid).
 *
 * RESPONSIBILITIES:
 *   - Enforce tenant_admin tenant scoping (or super_admin global privilege)
 *   - Enforce target privilege checks via evaluateAdminTargetAccess so
 *     tenant_admin callers cannot mutate super_admin or cross-tenant accounts
 *   - Reject self-removal and last-admin removal/demotion with HTTP 409
 *   - Atomically update /users/{uid}, /user_profiles/{uid}, and decrement
 *     tenants/{tenantId}.currentUsers inside a Firestore transaction
 *   - Update or clear Firebase Auth custom claims and call revokeRefreshTokens
 *     immediately so revoked sessions lose active tenant claims
 *   - Support reading legacy ownerUid fields during migration
 *   - Log every role update and member removal action to AuditLogService
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts for tenant member lifecycle routes and invoked by
 *   src/lib/tenancy.ts (updateMemberRole, removeMemberFromTenant) so
 *   firestore.rules remains strictly locked against direct browser mutations.
 *
 * KEY ELEMENTS:
 *   - TenantMemberRoutesDeps
 *   - createUpdateMemberRoleHandler
 *   - createRemoveMemberHandler
 *
 * DEPENDENCIES:
 *   - express (type imports)
 *   - firebase-admin/auth (type imports)
 *   - ../authGuard.ts (AuthedRequest, evaluateAdminTargetAccess, resolveEffectiveTargetClaims, isSuperAdminClaims)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *   - ../../lib/roles.ts (normalizeRole, type CanonicalRole)
 *   - ../../services/audit/AuditLogService.ts (AuditLogService)
 *
 * DATA FLOW:
 *   Input: Authenticated Express request with :tenantId and :uid params
 *   Output: Atomic Firestore updates, Auth claim updates + token revocation,
 *           audit log entry, and JSON response
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace direct client-side Firestore writes in
 *     src/lib/tenancy.ts with transactional server APIs.
 *
 * AI AGENT NOTES:
 *   - Always execute all tx.get() calls before any tx.set()/tx.update() calls.
 *   - Never relax firestore.rules:L301-L308 to allow direct browser mutations.
 *   - Always call revokeRefreshTokens(targetUid) on member removal.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import {
  evaluateAdminTargetAccess,
  isSuperAdminClaims,
  resolveEffectiveTargetClaims,
  type AuthedRequest,
} from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { normalizeRole, type CanonicalRole } from '../../lib/roles.ts';
import type { AuditLogService } from '../../services/audit/AuditLogService.ts';

export interface TenantMemberRoutesDeps {
  getDb: () => Firestore | null;
  getAdminAuth: () => Auth | null;
  getAuditLogService?: () => Pick<AuditLogService, 'logEvent'> | null;
}

class MemberLifecycleError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'MemberLifecycleError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const ACCEPTED_ROLE_INPUTS = new Set([
  'standard_user',
  'standarduser',
  'analyst',
  'user',
  'viewer',
  'editor',
  'tenant_admin',
  'tenantadmin',
  'admin',
  'owner',
  'super_admin',
  'superadmin',
]);

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isAdminRole(role: unknown): boolean {
  const normalized = normalizeRole(role);
  return normalized === 'tenant_admin' || normalized === 'super_admin';
}

function assertTenantAdminScope(
  identity: AuthedRequest['auth']['identity'],
  tenantId: string,
): { isSuper: boolean } {
  const isSuper = identity.isSuperAdmin || normalizeRole(identity.role) === 'super_admin';
  const isTenantAdmin = normalizeRole(identity.role) === 'tenant_admin';
  const callerTenantId = nonEmptyString(identity.tenantId);

  if (!isSuper && !(isTenantAdmin && callerTenantId && callerTenantId === tenantId)) {
    throw new MemberLifecycleError(
      403,
      'FORBIDDEN_TENANT_SCOPE',
      'Insufficient permissions to manage members for this workspace.',
    );
  }
  return { isSuper };
}

function resolveTenantOwnerId(tenantData: Record<string, unknown> | null | undefined): string | null {
  if (!tenantData || typeof tenantData !== 'object') return null;
  return nonEmptyString(tenantData.ownerId) || nonEmptyString(tenantData.ownerUid);
}

async function getTargetAuthUser(
  adminAuth: Auth,
  targetUid: string,
): Promise<{ uid: string; customClaims?: Record<string, unknown> } | null> {
  if (typeof adminAuth.getUser !== 'function') return null;
  try {
    const record = await adminAuth.getUser(targetUid);
    return {
      uid: record.uid,
      customClaims:
        record.customClaims && typeof record.customClaims === 'object'
          ? { ...record.customClaims }
          : undefined,
    };
  } catch (err: unknown) {
    if ((err as { code?: unknown })?.code === 'auth/user-not-found') {
      return null;
    }
    throw err;
  }
}

/**
 * PATCH /api/tenants/:tenantId/members/:uid/role
 * Updates a tenant member's role (and optional crudPermissions) atomically
 * across /users/{uid}, /user_profiles/{uid}, and Firebase Auth custom claims.
 */
export function createUpdateMemberRoleHandler(
  deps: TenantMemberRoutesDeps,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    if (!adminAuth || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const tenantId = nonEmptyString(req.params?.tenantId);
    const targetUid = nonEmptyString(req.params?.uid);
    const rawRole = nonEmptyString(req.body?.role);
    const crudPermissions = req.body?.crudPermissions;

    if (!tenantId || !targetUid) {
      return res.status(400).json({ error: 'Missing tenantId or member uid' });
    }
    if (!rawRole) {
      return res.status(400).json({ error: 'Missing required field: role' });
    }

    const roleKey = rawRole.toLowerCase().replace(/[\s-]+/g, '_');
    if (!ACCEPTED_ROLE_INPUTS.has(roleKey)) {
      return res.status(400).json({
        error: 'Invalid role: must be standard_user, tenant_admin, or super_admin',
        code: 'INVALID_ROLE',
      });
    }

    const canonicalRole: CanonicalRole = normalizeRole(rawRole);

    if (
      crudPermissions !== undefined &&
      (!Array.isArray(crudPermissions) ||
        !crudPermissions.every((item) => typeof item === 'string'))
    ) {
      return res.status(400).json({
        error: 'Invalid crudPermissions: expected an array of strings',
        code: 'INVALID_PERMISSIONS',
      });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const { isSuper } = assertTenantAdminScope(identity, tenantId);

      if (canonicalRole === 'super_admin' && !isSuper) {
        return res.status(403).json({
          error: 'Forbidden: Only super_admin can assign super_admin role',
          code: 'FORBIDDEN_ROLE_ASSIGNMENT',
        });
      }

      const targetAuthUser = await getTargetAuthUser(adminAuth, targetUid);
      const nowIso = new Date().toISOString();

      const tenantRef = db.collection('tenants').doc(tenantId);
      const userRef = db.collection('users').doc(targetUid);
      const profileRef = db.collection('user_profiles').doc(targetUid);
      const membersQuery = db.collection('users').where('tenantId', '==', tenantId);

      const txResult = await db.runTransaction(async (tx) => {
        const [tenantSnap, userSnap, profileSnap, membersSnap] = await Promise.all([
          tx.get(tenantRef),
          tx.get(userRef),
          tx.get(profileRef),
          tx.get(membersQuery),
        ]);

        if (!tenantSnap?.exists) {
          throw new MemberLifecycleError(404, 'TENANT_NOT_FOUND', 'Workspace not found.');
        }

        const userData = userSnap?.exists ? (userSnap.data() || {}) : null;
        const profileData = profileSnap?.exists ? (profileSnap.data() || {}) : null;
        const targetTenantId =
          nonEmptyString(userData?.tenantId) ||
          nonEmptyString(profileData?.tenantId) ||
          nonEmptyString(targetAuthUser?.customClaims?.tenantId);

        if (!userData && !profileData && !targetAuthUser) {
          throw new MemberLifecycleError(404, 'MEMBER_NOT_FOUND', 'Team member not found.');
        }

        const effectiveTargetClaims = resolveEffectiveTargetClaims(
          targetAuthUser?.customClaims,
          userData ?? profileData,
        );

        if (!isSuper) {
          const access = evaluateAdminTargetAccess(identity, effectiveTargetClaims, 'update role for');
          if (!access.allowed) {
            throw new MemberLifecycleError(
              access.status ?? 403,
              access.reason === 'tenant_mismatch' ? 'TENANT_MISMATCH' : 'FORBIDDEN_TARGET',
              access.error ?? 'Forbidden',
            );
          }
        }

        if (targetTenantId !== tenantId) {
          throw new MemberLifecycleError(
            404,
            'MEMBER_NOT_IN_TENANT',
            'User is not a member of this workspace.',
          );
        }

        const previousRole =
          nonEmptyString(userData?.role) ||
          nonEmptyString(profileData?.role) ||
          nonEmptyString(targetAuthUser?.customClaims?.role) ||
          'standard_user';

        // Last-admin protection: block demoting the final remaining admin of the tenant.
        if (isAdminRole(previousRole) && !isAdminRole(canonicalRole)) {
          const memberDocs: Array<{ id: string; data: () => Record<string, unknown> }> =
            Array.isArray(membersSnap?.docs) ? membersSnap.docs : [];
          const otherAdmins = memberDocs.filter((docSnap) => {
            if (docSnap.id === targetUid) return false;
            const d = docSnap.data() || {};
            return isAdminRole(d.role) || d.isSuperAdmin === true;
          });
          if (otherAdmins.length === 0) {
            throw new MemberLifecycleError(
              409,
              'LAST_ADMIN_FORBIDDEN',
              'Cannot demote the last remaining administrator of this workspace.',
            );
          }
        }

        const targetIsSuper =
          canonicalRole === 'super_admin' ||
          isSuperAdminClaims(targetAuthUser?.customClaims) ||
          userData?.isSuperAdmin === true;

        const userUpdate: Record<string, unknown> = {
          role: canonicalRole,
          roles: [canonicalRole],
          isSuperAdmin: targetIsSuper,
          updatedAt: nowIso,
        };
        const profileUpdate: Record<string, unknown> = {
          role: canonicalRole,
          updatedAt: nowIso,
        };
        if (crudPermissions !== undefined) {
          userUpdate.crudPermissions = crudPermissions;
          profileUpdate.crudPermissions = crudPermissions;
        }

        tx.set(userRef, userUpdate, { merge: true });
        tx.set(profileRef, profileUpdate, { merge: true });

        return { previousRole, targetIsSuper };
      });

      if (targetAuthUser) {
        const nextClaims: Record<string, unknown> = {
          ...(targetAuthUser.customClaims || {}),
          role: canonicalRole,
          tenantId,
        };
        if (txResult.targetIsSuper) {
          nextClaims.superadmin = true;
          nextClaims.isSuperAdmin = true;
        }
        await adminAuth.setCustomUserClaims(targetUid, nextClaims);
        if (typeof adminAuth.revokeRefreshTokens === 'function') {
          await adminAuth.revokeRefreshTokens(targetUid);
        }
      }

      const auditService = deps.getAuditLogService?.();
      if (auditService) {
        try {
          await auditService.logEvent({
            tenantId,
            action: 'role.change',
            outcome: 'success',
            actor: {
              uid: decodedToken.uid,
              email: decodedToken.email,
              role: identity.role || undefined,
              rawIp: req.ip,
            },
            resourceType: 'user',
            resourceId: targetUid,
            metadata: {
              previousRole: txResult.previousRole,
              newRole: canonicalRole,
              ...(crudPermissions !== undefined ? { crudPermissions } : {}),
            },
          });
        } catch (auditErr) {
          console.warn('[TenantMembers] Failed to record role.change audit log:', auditErr);
        }
      }

      return res.json({
        success: true,
        uid: targetUid,
        tenantId,
        role: canonicalRole,
      });
    } catch (err: unknown) {
      if (err instanceof MemberLifecycleError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      console.error('[TenantMembers] Update role error:', err);
      return sendSafeError(res, err, { message: 'Failed to update member role.' });
    }
  };
}

/**
 * DELETE /api/tenants/:tenantId/members/:uid
 * Atomically removes a member from the tenant across /users/{uid},
 * /user_profiles/{uid}, decrements tenants/{tenantId}.currentUsers,
 * clears Firebase Auth custom claims, revokes refresh tokens, and logs an audit event.
 */
export function createRemoveMemberHandler(
  deps: TenantMemberRoutesDeps,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    if (!adminAuth || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const tenantId = nonEmptyString(req.params?.tenantId);
    const targetUid = nonEmptyString(req.params?.uid);

    if (!tenantId || !targetUid) {
      return res.status(400).json({ error: 'Missing tenantId or member uid' });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const { isSuper } = assertTenantAdminScope(identity, tenantId);

      if (targetUid === decodedToken.uid) {
        return res.status(409).json({
          error: 'You cannot remove yourself from the workspace.',
          code: 'SELF_REMOVAL_FORBIDDEN',
        });
      }

      const targetAuthUser = await getTargetAuthUser(adminAuth, targetUid);
      const nowIso = new Date().toISOString();

      const tenantRef = db.collection('tenants').doc(tenantId);
      const userRef = db.collection('users').doc(targetUid);
      const profileRef = db.collection('user_profiles').doc(targetUid);
      const membersQuery = db.collection('users').where('tenantId', '==', tenantId);

      const txResult = await db.runTransaction(async (tx) => {
        const [tenantSnap, userSnap, profileSnap, membersSnap] = await Promise.all([
          tx.get(tenantRef),
          tx.get(userRef),
          tx.get(profileRef),
          tx.get(membersQuery),
        ]);

        if (!tenantSnap?.exists) {
          throw new MemberLifecycleError(404, 'TENANT_NOT_FOUND', 'Workspace not found.');
        }

        const tenantData = tenantSnap.data() || {};
        const userData = userSnap?.exists ? (userSnap.data() || {}) : null;
        const profileData = profileSnap?.exists ? (profileSnap.data() || {}) : null;

        if (!userData && !profileData && !targetAuthUser) {
          throw new MemberLifecycleError(404, 'MEMBER_NOT_FOUND', 'Team member not found.');
        }

        const targetTenantId =
          nonEmptyString(userData?.tenantId) ||
          nonEmptyString(profileData?.tenantId) ||
          nonEmptyString(targetAuthUser?.customClaims?.tenantId);

        const effectiveTargetClaims = resolveEffectiveTargetClaims(
          targetAuthUser?.customClaims,
          userData ?? profileData,
        );

        if (!isSuper) {
          const access = evaluateAdminTargetAccess(identity, effectiveTargetClaims, 'remove');
          if (!access.allowed) {
            throw new MemberLifecycleError(
              access.status ?? 403,
              access.reason === 'tenant_mismatch' ? 'TENANT_MISMATCH' : 'FORBIDDEN_TARGET',
              access.error ?? 'Forbidden',
            );
          }
        }

        if (targetTenantId !== tenantId) {
          throw new MemberLifecycleError(
            404,
            'MEMBER_NOT_IN_TENANT',
            'User is not a member of this workspace.',
          );
        }

        const removedRole =
          nonEmptyString(userData?.role) ||
          nonEmptyString(profileData?.role) ||
          nonEmptyString(targetAuthUser?.customClaims?.role) ||
          'standard_user';

        const ownerId = resolveTenantOwnerId(tenantData);
        const targetIsAdminOrOwner = isAdminRole(removedRole) || ownerId === targetUid;

        // Last-admin protection: never leave a workspace without at least one admin.
        if (targetIsAdminOrOwner) {
          const memberDocs: Array<{ id: string; data: () => Record<string, unknown> }> =
            Array.isArray(membersSnap?.docs) ? membersSnap.docs : [];
          const otherAdmins = memberDocs.filter((docSnap) => {
            if (docSnap.id === targetUid) return false;
            const d = docSnap.data() || {};
            return isAdminRole(d.role) || d.isSuperAdmin === true;
          });
          if (otherAdmins.length === 0) {
            throw new MemberLifecycleError(
              409,
              'LAST_ADMIN_FORBIDDEN',
              'Cannot remove the last remaining administrator from this workspace.',
            );
          }
        }

        const currentUsers = Number(tenantData.currentUsers ?? 1);
        const nextCurrentUsers = Math.max(0, (Number.isFinite(currentUsers) ? currentUsers : 1) - 1);

        // Atomically clear tenant membership on users/{uid} and user_profiles/{uid}
        tx.set(
          userRef,
          {
            tenantId: null,
            role: null,
            roles: [],
            workspaceType: null,
            updatedAt: nowIso,
          },
          { merge: true },
        );

        tx.set(
          profileRef,
          {
            tenantId: null,
            role: null,
            tenantName: null,
            workspaceType: null,
            updatedAt: nowIso,
          },
          { merge: true },
        );

        // Atomically decrement currentUsers on tenants/{tenantId}
        tx.set(
          tenantRef,
          {
            currentUsers: nextCurrentUsers,
            updatedAt: nowIso,
          },
          { merge: true },
        );

        return {
          removedRole,
          nextCurrentUsers,
          targetIsSuper:
            isSuperAdminClaims(targetAuthUser?.customClaims) ||
            userData?.isSuperAdmin === true,
        };
      });

      // Clear tenantId and role from Firebase Auth custom claims and revoke refresh tokens immediately.
      if (targetAuthUser) {
        const nextClaims: Record<string, unknown> = {
          ...(targetAuthUser.customClaims || {}),
        };
        delete nextClaims.tenantId;
        delete nextClaims.role;
        if (txResult.targetIsSuper) {
          nextClaims.superadmin = true;
          nextClaims.isSuperAdmin = true;
          nextClaims.role = 'super_admin';
        }
        await adminAuth.setCustomUserClaims(targetUid, nextClaims);
        if (typeof adminAuth.revokeRefreshTokens === 'function') {
          await adminAuth.revokeRefreshTokens(targetUid);
        }
      }

      const auditService = deps.getAuditLogService?.();
      if (auditService) {
        try {
          await auditService.logEvent({
            tenantId,
            action: 'tenant.member.removed',
            outcome: 'success',
            actor: {
              uid: decodedToken.uid,
              email: decodedToken.email,
              role: identity.role || undefined,
              rawIp: req.ip,
            },
            resourceType: 'user',
            resourceId: targetUid,
            metadata: {
              removedRole: txResult.removedRole,
              currentUsers: txResult.nextCurrentUsers,
            },
          });
        } catch (auditErr) {
          console.warn('[TenantMembers] Failed to record tenant.member.removed audit log:', auditErr);
        }
      }

      return res.json({
        success: true,
        uid: targetUid,
        tenantId,
        currentUsers: txResult.nextCurrentUsers,
      });
    } catch (err: unknown) {
      if (err instanceof MemberLifecycleError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      console.error('[TenantMembers] Remove member error:', err);
      return sendSafeError(res, err, { message: 'Failed to remove team member.' });
    }
  };
}
