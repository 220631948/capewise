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
import {
  isSubscriptionEntitledForPeriod,
  type PlanTier,
  type SubscriptionRecord,
} from './types.js';

export const FREE_PLAN_PERIOD_DAYS = 30;
const FREE_PLAN_PERIOD_MS = FREE_PLAN_PERIOD_DAYS * 24 * 60 * 60 * 1000;

export function isFreePlanPeriodExpired(
  currentPeriodEnd: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!currentPeriodEnd) return false;
  const parsed = Date.parse(currentPeriodEnd);
  return Number.isFinite(parsed) && parsed <= nowMs;
}

export interface RecordExportUsageResult {
  allowed: boolean;
  remaining: number;
  exportsUsed?: number;
  exportQuota?: number;
  planId?: PlanTier;
  currentPeriodEnd?: string;
}

export type SanitizedSubscription<T extends object = SubscriptionRecord> = Omit<
  T,
  'gatewaySubscriptionToken' | 'previousGatewaySubscriptionToken'
> & {
  hasGatewayMandate: boolean;
};

/**
 * Strips sensitive payment gateway mandate tokens from a subscription record
 * before serializing it in client-facing HTTP responses.
 * Returns null for null/undefined inputs and computes hasGatewayMandate
 * strictly from a non-empty, non-whitespace gatewaySubscriptionToken.
 */
export function sanitizeSubscriptionForClient<T extends object>(
  sub: T
): SanitizedSubscription<T>;
export function sanitizeSubscriptionForClient(sub: null | undefined): null;
export function sanitizeSubscriptionForClient<T extends object>(
  sub: T | null | undefined
): SanitizedSubscription<T> | null;
export function sanitizeSubscriptionForClient<T extends object>(
  sub: T | null | undefined
): SanitizedSubscription<T> | null {
  if (!sub) {
    return null;
  }
  const {
    gatewaySubscriptionToken,
    previousGatewaySubscriptionToken: _previousGatewaySubscriptionToken,
    ...safeFields
  } = sub as T & {
    gatewaySubscriptionToken?: unknown;
    previousGatewaySubscriptionToken?: unknown;
  };
  return {
    ...safeFields,
    hasGatewayMandate:
      typeof gatewaySubscriptionToken === 'string' &&
      gatewaySubscriptionToken.trim().length > 0,
  };
}

