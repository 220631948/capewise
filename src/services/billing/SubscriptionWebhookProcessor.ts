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
import { getSubscriptionMandateDocRef } from './SubscriptionStore.js';
import type {
  PaymentTransactionRecord,
  PlanTier,
  SubscriptionMandateRecord,
  SubscriptionRecord,
} from './types.js';

const AMOUNT_TOLERANCE_ZAR = 0.01;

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

    if (
      typeof input.amountZar !== 'number' ||
      !Number.isFinite(input.amountZar) ||
      Math.abs(input.amountZar - plan.monthlyPriceZar) > AMOUNT_TOLERANCE_ZAR
    ) {
      return {
        success: false,
        alreadyProcessed: false,
        message: 'AMOUNT_MISMATCH',
      };
    }

    const mandateRef = getSubscriptionMandateDocRef(this.deps.db, tenantId);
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

      // 2. Also check existing subscription, private mandate, & tenant docs before writing (Firestore read-before-write rule)
      const [subSnap, mandateSnap, tenantSnap] = await Promise.all([
        transaction.get(subRef),
        transaction.get(mandateRef),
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
      const existingMandate = mandateSnap.exists
        ? (mandateSnap.data() as SubscriptionMandateRecord)
        : null;
      const incomingToken = typeof input.subscriptionToken === 'string' && input.subscriptionToken.trim()
        ? input.subscriptionToken.trim()
        : null;

      // Read-fallback from legacy /subscriptions/{tenantId} during migration
      const existingPrevToken =
        existingMandate?.previousGatewaySubscriptionToken?.trim() ||
        existingSub?.previousGatewaySubscriptionToken?.trim() ||
        null;
      const existingCurrentToken =
        existingMandate?.gatewaySubscriptionToken?.trim() ||
        existingSub?.gatewaySubscriptionToken?.trim() ||
        null;

      const candidatePriorToken = existingPrevToken || existingCurrentToken || null;

      if (candidatePriorToken && incomingToken && candidatePriorToken !== incomingToken) {
        priorTokenToCancel = candidatePriorToken;
      } else if (existingPrevToken && existingPrevToken !== incomingToken) {
        priorTokenToCancel = existingPrevToken;
      }

      const nextGatewayToken = incomingToken ?? existingCurrentToken ?? null;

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
        hasGatewayMandate: Boolean(nextGatewayToken),
        requiresManualReconciliation: false,
        updatedAt: nowIso,
      };

      const nextMandate: SubscriptionMandateRecord = {
        tenantId,
        gatewaySubscriptionToken: nextGatewayToken,
        previousGatewaySubscriptionToken: null,
        updatedAt: nowIso,
      };

      const existingTenant = tenantSnap.exists ? tenantSnap.data() : {};
      const nextMaxUsers = plan.maxUsers;

      // 3. Atomic writes: immutable ledger receipt + sanitized subscription + server-only mandate + tenant maxUsers sync
      transaction.set(txRef, txRecord);
      transaction.set(subRef, nextSubscription);
      transaction.set(mandateRef, nextMandate, { merge: true });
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

    if (
      txResult.success &&
      !txResult.alreadyProcessed &&
      priorTokenToCancel &&
      this.deps.cancelPriorSubscription
    ) {
      try {
        const cancelRes = await this.deps.cancelPriorSubscription(priorTokenToCancel);
        return {
          ...txResult,
          priorTokenCanceled: cancelRes.success,
          ...(cancelRes.success ? {} : { priorTokenCancelError: cancelRes.message || 'PRIOR_TOKEN_CANCEL_FAILED' }),
        };
      } catch (cancelErr: any) {
        return {
          ...txResult,
          priorTokenCanceled: false,
          priorTokenCancelError: cancelErr?.message || 'PRIOR_TOKEN_CANCEL_FAILED',
        };
      }
    }

    return txResult;
  }
}
