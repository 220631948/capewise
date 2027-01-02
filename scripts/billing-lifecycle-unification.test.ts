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
import { CreditBalanceStore } from '../src/services/billing/CreditBalanceStore.ts';
import { resolveEffectiveMaxUsers } from '../src/services/billing/planCatalog.ts';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.ts';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.ts';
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
      currentPeriodEnd: '2099-01-01T00:00:00.000Z',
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
      currentPeriodEnd: '2099-01-01T00:00:00.000Z',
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
      currentPeriodEnd: '2099-01-01T00:00:00.000Z',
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

  test('verifies empty or whitespace entitlement tokens without granting access and falls through to denial', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    const gateway = new PaymentGatewayService({
      db: fakeDb as any,
      provider: new MockPaymentProvider(),
      secretKey: 'test-hmac-000000',
    });

    let verifyCalls = 0;
    const resolver = new BillingEntitlementResolver({
      verifyEntitlementToken: (t) => {
        verifyCalls += 1;
        return gateway.verifyEntitlementToken(t);
      },
      getSubscription: (tId) => subStore.getSubscription(tId),
    });

    const result = await resolver.resolve({
      uid: 'user-1',
      sg26: 'C0160000000000010000000000',
      profile: 'TIER_3_LIQUOR_SITING',
      token: '   ',
    });

    assert.equal(verifyCalls, 1);
    assert.equal(result.entitled, false);
    assert.equal(result.reason, 'SUBSCRIPTION_REQUIRED');
  });

  test('honors Free Pilot monthly quota for active/missing subscriptions while keeping inactive paid and unauthenticated requests blocked', async () => {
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
      tenantId: 'tenant-free-exhausted',
      planId: 'free',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 5,
      exportsUsed: 5,
      updatedAt: '2026-12-15T00:00:00.000Z',
    });
    await subStore.upsertSubscription({
      tenantId: 'tenant-free-expired',
      planId: 'free',
      status: 'active',
      currentPeriodStart: '2026-11-01T00:00:00.000Z',
      currentPeriodEnd: '2026-12-01T00:00:00.000Z',
      exportQuota: 5,
      exportsUsed: 5,
      updatedAt: '2026-11-20T00:00:00.000Z',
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

    const gateway = new PaymentGatewayService({
      db: fakeDb as any,
      provider: new MockPaymentProvider(),
      secretKey: 'test-hmac-000000',
    });

    const resolver = new BillingEntitlementResolver({
      verifyEntitlementToken: (t) => gateway.verifyEntitlementToken(t),
      getSubscription: (tId) => subStore.getSubscription(tId),
      now: () => new Date('2026-12-20T00:00:00.000Z'),
    });

    // Active Free Pilot subscription with 0/5 used
    const freeRes = await resolver.resolve({ uid: 'u1', tenantId: 'tenant-free', sg26: 'P1' });
    assert.equal(freeRes.entitled, true);
    assert.equal(freeRes.entitlementSource, 'subscription');
    assert.equal(freeRes.planId, 'free');
    assert.equal(freeRes.exportsUsed, 0);
    assert.equal(freeRes.exportQuota, 5);
    assert.equal(freeRes.quotaExhausted, false);

    // Missing /subscriptions/{tenantId} doc synthesizes active Free Pilot with 0/5
    const missingSubRes = await resolver.resolve({ uid: 'u-new', tenantId: 'tenant-brand-new', sg26: 'P1' });
    assert.equal(missingSubRes.entitled, true);
    assert.equal(missingSubRes.entitlementSource, 'subscription');
    assert.equal(missingSubRes.planId, 'free');
    assert.equal(missingSubRes.exportsUsed, 0);
    assert.equal(missingSubRes.exportQuota, 5);
    assert.equal(missingSubRes.quotaExhausted, false);

    // Exhausted Free Pilot subscription (5/5) returns QUOTA_EXHAUSTED
    const exhaustedFreeRes = await resolver.resolve({
      uid: 'u3',
      tenantId: 'tenant-free-exhausted',
      sg26: 'P1',
    });
    assert.equal(exhaustedFreeRes.entitled, false);
    assert.equal(exhaustedFreeRes.entitlementSource, 'subscription');
    assert.equal(exhaustedFreeRes.planId, 'free');
    assert.equal(exhaustedFreeRes.exportsUsed, 5);
    assert.equal(exhaustedFreeRes.exportQuota, 5);
    assert.equal(exhaustedFreeRes.quotaExhausted, true);
    assert.equal(exhaustedFreeRes.reason, 'QUOTA_EXHAUSTED');

    // Bound per-parcel HMAC token still unlocks when Free Pilot quota is at 5/5
    const token = gateway.issueEntitlementToken({
      sealId: 'seal_free_override',
      buyerEmail: 'pilot@firm.co.za',
      uid: 'u3',
      sg26: 'P1',
      profile: 'TIER_1_FACTUAL',
      durationHours: 24,
    });
    const tokenOverrideRes = await resolver.resolve({
      uid: 'u3',
      buyerEmail: 'pilot@firm.co.za',
      tenantId: 'tenant-free-exhausted',
      sg26: 'P1',
      profile: 'TIER_1_FACTUAL',
      token,
    });
    assert.equal(tokenOverrideRes.entitled, true);
    assert.equal(tokenOverrideRes.entitlementSource, 'per_parcel_token');
    assert.equal(tokenOverrideRes.sealId, 'seal_free_override');

    // Expired Free Pilot 30-day cycle rolls over to 0/5
    const rolledOverRes = await resolver.resolve({
      uid: 'u4',
      tenantId: 'tenant-free-expired',
      sg26: 'P1',
    });
    assert.equal(rolledOverRes.entitled, true);
    assert.equal(rolledOverRes.entitlementSource, 'subscription');
    assert.equal(rolledOverRes.planId, 'free');
    assert.equal(rolledOverRes.exportsUsed, 0);
    assert.equal(rolledOverRes.exportQuota, 5);
    assert.equal(rolledOverRes.quotaExhausted, false);

    // Paid past_due subscription stays SUBSCRIPTION_INACTIVE
    const pastDueRes = await resolver.resolve({ uid: 'u2', tenantId: 'tenant-past-due', sg26: 'P1' });
    assert.equal(pastDueRes.entitled, false);
    assert.equal(pastDueRes.reason, 'SUBSCRIPTION_INACTIVE');

    // Missing tenantId (unauthenticated / no tenant context) stays SUBSCRIPTION_REQUIRED
    const noTenantRes = await resolver.resolve({ uid: 'u5', sg26: 'P1' });
    assert.equal(noTenantRes.entitled, false);
    assert.equal(noTenantRes.reason, 'SUBSCRIPTION_REQUIRED');
  });

  test('honors period-end grace window for canceled subscriptions and denies after currentPeriodEnd', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });
    await subStore.upsertSubscription({
      tenantId: 'tenant-canceled-grace',
      planId: 'pro',
      status: 'canceled',
      cancelAtPeriodEnd: true,
      canceledAt: '2026-12-10T00:00:00.000Z',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 10,
      updatedAt: '2026-12-10T00:00:00.000Z',
    });

    const beforeExpiryResolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
      now: () => new Date('2026-12-20T00:00:00.000Z'),
    });

    const graceRes = await beforeExpiryResolver.resolve({
      uid: 'u-grace',
      tenantId: 'tenant-canceled-grace',
      sg26: 'C0160000000000010000000000',
    });
    assert.equal(graceRes.entitled, true);
    assert.equal(graceRes.entitlementSource, 'subscription');
    assert.equal(graceRes.planId, 'pro');
    assert.equal(graceRes.subscriptionStatus, 'canceled');
    assert.equal(graceRes.currentPeriodEnd, '2027-01-01T00:00:00.000Z');

    // After currentPeriodEnd, entitlement must be denied
    const afterExpiryResolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
      now: () => new Date('2027-01-02T00:00:00.000Z'),
    });
    const expiredRes = await afterExpiryResolver.resolve({
      uid: 'u-grace',
      tenantId: 'tenant-canceled-grace',
      sg26: 'C0160000000000010000000000',
    });
    assert.equal(expiredRes.entitled, false);
    assert.equal(expiredRes.reason, 'SUBSCRIPTION_INACTIVE');

    // Quota exhaustion is still enforced during the grace period
    await subStore.upsertSubscription({
      tenantId: 'tenant-canceled-quota',
      planId: 'pro',
      status: 'canceled',
      cancelAtPeriodEnd: true,
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 50,
      exportsUsed: 50,
      updatedAt: '2026-12-10T00:00:00.000Z',
    });
    const exhaustedGraceRes = await beforeExpiryResolver.resolve({
      uid: 'u-grace',
      tenantId: 'tenant-canceled-quota',
      sg26: 'C0160000000000010000000000',
    });
    assert.equal(exhaustedGraceRes.entitled, false);
    assert.equal(exhaustedGraceRes.quotaExhausted, true);
    assert.equal(exhaustedGraceRes.reason, 'QUOTA_EXHAUSTED');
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

  test('CANCELLED ITN preserves currentPeriodEnd so entitlements and export metering stay active through grace window', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-itn-cancel',
      planId: 'team',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 5,
      maxUsers: 15,
      monthlyPriceZar: 660,
      gatewaySubscriptionToken: 'tok_team_live',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });

    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });
    const itnResult = await processor.process({
      tenantId: 'tenant-itn-cancel',
      planId: 'team',
      gatewayPaymentId: 'pf_cancel_event_1',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      now: new Date('2026-12-15T10:00:00.000Z'),
    });

    assert.equal(itnResult.success, true);
    assert.equal(itnResult.subscription?.status, 'canceled');
    assert.equal(itnResult.subscription?.cancelAtPeriodEnd, true);
    assert.equal(itnResult.subscription?.currentPeriodEnd, '2027-01-01T00:00:00.000Z');

    const beforeEnd = new Date('2026-12-20T00:00:00.000Z');
    const resolver = new BillingEntitlementResolver({
      getSubscription: (tId) => subStore.getSubscription(tId),
      now: () => beforeEnd,
    });
    const entitlement = await resolver.resolve({
      uid: 'user-1',
      tenantId: 'tenant-itn-cancel',
      sg26: 'C0160000000000010000000000',
    });
    assert.equal(entitlement.entitled, true);
    assert.equal(entitlement.subscriptionStatus, 'canceled');

    const metered = await subStore.recordExportUsage('tenant-itn-cancel', beforeEnd);
    assert.equal(metered.allowed, true);
    assert.equal(metered.remaining, 194);
  });

  test('CANCELLED ITN ignores mismatched stale subscriptionToken and preserves active subscription and tenant maxUsers', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-upgraded',
      planId: 'team',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 2,
      maxUsers: 15,
      monthlyPriceZar: 660,
      gatewaySubscriptionToken: 'tok_new_team',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await fakeDb.collection('tenants').doc('tenant-upgraded').set({
      id: 'tenant-upgraded',
      maxUsers: 15,
      tier: 'standard',
    });

    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });
    const staleResult = await processor.process({
      tenantId: 'tenant-upgraded',
      planId: 'pro',
      gatewayPaymentId: 'pf_stale_cancel_1',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'tok_old_pro',
      now: new Date('2026-12-15T10:00:00.000Z'),
    });

    assert.equal(staleResult.success, true);
    assert.equal(staleResult.message, 'STALE_SUBSCRIPTION_TOKEN_IGNORED');
    assert.equal(staleResult.subscription?.status, 'active');
    assert.equal(staleResult.subscription?.planId, 'team');
    assert.equal(staleResult.subscription?.gatewaySubscriptionToken, 'tok_new_team');

    const storedSub = await subStore.getSubscription('tenant-upgraded');
    assert.equal(storedSub?.status, 'active');
    assert.equal(storedSub?.planId, 'team');
    const storedTenant = await fakeDb.collection('tenants').doc('tenant-upgraded').get();
    assert.equal(storedTenant.data()?.maxUsers, 15);
  });

  test('CANCELLED ITN with matching subscriptionToken preserves contracted tenants/{tenantId}.maxUsers during active grace period and downgrades to 2 after currentPeriodEnd', async () => {
    const fakeDb = createFakeFirestore();
    const subStore = new SubscriptionStore({ db: fakeDb as any });

    await subStore.upsertSubscription({
      tenantId: 'tenant-matching-cancel',
      planId: 'team',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 200,
      exportsUsed: 5,
      maxUsers: 15,
      monthlyPriceZar: 660,
      gatewaySubscriptionToken: 'tok_team_active',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    await fakeDb.collection('tenants').doc('tenant-matching-cancel').set({
      id: 'tenant-matching-cancel',
      maxUsers: 15,
      tier: 'standard',
    });

    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });
    const graceNow = new Date('2026-12-15T10:00:00.000Z');
    const cancelResult = await processor.process({
      tenantId: 'tenant-matching-cancel',
      planId: 'team',
      gatewayPaymentId: 'pf_match_cancel_1',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'tok_team_active',
      now: graceNow,
    });

    assert.equal(cancelResult.success, true);
    assert.equal(cancelResult.subscription?.status, 'canceled');
    assert.equal(cancelResult.subscription?.cancelAtPeriodEnd, true);

    // During active grace period (before 2027-01-01), contracted 15 seats are preserved
    const storedTenantDuringGrace = await fakeDb.collection('tenants').doc('tenant-matching-cancel').get();
    assert.equal(storedTenantDuringGrace.data()?.maxUsers, 15);
    assert.equal(
      resolveEffectiveMaxUsers(cancelResult.subscription, storedTenantDuringGrace.data()?.maxUsers, graceNow),
      15
    );

    // Even without a follow-up webhook, resolveEffectiveMaxUsers enforces free tier (2) once currentPeriodEnd passes
    const afterExpiry = new Date('2027-01-02T00:00:00.000Z');
    assert.equal(
      resolveEffectiveMaxUsers(cancelResult.subscription, storedTenantDuringGrace.data()?.maxUsers, afterExpiry),
      2
    );

    // And a CANCELLED ITN arriving after currentPeriodEnd resets tenants/{tenantId}.maxUsers to 2
    const expiredCancelResult = await processor.process({
      tenantId: 'tenant-matching-cancel',
      planId: 'team',
      gatewayPaymentId: 'pf_match_cancel_2',
      gatewayId: 'payfast',
      status: 'CANCELLED',
      subscriptionToken: 'tok_team_active',
      now: afterExpiry,
    });
    assert.equal(expiredCancelResult.success, true);
    const storedTenantAfterExpiry = await fakeDb.collection('tenants').doc('tenant-matching-cancel').get();
    assert.equal(storedTenantAfterExpiry.data()?.maxUsers, 2);
  });

  test('allocates strictly monotonic sequential invoice numbers across subscriptions, credit packs, and commercial orders without burning numbers on replays', async () => {
    const fakeDb = createFakeFirestore();
    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });
    const creditStore = new CreditBalanceStore({ db: fakeDb as any });
    const gateway = new PaymentGatewayService({
      db: fakeDb as any,
      provider: new MockPaymentProvider(),
      secretKey: 'test-hmac-seq-000000',
    });

    const fixedNow = new Date('2026-12-28T10:00:00.000Z');

    // 1. Subscription COMPLETE ITN -> CW-202612-000001
    const sub1 = await processor.process({
      tenantId: 'tenant-seq',
      planId: 'pro',
      gatewayPaymentId: 'pf_sub_seq_1',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      now: fixedNow,
    });
    assert.equal(sub1.success, true);
    assert.equal(sub1.alreadyProcessed, false);
    assert.equal(sub1.transaction?.invoiceNumber, 'CW-202612-000001');

    // Replay subscription ITN -> must NOT burn sequence number
    const sub1Replay = await processor.process({
      tenantId: 'tenant-seq',
      planId: 'pro',
      gatewayPaymentId: 'pf_sub_seq_1',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      now: fixedNow,
    });
    assert.equal(sub1Replay.alreadyProcessed, true);
    assert.equal(sub1Replay.transaction?.invoiceNumber, 'CW-202612-000001');

    // 2. Credit pack grant -> CW-202612-000002
    const pack1 = await creditStore.grantCreditsFromPayment({
      tenantId: 'tenant-seq',
      packId: 'pack_5',
      gatewayPaymentId: 'pf_pack_seq_2',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      now: fixedNow,
    });
    assert.equal(pack1.success, true);
    assert.equal(pack1.alreadyProcessed, false);
    assert.equal(pack1.transaction?.invoiceNumber, 'CW-202612-000002');

    // Replay credit pack ITN -> must NOT burn sequence number
    const pack1Replay = await creditStore.grantCreditsFromPayment({
      tenantId: 'tenant-seq',
      packId: 'pack_5',
      gatewayPaymentId: 'pf_pack_seq_2',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      now: fixedNow,
    });
    assert.equal(pack1Replay.alreadyProcessed, true);
    assert.equal(pack1Replay.transaction?.invoiceNumber, 'CW-202612-000002');

    // 3. Commercial dossier order -> ...-000003 stored on commercial_transactions
    const comm1 = await gateway.processWebhookPayment({
      pspReference: 'pf_comm_seq_3',
      sessionId: 'sess_comm_seq_3',
      amountZar: 450,
      status: 'COMPLETE',
      buyerEmail: 'buyer@firm.co.za',
      erfNumber: '1234',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
      sealId: 'seal_seq_3',
    });
    assert.equal(comm1.success, true);
    assert.equal(comm1.alreadyProcessed, false);
    assert.match(String(comm1.invoiceNumber), /^CW-\d{6}-000003$/);

    const storedCommercial = await fakeDb.collection('commercial_transactions').doc('pf_comm_seq_3').get();
    assert.equal(storedCommercial.data()?.invoiceNumber, comm1.invoiceNumber);

    // Replay commercial order -> must NOT burn sequence number
    const comm1Replay = await gateway.processWebhookPayment({
      pspReference: 'pf_comm_seq_3',
      sessionId: 'sess_comm_seq_3',
      amountZar: 450,
      status: 'COMPLETE',
      buyerEmail: 'buyer@firm.co.za',
      erfNumber: '1234',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
      sealId: 'seal_seq_3',
    });
    assert.equal(comm1Replay.alreadyProcessed, true);
    assert.equal(comm1Replay.invoiceNumber, comm1.invoiceNumber);

    // 4. Next subscription payment -> CW-202612-000004 (proves no gaps from replays)
    const sub2 = await processor.process({
      tenantId: 'tenant-seq',
      planId: 'team',
      gatewayPaymentId: 'pf_sub_seq_4',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      now: fixedNow,
    });
    assert.equal(sub2.transaction?.invoiceNumber, 'CW-202612-000004');
  });

  test('POST /api/billing/subscription/resume rejects canceled PayFast subscriptions with 409 instead of calling unpauseSubscription', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const start = serverSrc.indexOf('"/api/billing/subscription/resume"');
    assert.notEqual(start, -1, 'server.ts must define /api/billing/subscription/resume');
    const nextRoute = serverSrc.indexOf('\n  app.', start + 1);
    const resumeBlock = serverSrc.slice(start, nextRoute === -1 ? undefined : nextRoute);

    assert.match(resumeBlock, /res\.status\(409\)\.json\(/, 'Resume route must return 409 Conflict for canceled subscriptions');
    assert.ok(
      resumeBlock.includes('SUBSCRIPTION_CANCELED_RESUBSCRIBE_REQUIRED'),
      'Resume route must return structured SUBSCRIPTION_CANCELED_RESUBSCRIBE_REQUIRED code'
    );
    assert.ok(
      resumeBlock.includes('/api/billing/create-checkout-session'),
      'Resume 409 response must direct clients to /api/billing/create-checkout-session'
    );
    assert.equal(
      resumeBlock.includes('unpauseSubscription'),
      false,
      'Resume route must not call provider.unpauseSubscription on canceled PayFast tokens'
    );
    assert.equal(
      resumeBlock.includes('PSP_RESUME_FAILED'),
      false,
      'Resume route must not return 502 PSP_RESUME_FAILED'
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
