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
  type SubscriptionMandateRecord,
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
 * from either a non-empty gatewaySubscriptionToken or an explicit hasGatewayMandate flag.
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
    hasGatewayMandate?: unknown;
  };
  const hasRawToken =
    typeof gatewaySubscriptionToken === 'string' &&
    gatewaySubscriptionToken.trim().length > 0;
  const hasFlag = (safeFields as { hasGatewayMandate?: unknown }).hasGatewayMandate === true;
  return {
    ...safeFields,
    hasGatewayMandate: hasRawToken || hasFlag,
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

export function getSubscriptionMandateDocRef(
  db: SubscriptionStoreDeps['db'],
  tenantId: string
): any {
  const subRef = db.collection('subscriptions').doc(tenantId);
  if (typeof subRef?.collection === 'function') {
    return subRef.collection('private').doc('mandate');
  }
  return db.collection(`subscriptions/${tenantId}/private`).doc('mandate');
}

function stripMandateTokens<T extends Record<string, any>>(
  record: T
): Omit<T, 'gatewaySubscriptionToken' | 'previousGatewaySubscriptionToken'> {
  const {
    gatewaySubscriptionToken: _gw,
    previousGatewaySubscriptionToken: _prev,
    ...safe
  } = record;
  return safe;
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

  /**
   * Reads recurring mandate tokens from the server-only private subcollection
   * `/subscriptions/{tenantId}/private/mandate`, falling back to legacy fields
   * on `/subscriptions/{tenantId}` during migration so active subscribers can
   * cancel or change plans without downtime.
   */
  async getMandate(tenantId: string): Promise<SubscriptionMandateRecord | null> {
    const mandateRef = getSubscriptionMandateDocRef(this.deps.db, tenantId);
    const mandateSnap = await mandateRef.get();
    const mandateData = mandateSnap.exists ? (mandateSnap.data() as SubscriptionMandateRecord) : null;

    const privateCurrent =
      typeof mandateData?.gatewaySubscriptionToken === 'string' &&
      mandateData.gatewaySubscriptionToken.trim()
        ? mandateData.gatewaySubscriptionToken.trim()
        : null;
    const privatePrev =
      typeof mandateData?.previousGatewaySubscriptionToken === 'string' &&
      mandateData.previousGatewaySubscriptionToken.trim()
        ? mandateData.previousGatewaySubscriptionToken.trim()
        : null;

    if (privateCurrent || privatePrev) {
      return {
        tenantId,
        gatewaySubscriptionToken: privateCurrent,
        previousGatewaySubscriptionToken: privatePrev,
        updatedAt: mandateData?.updatedAt || new Date().toISOString(),
      };
    }

    // Migration read-fallback for pre-isolation subscription documents
    const subSnap = await this.deps.db.collection(this.collectionName).doc(tenantId).get();
    if (!subSnap.exists) {
      return mandateData;
    }
    const legacy = subSnap.data() as SubscriptionRecord;
    const legacyCurrent =
      typeof legacy?.gatewaySubscriptionToken === 'string' &&
      legacy.gatewaySubscriptionToken.trim()
        ? legacy.gatewaySubscriptionToken.trim()
        : null;
    const legacyPrev =
      typeof legacy?.previousGatewaySubscriptionToken === 'string' &&
      legacy.previousGatewaySubscriptionToken.trim()
        ? legacy.previousGatewaySubscriptionToken.trim()
        : null;

    if (!legacyCurrent && !legacyPrev) {
      return mandateData;
    }

    return {
      tenantId,
      gatewaySubscriptionToken: legacyCurrent,
      previousGatewaySubscriptionToken: legacyPrev,
      updatedAt: legacy.updatedAt || new Date().toISOString(),
    };
  }

  async setMandate(
    tenantId: string,
    mandate: {
      gatewaySubscriptionToken?: string | null;
      previousGatewaySubscriptionToken?: string | null;
    }
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    const mandateRef = getSubscriptionMandateDocRef(this.deps.db, tenantId);
    const payload: Record<string, unknown> = {
      tenantId,
      updatedAt: nowIso,
    };
    if (mandate.gatewaySubscriptionToken !== undefined) {
      payload.gatewaySubscriptionToken = mandate.gatewaySubscriptionToken;
    }
    if (mandate.previousGatewaySubscriptionToken !== undefined) {
      payload.previousGatewaySubscriptionToken = mandate.previousGatewaySubscriptionToken;
    }
    await mandateRef.set(payload, { merge: true });

    if (mandate.gatewaySubscriptionToken !== undefined) {
      const hasGatewayMandate =
        typeof mandate.gatewaySubscriptionToken === 'string' &&
        mandate.gatewaySubscriptionToken.trim().length > 0;
      await this.deps.db.collection(this.collectionName).doc(tenantId).set(
        {
          hasGatewayMandate,
          updatedAt: nowIso,
        },
        { merge: true }
      );
    }
  }

  async upsertSubscription(record: SubscriptionRecord): Promise<void> {
    const docRef = this.deps.db.collection(this.collectionName).doc(record.tenantId);
    const hasIncomingRawToken =
      typeof record.gatewaySubscriptionToken === 'string' &&
      record.gatewaySubscriptionToken.trim().length > 0;
    const sanitizedRecord: SubscriptionRecord = {
      ...stripMandateTokens(record),
      ...(record.gatewaySubscriptionToken !== undefined || record.hasGatewayMandate !== undefined
        ? { hasGatewayMandate: hasIncomingRawToken || Boolean(record.hasGatewayMandate) }
        : {}),
    };
    await docRef.set(sanitizedRecord, { merge: true });

    if (
      record.gatewaySubscriptionToken !== undefined ||
      record.previousGatewaySubscriptionToken !== undefined
    ) {
      const mandateRef = getSubscriptionMandateDocRef(this.deps.db, record.tenantId);
      await mandateRef.set(
        {
          tenantId: record.tenantId,
          ...(record.gatewaySubscriptionToken !== undefined
            ? { gatewaySubscriptionToken: record.gatewaySubscriptionToken }
            : {}),
          ...(record.previousGatewaySubscriptionToken !== undefined
            ? { previousGatewaySubscriptionToken: record.previousGatewaySubscriptionToken }
            : {}),
          updatedAt: record.updatedAt || new Date().toISOString(),
        },
        { merge: true }
      );
    }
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
    const mandateRef = getSubscriptionMandateDocRef(this.deps.db, tenantId);
    const tenantRef = this.deps.db.collection('tenants').doc(tenantId);

    return this.deps.db.runTransaction(async (transaction) => {
      const [subSnap, mandateSnap, tenantSnap] = await Promise.all([
        transaction.get(subRef),
        transaction.get(mandateRef),
        transaction.get(tenantRef),
      ]);

      if (!subSnap.exists) {
        return null;
      }

      const existing = subSnap.data() as SubscriptionRecord;
      const existingMandate = mandateSnap.exists
        ? (mandateSnap.data() as SubscriptionMandateRecord)
        : null;
      const currentToken =
        (typeof existingMandate?.gatewaySubscriptionToken === 'string' &&
          existingMandate.gatewaySubscriptionToken.trim()) ||
        (typeof existing.gatewaySubscriptionToken === 'string' &&
          existing.gatewaySubscriptionToken.trim()) ||
        null;
      const nowIso = new Date().toISOString();
      const updated: SubscriptionRecord = {
        ...stripMandateTokens(existing),
        planId: plan.id,
        status: 'active',
        exportQuota: plan.exportQuota,
        maxUsers: plan.maxUsers,
        monthlyPriceZar: plan.monthlyPriceZar,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        pendingPlanId: null,
        hasGatewayMandate: Boolean(currentToken) || Boolean(existing.hasGatewayMandate),
        updatedAt: nowIso,
      };

      const existingTenant = tenantSnap.exists ? tenantSnap.data() : {};
      transaction.set(subRef, updated);
      transaction.set(
        mandateRef,
        {
          tenantId,
          gatewaySubscriptionToken: currentToken,
          previousGatewaySubscriptionToken: null,
          updatedAt: nowIso,
        },
        { merge: true }
      );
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
    const nowIso = new Date().toISOString();
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    const mandateRef = getSubscriptionMandateDocRef(this.deps.db, tenantId);
    await docRef.set(
      {
        pendingPlanId,
        updatedAt: nowIso,
      },
      { merge: true }
    );
    await mandateRef.set(
      {
        tenantId,
        previousGatewaySubscriptionToken: previousGatewaySubscriptionToken ?? null,
        updatedAt: nowIso,
      },
      { merge: true }
    );
  }
}
