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

import { PLAN_CATALOG, isPaidPlanTier, type PaidPlanTier } from './planCatalog.js';
import {
  isSubscriptionPeriodExpired,
  type PlanTier,
  type SubscriptionRecord,
} from './types.js';

export type ExportQuotaReservationReason =
  | 'SUBSCRIPTION_REQUIRED'
  | 'SUBSCRIPTION_INACTIVE'
  | 'QUOTA_EXHAUSTED';

export interface ExportQuotaReservationResult {
  allowed: boolean;
  reserved: boolean;
  remaining: number;
  exportsUsed: number;
  exportQuota: number;
  planId?: PlanTier;
  status?: SubscriptionRecord['status'];
  currentPeriodEnd?: string;
  reason?: ExportQuotaReservationReason;
}

export interface ExportQuotaRefundResult {
  refunded: boolean;
  exportsUsed: number;
}

const INACTIVE_MEMBER_STATUSES = new Set([
  'inactive',
  'disabled',
  'deleted',
  'revoked',
  'suspended',
]);

/**
 * Queries live active member count for a tenant from the /users collection,
 * excluding alias mirror documents and inactive/disabled/deleted accounts.
 */
export async function countActiveTenantMembers(
  db: {
    collection: (name: string) => {
      where?: (field: string, op: string, val: any) => { get: () => Promise<{ docs?: any[] }> };
    };
  },
  tenantId: string
): Promise<number> {
  const usersCol = db.collection('users');
  if (typeof usersCol.where !== 'function') {
    return 0;
  }
  const snap = await usersCol.where('tenantId', '==', tenantId).get();
  if (!snap || !Array.isArray(snap.docs)) {
    return 0;
  }

  let activeCount = 0;
  for (const doc of snap.docs) {
    const data = typeof doc.data === 'function' ? doc.data() : doc;
    if (!data || data.aliasFor) {
      continue;
    }
    if (data.disabled === true || data.isActive === false) {
      continue;
    }
    const status = typeof data.status === 'string' ? data.status.trim().toLowerCase() : 'active';
    if (INACTIVE_MEMBER_STATUSES.has(status)) {
      continue;
    }
    activeCount += 1;
  }
  return activeCount;
}

/**
 * Computes effective workspace maxUsers strictly from the live active paid subscription.
 * Falls back to the free-tier seat cap (2) whenever the subscription is absent, free,
 * inactive, or past currentPeriodEnd.
 */
export function resolveEffectiveMaxUsers(
  subscription: SubscriptionRecord | null | undefined,
  nowMs: number = Date.now()
): number {
  if (
    subscription &&
    isPaidPlanTier(subscription.planId) &&
    subscription.status === 'active' &&
    !isSubscriptionPeriodExpired(subscription.currentPeriodEnd, nowMs)
  ) {
    const plan = PLAN_CATALOG[subscription.planId];
    const configured = Number(subscription.maxUsers ?? plan.maxUsers);
    return Number.isFinite(configured) && configured > 0 ? configured : plan.maxUsers;
  }
  return PLAN_CATALOG.free.maxUsers;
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

  /**
   * Atomically verifies live subscription status, billing period expiry, and remaining
   * monthly export quota, reserving 1 export unit inside a Firestore transaction before
   * PDF rendering starts.
   */
  async reserveExportUsage(
    tenantId: string,
    options?: { now?: Date }
  ): Promise<ExportQuotaReservationResult> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    const now = options?.now ?? new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();

    return this.deps.db.runTransaction(async (transaction) => {
      const snap = await transaction.get(docRef);
      if (!snap.exists) {
        return {
          allowed: false,
          reserved: false,
          remaining: 0,
          exportsUsed: 0,
          exportQuota: 0,
          reason: 'SUBSCRIPTION_REQUIRED',
        };
      }

      const data = snap.data() as SubscriptionRecord;
      if (data.planId !== undefined && !isPaidPlanTier(data.planId)) {
        return {
          allowed: false,
          reserved: false,
          remaining: 0,
          exportsUsed: Number(data.exportsUsed || 0),
          exportQuota: Number(data.exportQuota || 0),
          planId: data.planId,
          status: data.status,
          currentPeriodEnd: data.currentPeriodEnd || undefined,
          reason: 'SUBSCRIPTION_REQUIRED',
        };
      }

      const plan = data.planId && isPaidPlanTier(data.planId) ? PLAN_CATALOG[data.planId] : undefined;
      const used = Number(data.exportsUsed || 0);
      const quota = Number(data.exportQuota ?? plan?.exportQuota ?? 0);
      const expired = isSubscriptionPeriodExpired(data.currentPeriodEnd, nowMs);

      if (data.status !== 'active' || expired) {
        return {
          allowed: false,
          reserved: false,
          remaining: 0,
          exportsUsed: used,
          exportQuota: quota,
          planId: data.planId,
          status: expired ? 'canceled' : data.status,
          currentPeriodEnd: data.currentPeriodEnd || undefined,
          reason: 'SUBSCRIPTION_INACTIVE',
        };
      }

      if (used >= quota) {
        return {
          allowed: false,
          reserved: false,
          remaining: 0,
          exportsUsed: used,
          exportQuota: quota,
          planId: data.planId,
          status: data.status,
          currentPeriodEnd: data.currentPeriodEnd || undefined,
          reason: 'QUOTA_EXHAUSTED',
        };
      }

      const nextUsed = used + 1;
      const remaining = Math.max(0, quota - nextUsed);

      transaction.update(docRef, {
        exportsUsed: nextUsed,
        updatedAt: nowIso,
      });

      return {
        allowed: true,
        reserved: true,
        remaining,
        exportsUsed: nextUsed,
        exportQuota: quota,
        planId: data.planId,
        status: data.status,
        currentPeriodEnd: data.currentPeriodEnd || undefined,
      };
    });
  }

  /**
   * Atomically refunds a previously reserved export quota unit when PDF rendering
   * fails. Never decrements exportsUsed below 0.
   */
  async refundExportUsage(tenantId: string): Promise<ExportQuotaRefundResult> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);

    return this.deps.db.runTransaction(async (transaction) => {
      const snap = await transaction.get(docRef);
      if (!snap.exists) {
        return { refunded: false, exportsUsed: 0 };
      }

      const data = snap.data() as SubscriptionRecord;
      const used = Number(data.exportsUsed || 0);
      if (used <= 0) {
        return { refunded: false, exportsUsed: 0 };
      }

      const nextUsed = Math.max(0, used - 1);
      transaction.update(docRef, {
        exportsUsed: nextUsed,
        updatedAt: new Date().toISOString(),
      });

      return { refunded: true, exportsUsed: nextUsed };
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
