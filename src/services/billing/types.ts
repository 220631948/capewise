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

export const VALID_BILLING_INTERVALS = ['monthly', 'annual'] as const;
export type BillingInterval = (typeof VALID_BILLING_INTERVALS)[number];

export const VALID_CREDIT_PACK_IDS = ['pack_5', 'pack_10', 'pack_25'] as const;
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
  billingInterval?: BillingInterval;
  creditPackId?: CreditPackId;
  promoCode?: string;
  referralCode?: string;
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
  billingInterval?: BillingInterval;
  creditPackId?: CreditPackId;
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

export function isBillingInterval(val: unknown): val is BillingInterval {
  return typeof val === 'string' && (VALID_BILLING_INTERVALS as readonly string[]).includes(val);
}

export function isCreditPackId(val: unknown): val is CreditPackId {
  return typeof val === 'string' && (VALID_CREDIT_PACK_IDS as readonly string[]).includes(val);
}

export function isSubscriptionActive(status: SubscriptionStatus): boolean {
  return status === 'active';
}

export interface SubscriptionRecord {
  tenantId: string;
  planId: PlanTier;
  status: SubscriptionStatus;
  billingInterval?: BillingInterval;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  exportQuota: number;
  exportsUsed: number;
  updatedAt: string;
  maxUsers?: number;
  monthlyPriceZar?: number;
  annualPriceZar?: number;
  priceChargedZar?: number;
  cancelAtPeriodEnd?: boolean;
  canceledAt?: string | null;
  gatewaySubscriptionToken?: string | null;
  pendingPlanId?: PlanTier | null;
  previousGatewaySubscriptionToken?: string | null;
  requiresManualReconciliation?: boolean;
}

export interface PaymentTransactionRecord {
  id: string;
  gatewayPaymentId: string;
  tenantId: string;
  amountZar: number;
  status: 'succeeded' | 'failed' | 'pending';
  gatewayId: PaymentGatewayId;
  createdAt: string;
  transactionType?: 'subscription' | 'credit_pack' | 'single_dossier' | 'referral_reward';
  planId?: PlanTier;
  billingInterval?: BillingInterval;
  creditPackId?: CreditPackId;
  creditsGranted?: number;
  promoCode?: string;
  referralCode?: string;
  discountZar?: number;
  invoiceNumber?: string;
  description?: string;
  vatZar?: number;
  subtotalZar?: number;
  currency?: 'ZAR';
}
