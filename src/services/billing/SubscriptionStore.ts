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
  isSubscriptionExpired,
  type ExportReservationRecord,
  type SubscriptionRecord,
} from './types.js';
import {
  subscriptionEntitlementCache,
  type SubscriptionEntitlementCache,
} from './SubscriptionEntitlementCache.js';

export const DEFAULT_EXPORT_RESERVATION_TTL_MS = 5 * 60 * 1000;

export interface ReserveExportQuotaInput {
  tenantId: string;
  reservationId: string;
  route: string;
  requestedByUid?: string | null;
  ttlMs?: number;
  now?: Date;
}

export interface ReserveExportQuotaResult {
  reserved: boolean;
  alreadyReserved?: boolean;
  reservationId: string;
  reason?: 'SUBSCRIPTION_REQUIRED' | 'SUBSCRIPTION_INACTIVE' | 'SUBSCRIPTION_EXPIRED' | 'QUOTA_EXHAUSTED' | 'RESERVATION_VOIDED';
  planId?: SubscriptionRecord['planId'];
  subscriptionStatus?: SubscriptionRecord['status'];
  exportsUsed: number;
  exportQuota: number;
  remaining: number;
  currentPeriodEnd?: string;
}

export interface CommitExportReservationResult {
  committed: boolean;
  alreadyCommitted?: boolean;
  reason?: 'NOT_FOUND' | 'ALREADY_VOIDED';
}

export interface VoidExportReservationResult {
  voided: boolean;
  alreadyVoided?: boolean;
  reason?: 'NOT_FOUND' | 'ALREADY_COMMITTED';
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
  entitlementCache?: SubscriptionEntitlementCache;
}

export class SubscriptionStore {
  private collectionName = 'subscriptions';
  private readonly cache: SubscriptionEntitlementCache;

  constructor(private deps: SubscriptionStoreDeps) {
    this.cache = deps.entitlementCache ?? subscriptionEntitlementCache;
  }

  private invalidateCache(tenantId: string): void {
    this.cache.invalidate(tenantId);
  }

