/**
 * ============================================================
 * FILE: src/server/routes/addMemberSeatQuota.ts
 * PURPOSE:
 *   Transactional tenant seat-quota reservation and rollback helpers for
 *   POST /api/add-member. Prevents unbounded Firebase Auth user creation and
 *   seat-limit bypasses (CWE-770) while allowing role updates for existing
 *   tenant members without consuming additional seats.
 *
 * RESPONSIBILITIES:
 *   - Determine whether an existing Auth user already belongs to targetTenantId
 *   - Compute effective tenant maxUsers using the same fallback chain as
 *     POST /api/tenants/invites (tenantDoc.maxUsers -> subscription.maxUsers ->
 *     PLAN_CATALOG[subscription.planId].maxUsers -> PLAN_CATALOG.free.maxUsers)
 *   - Atomically check and increment tenants/{targetTenantId}.currentUsers inside
 *     a Firestore transaction before account creation or tenant assignment
 *   - Return structured 404 (TENANT_NOT_FOUND) or 409 (SEAT_LIMIT_REACHED) results
 *   - Roll back the seat increment if downstream account creation or claim/profile
 *     updates fail
 *
 * ARCHITECTURE ROLE:
 *   Helper module consumed by POST /api/add-member in server.ts and tested
 *   directly by src/server/routes/addMemberSeatQuota.test.ts.
 *
 * KEY ELEMENTS:
 *   - isExistingTenantMember
 *   - reserveTenantSeat
 *   - releaseTenantSeat
 *   - SeatReservationResult
 *
 * DEPENDENCIES:
 *   - ../../services/billing/planCatalog.ts (PLAN_CATALOG)
 *   - ../../services/billing/SubscriptionStore.ts (SubscriptionStore)
 *
 * DATA FLOW:
 *   Input: Firestore db handle, targetTenantId, optional subscription loader & timestamp factory
 *   Output: Discriminated SeatReservationResult ({ ok: true, currentUsers, maxUsers } |
 *           { ok: false, status: 404 | 409, code, error, ... })
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial implementation enforcing transactional seat quotas and
 *     rollback for POST /api/add-member.
 *
 * AI AGENT NOTES:
 *   - Keep DB and timestamp dependencies injectable so unit and HTTP tests run
 *     offline without live Firebase Admin credentials.
 * ============================================================
 */

import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';
import { SubscriptionStore } from '../../services/billing/SubscriptionStore.ts';
import type { SubscriptionRecord } from '../../services/billing/types.ts';

export interface SeatQuotaDocSnapshotLike {
  readonly exists: boolean;
  data(): Record<string, unknown> | undefined;
}

export interface SeatQuotaTransactionLike<TDocRef = unknown> {
  get(docRef: TDocRef): Promise<SeatQuotaDocSnapshotLike>;
  update(docRef: TDocRef, data: Record<string, unknown>): unknown;
}

export interface SeatQuotaDbLike<TDocRef = unknown> {
  collection(name: string): {
    doc(id: string): TDocRef;
  };
  runTransaction<T>(
    updateFunction: (tx: SeatQuotaTransactionLike<TDocRef>) => Promise<T>,
  ): Promise<T>;
}

export type SeatReservationResult =
  | {
      ok: true;
      currentUsers: number;
      maxUsers: number;
    }
  | {
      ok: false;
      status: 404;
      code: 'TENANT_NOT_FOUND';
      error: string;
    }
  | {
      ok: false;
      status: 409;
      code: 'SEAT_LIMIT_REACHED';
      error: string;
      upgradeRequired: true;
      upgradeUrl: string;
      currentUsers: number;
      maxUsers: number;
    };

export interface ReserveTenantSeatParams<TDocRef = unknown> {
  db: SeatQuotaDbLike<TDocRef>;
  targetTenantId: string;
  serverTimestamp: () => unknown;
  getSubscription?: (tenantId: string) => Promise<SubscriptionRecord | null>;
}

export interface ReleaseTenantSeatParams<TDocRef = unknown> {
  db: SeatQuotaDbLike<TDocRef>;
  targetTenantId: string;
  serverTimestamp: () => unknown;
}

