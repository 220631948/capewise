/**
 * ============================================================
 * FILE: src/services/tenancy/TenantMembershipService.ts
 * PURPOSE:
 *   Server-managed multi-tenant membership registry and seat-limit
 *   parity service. Persists verified user-to-workspace memberships in
 *   the `tenant_memberships` collection, lazily or batch-backfills
 *   existing `users/{uid}.tenantId` bindings, and enforces live
 *   `maxUsers` capacity synced with `PLAN_CATALOG`.
 *
 * RESPONSIBILITIES:
 *   - Deterministic membership document IDs (`${uid}__${tenantId}`)
 *   - Resolve canonical subscription `PlanTier` and effective `maxUsers`
 *   - Enforce `maxUsers` seat capacity on new member activation
 *   - Lazily backfill legacy `users/{uid}` / `user_profiles/{uid}` tenant
 *     bindings into active `tenant_memberships` records
 *   - Batch backfill existing users into `tenant_memberships`
 *
 * ARCHITECTURE ROLE:
 *   Pure domain + Firestore Admin repository module consumed by
 *   `server.ts`, `src/server/routes/workspacesRoutes.ts`, and
 *   `src/server/routes/workspaceProvisioningRoutes.ts`. Dependency-injected
 *   with Firestore Admin `db` so unit tests run without live credentials.
 *
 * KEY ELEMENTS:
 *   - TenantMembershipRecord, MembershipRole, MembershipStatus
 *   - membershipDocId, normalizeMembershipRole
 *   - resolveWorkspacePlanId, resolveEffectiveMaxUsers
 *   - assertSeatCapacityForActivation, MembershipSeatLimitError
 *   - TenantMembershipService
 *
 * DEPENDENCIES:
 *   - ../billing/planCatalog.js (PLAN_CATALOG)
 *   - ../billing/types.js (PlanTier, isPlanTier, SubscriptionRecord)
 *
 * DATA FLOW:
 *   Input: Verified uid, tenantId, role, tenant/subscription snapshots
 *   Output: Persisted `tenant_memberships` records and live seat metrics
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial multi-tenant membership model, backfill, and
 *     live `maxUsers` seat-limit parity helpers.
 *
 * AI AGENT NOTES:
 *   - `tenant_memberships` is server-written only (blocked in firestore.rules).
 *   - Never trust client-supplied roles or seat limits; always derive
 *     seat ceilings from tenant/subscription records and `PLAN_CATALOG`.
 * ============================================================
 */

import { PLAN_CATALOG } from '../billing/planCatalog.js';
import { isPlanTier, type PlanTier, type SubscriptionRecord } from '../billing/types.js';

export type MembershipRole = 'standard_user' | 'tenant_admin' | 'super_admin';
export type MembershipStatus = 'active' | 'invited' | 'suspended' | 'revoked';
export type MembershipSource =
  | 'backfill'
  | 'onboard'
  | 'invite'
  | 'provisioning'
  | 'admin_add'
  | 'manual';

export interface TenantMembershipRecord {
  id: string;
  uid: string;
  tenantId: string;
  tenantName: string;
  role: MembershipRole;
  status: MembershipStatus;
  email?: string | null;
  createdAt: string;
  updatedAt: string;
  lastSwitchedAt?: string | null;
  source?: MembershipSource;
}

export interface UpsertMembershipInput {
  uid: string;
  tenantId: string;
  tenantName: string;
  role: string;
  status?: MembershipStatus;
  email?: string | null;
  source?: MembershipSource;
  lastSwitchedAt?: string | null;
  /** When true, enforces maxUsers capacity before activating a new member. */
  enforceSeatLimit?: boolean;
  /** When true, updates tenants/{tenantId}.currentUsers after activation. */
  syncTenantSeatCount?: boolean;
}

export interface BackfillHint {
  tenantId?: string | null;
  role?: string | null;
  email?: string | null;
}

export class MembershipSeatLimitError extends Error {
  readonly code = 'SEAT_LIMIT_REACHED' as const;
  readonly statusCode = 409;
  readonly upgradeRequired = true;
  readonly upgradeUrl = '/app/settings?tab=billing';
  readonly currentUsers: number;
  readonly maxUsers: number;

  constructor(currentUsers: number, maxUsers: number) {
    super(
      `Workspace seat limit reached (${currentUsers} of ${maxUsers} seats used). Upgrade your plan to add more team members.`
    );
    this.name = 'MembershipSeatLimitError';
    this.currentUsers = currentUsers;
    this.maxUsers = maxUsers;
  }
}

export const TENANT_MEMBERSHIPS_COLLECTION = 'tenant_memberships';

export function membershipDocId(uid: string, tenantId: string): string {
  return `${uid.trim()}__${tenantId.trim()}`;
}