  private getReservationRef(tenantId: string, reservationId: string): unknown {
    const subRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    return subRef.collection('export_reservations').doc(reservationId);
  }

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
    this.invalidateCache(record.tenantId);
  }

  async reserveExportQuota(input: ReserveExportQuotaInput): Promise<ReserveExportQuotaResult> {
    const tenantId = input.tenantId.trim();
    const reservationId = input.reservationId.trim();
    const now = input.now ?? new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const ttlMs =
      typeof input.ttlMs === 'number' && Number.isFinite(input.ttlMs) && input.ttlMs > 0
        ? input.ttlMs
        : DEFAULT_EXPORT_RESERVATION_TTL_MS;
    const expiresAtIso = new Date(nowMs + ttlMs).toISOString();

    const subRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    const reservationRef = this.getReservationRef(tenantId, reservationId);

    const txResult = await this.deps.db.runTransaction(async (transaction): Promise<ReserveExportQuotaResult> => {
      const [subSnap, resSnap] = await Promise.all([
        transaction.get(subRef),
        transaction.get(reservationRef),
      ]);

      const subData = subSnap.exists ? (subSnap.data() as SubscriptionRecord) : null;
      const used = Number(subData?.exportsUsed || 0);
      const quota = Number(subData?.exportQuota || 0);

      // Idempotency guard: if this reservationId already exists, return its outcome without double-charging
      if (resSnap.exists) {
        const existingRes = resSnap.data() as ExportReservationRecord;
        if (existingRes.status === 'pending' || existingRes.status === 'committed') {
          return {
            reserved: true,
            alreadyReserved: true,
            reservationId,
            planId: subData?.planId,
            subscriptionStatus: subData?.status,
            exportsUsed: used,
            exportQuota: quota,
            remaining: Math.max(0, quota - used),
            currentPeriodEnd: subData?.currentPeriodEnd,
          };
        }
        return {
          reserved: false,
          reservationId,
          reason: 'RESERVATION_VOIDED',
          planId: subData?.planId,
          subscriptionStatus: subData?.status,
          exportsUsed: used,
          exportQuota: quota,
          remaining: Math.max(0, quota - used),
          currentPeriodEnd: subData?.currentPeriodEnd,
        };
      }

      if (!subData) {
        return {
          reserved: false,
          reservationId,
          reason: 'SUBSCRIPTION_REQUIRED',
          exportsUsed: 0,
          exportQuota: 0,
          remaining: 0,
        };
      }

      if (subData.status !== 'active') {
        return {
          reserved: false,
          reservationId,
          reason: 'SUBSCRIPTION_INACTIVE',
          planId: subData.planId,
          subscriptionStatus: subData.status,
          exportsUsed: used,
          exportQuota: quota,
          remaining: 0,
          currentPeriodEnd: subData.currentPeriodEnd,
        };
      }

      if (isSubscriptionExpired(subData, nowMs)) {
        return {
          reserved: false,
          reservationId,
          reason: 'SUBSCRIPTION_EXPIRED',
          planId: subData.planId,
          subscriptionStatus: subData.status,
          exportsUsed: used,
          exportQuota: quota,
          remaining: 0,
          currentPeriodEnd: subData.currentPeriodEnd,
        };
      }

      if (used >= quota) {
        return {
          reserved: false,
          reservationId,
          reason: 'QUOTA_EXHAUSTED',
          planId: subData.planId,
          subscriptionStatus: subData.status,
          exportsUsed: used,
          exportQuota: quota,
          remaining: 0,
          currentPeriodEnd: subData.currentPeriodEnd,
        };
      }

      const nextUsed = used + 1;
      const remaining = Math.max(0, quota - nextUsed);

      const reservationRecord: ExportReservationRecord = {
        id: reservationId,
        tenantId,
        route: input.route,
        requestedByUid: input.requestedByUid ?? null,
        status: 'pending',
        createdAt: nowIso,
        expiresAt: expiresAtIso,
        updatedAt: nowIso,
        committedAt: null,
        voidedAt: null,
        voidReason: null,
        sealHash: null,
      };

      transaction.set(reservationRef, reservationRecord);
      transaction.update(subRef, {
        exportsUsed: nextUsed,
        updatedAt: nowIso,
      });

      return {
        reserved: true,
        alreadyReserved: false,
        reservationId,
        planId: subData.planId,
        subscriptionStatus: subData.status,
        exportsUsed: nextUsed,
        exportQuota: quota,
        remaining,
        currentPeriodEnd: subData.currentPeriodEnd,
      };
    });

    if (txResult.reserved && !txResult.alreadyReserved) {
      this.invalidateCache(tenantId);
    }

    return txResult;
  }

  async commitExportReservation(
    tenantId: string,
    reservationId: string,
    metadata?: { sealHash?: string | null; now?: Date }
  ): Promise<CommitExportReservationResult> {
    const reservationRef = this.getReservationRef(tenantId.trim(), reservationId.trim());
    const nowIso = (metadata?.now ?? new Date()).toISOString();

    return this.deps.db.runTransaction(async (transaction): Promise<CommitExportReservationResult> => {
      const snap = await transaction.get(reservationRef);
      if (!snap.exists) {
        return { committed: false, reason: 'NOT_FOUND' };
      }

      const existing = snap.data() as ExportReservationRecord;
      if (existing.status === 'committed') {
        return { committed: true, alreadyCommitted: true };
      }
      if (existing.status === 'voided') {
        return { committed: false, reason: 'ALREADY_VOIDED' };
      }

      transaction.update(reservationRef, {
        status: 'committed',
        committedAt: nowIso,
        sealHash: metadata?.sealHash ?? existing.sealHash ?? null,
        updatedAt: nowIso,
      });

      return { committed: true, alreadyCommitted: false };
    });
  }

  async voidExportReservation(
    tenantId: string,
    reservationId: string,
    reason: string,
    now: Date = new Date()
  ): Promise<VoidExportReservationResult> {
    const normalizedTenantId = tenantId.trim();
    const subRef = this.deps.db.collection(this.collectionName).doc(normalizedTenantId);
    const reservationRef = this.getReservationRef(normalizedTenantId, reservationId.trim());
    const nowIso = now.toISOString();

    const txResult = await this.deps.db.runTransaction(async (transaction): Promise<VoidExportReservationResult> => {
      const [resSnap, subSnap] = await Promise.all([
        transaction.get(reservationRef),
        transaction.get(subRef),
      ]);

      if (!resSnap.exists) {
        return { voided: false, reason: 'NOT_FOUND' };
      }

      const existing = resSnap.data() as ExportReservationRecord;
      if (existing.status === 'voided') {
        return { voided: true, alreadyVoided: true };
      }
      if (existing.status === 'committed') {
        return { voided: false, reason: 'ALREADY_COMMITTED' };
      }

      transaction.update(reservationRef, {
        status: 'voided',
        voidedAt: nowIso,
        voidReason: reason || 'VOIDED',
        updatedAt: nowIso,
      });

      if (subSnap.exists) {
        const subData = subSnap.data() as SubscriptionRecord;
        const currentUsed = Number(subData.exportsUsed || 0);
        const nextUsed = Math.max(0, currentUsed - 1);
        transaction.update(subRef, {
          exportsUsed: nextUsed,
          updatedAt: nowIso,
        });
      }

      return { voided: true, alreadyVoided: false };
    });

    if (txResult.voided && !txResult.alreadyVoided) {
      this.invalidateCache(normalizedTenantId);
    }

    return txResult;
  }

  async recordExportUsage(tenantId: string): Promise<{ allowed: boolean; remaining: number }> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);

    const txResult = await this.deps.db.runTransaction(async (transaction) => {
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

    if (txResult.allowed) {
      this.invalidateCache(tenantId);
    }

    return txResult;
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
    this.invalidateCache(tenantId);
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
    this.invalidateCache(tenantId);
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
    this.invalidateCache(tenantId);
    return updated;
  }

  async updateSubscriptionPlan(
    tenantId: string,
    planId: PaidPlanTier
  ): Promise<SubscriptionRecord | null> {
    const plan = PLAN_CATALOG[planId];
    const subRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    const tenantRef = this.deps.db.collection('tenants').doc(tenantId);

    const updated = await this.deps.db.runTransaction(async (transaction) => {
      const [subSnap, tenantSnap] = await Promise.all([
        transaction.get(subRef),
        transaction.get(tenantRef),
      ]);

      if (!subSnap.exists) {
        return null;
      }

      const existing = subSnap.data() as SubscriptionRecord;
      const nowIso = new Date().toISOString();
      const next: SubscriptionRecord = {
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
      transaction.set(subRef, next, { merge: true });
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

      return next;
    });

    if (updated) {
      this.invalidateCache(tenantId);
    }

    return updated;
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
    this.invalidateCache(tenantId);
  }
}
