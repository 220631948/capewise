/**
 * ============================================================
 * FILE: src/server/requireEntitlement.ts
 * PURPOSE:
 *   Express middleware enforcing commercial plan entitlements and quotas (PBI-005).
 *
 * ARCHITECTURE:
 *   1. Chained AFTER requireAuth(). Fails closed with 401 UNAUTHENTICATED if
 *      req.auth or req.auth.identity is missing.
 *   2. Inspects req.auth.decodedToken.plan first (low latency custom claims)
 *      and only allows fast-path bypass when the claim satisfies requiredTier
 *      (default 'pro') and quota enforcement is not requested.
 *   3. Otherwise queries injected getSubscription(tenantId) to verify active
 *      subscription state, ordered plan tier hierarchy (free < pro < team < enterprise),
 *      and monthly quota usage.
 *   4. Blocks access with 402 Payment Required if plan/quota is insufficient.
 * ============================================================
 */

import type { Request, Response, NextFunction } from 'express';
import {
  VALID_PLAN_TIERS,
  isPlanTier,
  type SubscriptionRecord,
  type PlanTier,
} from '../services/billing/types.js';

export interface EntitlementDeps {
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
}

export interface EntitlementOptions {
  requiredTier?: PlanTier;
  enforceQuota?: boolean;
}

function getPlanTierRank(tier: unknown): number {
  if (!isPlanTier(tier)) return -1;
  return VALID_PLAN_TIERS.indexOf(tier);
}

export function meetsRequiredTier(currentTier: unknown, requiredTier: PlanTier): boolean {
  const currentRank = getPlanTierRank(currentTier);
  const requiredRank = getPlanTierRank(requiredTier);
  return currentRank >= 0 && requiredRank >= 0 && currentRank >= requiredRank;
}

export interface EntitlementAuthContext {
  identity?: {
    tenantId?: string | null;
    role?: string | null;
    isSuperAdmin?: boolean;
  };
  decodedToken?: {
    plan?: unknown;
    [key: string]: unknown;
  };
}

export function createRequireEntitlement(
  deps: EntitlementDeps,
  featureKey: string,
  options: EntitlementOptions = {}
) {
  return async (
    req: Request & { auth?: EntitlementAuthContext },
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    // 1. Fail closed if unauthenticated (missing req.auth or req.auth.identity)
    if (!req.auth || !req.auth.identity) {
      res.status(401).json({
        error: 'Authentication required',
        code: 'UNAUTHENTICATED',
      });
      return;
    }

    const { tenantId } = req.auth.identity;
    if (!tenantId) {
      res.status(403).json({
        error: 'Missing tenant isolation context',
        code: 'TENANT_REQUIRED',
      });
      return;
    }

    // 2. Super admins bypass commercial quota checks (strictly from verified server identity)
    if (req.auth.identity.role === 'super_admin' || req.auth.identity.isSuperAdmin) {
      return next();
    }

    // 3. Fast-path: Verified decodedToken custom claim check
    const minimumFastPathTier: PlanTier = options.requiredTier ?? 'pro';
    const tokenPlan = req.auth.decodedToken?.plan;
    const satisfiesTokenTier =
      isPlanTier(tokenPlan) &&
      tokenPlan !== 'free' &&
      meetsRequiredTier(tokenPlan, minimumFastPathTier);

    // If quota check is requested, we must inspect usage state in store regardless of token tier
    if (satisfiesTokenTier && !options.enforceQuota) {
      return next();
    }

    // 4. Fallback path: Query SubscriptionStore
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

      if (subscription.status !== 'active') {
        res.status(402).json({
          error: `Subscription is ${subscription.status}. Payment required.`,
          code: 'SUBSCRIPTION_INACTIVE',
          status: subscription.status,
          feature: featureKey,
        });
        return;
      }

      // Check ordered tier hierarchy requirement if specified (free < pro < team < enterprise)
      if (options.requiredTier && !meetsRequiredTier(subscription.planId, options.requiredTier)) {
        res.status(402).json({
          error: `Feature '${featureKey}' requires ${options.requiredTier} tier`,
          code: 'TIER_UPGRADE_REQUIRED',
          currentTier: subscription.planId,
          requiredTier: options.requiredTier,
        });
        return;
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
    } catch {
      res.status(500).json({
        error: 'Failed to verify commercial entitlement',
        code: 'ENTITLEMENT_CHECK_FAILED',
      });
      return;
    }
  };
}
