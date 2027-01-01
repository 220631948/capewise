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

export interface LedgerDocSnapshot {
  exists?: boolean;
  data: () => unknown;
}

export interface LedgerQuerySnapshot {
  empty: boolean;
  docs: Array<{ data: () => unknown }>;
}

export interface TransactionLedgerDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => {
        get: () => Promise<LedgerDocSnapshot | null | undefined>;
        set?: (data: PaymentTransactionRecord) => Promise<unknown>;
      };
      where: (
        field: string,
        op: '==',
        val: unknown
      ) => {
        limit: (count: number) => {
          get: () => Promise<LedgerQuerySnapshot>;
        };
      };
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

  async getById(id: string): Promise<PaymentTransactionRecord | null> {
    const trimmed = String(id || '').trim();
    if (!trimmed) {
      return null;
    }

    const docSnap = await this.deps.db.collection(this.collectionName).doc(trimmed).get();
    if (!docSnap || !docSnap.exists) {
      return null;
    }

    return docSnap.data() as PaymentTransactionRecord;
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
