/**
 * ============================================================
 * FILE: scripts/billing-routes.test.ts
 * PURPOSE:
 *   Real Express HTTP integration tests for tenant subscription
 *   billing routes (/cancel, /resume, /change-plan) and period-end
 *   mandate cleanup against a stateful mock PayFast Subscriptions API.
 *
 * RESPONSIBILITIES:
 *   - Exercise real Express handlers over HTTP for /cancel, /resume, /change-plan
 *   - Verify upgrades route through Path B replacement checkout (never R0 in-place)
 *   - Verify downgrades defer entitlement reduction via pendingPlanId until renewal ITN
 *   - Verify cancelAtPeriodEnd subscriptions bypass Path A to Path B checkout
 *   - Verify /cancel pauses and /resume unpauses before currentPeriodEnd
 *   - Verify /resume rejects empty gatewaySubscriptionToken with HTTP 409 MISSING_GATEWAY_MANDATE
 *   - Verify period-end cleanup permanently cancels expired paused mandates after currentPeriodEnd
 *
 * ARCHITECTURE ROLE:
 *   HTTP contract & state-machine test suite for billing subscription routes.
 *
 * KEY ELEMENTS:
 *   - Stateful mock PayFast Subscriptions API v1 fetch stub (active/paused/canceled)
 *   - Ephemeral Express HTTP server mounting real billing route handlers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ../src/server/routes/billingSubscriptionRoutes.ts
 *   - ../src/services/billing/SubscriptionStore.ts
 *   - ../src/services/billing/SubscriptionWebhookProcessor.ts
 *   - ../src/services/commercial/PaymentGatewayService.ts
 *
 * DATA FLOW:
 *   HTTP request -> Express billing route handler -> stateful PayFast stub + fake Firestore -> assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced static endpoint array length assertions with full HTTP route tests.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express, { type RequestHandler } from 'express';
import {
  cleanupExpiredCanceledSubscriptions,
  createBillingCancelHandler,
  createBillingChangePlanHandler,
  createBillingResumeHandler,
} from '../src/server/routes/billingSubscriptionRoutes.ts';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.ts';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.ts';
import {
  PayFastPaymentProvider,
  PaymentGatewayService,
} from '../src/services/commercial/PaymentGatewayService.ts';
import type { SubscriptionRecord } from '../src/services/billing/types.ts';

type PayFastMandateState = 'active' | 'paused' | 'canceled';

function createStatefulPayFastMock(initialStates: Record<string, PayFastMandateState> = {}) {
  const tokenStates = new Map<string, PayFastMandateState>(Object.entries(initialStates));
  const calls: Array<{ method: string; url: string; action: string; token: string; body?: Record<string, unknown> }> = [];

  const mockFetch: typeof fetch = async (input: any, init?: any) => {
    const url = String(input);
    const method = String(init?.method || 'GET').toUpperCase();
    const parsedUrl = new URL(url);
    const match = parsedUrl.pathname.match(/^\/subscriptions\/([^/]+)\/(update|cancel|pause|unpause)$/);
    assert.ok(match, `Unexpected PayFast API path: ${parsedUrl.pathname}`);

    const token = decodeURIComponent(match[1]);
    const action = match[2];
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    calls.push({ method, url, action, token, body });

    const currentState: PayFastMandateState = tokenStates.get(token) ?? 'active';

    const fail = (message: string, status = 400) =>
      new Response(JSON.stringify({ code: status, status: 'failed', data: { response: message } }), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

    const ok = () =>
      new Response(JSON.stringify({ code: 200, status: 'success', data: { response: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    if (action === 'update') {
      if (currentState === 'canceled') return fail('Cannot update a canceled subscription token');
      if (currentState === 'paused') return fail('Cannot update a paused subscription token');
      tokenStates.set(token, 'active');
      return ok();
    }

    if (action === 'pause') {
      if (currentState === 'canceled') return fail('Cannot pause a canceled subscription token');
      if (currentState === 'paused') return fail('Subscription token is already paused');
      tokenStates.set(token, 'paused');
      return ok();
    }

    if (action === 'unpause') {
      if (currentState === 'canceled') return fail('Cannot unpause a permanently canceled subscription token');
      if (currentState === 'active') return fail('Subscription token is not paused');
      tokenStates.set(token, 'active');
      return ok();
    }

    if (action === 'cancel') {
      if (currentState === 'canceled') return fail('Subscription token is already canceled');
      tokenStates.set(token, 'canceled');
      return ok();
    }

    return fail('Unsupported action', 404);
  };

  return { tokenStates, calls, mockFetch };
}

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
        get: async () => {
          const docs: Array<{ id: string; data: () => Record<string, any> }> = [];
          for (const [key, value] of store.entries()) {
            if (key.startsWith(`${collName}/`) && value[field] === val) {
              docs.push({
                id: key.slice(collName.length + 1),
                data: () => ({ ...value }),
              });
            }
          }
          return { docs, empty: docs.length === 0 };
        },
      }),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const writes: Array<{ ref: any; data: Record<string, any>; options?: { merge?: boolean } }> = [];
      const tx = {
        get: async (ref: any) => ref.get(),
        set: (ref: any, data: Record<string, any>, options?: { merge?: boolean }) => {
          writes.push({ ref, data, options });
        },
        update: (ref: any, data: Record<string, any>) => {
          writes.push({ ref, data, options: { merge: true } });
        },
      };
      const result = await fn(tx);
      for (const w of writes) {
        await w.ref.set(w.data, w.options);
      }
      return result;
    },
    _store: store,
  };
}

async function withBillingTestServer(
  options: {
    tenantId: string;
    initialStates?: Record<string, PayFastMandateState>;
    now?: () => Date;
  },
  run: (ctx: {
    baseUrl: string;
    db: ReturnType<typeof createFakeFirestore>;
    subStore: SubscriptionStore;
    provider: PayFastPaymentProvider;
    payfast: ReturnType<typeof createStatefulPayFastMock>;
  }) => Promise<void>
) {
  const db = createFakeFirestore();
  const subStore = new SubscriptionStore({ db: db as any });
  const payfast = createStatefulPayFastMock(options.initialStates);
  const provider = new PayFastPaymentProvider({
    merchantId: '10000100',
    merchantKey: 'test-merchant-00',
    passphrase: 'test-billing-passphrase',
    isSandbox: true,
    fetchFn: payfast.mockFetch,
  });

  const paymentService = new PaymentGatewayService({
    db: db as any,
    provider,
    secretKey: 'test-billing-hmac',
  });

  const authStub: RequestHandler = (req, res, next) => {
    (req as any).auth = {
      decodedToken: { uid: 'admin-uid-1', email: 'admin@firm.co.za' },
      identity: { role: 'tenant_admin', tenantId: options.tenantId },
    };
    res.locals.authorizedTenantId = options.tenantId;
    next();
  };

  const deps = {
    getDb: () => db,
    getAuthorizedTenantId: (res: express.Response) => String(res.locals.authorizedTenantId),
    resolveProvider: () => provider,
    getPaymentGatewayService: () => paymentService,
    port: 3000,
    now: options.now,
  };

  const app = express();
  app.use(express.json());
  app.post('/api/billing/subscription/cancel', authStub, createBillingCancelHandler(deps));
  app.post('/api/billing/subscription/resume', authStub, createBillingResumeHandler(deps));
  app.post('/api/billing/subscription/change-plan', authStub, createBillingChangePlanHandler(deps));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run({ baseUrl, db, subStore, provider, payfast });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeSub(overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  return {
    tenantId: 'tenant-http-1',
    planId: 'pro',
    status: 'active',
    currentPeriodStart: '2026-12-01T00:00:00.000Z',
    currentPeriodEnd: '2027-01-01T00:00:00.000Z',
    exportQuota: 50,
    exportsUsed: 4,
    maxUsers: 5,
    monthlyPriceZar: 299,
    cancelAtPeriodEnd: false,
    canceledAt: null,
    gatewaySubscriptionToken: 'pf-sub-pro-01',
    pendingPlanId: null,
    previousGatewaySubscriptionToken: null,
    requiresManualReconciliation: false,
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Billing HTTP routes — /change-plan, /cancel, /resume, and period-end cleanup', () => {
  test('POST /change-plan upgrade (pro -> enterprise) routes through Path B checkout and leaves Firestore on pro until COMPLETE ITN', async () => {
    await withBillingTestServer(
      { tenantId: 'tenant-upgrade', initialStates: { 'pf-sub-pro-01': 'active' } },
      async ({ baseUrl, db, subStore, provider, payfast }) => {
        await subStore.upsertSubscription(
          makeSub({ tenantId: 'tenant-upgrade', planId: 'pro', gatewaySubscriptionToken: 'pf-sub-pro-01' })
        );
        await db.collection('tenants').doc('tenant-upgrade').set({
          id: 'tenant-upgrade',
          currentUsers: 2,
          maxUsers: 5,
          tier: 'standard',
        });

        const res = await fetch(`${baseUrl}/api/billing/subscription/change-plan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planId: 'enterprise' }),
        });
        const payload = (await res.json()) as Record<string, any>;

        assert.equal(res.status, 200);
        assert.equal(payload.success, true);
        assert.equal(payload.mode, 'checkout');
        assert.equal(payload.direction, 'upgrade');
        assert.equal(typeof payload.checkoutUrl, 'string');
        assert.ok(payload.checkoutUrl.includes('sandbox.payfast.co.za'));
        assert.equal(payload.amountZar, 1990);

        // PayFast PATCH /update must NOT have been called
        assert.equal(payfast.calls.length, 0);

        // Firestore must remain on Pro until COMPLETE ITN arrives
        const storedSub = await subStore.getSubscription('tenant-upgrade');
        assert.equal(storedSub?.planId, 'pro');
        assert.equal(storedSub?.exportQuota, 50);
        assert.equal(storedSub?.maxUsers, 5);
        assert.equal(storedSub?.pendingPlanId, 'enterprise');
        assert.equal(storedSub?.previousGatewaySubscriptionToken, 'pf-sub-pro-01');

        const tenantSnap = await db.collection('tenants').doc('tenant-upgrade').get();
        assert.equal(tenantSnap.data()?.maxUsers, 5);
        assert.equal(tenantSnap.data()?.tier, 'standard');

        // Once verified COMPLETE ITN arrives, Enterprise unlocks and old Pro token is canceled once
        const processor = new SubscriptionWebhookProcessor({
          db: db as any,
          cancelPriorSubscription: async (token) => provider.cancelSubscription({ token }),
        });
        const itnResult = await processor.process({
          tenantId: 'tenant-upgrade',
          planId: 'enterprise',
          gatewayPaymentId: 'pf_upgrade_itn_1',
          gatewayId: 'payfast',
          status: 'COMPLETE',
          subscriptionToken: 'pf-sub-ent-02',
          now: new Date('2026-12-28T10:00:00.000Z'),
        });

        assert.equal(itnResult.success, true);
        assert.equal(itnResult.priorTokenCanceled, true);
        assert.equal(payfast.tokenStates.get('pf-sub-pro-01'), 'canceled');
        assert.equal(payfast.calls.filter((c) => c.action === 'cancel' && c.token === 'pf-sub-pro-01').length, 1);

        const upgradedSub = await subStore.getSubscription('tenant-upgrade');
        assert.equal(upgradedSub?.planId, 'enterprise');
        assert.equal(upgradedSub?.exportQuota, 1000);
        assert.equal(upgradedSub?.maxUsers, 50);
        assert.equal(upgradedSub?.pendingPlanId, null);

        const upgradedTenant = await db.collection('tenants').doc('tenant-upgrade').get();
        assert.equal(upgradedTenant.data()?.maxUsers, 50);
        assert.equal(upgradedTenant.data()?.tier, 'enterprise');
      }
    );
  });

  test('POST /change-plan downgrade (enterprise -> pro) updates recurring amount, sets pendingPlanId, and keeps enterprise until renewal ITN', async () => {
    await withBillingTestServer(
      { tenantId: 'tenant-downgrade', initialStates: { 'pf-sub-ent-01': 'active' } },
      async ({ baseUrl, db, subStore, payfast }) => {
        await subStore.upsertSubscription(
          makeSub({
            tenantId: 'tenant-downgrade',
            planId: 'enterprise',
            exportQuota: 1000,
            maxUsers: 50,
            monthlyPriceZar: 1990,
            gatewaySubscriptionToken: 'pf-sub-ent-01',
          })
        );
        await db.collection('tenants').doc('tenant-downgrade').set({
          id: 'tenant-downgrade',
          currentUsers: 3,
          maxUsers: 50,
          tier: 'enterprise',
        });

        const res = await fetch(`${baseUrl}/api/billing/subscription/change-plan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planId: 'pro' }),
        });
        const payload = (await res.json()) as Record<string, any>;

        assert.equal(res.status, 200);
        assert.equal(payload.success, true);
        assert.equal(payload.mode, 'in_place');
        assert.equal(payload.direction, 'downgrade');
        assert.equal(payload.deferred, true);
        assert.equal(payload.subscription.planId, 'enterprise');
        assert.equal(payload.subscription.pendingPlanId, 'pro');
        assert.equal(payload.subscription.exportQuota, 1000);
        assert.equal(payload.subscription.maxUsers, 50);
        assert.equal(payload.subscription.hasGatewayMandate, true);
        assert.equal('gatewaySubscriptionToken' in payload.subscription, false);

        // PayFast PATCH /update called with Pro monthly price (29900 cents)
        assert.equal(payfast.calls.length, 1);
        assert.equal(payfast.calls[0].method, 'PATCH');
        assert.equal(payfast.calls[0].action, 'update');
        assert.equal(payfast.calls[0].token, 'pf-sub-ent-01');
        assert.deepEqual(payfast.calls[0].body, { amount: 29900 });

        // Firestore tenant still has Enterprise entitlements during current cycle
        const tenantBeforeRenewal = await db.collection('tenants').doc('tenant-downgrade').get();
        assert.equal(tenantBeforeRenewal.data()?.maxUsers, 50);
        assert.equal(tenantBeforeRenewal.data()?.tier, 'enterprise');

        // Next COMPLETE renewal ITN on same mandate applies deferred pendingPlanId: 'pro'
        const processor = new SubscriptionWebhookProcessor({ db: db as any });
        const renewalRes = await processor.process({
          tenantId: 'tenant-downgrade',
          planId: 'enterprise', // PayFast still echoes original checkout custom_str2
          gatewayPaymentId: 'pf_renewal_itn_1',
          gatewayId: 'payfast',
          status: 'COMPLETE',
          amountZar: 299,
          subscriptionToken: 'pf-sub-ent-01',
          now: new Date('2027-01-01T00:05:00.000Z'),
        });

        assert.equal(renewalRes.success, true);
        assert.equal(renewalRes.subscription?.planId, 'pro');
        assert.equal(renewalRes.subscription?.exportQuota, 50);
        assert.equal(renewalRes.subscription?.maxUsers, 5);
        assert.equal(renewalRes.subscription?.monthlyPriceZar, 299);
        assert.equal(renewalRes.subscription?.pendingPlanId, null);
        assert.equal(renewalRes.transaction?.amountZar, 299);
        assert.equal(renewalRes.transaction?.planId, 'pro');

        const tenantAfterRenewal = await db.collection('tenants').doc('tenant-downgrade').get();
        assert.equal(tenantAfterRenewal.data()?.maxUsers, 5);
        assert.equal(tenantAfterRenewal.data()?.tier, 'standard');
      }
    );
  });

  test('POST /change-plan skips Path A and returns Path B replacement checkout when cancelAtPeriodEnd is true', async () => {
    await withBillingTestServer(
      { tenantId: 'tenant-canceled-switch', initialStates: { 'pf-sub-ent-02': 'paused' } },
      async ({ baseUrl, db, subStore, payfast }) => {
        await subStore.upsertSubscription(
          makeSub({
            tenantId: 'tenant-canceled-switch',
            planId: 'enterprise',
            exportQuota: 1000,
            maxUsers: 50,
            monthlyPriceZar: 1990,
            cancelAtPeriodEnd: true,
            canceledAt: '2026-12-20T00:00:00.000Z',
            gatewaySubscriptionToken: 'pf-sub-ent-02',
          })
        );
        await db.collection('tenants').doc('tenant-canceled-switch').set({
          id: 'tenant-canceled-switch',
          currentUsers: 2,
          maxUsers: 50,
          tier: 'enterprise',
        });

        const res = await fetch(`${baseUrl}/api/billing/subscription/change-plan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ planId: 'pro' }),
        });
        const payload = (await res.json()) as Record<string, any>;

        assert.equal(res.status, 200);
        assert.equal(payload.success, true);
        assert.equal(payload.mode, 'checkout');
        assert.equal(typeof payload.checkoutUrl, 'string');
        // Must NOT attempt PATCH /update against a paused/canceled mandate
        assert.equal(payfast.calls.length, 0);

        // cancelAtPeriodEnd remains true (no silent un-cancellation)
        const storedSub = await subStore.getSubscription('tenant-canceled-switch');
        assert.equal(storedSub?.cancelAtPeriodEnd, true);
        assert.equal(storedSub?.pendingPlanId, 'pro');
        assert.equal(storedSub?.previousGatewaySubscriptionToken, 'pf-sub-ent-02');
      }
    );
  });

  test('POST /cancel calls PUT /pause and POST /resume before currentPeriodEnd calls PUT /unpause and succeeds', async () => {
    await withBillingTestServer(
      {
        tenantId: 'tenant-pause-resume',
        initialStates: { 'pf-sub-team-01': 'active' },
        now: () => new Date('2026-12-20T00:00:00.000Z'),
      },
      async ({ baseUrl, subStore, payfast }) => {
        await subStore.upsertSubscription(
          makeSub({
            tenantId: 'tenant-pause-resume',
            planId: 'team',
            exportQuota: 200,
            maxUsers: 15,
            monthlyPriceZar: 660,
            currentPeriodEnd: '2027-01-01T00:00:00.000Z',
            gatewaySubscriptionToken: 'pf-sub-team-01',
          })
        );

        const cancelRes = await fetch(`${baseUrl}/api/billing/subscription/cancel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        const cancelPayload = (await cancelRes.json()) as Record<string, any>;

        assert.equal(cancelRes.status, 200);
        assert.equal(cancelPayload.success, true);
        assert.equal(cancelPayload.subscription.cancelAtPeriodEnd, true);
        assert.equal(cancelPayload.subscription.status, 'active');
        assert.equal('gatewaySubscriptionToken' in cancelPayload.subscription, false);
        assert.equal(payfast.calls[0].method, 'PUT');
        assert.equal(payfast.calls[0].action, 'pause');
        assert.equal(payfast.tokenStates.get('pf-sub-team-01'), 'paused');

        const resumeRes = await fetch(`${baseUrl}/api/billing/subscription/resume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        const resumePayload = (await resumeRes.json()) as Record<string, any>;

        assert.equal(resumeRes.status, 200);
        assert.equal(resumePayload.success, true);
        assert.equal(resumePayload.subscription.cancelAtPeriodEnd, false);
        assert.equal(resumePayload.subscription.canceledAt, null);
        assert.equal(resumePayload.subscription.status, 'active');
        assert.equal('gatewaySubscriptionToken' in resumePayload.subscription, false);
        assert.equal(payfast.calls[1].method, 'PUT');
        assert.equal(payfast.calls[1].action, 'unpause');
        assert.equal(payfast.tokenStates.get('pf-sub-team-01'), 'active');
      }
    );
  });

  test('POST /resume returns HTTP 409 MISSING_GATEWAY_MANDATE without modifying Firestore when gatewaySubscriptionToken is empty', async () => {
    await withBillingTestServer(
      {
        tenantId: 'tenant-no-token',
        now: () => new Date('2026-12-20T00:00:00.000Z'),
      },
      async ({ baseUrl, subStore, payfast }) => {
        await subStore.upsertSubscription(
          makeSub({
            tenantId: 'tenant-no-token',
            planId: 'pro',
            cancelAtPeriodEnd: true,
            canceledAt: '2026-12-15T00:00:00.000Z',
            requiresManualReconciliation: true,
            gatewaySubscriptionToken: '',
            updatedAt: '2026-12-15T00:00:00.000Z',
          })
        );

        const res = await fetch(`${baseUrl}/api/billing/subscription/resume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        const payload = (await res.json()) as Record<string, any>;

        assert.equal(res.status, 409);
        assert.equal(payload.code, 'MISSING_GATEWAY_MANDATE');
        assert.equal(payfast.calls.length, 0);

        // Firestore must be completely unmodified and requiresManualReconciliation preserved
        const storedSub = await subStore.getSubscription('tenant-no-token');
        assert.equal(storedSub?.cancelAtPeriodEnd, true);
        assert.equal(storedSub?.canceledAt, '2026-12-15T00:00:00.000Z');
        assert.equal(storedSub?.requiresManualReconciliation, true);
        assert.equal(storedSub?.updatedAt, '2026-12-15T00:00:00.000Z');
      }
    );
  });

  test('Period-end cleanup permanently cancels expired paused mandates after currentPeriodEnd and rejects subsequent unpause/update', async () => {
    await withBillingTestServer(
      {
        tenantId: 'tenant-expired-pause',
        initialStates: { 'pf-sub-exp-01': 'paused' },
      },
      async ({ db, subStore, provider, payfast }) => {
        await subStore.upsertSubscription(
          makeSub({
            tenantId: 'tenant-expired-pause',
            planId: 'enterprise',
            exportQuota: 1000,
            maxUsers: 50,
            monthlyPriceZar: 1990,
            cancelAtPeriodEnd: true,
            canceledAt: '2026-12-10T00:00:00.000Z',
            currentPeriodEnd: '2026-12-25T00:00:00.000Z',
            gatewaySubscriptionToken: 'pf-sub-exp-01',
          })
        );
        await db.collection('tenants').doc('tenant-expired-pause').set({
          id: 'tenant-expired-pause',
          currentUsers: 2,
          maxUsers: 50,
          tier: 'enterprise',
        });

        const sweep = await cleanupExpiredCanceledSubscriptions({
          db,
          provider,
          now: new Date('2026-12-28T00:00:00.000Z'),
        });

        assert.equal(sweep.scanned, 1);
        assert.equal(sweep.finalized, 1);
        assert.equal(sweep.failed, 0);
        assert.equal(payfast.calls[0].method, 'PUT');
        assert.equal(payfast.calls[0].action, 'cancel');
        assert.equal(payfast.tokenStates.get('pf-sub-exp-01'), 'canceled');

        const finalizedSub = await subStore.getSubscription('tenant-expired-pause');
        assert.equal(finalizedSub?.status, 'canceled');
        assert.equal(finalizedSub?.planId, 'free');
        assert.equal(finalizedSub?.exportQuota, 5);
        assert.equal(finalizedSub?.maxUsers, 2);

        const finalizedTenant = await db.collection('tenants').doc('tenant-expired-pause').get();
        assert.equal(finalizedTenant.data()?.maxUsers, 2);
        assert.equal(finalizedTenant.data()?.tier, 'standard');

        // Stateful PayFast server must reject both unpause and update on the canceled token
        const unpauseAfterCancel = await provider.unpauseSubscription({ token: 'pf-sub-exp-01' });
        assert.equal(unpauseAfterCancel.success, false);
        assert.equal(unpauseAfterCancel.statusCode, 400);

        const updateAfterCancel = await provider.updateSubscriptionAmount({
          token: 'pf-sub-exp-01',
          amountZar: 660,
        });
        assert.equal(updateAfterCancel.success, false);
        assert.equal(updateAfterCancel.statusCode, 400);
      }
    );
  });

  test('Resume returns 409 SUBSCRIPTION_CANCELED_RESUBSCRIBE_REQUIRED when mandate status is already permanently canceled', async () => {
    await withBillingTestServer(
      {
        tenantId: 'tenant-perm-canceled',
        initialStates: { 'pf-sub-canceled-01': 'canceled' },
      },
      async ({ baseUrl, subStore, payfast }) => {
        await subStore.upsertSubscription(
          makeSub({
            tenantId: 'tenant-perm-canceled',
            planId: 'team',
            status: 'canceled',
            cancelAtPeriodEnd: true,
            canceledAt: '2026-12-15T00:00:00.000Z',
            currentPeriodEnd: '2027-01-15T00:00:00.000Z',
            gatewaySubscriptionToken: 'pf-sub-canceled-01',
          })
        );

        const res = await fetch(`${baseUrl}/api/billing/subscription/resume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        const payload = (await res.json()) as Record<string, any>;
        assert.equal(res.status, 409);
        assert.equal(payload.code, 'SUBSCRIPTION_CANCELED_RESUBSCRIBE_REQUIRED');
        assert.equal(payload.action, 'resubscribe');
        assert.equal(payload.checkoutEndpoint, '/api/billing/create-checkout-session');
        assert.equal(payload.planId, 'team');
        assert.equal(payfast.calls.length, 0, 'Must not call PayFast unpause on permanently canceled mandate');
      }
    );
  });
});
