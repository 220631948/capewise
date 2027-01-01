/**
 * ============================================================
 * FILE: src/services/billing/CreditBalanceStore.ts
 * PURPOSE:
 *   Atomic Firestore credit balance repository and append-only usage ledger
 *   for CapeWise prepaid dossier credit packs.
 *
 * RESPONSIBILITIES:
 *   - Maintain tenant-scoped prepaid dossier credit balances at /credit_balances/{tenantId}
 *   - Append immutable ledger events at /usage_ledger/{eventId} aligned with docs/COMMERCIAL_MODEL.md:
 *     ENTITLEMENT_GRANTED, USAGE_RESERVED, USAGE_CONSUMED, USAGE_REVERSED
 *   - Process verified PayFast credit-pack ITNs idempotently (keyed on gatewayPaymentId)
 *     and write VAT-ready receipts to /transactions/{txId} in the same Firestore transaction
 *   - Reserve, consume, and reverse credits atomically inside Firestore transactions so
 *     concurrent requests cannot over-consume and failed dossier jobs automatically refund credits
 *   - Enforce strict cross-tenant isolation across all credit operations
 *
 * ARCHITECTURE ROLE:
 *   Domain persistence service shared by webhook processing, entitlement resolution,
 *   billing summary routes, and dossier generation metering.
 *
 * KEY ELEMENTS:
 *   - CreditBalanceRecord, UsageLedgerEvent, UsageLedgerEventType
 *   - CreditBalanceStore (getBalance, grantCreditsFromPayment, reserveCredit, consumeReservation, reverseReservation, listUsageEvents)
 *
 * DEPENDENCIES:
 *   - ./planCatalog.js (CREDIT_PACK_CATALOG, calculateVatBreakdownZar, isCreditPackId)
 *   - ./types.js (CreditPackId, PaymentTransactionRecord)
 *
 * DATA FLOW:
 *   Input: Verified PayFast credit-pack ITN or tenant-scoped dossier reservation operation
 *   Output: Atomic Firestore updates across /credit_balances, /usage_ledger, and /transactions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial atomic credit balance store and append-only usage ledger.
 * ============================================================
 */

import {
  CREDIT_PACK_CATALOG,
  calculateVatBreakdownZar,
  isCreditPackId,
} from './planCatalog.js';
import type { CreditPackId, PaymentTransactionRecord } from './types.js';

export type UsageLedgerEventType =
  | 'ENTITLEMENT_GRANTED'
  | 'USAGE_RESERVED'
  | 'USAGE_CONSUMED'
  | 'USAGE_REVERSED';

export interface CreditBalanceRecord {
  tenantId: string;
  balance: number;
  reserved: number;
  lifetimeGranted: number;
  lifetimeConsumed: number;
  updatedAt: string | null;
}

export interface UsageLedgerEvent {
  id: string;
  tenantId: string;
  eventType: UsageLedgerEventType;
  units: number;
  actorId: string;
  correlationId: string;
  relatedOperationId: string;
  effectiveAt: string;
  createdAt: string;
  creditPackId?: CreditPackId;
  gatewayPaymentId?: string;
  reason?: string;
}

export interface GrantCreditsFromPaymentInput {
  tenantId: string;
  packId: unknown;
  gatewayPaymentId: string;
  gatewayId: string;
  status: 'COMPLETE' | 'CANCELLED' | 'FAILED';
  amountZar: number;
  actorId?: string;
  correlationId?: string;
  now?: Date;
}

export interface GrantCreditsFromPaymentResult {
  success: boolean;
  alreadyProcessed: boolean;
  message?: string;
  creditsGranted?: number;
  creditBalance?: CreditBalanceRecord;
  transaction?: PaymentTransactionRecord;
  ledgerEvent?: UsageLedgerEvent;
}

export interface ReserveCreditInput {
  tenantId: string;
  operationId: string;
  units?: number;
  actorId?: string;
  correlationId?: string;
  now?: Date;
}

export interface ReserveCreditResult {
  reserved: boolean;
  alreadyReserved?: boolean;
  remainingBalance: number;
  reservedTotal: number;
  operationId: string;
  reason?: 'INSUFFICIENT_CREDITS' | 'INVALID_TENANT' | 'INVALID_OPERATION' | 'CROSS_TENANT_DENIED';
  ledgerEvent?: UsageLedgerEvent;
}

export interface ConsumeReservationInput {
  tenantId: string;
  operationId: string;
  actorId?: string;
  correlationId?: string;
  now?: Date;
}

