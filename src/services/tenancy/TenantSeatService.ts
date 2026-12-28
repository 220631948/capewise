/**
 * ============================================================
 * FILE: src/services/tenancy/TenantSeatService.ts
 * PURPOSE:
 *   Centralized transactional seat authority and plan catalog limit
 *   resolver for CapeWise workspaces. Ensures all invite creation,
 *   invite redemption, direct member creation, workspace upgrade, and
 *   member removal flows enforce PLAN_CATALOG seat caps atomically.
 *
 * RESPONSIBILITIES:
 *   - Resolve effective tenant maxUsers strictly from active
 *     /subscriptions/{tenantId} records and PLAN_CATALOG (never
 *     trusting stale tenantData.maxUsers defaults).
 *   - Count active members plus unclaimed seats on active unexpired
 *     invites when validating invite creation or direct member adds.
 *   - Atomically reserve and release tenant seats inside Firestore
 *     transactions without overwriting tenants/{tenantId}.createdAt.
 *   - Provide structured HTTP 409 SEAT_LIMIT_REACHED errors with
 *     usage metrics and upgradeUrl for client error handling.
 *
 * ARCHITECTURE ROLE:
 *   Shared tenancy domain authority consumed by TenantInviteService,
 *   tenantSeatRoutes, and server.ts invite/member/billing endpoints.
 *
 * KEY ELEMENTS:
 *   - SeatLimitError
 *   - resolveEffectivePlan, resolveEffectiveMaxUsers
 *   - normalizeCurrentUsers, countPendingUnclaimedSeats
 *   - createInviteWithSeatCheckTransaction
 *   - reserveDirectMemberSeatTransaction, releaseMemberSeatTransaction
 *
 * DEPENDENCIES:
 *   - ../billing/planCatalog.ts (PLAN_CATALOG, SubscriptionPlanDefinition)
 *   - ../billing/types.ts (isPlanTier, isSubscriptionActive, PlanTier, SubscriptionRecord)
 *
 * DATA FLOW:
 *   Input: Firestore db instance, tenantId, subscription/invite records, override options
 *   Output: Transactional seat reservation results or SeatLimitError (HTTP 409)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial centralized transactional seat authority enforcing PLAN_CATALOG limits.
 * ============================================================
 */

import type { Firestore } from 'firebase-admin/firestore';
import { PLAN_CATALOG, type SubscriptionPlanDefinition } from '../billing/planCatalog.ts';
import {
  isPlanTier,
  isSubscriptionActive,
  type PlanTier,
  type SubscriptionRecord,
} from '../billing/types.ts';

export const SEAT_LIMIT_UPGRADE_URL = '/app/settings?tab=billing';

export interface SeatLimitErrorDetails {
  currentUsers: number;
  maxUsers: number;
  pendingSeats?: number;
  reservedSeats?: number;
  remainingSeats?: number;
  requestedSeats?: number;
  upgradeUrl?: string;
}

export class SeatLimitError extends Error {
  readonly statusCode = 409 as const;
  readonly code = 'SEAT_LIMIT_REACHED' as const;
  readonly upgradeRequired = true as const;
  readonly currentUsers: number;
  readonly maxUsers: number;
  readonly pendingSeats: number;
  readonly reservedSeats: number;
  readonly remainingSeats: number;
  readonly requestedSeats: number;
  readonly upgradeUrl: string;

  constructor(message: string, details: SeatLimitErrorDetails) {
    super(message);
    this.name = 'SeatLimitError';
    this.currentUsers = details.currentUsers;
    this.maxUsers = details.maxUsers;
    this.pendingSeats = details.pendingSeats ?? 0;
    this.reservedSeats = details.reservedSeats ?? this.currentUsers + this.pendingSeats;
    this.remainingSeats = details.remainingSeats ?? Math.max(0, this.maxUsers - this.reservedSeats);
    this.requestedSeats = details.requestedSeats ?? 1;
    this.upgradeUrl = details.upgradeUrl ?? SEAT_LIMIT_UPGRADE_URL;
  }

