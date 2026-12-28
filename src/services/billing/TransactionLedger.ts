/**
 * ============================================================
 * FILE: src/services/billing/TransactionLedger.ts
 * PURPOSE:
 *   Append-only transactional receipt ledger for billing webhooks (PBI-004).
 *
 * RESPONSIBILITIES:
 *   - Enforce canonical receipt statuses ('succeeded' | 'failed' | 'pending')
 *   - Require non-empty gatewayPaymentId and gatewayId on every ledger write
 *   - Compute South African 15% VAT breakdown (subtotalZar, vatZar) and invoiceNumber
 *   - Deduplicate atomically by deterministic doc ID inside a Firestore transaction
 *
 * ARCHITECTURE ROLE:
 *   Domain ledger service shared by SubscriptionWebhookProcessor,
 *   PaymentGatewayService, and server billing routes.
 *
 * KEY ELEMENTS:
 *   - VALID_TRANSACTION_STATUSES
 *   - buildTransactionDocId, buildInvoiceNumber, normalizeCanonicalTransactionRecord
 *   - TransactionLedger (recordTransaction, recordTransactionInTransaction, getTransaction, listByTenant)
 *
 * DEPENDENCIES:
 *   - ./planCatalog.js (calculateVatBreakdownZar)
 *   - ./types.js (PaymentTransactionRecord)
 *
 * DATA FLOW:
 *   Input: PaymentTransactionRecord payload from verified payment settlement
 *   Output: Immutable canonical VAT-ready document in /transactions/{txId}
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Enforced canonical statuses, required gatewayId, VAT fields,
 *     and atomic Firestore transaction deduplication on deterministic doc IDs.
 * ============================================================
 */

import { calculateVatBreakdownZar } from './planCatalog.js';
import type { PaymentTransactionRecord } from './types.js';

export const VALID_TRANSACTION_STATUSES = ['succeeded', 'failed', 'pending'] as const;
export type CanonicalTransactionStatus = (typeof VALID_TRANSACTION_STATUSES)[number];

export function isCanonicalTransactionStatus(val: unknown): val is CanonicalTransactionStatus {
  return typeof val === 'string' && (VALID_TRANSACTION_STATUSES as readonly string[]).includes(val);
}

export function buildTransactionDocId(gatewayPaymentId: string): string {
  const trimmed = String(gatewayPaymentId || '').trim();
  if (!trimmed) {
    throw new Error('MISSING_GATEWAY_PAYMENT_ID');
  }
  const sanitized = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `tx_${sanitized}`;
}

export function buildInvoiceNumber(gatewayPaymentId: string, now: Date = new Date()): string {
  const yyyymm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const suffix = String(gatewayPaymentId || '').replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase() || '000001';
  return `CW-${yyyymm}-${suffix}`;
}

/**
 * Validate and normalize a PaymentTransactionRecord before committing to /transactions.
 * Enforces canonical status, non-empty gatewayPaymentId & gatewayId, deterministic doc ID,
 * and South African 15% VAT breakdown fields without emitting undefined keys.
 */
export function normalizeCanonicalTransactionRecord(
  tx: PaymentTransactionRecord,
  now: Date = new Date()
): PaymentTransactionRecord {
  const gatewayPaymentId = String(tx?.gatewayPaymentId || '').trim();
  if (!gatewayPaymentId) {
    throw new Error('MISSING_GATEWAY_PAYMENT_ID');
  }

  const gatewayId = String(tx?.gatewayId || '').trim();
  if (!gatewayId) {
    throw new Error('MISSING_GATEWAY_ID');
  }

  if (!isCanonicalTransactionStatus(tx?.status)) {
    throw new Error(`INVALID_TRANSACTION_STATUS:${String(tx?.status ?? '')}`);
  }

  const tenantId = String(tx?.tenantId || '').trim() || 'public';
  const amountZar = Number.isFinite(tx.amountZar) && tx.amountZar >= 0
    ? Math.round(tx.amountZar * 100) / 100
    : 0;
  const vat = calculateVatBreakdownZar(amountZar);
  const subtotalZar = typeof tx.subtotalZar === 'number' && Number.isFinite(tx.subtotalZar)
    ? tx.subtotalZar
    : vat.subtotalZar;
  const vatZar = typeof tx.vatZar === 'number' && Number.isFinite(tx.vatZar)
    ? tx.vatZar
    : vat.vatZar;
  const invoiceNumber = typeof tx.invoiceNumber === 'string' && tx.invoiceNumber.trim()
    ? tx.invoiceNumber.trim()
    : buildInvoiceNumber(gatewayPaymentId, now);
  const createdAt = typeof tx.createdAt === 'string' && tx.createdAt.trim()
    ? tx.createdAt.trim()
    : now.toISOString();

  const canonical: PaymentTransactionRecord = {
    id: buildTransactionDocId(gatewayPaymentId),
    gatewayPaymentId,
    tenantId,
    amountZar,
    subtotalZar,
    vatZar,
    currency: 'ZAR',
    status: tx.status,
    gatewayId,
    invoiceNumber,
    createdAt,
    ...(tx.planId ? { planId: tx.planId } : {}),
    ...(tx.description ? { description: tx.description } : {}),
  };

  return canonical;
}

