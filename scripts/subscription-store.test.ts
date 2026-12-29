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

test('SubscriptionStore: stores gateway mandate tokens in private/mandate subcollection and supports legacy fallback', async () => {
  const fakeDb = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: fakeDb as any });

  await subStore.upsertSubscription({
    tenantId: 'tenant-mandate',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00Z',
    currentPeriodEnd: '2027-01-01T00:00:00Z',
    exportQuota: 50,
    exportsUsed: 0,
    gatewaySubscriptionToken: 'tok_mandate_pro',
    updatedAt: '2026-12-01T00:00:00Z',
  });

  // Raw /subscriptions/{tenantId} doc must NOT contain raw gateway tokens
  const rawSub = fakeDb._rawStore.get('subscriptions/tenant-mandate');
  assert.ok(rawSub);
  assert.equal(rawSub.gatewaySubscriptionToken, undefined);
  assert.equal(rawSub.previousGatewaySubscriptionToken, undefined);
  assert.equal(rawSub.hasGatewayMandate, true);

  // Private mandate doc must hold the raw token
  const mandate = await subStore.getMandate('tenant-mandate');
  assert.equal(mandate?.gatewaySubscriptionToken, 'tok_mandate_pro');

  // Legacy fallback: a tenant whose token was previously stored on /subscriptions/{tenantId}
  fakeDb._rawStore.set('subscriptions/tenant-legacy', {
    tenantId: 'tenant-legacy',
    planId: 'team',
    status: 'active',
    gatewaySubscriptionToken: 'tok_legacy_team',
    previousGatewaySubscriptionToken: 'tok_legacy_prev',
  });
  const legacyMandate = await subStore.getMandate('tenant-legacy');
  assert.equal(legacyMandate?.gatewaySubscriptionToken, 'tok_legacy_team');
  assert.equal(legacyMandate?.previousGatewaySubscriptionToken, 'tok_legacy_prev');
});
