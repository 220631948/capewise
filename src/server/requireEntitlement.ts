/**
 * ============================================================
 * FILE: src/server/requireEntitlement.ts
 * PURPOSE:
 *   Express middleware enforcing commercial plan entitlements and quotas (PBI-005).
 *
 * ARCHITECTURE:
 *   1. Chained AFTER requireAuth(). If unauthenticated, delegates downstream so
 *      requireAuth handles 401 (R1 defense).
 *   2. Never trusts stale JWT custom `plan` claims for authorization.
 *   3. For non-metered routes (`enforceQuota` false/omitted), reads tenant
 *      subscription state through a bounded 30-second in-memory cache
 *      invalidated on billing writes.
 *   4. For metered routes (`enforceQuota: true`), bypasses the cache and reads
 *      live subscription state from SubscriptionStore.
 *   5. Enforces `status === 'active'` and `currentPeriodEnd > now` on every
 *      request, blocking access with 402 Payment Required otherwise.
 * ============================================================
 */

import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import {
  isSubscriptionExpired,
  type SubscriptionRecord,
  type PlanTier,
} from '../services/billing/types.js';
import {
  subscriptionEntitlementCache,
  type SubscriptionEntitlementCache,
} from '../services/billing/SubscriptionEntitlementCache.js';
import type {
  ReserveExportQuotaInput,
  ReserveExportQuotaResult,
} from '../services/billing/SubscriptionStore.js';

export interface EntitlementDeps {
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
  reserveExportQuota?: (input: ReserveExportQuotaInput) => Promise<ReserveExportQuotaResult>;
  cache?: SubscriptionEntitlementCache;
  now?: () => number;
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
  const cache = deps.cache ?? subscriptionEntitlementCache;
  const nowFn = deps.now ?? (() => Date.now());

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

    // 3. Metered atomic reservation fast-path (bypasses cache, executes live Firestore transaction)
    if (options.enforceQuota && typeof deps.reserveExportQuota === 'function') {
      try {
        const rawIdempotencyKey = req.headers?.['idempotency-key'] ?? req.headers?.['x-idempotency-key'];
        const reservationId =
          typeof rawIdempotencyKey === 'string' && rawIdempotencyKey.trim()
            ? rawIdempotencyKey.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128)
            : `res_${crypto.randomUUID()}`;

        const reservation = await deps.reserveExportQuota({
          tenantId,
          reservationId,
          route: req.path || featureKey,
          requestedByUid: req.auth.identity.uid ?? null,
          now: new Date(nowFn()),
        });

        if (!reservation.reserved) {
          if (reservation.reason === 'SUBSCRIPTION_REQUIRED') {
            res.status(402).json({
              error: `Feature '${featureKey}' requires an active subscription`,
              code: 'SUBSCRIPTION_REQUIRED',
              feature: featureKey,
            });
            return;
          }
          if (reservation.reason === 'SUBSCRIPTION_EXPIRED') {
            res.status(402).json({
              error: 'Subscription billing period has ended. Payment required.',
              code: 'SUBSCRIPTION_EXPIRED',
              status: 'expired',
              currentPeriodEnd: reservation.currentPeriodEnd,
              feature: featureKey,
            });
            return;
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
          res.status(402).json({
            error: `Subscription is ${reservation.subscriptionStatus || 'inactive'}. Payment required.`,
            code: 'SUBSCRIPTION_INACTIVE',
            status: reservation.subscriptionStatus,
            feature: featureKey,
          });
          return;
        }

        (req as Request & { exportReservation?: { tenantId: string; reservationId: string } }).exportReservation = {
          tenantId,
          reservationId: reservation.reservationId,
        };
        return next();
      } catch {
        res.status(500).json({
          error: 'Failed to verify commercial entitlement',
          code: 'ENTITLEMENT_CHECK_FAILED',
        });
        return;
      }
    }

    // 3. Authoritative subscription lookup:
    //    - Metered routes (enforceQuota) always bypass the cache for live state.
    //    - Non-metered routes use the bounded <= 30s in-memory cache (never JWT plan claims).
    try {
      const subscription = options.enforceQuota
        ? await deps.getSubscription(tenantId)
        : await cache.getOrFetch(tenantId, deps.getSubscription);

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

      if (isSubscriptionExpired(subscription, nowFn())) {
        res.status(402).json({
          error: `Subscription billing period has ended. Payment required.`,
          code: 'SUBSCRIPTION_EXPIRED',
          status: 'expired',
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
    } catch {
      res.status(500).json({
        error: 'Failed to verify commercial entitlement',
        code: 'ENTITLEMENT_CHECK_FAILED',
      });
      return;
    }
  };
}
