/**
 * ============================================================
 * FILE: scripts/payfast-subscription-api.test.ts
 * PURPOSE:
 *   Unit tests for PayFastPaymentProvider Subscriptions API v1 signing
 *   and recurring lifecycle operations (update, cancel, resume), plus
 *   SubscriptionWebhookProcessor prior-token cleanup on replacement ITNs.
 *
 * RESPONSIBILITIES:
 *   - Verify PayFast Subscriptions API alphabetical MD5 signing
 *   - Verify fail-closed behavior when merchantId, merchantKey, or passphrase are missing
 *   - Verify PATCH /update (ZAR cents), PUT /cancel, PUT /unpause URLs and ?testing=true
 *   - Verify SubscriptionWebhookProcessor cancels prior recurring tokens on replacement COMPLETE ITNs
 *
 * ARCHITECTURE ROLE:
 *   Domain regression gate for PayFast recurring mandate synchronization.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PayFastPaymentProvider } from '../src/services/commercial/PaymentGatewayService.ts';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.ts';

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
    _store: store,
  };
}

test('PayFastPaymentProvider: signApiRequest produces canonical alphabetical MD5 digest', () => {
  const provider = new PayFastPaymentProvider({
    merchantId: '10000100',
    merchantKey: '46f0cd694581a',
    passphrase: 'secret passphrase',
    isSandbox: true,
  });

  const headers = {
    'merchant-id': '10000100',
    version: 'v1',
    timestamp: '2026-12-24T12:00:00+00:00',
  };
  const sig = provider.signApiRequest(headers, { amount: 29900 });

  const expectedParamString = [
    'amount=29900',
    'merchant-id=10000100',
    'passphrase=secret+passphrase',
    `timestamp=${encodeURIComponent('2026-12-24T12:00:00+00:00')}`,
    'version=v1',
  ].join('&');
  const expected = crypto.createHash('md5').update(expectedParamString).digest('hex');

  assert.equal(sig, expected);
});

test('PayFastPaymentProvider: updateSubscription, cancelSubscription, resumeSubscription send signed requests', async () => {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
  const fakeFetch: typeof fetch = (async (input: any, init?: any) => {
    calls.push({
      url: String(input),
      method: init?.method || 'GET',
      headers: init?.headers || {},
      body: init?.body,
    });
    return new Response(JSON.stringify({ code: 200, status: 'success', data: { message: 'OK' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const provider = new PayFastPaymentProvider({
    merchantId: '10000100',
    merchantKey: '46f0cd694581a',
    passphrase: 'test-passphrase',
    isSandbox: true,
    fetchImpl: fakeFetch,
  });

  const updateRes = await provider.updateSubscription({ token: 'tok_abc', amountZar: 660 });
  assert.equal(updateRes.success, true);
  assert.equal(calls[0].url, 'https://api.payfast.co.za/subscriptions/tok_abc/update?testing=true');
  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[0].headers['merchant-id'], '10000100');
  assert.equal(calls[0].headers.version, 'v1');
  assert.ok(calls[0].headers.signature && calls[0].headers.signature.length === 32);
  assert.deepEqual(JSON.parse(calls[0].body || '{}'), { amount: 66000 });

  const cancelRes = await provider.cancelSubscription({ token: 'tok_abc' });
  assert.equal(cancelRes.success, true);
  assert.equal(calls[1].url, 'https://api.payfast.co.za/subscriptions/tok_abc/cancel?testing=true');
  assert.equal(calls[1].method, 'PUT');

  const resumeRes = await provider.resumeSubscription({ token: 'tok_abc' });
  assert.equal(resumeRes.success, true);
  assert.equal(calls[2].url, 'https://api.payfast.co.za/subscriptions/tok_abc/unpause?testing=true');
  assert.equal(calls[2].method, 'PUT');
});

test('PayFastPaymentProvider: fails closed when passphrase or credentials are missing', async () => {
  let fetchCalled = false;
  const provider = new PayFastPaymentProvider({
    merchantId: '10000100',
    merchantKey: '46f0cd694581a',
    passphrase: '',
    isSandbox: true,
    fetchImpl: (async () => {
      fetchCalled = true;
      return new Response('{}', { status: 200 });
    }) as typeof fetch,
  });

  const res = await provider.cancelSubscription({ token: 'tok_abc' });
  assert.equal(res.success, false);
  assert.equal(res.code, 'PAYFAST_CREDENTIALS_MISSING');
  assert.equal(fetchCalled, false, 'Must fail closed without calling network when credentials are missing');
});

test('SubscriptionWebhookProcessor: cancels prior recurring token when replacement COMPLETE ITN arrives', async () => {
  const fakeDb = createFakeFirestore();
  fakeDb._store.set('subscriptions/tenant-1', {
    tenantId: 'tenant-1',
    planId: 'enterprise',
    status: 'active',
    currentPeriodStart: '2026-11-01T00:00:00.000Z',
    currentPeriodEnd: '2026-12-01T00:00:00.000Z',
    exportQuota: 1000,
    exportsUsed: 20,
    gatewaySubscriptionToken: 'tok_old_enterprise',
    pendingPlanChange: {
      targetPlanId: 'pro',
      previousSubscriptionToken: 'tok_old_enterprise',
      requestedAt: '2026-12-24T00:00:00.000Z',
    },
    updatedAt: '2026-12-24T00:00:00.000Z',
  });

  const canceledTokens: string[] = [];
  const processor = new SubscriptionWebhookProcessor({
    db: fakeDb as any,
    cancelPriorSubscription: async (token) => {
      canceledTokens.push(token);
      return { success: true };
    },
  });

  const result = await processor.process({
    tenantId: 'tenant-1',
    planId: 'pro',
    gatewayPaymentId: 'pf_pay_new_pro_001',
    gatewayId: 'payfast',
    status: 'COMPLETE',
    amountZar: 299,
    subscriptionToken: 'tok_new_pro',
    now: new Date('2026-12-24T10:00:00.000Z'),
  });

  assert.equal(result.success, true);
  assert.equal(result.alreadyProcessed, false);
  assert.equal(result.priorTokenCanceled, true);
  assert.deepEqual(canceledTokens, ['tok_old_enterprise']);

  const stored = fakeDb._store.get('subscriptions/tenant-1') as any;
  assert.equal(stored.planId, 'pro');
  assert.equal(stored.gatewaySubscriptionToken, 'tok_new_pro');
  assert.equal(stored.pendingPlanChange, null);
  assert.equal(stored.manualReconciliationRequired, false);
});

test('SubscriptionWebhookProcessor: flags manualReconciliationRequired if prior token cancel fails', async () => {
  const fakeDb = createFakeFirestore();
  fakeDb._store.set('subscriptions/tenant-2', {
    tenantId: 'tenant-2',
    planId: 'team',
    status: 'active',
    currentPeriodStart: '2026-11-01T00:00:00.000Z',
    currentPeriodEnd: '2026-12-01T00:00:00.000Z',
    exportQuota: 200,
    exportsUsed: 5,
    gatewaySubscriptionToken: 'tok_old_team',
    updatedAt: '2026-12-24T00:00:00.000Z',
  });

  const processor = new SubscriptionWebhookProcessor({
    db: fakeDb as any,
    cancelPriorSubscription: async () => ({ success: false, message: 'PayFast 503' }),
  });

  const result = await processor.process({
    tenantId: 'tenant-2',
    planId: 'enterprise',
    gatewayPaymentId: 'pf_pay_new_ent_002',
    gatewayId: 'payfast',
    status: 'COMPLETE',
    amountZar: 1990,
    subscriptionToken: 'tok_new_enterprise',
  });

  assert.equal(result.success, true);
  assert.equal(result.priorTokenCanceled, false);
  assert.equal(result.priorTokenCancelError, 'PayFast 503');
  const stored = fakeDb._store.get('subscriptions/tenant-2') as any;
  assert.equal(stored.manualReconciliationRequired, true);
});
