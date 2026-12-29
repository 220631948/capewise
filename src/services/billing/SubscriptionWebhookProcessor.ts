/**
 * ============================================================
 * FILE: src/services/billing/SubscriptionWebhookProcessor.ts
 * PURPOSE:
 *   Atomic, idempotent processor for verified PayFast recurring
 *   subscription ITN callbacks.
 *
 * RESPONSIBILITIES:
 *   - Enforce idempotency against TransactionLedger (/transactions) inside a Firestore transaction
 *   - Append an immutable VAT-ready receipt record for every completed payment
 *   - Upsert /subscriptions/{tenantId} with server-computed plan quotas and billing period
 *   - Synchronize /tenants/{tenantId}.maxUsers atomically in the same transaction
 *   - Handle subscription cancellation ITNs cleanly
 *
 * ARCHITECTURE ROLE:
 *   Domain service called by POST /api/billing/webhook in server.ts after
 *   PSP signature verification succeeds.
 *
 * KEY ELEMENTS:
 *   - SubscriptionWebhookInput, SubscriptionWebhookResult
 *   - SubscriptionWebhookProcessor
 *
 * DEPENDENCIES:
 *   - ./planCatalog.js (PLAN_CATALOG, calculateVatBreakdownZar, isPaidPlanTier)
 *   - ./types.js (PaymentTransactionRecord, PlanTier, SubscriptionRecord)
 *
 * DATA FLOW:
 *   Input: Verified PayFast subscription ITN fields
 *   Output: Atomic Firestore writes across transactions, subscriptions, and tenants collections
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Preserve previousGatewaySubscriptionToken and requiresManualReconciliation
 *     until prior-mandate cancellation succeeds, and enqueue durable retry jobs into
 *     billing_retry_outbox on cancellation failure or error.
 *   - 2026-12-28: Preserved currentPeriodEnd and original canceledAt timestamp on CANCELLED ITN for grace-period checks.
 *   - 2026-12-21: Initial atomic subscription ITN processor with idempotency guard.
 * ============================================================
 */

import { PLAN_CATALOG, calculateVatBreakdownZar, isPaidPlanTier } from './planCatalog.js';
import type { PaymentTransactionRecord, PlanTier, SubscriptionRecord } from './types.js';

export const BILLING_RETRY_OUTBOX_COLLECTION = 'billing_retry_outbox';
export const DEFAULT_RETRY_MAX_ATTEMPTS = 5;
export const DEFAULT_RETRY_BASE_DELAY_MS = 60_000;

export interface BillingRetryOutboxJob {
  jobId: string;
  jobType: 'cancel_prior_subscription';
  status: 'pending' | 'processing' | 'completed' | 'dead_letter';
  tenantId: string;
  gatewayId: string;
  gatewayPaymentId: string;
  priorSubscriptionToken: string;
  newSubscriptionToken: string | null;
  planId: PlanTier;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  lastError: string | null;
  lastAttemptAt: string | null;
  completedAt: string | null;
  deadLetteredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionWebhookInput {
  tenantId: string;
  planId: PlanTier;
  gatewayPaymentId: string;
  gatewayId: string;
  status: 'COMPLETE' | 'CANCELLED' | 'FAILED';
  amountZar?: number;
  subscriptionToken?: string | null;
  now?: Date;
}

export interface SubscriptionWebhookResult {
  success: boolean;
  alreadyProcessed: boolean;
  message?: string;
  subscription?: SubscriptionRecord;
  transaction?: PaymentTransactionRecord;
  priorTokenCanceled?: boolean;
  priorTokenCancelError?: string;
  retryOutboxJobId?: string;
}

export interface SubscriptionDocSnapshot {
  exists: boolean;
  data: () => unknown;
}

export interface SubscriptionDocRef {
  get?: () => Promise<SubscriptionDocSnapshot>;
  set: (data: unknown, options?: { merge?: boolean }) => Promise<unknown>;
}

export interface SubscriptionTransaction {
  get: (ref: SubscriptionDocRef) => Promise<SubscriptionDocSnapshot>;
  set: (ref: SubscriptionDocRef, data: unknown, options?: { merge?: boolean }) => unknown;
}

export interface SubscriptionWebhookProcessorDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => SubscriptionDocRef;
      where?: (field: string, op: string, val: unknown) => unknown;
    };
    runTransaction: <T>(updateFunction: (transaction: SubscriptionTransaction) => Promise<T>) => Promise<T>;
  };
  cancelPriorSubscription?: (token: string) => Promise<{ success: boolean; message?: string }>;
  retryMaxAttempts?: number;
  retryBaseDelayMs?: number;
}

function buildTransactionDocId(gatewayPaymentId: string): string {
  const sanitized = gatewayPaymentId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `tx_${sanitized}`;
}