export interface ConsumeReservationResult {
  consumed: boolean;
  alreadyConsumed?: boolean;
  remainingBalance: number;
  reservedTotal: number;
  reason?: 'RESERVATION_NOT_FOUND' | 'ALREADY_REVERSED' | 'CROSS_TENANT_DENIED';
  ledgerEvent?: UsageLedgerEvent;
}

export interface ReverseReservationInput {
  tenantId: string;
  operationId: string;
  reason: string;
  actorId?: string;
  correlationId?: string;
  now?: Date;
}

export interface ReverseReservationResult {
  reversed: boolean;
  alreadyReversed?: boolean;
  remainingBalance: number;
  reservedTotal: number;
  reason?: 'RESERVATION_NOT_FOUND' | 'ALREADY_CONSUMED' | 'CROSS_TENANT_DENIED';
  ledgerEvent?: UsageLedgerEvent;
}

export interface CreditBalanceStoreDeps {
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

function defaultBalanceRecord(tenantId: string): CreditBalanceRecord {
  return {
    tenantId,
    balance: 0,
    reserved: 0,
    lifetimeGranted: 0,
    lifetimeConsumed: 0,
    updatedAt: null,
  };
}

export class CreditBalanceStore {
  private readonly balancesCollection = 'credit_balances';
  private readonly ledgerCollection = 'usage_ledger';
  private readonly transactionsCollection = 'transactions';

  constructor(private readonly deps: CreditBalanceStoreDeps) {}

  async getBalance(tenantId: string): Promise<CreditBalanceRecord> {
    const cleanTenantId = tenantId.trim();
    if (!cleanTenantId) {
      return defaultBalanceRecord('');
    }
    const docRef = this.deps.db.collection(this.balancesCollection).doc(cleanTenantId);
    const snap = await docRef.get();
    if (!snap.exists) {
      return defaultBalanceRecord(cleanTenantId);
    }
    const data = snap.data() as Partial<CreditBalanceRecord>;
    return {
      tenantId: cleanTenantId,
      balance: Math.max(0, Number(data.balance ?? 0)),
      reserved: Math.max(0, Number(data.reserved ?? 0)),
      lifetimeGranted: Math.max(0, Number(data.lifetimeGranted ?? 0)),
      lifetimeConsumed: Math.max(0, Number(data.lifetimeConsumed ?? 0)),
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
    };
  }

