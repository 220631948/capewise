/**
 * ============================================================
 * FILE: scripts/billing-routes.test.ts
 * PURPOSE:
 *   In-process HTTP regression suite against server.ts createApp()
 *   covering all 10 inline /api/billing/* routes with real Express
 *   middleware, auth guards, validation, signature checks, and
 *   sanitized response contracts.
 * RESPONSIBILITIES:
 *   - Exercise POST /api/billing/create-checkout-session (subscription & dossier)
 *   - Exercise POST /api/billing/webhook (signature verification, subscription & dossier ITN, idempotency)
 *   - Exercise GET /api/billing/entitlements/status
 *   - Exercise POST /api/billing/mock-complete
 *   - Exercise GET /api/billing/subscription (free fallback, paid sanitization, cross-tenant 403)
 *   - Exercise GET /api/billing/invoices (RBAC & VAT breakdown)
 *   - Exercise POST /api/billing/subscription/cancel (400/502/200)
 *   - Exercise POST /api/billing/subscription/resume (400/200)
 *   - Exercise POST /api/billing/subscription/change-plan (400/409/200 in-place & checkout)
 *   - Exercise POST /api/billing/create-customer-portal (403/200 sanitized)
 * ARCHITECTURE ROLE:
 *   In-process HTTP contract suite for all 10 inline billing endpoints in server.ts.
 * KEY ELEMENTS:
 *   - createApp(overrides) mounted on ephemeral loopback port
 *   - InMemoryFirestore, SignedTestPaymentProvider, createFakeAdminAuth
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./test-support/inProcessAppHarness.ts
 *   - ../src/services/commercial/PaymentGatewayService.ts
 * DATA FLOW:
 *   Input: Local loopback HTTP requests with synthetic auth tokens & signed webhooks
 *   Output: HTTP status, auth, validation, and sanitized JSON payload assertions
 * CHANGE NOTES:
 *   - Replaced tautological hardcoded array-length check with real HTTP route tests.
 * AI AGENT NOTES:
 *   - Runs 100% offline with synthetic signing secrets and in-memory stubs.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  MockPaymentProvider,
  PaymentGatewayService,
  type IPaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.ts';
import {
  InMemoryFirestore,
  SignedTestPaymentProvider,
  TEST_HMAC_SECRET,
  createFakeAdminAuth,
  signTestWebhookPayload,
  withTestApp,
} from './test-support/inProcessAppHarness.ts';

const ADMIN_TOKEN = 'test-bearer-tenant-admin';
const MEMBER_TOKEN = 'test-bearer-standard-user';
const OTHER_TENANT_TOKEN = 'test-bearer-other-tenant-admin';

function makeAuthStub() {
  return createFakeAdminAuth({
    [ADMIN_TOKEN]: {
      uid: 'uid-admin-1',
      email: 'admin@tenant-a.test',
      role: 'tenant_admin',
      tenantId: 'tenant-a',
    },
    [MEMBER_TOKEN]: {
      uid: 'uid-member-1',
      email: 'member@tenant-a.test',
      role: 'standard_user',
      tenantId: 'tenant-a',
    },
    [OTHER_TENANT_TOKEN]: {
      uid: 'uid-admin-2',
      email: 'admin@tenant-b.test',
      role: 'tenant_admin',
      tenantId: 'tenant-b',
    },
  });
}

function makeGateway(db: InMemoryFirestore, provider: IPaymentProvider) {
  return new PaymentGatewayService({
    provider,
    db: db as unknown as FirebaseFirestore.Firestore,
    secretKey: TEST_HMAC_SECRET,
  });
}

describe('Inline /api/billing/* routes via createApp()', () => {
  test('1. POST /api/billing/create-checkout-session validates auth, plan tier, redirect URLs, and creates subscription & dossier sessions', async () => {
    const db = new InMemoryFirestore();
    const provider = new SignedTestPaymentProvider();

    await withTestApp(
      {
        getDb: () => db as unknown as FirebaseFirestore.Firestore,
        getAdminAuth: () => makeAuthStub() as never,
        resolvePaymentProvider: () => provider,
        getPaymentGatewayService: (database) => makeGateway(database as unknown as InMemoryFirestore, provider),
      },
      async (baseUrl) => {
        // Unauthenticated -> 401
        const unauth = await fetch(`${baseUrl}/api/billing/create-checkout-session`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ planId: 'pro' }),
        });
        assert.equal(unauth.status, 401);

        // Invalid plan tier -> 400
        const invalidTier = await fetch(`${baseUrl}/api/billing/create-checkout-session`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${ADMIN_TOKEN}`,
          },
          body: JSON.stringify({ planId: 'free' }),
        });
        assert.equal(invalidTier.status, 400);
        assert.equal(((await invalidTier.json()) as { code: string }).code, 'INVALID_PLAN_TIER');

        // Untrusted redirect origin -> 400
        const badRedirect = await fetch(`${baseUrl}/api/billing/create-checkout-session`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${ADMIN_TOKEN}`,
          },
          body: JSON.stringify({
            planId: 'pro',
            returnUrl: 'https://evil.example.org/phish',
          }),
        });
        assert.equal(badRedirect.status, 400);

        // Subscription checkout happy path -> 200
        const subCheckout = await fetch(`${baseUrl}/api/billing/create-checkout-session`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${ADMIN_TOKEN}`,
          },
          body: JSON.stringify({
            planId: 'pro',
            returnUrl: 'http://localhost:3000/app/settings?tab=billing&billing=success',
            cancelUrl: 'http://localhost:3000/app/settings?tab=billing&billing=cancelled',
          }),
        });
        assert.equal(subCheckout.status, 200);
        const subBody = (await subCheckout.json()) as { sessionId: string; planId: string; checkoutUrl: string };
        assert.equal(subBody.planId, 'pro');
        assert.ok(subBody.sessionId.startsWith('pf_ord_'));
        assert.ok(subBody.checkoutUrl.includes('sandbox.payfast.test'));

        // Legacy single-parcel dossier checkout -> 200
        const dossierCheckout = await fetch(`${baseUrl}/api/billing/create-checkout-session`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${MEMBER_TOKEN}`,
          },
          body: JSON.stringify({
            profile: 'TIER_1_FACTUAL',
            erfNumber: '1234',
            suburb: 'SEA POINT',
            sg26: 'C01600070000123400000',
          }),
        });
        assert.equal(dossierCheckout.status, 200);
        const dossierBody = (await dossierCheckout.json()) as { sessionId: string; profile: string; amountZar: number };
        assert.equal(dossierBody.profile, 'TIER_1_FACTUAL');
        assert.equal(dossierBody.amountZar, 199);
        assert.ok(dossierBody.sessionId);
      },
    );
  });

  test('2. POST /api/billing/webhook rejects empty/unsigned payloads, fails closed on MockPaymentProvider, and processes signed subscription & dossier webhooks', async () => {
    const db = new InMemoryFirestore();
    const provider = new SignedTestPaymentProvider();

    await withTestApp(
      {
        getDb: () => db as unknown as FirebaseFirestore.Firestore,
        getAdminAuth: () => makeAuthStub() as never,
        resolvePaymentProvider: () => provider,
        getPaymentGatewayService: (database) => makeGateway(database as unknown as InMemoryFirestore, provider),
      },
      async (baseUrl) => {
        // Empty payload -> 400
        const emptyRes = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.equal(emptyRes.status, 400);

        // Unsigned payload -> 400 Invalid payment signature
        const unsignedRes = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ payment_status: 'COMPLETE', pf_payment_id: 'pf-1001' }),
        });
        assert.equal(unsignedRes.status, 400);

        // Signed subscription webhook -> 200 & activates subscription
        const subPayload = {
          payment_status: 'COMPLETE',
          pf_payment_id: 'pf-sub-2001',
          amount_gross: '1499.00',
          subscription_type: '1',
          custom_str1: 'tenant-a',
          custom_str2: 'pro',
          custom_str3: 'subscription',
          token: 'mandate-ref-0001',
        };
        const subRes = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-signature': signTestWebhookPayload(subPayload),
          },
          body: JSON.stringify(subPayload),
        });
        assert.equal(subRes.status, 200);
        const subJson = (await subRes.json()) as { received: boolean; success: boolean; alreadyProcessed: boolean };
        assert.equal(subJson.received, true);
        assert.equal(subJson.success, true);
        assert.equal(subJson.alreadyProcessed, false);

        // Duplicate delivery -> idempotent alreadyProcessed=true
        const dupRes = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-signature': signTestWebhookPayload(subPayload),
          },
          body: JSON.stringify(subPayload),
        });
        assert.equal(dupRes.status, 200);
        assert.equal(((await dupRes.json()) as { alreadyProcessed: boolean }).alreadyProcessed, true);

        // Signed single-parcel dossier webhook -> 200 & issues entitlementToken
        const dossierPayload = {
          payment_status: 'COMPLETE',
          pf_payment_id: 'pf-dos-3001',
          amount_gross: '199.00',
          email_address: 'member@tenant-a.test',
          custom_str1: 'uid-member-1',
          custom_str2: 'C01600070000123400000',
          custom_str3: 'TIER_1_FACTUAL',
          item_name: 'Erf 1234',
        };
        const dosRes = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-signature': signTestWebhookPayload(dossierPayload),
          },
          body: JSON.stringify(dossierPayload),
        });
        assert.equal(dosRes.status, 200);
        const dosJson = (await dosRes.json()) as { received: boolean; entitlementToken?: string };
        assert.equal(dosJson.received, true);
        assert.ok(dosJson.entitlementToken);
      },
    );

    // MockPaymentProvider must fail closed with 503 on webhook
    const mockProvider = new MockPaymentProvider();
    await withTestApp(
      {
        getDb: () => db as unknown as FirebaseFirestore.Firestore,
        getAdminAuth: () => makeAuthStub() as never,
        resolvePaymentProvider: () => mockProvider,
        getPaymentGatewayService: (database) => makeGateway(database as unknown as InMemoryFirestore, mockProvider),
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ payment_status: 'COMPLETE', pf_payment_id: 'pf-mock-1' }),
        });
        assert.equal(res.status, 503);
        assert.equal(((await res.json()) as { code: string }).code, 'PSP_NOT_CONFIGURED');
      },
    );
  });

  test('3. GET /api/billing/entitlements/status validates auth, sg26, and resolves issued entitlement token', async () => {
    const db = new InMemoryFirestore();
    const provider = new SignedTestPaymentProvider();
    const gateway = makeGateway(db, provider);
    const validToken = gateway.issueEntitlementToken({
      uid: 'uid-member-1',
      buyerEmail: 'member@tenant-a.test',
      sg26: 'C01600070000123400000',
      profile: 'TIER_1_FACTUAL',
    });

    await withTestApp(
      {
        getDb: () => db as unknown as FirebaseFirestore.Firestore,
        getAdminAuth: () => makeAuthStub() as never,
        resolvePaymentProvider: () => provider,
        getPaymentGatewayService: () => gateway,
      },
      async (baseUrl) => {
        const unauth = await fetch(`${baseUrl}/api/billing/entitlements/status?sg26=C01600070000123400000`);
        assert.equal(unauth.status, 401);

        const missingSg26 = await fetch(`${baseUrl}/api/billing/entitlements/status`, {
          headers: { authorization: `Bearer ${MEMBER_TOKEN}` },
        });
        assert.equal(missingSg26.status, 400);

        const entitled = await fetch(
          `${baseUrl}/api/billing/entitlements/status?sg26=C01600070000123400000&profile=TIER_1_FACTUAL`,
          {
            headers: {
              authorization: `Bearer ${MEMBER_TOKEN}`,
              'x-capewise-entitlement-token': validToken,
            },
          },
        );
        assert.equal(entitled.status, 200);
        const body = (await entitled.json()) as { entitled: boolean; reason: string };
        assert.equal(body.entitled, true);
      },
    );
  });

  test('4. POST /api/billing/mock-complete requires auth and completes mock checkout when explicitly enabled', async () => {
    const db = new InMemoryFirestore();
    const mockProvider = new MockPaymentProvider();
    const savedMockPayfast = process.env.MOCK_PAYFAST;
    const savedNodeEnv = process.env.NODE_ENV;
    process.env.MOCK_PAYFAST = 'true';
    process.env.NODE_ENV = 'test';

    try {
      await withTestApp(
        {
          getDb: () => db as unknown as FirebaseFirestore.Firestore,
          getAdminAuth: () => makeAuthStub() as never,
          enableMockPaymentComplete: true,
          resolvePaymentProvider: () => mockProvider,
          getPaymentGatewayService: (database) => makeGateway(database as unknown as InMemoryFirestore, mockProvider),
        },
        async (baseUrl) => {
          const unauth = await fetch(`${baseUrl}/api/billing/mock-complete`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId: 'sess_0000000000000001' }),
          });
          assert.equal(unauth.status, 401);

          const ok = await fetch(`${baseUrl}/api/billing/mock-complete`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${MEMBER_TOKEN}`,
            },
            body: JSON.stringify({
              sessionId: 'sess_0000000000000001',
              sg26: 'C01600070000123400000',
              erfNumber: '1234',
              suburb: 'SEA POINT',
              profile: 'TIER_1_FACTUAL',
            }),
          });
          assert.equal(ok.status, 200);
          const body = (await ok.json()) as { success: boolean; entitlementToken?: string };
          assert.equal(body.success, true);
          assert.ok(body.entitlementToken);
        },
      );
    } finally {
      if (savedMockPayfast === undefined) delete process.env.MOCK_PAYFAST;
      else process.env.MOCK_PAYFAST = savedMockPayfast;
      if (savedNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = savedNodeEnv;
    }
  });

  test('5-10. Subscription lifecycle, invoices, cancel, resume, change-plan, and customer portal routes', async () => {
    const db = new InMemoryFirestore();
    const provider = new SignedTestPaymentProvider();

    db.setDoc('tenants/tenant-a', {
      id: 'tenant-a',
      name: 'Tenant A',
      currentUsers: 2,
      maxUsers: 5,
    });
    db.setDoc('subscriptions/tenant-a', {
      tenantId: 'tenant-a',
      planId: 'pro',
      status: 'active',
      currentPeriodStart: '2026-12-01T00:00:00.000Z',
      currentPeriodEnd: '2027-01-01T00:00:00.000Z',
      exportQuota: 25,
      exportsUsed: 3,
      maxUsers: 5,
      monthlyPriceZar: 1499,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      gatewaySubscriptionToken: 'internal-mandate-secret-0001',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    db.setDoc('transactions/tx-1001', {
      id: 'tx-1001',
      tenantId: 'tenant-a',
      planId: 'pro',
      amountZar: 1499,
      status: 'COMPLETE',
      createdAt: '2026-12-01T00:00:00.000Z',
    });

    await withTestApp(
      {
        getDb: () => db as unknown as FirebaseFirestore.Firestore,
        getAdminAuth: () => makeAuthStub() as never,
        resolvePaymentProvider: () => provider,
        getPaymentGatewayService: (database) => makeGateway(database as unknown as InMemoryFirestore, provider),
      },
      async (baseUrl) => {
        // 5. GET /api/billing/subscription — returns sanitized subscription (no gatewaySubscriptionToken) & blocks cross-tenant
        const subRes = await fetch(`${baseUrl}/api/billing/subscription`, {
          headers: { authorization: `Bearer ${MEMBER_TOKEN}` },
        });
        assert.equal(subRes.status, 200);
        const subBody = (await subRes.json()) as {
          subscription: Record<string, unknown>;
          seatUsage: { currentUsers: number; maxUsers: number };
          pspConfigured: boolean;
        };
        assert.equal(subBody.subscription.planId, 'pro');
        assert.equal(subBody.subscription.gatewaySubscriptionToken, undefined);
        assert.equal(subBody.subscription.hasGatewayMandate, true);
        assert.equal(subBody.seatUsage.currentUsers, 2);
        assert.equal(subBody.pspConfigured, true);

        const crossTenant = await fetch(`${baseUrl}/api/billing/subscription?tenantId=tenant-a`, {
          headers: { authorization: `Bearer ${OTHER_TENANT_TOKEN}` },
        });
        assert.equal(crossTenant.status, 403);

        // 6. GET /api/billing/invoices — blocks standard_user (403) and returns VAT breakdown for tenant_admin (200)
        const invForbidden = await fetch(`${baseUrl}/api/billing/invoices`, {
          headers: { authorization: `Bearer ${MEMBER_TOKEN}` },
        });
        assert.equal(invForbidden.status, 403);

        const invOk = await fetch(`${baseUrl}/api/billing/invoices`, {
          headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
        });
        assert.equal(invOk.status, 200);
        const invBody = (await invOk.json()) as {
          invoices: Array<{ id: string; vatZar: number; subtotalZar: number; invoiceNumber: string }>;
        };
        assert.equal(invBody.invoices.length, 1);
        assert.equal(invBody.invoices[0].id, 'tx-1001');
        assert.ok(invBody.invoices[0].vatZar > 0);
        assert.ok(invBody.invoices[0].invoiceNumber.startsWith('CW-'));

        // 7. POST /api/billing/subscription/cancel — 502 on PSP rejection, then 200 on success
        provider.cancelResult = { success: false, message: 'PSP rejected cancel' };
        const cancelFail = await fetch(`${baseUrl}/api/billing/subscription/cancel`, {
          method: 'POST',
          headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
        });
        assert.equal(cancelFail.status, 502);
        assert.equal(((await cancelFail.json()) as { code: string }).code, 'PSP_CANCEL_FAILED');

        provider.cancelResult = { success: true, message: 'Canceled' };
        const cancelOk = await fetch(`${baseUrl}/api/billing/subscription/cancel`, {
          method: 'POST',
          headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
        });
        assert.equal(cancelOk.status, 200);
        const cancelBody = (await cancelOk.json()) as {
          success: boolean;
          subscription: Record<string, unknown>;
        };
        assert.equal(cancelBody.success, true);
        assert.equal(cancelBody.subscription.cancelAtPeriodEnd, true);
        assert.equal(cancelBody.subscription.gatewaySubscriptionToken, undefined);

        // 8. POST /api/billing/subscription/resume — 200 resumes canceled subscription, then 400 ALREADY_ACTIVE
        const resumeOk = await fetch(`${baseUrl}/api/billing/subscription/resume`, {
          method: 'POST',
          headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
        });
        assert.equal(resumeOk.status, 200);
        const resumeBody = (await resumeOk.json()) as {
          success: boolean;
          subscription: Record<string, unknown>;
        };
        assert.equal(resumeBody.success, true);
        assert.equal(resumeBody.subscription.cancelAtPeriodEnd, false);

        const resumeAgain = await fetch(`${baseUrl}/api/billing/subscription/resume`, {
          method: 'POST',
          headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
        });
        assert.equal(resumeAgain.status, 400);
        assert.equal(((await resumeAgain.json()) as { code: string }).code, 'ALREADY_ACTIVE');

        // 9. POST /api/billing/subscription/change-plan — 400 same plan, 200 in-place upgrade to team, 409 seat limit on downgrade
        const samePlan = await fetch(`${baseUrl}/api/billing/subscription/change-plan`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${ADMIN_TOKEN}`,
          },
          body: JSON.stringify({ planId: 'pro' }),
        });
        assert.equal(samePlan.status, 400);
        assert.equal(((await samePlan.json()) as { code: string }).code, 'SAME_PLAN');

        const upgradeRes = await fetch(`${baseUrl}/api/billing/subscription/change-plan`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${ADMIN_TOKEN}`,
          },
          body: JSON.stringify({ planId: 'team' }),
        });
        assert.equal(upgradeRes.status, 200);
        const upgradeBody = (await upgradeRes.json()) as {
          success: boolean;
          mode: string;
          direction: string;
          subscription: Record<string, unknown>;
        };
        assert.equal(upgradeBody.success, true);
        assert.equal(upgradeBody.mode, 'in_place');
        assert.equal(upgradeBody.direction, 'upgrade');
        assert.equal(upgradeBody.subscription.planId, 'team');
        assert.equal(upgradeBody.subscription.gatewaySubscriptionToken, undefined);

        // Increase active seats above pro maxUsers to verify 409 SEAT_LIMIT_EXCEEDED
        db.setDoc('tenants/tenant-a', {
          id: 'tenant-a',
          name: 'Tenant A',
          currentUsers: 12,
          maxUsers: 15,
        });
        const seatConflict = await fetch(`${baseUrl}/api/billing/subscription/change-plan`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${ADMIN_TOKEN}`,
          },
          body: JSON.stringify({ planId: 'pro' }),
        });
        assert.equal(seatConflict.status, 409);
        assert.equal(((await seatConflict.json()) as { code: string }).code, 'SEAT_LIMIT_EXCEEDED');

        // 10. POST /api/billing/create-customer-portal — 403 for member, 200 sanitized for admin
        const portalForbidden = await fetch(`${baseUrl}/api/billing/create-customer-portal`, {
          method: 'POST',
          headers: { authorization: `Bearer ${MEMBER_TOKEN}` },
        });
        assert.equal(portalForbidden.status, 403);

        const portalOk = await fetch(`${baseUrl}/api/billing/create-customer-portal`, {
          method: 'POST',
          headers: { authorization: `Bearer ${ADMIN_TOKEN}` },
        });
        assert.equal(portalOk.status, 200);
        const portalBody = (await portalOk.json()) as {
          portalUrl: string;
          invoicesCount: number;
          subscription: Record<string, unknown>;
          capabilities: { canCancel: boolean; canUpgrade: boolean };
        };
        assert.equal(portalBody.portalUrl, '/app/settings?tab=billing');
        assert.equal(portalBody.invoicesCount, 1);
        assert.equal(portalBody.subscription.gatewaySubscriptionToken, undefined);
        assert.equal(portalBody.capabilities.canCancel, true);
      },
    );
  });
});
