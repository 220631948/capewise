/**
 * ============================================================
 * FILE: src/server/routes/tenantUpgradeRoutes.ts
 * PURPOSE:
 *   Server-authoritative handler factory for converting a personal workspace
 *   into an organization workspace (POST /api/tenants/upgrade-organization)
 *   and resolving authoritative subscription seat limits from SubscriptionStore
 *   and PLAN_CATALOG.
 *
 * RESPONSIBILITIES:
 *   - Resolve authoritative maxUsers from active SubscriptionStore records and
 *     PLAN_CATALOG (defaulting to PLAN_CATALOG.free.maxUsers = 2)
 *   - Validate organization name and tenant existence before upgrading
 *   - Persist workspaceType: 'organization' and server-derived maxUsers to
 *     tenants/{tenantId} via Firebase Admin SDK
 *   - Emit best-effort audit trail event on successful workspace upgrade
 *
 * ARCHITECTURE ROLE:
 *   Handler factory consumed by server.ts, which owns registration with
 *   adminWriteLimiter, adminRequireRole(['tenant_admin', 'owner', 'super_admin']),
 *   requireDbInitialized, and createRequireAuthorizedTenant.
 *
 * KEY ELEMENTS:
 *   - resolveAuthoritativeMaxUsers
 *   - createUpgradeOrganizationHandler
 *   - TenantUpgradeRouteDependencies
 *
 * DEPENDENCIES:
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts AuthedRequest (type only)
 *   - ../http/sendSafeError.ts
 *   - ../middleware/requireAuthorizedTenant.ts (getAuthorizedTenantId)
 *   - ../../services/billing/SubscriptionStore.ts
 *   - ../../services/billing/planCatalog.ts
 *   - ../../services/billing/types.ts
 *
 * DATA FLOW:
 *   Input:
 *     Authenticated request with req.body.name and optional req.body.tenantId
 *     (authorized via createRequireAuthorizedTenant).
 *   Output:
 *     200 JSON { tenantId, name, workspaceType: 'organization', maxUsers, planId, updatedAt }
 *     or 400 / 403 / 404 / 500 JSON error payload.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to replace client-side saveTenant({ maxUsers: 50 })
 *     in TenantSettingsPage and enforce PLAN_CATALOG seat limits server-side.
 *
 * AI AGENT NOTES:
 *   - Never accept maxUsers or planId from req.body.
 *   - Always keep adminWriteLimiter before adminRequireRole at the registration site.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { getAuthorizedTenantId } from '../middleware/requireAuthorizedTenant.ts';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';
import { isPlanTier, type PlanTier, type SubscriptionRecord } from '../../services/billing/types.ts';

export interface TenantUpgradeAuditLogger {
  logEvent(event: {
    tenantId: string;
    action: string;
    outcome: 'success' | 'denied' | 'error';
    actor: {
      uid: string;
      email?: string | null;
      role?: string;
    };
    target?: {
      type: string;
      id: string;
    };
    metadata?: Record<string, unknown>;
  }): Promise<unknown>;
}

export interface TenantUpgradeRouteDependencies {
  getDb: () => any;
  getAuditLogService?: () => TenantUpgradeAuditLogger;
}

export interface ResolvedSeatCap {
  planId: PlanTier;
  maxUsers: number;
}

const MAX_ORG_NAME_LENGTH = 120;

/**
 * Resolves the authoritative seat cap from a tenant's SubscriptionStore record
 * and PLAN_CATALOG. Ignores legacy tenantData.maxUsers to prevent stale 50-seat
 * documents from bypassing paid tier enforcement.
 */
