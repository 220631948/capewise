/**
 * ============================================================
 * FILE: src/server/requireEntitlement.ts
 * PURPOSE:
 *   Express middleware enforcing commercial plan entitlements and quotas (PBI-005).
 *
 * ARCHITECTURE:
 *   1. Chained AFTER requireAuth(). If unauthenticated, delegates downstream so
 *      requireAuth handles 401 (R1 defense).
 *   2. Inspects req.auth.token.plan first (low latency custom claims).
 *   3. If token claim is absent or non-pro, falls back to injected getSubscription(tenantId)
 *      to ensure eventually consistent claims do not lock out paying tenants.
 *   4. Blocks access with 402 Payment Required if plan/quota is insufficient.
 * ============================================================
 */

import type { Request, Response, NextFunction } from 'express';
import type { SubscriptionRecord, PlanTier } from '../services/billing/types.js';
import { sendSafeError } from './http/sendSafeError.ts';

export interface EntitlementDeps {
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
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

    // 3. Fast-path: Token custom claim check
    const tokenPlan = req.auth.token?.plan as PlanTier | undefined;
    const isProTierToken = tokenPlan === 'pro' || tokenPlan === 'team' || tokenPlan === 'enterprise';

    // If quota check is requested, we must inspect usage state in store regardless of token tier
    if (isProTierToken && !options.enforceQuota) {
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
      sendSafeError(res, err, {
        code: 'ENTITLEMENT_CHECK_FAILED',
        body: {
          error: 'Failed to verify commercial entitlement',
          code: 'ENTITLEMENT_CHECK_FAILED',
        },
      });
      return;
    }
  };
}
