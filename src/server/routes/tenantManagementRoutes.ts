/**
 * ============================================================
 * FILE: src/server/routes/tenantManagementRoutes.ts
 * PURPOSE:
 *   Authenticated Express route handlers for privileged tenant management
 *   mutations that must execute server-side via Firebase Admin SDK rather
 *   than direct Firestore client writes:
 *   - POST /api/tenants/upgrade-to-organization
 *   - DELETE /api/tenants/members/:userId
 *
 * RESPONSIBILITIES:
 *   - Resolve verified tenantId strictly from verified auth claims (never
 *     allowing cross-tenant access for non-super-admins)
 *   - Upgrade personal workspaces to organization workspaces with seat limits
 *     derived strictly from /subscriptions/{tenantId} and PLAN_CATALOG
 *   - Remove tenant members atomically across /users, /user_profiles, and
 *     /tenants/{tenantId}.currentUsers while protecting owners and preventing
 *     self-removal
 *   - Provide authoritative active-member counting helper for server seat checks
 *
 * ARCHITECTURE ROLE:
 *   Modular route handler mounted in server.ts behind adminWriteLimiter and
 *   adminRequireRole(['tenant_admin', 'owner', 'super_admin']).
 *
 * KEY ELEMENTS:
 *   - resolveAuthoritativeCurrentUsers
 *   - createUpgradeTenantToOrganizationHandler
 *   - createRemoveTenantMemberHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../../services/billing/SubscriptionStore.ts
 *   - ../../services/billing/planCatalog.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace direct client Firestore writes for
 *     workspace upgrade and member removal after locking /tenants/{tenantId}
 *     rules to an explicit non-billing field allowlist.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import { resolveAuthoritativeMaxUsers } from '../../services/billing/planCatalog.ts';

interface FirestoreDocSnapshotLike {
  exists?: boolean;
  data?: () => Record<string, unknown> | undefined | null;
}

interface FirestoreDocRefLike {
  get: () => Promise<FirestoreDocSnapshotLike>;
  set?: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
}

interface FirestoreTransactionLike {
  get: (ref: FirestoreDocRefLike) => Promise<FirestoreDocSnapshotLike>;
  set: (ref: FirestoreDocRefLike, data: Record<string, unknown>, options?: { merge?: boolean }) => unknown;
}

interface FirestoreLike {
  collection: (name: string) => {
    doc: (id: string) => FirestoreDocRefLike;
    where?: (
      field: string,
      op: string,
      value: unknown
    ) => { get: () => Promise<{ docs?: FirestoreDocSnapshotLike[] }> };
  };
  runTransaction: <T>(fn: (tx: FirestoreTransactionLike) => Promise<T>) => Promise<T>;
}

interface AdminAuthLike {
  getUser?: (uid: string) => Promise<{ customClaims?: Record<string, unknown> }>;
  setCustomUserClaims?: (uid: string, claims: Record<string, unknown>) => Promise<unknown>;
}

interface AuthedRequestLike {
  auth?: {
    decodedToken?: { uid?: string; email?: string };
    identity?: {
      uid?: string;
      tenantId?: string | null;
      role?: string | null;
      isSuperAdmin?: boolean;
    };
  };
  body?: Record<string, unknown>;
  query?: Record<string, unknown>;
  params?: Record<string, string | undefined>;
}

export interface TenantManagementRouteDeps {
  getDb: () => unknown;
  getAuth?: () => AdminAuthLike | null;
  sanitizeAgentText: (value: string, max?: number) => string;
  getAuditLogService?: () => {
    logEvent: (event: never) => Promise<unknown>;
  };
}

function resolveTenantContext(
  req: AuthedRequestLike
): { tenantId: string } | { error: string; code: string; status: number } {
  const identity = req.auth?.identity;
  const isSuperAdmin = Boolean(identity?.isSuperAdmin);
  const claimTenantId =
    typeof identity?.tenantId === 'string' ? identity.tenantId.trim() : '';
  const requestedTenantId =
    typeof req.body?.tenantId === 'string'
      ? req.body.tenantId.trim()
      : typeof req.query?.tenantId === 'string'
        ? req.query.tenantId.trim()
        : '';

  if (requestedTenantId && claimTenantId && requestedTenantId !== claimTenantId && !isSuperAdmin) {
    return {
      status: 403,
      error: 'Cross-tenant management access denied',
      code: 'TENANT_MISMATCH',
    };
  }

  const resolvedTenantId = isSuperAdmin
    ? requestedTenantId || claimTenantId
    : claimTenantId;

  if (!resolvedTenantId) {
    return {
      status: 403,
      error: 'Missing tenant isolation context',
      code: 'TENANT_REQUIRED',
    };
  }

  return { tenantId: resolvedTenantId };
}

/**
 * Counts active members in /users for a tenant, falling back to server-maintained
 * tenantData.currentUsers when no user docs are returned (e.g. lightweight test stubs).
 */