function readTrimmedTenantId(source: Record<string, unknown> | null | undefined): string | null {
  if (!source || typeof source !== 'object') return null;
  const raw = source.tenantId;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

/**
 * Returns true when an existing Auth account already belongs to targetTenantId
 * (via verified Auth custom claims or its Firestore users/{uid} document).
 * Updating the role of an existing member must not consume an extra seat.
 */
export function isExistingTenantMember(
  authClaims: Record<string, unknown> | null | undefined,
  profileData: Record<string, unknown> | null | undefined,
  targetTenantId: string,
): boolean {
  const normalizedTarget = targetTenantId.trim();
  if (!normalizedTarget) return false;
  return (
    readTrimmedTenantId(authClaims) === normalizedTarget ||
    readTrimmedTenantId(profileData) === normalizedTarget
  );
}

/**
 * Atomically verifies tenant existence and seat availability, then increments
 * tenants/{targetTenantId}.currentUsers inside a Firestore transaction.
 */
export async function reserveTenantSeat<TDocRef>(
  params: ReserveTenantSeatParams<TDocRef>,
): Promise<SeatReservationResult> {
  const { db, targetTenantId, serverTimestamp } = params;
  const loadSubscription =
    params.getSubscription ??
    ((tenantId: string) => new SubscriptionStore({ db }).getSubscription(tenantId));

  const subscription = await loadSubscription(targetTenantId);
  const planMaxUsers =
    subscription?.maxUsers ??
    (subscription?.planId && subscription.planId in PLAN_CATALOG
      ? PLAN_CATALOG[subscription.planId as keyof typeof PLAN_CATALOG]?.maxUsers
      : undefined);

  const tenantRef = db.collection('tenants').doc(targetTenantId);

  return db.runTransaction(async (tx) => {
    const tenantSnap = await tx.get(tenantRef);
    if (!tenantSnap.exists) {
      return {
        ok: false as const,
        status: 404 as const,
        code: 'TENANT_NOT_FOUND' as const,
        error: 'Tenant not found',
      };
    }

    const tenantData = (tenantSnap.data() || {}) as Record<string, unknown>;
    const rawMaxUsers = Number(tenantData.maxUsers ?? planMaxUsers ?? PLAN_CATALOG.free.maxUsers);
    const maxUsers = Number.isFinite(rawMaxUsers) ? rawMaxUsers : PLAN_CATALOG.free.maxUsers;
    const rawCurrentUsers = Number(tenantData.currentUsers ?? 1);
    const currentUsers = Number.isFinite(rawCurrentUsers) ? rawCurrentUsers : 1;

    if (currentUsers >= maxUsers) {
      return {
        ok: false as const,
        status: 409 as const,
        code: 'SEAT_LIMIT_REACHED' as const,
        error: `Workspace seat limit reached (${currentUsers} of ${maxUsers} seats used). Upgrade your plan to add more team members.`,
        upgradeRequired: true as const,
        upgradeUrl: '/app/settings?tab=billing',
        currentUsers,
        maxUsers,
      };
    }

    const nextUsers = currentUsers + 1;
    tx.update(tenantRef, {
      currentUsers: nextUsers,
      updatedAt: serverTimestamp(),
    });

    return {
      ok: true as const,
      currentUsers: nextUsers,
      maxUsers,
    };
  });
}

/**
 * Rolls back a previously reserved seat when downstream Auth account creation,
 * custom claims update, or Firestore user document writes fail.
 */
export async function releaseTenantSeat<TDocRef>(
  params: ReleaseTenantSeatParams<TDocRef>,
): Promise<void> {
  const { db, targetTenantId, serverTimestamp } = params;
  const tenantRef = db.collection('tenants').doc(targetTenantId);
  await db.runTransaction(async (tx) => {
    const tenantSnap = await tx.get(tenantRef);
    if (!tenantSnap.exists) return;
    const tenantData = (tenantSnap.data() || {}) as Record<string, unknown>;
    const rawCurrentUsers = Number(tenantData.currentUsers ?? 1);
    const currentUsers = Number.isFinite(rawCurrentUsers) ? rawCurrentUsers : 1;
    tx.update(tenantRef, {
      currentUsers: Math.max(0, currentUsers - 1),
      updatedAt: serverTimestamp(),
    });
  });
}

/**
 * Best-effort wrapper around releaseTenantSeat that logs rollback failures
 * without masking the original provisioning error.
 */
export async function releaseTenantSeatSafe<TDocRef>(
  params: ReleaseTenantSeatParams<TDocRef>,
): Promise<void> {
  try {
    await releaseTenantSeat(params);
  } catch (rollbackErr) {
    console.warn('[API AddMember] Failed to roll back reserved seat:', rollbackErr);
  }
}

/**
 * Writes the standardized 404 (TENANT_NOT_FOUND) or 409 (SEAT_LIMIT_REACHED)
 * JSON response for a failed seat reservation.
 */
export function sendSeatReservationError(
  res: { status: (code: number) => { json: (body: Record<string, unknown>) => unknown } },
  seatResult: SeatReservationResult,
) {
  if (seatResult.ok === true) return;
  if (seatResult.status === 404) {
    return res.status(404).json({ error: seatResult.error, code: seatResult.code });
  }
  return res.status(409).json({
    error: seatResult.error,
    code: seatResult.code,
    upgradeRequired: seatResult.upgradeRequired,
    upgradeUrl: seatResult.upgradeUrl,
    currentUsers: seatResult.currentUsers,
    maxUsers: seatResult.maxUsers,
  });
}
