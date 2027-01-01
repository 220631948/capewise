/**
 * ============================================================
 * FILE: src/services/billing/BillingEntitlementResolver.ts
 * PURPOSE:
 *   Shared server-side entitlement resolver unifying per-parcel
 *   HMAC tokens, commercial_transactions records, and tenant
 *   workspace subscriptions (/subscriptions/{tenantId}).
 *
 * RESPONSIBILITIES:
 *   - Check bound per-parcel HMAC tokens first (stateless fast-path)
 *   - Fall back to 24-hour commercial_transactions lookup for the parcel
 *   - Fall back to /subscriptions/{tenantId} via SubscriptionStore for active
 *     paid subscriptions with remaining monthly export quota
 *   - Surface quota exhaustion details and subscription metadata cleanly
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth consumed by both GET /api/billing/entitlements/status
 *   and dossierEntitlementMiddleware in server.ts.
 *
 * KEY ELEMENTS:
 *   - EntitlementSource, ResolveEntitlementInput, ResolvedEntitlementResult
 *   - BillingEntitlementResolver
 *
 * DEPENDENCIES:
 *   - ./planCatalog.js (PLAN_CATALOG, isPaidPlanTier)
 *   - ./types.js (PlanTier, SubscriptionRecord)
 *   - ../commercial/PaymentGatewayService.js (DossierProfile, doesEntitlementTokenMatchRequest)
 *
 * DATA FLOW:
 *   Input: Requester identity (uid, buyerEmail, tenantId, isSuperAdmin), parcel (sg26, profile), optional token
 *   Output: ResolvedEntitlementResult indicating grant source, plan, and quota usage
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Invoked verifyEntitlementToken unconditionally when configured so
 *     user-controlled token presence does not guard the HMAC check (CodeQL js/user-controlled-bypass).
 *   - 2026-12-28: Honored currentPeriodEnd grace period for canceled subscriptions with cancelAtPeriodEnd=true.
 *   - 2026-12-24: Initial unified entitlement resolver bridging per-parcel and workspace subscription access.
 * ============================================================
 */

import { PLAN_CATALOG } from './planCatalog.js';
import {
  isPlanTier,
  isSubscriptionEntitledForPeriod,
  type PlanTier,
  type SubscriptionRecord,
} from './types.js';
import { isFreePlanPeriodExpired } from './SubscriptionStore.js';
import {
  doesEntitlementTokenMatchRequest,
  type DossierProfile,
  type TokenVerificationResult,
} from '../commercial/PaymentGatewayService.js';

export type EntitlementSource = 'per_parcel_token' | 'subscription' | 'credit_pack';

export type EntitlementDenialReason =
  | 'SUBSCRIPTION_REQUIRED'
  | 'SUBSCRIPTION_INACTIVE'
  | 'QUOTA_EXHAUSTED';

export interface ResolveEntitlementInput {
  uid?: string;
  buyerEmail?: string;
  tenantId?: string;
  isSuperAdmin?: boolean;
  sg26?: string;
  profile?: DossierProfile;
  token?: string;
}

export interface ResolvedEntitlementResult {
  entitled: boolean;
  entitlementSource?: EntitlementSource;
  token?: string;
  expiresAt?: string;
  sealId?: string;
  orderId?: string;
  planId?: PlanTier;
  exportsUsed?: number;
  exportQuota?: number;
  quotaExhausted?: boolean;
  creditBalance?: number;
  currentPeriodEnd?: string;
  subscriptionStatus?: SubscriptionRecord['status'];
  reason?: EntitlementDenialReason;
}

export interface BillingEntitlementResolverDeps {
  verifyEntitlementToken?: (token: string) => TokenVerificationResult;
  checkCommercialTransaction?: (params: {
    uid?: string;
    buyerEmail?: string;
    sg26: string;
    profile: DossierProfile;
  }) => Promise<{ entitled: boolean; token?: string; expiresAt?: string; orderId?: string }>;
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
  getCreditBalance?: (tenantId: string) => Promise<number>;
  now?: () => Date | number;
}

export class BillingEntitlementResolver {
  constructor(private readonly deps: BillingEntitlementResolverDeps) {}