export async function resolveAuthoritativeCurrentUsers(
  db: unknown,
  tenantId: string,
  tenantData: Record<string, unknown>
): Promise<number> {
  try {
    const fsDb = db as FirestoreLike | null | undefined;
    const usersColl = fsDb?.collection?.('users');
    if (typeof usersColl?.where === 'function') {
      const snap = await usersColl.where('tenantId', '==', tenantId).get();
      if (snap && Array.isArray(snap.docs)) {
        const activeCount = snap.docs.filter((docSnap) => {
          const data = docSnap?.data?.() || {};
          return Boolean(data.email || data.fullName || data.displayName || data.uid);
        }).length;
        if (activeCount > 0) {
          return activeCount;
        }
      }
    }
  } catch {
    // Fall back to server-maintained tenantData.currentUsers when query is unavailable
  }

  const fallback = Number(tenantData.currentUsers ?? 1);
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 1;
}

export function createUpgradeTenantToOrganizationHandler(
  deps: TenantManagementRouteDeps
): RequestHandler {
  const { getDb, sanitizeAgentText, getAuditLogService } = deps;

  return async (req, res) => {
    try {
      const authedReq = req as unknown as AuthedRequestLike;
      const tenantCtx = resolveTenantContext(authedReq);
      if ('error' in tenantCtx) {
        return res.status(tenantCtx.status).json({
          error: tenantCtx.error,
          code: tenantCtx.code,
        });
      }
      const { tenantId } = tenantCtx;

      const db = getDb() as FirestoreLike | null;
      if (!db) {
        return res.status(503).json({
          error: 'Database not initialized',
          code: 'DB_UNAVAILABLE',
        });
      }

      const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
      const trimmedName = sanitizeAgentText(rawName, 120).trim();
      if (!trimmedName) {
        return res.status(400).json({
          error: 'Enter an organization name before upgrading your workspace.',
          code: 'INVALID_ORGANIZATION_NAME',
        });
      }

      const tenantRef = db.collection('tenants').doc(tenantId);
      const subStore = new SubscriptionStore({ db: db as unknown as ConstructorParameters<typeof SubscriptionStore>[0]['db'] });
      const nowIso = new Date().toISOString();

      const txResult = await db.runTransaction(async (transaction) => {
        const tenantSnap = await transaction.get(tenantRef);
        if (!tenantSnap?.exists) {
          return { found: false as const };
        }

        const existingTenant = (tenantSnap.data?.() || {}) as Record<string, unknown>;
        const subscription = await subStore.getSubscription(tenantId).catch(() => null);
        const authoritativeMaxUsers = resolveAuthoritativeMaxUsers(subscription);

        const nextTenant = {
          ...existingTenant,
          id: (typeof existingTenant.id === 'string' && existingTenant.id) || tenantId,
          name: trimmedName,
          workspaceType: 'organization' as const,
          maxUsers: authoritativeMaxUsers,
          updatedAt: nowIso,
        };

        transaction.set(tenantRef, nextTenant, { merge: true });
        return {
          found: true as const,
          tenant: {
            id: nextTenant.id,
            name: nextTenant.name,
            workspaceType: nextTenant.workspaceType,
            maxUsers: nextTenant.maxUsers,
            updatedAt: nextTenant.updatedAt,
          },
        };
      });

      if (!txResult.found) {
        return res.status(404).json({
          error: 'Workspace not found',
          code: 'TENANT_NOT_FOUND',
        });
      }

      try {
        const authInfo = authedReq.auth;
        const auditService = getAuditLogService?.() as { logEvent?: (event: Record<string, unknown>) => Promise<unknown> } | undefined;
        await auditService?.logEvent?.({
          tenantId,
          action: 'tenant.workspace.upgraded',
          outcome: 'success',
          actor: {
            uid: authInfo?.decodedToken?.uid || authInfo?.identity?.uid,
            email: authInfo?.decodedToken?.email,
            role: authInfo?.identity?.role || undefined,
          },
          resourceType: 'tenant',
          resourceId: tenantId,
          metadata: {
            workspaceType: 'organization',
            maxUsers: txResult.tenant.maxUsers,
          },
        });
      } catch {
        // Non-fatal audit logging failure
      }

      return res.json({
        success: true,
        tenant: txResult.tenant,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to upgrade workspace';
      return res.status(500).json({
        error: message,
        code: 'WORKSPACE_UPGRADE_FAILED',
      });
    }
  };
}

export function createRemoveTenantMemberHandler(
  deps: TenantManagementRouteDeps
): RequestHandler {
  const { getDb, getAuth, getAuditLogService } = deps;

  return async (req, res) => {
    try {
      const authedReq = req as unknown as AuthedRequestLike;
      const tenantCtx = resolveTenantContext(authedReq);
      if ('error' in tenantCtx) {
        return res.status(tenantCtx.status).json({
          error: tenantCtx.error,
          code: tenantCtx.code,
        });
      }
      const { tenantId } = tenantCtx;

      const db = getDb() as FirestoreLike | null;
      if (!db) {
        return res.status(503).json({
          error: 'Database not initialized',
          code: 'DB_UNAVAILABLE',
        });
      }

      const targetUserId = typeof req.params?.userId === 'string' ? req.params.userId.trim() : '';
      if (!targetUserId) {
        return res.status(400).json({
          error: 'Valid member user ID is required.',
          code: 'INVALID_USER_ID',
        });
      }

      const identity = authedReq.auth?.identity;
      const actorUid =
        typeof authedReq.auth?.decodedToken?.uid === 'string'
          ? authedReq.auth.decodedToken.uid
          : typeof identity?.uid === 'string'
            ? identity.uid
            : '';
      const isSuperAdmin = Boolean(identity?.isSuperAdmin);

      if (actorUid && targetUserId === actorUid) {
        return res.status(400).json({
          error: 'You cannot remove yourself from the workspace.',
          code: 'CANNOT_REMOVE_SELF',
        });
      }

      const tenantRef = db.collection('tenants').doc(tenantId);
      const userRef = db.collection('users').doc(targetUserId);
      const profileRef = db.collection('user_profiles').doc(targetUserId);
      const nowIso = new Date().toISOString();

      const txResult = await db.runTransaction(async (transaction) => {
        const [tenantSnap, userSnap, profileSnap] = await Promise.all([
          transaction.get(tenantRef),
          transaction.get(userRef),
          transaction.get(profileRef),
        ]);

        if (!tenantSnap?.exists) {
          return { status: 404, error: 'Workspace not found', code: 'TENANT_NOT_FOUND' };
        }

        const tenantData = (tenantSnap.data?.() || {}) as Record<string, unknown>;
        const userData = userSnap?.exists ? ((userSnap.data?.() || {}) as Record<string, unknown>) : null;
        const profileData = profileSnap?.exists ? ((profileSnap.data?.() || {}) as Record<string, unknown>) : null;

        const belongsToTenant =
          userData?.tenantId === tenantId || profileData?.tenantId === tenantId;
        if (!belongsToTenant) {
          return {
            status: 404,
            error: 'Member does not belong to this workspace.',
            code: 'MEMBER_NOT_FOUND',
          };
        }

        const isTargetOwner =
          tenantData.ownerId === targetUserId || tenantData.ownerUid === targetUserId;
        if (isTargetOwner && !isSuperAdmin) {
          return {
            status: 403,
            error: 'Workspace owners cannot be removed.',
            code: 'CANNOT_REMOVE_OWNER',
          };
        }

        const targetRole = String(userData?.role ?? profileData?.role ?? '').toLowerCase();
        const targetIsSuperAdmin =
          targetRole === 'super_admin' ||
          targetRole === 'superadmin' ||
          userData?.isSuperAdmin === true ||
          userData?.superadmin === true ||
          profileData?.isSuperAdmin === true ||
          profileData?.superadmin === true;
        if (targetIsSuperAdmin && !isSuperAdmin) {
          return {
            status: 403,
            error: 'Cannot remove a platform super admin.',
            code: 'ROLE_ESCALATION_FORBIDDEN',
          };
        }

        const currentUsers = Number(tenantData.currentUsers ?? 1);
        const nextCurrentUsers = Math.max(0, (Number.isFinite(currentUsers) ? currentUsers : 1) - 1);

        if (userSnap?.exists) {
          transaction.set(
            userRef,
            {
              tenantId: null,
              role: null,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }

        if (profileSnap?.exists) {
          transaction.set(
            profileRef,
            {
              tenantId: null,
              role: null,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }

        transaction.set(
          tenantRef,
          {
            currentUsers: nextCurrentUsers,
            updatedAt: nowIso,
          },
          { merge: true }
        );

        return {
          status: 200,
          currentUsers: nextCurrentUsers,
        };
      });

      if (txResult.status !== 200) {
        return res.status(txResult.status).json({
          error: txResult.error,
          code: txResult.code,
        });
      }

      // Best-effort clear tenant custom claims so removed user loses tenant access on refresh
      try {
        const adminAuth = getAuth?.();
        if (adminAuth && typeof adminAuth.getUser === 'function' && typeof adminAuth.setCustomUserClaims === 'function') {
          const userRecord = await adminAuth.getUser(targetUserId);
          const existingClaims = (userRecord?.customClaims || {}) as Record<string, unknown>;
          await adminAuth.setCustomUserClaims(targetUserId, {
            ...existingClaims,
            tenantId: null,
            role: 'standard_user',
          });
        }
      } catch {
        // Non-fatal if Firebase Auth Admin is unavailable or user record does not exist
      }

      try {
        const authInfo = authedReq.auth;
        const auditService = getAuditLogService?.() as { logEvent?: (event: Record<string, unknown>) => Promise<unknown> } | undefined;
        await auditService?.logEvent?.({
          tenantId,
          action: 'tenant.member.removed',
          outcome: 'success',
          actor: {
            uid: actorUid || undefined,
            email: authInfo?.decodedToken?.email,
            role: identity?.role || undefined,
          },
          resourceType: 'user',
          resourceId: targetUserId,
          metadata: {
            currentUsers: txResult.currentUsers,
          },
        });
      } catch {
        // Non-fatal audit logging failure
      }

      return res.json({
        success: true,
        removedUserId: targetUserId,
        tenantId,
        currentUsers: txResult.currentUsers,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to remove workspace member';
      return res.status(500).json({
        error: message,
        code: 'MEMBER_REMOVAL_FAILED',
      });
    }
  };
}
