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
 *   - 2026-12-25: Enforced strict paid amount validation (R0.01 tolerance) against PLAN_CATALOG
 *     before running the Firestore write transaction, and exported isSubscriptionWebhookPayload
 *     for explicit subscription webhook type discrimination.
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

const AMOUNT_TOLERANCE_ZAR = 0.01;
const DOSSIER_PROFILES = new Set(['TIER_1_FACTUAL', 'TIER_2_FEASIBILITY']);

/**
 * Determine whether an incoming webhook payload explicitly represents a recurring
 * workspace subscription rather than a one-time parcel dossier/snapshot purchase.
 *
 * Requires `custom_str3 === 'subscription'` and explicitly rejects dossier profiles
 * so caller-supplied snapshot fields (e.g. suburb mapped to custom_str2) can never
 * trigger subscription activation.
 */
export function isSubscriptionWebhookPayload(payload: Record<string, unknown> | null | undefined): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const customStr3 = typeof payload.custom_str3 === 'string' ? payload.custom_str3.trim() : '';
  if (!customStr3 || DOSSIER_PROFILES.has(customStr3)) return false;
  return customStr3 === 'subscription';
}

function isAmountWithinTolerance(actualZar: number, expectedZar: number): boolean {
  return (
    typeof actualZar === 'number' &&
    Number.isFinite(actualZar) &&
    typeof expectedZar === 'number' &&
    Number.isFinite(expectedZar) &&
    Math.abs(actualZar - expectedZar) <= AMOUNT_TOLERANCE_ZAR + 1e-9
  );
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
          canceledAt: nowIso,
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
      !isAmountWithinTolerance(input.amountZar, plan.monthlyPriceZar)
    ) {
      return {
        success: false,
        alreadyProcessed: false,
        message: 'AMOUNT_MISMATCH',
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