export function normalizeMembershipRole(raw: unknown): MembershipRole {
  if (typeof raw !== 'string') return 'standard_user';
  const lowered = raw.trim().toLowerCase();
  if (lowered === 'super_admin' || lowered === 'superadmin') return 'super_admin';
  if (lowered === 'tenant_admin' || lowered === 'owner' || lowered === 'admin') return 'tenant_admin';
  return 'standard_user';
}

export function resolveWorkspacePlanId(
  tenantData?: Record<string, unknown> | null,
  subscription?: Partial<SubscriptionRecord> | null
): PlanTier {
  if (subscription?.planId && isPlanTier(subscription.planId)) {
    return subscription.planId;
  }
  if (tenantData?.planId && isPlanTier(tenantData.planId)) {
    return tenantData.planId;
  }
  const tierRaw = typeof tenantData?.tier === 'string' ? tenantData.tier.trim().toLowerCase() : '';
  if (tierRaw === 'enterprise') return 'enterprise';
  if (tierRaw === 'team') return 'team';
  if (tierRaw === 'pro' || tierRaw === 'professional') return 'pro';
  return 'free';
}

export function resolveEffectiveMaxUsers(
  tenantData?: Record<string, unknown> | null,
  subscription?: Partial<SubscriptionRecord> | null
): number {
  const planId = resolveWorkspacePlanId(tenantData, subscription);
  const planMax = PLAN_CATALOG[planId].maxUsers;

  const tenantMax = Number(tenantData?.maxUsers);
  if (Number.isFinite(tenantMax) && tenantMax > 0) {
    return Math.floor(tenantMax);
  }

  const subMax = Number(subscription?.maxUsers);
  if (Number.isFinite(subMax) && subMax > 0) {
    return Math.floor(subMax);
  }

  return planMax;
}

export function assertSeatCapacityForActivation(params: {
  currentUsers: number;
  maxUsers: number;
  alreadyActiveMember: boolean;
}): void {
  if (params.alreadyActiveMember) return;
  if (params.currentUsers >= params.maxUsers) {
    throw new MembershipSeatLimitError(params.currentUsers, params.maxUsers);
  }
}

function nonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function coerceIsoTimestamp(value: unknown, fallbackIso: string): string {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof (value as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (value as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return fallbackIso;
    }
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return fallbackIso;
}

export class TenantMembershipService {
  constructor(private readonly db: any) {}

  async getMembership(uid: string, tenantId: string): Promise<TenantMembershipRecord | null> {
    if (!this.db) return null;
    const cleanUid = uid.trim();
    const cleanTenantId = tenantId.trim();
    if (!cleanUid || !cleanTenantId) return null;

    const id = membershipDocId(cleanUid, cleanTenantId);
    const snap = await this.db.collection(TENANT_MEMBERSHIPS_COLLECTION).doc(id).get();
    if (!snap?.exists) return null;
    const data = snap.data() || {};
    return this.hydrateRecord(snap.id || id, data);
  }

  async listActiveMembershipsForUser(uid: string): Promise<TenantMembershipRecord[]> {
    if (!this.db) return [];
    const cleanUid = uid.trim();
    if (!cleanUid) return [];

    const col = this.db.collection(TENANT_MEMBERSHIPS_COLLECTION);
    if (typeof col?.where !== 'function') return [];

    const snap = await col.where('uid', '==', cleanUid).get();
    const docs = Array.isArray(snap?.docs) ? snap.docs : [];
    const records: TenantMembershipRecord[] = [];
    for (const doc of docs) {
      const data = typeof doc.data === 'function' ? doc.data() || {} : {};
      const record = this.hydrateRecord(doc.id, data);
      if (record.status === 'active' && record.tenantId) {
        records.push(record);
      }
    }

    // Deterministic ordering by tenantName, then tenantId
    records.sort((a, b) =>
      a.tenantName.localeCompare(b.tenantName) || a.tenantId.localeCompare(b.tenantId)
    );
    return records;
  }

  async countActiveMembersForTenant(tenantId: string): Promise<number | null> {
    if (!this.db) return null;
    const cleanTenantId = tenantId.trim();
    if (!cleanTenantId) return null;

    const col = this.db.collection(TENANT_MEMBERSHIPS_COLLECTION);
    if (typeof col?.where !== 'function') return null;

    try {
      const snap = await col.where('tenantId', '==', cleanTenantId).get();
      const docs = Array.isArray(snap?.docs) ? snap.docs : [];
      let activeCount = 0;
      for (const doc of docs) {
        const data = typeof doc.data === 'function' ? doc.data() || {} : {};
        if ((data.status || 'active') === 'active') {
          activeCount += 1;
        }
      }
      return activeCount;
    } catch {
      return null;
    }
  }

  async upsertMembership(input: UpsertMembershipInput): Promise<{
    membership: TenantMembershipRecord;
    newlyActivated: boolean;
  }> {
    if (!this.db) {
      throw new Error('Firestore database not initialized');
    }

    const cleanUid = input.uid.trim();
    const cleanTenantId = input.tenantId.trim();
    if (!cleanUid || !cleanTenantId) {
      throw new Error('uid and tenantId are required for membership upsert');
    }

    const id = membershipDocId(cleanUid, cleanTenantId);
    const docRef = this.db.collection(TENANT_MEMBERSHIPS_COLLECTION).doc(id);
    const existingSnap = await docRef.get();
    const existingData = existingSnap?.exists ? (existingSnap.data() || {}) : null;
    const alreadyActiveMember = existingData?.status === 'active';
    const nextStatus: MembershipStatus = input.status || 'active';

    const tenantRef = this.db.collection('tenants').doc(cleanTenantId);
    let tenantData: Record<string, unknown> | null = null;
    let currentUsers = 0;

    if (input.enforceSeatLimit && nextStatus === 'active' && !alreadyActiveMember) {
      const [tenantSnap, subSnap, activeCount] = await Promise.all([
        tenantRef.get().catch(() => null),
        this.db.collection('subscriptions').doc(cleanTenantId).get().catch(() => null),
        this.countActiveMembersForTenant(cleanTenantId),
      ]);
      tenantData = tenantSnap?.exists ? (tenantSnap.data() || {}) : {};
      const subData = subSnap?.exists ? (subSnap.data() as Partial<SubscriptionRecord>) : null;
      const maxUsers = resolveEffectiveMaxUsers(tenantData, subData);
      const storedCurrent = Number(tenantData?.currentUsers ?? 0);
      currentUsers = Math.max(
        Number.isFinite(storedCurrent) ? storedCurrent : 0,
        activeCount ?? 0
      );
      assertSeatCapacityForActivation({
        currentUsers,
        maxUsers,
        alreadyActiveMember,
      });
    }

    const nowIso = new Date().toISOString();
    const normalizedRole = normalizeMembershipRole(input.role);
    const record: TenantMembershipRecord = {
      id,
      uid: cleanUid,
      tenantId: cleanTenantId,
      tenantName: nonEmptyString(input.tenantName) || existingData?.tenantName || cleanTenantId,
      role: normalizedRole,
      status: nextStatus,
      email: input.email !== undefined ? input.email : (existingData?.email ?? null),
      createdAt: coerceIsoTimestamp(existingData?.createdAt, nowIso),
      updatedAt: nowIso,
      lastSwitchedAt:
        input.lastSwitchedAt !== undefined
          ? input.lastSwitchedAt
          : (existingData?.lastSwitchedAt ?? null),
      source: input.source || existingData?.source || 'manual',
    };

    await docRef.set(record, { merge: true });

    const newlyActivated = nextStatus === 'active' && !alreadyActiveMember;
    if (newlyActivated && input.syncTenantSeatCount) {
      try {
        if (!tenantData) {
          const tenantSnap = await tenantRef.get().catch(() => null);
          tenantData = tenantSnap?.exists ? (tenantSnap.data() || {}) : null;
        }
        const activeCount = await this.countActiveMembersForTenant(cleanTenantId);
        const storedCurrent = Number(tenantData?.currentUsers ?? 0);
        const nextCurrentUsers = Math.max(
          (Number.isFinite(storedCurrent) ? storedCurrent : 0) + 1,
          activeCount ?? 1
        );
        await tenantRef.set(
          {
            currentUsers: nextCurrentUsers,
            updatedAt: nowIso,
          },
          { merge: true }
        );
      } catch {
        // Non-fatal if tenant doc sync fails in a minimal environment.
      }
    }

    return { membership: record, newlyActivated };
  }

  /**
   * Lazily backfills an existing `users/{uid}.tenantId` (or `user_profiles/{uid}.tenantId`)
   * binding into an active `tenant_memberships/{uid}__{tenantId}` record.
   * Safe to call repeatedly; strictly idempotent.
   */
  async ensureBackfilledMembershipForUser(
    uid: string,
    hint?: BackfillHint
  ): Promise<TenantMembershipRecord | null> {
    if (!this.db) return null;
    const cleanUid = uid.trim();
    if (!cleanUid) return null;

    const [userSnap, profileSnap] = await Promise.all([
      this.db.collection('users').doc(cleanUid).get().catch(() => null),
      this.db.collection('user_profiles').doc(cleanUid).get().catch(() => null),
    ]);

    const userData = userSnap?.exists ? (userSnap.data() || {}) : null;
    const profileData = profileSnap?.exists ? (profileSnap.data() || {}) : null;

    const boundTenantId =
      nonEmptyString(userData?.tenantId) ||
      nonEmptyString(profileData?.tenantId) ||
      nonEmptyString(hint?.tenantId);

    if (!boundTenantId) return null;

    const existing = await this.getMembership(cleanUid, boundTenantId);
    if (existing) return existing;

    const tenantSnap = await this.db
      .collection('tenants')
      .doc(boundTenantId)
      .get()
      .catch(() => null);
    const tenantData = tenantSnap?.exists ? (tenantSnap.data() || {}) : null;

    const resolvedTenantName =
      nonEmptyString(tenantData?.name) ||
      nonEmptyString(profileData?.tenantName) ||
      boundTenantId;

    const rawRole =
      nonEmptyString(userData?.role) ||
      (Array.isArray(userData?.roles) ? nonEmptyString(userData.roles[0]) : '') ||
      nonEmptyString(profileData?.role) ||
      nonEmptyString(hint?.role) ||
      'standard_user';

    const resolvedEmail =
      nonEmptyString(userData?.email) ||
      nonEmptyString(profileData?.email) ||
      nonEmptyString(hint?.email) ||
      null;

    const { membership } = await this.upsertMembership({
      uid: cleanUid,
      tenantId: boundTenantId,
      tenantName: resolvedTenantName,
      role: rawRole,
      status: 'active',
      email: resolvedEmail,
      source: 'backfill',
    });

    return membership;
  }

  /**
   * Batch-backfills existing `users/{uid}.tenantId` bindings into active
   * `tenant_memberships` records. Idempotent: skips users who already have
   * a membership document for their bound tenant.
   */
  async backfillAllUserMemberships(options?: {
    limit?: number;
    dryRun?: boolean;
  }): Promise<{ scanned: number; created: number; skipped: number }> {
    if (!this.db) return { scanned: 0, created: 0, skipped: 0 };

    const limit = options?.limit ?? 500;
    const dryRun = options?.dryRun === true;
    const usersSnap = await this.db.collection('users').limit(limit).get();
    const docs = Array.isArray(usersSnap?.docs) ? usersSnap.docs : [];

    let scanned = 0;
    let created = 0;
    let skipped = 0;

    for (const userDoc of docs) {
      scanned += 1;
      const userData = typeof userDoc.data === 'function' ? userDoc.data() || {} : {};
      const uid = nonEmptyString(userData.uid) || nonEmptyString(userDoc.id);
      const tenantId = nonEmptyString(userData.tenantId);

      if (!uid || !tenantId) {
        skipped += 1;
        continue;
      }

      const existing = await this.getMembership(uid, tenantId);
      if (existing) {
        skipped += 1;
        continue;
      }

      if (dryRun) {
        created += 1;
        continue;
      }

      const tenantSnap = await this.db
        .collection('tenants')
        .doc(tenantId)
        .get()
        .catch(() => null);
      const tenantData = tenantSnap?.exists ? (tenantSnap.data() || {}) : null;
      const tenantName = nonEmptyString(tenantData?.name) || tenantId;
      const rawRole =
        nonEmptyString(userData.role) ||
        (Array.isArray(userData.roles) ? nonEmptyString(userData.roles[0]) : '') ||
        'standard_user';

      await this.upsertMembership({
        uid,
        tenantId,
        tenantName,
        role: rawRole,
        status: 'active',
        email: nonEmptyString(userData.email) || null,
        source: 'backfill',
      });
      created += 1;
    }

    return { scanned, created, skipped };
  }

  private hydrateRecord(id: string, data: Record<string, unknown>): TenantMembershipRecord {
    const nowIso = new Date().toISOString();
    const statusRaw = typeof data.status === 'string' ? data.status.trim().toLowerCase() : 'active';
    const status: MembershipStatus =
      statusRaw === 'invited' || statusRaw === 'suspended' || statusRaw === 'revoked'
        ? statusRaw
        : 'active';

    const sourceRaw = typeof data.source === 'string' ? data.source.trim() : '';
    const source: MembershipSource =
      sourceRaw === 'backfill' ||
      sourceRaw === 'onboard' ||
      sourceRaw === 'invite' ||
      sourceRaw === 'provisioning' ||
      sourceRaw === 'admin_add' ||
      sourceRaw === 'manual'
        ? sourceRaw
        : 'manual';

    return {
      id,
      uid: nonEmptyString(data.uid),
      tenantId: nonEmptyString(data.tenantId),
      tenantName: nonEmptyString(data.tenantName) || nonEmptyString(data.tenantId),
      role: normalizeMembershipRole(data.role),
      status,
      email: nonEmptyString(data.email) || null,
      createdAt: coerceIsoTimestamp(data.createdAt, nowIso),
      updatedAt: coerceIsoTimestamp(data.updatedAt, nowIso),
      lastSwitchedAt: data.lastSwitchedAt ? coerceIsoTimestamp(data.lastSwitchedAt, nowIso) : null,
      source,
    };
  }
}
