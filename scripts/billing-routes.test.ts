/**
 * ============================================================
 * FILE: scripts/billing-routes.test.ts
 * PURPOSE:
 *   Real Express HTTP route tests for billing subscription lifecycle endpoints:
 *   - POST /api/billing/subscription/cancel (permanent PayFast cancellation)
 *   - POST /api/billing/subscription/resume (Path B replacement checkout, never unpause)
 *   - POST /api/billing/subscription/change-plan (deferred Path A + Path B for canceled workspaces)
 *
 * RESPONSIBILITIES:
 *   - Exercise real Express route handlers over loopback HTTP with stateful MockPaymentProvider
 *   - Verify Pro -> Enterprise upgrade defers entitlements until COMPLETE ITN confirms R1,990
 *   - Verify permanent cancellation rejects update/unpause on canceled tokens
 *   - Verify /resume returns mode: 'checkout' with checkoutUrl for canceled & tokenless records
 *   - Verify post-cancel /change-plan routes cleanly to Path B replacement checkout
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';

import {
  registerBillingSubscriptionRoutes,
} from '../src/server/routes/billingSubscriptionRoutes.ts';
import { SubscriptionStore } from '../src/services/billing/SubscriptionStore.ts';
import { SubscriptionWebhookProcessor } from '../src/services/billing/SubscriptionWebhookProcessor.ts';
import {
  MockPaymentProvider,
  PaymentGatewayService,
} from '../src/services/commercial/PaymentGatewayService.ts';

function createFakeFirestore() {
  const store = new Map<string, Record<string, unknown>>();

  const makeDocRef = (collName: string, docId: string) => {
    const key = `${collName}/${docId}`;
    return {
      id: docId,
      get: async () => ({
        exists: store.has(key),
        id: docId,
        data: () => (store.has(key) ? { ...store.get(key) } : null),
      }),
      set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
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

interface TestServerContext {
  baseUrl: string;
  db: ReturnType<typeof createFakeFirestore>;
  provider: MockPaymentProvider;
  subStore: SubscriptionStore;
  close: () => Promise<void>;
}

async function startBillingTestServer(tenantId: string): Promise<TestServerContext> {
  const db = createFakeFirestore();
  const provider = new MockPaymentProvider();
  const paymentService = new PaymentGatewayService({
    db: db as any,
    provider,
    secretKey: 'billing-route-test-hmac-secret',
  });
  const subStore = new SubscriptionStore({ db: db as any });

  const app = express();
  app.use(express.json());

  registerBillingSubscriptionRoutes(app, {
    getTenantId: () => tenantId,
    getActor: () => ({
      uid: 'admin-user-1',
      email: 'admin@firm.co.za',
      role: 'tenant_admin',
      rawIp: '127.0.0.1',
    }),
    getDeps: () => ({
      db: db as any,
      resolveProvider: () => provider,
      getPaymentService: () => paymentService,
      getCheckoutUrlConfig: () => ({
        canonicalOrigin: 'http://127.0.0.1:3000',
        allowedOrigins: new Set(['http://127.0.0.1:3000', 'http://localhost:3000']),
      }),
    }),
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    db,
    provider,
    subStore,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe('Billing subscription HTTP routes (/cancel, /resume, /change-plan)', () => {
  test('POST /api/billing/subscription/change-plan defers Pro -> Enterprise entitlements until COMPLETE ITN at R1,990', async () => {
    const tenantId = 'tenant-deferred-upgrade';
    const ctx = await startBillingTestServer(tenantId);

    try {
      await ctx.db.collection('tenants').doc(tenantId).set({
        id: tenantId,
        currentUsers: 3,
        maxUsers: 5,
        tier: 'standard',
      });
      await ctx.subStore.upsertSubscription({
        tenantId,
        planId: 'pro',
        status: 'active',
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2027-01-01T00:00:00.000Z',
        exportQuota: 50,
        exportsUsed: 10,
        maxUsers: 5,
        monthlyPriceZar: 299,
        cancelAtPeriodEnd: false,
        gatewaySubscriptionToken: 'pf_mandate_pro_01',
        updatedAt: '2026-12-01T00:00:00.000Z',
      });

      const res = await fetch(`${ctx.baseUrl}/api/billing/subscription/change-plan`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ planId: 'enterprise' }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, any>;

      assert.equal(body.success, true);
      assert.equal(body.mode, 'in_place');
      assert.equal(body.scheduled, true);
      assert.equal(body.pendingPlanId, 'enterprise');
      assert.match(String(body.message), /next billing date/i);

      // Response & Firestore must still reflect Pro entitlements (no R0 Enterprise upgrade)
      assert.equal(body.subscription.planId, 'pro');
      assert.equal(body.subscription.exportQuota, 50);
      assert.equal(body.subscription.maxUsers, 5);
      assert.equal(body.subscription.pendingPlanId, 'enterprise');
      assert.equal(body.subscription.gatewaySubscriptionToken, undefined);
      assert.equal(body.subscription.hasGatewayMandate, true);

      const storedBeforeItn = await ctx.subStore.getSubscription(tenantId);
      assert.equal(storedBeforeItn?.planId, 'pro');
      assert.equal(storedBeforeItn?.exportQuota, 50);
      assert.equal(storedBeforeItn?.maxUsers, 5);
      assert.equal(storedBeforeItn?.pendingPlanId, 'enterprise');

      const tenantBeforeItn = await ctx.db.collection('tenants').doc(tenantId).get();
      assert.equal(tenantBeforeItn.data()?.maxUsers, 5);
      assert.equal(tenantBeforeItn.data()?.tier, 'standard');

      // A renewal ITN charged at the old Pro amount (R299) must NOT unlock Enterprise
      const processor = new SubscriptionWebhookProcessor({ db: ctx.db as any });
      const oldPriceItn = await processor.process({
        tenantId,
        planId: 'pro',
        gatewayPaymentId: 'pf_itn_old_price_1',
        gatewayId: 'payfast',
        status: 'COMPLETE',
        amountZar: 299,
        subscriptionToken: 'pf_mandate_pro_01',
        now: new Date('2027-01-01T00:00:00.000Z'),
      });
      assert.equal(oldPriceItn.success, true);
      assert.equal(oldPriceItn.subscription?.planId, 'pro');
      assert.equal(oldPriceItn.subscription?.exportQuota, 50);
      assert.equal(oldPriceItn.subscription?.pendingPlanId, 'enterprise');

      // A COMPLETE renewal ITN at R1,990 activates Enterprise and clears pendingPlanId
      const upgradeItn = await processor.process({
        tenantId,
        planId: 'pro',
        gatewayPaymentId: 'pf_itn_ent_1990_2',
        gatewayId: 'payfast',
        status: 'COMPLETE',
        amountZar: 1990,
        subscriptionToken: 'pf_mandate_pro_01',
        now: new Date('2027-02-01T00:00:00.000Z'),
      });
      assert.equal(upgradeItn.success, true);
      assert.equal(upgradeItn.subscription?.planId, 'enterprise');
      assert.equal(upgradeItn.subscription?.exportQuota, 1000);
      assert.equal(upgradeItn.subscription?.maxUsers, 50);
      assert.equal(upgradeItn.subscription?.monthlyPriceZar, 1990);
      assert.equal(upgradeItn.subscription?.pendingPlanId, null);
      assert.equal(upgradeItn.transaction?.amountZar, 1990);
      assert.equal(upgradeItn.transaction?.planId, 'enterprise');

      const tenantAfterItn = await ctx.db.collection('tenants').doc(tenantId).get();
      assert.equal(tenantAfterItn.data()?.maxUsers, 50);
      assert.equal(tenantAfterItn.data()?.tier, 'enterprise');
    } finally {
      await ctx.close();
    }
  });

  test('POST /cancel permanently cancels mock token; /resume returns mode: checkout and /change-plan routes to Path B', async () => {
    const tenantId = 'tenant-cancel-resume';
    const ctx = await startBillingTestServer(tenantId);

    try {
      await ctx.db.collection('tenants').doc(tenantId).set({
        id: tenantId,
        currentUsers: 2,
        maxUsers: 5,
        tier: 'standard',
      });
      await ctx.subStore.upsertSubscription({
        tenantId,
        planId: 'pro',
        status: 'active',
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2027-12-01T00:00:00.000Z',
        exportQuota: 50,
        exportsUsed: 5,
        maxUsers: 5,
        monthlyPriceZar: 299,
        cancelAtPeriodEnd: false,
        gatewaySubscriptionToken: 'pf_mandate_cancel_01',
        updatedAt: '2026-12-01T00:00:00.000Z',
      });

      // 1. Cancel permanently on PayFast
      const cancelRes = await fetch(`${ctx.baseUrl}/api/billing/subscription/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      });
      assert.equal(cancelRes.status, 200);
      const cancelBody = (await cancelRes.json()) as Record<string, any>;
      assert.equal(cancelBody.success, true);
      assert.equal(cancelBody.subscription.cancelAtPeriodEnd, true);
      assert.equal(ctx.provider.isTokenCanceled('pf_mandate_cancel_01'), true);

      // Stateful mock provider must reject update and unpause on the canceled token
      const rejectedUpdate = await ctx.provider.updateSubscriptionAmount({
        token: 'pf_mandate_cancel_01',
        amountZar: 1990,
      });
      assert.equal(rejectedUpdate.success, false);
      assert.equal(rejectedUpdate.statusCode, 400);

      const rejectedUnpause = await ctx.provider.unpauseSubscription({
        token: 'pf_mandate_cancel_01',
      });
      assert.equal(rejectedUnpause.success, false);
      assert.equal(rejectedUnpause.statusCode, 400);

      // 2. Resume must return mode: 'checkout' with a valid checkoutUrl (never 502 PSP_RESUME_FAILED)
      //    and must leave cancelAtPeriodEnd: true in Firestore until a COMPLETE ITN arrives
      const resumeRes = await fetch(`${ctx.baseUrl}/api/billing/subscription/resume`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          returnUrl: 'http://127.0.0.1:3000/app/settings?tab=billing&billing=success',
          cancelUrl: 'http://127.0.0.1:3000/app/settings?tab=billing&billing=cancelled',
        }),
      });
      assert.equal(resumeRes.status, 200);
      const resumeBody = (await resumeRes.json()) as Record<string, any>;
      assert.equal(resumeBody.success, true);
      assert.equal(resumeBody.mode, 'checkout');
      assert.ok(typeof resumeBody.checkoutUrl === 'string' && resumeBody.checkoutUrl.includes('session_id='));
      assert.equal(resumeBody.subscription.cancelAtPeriodEnd, true);

      const storedAfterResume = await ctx.subStore.getSubscription(tenantId);
      assert.equal(storedAfterResume?.cancelAtPeriodEnd, true);

      // 3. Post-cancel /change-plan must skip Path A (canceled token) and return Path B replacement checkout
      const changeRes = await fetch(`${ctx.baseUrl}/api/billing/subscription/change-plan`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          planId: 'enterprise',
          returnUrl: 'http://127.0.0.1:3000/app/settings?tab=billing&billing=success',
          cancelUrl: 'http://127.0.0.1:3000/app/settings?tab=billing&billing=cancelled',
        }),
      });
      assert.equal(changeRes.status, 200);
      const changeBody = (await changeRes.json()) as Record<string, any>;
      assert.equal(changeBody.success, true);
      assert.equal(changeBody.mode, 'checkout');
      assert.equal(changeBody.direction, 'upgrade');
      assert.ok(typeof changeBody.checkoutUrl === 'string' && changeBody.checkoutUrl.includes('session_id='));

      // Current entitlements remain Pro until checkout ITN settles
      const storedAfterChange = await ctx.subStore.getSubscription(tenantId);
      assert.equal(storedAfterChange?.planId, 'pro');
      assert.equal(storedAfterChange?.exportQuota, 50);
      assert.equal(storedAfterChange?.cancelAtPeriodEnd, true);
    } finally {
      await ctx.close();
    }
  });

  test('POST /resume with empty gatewaySubscriptionToken returns mode: checkout and preserves cancelAtPeriodEnd & requiresManualReconciliation', async () => {
    const tenantId = 'tenant-missing-token';
    const ctx = await startBillingTestServer(tenantId);

    try {
      await ctx.subStore.upsertSubscription({
        tenantId,
        planId: 'team',
        status: 'active',
        currentPeriodStart: '2026-12-01T00:00:00.000Z',
        currentPeriodEnd: '2027-12-01T00:00:00.000Z',
        exportQuota: 200,
        exportsUsed: 12,
        maxUsers: 15,
        monthlyPriceZar: 660,
        cancelAtPeriodEnd: true,
        canceledAt: '2026-12-10T00:00:00.000Z',
        requiresManualReconciliation: true,
        gatewaySubscriptionToken: '',
        updatedAt: '2026-12-10T00:00:00.000Z',
      });

      const resumeRes = await fetch(`${ctx.baseUrl}/api/billing/subscription/resume`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          returnUrl: 'http://127.0.0.1:3000/app/settings?tab=billing&billing=success',
          cancelUrl: 'http://127.0.0.1:3000/app/settings?tab=billing&billing=cancelled',
        }),
      });
      assert.equal(resumeRes.status, 200);
      const resumeBody = (await resumeRes.json()) as Record<string, any>;
      assert.equal(resumeBody.success, true);
      assert.equal(resumeBody.mode, 'checkout');
      assert.ok(typeof resumeBody.checkoutUrl === 'string' && resumeBody.checkoutUrl.length > 0);
      assert.equal(resumeBody.subscription.cancelAtPeriodEnd, true);
      assert.equal(resumeBody.subscription.requiresManualReconciliation, true);

      const stored = await ctx.subStore.getSubscription(tenantId);
      assert.equal(stored?.cancelAtPeriodEnd, true);
      assert.equal(stored?.requiresManualReconciliation, true);
    } finally {
      await ctx.close();
    }
  });
});
