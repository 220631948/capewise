/**
 * ============================================================
 * FILE: src/services/tenancy/TenantSeatService.test.ts
 * PURPOSE:
 *   Unit and concurrency test suite for centralized transactional seat
 *   enforcement (TenantSeatService) and FirestoreTenantInviteStore
 *   seat-checked creation and redemption.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveEffectiveMaxUsers derives limits from active subscriptions + PLAN_CATALOG.
 *   - Verify countPendingUnclaimedSeats counts only active unexpired unclaimed invite seats.
 *   - Verify transactional invite creation blocks excess single-use and multi-use invites (409 SEAT_LIMIT_REACHED).
 *   - Verify two concurrent redemptions for the last free seat admit exactly one user and reject the second.
 *   - Verify currentUsers increments atomically without overwriting createdAt, and releaseMemberSeatTransaction never goes negative.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SeatLimitError,
  countPendingUnclaimedSeats,
  releaseMemberSeatTransaction,
  reserveDirectMemberSeatTransaction,
  resolveEffectiveMaxUsers,
  resolveEffectivePlan,
  type SeatFirestoreLikeDb,
  type SeatFirestoreTransaction,
} from './TenantSeatService.ts';
import {
  FirestoreTenantInviteStore,
  TenantInviteService,
  type TenantInviteRecord,
} from './TenantInviteService.ts';
import { PLAN_CATALOG } from '../billing/planCatalog.ts';

interface MockDocRef {
  __colName: string;
  id: string;
}

interface MockQueryRef {
  __isQuery: true;
  colName: string;
  filters: Array<{ field: string; value: unknown }>;
  where: (field: string, op: string, value: unknown) => MockQueryRef;
  get: () => Promise<{ docs: Array<{ id: string; exists: boolean; data: () => Record<string, unknown> }> }>;
}

function createTransactionalMockFirestore(
  initial: Record<string, Record<string, Record<string, unknown>>> = {},
) {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  for (const [colName, docs] of Object.entries(initial)) {
    const col = new Map<string, Record<string, unknown>>();
    for (const [id, data] of Object.entries(docs)) {
      col.set(id, structuredClone(data));
    }
    collections.set(colName, col);
  }

  const getCol = (name: string) => {
    if (!collections.has(name)) {
      collections.set(name, new Map());
    }
    return collections.get(name)!;
  };

  // Serialize transactions just like Firestore's optimistic concurrency retry loop
  let txChain: Promise<unknown> = Promise.resolve();

  const makeQuery = (colName: string, filters: Array<{ field: string; value: unknown }> = []): MockQueryRef => ({
    __isQuery: true,
    colName,
    filters,
    where(field: string, _op: string, value: unknown) {
      return makeQuery(colName, [...filters, { field, value }]);
    },
    async get() {
      const col = getCol(colName);
      const matched = Array.from(col.entries())
        .filter(([, data]) => filters.every((f) => data[f.field] === f.value))
        .map(([id, data]) => ({
          id,
          exists: true,
          data: () => structuredClone(data),
        }));
      return { docs: matched };
    },
  });

  const db: SeatFirestoreLikeDb = {
    collection(colName: string) {
      return {
        doc(id: string) {
          return {
            __colName: colName,
            id,
            async get() {
              const data = getCol(colName).get(id);
              return {
                id,
                exists: data !== undefined,
                data: () => (data ? structuredClone(data) : undefined),
              };
            },
            async set(payload: unknown, opts?: { merge?: boolean }) {
              const col = getCol(colName);
              const record = structuredClone(payload as Record<string, unknown>);
              if (opts?.merge && col.has(id)) {
                col.set(id, { ...col.get(id)!, ...record });
              } else {
                col.set(id, record);
              }
            },
            async update(patch: Record<string, unknown>) {
              const col = getCol(colName);
              const existing = col.get(id);
              if (!existing) throw new Error(`Document ${colName}/${id} not found`);
              col.set(id, { ...existing, ...structuredClone(patch) });
            },
          };
        },
        where(field: string, _op: string, value: unknown) {
          return makeQuery(colName, [{ field, value }]);
        },
      };
    },
    async runTransaction<T>(fn: (tx: SeatFirestoreTransaction) => Promise<T>): Promise<T> {
      let result!: T;
      const run = txChain.then(async () => {
        const pendingWrites: Array<() => void> = [];
        const tx: SeatFirestoreTransaction = {
          async get(refOrQuery: unknown) {
            const maybeQuery = refOrQuery as MockQueryRef;
            if (maybeQuery?.__isQuery) {
              return maybeQuery.get();
            }
            const docRef = refOrQuery as MockDocRef;
            const data = getCol(docRef.__colName).get(docRef.id);
            return {
              exists: data !== undefined,
              data: () => (data ? structuredClone(data) : undefined),
            };
          },
          create(ref: unknown, payload: unknown) {
            const docRef = ref as MockDocRef;
            pendingWrites.push(() => {
              const col = getCol(docRef.__colName);
              if (col.has(docRef.id)) {
                throw new Error(`Document ${docRef.__colName}/${docRef.id} already exists`);
              }
              col.set(docRef.id, structuredClone(payload as Record<string, unknown>));
            });
          },
          set(ref: unknown, payload: unknown, opts?: { merge?: boolean }) {
            const docRef = ref as MockDocRef;
            pendingWrites.push(() => {
              const col = getCol(docRef.__colName);
              const record = structuredClone(payload as Record<string, unknown>);
              if (opts?.merge && col.has(docRef.id)) {
                col.set(docRef.id, { ...col.get(docRef.id)!, ...record });
              } else {
                col.set(docRef.id, record);
              }
            });
          },
          update(ref: unknown, patch: Record<string, unknown>) {
            const docRef = ref as MockDocRef;
            pendingWrites.push(() => {
              const col = getCol(docRef.__colName);
              const existing = col.get(docRef.id);
              if (!existing) throw new Error(`Document ${docRef.__colName}/${docRef.id} not found`);
              col.set(docRef.id, { ...existing, ...structuredClone(patch) });
            });
          },
        };
        result = await fn(tx);
        for (const write of pendingWrites) {
          write();
        }
      });
      txChain = run.catch(() => {});
      await run;
      return result;
    },
  };

  return { db, getCol };
}

test('resolveEffectiveMaxUsers derives limits from active subscriptions and PLAN_CATALOG, ignoring stale tenant maxUsers', () => {
  // No subscription -> free org = 2, personal = 1
  assert.strictEqual(resolveEffectiveMaxUsers(null, { workspaceType: 'organization' }), PLAN_CATALOG.free.maxUsers);
  assert.strictEqual(resolveEffectiveMaxUsers(null, { workspaceType: 'organization' }), 2);
  assert.strictEqual(resolveEffectiveMaxUsers(null, { workspaceType: 'personal' }), 1);

  // Active paid plans resolve strictly from PLAN_CATALOG
  assert.strictEqual(
    resolveEffectiveMaxUsers({ planId: 'pro', status: 'active', maxUsers: 999 }, { workspaceType: 'organization' }),
    PLAN_CATALOG.pro.maxUsers,
  );
  assert.strictEqual(
    resolveEffectiveMaxUsers({ planId: 'team', status: 'active' }, { workspaceType: 'organization' }),
    PLAN_CATALOG.team.maxUsers,
  );
  assert.strictEqual(
    resolveEffectiveMaxUsers({ planId: 'enterprise', status: 'active' }, { workspaceType: 'organization' }),
    PLAN_CATALOG.enterprise.maxUsers,
  );

  // Inactive paid subscriptions fall back to free plan (2)
  for (const status of ['canceled', 'past_due', 'incomplete'] as const) {
    assert.strictEqual(
      resolveEffectiveMaxUsers({ planId: 'enterprise', status }, { workspaceType: 'organization' }),
      PLAN_CATALOG.free.maxUsers,
    );
    assert.strictEqual(resolveEffectivePlan({ planId: 'pro', status }).planId, 'free');
  }
});

test('countPendingUnclaimedSeats counts only active unexpired unclaimed invite seats', () => {
  const now = Date.parse('2026-12-28T10:00:00.000Z');
  const future = '2026-12-30T10:00:00.000Z';
  const past = '2026-12-27T10:00:00.000Z';

  const pending = countPendingUnclaimedSeats(
    [
      { active: true, maxUses: 1, usedCount: 0, expiresAt: future }, // +1
      { active: true, maxUses: 3, usedCount: 1, expiresAt: future }, // +2
      { active: true, maxUses: 5, usedCount: 0, expiresAt: past }, // expired -> 0
      { active: true, maxUses: 5, usedCount: 0, revokedAt: past, expiresAt: future }, // revoked -> 0
      { active: false, maxUses: 5, usedCount: 0, expiresAt: future }, // inactive -> 0
    ],
    now,
  );

  assert.strictEqual(pending, 3);
});

test('free organization allows 1st invite, blocks 2nd pending invite and multi-use invites exceeding remaining capacity', async () => {
  const { db } = createTransactionalMockFirestore({
    tenants: {
      'tenant-free': {
        id: 'tenant-free',
        name: 'Free Org',
        workspaceType: 'organization',
        maxUsers: 50, // stale 50-seat default MUST be ignored!
        currentUsers: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    },
  });

  const store = new FirestoreTenantInviteStore(db, { enforceSeatLimits: true });
  const service = new TenantInviteService(store);
  const admin = { uid: 'owner-1', role: 'tenant_admin', tenantId: 'tenant-free' };

  // Multi-use invite requesting 2 seats when only 1 seat remains -> 409 SEAT_LIMIT_REACHED
  await assert.rejects(
    async () => {
      await service.createInvite(admin, { maxUses: 2, role: 'standard_user' });
    },
    (err: unknown) => {
      assert.ok(err instanceof SeatLimitError);
      assert.strictEqual(err.statusCode, 409);
      assert.strictEqual(err.code, 'SEAT_LIMIT_REACHED');
      assert.strictEqual(err.maxUsers, 2);
      assert.strictEqual(err.currentUsers, 1);
      assert.strictEqual(err.upgradeUrl, '/app/settings?tab=billing');
      return true;
    },
  );

  // First single-use invite succeeds (1 active + 1 pending = 2)
  const firstInvite = await service.createInvite(admin, {
    maxUses: 1,
    role: 'standard_user',
    targetEmail: 'second@free.org',
  });
  assert.ok(firstInvite.code.startsWith('INV-'));

  // Second pending invite is blocked with 409 SEAT_LIMIT_REACHED
  await assert.rejects(
    async () => {
      await service.createInvite(admin, {
        maxUses: 1,
        role: 'standard_user',
        targetEmail: 'third@free.org',
      });
    },
    (err: unknown) => {
      assert.ok(err instanceof SeatLimitError);
      assert.strictEqual(err.statusCode, 409);
      assert.strictEqual(err.code, 'SEAT_LIMIT_REACHED');
      assert.strictEqual(err.currentUsers, 1);
      assert.strictEqual(err.pendingSeats, 1);
      assert.strictEqual(err.maxUsers, 2);
      return true;
    },
  );
});

test('existing grandfathered free organization over 2 members keeps members active but blocks new invites', async () => {
  const { db } = createTransactionalMockFirestore({
    tenants: {
      'tenant-legacy': {
        id: 'tenant-legacy',
        name: 'Legacy Free Org',
        workspaceType: 'organization',
        maxUsers: 50,
        currentUsers: 5,
        createdAt: '2025-01-01T00:00:00.000Z',
      },
    },
  });

  const store = new FirestoreTenantInviteStore(db, { enforceSeatLimits: true });
  const service = new TenantInviteService(store);
  const admin = { uid: 'owner-1', role: 'tenant_admin', tenantId: 'tenant-legacy' };

  await assert.rejects(
    async () => {
      await service.createInvite(admin, { maxUses: 1, role: 'standard_user' });
    },
    (err: unknown) => {
      assert.ok(err instanceof SeatLimitError);
      assert.strictEqual(err.statusCode, 409);
      assert.strictEqual(err.code, 'SEAT_LIMIT_REACHED');
      assert.strictEqual(err.currentUsers, 5);
      assert.strictEqual(err.maxUsers, 2);
      return true;
    },
  );
});

test('two concurrent invite redemptions for the final free seat admit exactly one user, increment currentUsers, and preserve createdAt', async () => {
  const originalCreatedAt = '2026-01-15T08:30:00.000Z';
  const futureExpiry = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  const { db, getCol } = createTransactionalMockFirestore({
    tenants: {
      'tenant-race': {
        id: 'tenant-race',
        name: 'Race Org',
        workspaceType: 'organization',
        maxUsers: 2,
        currentUsers: 1,
        createdAt: originalCreatedAt,
      },
    },
    tenant_invites: {
      'INV-RACE1': {
        code: 'INV-RACE1',
        tenantId: 'tenant-race',
        tenantName: 'Race Org',
        role: 'standard_user',
        active: true,
        usedCount: 0,
        maxUses: 1,
        claimedBy: [],
        createdByUid: 'owner-1',
        createdAt: originalCreatedAt,
        expiresAt: futureExpiry,
      },
      'INV-RACE2': {
        code: 'INV-RACE2',
        tenantId: 'tenant-race',
        tenantName: 'Race Org',
        role: 'standard_user',
        active: true,
        usedCount: 0,
        maxUses: 1,
        claimedBy: [],
        createdByUid: 'owner-1',
        createdAt: originalCreatedAt,
        expiresAt: futureExpiry,
      },
    },
  });

  const store = new FirestoreTenantInviteStore(db, { enforceSeatLimits: true });
  const service = new TenantInviteService(store);

  const results = await Promise.allSettled([
    service.redeemInvite('INV-RACE1', { uid: 'joiner-a', email: 'a@race.org', emailVerified: true }),
    service.redeemInvite('INV-RACE2', { uid: 'joiner-b', email: 'b@race.org', emailVerified: true }),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');

  assert.strictEqual(fulfilled.length, 1, 'Exactly one concurrent redemption must succeed');
  assert.strictEqual(rejected.length, 1, 'Second concurrent redemption must be rejected');

  const rejectionErr = (rejected[0] as PromiseRejectedResult).reason;
  assert.ok(rejectionErr instanceof SeatLimitError);
  assert.strictEqual(rejectionErr.statusCode, 409);
  assert.strictEqual(rejectionErr.code, 'SEAT_LIMIT_REACHED');

  const tenantDoc = getCol('tenants').get('tenant-race');
  assert.ok(tenantDoc);
  assert.strictEqual(tenantDoc.currentUsers, 2, 'currentUsers must increment by exactly 1');
  assert.strictEqual(tenantDoc.createdAt, originalCreatedAt, 'createdAt must never be overwritten');

  // Idempotent replay by the winning user does not double-increment currentUsers
  const winnerInvite = (fulfilled[0] as PromiseFulfilledResult<{ invite: TenantInviteRecord; alreadyClaimed: boolean }>).value.invite;
  const winnerCode = winnerInvite.code;
  const winnerUid = winnerInvite.claimedBy[0];
  const replay = await service.redeemInvite(winnerCode, { uid: winnerUid });
  assert.strictEqual(replay.alreadyClaimed, true);
  assert.strictEqual(getCol('tenants').get('tenant-race')?.currentUsers, 2);
});

test('reserveDirectMemberSeatTransaction counts pending invites, supports explicit super_admin override, and releaseMemberSeatTransaction clamps at 0', async () => {
  const originalCreatedAt = '2026-02-01T00:00:00.000Z';
  const futureExpiry = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

  const { db, getCol } = createTransactionalMockFirestore({
    tenants: {
      'tenant-direct': {
        id: 'tenant-direct',
        name: 'Direct Org',
        workspaceType: 'organization',
        maxUsers: 2,
        currentUsers: 1,
        createdAt: originalCreatedAt,
      },
    },
    tenant_invites: {
      'INV-PENDING': {
        code: 'INV-PENDING',
        tenantId: 'tenant-direct',
        active: true,
        usedCount: 0,
        maxUses: 1,
        expiresAt: futureExpiry,
      },
    },
  });

  // 1 active + 1 pending = 2/2 -> direct member add blocked (even for super_admin without explicit override)
  await assert.rejects(
    async () => {
      await reserveDirectMemberSeatTransaction(db, 'tenant-direct', { isSuperAdmin: true });
    },
    (err: unknown) => {
      assert.ok(err instanceof SeatLimitError);
      assert.strictEqual(err.statusCode, 409);
      assert.strictEqual(err.code, 'SEAT_LIMIT_REACHED');
      assert.strictEqual(err.pendingSeats, 1);
      return true;
    },
  );

  // Explicit super_admin override succeeds and still increments currentUsers accurately
  const overridden = await reserveDirectMemberSeatTransaction(db, 'tenant-direct', {
    isSuperAdmin: true,
    overrideSeatLimit: true,
    overrideReason: 'Emergency support access',
  });
  assert.strictEqual(overridden.overrideApplied, true);
  assert.strictEqual(overridden.currentUsers, 2);
  assert.strictEqual(getCol('tenants').get('tenant-direct')?.createdAt, originalCreatedAt);

  // Release decrements down to 0 and never goes negative
  await releaseMemberSeatTransaction(db, 'tenant-direct');
  assert.strictEqual(getCol('tenants').get('tenant-direct')?.currentUsers, 1);
  await releaseMemberSeatTransaction(db, 'tenant-direct');
  assert.strictEqual(getCol('tenants').get('tenant-direct')?.currentUsers, 0);
  await releaseMemberSeatTransaction(db, 'tenant-direct');
  assert.strictEqual(getCol('tenants').get('tenant-direct')?.currentUsers, 0);
  assert.strictEqual(getCol('tenants').get('tenant-direct')?.createdAt, originalCreatedAt);
});