  toResponseBody(): {
    error: string;
    code: 'SEAT_LIMIT_REACHED';
    upgradeRequired: true;
    upgradeUrl: string;
    currentUsers: number;
    pendingSeats: number;
    reservedSeats: number;
    maxUsers: number;
    remainingSeats: number;
  } {
    return {
      error: this.message,
      code: this.code,
      upgradeRequired: true,
      upgradeUrl: this.upgradeUrl,
      currentUsers: this.currentUsers,
      pendingSeats: this.pendingSeats,
      reservedSeats: this.reservedSeats,
      maxUsers: this.maxUsers,
      remainingSeats: this.remainingSeats,
    };
  }
}

export class TenantSeatError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, code: string, statusCode = 400) {
    super(message);
    this.name = 'TenantSeatError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface EffectivePlanResolution {
  planId: PlanTier;
  plan: SubscriptionPlanDefinition;
  isActivePaid: boolean;
}

/**
 * Resolves the authoritative plan tier from a tenant's /subscriptions/{tenantId} record.
 * Inactive (canceled, past_due, incomplete) or missing subscriptions fall back to the free plan.
 */
export function resolveEffectivePlan(
  subscription: Partial<SubscriptionRecord> | null | undefined,
): EffectivePlanResolution {
  if (
    subscription &&
    subscription.status &&
    isSubscriptionActive(subscription.status) &&
    isPlanTier(subscription.planId)
  ) {
    const planId = subscription.planId;
    return {
      planId,
      plan: PLAN_CATALOG[planId],
      isActivePaid: planId !== 'free',
    };
  }

  return {
    planId: 'free',
    plan: PLAN_CATALOG.free,
    isActivePaid: false,
  };
}

/**
 * Resolves the authoritative seat limit for a tenant strictly from its active
 * subscription and PLAN_CATALOG, ignoring any stale tenantData.maxUsers value.
 */
export function resolveEffectiveMaxUsers(
  subscription: Partial<SubscriptionRecord> | null | undefined,
  tenantData?: { workspaceType?: unknown } | null,
): number {
  const { plan, isActivePaid } = resolveEffectivePlan(subscription);
  if (isActivePaid) {
    return plan.maxUsers;
  }
  if (tenantData?.workspaceType === 'personal') {
    return 1;
  }
  return PLAN_CATALOG.free.maxUsers;
}

/**
 * Normalizes a tenant's stored currentUsers value into a non-negative integer.
 */
export function normalizeCurrentUsers(raw: unknown, fallback = 1): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.floor(raw));
  }
  return Math.max(0, Math.floor(fallback));
}

export interface InviteLikeRecord {
  active?: boolean;
  revokedAt?: string | null;
  expiresAt?: string | null;
  usedCount?: number;
  maxUses?: number;
  claimsCount?: number;
  maxClaims?: number;
}

/**
 * Sums unclaimed seats across active, non-revoked, unexpired invitations.
 */
export function countPendingUnclaimedSeats(
  invites: Iterable<InviteLikeRecord>,
  nowMs: number = Date.now(),
): number {
  let pending = 0;
  for (const inv of invites) {
    if (!inv || inv.active !== true || inv.revokedAt) {
      continue;
    }
    if (inv.expiresAt) {
      const expiresAtMs = Date.parse(inv.expiresAt);
      if (Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs) {
        continue;
      }
    }
    const maxUses =
      typeof inv.maxUses === 'number' && Number.isFinite(inv.maxUses)
        ? inv.maxUses
        : typeof inv.maxClaims === 'number' && Number.isFinite(inv.maxClaims)
          ? inv.maxClaims
          : 1;
    const usedCount =
      typeof inv.usedCount === 'number' && Number.isFinite(inv.usedCount)
        ? inv.usedCount
        : typeof inv.claimsCount === 'number' && Number.isFinite(inv.claimsCount)
          ? inv.claimsCount
          : 0;
    const unclaimed = Math.max(0, Math.floor(maxUses) - Math.max(0, Math.floor(usedCount)));
    pending += unclaimed;
  }
  return pending;
}

