/**
 * ============================================================
 * FILE: src/services/billing/TransactionLedger.ts
 * PURPOSE:
 *   Append-only transactional receipt ledger for billing webhooks (PBI-004).
 *
 * INVARIANTS:
 *   - Collection: /transactions/{txId}
 *   - Idempotency: Duplicate gatewayPaymentId checks ensure zero double-crediting.
 *   - Documents are immutable.
 * ============================================================
 */

import type { PaymentTransactionRecord } from './types.js';

export interface TransactionLedgerDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
      where: (field: string, op: string, val: any) => any;
    };
  };
}

export class TransactionLedger {
  private collectionName = 'transactions';

  constructor(private deps: TransactionLedgerDeps) {}

  async recordTransaction(
    tx: PaymentTransactionRecord
  ): Promise<{ stored: boolean; alreadyProcessed: boolean }> {
    const existing = await this.getTransaction(tx.gatewayPaymentId);
    if (existing) {
      return { stored: false, alreadyProcessed: true };
    }

    const docRef = this.deps.db.collection(this.collectionName).doc(tx.id);
    await docRef.set(tx);
    return { stored: true, alreadyProcessed: false };
  }

  async getTransaction(gatewayPaymentId: string): Promise<PaymentTransactionRecord | null> {
    const querySnap = await this.deps.db
      .collection(this.collectionName)
      .where('gatewayPaymentId', '==', gatewayPaymentId)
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

    return querySnap.docs.map((d: any) => d.data() as PaymentTransactionRecord);
  }

  /**
   * Look up a single invoice/transaction by document ID or invoiceNumber,
   * strictly scoped to the requesting tenantId.
   */
  async getTransactionByIdOrInvoiceNumber(
    tenantId: string,
    invoiceId: string
  ): Promise<PaymentTransactionRecord | null> {
    const normalizedId = invoiceId.trim();
    if (!normalizedId || !tenantId.trim()) return null;

    // 1. Direct document lookup by transaction id
    const docSnap = await this.deps.db.collection(this.collectionName).doc(normalizedId).get();
    if (docSnap.exists) {
      const data = docSnap.data() as PaymentTransactionRecord;
      if (data && data.tenantId === tenantId) {
        return data;
      }
      return null;
    }

    // 2. Fallback lookup by invoiceNumber within tenant scope
    const tenantTransactions = await this.listByTenant(tenantId, 100);
    const matched = tenantTransactions.find(
      (tx) =>
        tx.tenantId === tenantId &&
        (tx.id === normalizedId ||
          tx.invoiceNumber === normalizedId ||
          tx.gatewayPaymentId === normalizedId)
    );
    return matched ?? null;
  }
}