  /**
   * Atomically grant prepaid dossier credits from a verified PayFast ITN.
   * Deduplicates by deterministic /transactions/tx_{gatewayPaymentId}.
   */
  async grantCreditsFromPayment(
    input: GrantCreditsFromPaymentInput
  ): Promise<GrantCreditsFromPaymentResult> {
    const tenantId = input.tenantId.trim();
    const gatewayPaymentId = input.gatewayPaymentId.trim();

    if (!tenantId) {
      return { success: false, alreadyProcessed: false, message: 'MISSING_TENANT_ID' };
    }
    if (!gatewayPaymentId) {
      return { success: false, alreadyProcessed: false, message: 'MISSING_GATEWAY_PAYMENT_ID' };
    }
    if (!isCreditPackId(input.packId)) {
      return { success: false, alreadyProcessed: false, message: 'INVALID_CREDIT_PACK' };
    }
    if (input.status !== 'COMPLETE') {
      return { success: false, alreadyProcessed: false, message: 'PAYMENT_NOT_COMPLETE' };
    }

    const pack = CREDIT_PACK_CATALOG[input.packId];
    if (
      typeof input.amountZar !== 'number' ||
      !Number.isFinite(input.amountZar) ||
      input.amountZar <= 0 ||
      input.amountZar + 0.01 < pack.priceZar
    ) {
      return { success: false, alreadyProcessed: false, message: 'AMOUNT_MISMATCH' };
    }
    const now = input.now ?? new Date();
    const nowIso = now.toISOString();
    const txDocId = buildTransactionDocId(gatewayPaymentId);
    const ledgerDocId = `grant_${sanitizeId(gatewayPaymentId)}`;

    const txRef = this.deps.db.collection(this.transactionsCollection).doc(txDocId);
    const balanceRef = this.deps.db.collection(this.balancesCollection).doc(tenantId);
    const ledgerRef = this.deps.db.collection(this.ledgerCollection).doc(ledgerDocId);

    return this.deps.db.runTransaction(async (transaction: any) => {
      const [existingTxSnap, balanceSnap] = await Promise.all([
        transaction.get(txRef),
        transaction.get(balanceRef),
      ]);

      const existingBalance = balanceSnap.exists
        ? (balanceSnap.data() as Partial<CreditBalanceRecord>)
        : defaultBalanceRecord(tenantId);

      if (existingTxSnap.exists) {
        const existingTx = existingTxSnap.data() as PaymentTransactionRecord;
        return {
          success: true,
          alreadyProcessed: true,
          message: 'Transaction already processed',
          creditsGranted: 0,
          creditBalance: {
            tenantId,
            balance: Math.max(0, Number(existingBalance.balance ?? 0)),
            reserved: Math.max(0, Number(existingBalance.reserved ?? 0)),
            lifetimeGranted: Math.max(0, Number(existingBalance.lifetimeGranted ?? 0)),
            lifetimeConsumed: Math.max(0, Number(existingBalance.lifetimeConsumed ?? 0)),
            updatedAt: typeof existingBalance.updatedAt === 'string' ? existingBalance.updatedAt : null,
          },
          transaction: existingTx,
        };
      }

      const vat = calculateVatBreakdownZar(pack.priceZar);
      const txRecord: PaymentTransactionRecord = {
        id: txDocId,
        gatewayPaymentId,
        tenantId,
        amountZar: pack.priceZar,
        subtotalZar: vat.subtotalZar,
        vatZar: vat.vatZar,
        currency: 'ZAR',
        status: 'succeeded',
        gatewayId: input.gatewayId || 'payfast',
        creditPackId: pack.id,
        creditsGranted: pack.credits,
        invoiceNumber: buildInvoiceNumber(gatewayPaymentId, now),
        description: `CapeWise ${pack.name} (${pack.credits} Dossier Credits)`,
        createdAt: nowIso,
      };

      const nextBalance: CreditBalanceRecord = {
        tenantId,
        balance: Math.max(0, Number(existingBalance.balance ?? 0)) + pack.credits,
        reserved: Math.max(0, Number(existingBalance.reserved ?? 0)),
        lifetimeGranted: Math.max(0, Number(existingBalance.lifetimeGranted ?? 0)) + pack.credits,
        lifetimeConsumed: Math.max(0, Number(existingBalance.lifetimeConsumed ?? 0)),
        updatedAt: nowIso,
      };

      const ledgerEvent: UsageLedgerEvent = {
        id: ledgerDocId,
        tenantId,
        eventType: 'ENTITLEMENT_GRANTED',
        units: pack.credits,
        actorId: input.actorId || 'payfast_webhook',
        correlationId: input.correlationId || gatewayPaymentId,
        relatedOperationId: txDocId,
        creditPackId: pack.id,
        gatewayPaymentId,
        effectiveAt: nowIso,
        createdAt: nowIso,
      };

      transaction.set(txRef, txRecord);
      transaction.set(balanceRef, nextBalance, { merge: true });
      transaction.set(ledgerRef, ledgerEvent);

      return {
        success: true,
        alreadyProcessed: false,
        creditsGranted: pack.credits,
        creditBalance: nextBalance,
        transaction: txRecord,
        ledgerEvent,
      };
    });
  }

