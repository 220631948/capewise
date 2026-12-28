/**
 * ============================================================
 * FILE: src/services/tenancy/seatCapService.ts
 * PURPOSE:
 *   Server-authoritative workspace seat-limit resolution, live member
 *   counting against the Firestore `users` collection, per-tenant seat
 *   locking, and `currentUsers` counter reconciliation.
 *
 * RESPONSIBILITIES:
 *   - Resolve effective `maxUsers` from active `/subscriptions/{tenantId}`
 *     records and `PLAN_CATALOG` (never trusting stale `tenantData.maxUsers`)
 *   - Count live active members in `/users` where `tenantId == <tenantId>`
 *   - Enforce seat caps before member creation, invite redemption, and invite minting
 *   - Serialize concurrent join/creation operations per tenant via an in-process lock
 *   - Reconcile `/tenants/{tenantId}.currentUsers` to the live member count
 *
 * ARCHITECTURE ROLE:
 *   Shared tenancy domain service consumed by `server.ts` routes and
 *   `src/server/routes/workspaceProvisioningRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - SeatLimitReachedError, buildSeatLimitPayload
 *   - resolveEffectiveMaxUsers, countActiveTenantMembers, reconcileTenantCurrentUsers
 *   - assertTenantHasAvailableSeat, withTenantSeatLock
 *
 * DEPENDENCIES:
 *   - ../billing/planCatalog.js (PLAN_CATALOG)
 *   - ../billing/types.js (isPlanTier, isSubscriptionActive, SubscriptionRecord)
 *
 * DATA FLOW:
 *   Input: Firestore-compatible db handle, tenantId, optional targetUid/audience
 *   Output: Effective seat limit, live member count, or SeatLimitReachedError (409)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial server-side live seat cap enforcement service.
 * ============================================================
 */

import { PLAN_CATALOG, type SubscriptionPlanDefinition } from '../billing/planCatalog.js';
import { isPlanTier, isSubscriptionActive, type PlanTier, type SubscriptionRecord } from '../billing/types.js';

export const SEAT_LIMIT_UPGRADE_URL = '/app/settings?tab=billing';

export type SeatLimitAudience = 'admin' | 'invitee';

export interface SeatLimitErrorPayload {
  error: string;
  code: 'SEAT_LIMIT_REACHED';
  upgradeRequired: true;
  upgradeUrl: string;
  currentUsers: number;
  maxUsers: number;
}

export function buildSeatLimitPayload(
  currentUsers: number,
  maxUsers: number,
  audience: SeatLimitAudience = 'admin',
): SeatLimitErrorPayload {
  const error =
    audience === 'invitee'
      ? `This workspace has reached its seat limit (${currentUsers} of ${maxUsers} seats used). Please contact your workspace administrator to free up a seat or upgrade the plan.`
      : `Workspace seat limit reached (${currentUsers} of ${maxUsers} seats used). Upgrade your plan to add more team members.`;

  return {
    error,
    code: 'SEAT_LIMIT_REACHED',
    upgradeRequired: true,
    upgradeUrl: SEAT_LIMIT_UPGRADE_URL,
    currentUsers,
    maxUsers,
  };
}

export class SeatLimitReachedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = 'SEAT_LIMIT_REACHED' as const;
  public readonly currentUsers: number;
  public readonly maxUsers: number;
  public readonly audience: SeatLimitAudience;
  public readonly upgradeUrl = SEAT_LIMIT_UPGRADE_URL;

  constructor(currentUsers: number, maxUsers: number, audience: SeatLimitAudience = 'admin') {
    const payload = buildSeatLimitPayload(currentUsers, maxUsers, audience);
    super(payload.error);
    this.name = 'SeatLimitReachedError';
    this.currentUsers = currentUsers;
    this.maxUsers = maxUsers;
    this.audience = audience;
  }

  toResponsePayload(): SeatLimitErrorPayload {
    return buildSeatLimitPayload(this.currentUsers, this.maxUsers, this.audience);
  }
}

export interface EffectiveSeatPlan {
  planId: PlanTier;
  plan: SubscriptionPlanDefinition;
  maxUsers: number;
  isPaidActive: boolean;
}

export interface SeatCapDocSnapshot {
  id?: string;
  exists?: boolean;
  data?: () => Record<string, unknown> | undefined;
}

