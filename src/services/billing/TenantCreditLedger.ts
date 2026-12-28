/**
 * ============================================================
 * FILE: src/services/billing/TenantCreditLedger.ts
 * PURPOSE:
 *   Atomic, idempotent tenant dossier credit ledger backed by Firestore
 *   transactions. Credits prepaid dossier packs and referral rewards on
 *   verified webhook settlement, and atomically debits credits on dossier
 *   fulfillment.
 *
 * RESPONSIBILITIES:
 *   - Read tenant available/lifetime credit balance from /tenant_credits/{tenantId}
 *   - Atomically credit purchased packs from CREDIT_PACK_CATALOG on COMPLETE ITNs
 *   - Record immutable VAT-ready receipts in /transactions/{txId}
 *   - Atomically credit +1 Tier 1 dossier credit for settled referrals
 *   - Atomically debit 1 credit per dossier fulfillment without negative balances
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by POST /api/billing/webhook, GET /api/billing/subscription,
 *   BillingEntitlementResolver, and dossierEntitlementMiddleware in server.ts.
 *
 * KEY ELEMENTS:
 *   - TenantCreditBalance, CreditLedgerEntry
 *   - TenantCreditLedger (getBalance, creditFromPackPurchase, creditReferralReward, debitForDossierFulfillment)
 *
 * DEPENDENCIES:
 *   - ./planCatalog.js (CREDIT_PACK_CATALOG, calculateVatBreakdownZar)
 *   - ./types.js (CreditPackId, isCreditPackId, PaymentTransactionRecord)
 *
 * DATA FLOW:
 *   Input: Verified PayFast credit-pack ITN, referral settlement, or dossier fulfillment request
 *   Output: Atomic Firestore writes across tenant_credits, tenant_credit_entries, and transactions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial atomic tenant credit ledger for prepaid dossier packs and referral credits.
 * ============================================================
 */

import { CREDIT_PACK_CATALOG, calculateVatBreakdownZar } from './planCatalog.js';
import {
  isCreditPackId,
  type CreditPackId,
  type PaymentTransactionRecord,
} from './types.js';

export interface TenantCreditBalance {
  tenantId: string;
  availableCredits: number;
  lifetimeCredited: number;
  lifetimeDebited: number;
  updatedAt: string;
}

export interface CreditLedgerEntry {
  id: string;
  tenantId: string;
  type: 'pack_purchase' | 'referral_reward' | 'dossier_debit' | 'admin_adjustment';
  delta: number;
  balanceAfter: number;
  referenceId: string;
  creditPackId?: CreditPackId;
  description: string;
  createdAt: string;
}

export interface CreditPackPurchaseInput {
  tenantId: string;
  creditPackId: CreditPackId;
  gatewayPaymentId: string;
  gatewayId?: string;
  status: 'COMPLETE' | 'CANCELLED' | 'FAILED';
  discountZar?: number;
  promoCode?: string;
  referralCode?: string;
  now?: Date;
}

export interface CreditPackPurchaseResult {
  success: boolean;
  alreadyProcessed: boolean;
  message?: string;
  balance?: TenantCreditBalance;
  entry?: CreditLedgerEntry;
  transaction?: PaymentTransactionRecord;
}

export interface DebitDossierCreditInput {
  tenantId: string;
  fulfillmentId: string;
  sg26?: string;
  profile?: string;
  now?: Date;
}

export interface DebitDossierCreditResult {
  debited: boolean;
  alreadyDebited: boolean;
  insufficientCredits?: boolean;
  availableCredits: number;
  entry?: CreditLedgerEntry;
}

export interface TenantCreditLedgerDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
      where?: (field: string, op: string, val: any) => any;
    };
    runTransaction: <T>(updateFunction: (transaction: any) => Promise<T>) => Promise<T>;
  };
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function buildTransactionDocId(gatewayPaymentId: string): string {
  return `tx_${sanitizeId(gatewayPaymentId)}`;
}