  /**
   * Atomically reserve credit units before executing a cost-bearing dossier job.
   */
  async reserveCredit(input: ReserveCreditInput): Promise<ReserveCreditResult> {
    const tenantId = input.tenantId.trim();
    const operationId = input.operationId.trim();
    const units = Math.max(1, Math.floor(input.units ?? 1));

    if (!tenantId) {
      return {
        reserved: false,
        remainingBalance: 0,
        reservedTotal: 0,
        operationId,
        reason: 'INVALID_TENANT',
      };
    }
    if (!operationId) {
      return {
        reserved: false,
        remainingBalance: 0,
        reservedTotal: 0,
        operationId,
        reason: 'INVALID_OPERATION',
      };
    }

    const nowIso = (input.now ?? new Date()).toISOString();
    const ledgerDocId = `res_${sanitizeId(operationId)}`;
    const balanceRef = this.deps.db.collection(this.balancesCollection).doc(tenantId);
    const ledgerRef = this.deps.db.collection(this.ledgerCollection).doc(ledgerDocId);

    return this.deps.db.runTransaction(async (transaction: any) => {
      const [balanceSnap, existingResSnap] = await Promise.all([
        transaction.get(balanceRef),
        transaction.get(ledgerRef),
      ]);

      const current = balanceSnap.exists
        ? (balanceSnap.data() as Partial<CreditBalanceRecord>)
        : defaultBalanceRecord(tenantId);
      const currentBalance = Math.max(0, Number(current.balance ?? 0));
      const currentReserved = Math.max(0, Number(current.reserved ?? 0));

      if (existingResSnap.exists) {
        const existingEvent = existingResSnap.data() as UsageLedgerEvent;
        if (existingEvent.tenantId !== tenantId) {
          return {
            reserved: false,
            remainingBalance: currentBalance,
            reservedTotal: currentReserved,
            operationId,
            reason: 'CROSS_TENANT_DENIED',
          };
        }
        return {
          reserved: true,
          alreadyReserved: true,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          operationId,
          ledgerEvent: existingEvent,
        };
      }

      if (currentBalance < units) {
        return {
          reserved: false,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          operationId,
          reason: 'INSUFFICIENT_CREDITS',
        };
      }

      const nextBalance = currentBalance - units;
      const nextReserved = currentReserved + units;

      const ledgerEvent: UsageLedgerEvent = {
        id: ledgerDocId,
        tenantId,
        eventType: 'USAGE_RESERVED',
        units,
        actorId: input.actorId || 'system',
        correlationId: input.correlationId || operationId,
        relatedOperationId: operationId,
        effectiveAt: nowIso,
        createdAt: nowIso,
      };

      transaction.set(
        balanceRef,
        {
          tenantId,
          balance: nextBalance,
          reserved: nextReserved,
          lifetimeGranted: Math.max(0, Number(current.lifetimeGranted ?? 0)),
          lifetimeConsumed: Math.max(0, Number(current.lifetimeConsumed ?? 0)),
          updatedAt: nowIso,
        },
        { merge: true }
      );
      transaction.set(ledgerRef, ledgerEvent);

      return {
        reserved: true,
        alreadyReserved: false,
        remainingBalance: nextBalance,
        reservedTotal: nextReserved,
        operationId,
        ledgerEvent,
      };
    });
  }

  /**
   * Atomically finalize a reserved credit once dossier generation succeeds.
   */
  async consumeReservation(input: ConsumeReservationInput): Promise<ConsumeReservationResult> {
    const tenantId = input.tenantId.trim();
    const operationId = input.operationId.trim();
    const nowIso = (input.now ?? new Date()).toISOString();

    const safeOp = sanitizeId(operationId);
    const resRef = this.deps.db.collection(this.ledgerCollection).doc(`res_${safeOp}`);
    const conRef = this.deps.db.collection(this.ledgerCollection).doc(`con_${safeOp}`);
    const revRef = this.deps.db.collection(this.ledgerCollection).doc(`rev_${safeOp}`);
    const balanceRef = this.deps.db.collection(this.balancesCollection).doc(tenantId);

    return this.deps.db.runTransaction(async (transaction: any) => {
      const [resSnap, conSnap, revSnap, balanceSnap] = await Promise.all([
        transaction.get(resRef),
        transaction.get(conRef),
        transaction.get(revRef),
        transaction.get(balanceRef),
      ]);

      const current = balanceSnap.exists
        ? (balanceSnap.data() as Partial<CreditBalanceRecord>)
        : defaultBalanceRecord(tenantId);
      const currentBalance = Math.max(0, Number(current.balance ?? 0));
      const currentReserved = Math.max(0, Number(current.reserved ?? 0));

      if (!resSnap.exists) {
        return {
          consumed: false,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          reason: 'RESERVATION_NOT_FOUND',
        };
      }

      const resEvent = resSnap.data() as UsageLedgerEvent;
      if (resEvent.tenantId !== tenantId) {
        return {
          consumed: false,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          reason: 'CROSS_TENANT_DENIED',
        };
      }

      if (conSnap.exists) {
        return {
          consumed: true,
          alreadyConsumed: true,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          ledgerEvent: conSnap.data() as UsageLedgerEvent,
        };
      }

      if (revSnap.exists) {
        return {
          consumed: false,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          reason: 'ALREADY_REVERSED',
        };
      }

      const units = Math.max(1, Number(resEvent.units || 1));
      const nextReserved = Math.max(0, currentReserved - units);
      const nextLifetimeConsumed = Math.max(0, Number(current.lifetimeConsumed ?? 0)) + units;

      const ledgerEvent: UsageLedgerEvent = {
        id: `con_${safeOp}`,
        tenantId,
        eventType: 'USAGE_CONSUMED',
        units,
        actorId: input.actorId || resEvent.actorId || 'system',
        correlationId: input.correlationId || resEvent.correlationId || operationId,
        relatedOperationId: operationId,
        effectiveAt: nowIso,
        createdAt: nowIso,
      };

      transaction.set(
        balanceRef,
        {
          tenantId,
          balance: currentBalance,
          reserved: nextReserved,
          lifetimeGranted: Math.max(0, Number(current.lifetimeGranted ?? 0)),
          lifetimeConsumed: nextLifetimeConsumed,
          updatedAt: nowIso,
        },
        { merge: true }
      );
      transaction.set(conRef, ledgerEvent);

      return {
        consumed: true,
        alreadyConsumed: false,
        remainingBalance: currentBalance,
        reservedTotal: nextReserved,
        ledgerEvent,
      };
    });
  }

