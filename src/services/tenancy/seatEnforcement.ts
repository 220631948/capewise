/**
 * ============================================================
 * FILE: src/services/tenancy/seatEnforcement.ts
 * PURPOSE:
 *   Server-authoritative seat limit resolution and active workspace member
 *   counting for tenant invitations, billing seat reporting, and plan
 *   downgrade validation.
 *
 * RESPONSIBILITIES:
 *   - Resolve authoritative maxUsers exclusively from SubscriptionStore
 *     records and PLAN_CATALOG (never trusting tenantData.maxUsers)
 *   - Count active workspace seats from server-managed /users membership
 *     records rather than a client-writable tenantData.currentUsers field
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side tenancy/billing helper invoked by Express routes in
 *   server.ts (`POST /api/tenants/invites`, `GET /api/billing/subscription`,
 *   `POST /api/billing/subscription/change-plan`, and
 *   `DELETE /api/tenants/:tenantId/members/:userId`).
 *
 * KEY ELEMENTS:
 *   - resolveAuthoritativeMaxUsers
 *   - countActiveTenantSeats
 *
 * DEPENDENCIES:
 *   - ../billing/planCatalog.js (PLAN_CATALOG)
 *   - ../billing/types.js (isPlanTier, SubscriptionRecord)
 *
 * DATA FLOW:
 *   Input:  SubscriptionRecord | null, Firestore Admin db + tenantId
 *   Output: Authoritative numeric seat cap and active member count
 *
 * CHANGE NOTES:
 *   - 2026-12-25 SECURITY: Created so seat enforcement and billing reporting
 *     never trust client-writable maxUsers/currentUsers fields on /tenants.
 * ============================================================
 */

import { PLAN_CATALOG } from '../billing/planCatalog.js';
import { isPlanTier, type SubscriptionRecord } from '../billing/types.js';

export interface SeatCountDbLike {
  collection: (name: string) => {
    where: (field: string, op: string, value: unknown) => {
      get: () => Promise<{ size?: number; docs: Array<{ id?: string; data?: () => Record<string, unknown> }> }>;
    };
  };
}

/**
 * Resolves the authoritative seat limit for a workspace strictly from the
 * server-only SubscriptionStore record and PLAN_CATALOG.
 *
 * Enterprise tenants with custom negotiated seat overrides store their override
 * on the server-only subscription record (`subscription.maxUsers`). Client-side
 * or tenant-document `maxUsers` fields are never consulted.
 */
export function resolveAuthoritativeMaxUsers(
  subscription: Pick<SubscriptionRecord, 'planId' | 'maxUsers'> | null | undefined,
): number {
  if (
    subscription &&
    typeof subscription.maxUsers === 'number' &&
    Number.isFinite(subscription.maxUsers) &&
    subscription.maxUsers > 0
  ) {
    return Math.floor(subscription.maxUsers);
  }

  if (subscription?.planId && isPlanTier(subscription.planId)) {
    return PLAN_CATALOG[subscription.planId].maxUsers;
  }

  return PLAN_CATALOG.free.maxUsers;
}

/**
 * Counts active workspace seats from server-managed `/users` membership records
 * bound to `tenantId`, instead of trusting the denormalized `tenantData.currentUsers`
 * field on `/tenants/{tenantId}`.
 */
export async function countActiveTenantSeats(
  db: SeatCountDbLike,
  tenantId: string,
): Promise<number> {
  const cleanTenantId = tenantId.trim();
  if (!cleanTenantId) {
    return 0;
  }

  const snap = await db.collection('users').where('tenantId', '==', cleanTenantId).get();
  if (!snap || !Array.isArray(snap.docs)) {
    return typeof snap?.size === 'number' && Number.isFinite(snap.size) && snap.size >= 0
      ? snap.size
      : 0;
  }

  return snap.docs.reduce((count, docSnap) => {
    const data = typeof docSnap.data === 'function' ? docSnap.data() : undefined;
    if (data && (data.disabled === true || data.deleted === true)) {
      return count;
    }
    return count + 1;
  }, 0);
}
