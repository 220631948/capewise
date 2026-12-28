/**
 * ============================================================
 * FILE: src/server/routes/tenantMemberRoutes.ts
 * PURPOSE:
 *   Handler factories for authenticated tenant member mutation endpoints:
 *     - PATCH /api/tenants/members/:uid/role
 *     - DELETE /api/tenants/members/:uid
 *   Enforces strict tenant isolation, anti-privilege-escalation, super_admin
 *   target protection, last-tenant-admin safeguards, dual Firestore updates
 *   (/users/{uid} and /user_profiles/{uid}), Firebase Auth custom claim sync,
 *   tenant seat counter decrement on removal, and audit logging.
 *
 * RESPONSIBILITIES:
 *   - Enforce same-tenant boundaries for tenant_admin callers (403 on mismatch)
 *   - Reject privilege escalation to super_admin by non-super-admins (403)
 *   - Block modifications or removal of super_admin targets by non-super-admins (403)
 *   - Prevent demoting or removing the last tenant_admin in a workspace (409)
 *   - Persist role / removal changes to /users/{uid} and /user_profiles/{uid}
 *   - Decrement tenants/{tenantId}.currentUsers on member removal
 *   - Synchronize Firebase Auth custom claims via setCustomUserClaims
 *   - Record immutable audit log events via AuditLogService
 *
 * ARCHITECTURE ROLE:
 *   Handler factories consumed by server.ts, which owns route registration and
 *   inline middleware (adminWriteLimiter, adminRequireRole, requireDbInitialized,
 *   requireAuthorizedTenant). Consumers: server.ts, tenantMemberRoutes.test.ts.
 *
 * KEY ELEMENTS:
 *   - TenantMemberRouteDependencies
 *   - createUpdateTenantMemberRoleHandler
 *   - createRemoveTenantMemberHandler
 *
 * DEPENDENCIES:
 *   - express (type only)
 *   - firebase-admin/firestore (FieldValue)
 *   - ../authGuard.ts (AuthedRequest type only)
 *   - ../middleware/requireAuthorizedTenant.ts (getAuthorizedTenantId)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *   - ../../lib/roles.ts (normalizeRole, type CanonicalRole)
 *   - ../../services/audit/AuditLogService.ts (type AuditLogService)
 *
 * DATA FLOW:
 *   Input:
 *     Authenticated PATCH/DELETE requests with :uid param, req.auth, and
 *     res.locals.authorizedTenantId
 *   Output:
 *     200 JSON result or 400/403/404/409/500 structured error JSON
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added server-side member role and removal endpoints so
 *     tenant_admin workflows never attempt direct client writes to /users/{uid}
 *     (which firestore.rules restricts to super_admin).
 *
 * AI AGENT NOTES:
 *   - Keep adminRequireRole() and requireAuthorizedTenant inline at the
 *     registration site in server.ts.
 *   - Never allow non-super-admin callers to assign super_admin or touch
 *     members belonging to another tenant.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import type { AuthedRequest } from '../authGuard.ts';
import { getAuthorizedTenantId } from '../middleware/requireAuthorizedTenant.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { normalizeRole, type CanonicalRole } from '../../lib/roles.ts';
import type { AuditLogInput } from '../../services/audit/AuditLogService.ts';

export interface TenantMemberAuthClient {
  getUser?: (uid: string) => Promise<{ customClaims?: Record<string, unknown> }>;
  setCustomUserClaims: (uid: string, customUserClaims: Record<string, unknown> | null) => Promise<void>;
}

export interface TenantMemberAuditClient {
  logEvent: (input: AuditLogInput) => Promise<unknown>;
}

export interface TenantMemberRouteDependencies {
  getDb: () => any;
  getAdminAuth: () => TenantMemberAuthClient | null | undefined;
  getAuditLogService: () => TenantMemberAuditClient;
  increment?: (delta: number) => unknown;
}

const KNOWN_ROLE_INPUTS = new Set([
  'super_admin',
  'superadmin',
  'tenant_admin',
  'tenantadmin',
  'admin',
  'owner',
  'standard_user',
  'standarduser',
  'analyst',
  'user',
  'viewer',
  'editor',
]);

function isTargetSuperAdmin(targetData: Record<string, unknown>): boolean {
  return (
    normalizeRole(targetData.role) === 'super_admin' ||
    targetData.isSuperAdmin === true ||
    targetData.superadmin === true
  );
}

async function countTenantAdmins(db: any, tenantId: string): Promise<number> {
  const snap = await db.collection('users').where('tenantId', '==', tenantId).get();
  const docs: any[] = Array.isArray(snap?.docs) ? snap.docs : [];
  return docs.reduce((count, docSnap) => {
    const data = typeof docSnap?.data === 'function' ? docSnap.data() : {};
    return normalizeRole(data?.role) === 'tenant_admin' ? count + 1 : count;
  }, 0);
}

async function readExistingClaims(
  adminAuth: TenantMemberAuthClient,
  uid: string
): Promise<Record<string, unknown>> {
  if (typeof adminAuth.getUser !== 'function') return {};
  try {
    const record = await adminAuth.getUser(uid);
    return record?.customClaims && typeof record.customClaims === 'object'
      ? { ...record.customClaims }
      : {};
  } catch {
    return {};
  }
}

/**
 * PATCH /api/tenants/members/:uid/role
 * Updates a tenant member's role (and optional crudPermissions) via Admin SDK,
 * syncs Firebase Auth custom claims, and writes an audit log entry.
 */