export interface SubscriptionStoreDeps {
  db: {
    collection: (name: string) => {
      doc: (id: string) => any;
      where?: (field: string, op: string, val: any) => any;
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

  async recordExportUsage(
    tenantId: string,
    options?: { now?: Date | number } | Date | number
  ): Promise<RecordExportUsageResult> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);

    return this.deps.db.runTransaction(async (transaction) => {
      const rawNow =
        options instanceof Date || typeof options === 'number'
          ? options
          : options?.now;
      const now =
        rawNow instanceof Date
          ? rawNow
          : typeof rawNow === 'number'
            ? new Date(rawNow)
            : new Date();
      const nowMs = now.getTime();
      const nowIso = now.toISOString();
      const nextFreePeriodEnd = new Date(nowMs + FREE_PLAN_PERIOD_MS).toISOString();

      const snap = await transaction.get(docRef);
      if (!snap.exists) {
        const freePlan = PLAN_CATALOG.free;
        const quota = freePlan.exportQuota;
        if (quota <= 0) {
          return {
            allowed: false,
            remaining: 0,
            exportsUsed: 0,
            exportQuota: quota,
            planId: 'free',
          };
        }

        const nextUsed = 1;
        const remaining = Math.max(0, quota - nextUsed);
        const bootstrapped: SubscriptionRecord = {
          tenantId,
          planId: 'free',
          status: 'active',
          currentPeriodStart: nowIso,
          currentPeriodEnd: nextFreePeriodEnd,
          exportQuota: quota,
          exportsUsed: nextUsed,
          maxUsers: freePlan.maxUsers,
          monthlyPriceZar: freePlan.monthlyPriceZar,
          cancelAtPeriodEnd: false,
          canceledAt: null,
          updatedAt: nowIso,
        };

        transaction.set(docRef, bootstrapped, { merge: true });
        return {
          allowed: true,
          remaining,
          exportsUsed: nextUsed,
          exportQuota: quota,
          planId: 'free',
          currentPeriodEnd: nextFreePeriodEnd,
        };
      }

      const data = snap.data() as SubscriptionRecord;
      if (!isSubscriptionEntitledForPeriod(data, nowMs)) {
        return {
          allowed: false,
          remaining: 0,
          exportsUsed: Number(data.exportsUsed || 0),
          exportQuota: Number(data.exportQuota ?? 0),
          planId: data.planId,
          currentPeriodEnd: data.currentPeriodEnd || undefined,
        };
      }

      const planQuota = PLAN_CATALOG[data.planId]?.exportQuota ?? 0;
      const quota = data.exportQuota ?? planQuota;
      const isFreePlan = data.planId === 'free';
      const periodExpired = isFreePlan && isFreePlanPeriodExpired(data.currentPeriodEnd, nowMs);

      const used = periodExpired ? 0 : Number(data.exportsUsed || 0);
      if (used >= quota) {
        return {
          allowed: false,
          remaining: 0,
          exportsUsed: used,
          exportQuota: quota,
          planId: data.planId,
          currentPeriodEnd: data.currentPeriodEnd || undefined,
        };
      }

      const nextUsed = used + 1;
      const remaining = Math.max(0, quota - nextUsed);

      if (periodExpired || (isFreePlan && !data.currentPeriodEnd)) {
        transaction.update(docRef, {
          exportsUsed: nextUsed,
          exportQuota: quota,
          currentPeriodStart: nowIso,
          currentPeriodEnd: nextFreePeriodEnd,
          updatedAt: nowIso,
        });
        return {
          allowed: true,
          remaining,
          exportsUsed: nextUsed,
          exportQuota: quota,
          planId: data.planId,
          currentPeriodEnd: nextFreePeriodEnd,
        };
      }

      transaction.update(docRef, {
        exportsUsed: nextUsed,
        updatedAt: nowIso,
      });

      return {
        allowed: true,
        remaining,
        exportsUsed: nextUsed,
        exportQuota: quota,
        planId: data.planId,
        currentPeriodEnd: data.currentPeriodEnd || undefined,
      };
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
      canceledAt: nowIso,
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
    const hasMandate = Boolean(existing.gatewaySubscriptionToken?.trim());
    const nowIso = new Date().toISOString();
    const updated: SubscriptionRecord = {
      ...existing,
      status: 'active',
      cancelAtPeriodEnd: false,
      canceledAt: null,
      requiresManualReconciliation: hasMandate ? false : Boolean(existing.requiresManualReconciliation),
      updatedAt: nowIso,
    };

    await docRef.set(updated, { merge: true });
    return updated;
  }

  /**
   * Schedule an in-place plan downgrade to take effect on the next billing renewal ITN
   * without reducing current-period entitlements, quotas, or seat limits immediately.
   */
  async schedulePendingPlanChange(
    tenantId: string,
    pendingPlanId: PaidPlanTier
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
      pendingPlanId,
      previousGatewaySubscriptionToken: null,
      updatedAt: nowIso,
    };

    await docRef.set(
      {
        pendingPlanId,
        previousGatewaySubscriptionToken: null,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    return updated;
  }

  /**
   * Atomically finalize an expired period-end cancellation after currentPeriodEnd,
   * transitioning the workspace to canceled/free entitlements and syncing tenants/{tenantId}.
   */
  async finalizeExpiredCanceledSubscription(
    tenantId: string,
    now: Date = new Date()
  ): Promise<SubscriptionRecord | null> {
    const subRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    const tenantRef = this.deps.db.collection('tenants').doc(tenantId);
    const freePlan = PLAN_CATALOG.free;

    return this.deps.db.runTransaction(async (transaction) => {
      const [subSnap, tenantSnap] = await Promise.all([
        transaction.get(subRef),
        transaction.get(tenantRef),
      ]);

      if (!subSnap.exists) {
        return null;
      }

      const existing = subSnap.data() as SubscriptionRecord;
      if (
        existing.status !== 'active' ||
        !existing.cancelAtPeriodEnd ||
        !existing.currentPeriodEnd ||
        new Date(existing.currentPeriodEnd).getTime() > now.getTime()
      ) {
        return null;
      }

      const nowIso = now.toISOString();
      const updated: SubscriptionRecord = {
        ...existing,
        planId: freePlan.id,
        status: 'canceled',
        exportQuota: freePlan.exportQuota,
        maxUsers: freePlan.maxUsers,
        monthlyPriceZar: freePlan.monthlyPriceZar,
        cancelAtPeriodEnd: true,
        canceledAt: existing.canceledAt ?? nowIso,
        pendingPlanId: null,
        previousGatewaySubscriptionToken: null,
        updatedAt: nowIso,
      };

      const existingTenant = tenantSnap.exists ? tenantSnap.data() : {};
      transaction.set(subRef, updated, { merge: true });
      transaction.set(
        tenantRef,
        {
          ...existingTenant,
          id: existingTenant?.id || tenantId,
          maxUsers: freePlan.maxUsers,
          tier: 'standard',
          updatedAt: nowIso,
        },
        { merge: true }
      );

      return updated;
    });
  }

  /**
   * List active subscriptions with cancelAtPeriodEnd=true whose currentPeriodEnd has elapsed.
   */
  async listExpiredCanceledSubscriptions(now: Date = new Date()): Promise<SubscriptionRecord[]> {
    const coll = this.deps.db.collection(this.collectionName);
    if (typeof coll.where !== 'function') {
      return [];
    }

    const snap = await coll.where('cancelAtPeriodEnd', '==', true).get();
    const nowMs = now.getTime();
    const expired: SubscriptionRecord[] = [];
    for (const doc of snap.docs || []) {
      const data = doc.data() as SubscriptionRecord;
      if (
        data &&
        data.status === 'active' &&
        data.cancelAtPeriodEnd === true &&
        data.currentPeriodEnd &&
        new Date(data.currentPeriodEnd).getTime() <= nowMs
      ) {
        expired.push(data);
      }
    }
    return expired;
  }

  async updateSubscriptionPlan(
    tenantId: string,
    planId: PaidPlanTier
  ): Promise<SubscriptionRecord | null> {
    const plan = PLAN_CATALOG[planId];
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
      const nowIso = new Date().toISOString();
      const updated: SubscriptionRecord = {
        ...existing,
        planId: plan.id,
        status: 'active',
        exportQuota: plan.exportQuota,
        maxUsers: plan.maxUsers,
        monthlyPriceZar: plan.monthlyPriceZar,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        pendingPlanId: null,
        previousGatewaySubscriptionToken: null,
        updatedAt: nowIso,
      };

      const existingTenant = tenantSnap.exists ? tenantSnap.data() : {};
      transaction.set(subRef, updated, { merge: true });
      transaction.set(
        tenantRef,
        {
          ...existingTenant,
          id: existingTenant?.id || tenantId,
          maxUsers: plan.maxUsers,
          tier: plan.id === 'enterprise' ? 'enterprise' : 'standard',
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