export function resolveAuthoritativeMaxUsers(
  subscription: Partial<SubscriptionRecord> | null | undefined,
): ResolvedSeatCap {
  const isActive = Boolean(
    subscription &&
      (!subscription.status || subscription.status === 'active'),
  );

  if (isActive && subscription && isPlanTier(subscription.planId)) {
    const catalogPlan = PLAN_CATALOG[subscription.planId];
    const subscriptionCap =
      typeof subscription.maxUsers === 'number' &&
      Number.isFinite(subscription.maxUsers) &&
      subscription.maxUsers > 0
        ? Math.floor(subscription.maxUsers)
        : undefined;
    return {
      planId: subscription.planId,
      maxUsers: subscriptionCap ?? catalogPlan.maxUsers,
    };
  }

  return {
    planId: 'free',
    maxUsers: PLAN_CATALOG.free.maxUsers,
  };
}

/**
 * POST /api/tenants/upgrade-organization
 * Converts the authorized tenant workspace to workspaceType: 'organization'
 * with server-authoritative maxUsers resolved from SubscriptionStore and PLAN_CATALOG.
 */
export function createUpgradeOrganizationHandler(
  deps: TenantUpgradeRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const resolvedTenantId =
      getAuthorizedTenantId(res) ||
      (typeof identity?.tenantId === 'string' ? identity.tenantId.trim() : '');

    if (!resolvedTenantId) {
      return res.status(403).json({
        error: 'Tenant context required',
        code: 'TENANT_REQUIRED',
      });
    }

    const trimmedName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!trimmedName || trimmedName.length > MAX_ORG_NAME_LENGTH) {
      return res.status(400).json({
        error: `An organization name between 1 and ${MAX_ORG_NAME_LENGTH} characters is required.`,
        code: 'INVALID_ORGANIZATION_NAME',
      });
    }

    try {
      const tenantRef = db.collection('tenants').doc(resolvedTenantId);
      const tenantSnap = await tenantRef.get();
      if (!tenantSnap?.exists) {
        return res.status(404).json({
          error: 'Tenant not found',
          code: 'TENANT_NOT_FOUND',
        });
      }

      const tenantData = tenantSnap.data() || {};
      const subStore = new SubscriptionStore({ db });
      const subscription = await subStore.getSubscription(resolvedTenantId);
      const { planId, maxUsers: planMaxUsers } = resolveAuthoritativeMaxUsers(subscription);

      const grandfatheredCap =
        planId === 'free' &&
        typeof tenantData.grandfatheredMaxUsers === 'number' &&
        Number.isFinite(tenantData.grandfatheredMaxUsers) &&
        tenantData.grandfatheredMaxUsers > planMaxUsers
          ? Math.floor(tenantData.grandfatheredMaxUsers)
          : null;

      const effectiveMaxUsers = grandfatheredCap ?? planMaxUsers;
      const nowIso = new Date().toISOString();

      await tenantRef.set(
        {
          name: trimmedName,
          workspaceType: 'organization',
          maxUsers: effectiveMaxUsers,
          updatedAt: nowIso,
        },
        { merge: true },
      );

      if (deps.getAuditLogService) {
        try {
          await deps.getAuditLogService().logEvent({
            tenantId: resolvedTenantId,
            action: 'tenant.workspace.upgraded_to_organization',
            outcome: 'success',
            actor: {
              uid: decodedToken.uid,
              email: decodedToken.email ?? null,
              role: identity?.role || 'tenant_admin',
            },
            target: {
              type: 'tenant',
              id: resolvedTenantId,
            },
            metadata: {
              previousWorkspaceType: tenantData.workspaceType ?? 'personal',
              workspaceType: 'organization',
              planId,
              maxUsers: effectiveMaxUsers,
            },
          });
        } catch {
          // Audit logging must not block workspace upgrade completion.
        }
      }

      return res.json({
        tenantId: resolvedTenantId,
        name: trimmedName,
        workspaceType: 'organization',
        maxUsers: effectiveMaxUsers,
        planId,
        updatedAt: nowIso,
      });
    } catch (err: unknown) {
      console.error('UPGRADE_ORGANIZATION_ERROR', (err as Error)?.stack || err);
      sendSafeError(res, err, { message: 'Failed to upgrade workspace to organization.' });
    }
  };
}