export function createUpdateTenantMemberRoleHandler(
  deps: TenantMemberRouteDependencies
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized', code: 'DB_NOT_INITIALIZED' });
    }
    if (!adminAuth) {
      return res.status(500).json({ error: 'Authentication service not initialized', code: 'AUTH_NOT_INITIALIZED' });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const resolvedTenantId = getAuthorizedTenantId(res);
    const targetUid = typeof req.params?.uid === 'string' ? req.params.uid.trim() : '';
    if (!targetUid) {
      return res.status(400).json({ error: 'Member UID is required', code: 'INVALID_MEMBER_UID' });
    }

    const requestedRoleRaw = typeof req.body?.role === 'string' ? req.body.role.trim() : '';
    if (!requestedRoleRaw) {
      return res.status(400).json({ error: 'A valid role is required', code: 'INVALID_ROLE' });
    }

    const rawCrudPermissions = req.body?.crudPermissions;
    let crudPermissions: string[] | undefined;
    if (rawCrudPermissions !== undefined) {
      if (
        !Array.isArray(rawCrudPermissions) ||
        !rawCrudPermissions.every((item) => typeof item === 'string' && item.trim().length > 0)
      ) {
        return res.status(400).json({
          error: 'crudPermissions must be an array of non-empty strings',
          code: 'INVALID_CRUD_PERMISSIONS',
        });
      }
      crudPermissions = rawCrudPermissions.map((item) => item.trim());
    }

    const requestedKey = requestedRoleRaw.toLowerCase().replace(/[\s-]+/g, '_');
    const normalizedRequested = normalizeRole(requestedRoleRaw);
    if (normalizedRequested === 'super_admin' && !identity.isSuperAdmin) {
      return res.status(403).json({
        error: 'Cannot assign super_admin role',
        code: 'ROLE_ESCALATION_FORBIDDEN',
      });
    }

    try {
      const targetUserRef = db.collection('users').doc(targetUid);
      const targetUserSnap = await targetUserRef.get();
      if (!targetUserSnap.exists) {
        return res.status(404).json({ error: 'Member not found', code: 'MEMBER_NOT_FOUND' });
      }

      const targetData = (targetUserSnap.data() || {}) as Record<string, unknown>;
      const targetTenantId = typeof targetData.tenantId === 'string' ? targetData.tenantId.trim() : '';

      if (!identity.isSuperAdmin && targetTenantId !== resolvedTenantId) {
        return res.status(403).json({
          error: 'Cross-tenant member modification denied',
          code: 'TENANT_MISMATCH',
        });
      }

      if (isTargetSuperAdmin(targetData) && !identity.isSuperAdmin) {
        return res.status(403).json({
          error: 'Cannot modify a super_admin user',
          code: 'SUPER_ADMIN_PROTECTED',
        });
      }

      const effectiveTenantId = targetTenantId || resolvedTenantId;
      let storedRole: string;
      let claimRole: CanonicalRole;
      let customRoleId: string | null = null;

      if (KNOWN_ROLE_INPUTS.has(requestedKey)) {
        storedRole = normalizedRequested;
        claimRole = normalizedRequested;
      } else {
        const customRoleSnap = await db
          .collection('tenants')
          .doc(effectiveTenantId)
          .collection('roles')
          .doc(requestedRoleRaw)
          .get();
        if (!customRoleSnap.exists) {
          return res.status(400).json({ error: 'Invalid role', code: 'INVALID_ROLE' });
        }
        storedRole = requestedRoleRaw;
        claimRole = 'standard_user';
        customRoleId = requestedRoleRaw;
      }

      const targetCanonicalRole = normalizeRole(targetData.role);
      if (targetCanonicalRole === 'tenant_admin' && claimRole !== 'tenant_admin') {
        const adminCount = await countTenantAdmins(db, effectiveTenantId);
        if (adminCount <= 1) {
          return res.status(409).json({
            error: 'Cannot demote the last tenant admin in this workspace.',
            code: 'LAST_TENANT_ADMIN',
          });
        }
      }

      const now = new Date();
      const userUpdate: Record<string, unknown> = {
        role: storedRole,
        updatedAt: now,
      };
      if (crudPermissions !== undefined) {
        userUpdate.crudPermissions = crudPermissions;
      }
      if (claimRole === 'super_admin') {
        userUpdate.isSuperAdmin = true;
      } else if (targetData.isSuperAdmin === true || targetData.superadmin === true) {
        userUpdate.isSuperAdmin = false;
        userUpdate.superadmin = false;
      }

      await targetUserRef.update(userUpdate);
      await db.collection('user_profiles').doc(targetUid).set(
        {
          role: storedRole,
          updatedAt: now,
        },
        { merge: true }
      );

      const existingClaims = await readExistingClaims(adminAuth, targetUid);
      const nextClaims: Record<string, unknown> = {
        ...existingClaims,
        role: claimRole,
        tenantId: effectiveTenantId,
      };
      if (claimRole === 'super_admin') {
        nextClaims.superadmin = true;
      } else {
        delete nextClaims.superadmin;
      }
      if (customRoleId) {
        nextClaims.customRoleId = customRoleId;
      } else {
        delete nextClaims.customRoleId;
      }

      await adminAuth.setCustomUserClaims(targetUid, nextClaims);

      try {
        await deps.getAuditLogService().logEvent({
          tenantId: effectiveTenantId,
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
            previousRole: targetData.role ?? null,
            newRole: storedRole,
            canonicalRole: claimRole,
            crudPermissionsUpdated: crudPermissions !== undefined,
          },
        });
      } catch (auditErr) {
        console.warn('[Tenant Members] Failed to record role change audit log:', auditErr);
      }

      return res.json({
        success: true,
        uid: targetUid,
        role: storedRole,
        canonicalRole: claimRole,
        tenantId: effectiveTenantId,
        ...(crudPermissions !== undefined ? { crudPermissions } : {}),
      });
    } catch (err) {
      return sendSafeError(res, err, { message: 'Failed to update member role' });
    }
  };
}

