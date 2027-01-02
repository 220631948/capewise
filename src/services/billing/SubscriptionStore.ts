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
  type BillingCycle,
  type ExportQuotaReservation,
  type PlanTier,
  type SubscriptionRecord,
} from './types.js';

export const FREE_PLAN_PERIOD_DAYS = 30;
const FREE_PLAN_PERIOD_MS = FREE_PLAN_PERIOD_DAYS * 24 * 60 * 60 * 1000;
export const DEFAULT_EXPORT_RESERVATION_TTL_MS = 5 * 60 * 1000;

function resolveNowDate(options?: { now?: Date | number } | Date | number): Date {
  const rawNow =
    options instanceof Date || typeof options === 'number'
      ? options
      : options?.now;
  return rawNow instanceof Date
    ? rawNow
    : typeof rawNow === 'number'
      ? new Date(rawNow)
      : new Date();
}

function generateReservationId(nowMs: number): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `res-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function pruneExpiredReservations(
  reservations: Record<string, ExportQuotaReservation> | undefined | null,
  nowMs: number
): { active: Record<string, ExportQuotaReservation>; prunedCount: number } {
  const active: Record<string, ExportQuotaReservation> = {};
  let prunedCount = 0;
  if (!reservations || typeof reservations !== 'object') {
    return { active, prunedCount };
  }
  for (const [id, entry] of Object.entries(reservations)) {
    if (!entry || typeof entry !== 'object') {
      prunedCount += 1;
      continue;
    }
    const expiresMs = Date.parse(entry.expiresAt);
    if (Number.isFinite(expiresMs) && expiresMs > nowMs) {
      active[id] = entry;
    } else {
      prunedCount += 1;
    }
  }
  return { active, prunedCount };
}

export function isFreePlanPeriodExpired(
  currentPeriodEnd: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!currentPeriodEnd) return false;
  const parsed = Date.parse(currentPeriodEnd);
  return Number.isFinite(parsed) && parsed <= nowMs;
}

/**
 * Advances a UTC Date by whole calendar months, clamping the day of month to
 * the target month's last day so month-end dates do not overflow into the next month.
 */
export function addUtcMonthsClamped(start: Date, months: number): Date {
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const day = start.getUTCDate();
  const targetMonthIndex = month + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, normalizedMonth + 1, 0)
  ).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  return new Date(
    Date.UTC(
      targetYear,
      normalizedMonth,
      clampedDay,
      start.getUTCHours(),
      start.getUTCMinutes(),
      start.getUTCSeconds(),
      start.getUTCMilliseconds()
    )
  );
}

export interface AnnualQuotaWindowState {
  isAnnual: boolean;
  expired: boolean;
  currentQuotaPeriodEnd: string | null;
  nextQuotaPeriodEnd: string | null;
}

/**
 * Evaluates whether an entitled annual paid subscription has crossed its current
 * monthly export quota boundary (`quotaPeriodEnd`, falling back to one month after
 * `currentPeriodStart` for legacy records) and computes the next monthly boundary
 * clamped to `currentPeriodEnd`.
 */
export function evaluateAnnualQuotaWindow(
  subscription: Pick<
    SubscriptionRecord,
    | 'planId'
    | 'billingCycle'
    | 'status'
    | 'cancelAtPeriodEnd'
    | 'currentPeriodStart'
    | 'currentPeriodEnd'
    | 'quotaPeriodEnd'
  >,
  nowMs: number = Date.now()
): AnnualQuotaWindowState {
  if (subscription.planId === 'free' || subscription.billingCycle !== 'annual') {
    return {
      isAnnual: false,
      expired: false,
      currentQuotaPeriodEnd: null,
      nextQuotaPeriodEnd: null,
    };
  }

  if (!isSubscriptionEntitledForPeriod(subscription, nowMs)) {
    return {
      isAnnual: true,
      expired: false,
      currentQuotaPeriodEnd: subscription.quotaPeriodEnd ?? null,
      nextQuotaPeriodEnd: null,
    };
  }

  const periodEndMs = Date.parse(subscription.currentPeriodEnd);
  if (!Number.isFinite(periodEndMs)) {
    return {
      isAnnual: true,
      expired: false,
      currentQuotaPeriodEnd: subscription.quotaPeriodEnd ?? null,
      nextQuotaPeriodEnd: null,
    };
  }

  const parsedQuotaEnd =
    typeof subscription.quotaPeriodEnd === 'string' && subscription.quotaPeriodEnd.trim()
      ? Date.parse(subscription.quotaPeriodEnd)
      : Number.NaN;

  let initialBoundaryMs: number;
  if (Number.isFinite(parsedQuotaEnd)) {
    initialBoundaryMs = Math.min(parsedQuotaEnd, periodEndMs);
  } else {
    const periodStartMs = Date.parse(subscription.currentPeriodStart);
    if (!Number.isFinite(periodStartMs)) {
      return {
        isAnnual: true,
        expired: false,
        currentQuotaPeriodEnd: null,
        nextQuotaPeriodEnd: null,
      };
    }
    initialBoundaryMs = Math.min(
      addUtcMonthsClamped(new Date(periodStartMs), 1).getTime(),
      periodEndMs
    );
  }

  const currentQuotaPeriodEnd = new Date(initialBoundaryMs).toISOString();
  if (initialBoundaryMs > nowMs) {
    return {
      isAnnual: true,
      expired: false,
      currentQuotaPeriodEnd,
      nextQuotaPeriodEnd: null,
    };
  }

  const baseBoundary = new Date(initialBoundaryMs);
  let nextMs = periodEndMs;
  for (let monthsAdded = 1; monthsAdded <= 24; monthsAdded += 1) {
    const candidateMs = Math.min(
      addUtcMonthsClamped(baseBoundary, monthsAdded).getTime(),
      periodEndMs
    );
    if (candidateMs > nowMs || candidateMs >= periodEndMs) {
      nextMs = candidateMs;
      break;
    }
  }

  return {
    isAnnual: true,
    expired: true,
    currentQuotaPeriodEnd,
    nextQuotaPeriodEnd: new Date(nextMs).toISOString(),
  };
}

/**
 * Shared read-path helper determining whether a subscription's current export
 * quota window has expired and should report zero used exports (30-day free
 * rollover or annual monthly quota rollover).
 */
export function isQuotaWindowExpired(
  subscription: Pick<
    SubscriptionRecord,
    | 'planId'
    | 'billingCycle'
    | 'status'
    | 'cancelAtPeriodEnd'
    | 'currentPeriodStart'
    | 'currentPeriodEnd'
    | 'quotaPeriodEnd'
  >,
  nowMs: number = Date.now()
): boolean {
  if (subscription.planId === 'free') {
    return (
      subscription.status === 'active' &&
      isFreePlanPeriodExpired(subscription.currentPeriodEnd, nowMs)
    );
  }
  return evaluateAnnualQuotaWindow(subscription, nowMs).expired;
}

const INACTIVE_USER_STATUSES = new Set([
  'disabled',
  'inactive',
  'removed',
  'revoked',
  'deleted',
  'suspended',
]);

/**
 * Computes the authoritative active workspace seat count from the Firestore
 * `users` collection for a given tenantId, ignoring disabled/inactive/alias records.
 */
export async function countActiveTenantUsers(
  db: { collection: (name: string) => any },
  tenantId: string
): Promise<number> {
  const usersSnap = await db.collection('users').where('tenantId', '==', tenantId).get();
  if (!usersSnap || !Array.isArray(usersSnap.docs)) {
    return typeof usersSnap?.size === 'number' ? usersSnap.size : 0;
  }
  return usersSnap.docs.filter((doc: any) => {
    const data = typeof doc.data === 'function' ? doc.data() : doc;
    if (!data) return false;
    if (data.disabled === true || data.isActive === false) return false;
    if (typeof data.aliasFor === 'string' && data.aliasFor.trim().length > 0) return false;
    const status = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';
    if (status && INACTIVE_USER_STATUSES.has(status)) return false;
    return true;
  }).length;
}

export interface RecordExportUsageResult {
  allowed: boolean;
  remaining: number;
  exportsUsed?: number;
  exportQuota?: number;
  planId?: PlanTier;
  currentPeriodEnd?: string;
}

export interface ReserveExportQuotaOptions {
  now?: Date | number;
  ttlMs?: number;
  reservationId?: string;
}

export interface ReserveExportQuotaResult {
  allowed: boolean;
  reservationId?: string;
  expiresAt?: string;
  remaining: number;
  exportsUsed: number;
  reservedCount: number;
  exportQuota: number;
  planId?: PlanTier;
  currentPeriodEnd?: string;
}

export interface CommitExportReservationResult {
  committed: boolean;
  exportsUsed: number;
  exportQuota: number;
  remaining: number;
  planId?: PlanTier;
  currentPeriodEnd?: string;
}

export interface ReleaseExportReservationResult {
  released: boolean;
  exportsUsed: number;
  exportQuota: number;
  remaining: number;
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

  /**
   * Read-only pre-flight entitlement and quota check matching recordExportUsage
   * semantics without mutating Firestore state.
   */
  async checkExportEntitlement(
    tenantId: string,
    options?: { now?: Date | number } | Date | number
  ): Promise<RecordExportUsageResult> {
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
    const nextFreePeriodEnd = new Date(nowMs + FREE_PLAN_PERIOD_MS).toISOString();

    const data = await this.getSubscription(tenantId);
    if (!data) {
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

      return {
        allowed: true,
        remaining: quota,
        exportsUsed: 0,
        exportQuota: quota,
        planId: 'free',
        currentPeriodEnd: nextFreePeriodEnd,
      };
    }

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
    const freePeriodExpired = isFreePlan && isFreePlanPeriodExpired(data.currentPeriodEnd, nowMs);
    const annualWindow = evaluateAnnualQuotaWindow(data, nowMs);
    const quotaReset = freePeriodExpired || annualWindow.expired;

    const used = quotaReset ? 0 : Number(data.exportsUsed || 0);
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

    return {
      allowed: true,
      remaining: Math.max(0, quota - used),
      exportsUsed: used,
      exportQuota: quota,
      planId: data.planId,
      currentPeriodEnd:
        freePeriodExpired || (isFreePlan && !data.currentPeriodEnd)
          ? nextFreePeriodEnd
          : data.currentPeriodEnd || undefined,
    };
  }

  async recordExportUsage(
    tenantId: string,
    options?: { now?: Date | number } | Date | number
  ): Promise<RecordExportUsageResult> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);

    return this.deps.db.runTransaction(async (transaction) => {
      const now = resolveNowDate(options);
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
          activeReservations: {},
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
      const freePeriodExpired = isFreePlan && isFreePlanPeriodExpired(data.currentPeriodEnd, nowMs);
      const annualWindow = evaluateAnnualQuotaWindow(data, nowMs);
      const quotaReset = freePeriodExpired || annualWindow.expired;

      const used = quotaReset ? 0 : Number(data.exportsUsed || 0);
      const { active: activeReservations, prunedCount } = quotaReset
        ? { active: {}, prunedCount: Object.keys(data.activeReservations || {}).length }
        : pruneExpiredReservations(data.activeReservations, nowMs);
      const activeCount = Object.keys(activeReservations).length;

      if (used + activeCount >= quota) {
        if (prunedCount > 0) {
          transaction.update(docRef, {
            activeReservations,
            updatedAt: nowIso,
          });
        }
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
      const remaining = Math.max(0, quota - nextUsed - activeCount);

      if (freePeriodExpired || (isFreePlan && !data.currentPeriodEnd)) {
        transaction.update(docRef, {
          exportsUsed: nextUsed,
          exportQuota: quota,
          currentPeriodStart: nowIso,
          currentPeriodEnd: nextFreePeriodEnd,
          activeReservations,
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

      if (annualWindow.expired) {
        transaction.update(docRef, {
          exportsUsed: nextUsed,
          activeReservations,
          quotaPeriodEnd: annualWindow.nextQuotaPeriodEnd ?? data.currentPeriodEnd,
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
      }

      transaction.update(docRef, {
        exportsUsed: nextUsed,
        ...(prunedCount > 0 ? { activeReservations } : {}),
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

  /**
   * Atomically reserves 1 export quota slot inside a Firestore transaction with
   * an expiration timestamp. Automatically reclaims expired reservations so
   * crashed processes cannot permanently lock tenant quota.
   */
  async reserveExportQuota(
    tenantId: string,
    options?: ReserveExportQuotaOptions
  ): Promise<ReserveExportQuotaResult> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);

    return this.deps.db.runTransaction(async (transaction) => {
      const now = resolveNowDate(options);
      const nowMs = now.getTime();
      const nowIso = now.toISOString();
      const ttlMs =
        typeof options?.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
          ? options.ttlMs
          : DEFAULT_EXPORT_RESERVATION_TTL_MS;
      const expiresAt = new Date(nowMs + ttlMs).toISOString();
      const reservationId = options?.reservationId?.trim() || generateReservationId(nowMs);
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
            reservedCount: 0,
            exportQuota: quota,
            planId: 'free',
          };
        }

        const activeReservations: Record<string, ExportQuotaReservation> = {
          [reservationId]: {
            id: reservationId,
            createdAt: nowIso,
            expiresAt,
          },
        };
        const remaining = Math.max(0, quota - 1);
        const bootstrapped: SubscriptionRecord = {
          tenantId,
          planId: 'free',
          status: 'active',
          currentPeriodStart: nowIso,
          currentPeriodEnd: nextFreePeriodEnd,
          exportQuota: quota,
          exportsUsed: 0,
          maxUsers: freePlan.maxUsers,
          monthlyPriceZar: freePlan.monthlyPriceZar,
          cancelAtPeriodEnd: false,
          canceledAt: null,
          activeReservations,
          updatedAt: nowIso,
        };

        transaction.set(docRef, bootstrapped, { merge: true });
        return {
          allowed: true,
          reservationId,
          expiresAt,
          remaining,
          exportsUsed: 0,
          reservedCount: 1,
          exportQuota: quota,
          planId: 'free',
          currentPeriodEnd: nextFreePeriodEnd,
        };
      }

      const data = snap.data() as SubscriptionRecord;
      if (!isSubscriptionEntitledForPeriod(data, nowMs)) {
        const { active } = pruneExpiredReservations(data.activeReservations, nowMs);
        return {
          allowed: false,
          remaining: 0,
          exportsUsed: Number(data.exportsUsed || 0),
          reservedCount: Object.keys(active).length,
          exportQuota: Number(data.exportQuota ?? 0),
          planId: data.planId,
          currentPeriodEnd: data.currentPeriodEnd || undefined,
        };
      }

      const planQuota = PLAN_CATALOG[data.planId]?.exportQuota ?? 0;
      const quota = data.exportQuota ?? planQuota;
      const isFreePlan = data.planId === 'free';
      const freePeriodExpired = isFreePlan && isFreePlanPeriodExpired(data.currentPeriodEnd, nowMs);
      const annualWindow = evaluateAnnualQuotaWindow(data, nowMs);
      const quotaReset = freePeriodExpired || annualWindow.expired;

      const used = quotaReset ? 0 : Number(data.exportsUsed || 0);
      const { active: activeReservations, prunedCount } = quotaReset
        ? { active: {}, prunedCount: Object.keys(data.activeReservations || {}).length }
        : pruneExpiredReservations(data.activeReservations, nowMs);
      const activeCount = Object.keys(activeReservations).length;

      if (used + activeCount >= quota) {
        if (prunedCount > 0) {
          transaction.update(docRef, {
            activeReservations,
            updatedAt: nowIso,
          });
        }
        return {
          allowed: false,
          remaining: 0,
          exportsUsed: used,
          reservedCount: activeCount,
          exportQuota: quota,
          planId: data.planId,
          currentPeriodEnd: data.currentPeriodEnd || undefined,
        };
      }

      const nextReservations: Record<string, ExportQuotaReservation> = {
        ...activeReservations,
        [reservationId]: {
          id: reservationId,
          createdAt: nowIso,
          expiresAt,
        },
      };
      const nextReservedCount = Object.keys(nextReservations).length;
      const remaining = Math.max(0, quota - used - nextReservedCount);

      if (freePeriodExpired || (isFreePlan && !data.currentPeriodEnd)) {
        transaction.update(docRef, {
          exportsUsed: used,
          exportQuota: quota,
          currentPeriodStart: nowIso,
          currentPeriodEnd: nextFreePeriodEnd,
          activeReservations: nextReservations,
          updatedAt: nowIso,
        });
        return {
          allowed: true,
          reservationId,
          expiresAt,
          remaining,
          exportsUsed: used,
          reservedCount: nextReservedCount,
          exportQuota: quota,
          planId: data.planId,
          currentPeriodEnd: nextFreePeriodEnd,
        };
      }

      if (annualWindow.expired) {
        transaction.update(docRef, {
          exportsUsed: used,
          activeReservations: nextReservations,
          quotaPeriodEnd: annualWindow.nextQuotaPeriodEnd ?? data.currentPeriodEnd,
          updatedAt: nowIso,
        });
        return {
          allowed: true,
          reservationId,
          expiresAt,
          remaining,
          exportsUsed: used,
          reservedCount: nextReservedCount,
          exportQuota: quota,
          planId: data.planId,
          currentPeriodEnd: data.currentPeriodEnd || undefined,
        };
      }

      transaction.update(docRef, {
        activeReservations: nextReservations,
        updatedAt: nowIso,
      });

      return {
        allowed: true,
        reservationId,
        expiresAt,
        remaining,
        exportsUsed: used,
        reservedCount: nextReservedCount,
        exportQuota: quota,
        planId: data.planId,
        currentPeriodEnd: data.currentPeriodEnd || undefined,
      };
    });
  }

  /**
   * Atomically converts a reserved export quota slot into a committed
   * `exportsUsed` increment inside a Firestore transaction.
   */
  async commitExportReservation(
    tenantId: string,
    reservationId: string,
    options?: { now?: Date | number }
  ): Promise<CommitExportReservationResult> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);

    return this.deps.db.runTransaction(async (transaction) => {
      const now = resolveNowDate(options);
      const nowMs = now.getTime();
      const nowIso = now.toISOString();

      const snap = await transaction.get(docRef);
      if (!snap.exists) {
        return {
          committed: false,
          exportsUsed: 0,
          exportQuota: 0,
          remaining: 0,
        };
      }

      const data = snap.data() as SubscriptionRecord;
      const planQuota = PLAN_CATALOG[data.planId]?.exportQuota ?? 0;
      const quota = data.exportQuota ?? planQuota;
      const used = Number(data.exportsUsed || 0);
      const rawReservations = data.activeReservations || {};
      const existed = Boolean(rawReservations[reservationId]);

      const { active: pruned, prunedCount } = pruneExpiredReservations(rawReservations, nowMs);
      const remainingReservations: Record<string, ExportQuotaReservation> = {};
      for (const [id, entry] of Object.entries(pruned)) {
        if (id !== reservationId) {
          remainingReservations[id] = entry;
        }
      }
      const remainingActiveCount = Object.keys(remainingReservations).length;

      if (!existed) {
        if (prunedCount > 0) {
          transaction.update(docRef, {
            activeReservations: remainingReservations,
            updatedAt: nowIso,
          });
        }
        return {
          committed: false,
          exportsUsed: used,
          exportQuota: quota,
          remaining: Math.max(0, quota - used - remainingActiveCount),
          planId: data.planId,
          currentPeriodEnd: data.currentPeriodEnd || undefined,
        };
      }

      const nextUsed = used + 1;
      transaction.update(docRef, {
        exportsUsed: nextUsed,
        activeReservations: remainingReservations,
        updatedAt: nowIso,
      });

      return {
        committed: true,
        exportsUsed: nextUsed,
        exportQuota: quota,
        remaining: Math.max(0, quota - nextUsed - remainingActiveCount),
        planId: data.planId,
        currentPeriodEnd: data.currentPeriodEnd || undefined,
      };
    });
  }

  /**
   * Atomically releases an uncommitted export quota reservation inside a
   * Firestore transaction, restoring available quota without incrementing
   * `exportsUsed`.
   */
  async releaseExportReservation(
    tenantId: string,
    reservationId: string,
    options?: { now?: Date | number }
  ): Promise<ReleaseExportReservationResult> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);

    return this.deps.db.runTransaction(async (transaction) => {
      const now = resolveNowDate(options);
      const nowMs = now.getTime();
      const nowIso = now.toISOString();

      const snap = await transaction.get(docRef);
      if (!snap.exists) {
        return {
          released: false,
          exportsUsed: 0,
          exportQuota: 0,
          remaining: 0,
        };
      }

      const data = snap.data() as SubscriptionRecord;
      const planQuota = PLAN_CATALOG[data.planId]?.exportQuota ?? 0;
      const quota = data.exportQuota ?? planQuota;
      const used = Number(data.exportsUsed || 0);
      const rawReservations = data.activeReservations || {};
      const existed = Boolean(rawReservations[reservationId]);

      const { active: pruned, prunedCount } = pruneExpiredReservations(rawReservations, nowMs);
      const remainingReservations: Record<string, ExportQuotaReservation> = {};
      for (const [id, entry] of Object.entries(pruned)) {
        if (id !== reservationId) {
          remainingReservations[id] = entry;
        }
      }
      const remainingActiveCount = Object.keys(remainingReservations).length;

      if (existed || prunedCount > 0) {
        transaction.update(docRef, {
          activeReservations: remainingReservations,
          updatedAt: nowIso,
        });
      }

      return {
        released: existed,
        exportsUsed: used,
        exportQuota: quota,
        remaining: Math.max(0, quota - used - remainingActiveCount),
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
        activeReservations: {},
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
    planId: PaidPlanTier,
    billingCycle?: BillingCycle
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
      const effectiveCycle: BillingCycle = billingCycle ?? existing.billingCycle ?? 'monthly';
      const nowIso = new Date().toISOString();
      const updated: SubscriptionRecord = {
        ...existing,
        planId: plan.id,
        billingCycle: effectiveCycle,
        status: 'active',
        exportQuota: plan.exportQuota,
        maxUsers: plan.maxUsers,
        monthlyPriceZar: plan.monthlyPriceZar,
        annualPriceZar: plan.annualPriceZar,
        cancelAtPeriodEnd: false,
        canceledAt: null,
        pendingPlanId: null,
        pendingBillingCycle: null,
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
    previousGatewaySubscriptionToken?: string | null,
    pendingBillingCycle?: BillingCycle | null
  ): Promise<void> {
    const docRef = this.deps.db.collection(this.collectionName).doc(tenantId);
    await docRef.set(
      {
        pendingPlanId,
        ...(pendingBillingCycle !== undefined ? { pendingBillingCycle } : {}),
        previousGatewaySubscriptionToken: previousGatewaySubscriptionToken ?? null,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }
}
