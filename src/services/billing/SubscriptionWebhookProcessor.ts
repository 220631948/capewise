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

import {
  PLAN_CATALOG,
  calculateVatBreakdownZar,
  getPlanPriceZar,
  isPaidPlanTier,
} from './planCatalog.js';
import { allocateSequentialInvoiceNumber } from './invoiceNumberSequence.js';
import {
  isSubscriptionEntitledForPeriod,
  type BillingCycle,
  type PaymentTransactionRecord,
  type PlanTier,
  type SubscriptionRecord,
} from './types.js';

export interface SubscriptionWebhookInput {
  tenantId: string;
  planId: PlanTier;
  billingCycle?: BillingCycle;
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

function addMonthsIso(start: Date, months: number): string {
  const end = new Date(start.getTime());
  end.setUTCMonth(end.getUTCMonth() + months);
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
        const [subSnap, tenantSnap] = await Promise.all([
          transaction.get(subRef),
          transaction.get(tenantRef),
        ]);
        const existingSub = subSnap.exists ? (subSnap.data() as SubscriptionRecord) : null;
        if (!existingSub) {
          return { success: true, alreadyProcessed: false, message: 'SUBSCRIPTION_NOT_FOUND' };
        }

        const incomingToken =
          typeof input.subscriptionToken === 'string' && input.subscriptionToken.trim()
            ? input.subscriptionToken.trim()
            : null;
        const existingToken =
          typeof existingSub.gatewaySubscriptionToken === 'string' &&
          existingSub.gatewaySubscriptionToken.trim()
            ? existingSub.gatewaySubscriptionToken.trim()
            : null;

        if (incomingToken && existingToken && incomingToken !== existingToken) {
          return {
            success: true,
            alreadyProcessed: false,
            message: 'STALE_SUBSCRIPTION_TOKEN_IGNORED',
            subscription: existingSub,
          };
        }

        const updatedSub: SubscriptionRecord = {
          ...existingSub,
          status: 'canceled',
          cancelAtPeriodEnd: true,
          canceledAt: existingSub.canceledAt || nowIso,
          updatedAt: nowIso,
        };
        const existingTenant = tenantSnap.exists ? tenantSnap.data() : {};
        const entitledForGracePeriod = isSubscriptionEntitledForPeriod(updatedSub, now);
        const contractedMaxUsers =
          existingSub.maxUsers ??
          (existingSub.planId ? PLAN_CATALOG[existingSub.planId]?.maxUsers : undefined) ??
          existingTenant?.maxUsers ??
          PLAN_CATALOG.free.maxUsers;
        const nextTenantMaxUsers = entitledForGracePeriod
          ? contractedMaxUsers
          : PLAN_CATALOG.free.maxUsers;

        transaction.set(subRef, updatedSub, { merge: true });
        transaction.set(
          tenantRef,
          {
            ...existingTenant,
            id: existingTenant?.id || tenantId,
            maxUsers: nextTenantMaxUsers,
            updatedAt: nowIso,
          },
          { merge: true }
        );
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

      // 2b. Allocate monotonic sequential invoice number (reads sequence doc before any writes)
      const invoiceNumber = await allocateSequentialInvoiceNumber(this.deps.db, transaction, now);

      const billingCycle: BillingCycle = input.billingCycle === 'annual' ? 'annual' : 'monthly';
      const periodMonths = billingCycle === 'annual' ? 12 : 1;
      const authoritativeAmountZar = getPlanPriceZar(plan.id, billingCycle);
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
        billingCycle,
        invoiceNumber,
        description: `CapeWise ${plan.name} ${billingCycle === 'annual' ? 'Annual' : 'Monthly'} Subscription`,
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
        billingCycle,
        status: 'active',
        currentPeriodStart: nowIso,
        currentPeriodEnd: addMonthsIso(now, periodMonths),
        exportQuota: plan.exportQuota,
        exportsUsed: 0,
        maxUsers: plan.maxUsers,
        monthlyPriceZar: plan.monthlyPriceZar,
        annualPriceZar: plan.annualPriceZar,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        pendingPlanId: null,
        pendingBillingCycle: null,
        previousGatewaySubscriptionToken: null,
        requiresManualReconciliation: false,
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
