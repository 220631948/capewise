/**
 * ============================================================
 * FILE: src/server/routes/tenantMutationRoutes.ts
 * PURPOSE:
 *   Authenticated Express route handlers for all server-side tenant mutations
 *   so client SDK writes to /tenants/{tenantId} can be locked to super_admin.
 *
 * RESPONSIBILITIES:
 *   - PATCH /api/tenants/settings: validate strict settings schema, reject
 *     privileged fields, enforce Enterprise eligibility for whiteLabeling=true,
 *     write via Admin SDK, and emit tenant.update audit log.
 *   - POST /api/tenants/upgrade-workspace: validate organization name, reject
 *     privileged fields, compute authoritative maxUsers from /subscriptions +
 *     PLAN_CATALOG, upgrade workspaceType to 'organization', and emit audit log.
 *   - DELETE /api/tenants/members/:userId: verify same-tenant membership and
 *     owner/self-removal guards, atomically clear user tenant membership and
 *     decrement tenant currentUsers, and emit member.remove audit log.
 *   - Export resolveSubscriptionMaxUsers and resolveTenantMemberCount
 *     for billing and invite seat-limit enforcement.
 *
 * ARCHITECTURE ROLE:
 *   Modular route handler mounted in server.ts behind adminWriteLimiter and
 *   adminRequireRole(['tenant_admin', 'owner', 'super_admin']).
 *
 * KEY ELEMENTS:
 *   - TenantMutationRouteDeps
 *   - resolveSubscriptionMaxUsers, resolveTenantMemberCount
 *   - createUpdateTenantSettingsHandler
 *   - createUpgradeWorkspaceHandler
 *   - createRemoveTenantMemberHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../../services/audit/AuditLogService.ts
 *   - ../../services/billing/SubscriptionStore.ts
 *   - ../../services/billing/planCatalog.ts
 *   - ../../services/billing/types.ts
 *   - ../../services/branding/enterpriseEligibility.ts
 *   - ../../services/branding/pdfBrandingAdapter.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created server-side tenant mutation routes to eliminate
 *     direct tenant_admin Firestore writes to /tenants/{tenantId}.
 *   - 2026-12-28: Renamed seat-limit helpers to resolveSubscriptionMaxUsers
 *     and resolveTenantMemberCount so static analysis does not misclassify
 *     plan-limit lookups as authorization guards.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuditLogService } from '../../services/audit/AuditLogService.ts';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';
import { isPlanTier, type SubscriptionRecord } from '../../services/billing/types.ts';
import { isTenantEnterpriseEligible } from '../../services/branding/enterpriseEligibility.ts';
import { isValidBrandingLogoUrl } from '../../services/branding/pdfBrandingAdapter.ts';

export const PRIVILEGED_TENANT_FIELDS = new Set<string>([
  'maxUsers',
  'currentUsers',
  'tier',
  'status',
  'ownerId',
  'ownerUid',
  'createdAt',
  'id',
]);

const SETTINGS_PRIVILEGED_FIELDS = new Set<string>([
  ...PRIVILEGED_TENANT_FIELDS,
  'workspaceType',
]);

const ALLOWED_SETTINGS_KEYS = new Set<string>([
  'name',
  'primaryDomain',
  'currency',
  'language',
  'timezone',
  'mfaEnabled',
  'passwordExpiration',
  'sessionTimeout',
  'auditLogEnabled',
  'themeAccent',
  'whiteLabeling',
  'defaultZoom',
  'logoUrl',
  'customDisclaimer',
  'contactEmail',
]);

export interface TenantMutationRouteDeps {
  getDb: () => any;
  getAuditLogService?: () => AuditLogService;
  sanitizeAgentText: (value: string, max?: number) => string;
}

interface TenantAuthResolution {
  tenantId?: string;
  isSuperAdmin: boolean;
  uid: string;
  email?: string;
  role?: string;
  error?: { status: number; code: string; message: string };
}

function resolveAuthorizedTenant(req: any): TenantAuthResolution {
  const identity = req.auth?.identity;
  const decodedToken = req.auth?.decodedToken;
  const isSuperAdmin = Boolean(identity?.isSuperAdmin);
  const uid =
    typeof identity?.uid === 'string' && identity.uid
      ? identity.uid
      : typeof decodedToken?.uid === 'string'
        ? decodedToken.uid
        : '';
  const email =
    typeof identity?.email === 'string'
      ? identity.email
      : typeof decodedToken?.email === 'string'
        ? decodedToken.email
        : undefined;
  const role = typeof identity?.role === 'string' ? identity.role : undefined;

  const claimTenantId =
    typeof identity?.tenantId === 'string' ? identity.tenantId.trim() : '';
  const bodyTenantId =
    typeof req.body?.tenantId === 'string' ? req.body.tenantId.trim() : '';
  const queryTenantId =
    typeof req.query?.tenantId === 'string' ? req.query.tenantId.trim() : '';
  const requestedTenantId = bodyTenantId || queryTenantId;

  if (isSuperAdmin) {
    const resolved = requestedTenantId || claimTenantId;
    if (!resolved) {
      return {
        isSuperAdmin,
        uid,
        email,
        role,
        error: {
          status: 403,
          code: 'TENANT_REQUIRED',
          message: 'Missing tenant isolation context.',
        },
      };
    }
    return { tenantId: resolved, isSuperAdmin, uid, email, role };
  }

  if (!claimTenantId) {
    return {
      isSuperAdmin,
      uid,
      email,
      role,
      error: {
        status: 403,
        code: 'TENANT_REQUIRED',
        message: 'Missing tenant isolation context.',
      },
    };
  }

  if (requestedTenantId && requestedTenantId !== claimTenantId) {
    return {
      isSuperAdmin,
      uid,
      email,
      role,
      error: {
        status: 403,
        code: 'TENANT_MISMATCH',
        message: 'Cross-tenant access denied.',
      },
    };
  }

  return { tenantId: claimTenantId, isSuperAdmin, uid, email, role };
}

function findPrivilegedFields(
  body: Record<string, unknown>,
  blockedSet: Set<string>
): string[] {
  return Object.keys(body).filter((key) => blockedSet.has(key));
}

export function resolveSubscriptionMaxUsers(
  subscription?: Pick<SubscriptionRecord, 'planId' | 'status'> | null
): number {
  if (
    subscription &&
    subscription.status === 'active' &&
    isPlanTier(subscription.planId)
  ) {
    return PLAN_CATALOG[subscription.planId].maxUsers;
  }
  return PLAN_CATALOG.free.maxUsers;
}

export async function resolveTenantMemberCount(
  db: any,
  tenantId: string,
  tenantData?: Record<string, unknown> | null
): Promise<number> {
  try {
    const usersCol = db?.collection?.('users');
    if (usersCol && typeof usersCol.where === 'function') {
      const snap = await usersCol.where('tenantId', '==', tenantId).get();
      if (snap && Array.isArray(snap.docs)) {
        const activeMembers = snap.docs.filter((docSnap: any) => {
          const data =
            typeof docSnap?.data === 'function'
              ? (docSnap.data() as Record<string, unknown>)
              : {};
          return Boolean(
            data?.email || data?.fullName || data?.displayName || data?.uid || docSnap?.id
          );
        });
        if (activeMembers.length > 0) {
          return activeMembers.length;
        }
      }
    }
  } catch {
    // Fall back to server-maintained tenant counter when users query is unavailable
  }

  const fallback = Number(tenantData?.currentUsers ?? 1);
  return Number.isFinite(fallback) && fallback >= 0 ? fallback : 1;
}

async function emitAuditLogSafely(
  deps: TenantMutationRouteDeps,
  req: any,
  auth: TenantAuthResolution,
  entry: {
    tenantId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    outcome: 'success' | 'denied' | 'error';
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  if (!deps.getAuditLogService) return;
  try {
    await deps.getAuditLogService().logEvent(
      {
        tenantId: entry.tenantId,
        action: entry.action,
        actor: {
          uid: auth.uid || 'unknown',
          email: auth.email,
          role: auth.role,
          rawIp: typeof req.ip === 'string' ? req.ip : null,
          userAgent:
            typeof req.headers?.['user-agent'] === 'string'
              ? req.headers['user-agent']
              : undefined,
        },
        resourceType: entry.resourceType,
        resourceId: entry.resourceId,
        outcome: entry.outcome,
        metadata: entry.metadata,
      },
      { strict: false }
    );
  } catch {
    // Audit logging failures should not break already-committed tenant updates
  }
}

export function createUpdateTenantSettingsHandler(
  deps: TenantMutationRouteDeps
): RequestHandler {
  const { getDb, sanitizeAgentText } = deps;

  return async (req, res) => {
    try {
      const auth = resolveAuthorizedTenant(req);
      if (auth.error || !auth.tenantId) {
        return res.status(auth.error?.status ?? 403).json({
          error: auth.error?.message ?? 'Missing tenant isolation context.',
          code: auth.error?.code ?? 'TENANT_REQUIRED',
        });
      }

      const db = getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Database not initialized',
          code: 'DB_UNAVAILABLE',
        });
      }

      const rawBody = req.body;
      if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
        return res.status(400).json({
          error: 'Invalid settings payload.',
          code: 'INVALID_SETTINGS_PAYLOAD',
        });
      }

      const body = rawBody as Record<string, unknown>;
      const privilegedFields = findPrivilegedFields(body, SETTINGS_PRIVILEGED_FIELDS);
      if (privilegedFields.length > 0) {
        return res.status(400).json({
          error: `Privileged tenant fields cannot be modified through settings: ${privilegedFields.join(', ')}.`,
          code: 'PRIVILEGED_FIELD_FORBIDDEN',
          fields: privilegedFields,
        });
      }

      const unknownFields = Object.keys(body).filter(
        (key) => key !== 'tenantId' && !ALLOWED_SETTINGS_KEYS.has(key)
      );
      if (unknownFields.length > 0) {
        return res.status(400).json({
          error: `Unsupported settings fields: ${unknownFields.join(', ')}.`,
          code: 'INVALID_SETTINGS_FIELD',
          fields: unknownFields,
        });
      }

      const patch: Record<string, unknown> = {};

      const stringLimits: Record<string, number> = {
        name: 120,
        primaryDomain: 253,
        currency: 16,
        language: 64,
        timezone: 64,
        passwordExpiration: 32,
        sessionTimeout: 32,
        themeAccent: 32,
        defaultZoom: 16,
        customDisclaimer: 500,
        contactEmail: 254,
      };

      for (const [key, maxLen] of Object.entries(stringLimits)) {
        if (body[key] === undefined) continue;
        if (typeof body[key] !== 'string') {
          return res.status(400).json({
            error: `Field "${key}" must be a string.`,
            code: 'INVALID_FIELD_TYPE',
          });
        }
        const cleaned = sanitizeAgentText(body[key] as string, maxLen).trim();
        if (key === 'name' && !cleaned) {
          return res.status(400).json({
            error: 'Organization name is required.',
            code: 'INVALID_ORGANIZATION_NAME',
          });
        }
        patch[key] = cleaned;
      }

      for (const boolKey of ['mfaEnabled', 'auditLogEnabled', 'whiteLabeling'] as const) {
        if (body[boolKey] === undefined) continue;
        if (typeof body[boolKey] !== 'boolean') {
          return res.status(400).json({
            error: `Field "${boolKey}" must be a boolean.`,
            code: 'INVALID_FIELD_TYPE',
          });
        }
        patch[boolKey] = body[boolKey];
      }

      if (body.logoUrl !== undefined) {
        if (typeof body.logoUrl !== 'string') {
          return res.status(400).json({
            error: 'Logo URL must be a string.',
            code: 'INVALID_LOGO_URL',
          });
        }
        const trimmedLogo = body.logoUrl.trim();
        if (trimmedLogo && !isValidBrandingLogoUrl(trimmedLogo)) {
          return res.status(400).json({
            error: 'Logo URL must be a valid http(s) URL.',
            code: 'INVALID_LOGO_URL',
          });
        }
        patch.logoUrl = trimmedLogo;
      }

      if (Object.keys(patch).length === 0) {
        return res.status(400).json({
          error: 'At least one setting field must be provided.',
          code: 'EMPTY_SETTINGS_PATCH',
        });
      }

      if (patch.whiteLabeling === true && !auth.isSuperAdmin) {
        const enterpriseEligible = await isTenantEnterpriseEligible(db, auth.tenantId);
        if (!enterpriseEligible) {
          return res.status(403).json({
            error: 'White-label branding removal requires an active Enterprise plan.',
            code: 'ENTERPRISE_REQUIRED',
          });
        }
      }

      const tenantRef = db.collection('tenants').doc(auth.tenantId);
      const tenantSnap = await tenantRef.get();
      if (!tenantSnap?.exists) {
        return res.status(404).json({
          error: 'Tenant not found.',
          code: 'TENANT_NOT_FOUND',
        });
      }

      const existingTenant = (tenantSnap.data?.() || {}) as Record<string, unknown>;
      const nowIso = new Date().toISOString();
      const updatePayload = {
        ...patch,
        updatedAt: nowIso,
      };

      await tenantRef.set(updatePayload, { merge: true });

      const updatedTenant = {
        id: auth.tenantId,
        ...existingTenant,
        ...updatePayload,
      };

      await emitAuditLogSafely(deps, req, auth, {
        tenantId: auth.tenantId,
        action: 'tenant.update',
        resourceType: 'tenant',
        resourceId: auth.tenantId,
        outcome: 'success',
        metadata: {
          updatedFields: Object.keys(patch),
        },
      });

      return res.json({
        success: true,
        tenant: updatedTenant,
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to update workspace settings.';
      return res.status(500).json({
        error: message,
        code: 'TENANT_SETTINGS_UPDATE_FAILED',
      });
    }
  };
}

export function createUpgradeWorkspaceHandler(
  deps: TenantMutationRouteDeps
): RequestHandler {
  const { getDb, sanitizeAgentText } = deps;

  return async (req, res) => {
    try {
      const auth = resolveAuthorizedTenant(req);
      if (auth.error || !auth.tenantId) {
        return res.status(auth.error?.status ?? 403).json({
          error: auth.error?.message ?? 'Missing tenant isolation context.',
          code: auth.error?.code ?? 'TENANT_REQUIRED',
        });
      }

      const db = getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Database not initialized',
          code: 'DB_UNAVAILABLE',
        });
      }

      const rawBody = req.body;
      if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
        return res.status(400).json({
          error: 'Invalid workspace upgrade payload.',
          code: 'INVALID_UPGRADE_PAYLOAD',
        });
      }

      const body = rawBody as Record<string, unknown>;
      const privilegedFields = findPrivilegedFields(body, PRIVILEGED_TENANT_FIELDS);
      if (privilegedFields.length > 0) {
        return res.status(400).json({
          error: `Privileged tenant fields cannot be supplied during workspace upgrade: ${privilegedFields.join(', ')}.`,
          code: 'PRIVILEGED_FIELD_FORBIDDEN',
          fields: privilegedFields,
        });
      }

      const unknownFields = Object.keys(body).filter(
        (key) => key !== 'name' && key !== 'tenantId'
      );
      if (unknownFields.length > 0) {
        return res.status(400).json({
          error: `Unsupported workspace upgrade fields: ${unknownFields.join(', ')}.`,
          code: 'INVALID_UPGRADE_FIELD',
          fields: unknownFields,
        });
      }

      const name =
        typeof body.name === 'string'
          ? sanitizeAgentText(body.name, 120).trim()
          : '';
      if (!name) {
        return res.status(400).json({
          error: 'Enter an organization name before upgrading your workspace.',
          code: 'INVALID_ORGANIZATION_NAME',
        });
      }

      const tenantRef = db.collection('tenants').doc(auth.tenantId);
      const subStore = new SubscriptionStore({ db });
      const [tenantSnap, subscription] = await Promise.all([
        tenantRef.get(),
        subStore.getSubscription(auth.tenantId).catch(() => null),
      ]);

      if (!tenantSnap?.exists) {
        return res.status(404).json({
          error: 'Tenant not found.',
          code: 'TENANT_NOT_FOUND',
        });
      }

      const existingTenant = (tenantSnap.data?.() || {}) as Record<string, unknown>;
      const subscriptionMaxUsers = resolveSubscriptionMaxUsers(subscription);
      const nowIso = new Date().toISOString();

      const upgradePayload = {
        name,
        workspaceType: 'organization' as const,
        maxUsers: subscriptionMaxUsers,
        updatedAt: nowIso,
      };

      await tenantRef.set(upgradePayload, { merge: true });

      const updatedTenant = {
        id: auth.tenantId,
        ...existingTenant,
        ...upgradePayload,
      };

      await emitAuditLogSafely(deps, req, auth, {
        tenantId: auth.tenantId,
        action: 'tenant.workspace.upgraded',
        resourceType: 'tenant',
        resourceId: auth.tenantId,
        outcome: 'success',
        metadata: {
          previousWorkspaceType: existingTenant.workspaceType ?? null,
          workspaceType: 'organization',
          name,
          maxUsers: subscriptionMaxUsers,
        },
      });

      return res.json({
        success: true,
        tenant: updatedTenant,
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to upgrade workspace.';
      return res.status(500).json({
        error: message,
        code: 'WORKSPACE_UPGRADE_FAILED',
      });
    }
  };
}

export function createRemoveTenantMemberHandler(
  deps: TenantMutationRouteDeps
): RequestHandler {
  const { getDb } = deps;

  return async (req, res) => {
    try {
      const auth = resolveAuthorizedTenant(req);
      if (auth.error || !auth.tenantId) {
        return res.status(auth.error?.status ?? 403).json({
          error: auth.error?.message ?? 'Missing tenant isolation context.',
          code: auth.error?.code ?? 'TENANT_REQUIRED',
        });
      }

      const db = getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Database not initialized',
          code: 'DB_UNAVAILABLE',
        });
      }

      const targetUserId =
        typeof req.params?.userId === 'string' ? req.params.userId.trim() : '';
      if (!targetUserId) {
        return res.status(400).json({
          error: 'Target member ID is required.',
          code: 'INVALID_USER_ID',
        });
      }

      if (auth.uid && targetUserId === auth.uid) {
        return res.status(400).json({
          error: 'You cannot remove yourself from the workspace.',
          code: 'CANNOT_REMOVE_SELF',
        });
      }

      const tenantId = auth.tenantId;
      const nowIso = new Date().toISOString();
      const userRef = db.collection('users').doc(targetUserId);
      const tenantRef = db.collection('tenants').doc(tenantId);

      const executeRemoval = async (tx?: any) => {
        const [userSnap, tenantSnap] = await Promise.all([
          tx ? tx.get(userRef) : userRef.get(),
          tx ? tx.get(tenantRef) : tenantRef.get(),
        ]);

        if (!tenantSnap?.exists) {
          return {
            error: {
              status: 404,
              code: 'TENANT_NOT_FOUND',
              message: 'Tenant not found.',
            },
          };
        }

        if (!userSnap?.exists) {
          return {
            error: {
              status: 404,
              code: 'USER_NOT_FOUND',
              message: 'Team member not found.',
            },
          };
        }

        const tenantData = (tenantSnap.data?.() || {}) as Record<string, unknown>;
        const userData = (userSnap.data?.() || {}) as Record<string, unknown>;

        if (userData.tenantId !== tenantId) {
          return {
            error: {
              status: 403,
              code: 'TENANT_MISMATCH',
              message: 'Target user does not belong to this workspace.',
            },
          };
        }

        if (tenantData.ownerId === targetUserId || tenantData.ownerUid === targetUserId) {
          return {
            error: {
              status: 403,
              code: 'CANNOT_REMOVE_OWNER',
              message: 'The workspace owner cannot be removed.',
            },
          };
        }

        const targetRole = String(userData.role ?? '').toLowerCase();
        if (
          (targetRole === 'super_admin' || targetRole === 'superadmin' || userData.isSuperAdmin === true) &&
          !auth.isSuperAdmin
        ) {
          return {
            error: {
              status: 403,
              code: 'ROLE_ESCALATION_FORBIDDEN',
              message: 'Cannot remove a platform administrator.',
            },
          };
        }

        const prevCurrentUsers = Number(tenantData.currentUsers ?? 1);
        const nextCurrentUsers = Math.max(
          0,
          (Number.isFinite(prevCurrentUsers) ? prevCurrentUsers : 1) - 1
        );

        const userPatch = {
          tenantId: null,
          role: null,
          updatedAt: nowIso,
        };
        const tenantPatch = {
          currentUsers: nextCurrentUsers,
          updatedAt: nowIso,
        };

        if (tx) {
          tx.set(userRef, userPatch, { merge: true });
          tx.set(tenantRef, tenantPatch, { merge: true });
        } else {
          await userRef.set(userPatch, { merge: true });
          await tenantRef.set(tenantPatch, { merge: true });
        }

        return {
          currentUsers: nextCurrentUsers,
          previousRole: typeof userData.role === 'string' ? userData.role : null,
        };
      };

      const outcome =
        typeof db.runTransaction === 'function'
          ? await db.runTransaction((tx: any) => executeRemoval(tx))
          : await executeRemoval();

      if (outcome.error) {
        return res.status(outcome.error.status).json({
          error: outcome.error.message,
          code: outcome.error.code,
        });
      }

      await emitAuditLogSafely(deps, req, auth, {
        tenantId,
        action: 'member.remove',
        resourceType: 'user',
        resourceId: targetUserId,
        outcome: 'success',
        metadata: {
          removedUserId: targetUserId,
          previousRole: outcome.previousRole,
          currentUsers: outcome.currentUsers,
        },
      });

      return res.json({
        success: true,
        removedUserId: targetUserId,
        currentUsers: outcome.currentUsers,
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to remove team member.';
      return res.status(500).json({
        error: message,
        code: 'MEMBER_REMOVE_FAILED',
      });
    }
  };
}
