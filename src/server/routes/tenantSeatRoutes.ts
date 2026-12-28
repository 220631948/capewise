/**
 * ============================================================
 * FILE: src/server/routes/tenantSeatRoutes.ts
 * PURPOSE:
 *   Authenticated server route handlers for tenant workspace upgrades
 *   (personal -> organization) and atomic member removal. Replaces
 *   direct browser Firestore writes so PLAN_CATALOG seat limits and
 *   tenants/{tenantId}.currentUsers are enforced server-side inside
 *   Firestore transactions.
 *
 * RESPONSIBILITIES:
 *   - POST /api/tenants/upgrade-to-organization — transactionally upgrades
 *     a personal workspace to an organization with maxUsers resolved from
 *     active /subscriptions/{tenantId} and PLAN_CATALOG (2 on free tier).
 *   - DELETE /api/tenants/members/:uid — transactionally removes a member
 *     from a tenant and decrements currentUsers by 1 (clamped at 0)
 *     without modifying tenants/{tenantId}.createdAt.
 *
 * ARCHITECTURE ROLE:
 *   Express handler factories consumed by server.ts with adminRequireRole
 *   and adminWriteLimiter middleware.
 *
 * KEY ELEMENTS:
 *   - TenantSeatRouteDependencies
 *   - createUpgradeToOrganizationHandler
 *   - createRemoveTenantMemberHandler
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - firebase-admin/auth Auth (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../http/sendSafeError.ts
 *   - ../../services/tenancy/TenantSeatService.ts
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated admin request with tenant context
 *   Output: JSON confirmation with authoritative seat limit and usage counts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial server endpoints replacing direct client Firestore writes
 *     in TenantSettingsPage.handleUpgradeToOrganization and tenancy.removeMemberFromTenant.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { Auth } from 'firebase-admin/auth';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  normalizeCurrentUsers,
  resolveEffectiveMaxUsers,
  TenantSeatError,
  type SeatFirestoreDb,
  type SeatFirestoreDocSnapshot,
  type SeatFirestoreLikeDb,
  type SeatFirestoreTransaction,
} from '../../services/tenancy/TenantSeatService.ts';
import type { SubscriptionRecord } from '../../services/billing/types.ts';
import type { AuditLogInput } from '../../services/audit/AuditLogService.ts';

export interface TenantSeatRouteDependencies {
  getDb: () => SeatFirestoreDb | null;
  getAdminAuth?: () => Auth | null;
  getAuditLogService?: () => {
    logEvent: (event: AuditLogInput) => Promise<unknown>;
  };
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * POST /api/tenants/upgrade-to-organization
 * Upgrades a personal workspace to an organization inside a Firestore transaction,
 * assigning maxUsers strictly from active /subscriptions/{tenantId} + PLAN_CATALOG.
 */
export function createUpgradeToOrganizationHandler(
  deps: TenantSeatRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized' });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const isSuper = identity.isSuperAdmin || identity.role === 'super_admin';
    const callerTenantId = nonEmptyString(identity.tenantId);
    const requestedTenantId = nonEmptyString(req.body?.tenantId);
    const orgName = nonEmptyString(req.body?.name);

    if (!orgName) {
      return res.status(400).json({
        error: 'An organization name is required to upgrade your workspace.',
        code: 'INVALID_ORGANIZATION_NAME',
      });
    }

    if (!isSuper && requestedTenantId && callerTenantId && requestedTenantId !== callerTenantId) {
      return res.status(403).json({
        error: 'Cross-tenant workspace upgrade is forbidden.',
        code: 'TENANT_MISMATCH',
      });
    }

    const tenantId = isSuper ? (requestedTenantId || callerTenantId) : callerTenantId;
    if (!tenantId) {
      return res.status(403).json({
        error: 'Tenant context required.',
        code: 'TENANT_REQUIRED',
      });
    }

    try {
      const seatDb = db as unknown as SeatFirestoreLikeDb;
      const tenantRef = seatDb.collection('tenants').doc(tenantId);
      const subRef = seatDb.collection('subscriptions').doc(tenantId);

      const result = await seatDb.runTransaction(async (tx: SeatFirestoreTransaction) => {
        const [tenantSnap, subSnap] = (await Promise.all([
          tx.get(tenantRef),
          tx.get(subRef),
        ])) as [SeatFirestoreDocSnapshot, SeatFirestoreDocSnapshot];

        if (!tenantSnap?.exists) {
          throw new TenantSeatError('Tenant not found', 'TENANT_NOT_FOUND', 404);
        }

        const tenantData = tenantSnap.data() || {};
        const subData = subSnap?.exists ? (subSnap.data() as Partial<SubscriptionRecord>) : null;
        const maxUsers = resolveEffectiveMaxUsers(subData, { workspaceType: 'organization' });
        const currentUsers = Math.max(1, normalizeCurrentUsers(tenantData.currentUsers, 1));
        const nowIso = new Date().toISOString();

        tx.update(tenantRef, {
          name: orgName,
          workspaceType: 'organization',
          maxUsers,
          currentUsers,
          updatedAt: nowIso,
        });

        return {
          id: tenantId,
          name: orgName,
          workspaceType: 'organization' as const,
          maxUsers,
          currentUsers,
          updatedAt: nowIso,
        };
      });

      try {
        await deps.getAuditLogService?.().logEvent({
          tenantId,
          action: 'tenant.workspace.upgraded_to_organization',
          outcome: 'success',
          actor: {
            uid: decodedToken.uid,
            email: decodedToken.email,
            role: identity.role || undefined,
            rawIp: req.ip,
          },
          resourceType: 'tenant',
          resourceId: tenantId,
          metadata: {
            name: result.name,
            maxUsers: result.maxUsers,
            currentUsers: result.currentUsers,
          },
        });
      } catch (auditErr) {
        console.warn('[Tenant Seat] Failed to record workspace upgrade audit log:', auditErr);
      }

      return res.json({
        success: true,
        tenant: result,
      });
    } catch (err) {
      if (err instanceof TenantSeatError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      console.error('UPGRADE_TO_ORGANIZATION_ERROR', err);
      return sendSafeError(res, err, { message: 'Failed to upgrade workspace to organization.' });
    }
  };
}