export interface SeatOverrideOptions {
  isSuperAdmin?: boolean;
  overrideSeatLimit?: boolean;
  overrideReason?: string;
}

export interface SeatCapacitySnapshot {
  currentUsers: number;
  pendingSeats: number;
  reservedSeats: number;
  maxUsers: number;
  remainingSeats: number;
  overrideApplied: boolean;
}

export interface SeatFirestoreDocSnapshot {
  exists: boolean;
  data: () => Record<string, unknown> | undefined;
}

export interface SeatFirestoreQuerySnapshot {
  docs: Array<{ data?: () => Record<string, unknown> } | Record<string, unknown>>;
}

export interface SeatFirestoreDocRef {
  get?: () => Promise<SeatFirestoreDocSnapshot>;
  create?: (data: unknown) => Promise<unknown>;
  set?: (data: unknown, opts?: { merge?: boolean }) => Promise<unknown>;
  update?: (data: Record<string, unknown>) => Promise<unknown>;
}

export interface SeatFirestoreQuery {
  where: (field: string, op: string, value: unknown) => SeatFirestoreQuery;
  get: () => Promise<SeatFirestoreQuerySnapshot>;
}

export interface SeatFirestoreTransaction {
  get: (refOrQuery: SeatFirestoreDocRef | SeatFirestoreQuery) => Promise<SeatFirestoreDocSnapshot | SeatFirestoreQuerySnapshot>;
  create?: (ref: SeatFirestoreDocRef, data: unknown) => unknown;
  set: (ref: SeatFirestoreDocRef, data: unknown, opts?: { merge?: boolean }) => unknown;
  update: (ref: SeatFirestoreDocRef, data: Record<string, unknown>) => unknown;
}

export interface SeatFirestoreLikeDb {
  collection: (name: string) => {
    doc: (id: string) => SeatFirestoreDocRef;
    where?: (field: string, op: string, value: unknown) => SeatFirestoreQuery;
  };
  runTransaction: <T>(fn: (tx: SeatFirestoreTransaction) => Promise<T>) => Promise<T>;
}

export type SeatFirestoreDb = Firestore | SeatFirestoreLikeDb;

function asSeatDb(db: SeatFirestoreDb): SeatFirestoreLikeDb {
  return db as unknown as SeatFirestoreLikeDb;
}

/**
 * Queries active invites for a tenant inside a Firestore transaction when supported,
 * falling back gracefully for minimal test mocks.
 */
export async function readActiveTenantInvitesInTx(
  db: SeatFirestoreDb,
  tx: SeatFirestoreTransaction,
  tenantId: string,
): Promise<InviteLikeRecord[]> {
  const col = asSeatDb(db).collection('tenant_invites');
  if (typeof col?.where !== 'function') {
    return [];
  }
  const query = col.where('tenantId', '==', tenantId).where('active', '==', true);
  const snap = (typeof tx?.get === 'function' ? await tx.get(query) : await query.get()) as SeatFirestoreQuerySnapshot;
  if (!snap || !Array.isArray(snap.docs)) {
    return [];
  }
  return snap.docs.map((d) =>
    (typeof (d as { data?: () => Record<string, unknown> }).data === 'function'
      ? (d as { data: () => Record<string, unknown> }).data()
      : d) as InviteLikeRecord,
  );
}

function buildSeatLimitMessage(
  currentUsers: number,
  pendingSeats: number,
  maxUsers: number,
  requestedSeats: number,
): string {
  const reservedSeats = currentUsers + pendingSeats;
  if (pendingSeats > 0) {
    if (requestedSeats > 1) {
      return `Cannot reserve ${requestedSeats} invite seats (${currentUsers} active + ${pendingSeats} pending of ${maxUsers} seats). Upgrade your plan to add more team members.`;
    }
    return `Workspace seat limit reached (${currentUsers} active + ${pendingSeats} pending of ${maxUsers} seats used). Upgrade your plan to add more team members.`;
  }
  if (requestedSeats > 1) {
    return `Cannot reserve ${requestedSeats} invite seats (${reservedSeats} of ${maxUsers} seats used). Upgrade your plan to add more team members.`;
  }
  return `Workspace seat limit reached (${currentUsers} of ${maxUsers} seats used). Upgrade your plan to add more team members.`;
}

