/**
 * ============================================================
 * FILE: src/services/billing/seatLimitService.ts
 * PURPOSE:
 *   Authoritative live tenant member counting and active-subscription
 *   seat-cap resolution for workspace invites and plan downgrades.
 *
 * RESPONSIBILITIES:
 *   - Count live active tenant members from Firestore /users (with /user_profiles fallback)
 *   - Exclude disabled accounts and alias mirror records from seat counts
 *   - Resolve the effective maxUsers cap strictly from an active, unexpired paid subscription,
 *     falling back to the free-tier 2-seat cap otherwise
 *
 * ARCHITECTURE ROLE:
 *   Domain service called by POST /api/tenants/invites,
 *   POST /api/billing/subscription/change-plan, and GET /api/billing/subscription in server.ts.
 *
 * KEY ELEMENTS:
 *   - countLiveTenantMembers(db, tenantId)
 *   - resolveEffectiveSeatCap(subscription, nowMs)
 *
 * DEPENDENCIES:
 *   - ./planCatalog.js (PLAN_CATALOG, isPaidPlanTier)
 *   - ./types.js (SubscriptionRecord, isSubscriptionExpired)
 *
 * DATA FLOW:
 *   Input: Firestore-like db + tenantId, or SubscriptionRecord | null
 *   Output: Live active member count or effective maxUsers integer
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial live member count and active subscription seat-cap helpers.
 * ============================================================
 */

import { PLAN_CATALOG, isPaidPlanTier } from './planCatalog.js';
import { isSubscriptionExpired, type SubscriptionRecord } from './types.js';

export interface SeatLimitDbLike {
  collection: (name: string) => {
    where: (field: string, op: string, value: unknown) => {
      get: () => Promise<{
        docs: Array<{ id: string; data: () => Record<string, unknown> | undefined }>;
      }>;
    };
  };
}

function countActiveUniqueMembers(
  docs: Array<{ id: string; data: () => Record<string, unknown> | undefined }>
): number {
  const activeUids = new Set<string>();
  for (const doc of docs) {
    const data = doc.data() || {};
    if (data.aliasFor) continue;
    if (data.disabled === true || data.status === 'disabled' || data.status === 'deactivated') {
      continue;
    }
    const uid = typeof data.uid === 'string' && data.uid.trim() ? data.uid.trim() : doc.id;
    activeUids.add(uid);
  }
  return activeUids.size;
}

/**
 * Counts live active members belonging to a tenant from Firestore /users,
 * falling back to /user_profiles if /users has no matching documents.
 */
export async function countLiveTenantMembers(
  db: SeatLimitDbLike,
  tenantId: string
): Promise<number> {
  const normalizedTenantId = tenantId.trim();
  if (!normalizedTenantId) {
    return 0;
  }

  const usersSnap = await db
    .collection('users')
    .where('tenantId', '==', normalizedTenantId)
    .get();
  const usersCount = countActiveUniqueMembers(usersSnap.docs || []);
  if (usersCount > 0) {
    return usersCount;
  }

  const profilesSnap = await db
    .collection('user_profiles')
    .where('tenantId', '==', normalizedTenantId)
    .get();
  return countActiveUniqueMembers(profilesSnap.docs || []);
}

/**
 * Computes the effective workspace seat cap from the live subscription record.
 * Only an active, unexpired paid subscription grants more than the 2-seat free cap.
 */
export function resolveEffectiveSeatCap(
  subscription: SubscriptionRecord | null | undefined,
  nowMs: number = Date.now()
): number {
  if (
    !subscription ||
    subscription.status !== 'active' ||
    !isPaidPlanTier(subscription.planId) ||
    isSubscriptionExpired(subscription, nowMs)
  ) {
    return PLAN_CATALOG.free.maxUsers;
  }

  const catalogCap = PLAN_CATALOG[subscription.planId].maxUsers;
  const subCap = Number(subscription.maxUsers);
  return Number.isFinite(subCap) && subCap > 0 ? subCap : catalogCap;
}
