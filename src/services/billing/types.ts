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

export interface SubscriptionRecord {
  tenantId: string;
  planId: PlanTier;
  status: SubscriptionStatus;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  exportQuota: number;
  exportsUsed: number;
  updatedAt: string;
  maxUsers?: number;
  monthlyPriceZar?: number;
  cancelAtPeriodEnd?: boolean;
  canceledAt?: string | null;
  gatewaySubscriptionToken?: string | null;
  pendingPlanId?: PlanTier | null;
  previousGatewaySubscriptionToken?: string | null;
  requiresManualReconciliation?: boolean;
}

export const VALID_TRANSACTION_STATUSES = ['succeeded', 'failed', 'pending'] as const;
export type TransactionStatus = (typeof VALID_TRANSACTION_STATUSES)[number];

export function isTransactionStatus(val: unknown): val is TransactionStatus {
  return typeof val === 'string' && (VALID_TRANSACTION_STATUSES as readonly string[]).includes(val);
}

export interface PaymentTransactionRecord {
  id: string;
  gatewayPaymentId: string;
  tenantId: string;
  amountZar: number;
  status: TransactionStatus;
  gatewayId: PaymentGatewayId;
  createdAt: string;
  planId?: PlanTier;
  invoiceNumber?: string;
  description?: string;
  vatZar?: number;
  subtotalZar?: number;
  currency?: 'ZAR';
  buyerEmail?: string;
  erfNumber?: string;
  suburb?: string;
  profile?: string;
  sealId?: string;
}