/**
 * Atomically checks tenant seat capacity (active members + pending unclaimed invite seats)
 * and persists a new invitation document inside a single Firestore transaction.
 */
export async function createInviteWithSeatCheckTransaction<T extends { code: string; tenantId: string; maxUses: number }>(
  db: SeatFirestoreDb | null | undefined,
  invite: T,
  options: SeatOverrideOptions = {},
): Promise<{ invite: T; seatSnapshot: SeatCapacitySnapshot }> {
  if (!db) {
    throw new TenantSeatError('Database not initialized', 'STORE_UNAVAILABLE', 500);
  }

  const seatDb = asSeatDb(db);
  const cleanCode = invite.code.trim().toUpperCase();
  const tenantRef = seatDb.collection('tenants').doc(invite.tenantId);
  const subRef = seatDb.collection('subscriptions').doc(invite.tenantId);
  const inviteRef = seatDb.collection('tenant_invites').doc(cleanCode);

  return seatDb.runTransaction(async (tx: SeatFirestoreTransaction) => {
    const [tenantSnap, subSnap, existingInviteSnap, activeInvites] = (await Promise.all([
      tx.get(tenantRef),
      tx.get(subRef),
      tx.get(inviteRef),
      readActiveTenantInvitesInTx(seatDb, tx, invite.tenantId),
    ])) as [SeatFirestoreDocSnapshot, SeatFirestoreDocSnapshot, SeatFirestoreDocSnapshot, InviteLikeRecord[]];

    if (!tenantSnap?.exists) {
      throw new TenantSeatError('Tenant not found', 'TENANT_NOT_FOUND', 404);
    }

    if (existingInviteSnap?.exists) {
      throw new TenantSeatError('Invite code collision detected; retry creation', 'INVITE_CODE_COLLISION', 409);
    }

    const tenantData = tenantSnap.data() || {};
    const subData = subSnap?.exists ? (subSnap.data() as Partial<SubscriptionRecord>) : null;
    const maxUsers = resolveEffectiveMaxUsers(subData, tenantData);
    const currentUsers = normalizeCurrentUsers(tenantData.currentUsers, 1);
    const pendingSeats = countPendingUnclaimedSeats(activeInvites);
    const reservedSeats = currentUsers + pendingSeats;
    const remainingSeats = Math.max(0, maxUsers - reservedSeats);
    const requestedSeats = Math.max(1, Math.floor(invite.maxUses));
    const allowOverride = options.isSuperAdmin === true && options.overrideSeatLimit === true;

    if (!allowOverride && (remainingSeats <= 0 || requestedSeats > remainingSeats)) {
      throw new SeatLimitError(
        buildSeatLimitMessage(currentUsers, pendingSeats, maxUsers, requestedSeats),
        {
          currentUsers,
          pendingSeats,
          reservedSeats,
          maxUsers,
          remainingSeats,
          requestedSeats,
        },
      );
    }

    if (typeof tx.create === 'function') {
      tx.create(inviteRef, invite);
    } else {
      tx.set(inviteRef, invite);
    }

    return {
      invite,
      seatSnapshot: {
        currentUsers,
        pendingSeats: pendingSeats + requestedSeats,
        reservedSeats: reservedSeats + requestedSeats,
        maxUsers,
        remainingSeats: Math.max(0, maxUsers - (reservedSeats + requestedSeats)),
        overrideApplied: allowOverride && (remainingSeats <= 0 || requestedSeats > remainingSeats),
      },
    };
  });
}

/**
 * Atomically checks tenant seat capacity (active members + pending unclaimed invite seats)
 * and increments tenants/{tenantId}.currentUsers by 1 inside a Firestore transaction.
 * Never overwrites tenants/{tenantId}.createdAt.
 */
