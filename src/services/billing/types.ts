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

/**
 * Returns true when a subscription carries a currentPeriodEnd timestamp that
 * has elapsed (<= nowMs) or cannot be parsed as a valid date.
 * Returns false only when currentPeriodEnd is strictly in the future, or when
 * no currentPeriodEnd field is present on the record.
 */
export function isSubscriptionExpired(
  subscription: Pick<SubscriptionRecord, 'currentPeriodEnd'> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!subscription) {
    return true;
  }
  const rawEnd = subscription.currentPeriodEnd;
  if (typeof rawEnd !== 'string' || rawEnd.trim().length === 0) {
    return false;
  }
  const endMs = Date.parse(rawEnd);
  if (!Number.isFinite(endMs)) {
    return true;
  }
  return endMs <= nowMs;
}

export const VALID_EXPORT_RESERVATION_STATUSES = ['pending', 'committed', 'voided'] as const;
export type ExportReservationStatus = (typeof VALID_EXPORT_RESERVATION_STATUSES)[number];

export interface ExportReservationRecord {
  id: string;
  tenantId: string;
  route: string;
  requestedByUid: string | null;
  status: ExportReservationStatus;
  createdAt: string;
  expiresAt: string;
  updatedAt: string;
  committedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  sealHash: string | null;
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

export interface PaymentTransactionRecord {
  id: string;
  gatewayPaymentId: string;
  tenantId: string;
  amountZar: number;
  status: 'succeeded' | 'failed' | 'pending';
  gatewayId: PaymentGatewayId;
  createdAt: string;
  planId?: PlanTier;
  invoiceNumber?: string;
  description?: string;
  vatZar?: number;
  subtotalZar?: number;
  currency?: 'ZAR';
}
