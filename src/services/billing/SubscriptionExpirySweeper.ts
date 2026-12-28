/**
 * ============================================================
 * FILE: src/services/billing/SubscriptionExpirySweeper.ts
 * PURPOSE:
 *   Idempotent scheduled reconciliation sweeper that transitions expired
 *   active subscriptions to `canceled`, resets tenant `maxUsers` to the
 *   2-seat free cap, clears paid Firebase Auth custom `plan` claims for
 *   tenant members, and voids expired `pending` PDF export reservations.
 *
 * RESPONSIBILITIES:
 *   - Query `/subscriptions` where `status == 'active'` and `currentPeriodEnd <= now`
 *   - Atomically transition each expired subscription to `canceled` and reset
 *     `/tenants/{tenantId}.maxUsers` to `2` inside a Firestore transaction
 *   - Invalidate the server-side subscription entitlement cache for each expired tenant
 *   - Sync Firebase Auth custom claims for all members of expired tenants
 *   - Query `export_reservations` where `status == 'pending'` and `expiresAt <= now`
 *     and void abandoned reservations to release held export quota
 *
 * ARCHITECTURE ROLE:
 *   Domain service invoked by POST /api/internal/billing/sweep-expired in server.ts.
 *   Safe under concurrent or overlapping scheduler executions via transactional
 *   compare-and-set checks.
 *
 * KEY ELEMENTS:
 *   - SubscriptionExpirySweeperDeps, ExpirySweepOptions, ExpirySweepResult
 *   - SubscriptionExpirySweeper
 *
 * DEPENDENCIES:
 *   - ./planCatalog.js (PLAN_CATALOG)
 *   - ./types.js (isSubscriptionExpired, SubscriptionRecord, ExportReservationRecord)
 *   - ./SubscriptionStore.js (SubscriptionStore)
 *   - ./SubscriptionEntitlementCache.js (subscriptionEntitlementCache)
 *
 * DATA FLOW:
 *   Input: Optional `{ now, limit }` sweep options
 *   Output: Structured summary of expired subscriptions, synced member claims,
 *           voided pending reservations, and any per-item non-fatal errors
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial idempotent expiry sweeper and stale reservation cleaner.
 * ============================================================
 */

import { PLAN_CATALOG } from './planCatalog.js';
import {
  isSubscriptionExpired,
  type ExportReservationRecord,
  type SubscriptionRecord,
} from './types.js';
import { SubscriptionStore } from './SubscriptionStore.js';
import {
  subscriptionEntitlementCache,
  type SubscriptionEntitlementCache,
} from './SubscriptionEntitlementCache.js';

export interface SweeperAuthLike {
  getUser?: (uid: string) => Promise<{ customClaims?: Record<string, unknown> }>;
  setCustomUserClaims: (uid: string, claims: Record<string, unknown>) => Promise<void>;
}

interface SweeperDocSnapLike {
  exists: boolean;
  id?: string;
  data: () => Record<string, unknown> | undefined;
}

interface SweeperQuerySnapLike {
  docs?: Array<{ id: string; data?: () => Record<string, unknown> | undefined }>;
}

interface SweeperQueryLike {
  where: (field: string, op: string, value: unknown) => SweeperQueryLike;
  limit: (n: number) => SweeperQueryLike;
  get: () => Promise<SweeperQuerySnapLike>;
}

interface SweeperDocRefLike {
  id?: string;
  get: () => Promise<SweeperDocSnapLike>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown>;
  collection: (name: string) => { doc: (id: string) => SweeperDocRefLike };
}

interface SweeperTransactionLike {
  get: (ref: SweeperDocRefLike) => Promise<SweeperDocSnapLike>;
  set: (ref: SweeperDocRefLike, data: Record<string, unknown>, options?: { merge?: boolean }) => void;
  update: (ref: SweeperDocRefLike, data: Record<string, unknown>) => void;
}

export interface SweeperDbLike {
  collection: (name: string) => {
    doc: (id: string) => SweeperDocRefLike;
    where?: (field: string, op: string, value: unknown) => SweeperQueryLike;
  };
  collectionGroup?: (name: string) => SweeperQueryLike;
  runTransaction: <T>(updateFunction: (transaction: SweeperTransactionLike) => Promise<T>) => Promise<T>;
}