export async function reserveDirectMemberSeatTransaction(
  db: SeatFirestoreDb | null | undefined,
  tenantId: string,
  options: SeatOverrideOptions = {},
): Promise<SeatCapacitySnapshot> {
  if (!db) {
    throw new TenantSeatError('Database not initialized', 'STORE_UNAVAILABLE', 500);
  }

  const seatDb = asSeatDb(db);
  const tenantRef = seatDb.collection('tenants').doc(tenantId);
  const subRef = seatDb.collection('subscriptions').doc(tenantId);

  return seatDb.runTransaction(async (tx: SeatFirestoreTransaction) => {
    const [tenantSnap, subSnap, activeInvites] = (await Promise.all([
      tx.get(tenantRef),
      tx.get(subRef),
      readActiveTenantInvitesInTx(seatDb, tx, tenantId),
    ])) as [SeatFirestoreDocSnapshot, SeatFirestoreDocSnapshot, InviteLikeRecord[]];

    if (!tenantSnap?.exists) {
      throw new TenantSeatError('Tenant not found', 'TENANT_NOT_FOUND', 404);
    }

    const tenantData = tenantSnap.data() || {};
    const subData = subSnap?.exists ? (subSnap.data() as Partial<SubscriptionRecord>) : null;
    const maxUsers = resolveEffectiveMaxUsers(subData, tenantData);
    const currentUsers = normalizeCurrentUsers(tenantData.currentUsers, 1);
    const pendingSeats = countPendingUnclaimedSeats(activeInvites);
    const reservedSeats = currentUsers + pendingSeats;
    const remainingSeats = Math.max(0, maxUsers - reservedSeats);
    const allowOverride = options.isSuperAdmin === true && options.overrideSeatLimit === true;

    if (!allowOverride && remainingSeats <= 0) {
      throw new SeatLimitError(
        buildSeatLimitMessage(currentUsers, pendingSeats, maxUsers, 1),
        {
          currentUsers,
          pendingSeats,
          reservedSeats,
          maxUsers,
          remainingSeats,
          requestedSeats: 1,
        },
      );
    }

    const nextCurrentUsers = currentUsers + 1;
    const nowIso = new Date().toISOString();
    tx.update(tenantRef, {
      currentUsers: nextCurrentUsers,
      updatedAt: nowIso,
    });

    return {
      currentUsers: nextCurrentUsers,
      pendingSeats,
      reservedSeats: nextCurrentUsers + pendingSeats,
      maxUsers,
      remainingSeats: Math.max(0, maxUsers - (nextCurrentUsers + pendingSeats)),
      overrideApplied: allowOverride && remainingSeats <= 0,
    };
  });
}

/**
 * Atomically decrements tenants/{tenantId}.currentUsers by 1, clamped at 0.
 * Never overwrites tenants/{tenantId}.createdAt.
 */
export async function releaseMemberSeatTransaction(
  db: SeatFirestoreDb | null | undefined,
  tenantId: string,
): Promise<{ currentUsers: number }> {
  if (!db) {
    throw new TenantSeatError('Database not initialized', 'STORE_UNAVAILABLE', 500);
  }

  const seatDb = asSeatDb(db);
  const tenantRef = seatDb.collection('tenants').doc(tenantId);

  return seatDb.runTransaction(async (tx: SeatFirestoreTransaction) => {
    const tenantSnap = (await tx.get(tenantRef)) as SeatFirestoreDocSnapshot;
    if (!tenantSnap?.exists) {
      return { currentUsers: 0 };
    }
    const tenantData = tenantSnap.data() || {};
    const currentUsers = normalizeCurrentUsers(tenantData.currentUsers, 0);
    const nextCurrentUsers = Math.max(0, currentUsers - 1);
    tx.update(tenantRef, {
      currentUsers: nextCurrentUsers,
      updatedAt: new Date().toISOString(),
    });
    return { currentUsers: nextCurrentUsers };
  });
}