/**
 * DELETE /api/tenants/members/:uid
 * Removes a member from the tenant via Admin SDK, decrements
 * tenants/{tenantId}.currentUsers, clears tenant/role custom claims, and
 * writes an audit log entry.
 */
export function createRemoveTenantMemberHandler(
  deps: TenantMemberRouteDependencies
): RequestHandler {
  const increment = deps.increment ?? ((delta: number) => FieldValue.increment(delta));

  return async (req, res) => {
    const db = deps.getDb();
    const adminAuth = deps.getAdminAuth();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized', code: 'DB_NOT_INITIALIZED' });
    }
    if (!adminAuth) {
      return res.status(500).json({ error: 'Authentication service not initialized', code: 'AUTH_NOT_INITIALIZED' });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const resolvedTenantId = getAuthorizedTenantId(res);
    const targetUid = typeof req.params?.uid === 'string' ? req.params.uid.trim() : '';
    if (!targetUid) {
      return res.status(400).json({ error: 'Member UID is required', code: 'INVALID_MEMBER_UID' });
    }

    try {
      const targetUserRef = db.collection('users').doc(targetUid);
      const targetUserSnap = await targetUserRef.get();
      if (!targetUserSnap.exists) {
        return res.status(404).json({ error: 'Member not found', code: 'MEMBER_NOT_FOUND' });
      }

      const targetData = (targetUserSnap.data() || {}) as Record<string, unknown>;
      const targetTenantId = typeof targetData.tenantId === 'string' ? targetData.tenantId.trim() : '';

      if (!identity.isSuperAdmin && targetTenantId !== resolvedTenantId) {
        return res.status(403).json({
          error: 'Cross-tenant member removal denied',
          code: 'TENANT_MISMATCH',
        });
      }

      if (isTargetSuperAdmin(targetData) && !identity.isSuperAdmin) {
        return res.status(403).json({
          error: 'Cannot remove a super_admin user',
          code: 'SUPER_ADMIN_PROTECTED',
        });
      }

      const effectiveTenantId = targetTenantId || resolvedTenantId;
      const targetCanonicalRole = normalizeRole(targetData.role);
      if (targetCanonicalRole === 'tenant_admin') {
        const adminCount = await countTenantAdmins(db, effectiveTenantId);
        if (adminCount <= 1) {
          return res.status(409).json({
            error: 'Cannot remove the last tenant admin from this workspace.',
            code: 'LAST_TENANT_ADMIN',
          });
        }
      }

      const now = new Date();
      await targetUserRef.update({
        tenantId: null,
        role: null,
        updatedAt: now,
      });

      await db.collection('user_profiles').doc(targetUid).set(
        {
          tenantId: null,
          role: null,
          updatedAt: now,
        },
        { merge: true }
      );

      if (effectiveTenantId) {
        const tenantRef = db.collection('tenants').doc(effectiveTenantId);
        const tenantSnap = await tenantRef.get();
        if (tenantSnap.exists) {
          const tenantData = (tenantSnap.data() || {}) as Record<string, unknown>;
          const currentUsers = Number(tenantData.currentUsers ?? 0);
          if (currentUsers > 0) {
            await tenantRef.update({
              currentUsers: increment(-1),
              updatedAt: now,
            });
          } else {
            await tenantRef.update({
              currentUsers: 0,
              updatedAt: now,
            });
          }
        }
      }

      const existingClaims = await readExistingClaims(adminAuth, targetUid);
      const nextClaims: Record<string, unknown> = { ...existingClaims };
      delete nextClaims.role;
      delete nextClaims.tenantId;
      delete nextClaims.customRoleId;
      await adminAuth.setCustomUserClaims(targetUid, nextClaims);

      try {
        await deps.getAuditLogService().logEvent({
          tenantId: effectiveTenantId,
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
            removedEmail: targetData.email ?? null,
            previousRole: targetData.role ?? null,
          },
        });
      } catch (auditErr) {
        console.warn('[Tenant Members] Failed to record member removal audit log:', auditErr);
      }

      return res.json({
        success: true,
        uid: targetUid,
        tenantId: effectiveTenantId,
      });
    } catch (err) {
      return sendSafeError(res, err, { message: 'Failed to remove member from workspace' });
    }
  };
}