function buildInvoiceNumber(gatewayPaymentId: string, now: Date): string {
  const yyyymm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const suffix = gatewayPaymentId.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase() || '000001';
  return `CW-${yyyymm}-${suffix}`;
}

export class TenantCreditLedger {
  constructor(private readonly deps: TenantCreditLedgerDeps) {}

  async getBalance(tenantId: string): Promise<TenantCreditBalance> {
    const cleanTenantId = tenantId.trim();
    if (!cleanTenantId) {
      return {
        tenantId: '',
        availableCredits: 0,
        lifetimeCredited: 0,
        lifetimeDebited: 0,
        updatedAt: new Date(0).toISOString(),
      };
    }

    const snap = await this.deps.db.collection('tenant_credits').doc(cleanTenantId).get();
    if (!snap.exists) {
      return {
        tenantId: cleanTenantId,
        availableCredits: 0,
        lifetimeCredited: 0,
        lifetimeDebited: 0,
        updatedAt: new Date(0).toISOString(),
      };
    }

    const data = snap.data() || {};
    return {
      tenantId: cleanTenantId,
      availableCredits: Math.max(0, Number(data.availableCredits || 0)),
      lifetimeCredited: Math.max(0, Number(data.lifetimeCredited || 0)),
      lifetimeDebited: Math.max(0, Number(data.lifetimeDebited || 0)),
      updatedAt: String(data.updatedAt || new Date(0).toISOString()),
    };
  }