export interface SubscriptionExpirySweeperDeps {
  db: SweeperDbLike;
  auth?: SweeperAuthLike | null;
  entitlementCache?: SubscriptionEntitlementCache;
  onSubscriptionMutated?: (tenantId: string) => void;
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'unknown';
}

export interface ExpirySweepOptions {
  now?: Date;
  limit?: number;
}

export interface ExpirySweepResult {
  sweptAt: string;
  expiredSubscriptions: number;
  skippedSubscriptions: number;
  claimsSyncedUsers: number;
  claimsSyncErrors: number;
  voidedReservations: number;
  skippedReservations: number;
  expiredTenantIds: string[];
  errors: string[];
}

export class SubscriptionExpirySweeper {
  private readonly cache: SubscriptionEntitlementCache;

  constructor(private readonly deps: SubscriptionExpirySweeperDeps) {
    this.cache = deps.entitlementCache ?? subscriptionEntitlementCache;
  }

  private invalidateTenant(tenantId: string): void {
    this.cache.invalidate(tenantId);
    this.deps.onSubscriptionMutated?.(tenantId);
  }

  private async listTenantMemberUids(tenantId: string): Promise<Array<{ uid: string; role: string }>> {
    const members = new Map<string, string>();
    const collectFromCollection = async (collectionName: string) => {
      const col = this.deps.db.collection(collectionName);
      if (!col || typeof col.where !== 'function') return;
      const snap = await col.where('tenantId', '==', tenantId).get();
      for (const doc of snap.docs || []) {
        const data = (doc.data?.() || {}) as Record<string, unknown>;
        if (data.aliasFor) continue;
        const uid = typeof data.uid === 'string' && data.uid.trim() ? data.uid.trim() : doc.id;
        if (!uid || members.has(uid)) continue;
        const role = typeof data.role === 'string' && data.role.trim() ? data.role.trim() : 'standard_user';
        members.set(uid, role);
      }
    };

    await collectFromCollection('users');
    if (members.size === 0) {
      await collectFromCollection('user_profiles');
    }

    return Array.from(members.entries()).map(([uid, role]) => ({ uid, role }));
  }

  private async syncMemberClaimsToFree(
    tenantId: string,
    errors: string[]
  ): Promise<{ synced: number; failed: number }> {
    const auth = this.deps.auth;
    if (!auth || typeof auth.setCustomUserClaims !== 'function') {
      return { synced: 0, failed: 0 };
    }

    const members = await this.listTenantMemberUids(tenantId);
    let synced = 0;
    let failed = 0;

    for (const member of members) {
      try {
        let existingClaims: Record<string, unknown> = {};
        if (typeof auth.getUser === 'function') {
          try {
            const authUser = await auth.getUser(member.uid);
            if (authUser && authUser.customClaims && typeof authUser.customClaims === 'object') {
              existingClaims = { ...authUser.customClaims };
            }
          } catch {
            // Fall back to Firestore member role + tenantId if user lookup fails
          }
        }

        const nextClaims: Record<string, unknown> = {
          ...existingClaims,
          role: typeof existingClaims.role === 'string' && existingClaims.role ? existingClaims.role : member.role,
          tenantId:
            typeof existingClaims.tenantId === 'string' && existingClaims.tenantId
              ? existingClaims.tenantId
              : tenantId,
          plan: 'free',
        };

        await auth.setCustomUserClaims(member.uid, nextClaims);
        synced += 1;
      } catch (err: unknown) {
        failed += 1;
        errors.push(`claims:${tenantId}:${member.uid}:${getErrorMessage(err)}`);
      }
    }

    return { synced, failed };
  }

