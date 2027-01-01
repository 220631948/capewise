/**
 * ============================================================
 * FILE: src/server/requireEntitlement.ts
 * PURPOSE:
 *   Express middleware enforcing commercial plan entitlements and quotas (PBI-005).
 *
 * ARCHITECTURE:
 *   1. Chained AFTER requireAuth(). If unauthenticated, delegates downstream so
 *      requireAuth handles 401 (R1 defense).
 *   2. Always queries injected getSubscription(tenantId) from SubscriptionStore
 *      (never trusts potentially stale JWT plan claims) and validates period
 *      entitlement via isSubscriptionEntitledForPeriod.
 *   3. Blocks access with 402 Payment Required if plan/period/quota is insufficient.
 * ============================================================
 */

import type { Request, Response, NextFunction } from 'express';
import {
  isSubscriptionEntitledForPeriod,
  type SubscriptionRecord,
  type PlanTier,
} from '../services/billing/types.js';
import { isFreePlanPeriodExpired } from '../services/billing/SubscriptionStore.js';

export interface EntitlementDeps {
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
  now?: () => Date | number;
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

    const { tenantId } = req.auth.identity;
    if (!tenantId) {
      res.status(403).json({
        error: 'Missing tenant isolation context',
        code: 'TENANT_REQUIRED',
      });
      return;
    }

    // 2. Super admins bypass commercial quota checks
    if (req.auth.identity.role === 'super_admin' || req.auth.identity.isSuperAdmin) {
      return next();
    }

    // 3. Authoritative path: Always query SubscriptionStore (never trust stale JWT plan claims)
    try {
      const subscription = await deps.getSubscription(tenantId);

      if (!subscription) {
        res.status(402).json({
          error: `Feature '${featureKey}' requires an active subscription`,
          code: 'SUBSCRIPTION_REQUIRED',
          feature: featureKey,
        });
        return;
      }

      const nowValue = deps.now ? deps.now() : Date.now();
      const nowMs = nowValue instanceof Date ? nowValue.getTime() : nowValue;

      if (!isSubscriptionEntitledForPeriod(subscription, nowMs)) {
        res.status(402).json({
          error: `Subscription is ${subscription.status}. Payment required.`,
          code: 'SUBSCRIPTION_INACTIVE',
          status: subscription.status,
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
        const isFreePeriodExpired =
          subscription.planId === 'free' &&
          subscription.status === 'active' &&
          isFreePlanPeriodExpired(subscription.currentPeriodEnd, nowMs);
        const used = isFreePeriodExpired ? 0 : subscription.exportsUsed || 0;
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
    } catch {
      res.status(500).json({
        error: 'Failed to verify commercial entitlement',
        code: 'ENTITLEMENT_CHECK_FAILED',
      });
      return;
    }
  };
}
