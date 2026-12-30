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
 *   - 2026-12-28: Preserved currentPeriodEnd and original canceledAt timestamp on CANCELLED ITN for grace-period checks.
 *   - 2026-12-21: Initial atomic subscription ITN processor with idempotency guard.
 * ============================================================
 */

import { PLAN_CATALOG, calculateVatBreakdownZar, isPaidPlanTier } from './planCatalog.js';
import type { PaymentTransactionRecord, PlanTier, SubscriptionRecord } from './types.js';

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
}

export interface SubscriptionWebhookProcessorDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
      where?: (field: string, op: string, val: any) => any;
    };
    runTransaction: <T>(updateFunction: (transaction: any) => Promise<T>) => Promise<T>;
  };
  cancelPriorSubscription?: (token: string) => Promise<{ success: boolean; message?: string }>;
}

function buildTransactionDocId(gatewayPaymentId: string): string {
  const sanitized = gatewayPaymentId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `tx_${sanitized}`;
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
      return this.deps.db.runTransaction(async (transaction: any) => {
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

    const txResult = await this.deps.db.runTransaction(async (transaction: any) => {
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

      const hasPriorTokenToCancel = Boolean(priorTokenToCancel);
      const retainExistingReconciliation =
        !hasPriorTokenToCancel && Boolean(existingSub?.requiresManualReconciliation);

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
        previousGatewaySubscriptionToken: hasPriorTokenToCancel
          ? priorTokenToCancel
          : retainExistingReconciliation
            ? existingSub?.previousGatewaySubscriptionToken ?? null
            : null,
        requiresManualReconciliation: hasPriorTokenToCancel || retainExistingReconciliation,
        priorTokenCancelError: retainExistingReconciliation
          ? existingSub?.priorTokenCancelError ?? null
          : null,
        priorTokenCancelFailedAt: retainExistingReconciliation
          ? existingSub?.priorTokenCancelFailedAt ?? null
          : null,
        gatewaySubscriptionToken: incomingToken ?? existingSub?.gatewaySubscriptionToken ?? null,
        updatedAt: nowIso,
      };

      const existingTenant = tenantSnap.exists ? tenantSnap.data() : {};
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
      const recordCancelFailure = async (errorMessage: string): Promise<SubscriptionWebhookResult> => {
        const failedAt = input.now ? nowIso : new Date().toISOString();
        const failureFields = {
          previousGatewaySubscriptionToken: priorTokenToCancel,
          requiresManualReconciliation: true,
          priorTokenCancelError: errorMessage,
          priorTokenCancelFailedAt: failedAt,
          updatedAt: failedAt,
        };
        try {
          await subRef.set(failureFields, { merge: true });
        } catch {
          // Subscription already committed with previousGatewaySubscriptionToken and
          // requiresManualReconciliation: true inside the transaction above.
        }
        const updatedSubscription: SubscriptionRecord | undefined = txResult.subscription
          ? { ...txResult.subscription, ...failureFields }
          : undefined;
        return {
          ...txResult,
          subscription: updatedSubscription,
          priorTokenCanceled: false,
          priorTokenCancelError: errorMessage,
        };
      };

      if (!this.deps.cancelPriorSubscription) {
        return recordCancelFailure('CANCEL_PRIOR_SUBSCRIPTION_UNAVAILABLE');
      }

      try {
        const cancelRes = await this.deps.cancelPriorSubscription(priorTokenToCancel);
        if (cancelRes.success) {
          const clearedAt = input.now ? nowIso : new Date().toISOString();
          const clearFields = {
            previousGatewaySubscriptionToken: null,
            requiresManualReconciliation: false,
            priorTokenCancelError: null,
            priorTokenCancelFailedAt: null,
            updatedAt: clearedAt,
          };
          await subRef.set(clearFields, { merge: true });
          const updatedSubscription: SubscriptionRecord | undefined = txResult.subscription
            ? { ...txResult.subscription, ...clearFields }
            : undefined;
          return {
            ...txResult,
            subscription: updatedSubscription,
            priorTokenCanceled: true,
          };
        }

        return recordCancelFailure(cancelRes.message || 'PRIOR_TOKEN_CANCEL_FAILED');
      } catch (cancelErr: unknown) {
        const msg = cancelErr instanceof Error ? cancelErr.message : String(cancelErr || '');
        return recordCancelFailure(msg || 'PRIOR_TOKEN_CANCEL_FAILED');
      }
    }

    return txResult;
  }
}