  /**
   * Atomically reverse a reserved credit when dossier generation fails.
   */
  async reverseReservation(input: ReverseReservationInput): Promise<ReverseReservationResult> {
    const tenantId = input.tenantId.trim();
    const operationId = input.operationId.trim();
    const nowIso = (input.now ?? new Date()).toISOString();

    const safeOp = sanitizeId(operationId);
    const resRef = this.deps.db.collection(this.ledgerCollection).doc(`res_${safeOp}`);
    const conRef = this.deps.db.collection(this.ledgerCollection).doc(`con_${safeOp}`);
    const revRef = this.deps.db.collection(this.ledgerCollection).doc(`rev_${safeOp}`);
    const balanceRef = this.deps.db.collection(this.balancesCollection).doc(tenantId);

    return this.deps.db.runTransaction(async (transaction: any) => {
      const [resSnap, conSnap, revSnap, balanceSnap] = await Promise.all([
        transaction.get(resRef),
        transaction.get(conRef),
        transaction.get(revRef),
        transaction.get(balanceRef),
      ]);

      const current = balanceSnap.exists
        ? (balanceSnap.data() as Partial<CreditBalanceRecord>)
        : defaultBalanceRecord(tenantId);
      const currentBalance = Math.max(0, Number(current.balance ?? 0));
      const currentReserved = Math.max(0, Number(current.reserved ?? 0));

      if (!resSnap.exists) {
        return {
          reversed: false,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          reason: 'RESERVATION_NOT_FOUND',
        };
      }

      const resEvent = resSnap.data() as UsageLedgerEvent;
      if (resEvent.tenantId !== tenantId) {
        return {
          reversed: false,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          reason: 'CROSS_TENANT_DENIED',
        };
      }

      if (revSnap.exists) {
        return {
          reversed: true,
          alreadyReversed: true,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          ledgerEvent: revSnap.data() as UsageLedgerEvent,
        };
      }

      if (conSnap.exists) {
        return {
          reversed: false,
          remainingBalance: currentBalance,
          reservedTotal: currentReserved,
          reason: 'ALREADY_CONSUMED',
        };
      }

      const units = Math.max(1, Number(resEvent.units || 1));
      const nextBalance = currentBalance + units;
      const nextReserved = Math.max(0, currentReserved - units);

      const ledgerEvent: UsageLedgerEvent = {
        id: `rev_${safeOp}`,
        tenantId,
        eventType: 'USAGE_REVERSED',
        units,
        actorId: input.actorId || resEvent.actorId || 'system',
        correlationId: input.correlationId || resEvent.correlationId || operationId,
        relatedOperationId: operationId,
        reason: input.reason || 'OPERATION_FAILED',
        effectiveAt: nowIso,
        createdAt: nowIso,
      };

      transaction.set(
        balanceRef,
        {
          tenantId,
          balance: nextBalance,
          reserved: nextReserved,
          lifetimeGranted: Math.max(0, Number(current.lifetimeGranted ?? 0)),
          lifetimeConsumed: Math.max(0, Number(current.lifetimeConsumed ?? 0)),
          updatedAt: nowIso,
        },
        { merge: true }
      );
      transaction.set(revRef, ledgerEvent);

      return {
        reversed: true,
        alreadyReversed: false,
        remainingBalance: nextBalance,
        reservedTotal: nextReserved,
        ledgerEvent,
      };
    });
  }

  async listUsageEvents(tenantId: string, limitCount = 50): Promise<UsageLedgerEvent[]> {
    const cleanTenantId = tenantId.trim();
    if (!cleanTenantId) return [];
    const col = this.deps.db.collection(this.ledgerCollection);
    if (typeof col.where !== 'function') return [];
    const querySnap = await col.where('tenantId', '==', cleanTenantId).limit(limitCount).get();
    return querySnap.docs
      .map((d: any) => d.data() as UsageLedgerEvent)
      .sort((a: UsageLedgerEvent, b: UsageLedgerEvent) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      );
  }
}
