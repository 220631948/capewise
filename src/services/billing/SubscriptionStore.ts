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

import { PLAN_CATALOG, type PaidPlanTier } from './planCatalog.js';
import type { SubscriptionRecord } from './types.js';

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
    options?: { requiresManualReconciliation?: boolean }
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
      canceledAt: existing.canceledAt ?? nowIso,
      ...(options?.requiresManualReconciliation !== undefined
        ? { requiresManualReconciliation: options.requiresManualReconciliation }
        : {}),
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
      status: 'active',
      cancelAtPeriodEnd: false,
      canceledAt: null,
      requiresManualReconciliation: false,
      updatedAt: nowIso,
    };

    await docRef.set(updated, { merge: true });
    return updated;
  }

  /**
   * Atomically switch an active paid subscription to a new server-authoritative plan tier
   * while synchronizing /tenants/{tenantId}.maxUsers and preserving billing cycle & token.
   */
  async updateSubscriptionPlan(
    tenantId: string,
    planOrTarget:
      | PaidPlanTier
      | {
          planId: SubscriptionRecord['planId'];
          exportQuota: number;
          maxUsers: number;
          monthlyPriceZar: number;
        }
  ): Promise<SubscriptionRecord | null> {
    const target =
      typeof planOrTarget === 'string'
        ? {
            planId: PLAN_CATALOG[planOrTarget].id,
            exportQuota: PLAN_CATALOG[planOrTarget].exportQuota,
            maxUsers: PLAN_CATALOG[planOrTarget].maxUsers,
            monthlyPriceZar: PLAN_CATALOG[planOrTarget].monthlyPriceZar,
          }
        : planOrTarget;

    const subRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    const tenantRef = this.deps.db.collection('tenants').doc(tenantId);

    return this.deps.db.runTransaction(async (transaction) => {
      const [subSnap, tenantSnap] = await Promise.all([
        transaction.get(subRef),
        transaction.get(tenantRef),
      ]);

      if (!subSnap.exists) {
        return null;
      }

      const existing = subSnap.data() as SubscriptionRecord;
      const existingTenant = tenantSnap.exists ? tenantSnap.data() : {};
      const nowIso = new Date().toISOString();

      const updated: SubscriptionRecord = {
        ...existing,
        planId: target.planId,
        status: 'active',
        exportQuota: target.exportQuota,
        maxUsers: target.maxUsers,
        monthlyPriceZar: target.monthlyPriceZar,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        pendingPlanId: null,
        previousGatewaySubscriptionToken: null,
        updatedAt: nowIso,
      };

      transaction.set(subRef, updated, { merge: true });
      transaction.set(
        tenantRef,
        {
          ...existingTenant,
          id: existingTenant?.id || tenantId,
          maxUsers: target.maxUsers,
          tier: target.planId === 'enterprise' ? 'enterprise' : 'standard',
          updatedAt: nowIso,
        },
        { merge: true }
      );

      return updated;
    });
  }

  async recordPendingPlanReplacement(
    tenantId: string,
    pendingPlanId: PaidPlanTier,
    previousGatewaySubscriptionToken?: string | null
  ): Promise<void> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    await docRef.set(
      {
        pendingPlanId,
        previousGatewaySubscriptionToken: previousGatewaySubscriptionToken ?? null,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }
}
