/**
 * ============================================================
 * FILE: src/services/billing/BillingEntitlementResolver.ts
 * PURPOSE:
 *   Shared server-side entitlement resolver unifying per-parcel
 *   HMAC tokens, 24-hour commercial transactions, and active
 *   workspace subscriptions for both GET /api/billing/entitlements/status
 *   and POST /api/planning/dossier/generate.
 *
 * RESPONSIBILITIES:
 *   - Verify per-parcel HMAC entitlement tokens with claim binding first
 *   - Fall back to 24-hour commercial_transactions records for the parcel
 *   - Check /subscriptions/{tenantId} via SubscriptionStore for an active
 *     paid subscription (Pro, Team, Enterprise) with remaining exportQuota
 *   - Report structured quota-exhausted metadata when monthly quota is 0
 *   - Bound Firestore lookups with a timeout so unreachable stores fail closed
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for dossier entitlement resolution shared across
 *   billing status queries and dossier generation middleware in server.ts.
 *
 * KEY ELEMENTS:
 *   - BillingEntitlementResolver
 *   - BillingEntitlementRequest, BillingEntitlementResolution
 *   - EntitlementSource ('per_parcel_token' | 'subscription')
 *
 * DEPENDENCIES:
 *   - ./SubscriptionStore.js (SubscriptionStore)
 *   - ./planCatalog.js (isPaidPlanTier)
 *   - ./types.js (PlanTier, SubscriptionRecord)
 *   - ../commercial/PaymentGatewayService.js (DossierProfile, doesEntitlementTokenMatchRequest)
 *
 * DATA FLOW:
 *   Input: Requester identity (uid, buyerEmail, tenantId, role), parcel (sg26),
 *     profile, optional raw HMAC token
 *   Output: BillingEntitlementResolution with entitlementSource and quota details
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created shared resolver to unify per-parcel and workspace
 *     subscription entitlements across status and PDF generation routes.
 * ============================================================
 */

import { isPaidPlanTier } from './planCatalog.js';
import type { PlanTier, SubscriptionRecord } from './types.js';
import {
  doesEntitlementTokenMatchRequest,
  type DossierProfile,
  type TokenVerificationResult,
} from '../commercial/PaymentGatewayService.js';

export type EntitlementSource = 'per_parcel_token' | 'subscription';

export interface BillingEntitlementRequest {
  uid?: string;
  buyerEmail?: string;
  tenantId?: string;
  role?: string | null;
  isSuperAdmin?: boolean;
  sg26?: string;
  profile?: DossierProfile;
  rawToken?: string;
}

export interface BillingEntitlementResolution {
  entitled: boolean;
  entitlementSource?: EntitlementSource;
  token?: string;
  expiresAt?: string;
  sealId?: string;
  orderId?: string;
  planId?: PlanTier;
  exportsUsed?: number;
  exportQuota?: number;
  currentPeriodEnd?: string | null;
  reason?: 'QUOTA_EXHAUSTED' | 'SUBSCRIPTION_INACTIVE' | 'SUBSCRIPTION_REQUIRED';
  subscriptionStatus?: SubscriptionRecord['status'];
}

export interface BillingEntitlementResolverDeps {
  verifyEntitlementToken?: (token: string) => TokenVerificationResult;
  checkCommercialEntitlement?: (params: {
    uid?: string;
    buyerEmail?: string;
    sg26: string;
    profile: DossierProfile;
  }) => Promise<{ entitled: boolean; token?: string; expiresAt?: string; orderId?: string }>;
  getSubscription: (tenantId: string) => Promise<SubscriptionRecord | null>;
  timeoutMs?: number;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('FIRESTORE_TIMEOUT')), timeoutMs);
    }),
  ]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

export class BillingEntitlementResolver {
  private readonly timeoutMs: number;

  constructor(private readonly deps: BillingEntitlementResolverDeps) {
    this.timeoutMs = deps.timeoutMs ?? 5000;
  }

  async resolve(req: BillingEntitlementRequest): Promise<BillingEntitlementResolution> {
    const profile: DossierProfile = req.profile || 'TIER_1_FACTUAL';
    const sg26 = typeof req.sg26 === 'string' ? req.sg26.trim() : '';
    const token = typeof req.rawToken === 'string' ? req.rawToken.trim() : '';

    // 1. Per-parcel HMAC token check (stateless, zero DB latency)
    if (token && this.deps.verifyEntitlementToken) {
      const verifyRes = this.deps.verifyEntitlementToken(token);
      if (
        verifyRes.valid &&
        doesEntitlementTokenMatchRequest(verifyRes, {
          uid: req.uid,
          buyerEmail: req.buyerEmail,
          sg26: sg26 || undefined,
          profile,
        })
      ) {
        return {
          entitled: true,
          entitlementSource: 'per_parcel_token',
          token,
          expiresAt: verifyRes.expiresAt ? new Date(verifyRes.expiresAt).toISOString() : undefined,
          sealId: verifyRes.sealId,
        };
      }
    }

    // 2. Per-parcel 24-hour commercial_transactions record check
    if (sg26 && this.deps.checkCommercialEntitlement && (req.uid || req.buyerEmail)) {
      const commercial = await withTimeout(
        this.deps.checkCommercialEntitlement({
          uid: req.uid,
          buyerEmail: req.buyerEmail,
          sg26,
          profile,
        }),
        this.timeoutMs
      );
      if (commercial.entitled && commercial.token) {
        return {
          entitled: true,
          entitlementSource: 'per_parcel_token',
          token: commercial.token,
          expiresAt: commercial.expiresAt,
          orderId: commercial.orderId,
        };
      }
    }

    // 3. Super admins bypass workspace subscription quotas
    if (req.isSuperAdmin || req.role === 'super_admin') {
      return {
        entitled: true,
        entitlementSource: 'subscription',
        planId: 'enterprise',
        exportsUsed: 0,
        exportQuota: 1000,
      };
    }

    // 4. Active paid workspace subscription check (/subscriptions/{tenantId})
    const tenantId = typeof req.tenantId === 'string' ? req.tenantId.trim() : '';
    if (!tenantId) {
      return { entitled: false, reason: 'SUBSCRIPTION_REQUIRED' };
    }

    const subscription = await withTimeout(
      this.deps.getSubscription(tenantId),
      this.timeoutMs
    );

    if (!subscription || !isPaidPlanTier(subscription.planId)) {
      return { entitled: false, reason: 'SUBSCRIPTION_REQUIRED' };
    }

    const exportsUsed = Number(subscription.exportsUsed || 0);
    const exportQuota = Number(subscription.exportQuota || 0);

    if (subscription.status !== 'active') {
      return {
        entitled: false,
        entitlementSource: 'subscription',
        reason: 'SUBSCRIPTION_INACTIVE',
        subscriptionStatus: subscription.status,
        planId: subscription.planId,
        exportsUsed,
        exportQuota,
        currentPeriodEnd: subscription.currentPeriodEnd ?? null,
      };
    }

    if (exportsUsed >= exportQuota) {
      return {
        entitled: false,
        entitlementSource: 'subscription',
        reason: 'QUOTA_EXHAUSTED',
        planId: subscription.planId,
        exportsUsed,
        exportQuota,
        currentPeriodEnd: subscription.currentPeriodEnd ?? null,
      };
    }

    return {
      entitled: true,
      entitlementSource: 'subscription',
      planId: subscription.planId,
      exportsUsed,
      exportQuota,
      currentPeriodEnd: subscription.currentPeriodEnd ?? null,
    };
  }
}
