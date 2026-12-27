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

export interface EntitlementDeps {
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
}

export interface EntitlementOptions {
  requiredTier?: PlanTier;
  enforceQuota?: boolean;
}

export const PRO_PLAN_TIERS: ReadonlySet<string> = new Set(['pro', 'team', 'enterprise']);

export function isProPlanTier(plan: unknown): plan is PlanTier {
  return typeof plan === 'string' && PRO_PLAN_TIERS.has(plan);
}

export interface AdvancedAiEntitlementInput {
  decodedToken?: Record<string, unknown> | null;
  identity?: {
    role?: string | null;
    isSuperAdmin?: boolean;
    tenantId?: string | null;
  } | null;
  tenantId?: string | null;
  getSubscription?: (tenantId: string) => Promise<SubscriptionRecord | null>;
}

export interface AdvancedAiEntitlementResult {
  allowed: boolean;
  status?: 403 | 503;
  code?: string;
  error?: string;
}

/**
 * Evaluate whether a verified caller is entitled to use advanced AI flags
 * (`enableThinking` / `enableSearch`). Mirrors `createRequireEntitlement`:
 *   1. Admin roles (`super_admin`, `tenant_admin`, or `isSuperAdmin`) are allowed.
 *   2. Verified token custom claim `plan` in `pro | team | enterprise` is allowed.
 *   3. Otherwise falls back to `getSubscription(tenantId)` for active paid tiers.
 *   4. Unentitled callers are rejected with HTTP 403; store errors fail closed with 503.
 */
export async function checkAdvancedAiEntitlement(
  input: AdvancedAiEntitlementInput,
): Promise<AdvancedAiEntitlementResult> {
  const role = input.identity?.role ?? (typeof input.decodedToken?.role === 'string' ? input.decodedToken.role : null);
  const isSuperAdmin =
    input.identity?.isSuperAdmin === true ||
    input.decodedToken?.isSuperAdmin === true ||
    input.decodedToken?.superAdmin === true;

  if (isSuperAdmin || role === 'super_admin' || role === 'tenant_admin') {
    return { allowed: true };
  }

  const tokenPlan = input.decodedToken?.plan;
  if (isProPlanTier(tokenPlan)) {
    return { allowed: true };
  }

  const tenantId =
    input.tenantId ??
    input.identity?.tenantId ??
    (typeof input.decodedToken?.tenantId === 'string' ? input.decodedToken.tenantId : null);

  if (tenantId && input.getSubscription) {
    try {
      const subscription = await input.getSubscription(tenantId);
      if (subscription && subscription.status === 'active' && isProPlanTier(subscription.planId)) {
        return { allowed: true };
      }
    } catch {
      return {
        allowed: false,
        status: 503,
        code: 'ENTITLEMENT_UNAVAILABLE',
        error: 'Unable to verify commercial entitlement; service unavailable.',
      };
    }
  }

  return {
    allowed: false,
    status: 403,
    code: 'FEATURE_ENTITLEMENT_REQUIRED',
    error: 'Advanced AI features (thinking/search) require a Pro, Team, or Enterprise plan or admin role.',
  };
}

export function createRequireEntitlement(
  deps: EntitlementDeps,
  featureKey: string,
  options: EntitlementOptions = {}
) {
  return async (
    req: Request & {
      auth?: {
        identity?: { tenantId?: string; role?: string; isSuperAdmin?: boolean };
        token?: { plan?: string };
      };
    },
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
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
    } catch {
      res.status(500).json({
        error: 'Failed to verify commercial entitlement',
        code: 'ENTITLEMENT_CHECK_FAILED',
      });
      return;
    }
  };
}
