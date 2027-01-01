/**
 * ============================================================
 * FILE: scripts/subscription-store.test.ts
 * PURPOSE:
 *   Test suite for Task 2: Firestore SubscriptionStore (DI fake, atomic quotas).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SubscriptionStore, countActiveTenantUsers } from '../src/services/billing/SubscriptionStore.js';
import type { SubscriptionRecord } from '../src/services/billing/types.js';

interface FakeDoc {
  data: Record<string, unknown> | null;
}

function createFakeFirestore() {
  const store = new Map<string, Record<string, unknown>>();

  return {
    collection: (collName: string) => ({
      doc: (docId: string) => {
        const key = `${collName}/${docId}`;
        return {
          get: async () => ({
            exists: store.has(key),
            data: () => store.get(key) || null,
          }),
          set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
            if (options?.merge && store.has(key)) {
              store.set(key, { ...store.get(key), ...data });
            } else {
              store.set(key, { ...data });
            }
          },
        };
      },
    }),
    runTransaction: async <T>(updateFunction: (transaction: any) => Promise<T>): Promise<T> => {
      const transaction = {
        get: async (ref: any) => ref.get(),
        set: (ref: any, data: any, options?: any) => ref.set(data, options),
        update: (ref: any, data: any) => ref.set(data, { merge: true }),
      };
      return updateFunction(transaction);
    },
    _rawStore: store,
  };
}

test('SubscriptionStore: getSubscription returns null for missing tenant', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });

  const result = await subStore.getSubscription('non-existent');
  assert.equal(result, null);
});

test('SubscriptionStore: upsertSubscription stores and retrieves properly', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });

  await subStore.upsertSubscription({
    tenantId: 'tenant-abc',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-10-15T00:00:00Z',
    currentPeriodEnd: '2026-11-15T00:00:00Z',
    exportQuota: 50,
    exportsUsed: 0,
    updatedAt: new Date().toISOString(),
  });

  const sub = await subStore.getSubscription('tenant-abc');
  assert.ok(sub);
  assert.equal(sub.tenantId, 'tenant-abc');
  assert.equal(sub.planId, 'pro');
  assert.equal(sub.exportQuota, 50);
  assert.equal(sub.exportsUsed, 0);
});

test('SubscriptionStore: recordExportUsage tracks quota and rejects when exhausted', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });
  const now = new Date('2026-10-20T00:00:00Z');

  await subStore.upsertSubscription({
    tenantId: 'tenant-quota',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-10-15T00:00:00Z',
    currentPeriodEnd: '2026-11-15T00:00:00Z',
    exportQuota: 2,
    exportsUsed: 0,
    updatedAt: new Date().toISOString(),
  });

  // 1st export
  const use1 = await subStore.recordExportUsage('tenant-quota', { now });
  assert.equal(use1.allowed, true);
  assert.equal(use1.remaining, 1);

  // 2nd export (exhausting limit)
  const use2 = await subStore.recordExportUsage('tenant-quota', { now });
  assert.equal(use2.allowed, true);
  assert.equal(use2.remaining, 0);

  // 3rd export (should be rejected)
  const use3 = await subStore.recordExportUsage('tenant-quota', { now });
  assert.equal(use3.allowed, false);
  assert.equal(use3.remaining, 0);
});

test('SubscriptionStore: resetBillingCycleUsage resets usage and updates period', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });

  await subStore.upsertSubscription({
    tenantId: 'tenant-reset',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-09-15T00:00:00Z',
    currentPeriodEnd: '2026-10-15T00:00:00Z',
    exportQuota: 10,
    exportsUsed: 10,
    updatedAt: new Date().toISOString(),
  });

  await subStore.resetBillingCycleUsage(
    'tenant-reset',
    '2026-10-15T00:00:00Z',
    '2026-11-15T00:00:00Z'
  );

  const sub = await subStore.getSubscription('tenant-reset');
  assert.ok(sub);
  assert.equal(sub.exportsUsed, 0);
  assert.equal(sub.currentPeriodStart, '2026-10-15T00:00:00Z');
  assert.equal(sub.currentPeriodEnd, '2026-11-15T00:00:00Z');
});

test('SubscriptionStore: recordExportUsage bootstraps Free Pilot record when missing and enforces 5-export cap', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });
  const start = new Date('2026-12-01T10:00:00.000Z');

  // 1st export bootstraps /subscriptions/tenant-pilot-new
  const use1 = await subStore.recordExportUsage('tenant-pilot-new', { now: start });
  assert.equal(use1.allowed, true);
  assert.equal(use1.remaining, 4);
  assert.equal(use1.exportsUsed, 1);
  assert.equal(use1.exportQuota, 5);
  assert.equal(use1.planId, 'free');

  const bootstrapped = await subStore.getSubscription('tenant-pilot-new');
  assert.ok(bootstrapped);
  assert.equal(bootstrapped.planId, 'free');
  assert.equal(bootstrapped.status, 'active');
  assert.equal(bootstrapped.exportQuota, 5);
  assert.equal(bootstrapped.exportsUsed, 1);
  assert.equal(bootstrapped.currentPeriodStart, '2026-12-01T10:00:00.000Z');
  assert.equal(bootstrapped.currentPeriodEnd, '2026-12-31T10:00:00.000Z');

  // Exports 2..5 succeed atomically
  for (let i = 2; i <= 5; i++) {
    const res = await subStore.recordExportUsage('tenant-pilot-new', {
      now: new Date(`2026-12-0${i}T10:00:00.000Z`),
    });
    assert.equal(res.allowed, true);
    assert.equal(res.exportsUsed, i);
    assert.equal(res.remaining, 5 - i);
  }

  // 6th export is rejected (QUOTA_EXHAUSTED)
  const use6 = await subStore.recordExportUsage('tenant-pilot-new', {
    now: new Date('2026-12-10T10:00:00.000Z'),
  });
  assert.equal(use6.allowed, false);
  assert.equal(use6.remaining, 0);
  assert.equal(use6.exportsUsed, 5);
  assert.equal(use6.exportQuota, 5);

  const exhausted = await subStore.getSubscription('tenant-pilot-new');
  assert.equal(exhausted?.exportsUsed, 5);
});

test('SubscriptionStore: recordExportUsage rolls over expired 30-day Free Pilot cycle', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });

  await subStore.upsertSubscription({
    tenantId: 'tenant-pilot-rollover',
    planId: 'free',
    status: 'active',
    currentPeriodStart: '2026-11-01T00:00:00.000Z',
    currentPeriodEnd: '2026-12-01T00:00:00.000Z',
    exportQuota: 5,
    exportsUsed: 5,
    updatedAt: '2026-11-25T00:00:00.000Z',
  });

  // After currentPeriodEnd, usage resets to 0 and increments to 1 for the new 30-day window
  const rolloverNow = new Date('2026-12-05T12:00:00.000Z');
  const res = await subStore.recordExportUsage('tenant-pilot-rollover', { now: rolloverNow });
  assert.equal(res.allowed, true);
  assert.equal(res.exportsUsed, 1);
  assert.equal(res.exportQuota, 5);
  assert.equal(res.remaining, 4);
  assert.equal(res.currentPeriodEnd, '2027-01-04T12:00:00.000Z');

  const updated = await subStore.getSubscription('tenant-pilot-rollover');
  assert.ok(updated);
  assert.equal(updated.exportsUsed, 1);
  assert.equal(updated.currentPeriodStart, '2026-12-05T12:00:00.000Z');
  assert.equal(updated.currentPeriodEnd, '2027-01-04T12:00:00.000Z');
});

test('SubscriptionStore: recordExportUsage allows canceled subscriptions until currentPeriodEnd and enforces quota', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });

  await subStore.upsertSubscription({
    tenantId: 'tenant-grace',
    planId: 'pro',
    status: 'canceled',
    cancelAtPeriodEnd: true,
    canceledAt: '2026-12-10T00:00:00Z',
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-01T00:00:00Z',
    exportQuota: 2,
    exportsUsed: 1,
    updatedAt: '2026-12-10T00:00:00Z',
  });

  const beforePeriodEnd = new Date('2026-12-20T00:00:00Z');
  const firstGraceExport = await subStore.recordExportUsage('tenant-grace', { now: beforePeriodEnd });
  assert.equal(firstGraceExport.allowed, true);
  assert.equal(firstGraceExport.remaining, 0);

  // Quota exhausted during grace period must still be rejected
  const exhaustedGraceExport = await subStore.recordExportUsage('tenant-grace', { now: beforePeriodEnd });
  assert.equal(exhaustedGraceExport.allowed, false);
  assert.equal(exhaustedGraceExport.remaining, 0);

  // Reset usage but move past currentPeriodEnd -> must be denied
  await subStore.upsertSubscription({
    tenantId: 'tenant-grace',
    planId: 'pro',
    status: 'canceled',
    cancelAtPeriodEnd: true,
    canceledAt: '2026-12-10T00:00:00Z',
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-01T00:00:00Z',
    exportQuota: 2,
    exportsUsed: 0,
    updatedAt: '2026-12-10T00:00:00Z',
  });
  const afterPeriodEnd = new Date('2027-01-02T00:00:00Z');
  const expiredExport = await subStore.recordExportUsage('tenant-grace', { now: afterPeriodEnd });
  assert.equal(expiredExport.allowed, false);
  assert.equal(expiredExport.remaining, 0);
});

test('SubscriptionStore: recordExportUsage denies canceled subscriptions without cancelAtPeriodEnd', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });

  await subStore.upsertSubscription({
    tenantId: 'tenant-hard-canceled',
    planId: 'pro',
    status: 'canceled',
    cancelAtPeriodEnd: false,
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-01T00:00:00Z',
    exportQuota: 10,
    exportsUsed: 0,
    updatedAt: '2026-12-10T00:00:00Z',
  });

  const result = await subStore.recordExportUsage('tenant-hard-canceled', {
    now: new Date('2026-12-20T00:00:00Z'),
  });
  assert.equal(result.allowed, false);
  assert.equal(result.remaining, 0);
});

test('SubscriptionStore: cancelSubscriptionAtPeriodEnd preserves currentPeriodEnd and expires automatically past period end without webhook', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });

  await subStore.upsertSubscription({
    tenantId: 'tenant-self-cancel',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-01T00:00:00Z',
    exportQuota: 50,
    exportsUsed: 0,
    updatedAt: '2026-12-01T00:00:00Z',
  });

  const canceled = await subStore.cancelSubscriptionAtPeriodEnd('tenant-self-cancel');
  assert.ok(canceled);
  assert.equal(canceled.status, 'active');
  assert.equal(canceled.cancelAtPeriodEnd, true);
  assert.equal(canceled.currentPeriodEnd, '2027-01-01T00:00:00Z');

  // Before currentPeriodEnd, paid exports continue working
  const beforeEnd = await subStore.recordExportUsage('tenant-self-cancel', {
    now: new Date('2026-12-31T23:59:59Z'),
  });
  assert.equal(beforeEnd.allowed, true);
  assert.equal(beforeEnd.remaining, 49);

  // At or after currentPeriodEnd, exports are denied even if no CANCELLED webhook arrived
  const atEnd = await subStore.recordExportUsage('tenant-self-cancel', {
    now: new Date('2027-01-01T00:00:00Z'),
  });
  assert.equal(atEnd.allowed, false);
  assert.equal(atEnd.remaining, 0);
});

test('countActiveTenantUsers counts only active non-alias members in users collection for tenantId', async () => {
  const docs = [
    { id: 'u1', data: () => ({ uid: 'u1', tenantId: 'tenant-seats', role: 'tenant_admin' }) },
    { id: 'u2', data: () => ({ uid: 'u2', tenantId: 'tenant-seats', role: 'standard_user', status: 'active' }) },
    { id: 'u3', data: () => ({ uid: 'u3', tenantId: 'tenant-seats', role: 'standard_user' }) },
    { id: 'u4', data: () => ({ uid: 'u4', tenantId: 'tenant-seats', role: 'standard_user' }) },
    { id: 'u5', data: () => ({ uid: 'u5', tenantId: 'tenant-seats', disabled: true }) },
    { id: 'u6', data: () => ({ uid: 'u6', tenantId: 'tenant-seats', status: 'removed' }) },
    { id: 'u7', data: () => ({ uid: 'u7', tenantId: 'tenant-seats', aliasFor: 'u1' }) },
  ];

  const fakeDb = {
    collection: (name: string) => {
      assert.equal(name, 'users');
      return {
        where: (field: string, op: string, value: string) => {
          assert.equal(field, 'tenantId');
          assert.equal(op, '==');
          assert.equal(value, 'tenant-seats');
          return {
            get: async () => ({ docs }),
          };
        },
      };
    },
  };

  const count = await countActiveTenantUsers(fakeDb, 'tenant-seats');
  assert.equal(count, 4);
});

test('SubscriptionStore: reserveExportQuota, commitExportReservation, and releaseExportReservation manage quota atomically', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });
  const t0 = new Date('2026-12-15T10:00:00.000Z');

  await subStore.upsertSubscription({
    tenantId: 'tenant-res-1',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2027-01-01T00:00:00.000Z',
    exportQuota: 2,
    exportsUsed: 1,
    updatedAt: '2026-12-01T00:00:00.000Z',
  });

  // Reserve the last remaining slot
  const res1 = await subStore.reserveExportQuota('tenant-res-1', { now: t0, ttlMs: 60_000 });
  assert.equal(res1.allowed, true);
  assert.ok(res1.reservationId);
  assert.equal(res1.remaining, 0);
  assert.equal(res1.exportsUsed, 1);
  assert.equal(res1.reservedCount, 1);

  // Second concurrent reservation must be denied while first is in-flight
  const res2 = await subStore.reserveExportQuota('tenant-res-1', { now: t0, ttlMs: 60_000 });
  assert.equal(res2.allowed, false);
  assert.equal(res2.remaining, 0);
  assert.equal(res2.exportsUsed, 1);
  assert.equal(res2.reservedCount, 1);

  // Releasing the first reservation restores availability and keeps exportsUsed unchanged
  const released = await subStore.releaseExportReservation('tenant-res-1', res1.reservationId!, { now: t0 });
  assert.equal(released.released, true);
  assert.equal(released.exportsUsed, 1);
  assert.equal(released.remaining, 1);

  // Now a new reservation succeeds and committing increments exportsUsed to 2
  const res3 = await subStore.reserveExportQuota('tenant-res-1', { now: t0, ttlMs: 60_000 });
  assert.equal(res3.allowed, true);
  assert.ok(res3.reservationId);

  const committed = await subStore.commitExportReservation('tenant-res-1', res3.reservationId!, { now: t0 });
  assert.equal(committed.committed, true);
  assert.equal(committed.exportsUsed, 2);
  assert.equal(committed.remaining, 0);

  // Double-commit is idempotent and does not increment exportsUsed again
  const doubleCommit = await subStore.commitExportReservation('tenant-res-1', res3.reservationId!, { now: t0 });
  assert.equal(doubleCommit.committed, false);
  assert.equal(doubleCommit.exportsUsed, 2);
});

test('SubscriptionStore: expired quota reservations are reclaimed automatically on subsequent transactions', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });
  const t0 = new Date('2026-12-15T10:00:00.000Z');
  const tExpired = new Date('2026-12-15T10:06:00.000Z'); // past 5-minute TTL

  await subStore.upsertSubscription({
    tenantId: 'tenant-expiry',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2027-01-01T00:00:00.000Z',
    exportQuota: 1,
    exportsUsed: 0,
    updatedAt: '2026-12-01T00:00:00.000Z',
  });

  // Process crashes after reserving the only slot
  const crashedRes = await subStore.reserveExportQuota('tenant-expiry', { now: t0, ttlMs: 5 * 60 * 1000 });
  assert.equal(crashedRes.allowed, true);

  // Before expiry, another request is blocked
  const blocked = await subStore.reserveExportQuota('tenant-expiry', { now: new Date(t0.getTime() + 60_000) });
  assert.equal(blocked.allowed, false);

  // After expiry, subsequent transaction automatically reclaims the expired reservation
  const recovered = await subStore.reserveExportQuota('tenant-expiry', { now: tExpired });
  assert.equal(recovered.allowed, true);
  assert.ok(recovered.reservationId);
  assert.notEqual(recovered.reservationId, crashedRes.reservationId);

  const sub = await subStore.getSubscription('tenant-expiry');
  assert.equal(Object.keys(sub?.activeReservations || {}).length, 1);
  assert.ok(sub?.activeReservations?.[recovered.reservationId!]);
  assert.equal(sub?.activeReservations?.[crashedRes.reservationId!], undefined);
});

test('SubscriptionStore: checkExportEntitlement validates quota without mutating Firestore state', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });

  // Missing tenant -> allowed under free pilot without creating a Firestore doc
  const missingCheck = await subStore.checkExportEntitlement('tenant-check-new', {
    now: new Date('2026-12-01T10:00:00.000Z'),
  });
  assert.equal(missingCheck.allowed, true);
  assert.equal(missingCheck.exportsUsed, 0);
  assert.equal(missingCheck.exportQuota, 5);
  assert.equal(missingCheck.remaining, 5);
  assert.equal(await subStore.getSubscription('tenant-check-new'), null);

  // Active pro tenant -> allowed and exportsUsed unchanged
  await subStore.upsertSubscription({
    tenantId: 'tenant-check-pro',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-01T00:00:00Z',
    exportQuota: 10,
    exportsUsed: 4,
    updatedAt: '2026-12-01T00:00:00Z',
  });
  const activeCheck = await subStore.checkExportEntitlement('tenant-check-pro', {
    now: new Date('2026-12-15T00:00:00Z'),
  });
  assert.equal(activeCheck.allowed, true);
  assert.equal(activeCheck.exportsUsed, 4);
  assert.equal(activeCheck.remaining, 6);
  assert.equal((await subStore.getSubscription('tenant-check-pro'))?.exportsUsed, 4);

  // Exhausted tenant -> denied without mutating state
  await subStore.upsertSubscription({
    tenantId: 'tenant-check-exhausted',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-01T00:00:00Z',
    exportQuota: 10,
    exportsUsed: 10,
    updatedAt: '2026-12-01T00:00:00Z',
  });
  const exhaustedCheck = await subStore.checkExportEntitlement('tenant-check-exhausted', {
    now: new Date('2026-12-15T00:00:00Z'),
  });
  assert.equal(exhaustedCheck.allowed, false);
  assert.equal(exhaustedCheck.remaining, 0);
  assert.equal((await subStore.getSubscription('tenant-check-exhausted'))?.exportsUsed, 10);

  // Canceled without grace period -> denied
  await subStore.upsertSubscription({
    tenantId: 'tenant-check-canceled',
    planId: 'pro',
    status: 'canceled',
    cancelAtPeriodEnd: false,
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-01T00:00:00Z',
    exportQuota: 10,
    exportsUsed: 1,
    updatedAt: '2026-12-01T00:00:00Z',
  });
  const canceledCheck = await subStore.checkExportEntitlement('tenant-check-canceled', {
    now: new Date('2026-12-15T00:00:00Z'),
  });
  assert.equal(canceledCheck.allowed, false);
  assert.equal(canceledCheck.remaining, 0);
});