  /**
   * Atomically credits a purchased prepaid dossier pack and writes an immutable
   * VAT-ready receipt into /transactions. Idempotent on gatewayPaymentId.
   */
  async creditFromPackPurchase(input: CreditPackPurchaseInput): Promise<CreditPackPurchaseResult> {
    const tenantId = input.tenantId.trim();
    const gatewayPaymentId = input.gatewayPaymentId.trim();

    if (!tenantId) {
      return { success: false, alreadyProcessed: false, message: 'MISSING_TENANT_ID' };
    }
    if (!gatewayPaymentId) {
      return { success: false, alreadyProcessed: false, message: 'MISSING_GATEWAY_PAYMENT_ID' };
    }
    if (!isCreditPackId(input.creditPackId)) {
      return { success: false, alreadyProcessed: false, message: 'INVALID_CREDIT_PACK' };
    }
    if (input.status !== 'COMPLETE') {
      return { success: false, alreadyProcessed: false, message: 'PAYMENT_NOT_COMPLETE' };
    }

    const pack = CREDIT_PACK_CATALOG[input.creditPackId];
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const txDocId = buildTransactionDocId(gatewayPaymentId);
    const entryDocId = `credit_pack_${sanitizeId(gatewayPaymentId)}`;

    const txRef = this.deps.db.collection('transactions').doc(txDocId);
    const entryRef = this.deps.db.collection('tenant_credit_entries').doc(entryDocId);
    const balanceRef = this.deps.db.collection('tenant_credits').doc(tenantId);

    const safeDiscount =
      typeof input.discountZar === 'number' && Number.isFinite(input.discountZar) && input.discountZar > 0
        ? Math.min(pack.priceZar, Math.round(input.discountZar * 100) / 100)
        : 0;
    const authoritativeAmountZar = Math.max(0, Math.round((pack.priceZar - safeDiscount) * 100) / 100);
    const vat = calculateVatBreakdownZar(authoritativeAmountZar);

    return this.deps.db.runTransaction(async (transaction: any) => {
      const [existingTxSnap, existingEntrySnap, balanceSnap] = await Promise.all([
        transaction.get(txRef),
        transaction.get(entryRef),
        transaction.get(balanceRef),
      ]);

      if (existingTxSnap.exists || existingEntrySnap.exists) {
        const existingBal = balanceSnap.exists
          ? (balanceSnap.data() as TenantCreditBalance)
          : {
              tenantId,
              availableCredits: 0,
              lifetimeCredited: 0,
              lifetimeDebited: 0,
              updatedAt: nowIso,
            };
        return {
          success: true,
          alreadyProcessed: true,
          message: 'Credit pack transaction already processed',
          balance: existingBal,
          entry: existingEntrySnap.exists ? (existingEntrySnap.data() as CreditLedgerEntry) : undefined,
          transaction: existingTxSnap.exists ? (existingTxSnap.data() as PaymentTransactionRecord) : undefined,
        };
      }

      const prevBalance = balanceSnap.exists ? balanceSnap.data() : {};
      const nextAvailable = Math.max(0, Number(prevBalance?.availableCredits || 0)) + pack.credits;
      const nextLifetimeCredited = Math.max(0, Number(prevBalance?.lifetimeCredited || 0)) + pack.credits;
      const prevLifetimeDebited = Math.max(0, Number(prevBalance?.lifetimeDebited || 0));

      const nextBalance: TenantCreditBalance = {
        tenantId,
        availableCredits: nextAvailable,
        lifetimeCredited: nextLifetimeCredited,
        lifetimeDebited: prevLifetimeDebited,
        updatedAt: nowIso,
      };

      const entry: CreditLedgerEntry = {
        id: entryDocId,
        tenantId,
        type: 'pack_purchase',
        delta: pack.credits,
        balanceAfter: nextAvailable,
        referenceId: gatewayPaymentId,
        creditPackId: pack.id,
        description: `CapeWise ${pack.name} (${pack.credits} Tier 1 dossier credits)`,
        createdAt: nowIso,
      };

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
        transactionType: 'credit_pack',
        creditPackId: pack.id,
        creditsGranted: pack.credits,
        ...(safeDiscount > 0 ? { discountZar: safeDiscount } : {}),
        ...(input.promoCode ? { promoCode: input.promoCode } : {}),
        ...(input.referralCode ? { referralCode: input.referralCode } : {}),
        invoiceNumber: buildInvoiceNumber(gatewayPaymentId, now),
        description: `CapeWise ${pack.name} (${pack.credits} Dossier Credits)`,
        createdAt: nowIso,
      };

      transaction.set(txRef, txRecord);
      transaction.set(entryRef, entry);
      transaction.set(balanceRef, nextBalance, { merge: true });

      return {
        success: true,
        alreadyProcessed: false,
        balance: nextBalance,
        entry,
        transaction: txRecord,
      };
    });
  }

  /**
   * Atomically credits +1 free Tier 1 dossier credit to a referring workspace.
   * Idempotent on gatewayPaymentId.
   */
  async creditReferralReward(input: {
    referrerTenantId: string;
    referredTenantId?: string;
    referralCode: string;
    gatewayPaymentId: string;
    credits?: number;
    now?: Date;
  }): Promise<{
    success: boolean;
    alreadyProcessed: boolean;
    balance?: TenantCreditBalance;
    entry?: CreditLedgerEntry;
  }> {
    const referrerTenantId = input.referrerTenantId.trim();
    const gatewayPaymentId = input.gatewayPaymentId.trim();
    const credits = input.credits && input.credits > 0 ? Math.floor(input.credits) : 1;

    if (!referrerTenantId || !gatewayPaymentId) {
      return { success: false, alreadyProcessed: false };
    }

    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const entryDocId = `referral_reward_${sanitizeId(gatewayPaymentId)}`;
    const entryRef = this.deps.db.collection('tenant_credit_entries').doc(entryDocId);
    const balanceRef = this.deps.db.collection('tenant_credits').doc(referrerTenantId);

    return this.deps.db.runTransaction(async (transaction: any) => {
      const [existingEntrySnap, balanceSnap] = await Promise.all([
        transaction.get(entryRef),
        transaction.get(balanceRef),
      ]);

      if (existingEntrySnap.exists) {
        return {
          success: true,
          alreadyProcessed: true,
          balance: balanceSnap.exists ? (balanceSnap.data() as TenantCreditBalance) : undefined,
          entry: existingEntrySnap.data() as CreditLedgerEntry,
        };
      }

      const prevBalance = balanceSnap.exists ? balanceSnap.data() : {};
      const nextAvailable = Math.max(0, Number(prevBalance?.availableCredits || 0)) + credits;
      const nextLifetimeCredited = Math.max(0, Number(prevBalance?.lifetimeCredited || 0)) + credits;
      const prevLifetimeDebited = Math.max(0, Number(prevBalance?.lifetimeDebited || 0));

      const nextBalance: TenantCreditBalance = {
        tenantId: referrerTenantId,
        availableCredits: nextAvailable,
        lifetimeCredited: nextLifetimeCredited,
        lifetimeDebited: prevLifetimeDebited,
        updatedAt: nowIso,
      };

      const entry: CreditLedgerEntry = {
        id: entryDocId,
        tenantId: referrerTenantId,
        type: 'referral_reward',
        delta: credits,
        balanceAfter: nextAvailable,
        referenceId: gatewayPaymentId,
        description: `Referral reward (${input.referralCode}): +${credits} free Tier 1 dossier credit`,
        createdAt: nowIso,
      };

      transaction.set(entryRef, entry);
      transaction.set(balanceRef, nextBalance, { merge: true });

      return {
        success: true,
        alreadyProcessed: false,
        balance: nextBalance,
        entry,
      };
    });
  }

  /**
   * Atomically debits 1 credit on dossier fulfillment. Prevents negative balances
   * and guarantees idempotency on fulfillmentId.
   */
  async debitForDossierFulfillment(input: DebitDossierCreditInput): Promise<DebitDossierCreditResult> {
    const tenantId = input.tenantId.trim();
    const fulfillmentId = input.fulfillmentId.trim();
    if (!tenantId || !fulfillmentId) {
      return { debited: false, alreadyDebited: false, insufficientCredits: true, availableCredits: 0 };
    }

    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const entryDocId = `debit_${sanitizeId(fulfillmentId)}`;
    const entryRef = this.deps.db.collection('tenant_credit_entries').doc(entryDocId);
    const balanceRef = this.deps.db.collection('tenant_credits').doc(tenantId);

    return this.deps.db.runTransaction(async (transaction: any) => {
      const [existingEntrySnap, balanceSnap] = await Promise.all([
        transaction.get(entryRef),
        transaction.get(balanceRef),
      ]);

      const currentData = balanceSnap.exists ? balanceSnap.data() : {};
      const currentAvailable = Math.max(0, Number(currentData?.availableCredits || 0));

      if (existingEntrySnap.exists) {
        return {
          debited: true,
          alreadyDebited: true,
          availableCredits: currentAvailable,
          entry: existingEntrySnap.data() as CreditLedgerEntry,
        };
      }

      if (currentAvailable < 1) {
        return {
          debited: false,
          alreadyDebited: false,
          insufficientCredits: true,
          availableCredits: currentAvailable,
        };
      }

      const nextAvailable = currentAvailable - 1;
      const nextLifetimeDebited = Math.max(0, Number(currentData?.lifetimeDebited || 0)) + 1;
      const prevLifetimeCredited = Math.max(0, Number(currentData?.lifetimeCredited || 0));

      const nextBalance: TenantCreditBalance = {
        tenantId,
        availableCredits: nextAvailable,
        lifetimeCredited: prevLifetimeCredited,
        lifetimeDebited: nextLifetimeDebited,
        updatedAt: nowIso,
      };

      const entry: CreditLedgerEntry = {
        id: entryDocId,
        tenantId,
        type: 'dossier_debit',
        delta: -1,
        balanceAfter: nextAvailable,
        referenceId: fulfillmentId,
        description: input.sg26
          ? `Dossier export debit for parcel ${input.sg26}`
          : 'Dossier export credit debit',
        createdAt: nowIso,
      };

      transaction.set(entryRef, entry);
      transaction.set(balanceRef, nextBalance, { merge: true });

      return {
        debited: true,
        alreadyDebited: false,
        availableCredits: nextAvailable,
        entry,
      };
    });
  }
}
