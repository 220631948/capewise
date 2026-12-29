/**
 * ============================================================
 * FILE: scripts/subscription-store.test.ts
 * PURPOSE:
 *   Test suite for Task 2: Firestore SubscriptionStore (DI fake, atomic quotas).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.js';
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
  const use1 = await subStore.recordExportUsage('tenant-quota');
  assert.equal(use1.allowed, true);
  assert.equal(use1.remaining, 1);

  // 2nd export (exhausting limit)
  const use2 = await subStore.recordExportUsage('tenant-quota');
  assert.equal(use2.allowed, true);
  assert.equal(use2.remaining, 0);

  // 3rd export (should be rejected)
  const use3 = await subStore.recordExportUsage('tenant-quota');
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
  const firstGraceExport = await subStore.recordExportUsage('tenant-grace', beforePeriodEnd);
  assert.equal(firstGraceExport.allowed, true);
  assert.equal(firstGraceExport.remaining, 0);

  // Quota exhausted during grace period must still be rejected
  const exhaustedGraceExport = await subStore.recordExportUsage('tenant-grace', beforePeriodEnd);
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
  const expiredExport = await subStore.recordExportUsage('tenant-grace', afterPeriodEnd);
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

  const result = await subStore.recordExportUsage('tenant-hard-canceled', new Date('2026-12-20T00:00:00Z'));
  assert.equal(result.allowed, false);
  assert.equal(result.remaining, 0);
});
