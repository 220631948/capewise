/**
 * ============================================================
 * FILE: scripts/billing-lifecycle-unification.test.ts
 * PURPOSE:
 *   Automated unit & integration tests for unified subscription lifecycle:
 *   - BillingEntitlementResolver (per-parcel token + commercial_transactions + workspace subscription)
 *   - PayFastPaymentProvider Subscriptions API v1 signing & fail-closed guards
 *   - SubscriptionWebhookProcessor prior-token cleanup on replacement ITN
 *   - SubscriptionStore resume, in-place plan update, and pending replacement tracking
 *   - useDossierEntitlement subscription entitlement & quota-exhausted states
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

import { BillingEntitlementResolver } from '../src/services/billing/BillingEntitlementResolver.ts';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.ts';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.ts';
import { SubscriptionFinalizer } from '../src/services/billing/SubscriptionFinalizer.ts';
import {
  PayFastPaymentProvider,
  PaymentGatewayService,
  MockPaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.ts';
import { auth } from '../src/lib/firebase.ts';
import { useDossierEntitlement, type DossierEntitlementState } from '../src/hooks/useDossierEntitlement.ts';

function createFakeFirestore() {
  const store = new Map<string, Record<string, any>>();

  const makeDocRef = (collName: string, docId: string) => {
    const key = `${collName}/${docId}`;
    return {
      id: docId,
      get: async () => ({
        exists: store.has(key),
        id: docId,
        data: () => (store.has(key) ? { ...store.get(key) } : null),
      }),
      set: async (data: Record<string, any>, options?: { merge?: boolean }) => {
        if (options?.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
    };
  };

  return {
    collection: (collName: string) => ({
      doc: (docId: string) => makeDocRef(collName, docId),
      where: (field: string, _op: string, val: any) => ({
        limit: (n: number) => ({
          get: async () => {
            const matches: any[] = [];
            for (const [key, doc] of store.entries()) {
              if (key.startsWith(`${collName}/`) && doc[field] === val) {
                matches.push({
                  id: key.slice(collName.length + 1),
                  data: () => ({ ...doc }),
                });
                if (matches.length >= n) break;
              }
            }
            return { docs: matches, empty: matches.length === 0 };
          },
        }),
      }),
    }),
    runTransaction: async <T>(updateFn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (ref: any) => ref.get(),
        set: (ref: any, data: any, options?: any) => ref.set(data, options),
        update: (ref: any, data: any) => ref.set(data, { merge: true }),
      };
      return updateFn(tx);
    },
    _store: store,
  };
}

describe('BillingEntitlementResolver', () => {
  test('grants subscription entitlement for active paid tier with remaining quota', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-pro',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 12,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const resolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
    });

    const result = await resolver.resolve({
      uid: 'user-1',
      buyerEmail: 'analyst@firm.co.za',
      tenantId: 'tenant-pro',
      sg26: 'C0160000000000010000000000',
      profile: 'TIER_2_FEASIBILITY',
    });

    assert.equal(result.entitled, true);
    assert.equal(result.entitlementSource, 'subscription');
    assert.equal(result.planId, 'pro');
    assert.equal(result.exportsUsed, 12);
    assert.equal(result.exportQuota, 50);
    assert.equal(result.quotaExhausted, false);
  });

  test('denies with QUOTA_EXHAUSTED when active subscription reaches monthly limit', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-full',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 50,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const resolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
    });

    const result = await resolver.resolve({
      uid: 'user-1',
      tenantId: 'tenant-full',
      sg26: 'C0160000000000010000000000',
      profile: 'TIER_2_FEASIBILITY',
    });

    assert.equal(result.entitled, false);
    assert.equal(result.entitlementSource, 'subscription');
    assert.equal(result.quotaExhausted, true);
    assert.equal(result.reason, 'QUOTA_EXHAUSTED');
    assert.equal(result.exportsUsed, 50);
    assert.equal(result.exportQuota, 50);
  });

  test('prioritizes bound per-parcel HMAC token over exhausted subscription', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-exhausted',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 50,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const gateway = new PaymentGatewayService({
      db: fakeDb as any,
      provider: new MockPaymentProvider(),
      secretKey: 'test-hmac-000000',
    });

    const token = gateway.issueEntitlementToken({
      sealId: 'seal_123',
      buyerEmail: 'user@firm.co.za',
      uid: 'user-1',
      sg26: 'C0160000000000010000000000',
      profile: 'TIER_2_FEASIBILITY',
      durationHours: 24,
    });

    const resolver = new BillingEntitlementResolver({
      verifyEntitlementToken: (t) => gateway.verifyEntitlementToken(t),
      getSubscription: (tId) => subStore.getSubscription(tId),
    });

    const result = await resolver.resolve({
      uid: 'user-1',
      buyerEmail: 'user@firm.co.za',
      tenantId: 'tenant-exhausted',
      sg26: 'C0160000000000010000000000',
      profile: 'TIER_1_FACTUAL',
      token,
    });

    assert.equal(result.entitled, true);
    assert.equal(result.entitlementSource, 'per_parcel_token');
    assert.equal(result.sealId, 'seal_123');
  });

  test('denies free-tier and inactive subscriptions so per-parcel checkout remains intact', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-free',
      planId: 'free',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 5,
      exportsUsed: 0,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await subStore.upsertSubscription({
      tenantId: 'tenant-past-due',
      planId: 'team',
      status: 'past_due',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 10,
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const resolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
    });

    const freeRes = await resolver.resolve({ uid: 'u1', tenantId: 'tenant-free', sg26: 'P1' });
    assert.equal(freeRes.entitled, false);
    assert.equal(freeRes.reason, 'SUBSCRIPTION_REQUIRED');

    const pastDueRes = await resolver.resolve({ uid: 'u2', tenantId: 'tenant-past-due', sg26: 'P1' });
    assert.equal(pastDueRes.entitled, false);
    assert.equal(pastDueRes.reason, 'SUBSCRIPTION_INACTIVE');
  });

  test('honors canceled subscription with cancelAtPeriodEnd until currentPeriodEnd and denies once period passes', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-grace',
      planId: 'pro',
      status: 'canceled',
      cancelAtPeriodEnd: true,
      canceledAt: '2026-12-10T00:00:00.000Z',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 2,
      exportsUsed: 1,
      updatedAt: '2026-12-10T00:00:00.000Z',
    });

    const resolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
    });

    const beforeEnd = new Date('2026-12-20T12:00:00.000Z');
    const afterEnd = new Date('2027-01-02T00:00:00.000Z');

    // Entitled during grace period
    const duringGrace = await resolver.resolve({
      uid: 'u-grace',
      tenantId: 'tenant-grace',
      sg26: 'P1',
      now: beforeEnd,
    });
    assert.equal(duringGrace.entitled, true);
    assert.equal(duringGrace.entitlementSource, 'subscription');
    assert.equal(duringGrace.subscriptionStatus, 'canceled');

    // Metering succeeds during grace period until quota is exhausted
    const usage1 = await subStore.recordExportUsage('tenant-grace', beforeEnd);
    assert.equal(usage1.allowed, true);
    assert.equal(usage1.remaining, 0);

    // Quota exhaustion still enforced during grace period
    const quotaDenied = await resolver.resolve({
      uid: 'u-grace',
      tenantId: 'tenant-grace',
      sg26: 'P1',
      now: beforeEnd,
    });
    assert.equal(quotaDenied.entitled, false);
    assert.equal(quotaDenied.reason, 'QUOTA_EXHAUSTED');

    const usageOverQuota = await subStore.recordExportUsage('tenant-grace', beforeEnd);
    assert.equal(usageOverQuota.allowed, false);

    // Once currentPeriodEnd passes, both resolver and recordExportUsage deny even with remaining quota
    await subStore.upsertSubscription({
      tenantId: 'tenant-grace',
      planId: 'pro',
      status: 'canceled',
      cancelAtPeriodEnd: true,
      canceledAt: '2026-12-10T00:00:00.000Z',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 5,
      updatedAt: '2026-12-10T00:00:00.000Z',
    });

    const expiredRes = await resolver.resolve({
      uid: 'u-grace',
      tenantId: 'tenant-grace',
      sg26: 'P1',
      now: afterEnd,
    });
    assert.equal(expiredRes.entitled, false);
    assert.equal(expiredRes.reason, 'SUBSCRIPTION_INACTIVE');

    const expiredUsage = await subStore.recordExportUsage('tenant-grace', afterEnd);
    assert.equal(expiredUsage.allowed, false);
    assert.equal(expiredUsage.remaining, 0);
  });

  test('denies expired paused active subscription once currentPeriodEnd passes', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-paused-expired',
      planId: 'team',
      status: 'active',
      cancelAtPeriodEnd: true,
      canceledAt: '2026-12-10T00:00:00.000Z',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 10,
      updatedAt: '2026-12-10T00:00:00.000Z',
    });

    const resolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
    });

    const afterEnd = new Date('2027-01-02T00:00:00.000Z');
    const resolved = await resolver.resolve({
      uid: 'u-exp',
      tenantId: 'tenant-paused-expired',
      sg26: 'P1',
      now: afterEnd,
    });
    assert.equal(resolved.entitled, false);
    assert.equal(resolved.reason, 'SUBSCRIPTION_INACTIVE');

    const usage = await subStore.recordExportUsage('tenant-paused-expired', afterEnd);
    assert.equal(usage.allowed, false);
  });
});

describe('PayFastPaymentProvider Subscriptions API', () => {
  test('signs Subscriptions API v1 requests alphabetically with passphrase and sends exact HTTP payloads', async () => {
    const capturedCalls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];

    const mockFetch: typeof fetch = async (input: any, init?: any) => {
      capturedCalls.push({
        url: String(input),
        method: init?.method || 'GET',
        headers: (init?.headers || {}) as Record<string, string>,
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ code: 200, status: 'success', data: { response: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: 'test-merchant-00',
      passphrase: 'test passphrase',
      isSandbox: true,
      fetchFn: mockFetch,
    });

    // Verify deterministic signature calculation
    const sig = provider.buildSubscriptionApiSignature({
      'merchant-id': '10000100',
      version: 'v1',
      timestamp: '2026-12-24T10:00:00+00:00',
      amount: 66000,
    });
    const expectedString =
      'amount=66000&merchant-id=10000100&passphrase=test+passphrase&timestamp=2026-12-24T10%3A00%3A00%2B00%3A00&version=v1';
    const expectedSig = crypto.createHash('md5').update(expectedString).digest('hex');
    assert.equal(sig, expectedSig);

    // 1. updateSubscriptionAmount
    const updateRes = await provider.updateSubscriptionAmount({
      token: 'pf_test_000001',
      amountZar: 660,
    });
    assert.equal(updateRes.success, true);
    assert.equal(capturedCalls[0].method, 'PATCH');
    assert.equal(
      capturedCalls[0].url,
      'https://api.payfast.co.za/subscriptions/pf_test_000001/update?testing=true'
    );
    assert.equal(capturedCalls[0].headers['merchant-id'], '10000100');
    assert.equal(capturedCalls[0].headers['version'], 'v1');
    assert.ok(capturedCalls[0].headers['signature']);
    assert.deepEqual(JSON.parse(capturedCalls[0].body || '{}'), { amount: 66000 });

    // 2. cancelSubscription
    const cancelRes = await provider.cancelSubscription({ token: 'pf_test_000001' });
    assert.equal(cancelRes.success, true);
    assert.equal(capturedCalls[1].method, 'PUT');
    assert.equal(
      capturedCalls[1].url,
      'https://api.payfast.co.za/subscriptions/pf_test_000001/cancel?testing=true'
    );

    // 3. unpauseSubscription
    const resumeRes = await provider.unpauseSubscription({ token: 'pf_test_000001' });
    assert.equal(resumeRes.success, true);
    assert.equal(capturedCalls[2].method, 'PUT');
    assert.equal(
      capturedCalls[2].url,
      'https://api.payfast.co.za/subscriptions/pf_test_000001/unpause?testing=true'
    );
  });

  test('fails closed with PSP_NOT_CONFIGURED when passphrase or merchant credentials are missing', async () => {
    const providerWithoutPassphrase = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: 'test-merchant-00',
      passphrase: '',
    });

    await assert.rejects(
      () => providerWithoutPassphrase.cancelSubscription({ token: 'pf_tok_1' }),
      /PSP_NOT_CONFIGURED/
    );
    await assert.rejects(
      () => providerWithoutPassphrase.updateSubscriptionAmount({ token: 'pf_tok_1', amountZar: 299 }),
      /PSP_NOT_CONFIGURED/
    );
    await assert.rejects(
      () => providerWithoutPassphrase.unpauseSubscription({ token: 'pf_tok_1' }),
      /PSP_NOT_CONFIGURED/
    );
  });
});

describe('SubscriptionWebhookProcessor prior-token cleanup & SubscriptionStore lifecycle', () => {
  test('cancels prior gatewaySubscriptionToken once when replacement COMPLETE ITN arrives', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-switch',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-11-01T00:00:00.000Z',
      currentPeriodEnd: '2026-12-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 15,
      maxUsers: 5,
      monthlyPriceZar: 299,
      gatewaySubscriptionToken: 'tok_old_pro',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
    await subStore.recordPendingPlanReplacement('tenant-switch', 'team', 'tok_old_pro');

    const canceledTokens: string[] = [];
    const processor = new SubscriptionWebhookProcessor({
      db: fakeDb as any,
      cancelPriorSubscription: async (token) => {
        canceledTokens.push(token);
        return { success: true };
      },
    });

    const first = await processor.process({
      tenantId: 'tenant-switch',
      planId: 'team',
      gatewayPaymentId: 'pf_pay_replacement_1',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      subscriptionToken: 'tok_new_team',
      now: new Date('2026-12-24T12:00:00.000Z'),
    });

    assert.equal(first.success, true);
    assert.equal(first.alreadyProcessed, false);
    assert.equal(first.priorTokenCanceled, true);
    assert.deepEqual(canceledTokens, ['tok_old_pro']);
    assert.equal(first.subscription?.planId, 'team');
    assert.equal(first.subscription?.gatewaySubscriptionToken, 'tok_new_team');
    assert.equal(first.subscription?.pendingPlanId, null);
    assert.equal(first.subscription?.previousGatewaySubscriptionToken, null);

    // Replay must be idempotent and must NOT call cancelPriorSubscription again
    const replay = await processor.process({
      tenantId: 'tenant-switch',
      planId: 'team',
      gatewayPaymentId: 'pf_pay_replacement_1',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      subscriptionToken: 'tok_new_team',
    });
    assert.equal(replay.alreadyProcessed, true);
    assert.deepEqual(canceledTokens, ['tok_old_pro']);
  });

  test('SubscriptionStore.updateSubscriptionPlan & resumeSubscription update subscription and tenant atomically', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-life',
      planId: 'enterprise',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 1000,
      exportsUsed: 20,
      maxUsers: 50,
      monthlyPriceZar: 1990,
      gatewaySubscriptionToken: 'tok_ent',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const canceled = await subStore.cancelSubscriptionAtPeriodEnd('tenant-life', {
      requiresManualReconciliation: true,
    });
    assert.equal(canceled?.cancelAtPeriodEnd, true);
    assert.equal(canceled?.requiresManualReconciliation, true);

    const resumed = await subStore.resumeSubscription('tenant-life');
    assert.equal(resumed?.cancelAtPeriodEnd, false);
    assert.equal(resumed?.canceledAt, null);
    assert.equal(resumed?.requiresManualReconciliation, false);

    const downgraded = await subStore.updateSubscriptionPlan('tenant-life', 'pro');
    assert.equal(downgraded?.planId, 'pro');
    assert.equal(downgraded?.maxUsers, 5);
    assert.equal(downgraded?.exportQuota, 50);
    assert.equal(downgraded?.monthlyPriceZar, 299);

    const tenantSnap = await fakeDb.collection('tenants').doc('tenant-life').get();
    assert.equal(tenantSnap.data()?.maxUsers, 5);
    assert.equal(tenantSnap.data()?.tier, 'standard');
  });

  test('CANCELLED ITN marks status canceled with cancelAtPeriodEnd true while preserving period-end access and ignoring stale tokens', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-ext-cancel',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 4,
      maxUsers: 5,
      monthlyPriceZar: 299,
      cancelAtPeriodEnd: false,
      gatewaySubscriptionToken: 'pf-mandate-current-01',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });

    // Stale token CANCELLED ITN must be ignored
    const staleRes = await processor.process({
      tenantId: 'tenant-ext-cancel',
      planId: 'pro',
      gatewayPaymentId: 'pf_cancel_stale_1',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'pf-mandate-old-00',
      now: new Date('2026-12-15T10:00:00.000Z'),
    });
    assert.equal(staleRes.success, true);
    assert.equal(staleRes.message, 'STALE_SUBSCRIPTION_TOKEN_IGNORED');
    assert.equal((await subStore.getSubscription('tenant-ext-cancel'))?.status, 'active');

    // Matching token CANCELLED ITN sets status=canceled, cancelAtPeriodEnd=true, preserves currentPeriodEnd
    const cancelRes = await processor.process({
      tenantId: 'tenant-ext-cancel',
      planId: 'pro',
      gatewayPaymentId: 'pf_cancel_real_1',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'pf-mandate-current-01',
      now: new Date('2026-12-15T12:00:00.000Z'),
    });
    assert.equal(cancelRes.success, true);
    assert.equal(cancelRes.subscription?.status, 'canceled');
    assert.equal(cancelRes.subscription?.cancelAtPeriodEnd, true);
    assert.equal(cancelRes.subscription?.currentPeriodEnd, '2027-01-01T00:00:00.000Z');

    // Access remains entitled before currentPeriodEnd
    const resolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
    });
    const entitled = await resolver.resolve({
      uid: 'u-ext',
      tenantId: 'tenant-ext-cancel',
      sg26: 'P1',
      now: new Date('2026-12-20T00:00:00.000Z'),
    });
    assert.equal(entitled.entitled, true);
  });
});

describe('SubscriptionFinalizer & server cancel/resume contracts', () => {
  test('cancels expired paused mandates at PayFast and marks Firestore canceled, failing closed on PSP error', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-expired-1',
      planId: 'pro',
      status: 'active',
      cancelAtPeriodEnd: true,
      canceledAt: '2026-12-10T00:00:00.000Z',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 8,
      gatewaySubscriptionToken: 'pf-mandate-exp-01',
      updatedAt: '2026-12-10T00:00:00.000Z',
    });

    await subStore.upsertSubscription({
      tenantId: 'tenant-unexpired-2',
      planId: 'team',
      status: 'active',
      cancelAtPeriodEnd: true,
      canceledAt: '2026-12-25T00:00:00.000Z',
      currentPeriodStart: '2026-12-20T00:00:00.000Z',
      currentPeriodEnd: '2027-01-20T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 3,
      gatewaySubscriptionToken: 'pf-mandate-active-02',
      updatedAt: '2026-12-25T00:00:00.000Z',
    });

    const sweepNow = new Date('2027-01-05T00:00:00.000Z');

    // 1. Fail-closed when PayFast rejects cancellation
    const failingFinalizer = new SubscriptionFinalizer({
      subStore,
      cancelSubscription: async () => ({ success: false, message: 'UPSTREAM_500' }),
    });
    const failedSweep = await failingFinalizer.finalizeExpiredSubscriptions(sweepNow);
    assert.equal(failedSweep.scanned, 2);
    assert.equal(failedSweep.finalized, 0);
    assert.equal(failedSweep.failed, 1);
    assert.equal((await subStore.getSubscription('tenant-expired-1'))?.status, 'active');

    // 2. Succeeds when PayFast confirms cancellation, leaving unexpired mandate untouched
    const canceledTokens: string[] = [];
    const okFinalizer = new SubscriptionFinalizer({
      subStore,
      cancelSubscription: async (token) => {
        canceledTokens.push(token);
        return { success: true };
      },
    });
    const okSweep = await okFinalizer.finalizeExpiredSubscriptions(sweepNow);
    assert.equal(okSweep.scanned, 2);
    assert.equal(okSweep.finalized, 1);
    assert.equal(okSweep.failed, 0);
    assert.deepEqual(canceledTokens, ['pf-mandate-exp-01']);
    assert.equal((await subStore.getSubscription('tenant-expired-1'))?.status, 'canceled');
    assert.equal((await subStore.getSubscription('tenant-unexpired-2'))?.status, 'active');
  });

  test('server.ts cancel route pauses PayFast mandate and resume route rejects non-active mandates', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    const cancelStart = serverSrc.indexOf('"/api/billing/subscription/cancel"');
    const resumeStart = serverSrc.indexOf('"/api/billing/subscription/resume"');
    const changeStart = serverSrc.indexOf('"/api/billing/subscription/change-plan"');
    assert.ok(cancelStart > 0 && resumeStart > cancelStart && changeStart > resumeStart);

    const cancelBlock = serverSrc.slice(cancelStart, resumeStart);
    const resumeBlock = serverSrc.slice(resumeStart, changeStart);

    assert.ok(
      cancelBlock.includes('provider.pauseSubscription({ token })'),
      'POST /api/billing/subscription/cancel must call provider.pauseSubscription({ token })'
    );
    assert.equal(
      cancelBlock.includes('provider.cancelSubscription'),
      false,
      'POST /api/billing/subscription/cancel must not permanently cancel the PayFast mandate immediately'
    );
    assert.ok(
      resumeBlock.includes('MANDATE_NOT_RESUMABLE'),
      'POST /api/billing/subscription/resume must reject non-active mandates with MANDATE_NOT_RESUMABLE'
    );
    assert.ok(
      resumeBlock.includes('provider.unpauseSubscription({ token })'),
      'POST /api/billing/subscription/resume must call provider.unpauseSubscription({ token })'
    );
  });
});

describe('useDossierEntitlement subscription entitlement integration', () => {
  test('recognizes subscription entitlement without per-parcel token and surfaces quota exhaustion', async () => {
    await auth.authStateReady();
    const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
    const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const savedFetch = globalThis.fetch;
    const savedUser = auth.currentUser;

    Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    (auth as any).currentUser = { uid: 'sub-user', getIdToken: async () => 'sub-id-token' };

    let nextPayload: Record<string, unknown> = {
      entitled: true,
      entitlementSource: 'subscription',
      planId: 'team',
      exportsUsed: 14,
      exportQuota: 200,
      expiresAt: '2027-01-01T00:00:00.000Z',
    };
    globalThis.fetch = async () => new Response(JSON.stringify(nextPayload), { status: 200 });

    let state!: DossierEntitlementState;
    function Probe() {
      state = useDossierEntitlement({ sg26: 'C0160000000000010000000000', profile: 'TIER_2_FEASIBILITY' });
      return null;
    }

    const root = createRoot(dom.window.document.getElementById('root')!);
    try {
      await act(async () => root.render(createElement(Probe)));
      assert.equal(state.isEntitled, true);
      assert.equal(state.entitlementSource, 'subscription');
      assert.equal(state.planId, 'team');
      assert.equal(state.exportsUsed, 14);
      assert.equal(state.exportQuota, 200);
      assert.equal(state.quotaExhausted, false);

      // Now simulate exhausted quota
      nextPayload = {
        entitled: false,
        entitlementSource: 'subscription',
        planId: 'team',
        exportsUsed: 200,
        exportQuota: 200,
        quotaExhausted: true,
        reason: 'QUOTA_EXHAUSTED',
      };
      await act(async () => {
        await state.checkStatus();
      });
      assert.equal(state.isEntitled, false);
      assert.equal(state.entitlementSource, 'subscription');
      assert.equal(state.quotaExhausted, true);
      assert.equal(state.exportsUsed, 200);
      assert.equal(state.exportQuota, 200);
    } finally {
      await act(async () => root.unmount());
      globalThis.fetch = savedFetch;
      (auth as any).currentUser = savedUser;
      if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
      else Reflect.deleteProperty(globalThis, 'window');
      if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
      else Reflect.deleteProperty(globalThis, 'document');
      Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      dom.window.close();
    }
  });
});
