/**
 * ============================================================
 * FILE: src/server/requireEntitlement.ts
 * PURPOSE:
 *   Express middleware enforcing commercial plan entitlements and quotas (PBI-005).
 *
 * ARCHITECTURE:
 *   1. Fails closed with HTTP 401 UNAUTHENTICATED if req.auth or req.auth.identity
 *      is missing (never passes unauthenticated requests through).
 *   2. Inspects req.auth.decodedToken?.plan first (low latency custom claims)
 *      when quota enforcement is disabled and the claim satisfies the required tier.
 *   3. Otherwise queries a bounded per-tenant LRU TTL cache (30-60s TTL, max 5,000
 *      entries) backed by deps.getSubscription(tenantId). Always bypasses the cache
 *      when options.enforceQuota is true so quota metering reads live usage.
 *   4. Enforces ordered plan tiers (free < pro < team < enterprise) and blocks
 *      insufficient tier/status/quota with 402 Payment Required. Never serves
 *      expired cache entries on upstream errors (fails closed with HTTP 500).
 *   Note: In-process caching creates a bounded staleness window equal to the
 *   configured TTL across multiple Express instances unless upgraded to a shared cache.
 * ============================================================
 */

import type { Request, Response, NextFunction } from 'express';
import {
  VALID_PLAN_TIERS,
  isPlanTier,
  type SubscriptionRecord,
  type PlanTier,
} from '../services/billing/types.js';
import {
  BoundedTtlCache,
  DEFAULT_CACHE_MAX_ENTRIES,
  resolveBoundedTtlMs,
} from './ttlCache.ts';

export interface EntitlementDeps {
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
  cache?: BoundedTtlCache<string, SubscriptionRecord | null>;
}

export interface EntitlementOptions {
  requiredTier?: PlanTier;
  enforceQuota?: boolean;
}

export interface EntitlementCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/**
 * Returns true if `currentTier` is greater than or equal to `requiredTier`
 * according to canonical VALID_PLAN_TIERS ordering:
 *   free < pro < team < enterprise
 */
export function isPlanTierAtLeast(currentTier: PlanTier, requiredTier: PlanTier): boolean {
  const currentRank = VALID_PLAN_TIERS.indexOf(currentTier);
  const requiredRank = VALID_PLAN_TIERS.indexOf(requiredTier);
  if (currentRank === -1 || requiredRank === -1) {
    return false;
  }
  return currentRank >= requiredRank;
}

export function createEntitlementCache(
  options: EntitlementCacheOptions = {},
): BoundedTtlCache<string, SubscriptionRecord | null> {
  const ttlMs =
    typeof options.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
      ? options.ttlMs
      : resolveBoundedTtlMs(process.env.ENTITLEMENT_CACHE_TTL_MS);

  return new BoundedTtlCache<string, SubscriptionRecord | null>({
    ttlMs,
    maxEntries: options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES,
    now: options.now,
  });
}

/**
 * Process-local bounded subscription cache (30-60s TTL, max 5,000 entries).
 * Multi-instance deployments have a bounded staleness window equal to the TTL
 * unless upgraded to a shared distributed cache.
 */
export const defaultEntitlementCache: BoundedTtlCache<string, SubscriptionRecord | null> =
  createEntitlementCache();

export function invalidateEntitlementCache(tenantId: string): void {
  if (typeof tenantId === 'string' && tenantId.trim()) {
    defaultEntitlementCache.delete(tenantId.trim());
  }
}

export function clearEntitlementCache(): void {
  defaultEntitlementCache.clear();
}

export interface EntitlementRequestAuth {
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

export type EntitlementRequest = Request & { auth?: EntitlementRequestAuth };

export function createRequireEntitlement(
  deps: EntitlementDeps,
  featureKey: string,
  options: EntitlementOptions = {}
) {
  const cache = deps.cache ?? defaultEntitlementCache;

  return async (req: EntitlementRequest, res: Response, next: NextFunction): Promise<void> => {
    // 1. Fail closed if authentication context is missing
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

    // 2. Super admins bypass commercial quota checks
    if (req.auth.identity.role === 'super_admin' || req.auth.identity.isSuperAdmin) {
      return next();
    }

    // 3. Fast-path: Verified decodedToken custom claim check
    const rawTokenPlan = req.auth.decodedToken?.plan;
    const minFastPathTier: PlanTier = options.requiredTier ?? 'pro';
    const tokenSatisfiesTier =
      isPlanTier(rawTokenPlan) &&
      rawTokenPlan !== 'free' &&
      isPlanTierAtLeast(rawTokenPlan, minFastPathTier);

    // If quota check is requested, always inspect live usage state in store regardless of token tier
    if (tokenSatisfiesTier && !options.enforceQuota) {
      return next();
    }

    // 4. Subscription lookup: bypass cache when enforceQuota is true; otherwise use bounded TTL cache
    try {
      let subscription: SubscriptionRecord | null;
      if (options.enforceQuota) {
        subscription = await deps.getSubscription(tenantId);
      } else {
        const cached = cache.get(tenantId);
        if (cached.hit) {
          subscription = cached.value;
        } else {
          subscription = await deps.getSubscription(tenantId);
          cache.set(tenantId, subscription);
        }
      }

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

      // Check ordered tier requirement (free < pro < team < enterprise) for both cached and live records
      if (options.requiredTier) {
        if (!isPlanTier(subscription.planId) || !isPlanTierAtLeast(subscription.planId, options.requiredTier)) {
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
