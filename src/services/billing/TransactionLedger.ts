/**
 * ============================================================
 * FILE: src/services/billing/TransactionLedger.ts
 * PURPOSE:
 *   Append-only transactional receipt ledger for billing webhooks (PBI-004).
 *
 * INVARIANTS:
 *   - Collection: /transactions/tx_{sanitizedGatewayPaymentId}
 *   - Idempotency: Atomic Firestore transaction on deterministic doc ID ensures
 *     zero double-crediting and prevents concurrent overwrites of immutable receipts.
 *   - Canonical schema: enforces status ('succeeded' | 'failed' | 'pending'),
 *     required gatewayId/gatewayPaymentId, ZAR VAT breakdown, and invoiceNumber.
 *   - Documents are immutable.
 * ============================================================
 */

import { calculateVatBreakdownZar } from './planCatalog.js';
import { isTransactionStatus, type PaymentTransactionRecord } from './types.js';

export interface TransactionLedgerDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
      where?: (field: string, op: string, val: any) => any;
    };
    runTransaction?: <T>(updateFunction: (transaction: any) => Promise<T>) => Promise<T>;
  };
}

export function buildTransactionDocId(gatewayPaymentId: string): string {
  const sanitized = String(gatewayPaymentId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return `tx_${sanitized}`;
}

export function buildInvoiceNumber(gatewayPaymentId: string, now: Date = new Date()): string {
  const yyyymm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const suffix = String(gatewayPaymentId || '').replace(/[^a-zA-Z0-9]/g, '').slice(-6).toUpperCase() || '000001';
  return `CW-${yyyymm}-${suffix}`;
}

/**
 * Validate and normalize a ledger record to enforce canonical status values,
 * required gateway identifiers, deterministic document ID, invoice number, and
 * South African 15% VAT breakdown fields.
 */
export function normalizeTransactionRecord(
  tx: PaymentTransactionRecord,
  now?: Date
): PaymentTransactionRecord {
  const gatewayPaymentId = String(tx.gatewayPaymentId || '').trim();
  if (!gatewayPaymentId) {
    throw new Error('MISSING_GATEWAY_PAYMENT_ID');
  }

  const gatewayId = String(tx.gatewayId || '').trim();
  if (!gatewayId) {
    throw new Error('MISSING_GATEWAY_ID');
  }

  if (!isTransactionStatus(tx.status)) {
    throw new Error(`INVALID_TRANSACTION_STATUS: ${String(tx.status)}`);
  }

  const createdAtDate =
    now ??
    (tx.createdAt && !Number.isNaN(Date.parse(tx.createdAt)) ? new Date(tx.createdAt) : new Date());
  const createdAt = tx.createdAt && !Number.isNaN(Date.parse(tx.createdAt))
    ? tx.createdAt
    : createdAtDate.toISOString();

  const vat = calculateVatBreakdownZar(Number(tx.amountZar));
  const subtotalZar =
    typeof tx.subtotalZar === 'number' && Number.isFinite(tx.subtotalZar)
      ? tx.subtotalZar
      : vat.subtotalZar;
  const vatZar =
    typeof tx.vatZar === 'number' && Number.isFinite(tx.vatZar)
      ? tx.vatZar
      : vat.vatZar;
  const invoiceNumber =
    typeof tx.invoiceNumber === 'string' && tx.invoiceNumber.trim()
      ? tx.invoiceNumber.trim()
      : buildInvoiceNumber(gatewayPaymentId, createdAtDate);

  return {
    ...tx,
    id: buildTransactionDocId(gatewayPaymentId),
    gatewayPaymentId,
    gatewayId,
    tenantId: String(tx.tenantId || '').trim() || 'public',
    amountZar: vat.grossZar,
    subtotalZar,
    vatZar,
    currency: tx.currency ?? 'ZAR',
    status: tx.status,
    invoiceNumber,
    createdAt,
  };
}

export class TransactionLedger {
  private collectionName = 'transactions';
  private fallbackLocks = new Map<string, Promise<unknown>>();

  constructor(private deps: TransactionLedgerDeps) {}

  async recordTransaction(
    tx: PaymentTransactionRecord
  ): Promise<{ stored: boolean; alreadyProcessed: boolean; record?: PaymentTransactionRecord }> {
    const canonical = normalizeTransactionRecord(tx);
    const docRef = this.deps.db.collection(this.collectionName).doc(canonical.id);

    if (typeof this.deps.db.runTransaction === 'function') {
      return this.deps.db.runTransaction(async (transaction: any) => {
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

    // Fallback for lightweight non-transactional test doubles: serialize per doc ID
    // so concurrent in-process calls cannot race and overwrite an existing receipt.
    const prior = this.fallbackLocks.get(canonical.id) ?? Promise.resolve();
    const run = prior.then(async () => {
      const existingSnap = await docRef.get();
      if (existingSnap.exists) {
        return {
          stored: false,
          alreadyProcessed: true,
          record: existingSnap.data() as PaymentTransactionRecord,
        };
      }
      const existingByQuery = await this.getTransaction(canonical.gatewayPaymentId);
      if (existingByQuery) {
        return {
          stored: false,
          alreadyProcessed: true,
          record: existingByQuery,
        };
      }
      await docRef.set(canonical);
      return { stored: true, alreadyProcessed: false, record: canonical };
    });

    const settled = run.finally(() => {
      if (this.fallbackLocks.get(canonical.id) === settled) {
        this.fallbackLocks.delete(canonical.id);
      }
    });
    this.fallbackLocks.set(canonical.id, settled);
    return run;
  }

  async getTransaction(gatewayPaymentId: string): Promise<PaymentTransactionRecord | null> {
    const trimmed = String(gatewayPaymentId || '').trim();
    if (!trimmed) {
      return null;
    }

    const col = this.deps.db.collection(this.collectionName);
    const directSnap = await col.doc(buildTransactionDocId(trimmed)).get();
    if (directSnap.exists) {
      return directSnap.data() as PaymentTransactionRecord;
    }

    if (typeof col.where !== 'function') {
      return null;
    }

    const querySnap = await col
      .where('gatewayPaymentId', '==', trimmed)
      .limit(1)
      .get();

    if (querySnap.empty || querySnap.docs.length === 0) {
      return null;
    }

    return querySnap.docs[0].data() as PaymentTransactionRecord;
  }

  async listByTenant(tenantId: string, limitCount = 50): Promise<PaymentTransactionRecord[]> {
    const col = this.deps.db.collection(this.collectionName);
    if (typeof col.where !== 'function') {
      return [];
    }
    const querySnap = await col
      .where('tenantId', '==', tenantId)
      .limit(limitCount)
      .get();

    return querySnap.docs.map((d: any) => d.data() as PaymentTransactionRecord);
  }
}