/**
 * DELETE /api/tenants/members/:uid
 * Atomically removes a member from a tenant and decrements tenants/{tenantId}.currentUsers
 * by 1 (never allowing negative counts) inside a Firestore transaction.
 */
export function createRemoveTenantMemberHandler(
  deps: TenantSeatRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Database not initialized' });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const isSuper = identity.isSuperAdmin || identity.role === 'super_admin';
    const callerTenantId = nonEmptyString(identity.tenantId);
    const requestedTenantId =
      nonEmptyString(req.body?.tenantId) ||
      nonEmptyString(req.query?.tenantId);
    const rawUid = Array.isArray(req.params?.uid) ? req.params.uid[0] : req.params?.uid;
    const targetUid = nonEmptyString(rawUid);

    if (!targetUid) {
      return res.status(400).json({ error: 'Target user ID is required.', code: 'INVALID_USER_ID' });
    }

    if (!isSuper && requestedTenantId && callerTenantId && requestedTenantId !== callerTenantId) {
      return res.status(403).json({
        error: 'Cross-tenant member removal is forbidden.',
        code: 'TENANT_MISMATCH',
      });
    }

    const tenantId = isSuper ? (requestedTenantId || callerTenantId) : callerTenantId;
    if (!tenantId) {
      return res.status(403).json({
        error: 'Tenant context required.',
        code: 'TENANT_REQUIRED',
      });
    }

    try {
      const seatDb = db as unknown as SeatFirestoreLikeDb;
      const tenantRef = seatDb.collection('tenants').doc(tenantId);
      const userRef = seatDb.collection('users').doc(targetUid);
      const profileRef = seatDb.collection('user_profiles').doc(targetUid);

      const txResult = await seatDb.runTransaction(async (tx: SeatFirestoreTransaction) => {
        const [tenantSnap, userSnap, profileSnap] = (await Promise.all([
          tx.get(tenantRef),
          tx.get(userRef),
          tx.get(profileRef),
        ])) as [SeatFirestoreDocSnapshot, SeatFirestoreDocSnapshot, SeatFirestoreDocSnapshot];

        if (!tenantSnap?.exists) {
          throw new TenantSeatError('Tenant not found', 'TENANT_NOT_FOUND', 404);
        }

        const userData = userSnap?.exists ? (userSnap.data() || {}) : null;
        const profileData = profileSnap?.exists ? (profileSnap.data() || {}) : null;
        const targetTenantId =
          nonEmptyString(userData?.tenantId) ||
          nonEmptyString(profileData?.tenantId);

        if (!targetTenantId || targetTenantId !== tenantId) {
          throw new TenantSeatError(
            'User is not a member of this workspace.',
            'MEMBER_NOT_FOUND',
            404,
          );
        }

        const targetIsSuperAdmin =
          userData?.isSuperAdmin === true ||
          userData?.role === 'super_admin' ||
          profileData?.role === 'super_admin';
        if (!isSuper && targetIsSuperAdmin) {
          throw new TenantSeatError(
            'Only a super administrator can remove a super administrator.',
            'FORBIDDEN_TARGET_ROLE',
            403,
          );
        }

        const tenantData = tenantSnap.data() || {};
        const currentUsers = normalizeCurrentUsers(tenantData.currentUsers, 0);
        const nextCurrentUsers = Math.max(0, currentUsers - 1);
        const nowIso = new Date().toISOString();

        if (userSnap?.exists) {
          tx.update(userRef, {
            tenantId: null,
            role: null,
            updatedAt: nowIso,
          });
        }
        if (profileSnap?.exists) {
          tx.update(profileRef, {
            tenantId: null,
            role: null,
            updatedAt: nowIso,
          });
        }

        tx.update(tenantRef, {
          currentUsers: nextCurrentUsers,
          updatedAt: nowIso,
        });

        return {
          tenantId,
          removedUid: targetUid,
          currentUsers: nextCurrentUsers,
        };
      });

      const adminAuth = deps.getAdminAuth?.() ?? null;
      if (adminAuth && typeof adminAuth.setCustomUserClaims === 'function') {
        try {
          await adminAuth.setCustomUserClaims(targetUid, {
            role: 'standard_user',
            tenantId: null,
          });
        } catch (authErr) {
          console.warn('[Tenant Seat] Could not clear custom claims for removed member:', authErr);
        }
      }

      try {
        await deps.getAuditLogService?.().logEvent({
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
            currentUsers: txResult.currentUsers,
          },
        });
      } catch (auditErr) {
        console.warn('[Tenant Seat] Failed to record member removal audit log:', auditErr);
      }

      return res.json({
        success: true,
        ...txResult,
      });
    } catch (err) {
      if (err instanceof TenantSeatError) {
        return res.status(err.statusCode).json({ error: err.message, code: err.code });
      }
      console.error('REMOVE_TENANT_MEMBER_ERROR', err);
      return sendSafeError(res, err, { message: 'Failed to remove team member.' });
    }
  };
}
