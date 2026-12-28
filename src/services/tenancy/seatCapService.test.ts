/**
 * ============================================================
 * FILE: src/services/tenancy/seatCapService.test.ts
 * PURPOSE:
 *   Unit tests for server-side seat-cap resolution, live member counting,
 *   per-tenant locking, and currentUsers reconciliation.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveEffectiveMaxUsers uses active /subscriptions/{tenantId} + PLAN_CATALOG
 *   - Verify countActiveTenantMembers counts live active /users docs accurately
 *   - Verify assertTenantHasAvailableSeat enforces 2-seat free cap and blocks over-cap joins
 *   - Verify reconcileTenantCurrentUsers updates currentUsers without touching createdAt
 *   - Verify withTenantSeatLock serializes concurrent operations per tenant
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SeatLimitReachedError,
  assertTenantHasAvailableSeat,
  buildSeatLimitPayload,
  countActiveTenantMembers,
  reconcileTenantCurrentUsers,
  resolveEffectiveMaxUsers,
  withTenantSeatLock,
} from './seatCapService.ts';
import { PLAN_CATALOG } from '../billing/planCatalog.ts';

function createInMemorySeatDb(initial: {
  tenants?: Record<string, Record<string, unknown>>;
  users?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
} = {}) {
  const store: Record<string, Record<string, Record<string, unknown>>> = {
    tenants: { ...(initial.tenants || {}) },
    users: { ...(initial.users || {}) },
    subscriptions: { ...(initial.subscriptions || {}) },
  };

  return {
    store,
    collection(name: string) {
      if (!store[name]) store[name] = {};
      return {
        doc(id: string) {
          return {
            async get() {
              const data = store[name][id];
              return {
                id,
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(payload: Record<string, unknown>, opts?: { merge?: boolean }) {
              if (opts?.merge && store[name][id]) {
                store[name][id] = { ...store[name][id], ...payload };
              } else {
                store[name][id] = { ...payload };
              }
            },
          };
        },
        where(field: string, op: string, value: unknown) {
          assert.equal(op, '==');
          return {
            async get() {
              const docs = Object.entries(store[name])
                .filter(([, docData]) => docData[field] === value)
                .map(([docId, docData]) => ({
                  id: docId,
                  exists: true,
                  data: () => ({ ...docData }),
                }));
              return { docs, size: docs.length, empty: docs.length === 0 };
            },
          };
        },
      };
    },
  };
}

describe('seatCapService', () => {
  it('resolves free tier (2 seats) when subscription is missing or inactive, ignoring stale tenant maxUsers', async () => {
    const db = createInMemorySeatDb({
      tenants: {
        'tenant-free': { id: 'tenant-free', maxUsers: 50, currentUsers: 1 },
        'tenant-canceled': { id: 'tenant-canceled', maxUsers: 15, currentUsers: 1 },
      },
      subscriptions: {
        'tenant-canceled': { tenantId: 'tenant-canceled', planId: 'team', status: 'canceled', maxUsers: 15 },
      },
    });

    const freePlan = await resolveEffectiveMaxUsers(db, 'tenant-free');
    assert.equal(freePlan.planId, 'free');
    assert.equal(freePlan.maxUsers, PLAN_CATALOG.free.maxUsers);
    assert.equal(freePlan.maxUsers, 2);
    assert.equal(freePlan.isPaidActive, false);

    const canceledPlan = await resolveEffectiveMaxUsers(db, 'tenant-canceled');
    assert.equal(canceledPlan.planId, 'free');
    assert.equal(canceledPlan.maxUsers, 2);
    assert.equal(canceledPlan.isPaidActive, false);
  });

  it('resolves active paid plan seat caps from PLAN_CATALOG', async () => {
    const db = createInMemorySeatDb({
      subscriptions: {
        'tenant-pro': { tenantId: 'tenant-pro', planId: 'pro', status: 'active' },
        'tenant-team': { tenantId: 'tenant-team', planId: 'team', status: 'active' },
        'tenant-ent': { tenantId: 'tenant-ent', planId: 'enterprise', status: 'active' },
      },
    });

    assert.equal((await resolveEffectiveMaxUsers(db, 'tenant-pro')).maxUsers, 5);
    assert.equal((await resolveEffectiveMaxUsers(db, 'tenant-team')).maxUsers, 15);
    assert.equal((await resolveEffectiveMaxUsers(db, 'tenant-ent')).maxUsers, 50);
  });

  it('counts only active members in users collection and ignores removed/disabled docs', async () => {
    const db = createInMemorySeatDb({
      users: {
        'u-1': { uid: 'u-1', tenantId: 'tenant-1', status: 'active' },
        'u-2': { uid: 'u-2', tenantId: 'tenant-1' },
        'u-3': { uid: 'u-3', tenantId: 'tenant-1', status: 'removed' },
        'u-4': { uid: 'u-4', tenantId: 'tenant-2', status: 'active' },
      },
    });

    const result = await countActiveTenantMembers(db, 'tenant-1');
    assert.equal(result.count, 2);
    assert.deepEqual([...result.memberUids].sort(), ['u-1', 'u-2']);
  });

  it('blocks new joins with 409 SEAT_LIMIT_REACHED when live members reach or exceed cap, while allowing existing members', async () => {
    const db = createInMemorySeatDb({
      tenants: {
        'tenant-free': { id: 'tenant-free', maxUsers: 50, currentUsers: 1 },
      },
      users: {
        'u-1': { uid: 'u-1', tenantId: 'tenant-free', status: 'active' },
        'u-2': { uid: 'u-2', tenantId: 'tenant-free', status: 'active' },
      },
    });

    // Existing member u-2 can still re-verify / update role without consuming a new seat
    const existingCheck = await assertTenantHasAvailableSeat(db, 'tenant-free', {
      targetUid: 'u-2',
      audience: 'admin',
    });
    assert.equal(existingCheck.alreadyMember, true);
    assert.equal(existingCheck.maxUsers, 2);

    // New member u-3 is blocked with 409 SEAT_LIMIT_REACHED and invitee message mentions admin
    await assert.rejects(
      async () => {
        await assertTenantHasAvailableSeat(db, 'tenant-free', {
          targetUid: 'u-3',
          audience: 'invitee',
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof SeatLimitReachedError);
        assert.equal(err.statusCode, 409);
        assert.equal(err.code, 'SEAT_LIMIT_REACHED');
        assert.equal(err.currentUsers, 2);
        assert.equal(err.maxUsers, 2);
        assert.match(err.message, /workspace administrator/i);
        const payload = err.toResponsePayload();
        assert.equal(payload.code, 'SEAT_LIMIT_REACHED');
        assert.equal(payload.upgradeRequired, true);
        return true;
      },
    );

    // Grandfathered free tenant with 3 existing members blocks 4th without deleting existing members
    db.store.users['u-grandfathered'] = { uid: 'u-grandfathered', tenantId: 'tenant-free', status: 'active' };
    await assert.rejects(
      async () => {
        await assertTenantHasAvailableSeat(db, 'tenant-free', { targetUid: 'u-4' });
      },
      (err: unknown) => {
        assert.ok(err instanceof SeatLimitReachedError);
        assert.equal(err.currentUsers, 3);
        assert.equal(err.maxUsers, 2);
        return true;
      },
    );
    assert.equal(Object.keys(db.store.users).length, 3);
  });

  it('reconciles currentUsers on /tenants/{tenantId} without overwriting createdAt', async () => {
    const originalCreatedAt = '2026-01-15T08:00:00.000Z';
    const db = createInMemorySeatDb({
      tenants: {
        'tenant-1': {
          id: 'tenant-1',
          name: 'Cape Org',
          createdAt: originalCreatedAt,
          currentUsers: 1,
          maxUsers: 2,
        },
      },
      users: {
        'u-1': { uid: 'u-1', tenantId: 'tenant-1', status: 'active' },
        'u-2': { uid: 'u-2', tenantId: 'tenant-1', status: 'active' },
      },
    });

    const reconciled = await reconcileTenantCurrentUsers(db, 'tenant-1');
    assert.equal(reconciled.currentUsers, 2);
    assert.equal(db.store.tenants['tenant-1'].currentUsers, 2);
    assert.equal(db.store.tenants['tenant-1'].createdAt, originalCreatedAt);
  });

  it('serializes concurrent joins per tenant with withTenantSeatLock so only one takes the last seat', async () => {
    const db = createInMemorySeatDb({
      tenants: {
        'tenant-race': { id: 'tenant-race', currentUsers: 1, maxUsers: 2 },
      },
      users: {
        'u-1': { uid: 'u-1', tenantId: 'tenant-race', status: 'active' },
      },
    });

    const attemptJoin = (uid: string) =>
      withTenantSeatLock('tenant-race', async () => {
        await assertTenantHasAvailableSeat(db, 'tenant-race', { targetUid: uid, audience: 'invitee' });
        await new Promise((r) => setTimeout(r, 15));
        db.store.users[uid] = { uid, tenantId: 'tenant-race', status: 'active' };
        await reconcileTenantCurrentUsers(db, 'tenant-race');
        return uid;
      });

    const [first, second] = await Promise.allSettled([attemptJoin('u-2'), attemptJoin('u-3')]);
    const fulfilled = [first, second].filter((r) => r.status === 'fulfilled');
    const rejected = [first, second].filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof SeatLimitReachedError);
    assert.equal(db.store.tenants['tenant-race'].currentUsers, 2);
  });

  it('buildSeatLimitPayload formats admin vs invitee copy cleanly', () => {
    const adminPayload = buildSeatLimitPayload(2, 2, 'admin');
    const inviteePayload = buildSeatLimitPayload(2, 2, 'invitee');
    assert.equal(adminPayload.code, 'SEAT_LIMIT_REACHED');
    assert.match(adminPayload.error, /Upgrade your plan/i);
    assert.equal(inviteePayload.code, 'SEAT_LIMIT_REACHED');
    assert.match(inviteePayload.error, /contact your workspace administrator/i);
  });
});