export interface SeatCapDocRef {
  get: () => Promise<SeatCapDocSnapshot>;
  set: (payload: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<unknown>;
}

export interface SeatCapQuerySnapshot {
  docs?: SeatCapDocSnapshot[];
}

export interface SeatCapCollectionRef {
  doc: (id: string) => SeatCapDocRef;
  where?: (field: string, op: string, value: unknown) => { get: () => Promise<SeatCapQuerySnapshot> };
}

export interface SeatCapFirestoreLike {
  collection: (name: string) => SeatCapCollectionRef;
}

/**
 * Resolves the authoritative seat limit for a tenant strictly from an active
 * `/subscriptions/{tenantId}` record and `PLAN_CATALOG`.
 * Inactive/canceled/missing subscriptions always resolve to `PLAN_CATALOG.free`.
 */
export async function resolveEffectiveMaxUsers(
  db: SeatCapFirestoreLike | null | undefined,
  tenantId: string,
  options?: { subscription?: Partial<SubscriptionRecord> | null },
): Promise<EffectiveSeatPlan> {
  let sub: Partial<SubscriptionRecord> | null = options?.subscription ?? null;

  if (options?.subscription === undefined && db && typeof db.collection === 'function') {
    try {
      const subSnap = await db.collection('subscriptions').doc(tenantId).get();
      if (subSnap?.exists) {
        sub = ((typeof subSnap.data === 'function' ? subSnap.data() : null) || null) as Partial<SubscriptionRecord> | null;
      }
    } catch {
      sub = null;
    }
  }

  const hasActiveStatus =
    sub != null &&
    typeof sub.status === 'string' &&
    isSubscriptionActive(sub.status as SubscriptionRecord['status']);

  const resolvedPlanId: PlanTier =
    hasActiveStatus && isPlanTier(sub?.planId) ? sub.planId : 'free';

  const plan = PLAN_CATALOG[resolvedPlanId];

  return {
    planId: resolvedPlanId,
    plan,
    maxUsers: plan.maxUsers,
    isPaidActive: hasActiveStatus && resolvedPlanId !== 'free',
  };
}

const INACTIVE_MEMBER_STATUSES = new Set(['removed', 'disabled', 'suspended', 'deleted', 'inactive']);

export interface LiveMemberCountResult {
  count: number;
  memberUids: Set<string>;
}

/**
 * Queries the Firestore `users` collection for all active members currently
 * bound to `tenantId`.
 */
export async function countActiveTenantMembers(
  db: SeatCapFirestoreLike | null | undefined,
  tenantId: string,
): Promise<LiveMemberCountResult> {
  const memberUids = new Set<string>();
  if (!db || typeof db.collection !== 'function' || !tenantId) {
    return { count: 0, memberUids };
  }

  const usersCollection = db.collection('users');
  if (typeof usersCollection?.where !== 'function') {
    return { count: 0, memberUids };
  }

  const snapshot = await usersCollection.where('tenantId', '==', tenantId).get();
  const docs: SeatCapDocSnapshot[] = Array.isArray(snapshot?.docs) ? snapshot.docs : [];

  for (const docSnap of docs) {
    const data = typeof docSnap?.data === 'function' ? docSnap.data() || {} : {};
    if (data.tenantId !== tenantId) continue;
    const status = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';
    if (status && INACTIVE_MEMBER_STATUSES.has(status)) continue;
    const uid =
      (typeof docSnap?.id === 'string' && docSnap.id.trim()) ||
      (typeof data.uid === 'string' && data.uid.trim()) ||
      '';
    if (uid) {
      memberUids.add(uid);
    }
  }

  return { count: memberUids.size, memberUids };
}

/**
 * Reconciles `/tenants/{tenantId}.currentUsers` to the live active member count
 * in `/users` without overwriting `createdAt`.
 */
export async function reconcileTenantCurrentUsers(
  db: SeatCapFirestoreLike | null | undefined,
  tenantId: string,
  options?: { minimumCount?: number },
): Promise<{ currentUsers: number; memberUids: Set<string> }> {
  const { count, memberUids } = await countActiveTenantMembers(db, tenantId);
  const minimumCount = typeof options?.minimumCount === 'number' ? options.minimumCount : 0;
  const reconciledCount = Math.max(count, minimumCount);

  if (db && typeof db.collection === 'function' && tenantId) {
    const tenantRef = db.collection('tenants').doc(tenantId);
    const nowIso = new Date().toISOString();
    await tenantRef.set(
      {
        currentUsers: reconciledCount,
        updatedAt: nowIso,
      },
      { merge: true },
    );
  }

  return { currentUsers: reconciledCount, memberUids };
}

export interface SeatAvailabilityResult {
  allowed: true;
  currentUsers: number;
  maxUsers: number;
  planId: PlanTier;
  alreadyMember: boolean;
  memberUids: Set<string>;
}

/**
 * Checks live active member count against the tenant's effective catalog limit.
 * Throws `SeatLimitReachedError` (409) when the workspace is at or above capacity
 * and `targetUid` is not already an active member of `tenantId`.
 */
export async function assertTenantHasAvailableSeat(
  db: SeatCapFirestoreLike | null | undefined,
  tenantId: string,
  options?: {
    targetUid?: string | null;
    audience?: SeatLimitAudience;
    subscription?: Partial<SubscriptionRecord> | null;
  },
): Promise<SeatAvailabilityResult> {
  const [effectivePlan, liveMembers] = await Promise.all([
    resolveEffectiveMaxUsers(
      db,
      tenantId,
      options?.subscription !== undefined ? { subscription: options.subscription } : undefined,
    ),
    countActiveTenantMembers(db, tenantId),
  ]);

  const targetUid = typeof options?.targetUid === 'string' ? options.targetUid.trim() : '';
  const alreadyMember = Boolean(targetUid && liveMembers.memberUids.has(targetUid));

  if (!alreadyMember && liveMembers.count >= effectivePlan.maxUsers) {
    throw new SeatLimitReachedError(
      liveMembers.count,
      effectivePlan.maxUsers,
      options?.audience ?? 'admin',
    );
  }

  return {
    allowed: true,
    currentUsers: liveMembers.count,
    maxUsers: effectivePlan.maxUsers,
    planId: effectivePlan.planId,
    alreadyMember,
    memberUids: liveMembers.memberUids,
  };
}

// Per-tenant in-process async mutex queue to serialize concurrent seat checks + writes.
const tenantSeatLocks = new Map<string, Promise<void>>();

export async function withTenantSeatLock<T>(
  tenantId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = tenantId.trim() || '__default__';
  const previous = tenantSeatLocks.get(key) ?? Promise.resolve();

  let releaseCurrent: () => void = () => {};
  const currentGate = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });

  const chained = previous.then(() => currentGate);
  tenantSeatLocks.set(key, chained);

  await previous;
  try {
    return await fn();
  } finally {
    releaseCurrent();
    if (tenantSeatLocks.get(key) === chained) {
      tenantSeatLocks.delete(key);
    }
  }
}