function buildCancelOutboxJobId(tenantId: string, gatewayPaymentId: string): string {
  const safeTenant = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safePayment = gatewayPaymentId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `cancel_${safeTenant}_${safePayment}`;
}

function buildInvoiceNumber(gatewayPaymentId: string, now: Date): string {
  const yyyymm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const suffix = gatewayPaymentId.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase() || '000001';
  return `CW-${yyyymm}-${suffix}`;
}

function addOneMonthIso(start: Date): string {
  const end = new Date(start.getTime());
  end.setUTCMonth(end.getUTCMonth() + 1);
  return end.toISOString();
}

export class SubscriptionWebhookProcessor {
  constructor(private readonly deps: SubscriptionWebhookProcessorDeps) {}

  async process(input: SubscriptionWebhookInput): Promise<SubscriptionWebhookResult> {
    const tenantId = input.tenantId.trim();
    const gatewayPaymentId = input.gatewayPaymentId.trim();

    if (!tenantId) {
      return { success: false, alreadyProcessed: false, message: 'MISSING_TENANT_ID' };
    }
    if (!gatewayPaymentId) {
      return { success: false, alreadyProcessed: false, message: 'MISSING_GATEWAY_PAYMENT_ID' };
    }
    if (!isPaidPlanTier(input.planId)) {
      return { success: false, alreadyProcessed: false, message: 'INVALID_PLAN_TIER' };
    }

    const plan = PLAN_CATALOG[input.planId];
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const txDocId = buildTransactionDocId(gatewayPaymentId);

    const txRef = this.deps.db.collection('transactions').doc(txDocId);
    const subRef = this.deps.db.collection('subscriptions').doc(tenantId);
    const tenantRef = this.deps.db.collection('tenants').doc(tenantId);

    if (input.status === 'CANCELLED') {
      return this.deps.db.runTransaction(async (transaction: SubscriptionTransaction) => {
        const subSnap = await transaction.get(subRef);
        const existingSub = subSnap.exists ? (subSnap.data() as SubscriptionRecord) : null;
        if (!existingSub) {
          return { success: true, alreadyProcessed: false, message: 'SUBSCRIPTION_NOT_FOUND' };
        }
        const updatedSub: SubscriptionRecord = {
          ...existingSub,
          status: 'canceled',
          cancelAtPeriodEnd: true,
          canceledAt: existingSub.canceledAt || nowIso,
          updatedAt: nowIso,
        };
        transaction.set(subRef, updatedSub, { merge: true });
        return {
          success: true,
          alreadyProcessed: false,
          subscription: updatedSub,
        };
      });
    }

    if (input.status !== 'COMPLETE') {
      return {
        success: false,
        alreadyProcessed: false,
        message: 'PAYMENT_NOT_COMPLETE',
      };
    }

    let priorTokenToCancel: string | null = null;

    const txResult = await this.deps.db.runTransaction(async (transaction: SubscriptionTransaction) => {
      // 1. Atomic idempotency check by deterministic ledger doc ID
      const existingTxSnap = await transaction.get(txRef);
      if (existingTxSnap.exists) {
        const existingTx = existingTxSnap.data() as PaymentTransactionRecord;
        const existingSubSnap = await transaction.get(subRef);
        return {
          success: true,
          alreadyProcessed: true,
          message: 'Transaction already processed',
          transaction: existingTx,
          subscription: existingSubSnap.exists ? (existingSubSnap.data() as SubscriptionRecord) : undefined,
        };
      }

      // 2. Also check existing subscription & tenant docs before writing (Firestore transaction read-before-write rule)
      const [subSnap, tenantSnap] = await Promise.all([
        transaction.get(subRef),
        transaction.get(tenantRef),
      ]);

      const authoritativeAmountZar = plan.monthlyPriceZar;
      const vat = calculateVatBreakdownZar(authoritativeAmountZar);

      const txRecord: PaymentTransactionRecord = {
        id: txDocId,
        gatewayPaymentId,
        tenantId,
        amountZar: authoritativeAmountZar,
        subtotalZar: vat.subtotalZar,
        vatZar: vat.vatZar,
        currency: 'ZAR',
        status: 'succeeded',
        gatewayId: input.gatewayId || 'payfast',
        planId: plan.id,
        invoiceNumber: buildInvoiceNumber(gatewayPaymentId, now),
        description: `CapeWise ${plan.name} Monthly Subscription`,
        createdAt: nowIso,
      };

      const existingSub = subSnap.exists ? (subSnap.data() as SubscriptionRecord) : null;
      const incomingToken = typeof input.subscriptionToken === 'string' && input.subscriptionToken.trim()
        ? input.subscriptionToken.trim()
        : null;
      const candidatePriorToken =
        existingSub?.previousGatewaySubscriptionToken?.trim() ||
        existingSub?.gatewaySubscriptionToken?.trim() ||
        null;

      if (candidatePriorToken && incomingToken && candidatePriorToken !== incomingToken) {
        priorTokenToCancel = candidatePriorToken;
      } else if (
        existingSub?.previousGatewaySubscriptionToken?.trim() &&
        existingSub.previousGatewaySubscriptionToken.trim() !== incomingToken
      ) {
        priorTokenToCancel = existingSub.previousGatewaySubscriptionToken.trim();
      }

      const nextSubscription: SubscriptionRecord = {
        tenantId,
        planId: plan.id,
        status: 'active',
        currentPeriodStart: nowIso,
        currentPeriodEnd: addOneMonthIso(now),
        exportQuota: plan.exportQuota,
        exportsUsed: 0,
        maxUsers: plan.maxUsers,
        monthlyPriceZar: plan.monthlyPriceZar,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        pendingPlanId: null,
        previousGatewaySubscriptionToken: priorTokenToCancel ?? null,
        requiresManualReconciliation: Boolean(priorTokenToCancel),
        gatewaySubscriptionToken: incomingToken ?? existingSub?.gatewaySubscriptionToken ?? null,
        updatedAt: nowIso,
      };

      const existingTenant = tenantSnap.exists
        ? ((tenantSnap.data() || {}) as Record<string, unknown>)
        : {};
      const nextMaxUsers = plan.maxUsers;

      // 3. Atomic writes: immutable ledger receipt + subscription update + tenant maxUsers sync
      transaction.set(txRef, txRecord);
      transaction.set(subRef, nextSubscription, { merge: true });
      transaction.set(
        tenantRef,
        {
          ...existingTenant,
          id: existingTenant?.id || tenantId,
          maxUsers: nextMaxUsers,
          tier: plan.id === 'enterprise' ? 'enterprise' : 'standard',
          updatedAt: nowIso,
        },
        { merge: true }
      );

      return {
        success: true,
        alreadyProcessed: false,
        subscription: nextSubscription,
        transaction: txRecord,
      };
    });

    if (txResult.success && !txResult.alreadyProcessed && priorTokenToCancel) {
      let cancelSucceeded = false;
      let cancelError: string | undefined;

      if (this.deps.cancelPriorSubscription) {
        try {
          const cancelRes = await this.deps.cancelPriorSubscription(priorTokenToCancel);
          cancelSucceeded = Boolean(cancelRes.success);
          if (!cancelSucceeded) {
            cancelError = cancelRes.message || 'PRIOR_TOKEN_CANCEL_FAILED';
          }
        } catch (cancelErr: unknown) {
          cancelSucceeded = false;
          cancelError =
            cancelErr instanceof Error && cancelErr.message
              ? cancelErr.message
              : 'PRIOR_TOKEN_CANCEL_FAILED';
        }
      } else {
        cancelSucceeded = false;
        cancelError = 'CANCEL_HANDLER_UNAVAILABLE';
      }

      if (cancelSucceeded) {
        const clearedAtIso = nowIso;
        await subRef.set(
          {
            previousGatewaySubscriptionToken: null,
            requiresManualReconciliation: false,
            updatedAt: clearedAtIso,
          },
          { merge: true }
        );
        const clearedSub: SubscriptionRecord | undefined = txResult.subscription
          ? {
              ...txResult.subscription,
              previousGatewaySubscriptionToken: null,
              requiresManualReconciliation: false,
              updatedAt: clearedAtIso,
            }
          : undefined;
        return {
          ...txResult,
          subscription: clearedSub,
          priorTokenCanceled: true,
        };
      }

      const jobId = buildCancelOutboxJobId(tenantId, gatewayPaymentId);
      const baseDelayMs = this.deps.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
      const maxAttempts = this.deps.retryMaxAttempts ?? DEFAULT_RETRY_MAX_ATTEMPTS;
      const nextRetryAt = new Date(now.getTime() + baseDelayMs).toISOString();
      const outboxJob: BillingRetryOutboxJob = {
        jobId,
        jobType: 'cancel_prior_subscription',
        status: 'pending',
        tenantId,
        gatewayId: input.gatewayId || 'payfast',
        gatewayPaymentId,
        priorSubscriptionToken: priorTokenToCancel,
        newSubscriptionToken: txResult.subscription?.gatewaySubscriptionToken ?? null,
        planId: plan.id,
        attempts: 0,
        maxAttempts,
        nextRetryAt,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastError: cancelError || 'PRIOR_TOKEN_CANCEL_FAILED',
        lastAttemptAt: nowIso,
        completedAt: null,
        deadLetteredAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      await this.deps.db
        .collection(BILLING_RETRY_OUTBOX_COLLECTION)
        .doc(jobId)
        .set(outboxJob, { merge: true });

      return {
        ...txResult,
        priorTokenCanceled: false,
        priorTokenCancelError: cancelError || 'PRIOR_TOKEN_CANCEL_FAILED',
        retryOutboxJobId: jobId,
      };
    }

    return txResult;
  }
}
