/**
 * ============================================================
 * FILE: src/services/billing/SubscriptionStore.ts
 * PURPOSE:
 *   Firestore repository for tenant subscriptions and atomic export quota tracking (PBI-004).
 *
 * INVARIANTS:
 *   - Collection: /subscriptions/{tenantId}
 *   - Atomic decrement via Firestore runTransaction.
 *   - DI ready (injectable db).
 * ============================================================
 */

import type { PendingPlanChange, SubscriptionRecord } from './types.js';

export interface SubscriptionStoreDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
    };
    runTransaction: <T>(updateFunction: (transaction: any) => Promise<T>) => Promise<T>;
  };
}

export class SubscriptionStore {
  private collectionName = 'subscriptions';

  constructor(private deps: SubscriptionStoreDeps) {}

  async getSubscription(tenantId: string): Promise<SubscriptionRecord | null> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    const snap = await docRef.get();
    if (!snap.exists) {
      return null;
    }
    return snap.data() as SubscriptionRecord;
  }

  async upsertSubscription(record: SubscriptionRecord): Promise<void> {
    const docRef = this.deps.db.collection(this.collectionName).doc(record.tenantId);
    await docRef.set(record, { merge: true });
  }

  async recordExportUsage(tenantId: string): Promise<{ allowed: boolean; remaining: number }> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);

    return this.deps.db.runTransaction(async (transaction) => {
      const snap = await transaction.get(docRef);
      if (!snap.exists) {
        return { allowed: false, remaining: 0 };
      }

      const data = snap.data() as SubscriptionRecord;
      if (data.status !== 'active') {
        return { allowed: false, remaining: 0 };
      }

      const used = data.exportsUsed || 0;
      const quota = data.exportQuota || 0;

      if (used >= quota) {
        return { allowed: false, remaining: 0 };
      }

      const nextUsed = used + 1;
      const remaining = Math.max(0, quota - nextUsed);

      transaction.update(docRef, {
        exportsUsed: nextUsed,
        updatedAt: new Date().toISOString(),
      });

      return { allowed: true, remaining };
    });
  }

  async resetBillingCycleUsage(
    tenantId: string,
    newPeriodStart: string,
    newPeriodEnd: string
  ): Promise<void> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    await docRef.set(
      {
        exportsUsed: 0,
        currentPeriodStart: newPeriodStart,
        currentPeriodEnd: newPeriodEnd,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }

  async cancelSubscriptionAtPeriodEnd(
    tenantId: string,
    options?: { manualReconciliationRequired?: boolean }
  ): Promise<SubscriptionRecord | null> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    const snap = await docRef.get();
    if (!snap.exists) {
      return null;
    }

    const existing = snap.data() as SubscriptionRecord;
    const nowIso = new Date().toISOString();
    const updated: SubscriptionRecord = {
      ...existing,
      cancelAtPeriodEnd: true,
      canceledAt: nowIso,
      manualReconciliationRequired: options?.manualReconciliationRequired ?? existing.manualReconciliationRequired ?? false,
      updatedAt: nowIso,
    };

    await docRef.set(updated, { merge: true });
    return updated;
  }

  async resumeSubscription(tenantId: string): Promise<SubscriptionRecord | null> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    const snap = await docRef.get();
    if (!snap.exists) {
      return null;
    }

    const existing = snap.data() as SubscriptionRecord;
    const nowIso = new Date().toISOString();
    const updated: SubscriptionRecord = {
      ...existing,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      manualReconciliationRequired: false,
      updatedAt: nowIso,
    };

    await docRef.set(updated, { merge: true });
    return updated;
  }

  async setPendingPlanChange(
    tenantId: string,
    pendingPlanChange: PendingPlanChange | null
  ): Promise<void> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    await docRef.set(
      {
        pendingPlanChange,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }
}
