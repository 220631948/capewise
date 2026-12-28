/**
 * ============================================================
 * FILE: src/server/requireEntitlement.ts
 * PURPOSE:
 *   Express middleware enforcing commercial plan entitlements and quotas (PBI-005).
 *
 * ARCHITECTURE:
 *   1. Chained AFTER requireAuth(). If unauthenticated, delegates downstream so
 *      requireAuth handles 401 (R1 defense).
 *   2. Super admins bypass commercial quota checks.
 *   3. Always evaluates live SubscriptionStore state (never trusts cached JWT plan claims)
 *      and treats elapsed currentPeriodEnd as SUBSCRIPTION_INACTIVE.
 *   4. When enforceQuota is true and reserveExportUsage is injected, atomically reserves
 *      a quota unit pre-render and marks req.quotaReserved for render-failure refunds.
 *   5. Blocks access with 402 Payment Required if plan/quota is insufficient.
 * ============================================================
 */

import type { Request, Response, NextFunction } from 'express';
import {
  isSubscriptionPeriodExpired,
  type SubscriptionRecord,
  type PlanTier,
} from '../services/billing/types.js';
import type { ExportQuotaReservationResult } from '../services/billing/SubscriptionStore.js';

export interface EntitlementDeps {
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
  reserveExportUsage?: (tenantId: string) => Promise<ExportQuotaReservationResult>;
  now?: () => Date;
}

export interface EntitlementOptions {
  requiredTier?: PlanTier;
  enforceQuota?: boolean;
}

export function createRequireEntitlement(
  deps: EntitlementDeps,
  featureKey: string,
  options: EntitlementOptions = {}
) {
  return async (req: Request & { auth?: any }, res: Response, next: NextFunction): Promise<void> => {
    // 1. If unauthenticated, pass through to let requireAuth reject with 401
    if (!req.auth || !req.auth.identity) {
      return next();
    }

    const tenantId = typeof req.auth.identity.tenantId === 'string'
      ? req.auth.identity.tenantId.trim()
      : '';
    if (!tenantId) {
      res.status(403).json({
        error: 'Missing tenant isolation context',
        code: 'TENANT_REQUIRED',
      });
      return;
    }

    // 2. Super admins bypass commercial quota checks
    if (req.auth.identity.role === 'super_admin' || req.auth.identity.isSuperAdmin) {
      (req as any).quotaReserved = false;
      return next();
    }

    // 3. Always evaluate live SubscriptionStore state (never trust cached JWT plan claims)
    try {
      // 3a. Atomic transactional quota reservation path when enforceQuota + reserveExportUsage are enabled
      if (options.enforceQuota && deps.reserveExportUsage) {
        const reservation = await deps.reserveExportUsage(tenantId);
        if (reservation.allowed) {
          (req as any).entitlementSource = 'subscription';
          (req as any).quotaReserved = true;
          (req as any).quotaReservedTenantId = tenantId;
          return next();
        }
        if (reservation.reason === 'QUOTA_EXHAUSTED') {
          res.status(402).json({
            error: `Monthly quota of ${reservation.exportQuota} for '${featureKey}' has been exhausted`,
            code: 'QUOTA_EXHAUSTED',
            exportsUsed: reservation.exportsUsed,
            exportQuota: reservation.exportQuota,
            currentPeriodEnd: reservation.currentPeriodEnd,
          });
          return;
        }
        if (reservation.reason === 'SUBSCRIPTION_INACTIVE') {
          res.status(402).json({
            error: `Subscription is ${reservation.status || 'inactive'}. Payment required.`,
            code: 'SUBSCRIPTION_INACTIVE',
            status: reservation.status,
            currentPeriodEnd: reservation.currentPeriodEnd,
            feature: featureKey,
          });
          return;
        }
        res.status(402).json({
          error: `Feature '${featureKey}' requires an active subscription`,
          code: 'SUBSCRIPTION_REQUIRED',
          feature: featureKey,
        });
        return;
      }

      const subscription = await deps.getSubscription(tenantId);

      if (!subscription) {
        res.status(402).json({
          error: `Feature '${featureKey}' requires an active subscription`,
          code: 'SUBSCRIPTION_REQUIRED',
          feature: featureKey,
        });
        return;
      }

      const nowMs = (deps.now ? deps.now() : new Date()).getTime();
      const isExpired = isSubscriptionPeriodExpired(subscription.currentPeriodEnd, nowMs);

      if (subscription.status !== 'active' || isExpired) {
        const effectiveStatus = isExpired ? 'expired' : subscription.status;
        res.status(402).json({
          error: `Subscription is ${effectiveStatus}. Payment required.`,
          code: 'SUBSCRIPTION_INACTIVE',
          status: effectiveStatus,
          currentPeriodEnd: subscription.currentPeriodEnd,
          feature: featureKey,
        });
        return;
      }

      // Check tier requirement if specified
      if (options.requiredTier && subscription.planId !== options.requiredTier) {
        if (subscription.planId === 'free' && options.requiredTier !== 'free') {
          res.status(402).json({
            error: `Feature '${featureKey}' requires ${options.requiredTier} tier`,
            code: 'TIER_UPGRADE_REQUIRED',
            currentTier: subscription.planId,
            requiredTier: options.requiredTier,
          });
          return;
        }
      }

      // Check quota exhaustion if requested
      if (options.enforceQuota) {
        const used = subscription.exportsUsed || 0;
        const quota = subscription.exportQuota || 0;
        if (used >= quota) {
          res.status(402).json({
            error: `Monthly quota of ${quota} for '${featureKey}' has been exhausted`,
            code: 'QUOTA_EXHAUSTED',
            exportsUsed: used,
            exportQuota: quota,
            currentPeriodEnd: subscription.currentPeriodEnd,
          });
          return;
        }
      }

      return next();
    } catch (err: any) {
      res.status(500).json({
        error: 'Failed to verify commercial entitlement',
        code: 'ENTITLEMENT_CHECK_FAILED',
      });
      return;
    }
  };
}
