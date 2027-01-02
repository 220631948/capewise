/**
 * ============================================================
 * FILE: src/services/billing/types.ts
 * PURPOSE:
 *   Core domain models and interfaces for commercial billing,
 *   subscription tiers, entitlement quotas, and provider-agnostic
 *   payment gateway operations (PBI-004 + PBI-005).
 *
 * INVARIANTS:
 *   - Provider-neutral: zero third-party payment SDK imports.
 *   - Monetary values in South African Rand (ZAR).
 *   - Idempotency key mandated on transactional receipts.
 * ============================================================
 */

export const VALID_PLAN_TIERS = ['free', 'pro', 'team', 'enterprise'] as const;
export type PlanTier = (typeof VALID_PLAN_TIERS)[number];

export const VALID_BILLING_CYCLES = ['monthly', 'annual'] as const;
export type BillingCycle = (typeof VALID_BILLING_CYCLES)[number];

export const VALID_CREDIT_PACK_IDS = ['pack_5', 'pack_15', 'pack_50'] as const;
export type CreditPackId = (typeof VALID_CREDIT_PACK_IDS)[number];

export const VALID_SUBSCRIPTION_STATUSES = ['active', 'past_due', 'canceled', 'incomplete'] as const;
export type SubscriptionStatus = (typeof VALID_SUBSCRIPTION_STATUSES)[number];

export type PaymentGatewayId = string;

export interface CheckoutParams {
  tenantId: string;
  userId: string;
  planId: PlanTier;
  amountZar: number;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl: string;
}

export interface CheckoutResult {
  checkoutUrl: string;
  sessionId: string;
  gateway: PaymentGatewayId;
}

export interface WebhookVerificationResult {
  valid: boolean;
  eventType: string;
  gatewayPaymentId: string;
  tenantId: string;
  planId?: PlanTier;
  amountZar?: number;
}

/**
 * Port interface for external payment processors (PayFast, Stripe, Peach Payments, etc.).
 * Implementations slot in as adapters without mutating billing core.
 */
export interface PaymentGateway {
  readonly id: PaymentGatewayId;
  createCheckoutSession(params: CheckoutParams): Promise<CheckoutResult>;
  verifyWebhook(rawBody: Buffer | string, headers: Record<string, string>): WebhookVerificationResult;
}

export function isPlanTier(val: unknown): val is PlanTier {
  return typeof val === 'string' && (VALID_PLAN_TIERS as readonly string[]).includes(val);
}

export function isSubscriptionActive(status: SubscriptionStatus): boolean {
  return status === 'active';
}

/**
 * Determines whether a subscription record is currently entitled to paid features
 * and export metering. Returns true when status is 'active' for free plans (whose
 * 30-day period rollover is handled by isFreePlanPeriodExpired), when status is
 * 'active' for paid plans with an unexpired currentPeriodEnd, or when status is
 * 'canceled' with cancelAtPeriodEnd === true and an unexpired currentPeriodEnd.
 */
export function isSubscriptionEntitledForPeriod(
  subscription: Pick<SubscriptionRecord, 'status' | 'cancelAtPeriodEnd' | 'currentPeriodEnd'> & {
    planId?: PlanTier;
  },
  now: Date | number = Date.now()
): boolean {
  const nowMs = typeof now === 'number' ? now : now.getTime();
  if (subscription.status === 'active') {
    if (subscription.planId === 'free') {
      return true;
    }
    if (!subscription.currentPeriodEnd) {
      return false;
    }
    const periodEndMs = Date.parse(subscription.currentPeriodEnd);
    return Number.isFinite(periodEndMs) && periodEndMs > nowMs;
  }
  if (subscription.status === 'canceled' && subscription.cancelAtPeriodEnd === true) {
    if (!subscription.currentPeriodEnd) {
      return false;
    }
    const periodEndMs = Date.parse(subscription.currentPeriodEnd);
    return Number.isFinite(periodEndMs) && periodEndMs > nowMs;
  }
  return false;
}

export interface ExportQuotaReservation {
  id: string;
  createdAt: string;
  expiresAt: string;
}

export interface SubscriptionRecord {
  tenantId: string;
  planId: PlanTier;
  status: SubscriptionStatus;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  /** End of the current monthly export quota window for annual subscriptions. */
  quotaPeriodEnd?: string | null;
  exportQuota: number;
  exportsUsed: number;
  updatedAt: string;
  billingCycle?: BillingCycle;
  maxUsers?: number;
  monthlyPriceZar?: number;
  annualPriceZar?: number;
  cancelAtPeriodEnd?: boolean;
  canceledAt?: string | null;
  gatewaySubscriptionToken?: string | null;
  pendingPlanId?: PlanTier | null;
  pendingBillingCycle?: BillingCycle | null;
  previousGatewaySubscriptionToken?: string | null;
  requiresManualReconciliation?: boolean;
  /** Active in-flight export quota reservations awaiting commit or release. */
  activeReservations?: Record<string, ExportQuotaReservation>;
}

export interface PaymentTransactionRecord {
  id: string;
  gatewayPaymentId: string;
  tenantId: string;
  amountZar: number;
  status: 'succeeded' | 'failed' | 'pending';
  gatewayId: PaymentGatewayId;
  createdAt: string;
  planId?: PlanTier;
  billingCycle?: BillingCycle;
  creditPackId?: CreditPackId;
  creditsGranted?: number;
  invoiceNumber?: string;
  description?: string;
  vatZar?: number;
  subtotalZar?: number;
  currency?: 'ZAR';
}