  async runSweep(options: ExpirySweepOptions = {}): Promise<ExpirySweepResult> {
    const now = options.now ?? new Date();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const limit = Math.max(1, Math.min(500, options.limit ?? 100));

    const result: ExpirySweepResult = {
      sweptAt: nowIso,
      expiredSubscriptions: 0,
      skippedSubscriptions: 0,
      claimsSyncedUsers: 0,
      claimsSyncErrors: 0,
      voidedReservations: 0,
      skippedReservations: 0,
      expiredTenantIds: [],
      errors: [],
    };

    // 1. Query active subscriptions whose currentPeriodEnd <= now
    const subCol = this.deps.db.collection('subscriptions');
    const expiredQuerySnap = subCol.where
      ? await subCol
          .where('status', '==', 'active')
          .where('currentPeriodEnd', '<=', nowIso)
          .limit(limit)
          .get()
      : { docs: [] };

    for (const doc of expiredQuerySnap.docs || []) {
      const docData = (doc.data?.() || {}) as Partial<SubscriptionRecord>;
      const tenantId = typeof docData.tenantId === 'string' && docData.tenantId.trim()
        ? docData.tenantId.trim()
        : doc.id;
      if (!tenantId) {
        result.skippedSubscriptions += 1;
        continue;
      }

      const subRef = this.deps.db.collection('subscriptions').doc(tenantId);
      const tenantRef = this.deps.db.collection('tenants').doc(tenantId);

      try {
        const transitioned = await this.deps.db.runTransaction(async (transaction) => {
          const [subSnap, tenantSnap] = await Promise.all([
            transaction.get(subRef),
            transaction.get(tenantRef),
          ]);
          if (!subSnap.exists) {
            return false;
          }

          const currentSub = subSnap.data() as unknown as SubscriptionRecord;
          if (currentSub.status !== 'active' || !isSubscriptionExpired(currentSub, nowMs)) {
            return false;
          }

          const updatedSub: SubscriptionRecord = {
            ...currentSub,
            status: 'canceled',
            cancelAtPeriodEnd: true,
            canceledAt: currentSub.canceledAt ?? nowIso,
            maxUsers: PLAN_CATALOG.free.maxUsers,
            updatedAt: nowIso,
          };

          const existingTenant = tenantSnap.exists ? (tenantSnap.data() || {}) : {};
          transaction.set(subRef, updatedSub as unknown as Record<string, unknown>, { merge: true });
          transaction.set(
            tenantRef,
            {
              ...existingTenant,
              id: existingTenant.id || tenantId,
              maxUsers: PLAN_CATALOG.free.maxUsers,
              tier: 'standard',
              updatedAt: nowIso,
            },
            { merge: true }
          );
          return true;
        });

        if (!transitioned) {
          result.skippedSubscriptions += 1;
          continue;
        }

        this.invalidateTenant(tenantId);
        result.expiredSubscriptions += 1;
        result.expiredTenantIds.push(tenantId);

        const claimStats = await this.syncMemberClaimsToFree(tenantId, result.errors);
        result.claimsSyncedUsers += claimStats.synced;
        result.claimsSyncErrors += claimStats.failed;
      } catch (err: unknown) {
        result.errors.push(`expire:${tenantId}:${getErrorMessage(err)}`);
      }
    }

    // 2. Release expired pending export_reservations across tenants
    if (typeof this.deps.db.collectionGroup === 'function') {
      try {
        const subStore = new SubscriptionStore({
          db: this.deps.db,
          entitlementCache: this.cache,
        });
        const pendingSnap = await this.deps.db
          .collectionGroup('export_reservations')
          .where('status', '==', 'pending')
          .where('expiresAt', '<=', nowIso)
          .limit(limit)
          .get();

        for (const resDoc of pendingSnap.docs || []) {
          const resData = (resDoc.data?.() || {}) as Partial<ExportReservationRecord>;
          const tenantId = typeof resData.tenantId === 'string' && resData.tenantId.trim()
            ? resData.tenantId.trim()
            : '';
          const reservationId = typeof resData.id === 'string' && resData.id.trim()
            ? resData.id.trim()
            : resDoc.id;

          if (!tenantId || !reservationId) {
            result.skippedReservations += 1;
            continue;
          }

          try {
            const voidRes = await subStore.voidExportReservation(
              tenantId,
              reservationId,
              'RESERVATION_EXPIRED',
              now
            );
            if (voidRes.voided && !voidRes.alreadyVoided) {
              result.voidedReservations += 1;
            } else {
              result.skippedReservations += 1;
            }
          } catch (voidErr: unknown) {
            result.errors.push(`reservation:${tenantId}:${reservationId}:${getErrorMessage(voidErr)}`);
          }
        }
      } catch (cgErr: unknown) {
        result.errors.push(`reservations_query:${getErrorMessage(cgErr)}`);
      }
    }

    return result;
  }
}