export interface LedgerDocSnapshot {
  exists: boolean;
  data: () => unknown;
}

export interface LedgerDocRef {
  get: () => Promise<LedgerDocSnapshot>;
  set: (data: PaymentTransactionRecord) => Promise<unknown> | unknown;
  create?: (data: PaymentTransactionRecord) => Promise<unknown>;
}

export interface LedgerQuery {
  limit: (n: number) => {
    get: () => Promise<{ empty: boolean; docs: Array<{ data: () => unknown }> }>;
  };
}

export interface LedgerTransaction {
  get: (ref: LedgerDocRef) => Promise<LedgerDocSnapshot>;
  set: (ref: LedgerDocRef, data: PaymentTransactionRecord) => Promise<unknown> | unknown;
}

export interface TransactionLedgerDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => LedgerDocRef;
      where: (field: string, op: string, val: unknown) => LedgerQuery;
    };
    runTransaction?: <T>(updateFunction: (transaction: LedgerTransaction) => Promise<T>) => Promise<T>;
  };
}

export class TransactionLedger {
  private collectionName = 'transactions';

  constructor(private deps: TransactionLedgerDeps) {}

  /**
   * Atomically write a canonical VAT-ready transaction receipt inside an existing
   * Firestore transaction. Caller must respect Firestore's read-before-write rule.
   */
  async recordTransactionInTransaction(
    transaction: LedgerTransaction,
    tx: PaymentTransactionRecord,
    now: Date = new Date()
  ): Promise<{ stored: boolean; alreadyProcessed: boolean; record: PaymentTransactionRecord }> {
    const canonical = normalizeCanonicalTransactionRecord(tx, now);
    const docRef = this.deps.db.collection(this.collectionName).doc(canonical.id);
    const existingSnap = await transaction.get(docRef);
    if (existingSnap.exists) {
      return {
        stored: false,
        alreadyProcessed: true,
        record: existingSnap.data() as PaymentTransactionRecord,
      };
    }

    await transaction.set(docRef, canonical);
    return { stored: true, alreadyProcessed: false, record: canonical };
  }

  async recordTransaction(
    tx: PaymentTransactionRecord
  ): Promise<{ stored: boolean; alreadyProcessed: boolean; record?: PaymentTransactionRecord }> {
    const canonical = normalizeCanonicalTransactionRecord(tx);
    const docRef = this.deps.db.collection(this.collectionName).doc(canonical.id);

    if (typeof this.deps.db.runTransaction === 'function') {
      return this.deps.db.runTransaction(async (transaction) => {
        const existingSnap = await transaction.get(docRef);
        if (existingSnap.exists) {
          return {
            stored: false,
            alreadyProcessed: true,
            record: existingSnap.data() as PaymentTransactionRecord,
          };
        }

        await transaction.set(docRef, canonical);
        return { stored: true, alreadyProcessed: false, record: canonical };
      });
    }

    // Fallback for lightweight non-transactional test doubles lacking runTransaction:
    // use atomic docRef.create() when available, otherwise deterministic docRef lookup.
    if (typeof docRef.create === 'function') {
      try {
        await docRef.create(canonical);
        return { stored: true, alreadyProcessed: false, record: canonical };
      } catch (err: unknown) {
        const e = err as { code?: unknown; message?: unknown };
        if (e?.code === 6 || e?.code === 'already-exists' || /already exists/i.test(String(e?.message || ''))) {
          return { stored: false, alreadyProcessed: true };
        }
        throw err;
      }
    }

    const existingSnap = await docRef.get();
    if (existingSnap.exists) {
      return {
        stored: false,
        alreadyProcessed: true,
        record: existingSnap.data() as PaymentTransactionRecord,
      };
    }

    await docRef.set(canonical);
    return { stored: true, alreadyProcessed: false, record: canonical };
  }

  async getTransaction(gatewayPaymentId: string): Promise<PaymentTransactionRecord | null> {
    const trimmed = String(gatewayPaymentId || '').trim();
    if (!trimmed) {
      return null;
    }

    const docRef = this.deps.db.collection(this.collectionName).doc(buildTransactionDocId(trimmed));
    if (typeof docRef.get === 'function') {
      const snap = await docRef.get();
      if (snap.exists) {
        return snap.data() as PaymentTransactionRecord;
      }
    }

    const querySnap = await this.deps.db
      .collection(this.collectionName)
      .where('gatewayPaymentId', '==', trimmed)
      .limit(1)
      .get();

    if (querySnap.empty || querySnap.docs.length === 0) {
      return null;
    }

    return querySnap.docs[0].data() as PaymentTransactionRecord;
  }

  async listByTenant(tenantId: string, limitCount = 50): Promise<PaymentTransactionRecord[]> {
    const querySnap = await this.deps.db
      .collection(this.collectionName)
      .where('tenantId', '==', tenantId)
      .limit(limitCount)
      .get();

    return querySnap.docs.map((d) => d.data() as PaymentTransactionRecord);
  }
}