  async resolve(input: ResolveEntitlementInput): Promise<ResolvedEntitlementResult> {
    const profile: DossierProfile = input.profile || 'TIER_1_FACTUAL';
    const trimmedToken = typeof input.token === 'string' ? input.token.trim() : '';

    // 1. Stateless bound per-parcel HMAC token fast-path
    if (this.deps.verifyEntitlementToken) {
      const verifyRes = this.deps.verifyEntitlementToken(trimmedToken);
      if (
        verifyRes.valid &&
        doesEntitlementTokenMatchRequest(verifyRes, {
          uid: input.uid,
          buyerEmail: input.buyerEmail,
          sg26: input.sg26,
          profile,
        })
      ) {
        return {
          entitled: true,
          entitlementSource: 'per_parcel_token',
          token: trimmedToken,
          expiresAt: verifyRes.expiresAt ? new Date(verifyRes.expiresAt).toISOString() : undefined,
          sealId: verifyRes.sealId,
        };
      }
    }

    // 2. Database 24-hour commercial_transactions lookup (single-parcel purchase)
    if (input.sg26 && this.deps.checkCommercialTransaction) {
      const txRes = await this.deps.checkCommercialTransaction({
        uid: input.uid,
        buyerEmail: input.buyerEmail,
        sg26: input.sg26,
        profile,
      });
      if (txRes.entitled) {
        return {
          entitled: true,
          entitlementSource: 'per_parcel_token',
          token: txRes.token,
          expiresAt: txRes.expiresAt,
          orderId: txRes.orderId,
        };
      }
    }

    // 3. Super-admin bypass
    if (input.isSuperAdmin) {
      return {
        entitled: true,
        entitlementSource: 'subscription',
        planId: 'enterprise',
        exportsUsed: 0,
        exportQuota: PLAN_CATALOG.enterprise.exportQuota,
        quotaExhausted: false,
      };
    }

    // 4. Active workspace subscription check via SubscriptionStore
    const tenantId = typeof input.tenantId === 'string' ? input.tenantId.trim() : '';
    if (!tenantId) {
      return {
        entitled: false,
        reason: 'SUBSCRIPTION_REQUIRED',
      };
    }

    const resolveCreditFallback = async (
      fallbackResult: ResolvedEntitlementResult
    ): Promise<ResolvedEntitlementResult> => {
      if (!this.deps.getCreditBalance) {
        return fallbackResult;
      }
      const rawBalance = await this.deps.getCreditBalance(tenantId);
      const creditBalance = Math.max(0, Number(rawBalance || 0));
      if (creditBalance > 0) {
        const { reason: _ignoredReason, ...rest } = fallbackResult;
        void _ignoredReason;
        return {
          ...rest,
          entitled: true,
          entitlementSource: 'credit_pack',
          creditBalance,
        };
      }
      return {
        ...fallbackResult,
        creditBalance: 0,
      };
    };

    const subscription = await this.deps.getSubscription(tenantId);
    if (!subscription) {
      const freePlan = PLAN_CATALOG.free;
      const exportQuota = freePlan.exportQuota;
      if (exportQuota <= 0) {
        return resolveCreditFallback({
          entitled: false,
          entitlementSource: 'subscription',
          planId: 'free',
          exportsUsed: 0,
          exportQuota,
          quotaExhausted: true,
          subscriptionStatus: 'active',
          reason: 'QUOTA_EXHAUSTED',
        });
      }
      return {
        entitled: true,
        entitlementSource: 'subscription',
        planId: 'free',
        exportsUsed: 0,
        exportQuota,
        quotaExhausted: false,
        subscriptionStatus: 'active',
      };
    }

    if (!isPlanTier(subscription.planId)) {
      return resolveCreditFallback({
        entitled: false,
        reason: 'SUBSCRIPTION_REQUIRED',
      });
    }

    const plan = PLAN_CATALOG[subscription.planId];
    const nowValue = this.deps.now ? this.deps.now() : Date.now();
    const nowMs = nowValue instanceof Date ? nowValue.getTime() : nowValue;
    const isFreePeriodExpired =
      subscription.planId === 'free' &&
      subscription.status === 'active' &&
      isFreePlanPeriodExpired(subscription.currentPeriodEnd, nowMs);
    const exportsUsed = isFreePeriodExpired ? 0 : Number(subscription.exportsUsed || 0);
    const exportQuota = Number(subscription.exportQuota ?? plan.exportQuota);

    if (!isSubscriptionEntitledForPeriod(subscription, nowMs)) {
      return resolveCreditFallback({
        entitled: false,
        entitlementSource: 'subscription',
        planId: subscription.planId,
        exportsUsed,
        exportQuota,
        quotaExhausted: false,
        currentPeriodEnd: subscription.currentPeriodEnd || undefined,
        subscriptionStatus: subscription.status,
        reason: 'SUBSCRIPTION_INACTIVE',
      });
    }

    if (exportsUsed >= exportQuota) {
      return resolveCreditFallback({
        entitled: false,
        entitlementSource: 'subscription',
        planId: subscription.planId,
        exportsUsed,
        exportQuota,
        quotaExhausted: true,
        currentPeriodEnd: subscription.currentPeriodEnd || undefined,
        subscriptionStatus: subscription.status,
        reason: 'QUOTA_EXHAUSTED',
      });
    }

    return {
      entitled: true,
      entitlementSource: 'subscription',
      planId: subscription.planId,
      exportsUsed,
      exportQuota,
      quotaExhausted: false,
      expiresAt: subscription.currentPeriodEnd || undefined,
      currentPeriodEnd: subscription.currentPeriodEnd || undefined,
      subscriptionStatus: subscription.status,
    };
  }
}
