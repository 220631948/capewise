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
 *   - 2026-12-21: Initial atomic subscription ITN processor with idempotency guard.
 * ============================================================
 */

import { PLAN_CATALOG, calculateVatBreakdownZar, isPaidPlanTier } from './planCatalog.js';
import type { PaymentTransactionRecord, PlanTier, SubscriptionRecord } from './types.js';
import {
  subscriptionEntitlementCache,
  type SubscriptionEntitlementCache,
} from './SubscriptionEntitlementCache.js';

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
  ignored?: boolean;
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
  entitlementCache?: SubscriptionEntitlementCache;
  onSubscriptionMutated?: (tenantId: string) => void;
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
  private readonly cache: SubscriptionEntitlementCache;

  constructor(private readonly deps: SubscriptionWebhookProcessorDeps) {
    this.cache = deps.entitlementCache ?? subscriptionEntitlementCache;
  }

  private invalidateTenantCache(tenantId: string): void {
    this.cache.invalidate(tenantId);
    this.deps.onSubscriptionMutated?.(tenantId);
  }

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
      const incomingToken =
        typeof input.subscriptionToken === 'string' && input.subscriptionToken.trim()
          ? input.subscriptionToken.trim()
          : null;

      const cancelResult = await this.deps.db.runTransaction(async (transaction: any): Promise<SubscriptionWebhookResult> => {
        const [subSnap, tenantSnap] = await Promise.all([
          transaction.get(subRef),
          transaction.get(tenantRef),
        ]);
        const existingSub = subSnap.exists ? (subSnap.data() as SubscriptionRecord) : null;
        if (!existingSub) {
          return { success: true, alreadyProcessed: false, message: 'SUBSCRIPTION_NOT_FOUND' };
        }

        const storedToken =
          typeof existingSub.gatewaySubscriptionToken === 'string' &&
          existingSub.gatewaySubscriptionToken.trim()
            ? existingSub.gatewaySubscriptionToken.trim()
            : null;

        // Ignore stale CANCELLED ITNs belonging to a prior/different gateway mandate
        if (storedToken && incomingToken !== storedToken) {
          return {
            success: true,
            alreadyProcessed: false,
            ignored: true,
            message: 'STALE_MANDATE_TOKEN_IGNORED',
            subscription: existingSub,
          };
        }

        const freeMaxUsers = PLAN_CATALOG.free.maxUsers;
        const updatedSub: SubscriptionRecord = {
          ...existingSub,
          status: 'canceled',
          cancelAtPeriodEnd: true,
          canceledAt: nowIso,
          maxUsers: freeMaxUsers,
          updatedAt: nowIso,
        };
        const existingTenant = tenantSnap.exists ? (tenantSnap.data() || {}) : {};
        transaction.set(subRef, updatedSub, { merge: true });
        transaction.set(
          tenantRef,
          {
            ...existingTenant,
            id: existingTenant?.id || tenantId,
            maxUsers: freeMaxUsers,
            tier: 'standard',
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

      if (cancelResult.success && !cancelResult.ignored && cancelResult.subscription) {
        this.invalidateTenantCache(tenantId);
      }
      return cancelResult;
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

    if (txResult.success && !txResult.alreadyProcessed) {
      this.invalidateTenantCache(tenantId);
    }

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
