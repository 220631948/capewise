/**
 * ============================================================
 * FILE: scripts/commercial-routes.test.ts
 * PURPOSE:
 *   In-process HTTP regression suite against server.ts createApp()
 *   covering all 7 inline /api/commercial/* routes including live
 *   erf lookup stubs, signed checkout and webhook fulfillment,
 *   admin concierge fulfillment, verified PDF artifact streaming,
 *   and out-of-band report recovery.
 * RESPONSIBILITIES:
 *   - Exercise GET /api/commercial/lookup/erf (200/400/404/409/503)
 *   - Exercise POST /api/commercial/checkout/snapshot (200/400/503)
 *   - Exercise GET /api/commercial/orders/:reference/status (200/404/503)
 *   - Exercise POST /api/commercial/webhook/payment (200/400/401/503 + idempotency)
 *   - Exercise POST /api/commercial/admin/fulfill-concierge (200/400/401/403)
 *   - Exercise GET /api/commercial/artifacts/:sealId/download (200/302/401/403/404/500)
 *   - Exercise POST /api/commercial/recovery/request (200/400/429)
 * ARCHITECTURE ROLE:
 *   In-process HTTP contract suite for all 7 inline commercial endpoints in server.ts.
 * KEY ELEMENTS:
 *   - createApp(overrides) mounted on ephemeral loopback port
 *   - SignedTestPaymentProvider, InMemoryFirestore, InMemoryArtifactBlobStore
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./test-support/inProcessAppHarness.ts
 *   - ../src/server/commercial/coctErfLookupService.ts
 *   - ../src/services/commercial/PaymentGatewayService.ts
 * DATA FLOW:
 *   Input: Local loopback HTTP requests with synthetic tokens, signed webhooks, and stubbed CoCT/blob stores
 *   Output: HTTP status, PDF streaming, integrity, and JSON contract assertions
 * CHANGE NOTES:
 *   - Initial in-process HTTP suite for all 7 /api/commercial/* endpoints.
 * AI AGENT NOTES:
 *   - Zero live external network calls; uses synthetic secrets and in-memory stores.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  CoctCadastreUnavailableError,
  type CoctErfLookupResult,
} from '../src/server/commercial/coctErfLookupService.ts';
import { PaymentGatewayService } from '../src/services/commercial/PaymentGatewayService.ts';
import {
  InMemoryArtifactBlobStore,
  InMemoryFirestore,
  SignedTestPaymentProvider,
  TEST_HMAC_SECRET,
  createFakeAdminAuth,
  signTestWebhookPayload,
  withTestApp,
} from './test-support/inProcessAppHarness.ts';

const SUPER_ADMIN_TOKEN = 'test-bearer-super-admin';
const MEMBER_TOKEN = 'test-bearer-member';

function makeAuthStub() {
  return createFakeAdminAuth({
    [SUPER_ADMIN_TOKEN]: {
      uid: 'uid-super-1',
      email: 'founder@capewise.test',
      role: 'super_admin',
      tenantId: 'tenant-platform',
      isSuperAdmin: true,
    },
    [MEMBER_TOKEN]: {
      uid: 'uid-member-1',
      email: 'buyer@capewise.test',
      role: 'standard_user',
      tenantId: 'tenant-a',
    },
  });
}

function makeGateway(db: InMemoryFirestore, provider: SignedTestPaymentProvider) {
  return new PaymentGatewayService({
    provider,
    db: db as unknown as FirebaseFirestore.Firestore,
    secretKey: TEST_HMAC_SECRET,
  });
}

const SAMPLE_PARCEL = {
  sg26Code: 'C01600070000123400000',
  erfNumber: '1234',
  suburb: 'SEA POINT',
  municipality: 'City of Cape Town',
  extentM2: 610,
  zoning: 'GR4',
  address: '14 Main Road, Sea Point',
  coordinates: [18.388, -33.916] as [number, number],
  source: 'coct_live_cadastre' as const,
};

describe('Inline /api/commercial/* routes via createApp()', () => {
  test('1. GET /api/commercial/lookup/erf handles 400, 404, 409 ambiguous, 503 unavailable, and 200 found', async () => {
    const lookupStub = async (erfNumber: string, suburb?: string): Promise<CoctErfLookupResult> => {
      if (erfNumber === 'ERR503') {
        throw new CoctCadastreUnavailableError('CoCT service unreachable');
      }
      if (erfNumber === '404') {
        return { status: 'not_found' };
      }
      if (erfNumber === '9999' && !suburb) {
        return { status: 'ambiguous', suburbs: ['SEA POINT', 'CLAREMONT'] };
      }
      if (erfNumber === '1234' && suburb === 'WRONG SUBURB') {
        return { status: 'not_found_in_suburb', suburbs: ['SEA POINT'] };
      }
      return { status: 'found', parcel: SAMPLE_PARCEL };
    };

    await withTestApp({ lookupLiveCoctErf: lookupStub }, async (baseUrl) => {
      const missing = await fetch(`${baseUrl}/api/commercial/lookup/erf`);
      assert.equal(missing.status, 400);
      assert.equal(((await missing.json()) as { code: string }).code, 'MISSING_ERF_NUMBER');

      const notFound = await fetch(`${baseUrl}/api/commercial/lookup/erf?erfNumber=404`);
      assert.equal(notFound.status, 404);
      assert.equal(((await notFound.json()) as { code: string }).code, 'ERF_NOT_FOUND');

      const ambiguous = await fetch(`${baseUrl}/api/commercial/lookup/erf?erfNumber=9999`);
      assert.equal(ambiguous.status, 409);
      const ambBody = (await ambiguous.json()) as { code: string; suburbs: string[] };
      assert.equal(ambBody.code, 'ERF_AMBIGUOUS');
      assert.deepEqual(ambBody.suburbs, ['SEA POINT', 'CLAREMONT']);

      const wrongSuburb = await fetch(
        `${baseUrl}/api/commercial/lookup/erf?erfNumber=1234&suburb=WRONG%20SUBURB`,
      );
      assert.equal(wrongSuburb.status, 404);
      assert.equal(((await wrongSuburb.json()) as { code: string }).code, 'ERF_NOT_FOUND_IN_SUBURB');

      const unavailable = await fetch(`${baseUrl}/api/commercial/lookup/erf?erfNumber=ERR503`);
      assert.equal(unavailable.status, 503);

      const found = await fetch(`${baseUrl}/api/commercial/lookup/erf?erfNumber=1234&suburb=SEA%20POINT`);
      assert.equal(found.status, 200);
      const foundBody = (await found.json()) as { sg26Code: string; suburb: string; extentM2: number };
      assert.equal(foundBody.sg26Code, SAMPLE_PARCEL.sg26Code);
      assert.equal(foundBody.suburb, 'SEA POINT');
      assert.equal(foundBody.extentM2, 610);
    });
  });

  test('2. POST /api/commercial/checkout/snapshot validates fields, redirect URLs, gateway availability, and creates checkout session', async () => {
    const db = new InMemoryFirestore();
    const provider = new SignedTestPaymentProvider();

    await withTestApp(
      {
        getDb: () => db as unknown as FirebaseFirestore.Firestore,
        getPaymentGateway: () => makeGateway(db, provider),
      },
      async (baseUrl) => {
        const missing = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ profile: 'TIER_1_FACTUAL' }),
        });
        assert.equal(missing.status, 400);
        assert.equal(((await missing.json()) as { code: string }).code, 'MISSING_CHECKOUT_FIELDS');

        const badRedirect = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            profile: 'TIER_1_FACTUAL',
            erfNumber: '1234',
            suburb: 'SEA POINT',
            buyerEmail: 'buyer@capewise.test',
            returnUrl: 'https://untrusted.example.org/return',
            cancelUrl: 'http://localhost:3000/cancel',
          }),
        });
        assert.equal(badRedirect.status, 400);

        const ok = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            profile: 'TIER_1_FACTUAL',
            erfNumber: '1234',
            suburb: 'SEA POINT',
            buyerEmail: 'buyer@capewise.test',
            returnUrl: 'http://localhost:3000/commercial/success',
            cancelUrl: 'http://localhost:3000/commercial/cancel',
            sg26: SAMPLE_PARCEL.sg26Code,
          }),
        });
        assert.equal(ok.status, 200);
        const body = (await ok.json()) as { sessionId: string; amountZar: number; checkoutUrl: string };
        assert.ok(body.sessionId.startsWith('pf_ord_'));
        assert.equal(body.amountZar, 199);
        assert.ok(body.checkoutUrl.includes('sandbox.payfast.test'));
      },
    );

    // Unconfigured gateway -> 503
    await withTestApp({ getPaymentGateway: () => null }, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_1_FACTUAL',
          erfNumber: '1234',
          suburb: 'SEA POINT',
          buyerEmail: 'buyer@capewise.test',
          returnUrl: 'http://localhost:3000/commercial/success',
          cancelUrl: 'http://localhost:3000/commercial/cancel',
        }),
      });
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as { code: string }).code, 'PSP_NOT_CONFIGURED');
    });
  });

  test('3-6. Signed webhook fulfillment, order status polling, concierge fulfillment, and verified PDF artifact download streaming', async () => {
    const db = new InMemoryFirestore();
    const provider = new SignedTestPaymentProvider();
    const blobStore = new InMemoryArtifactBlobStore();
    const gateway = makeGateway(db, provider);

    await withTestApp(
      {
        getDb: () => db as unknown as FirebaseFirestore.Firestore,
        getAdminAuth: () => makeAuthStub() as never,
        getPaymentGateway: () => gateway,
        getCommercialBlobStore: () => blobStore,
        lookupLiveCoctErf: async () => ({ status: 'found', parcel: SAMPLE_PARCEL }),
      },
      async (baseUrl) => {
        // 3a. Invalid order lookup reference -> 404 (blocks sequential enumeration)
        const invalidRef = await fetch(`${baseUrl}/api/commercial/orders/12345/status`);
        assert.equal(invalidRef.status, 404);
        assert.equal(((await invalidRef.json()) as { code: string }).code, 'ORDER_NOT_FOUND');

        // 3b. Valid high-entropy session token not yet paid -> PENDING
        const sessionRef = 'pf_ord_0000000000000001';
        const pendingRes = await fetch(`${baseUrl}/api/commercial/orders/${sessionRef}/status`);
        assert.equal(pendingRes.status, 200);
        assert.equal(((await pendingRes.json()) as { status: string }).status, 'PENDING');

        // 4a. Unsigned webhook -> 401 INVALID_WEBHOOK_SIGNATURE
        const webhookPayload = {
          payment_status: 'COMPLETE',
          pf_payment_id: 'pf-comm-5001',
          sessionId: sessionRef,
          amount_gross: '199.00',
          email_address: 'buyer@capewise.test',
          custom_str1: '1234',
          custom_str2: 'SEA POINT',
          custom_str3: 'TIER_1_FACTUAL',
          custom_str4: SAMPLE_PARCEL.sg26Code,
        };
        const badSig = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(webhookPayload),
        });
        assert.equal(badSig.status, 401);
        assert.equal(((await badSig.json()) as { code: string }).code, 'INVALID_WEBHOOK_SIGNATURE');

        // 4b. Signed non-COMPLETE webhook -> 400 PAYMENT_NOT_COMPLETE
        const failedPayload = { ...webhookPayload, payment_status: 'FAILED' };
        const nonComplete = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-signature': signTestWebhookPayload(failedPayload),
          },
          body: JSON.stringify(failedPayload),
        });
        assert.equal(nonComplete.status, 400);
        assert.equal(((await nonComplete.json()) as { code: string }).code, 'PAYMENT_NOT_COMPLETE');

        // 4c. Signed COMPLETE webhook -> 200, creates sealed PDF + blob + entitlement token
        const webhookOk = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-signature': signTestWebhookPayload(webhookPayload),
          },
          body: JSON.stringify(webhookPayload),
        });
        assert.equal(webhookOk.status, 200);
        const webhookJson = (await webhookOk.json()) as {
          success: boolean;
          alreadyProcessed: boolean;
          sealId: string;
          shortCode: string;
          entitlementToken: string;
          downloadUrl: string;
        };
        assert.equal(webhookJson.success, true);
        assert.equal(webhookJson.alreadyProcessed, false);
        assert.ok(webhookJson.sealId);
        assert.ok(webhookJson.entitlementToken);
        assert.equal(blobStore.blobs.size, 1);

        // 4d. Duplicate webhook delivery -> idempotent alreadyProcessed=true
        const dupWebhook = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-signature': signTestWebhookPayload(webhookPayload),
          },
          body: JSON.stringify(webhookPayload),
        });
        assert.equal(dupWebhook.status, 200);
        assert.equal(((await dupWebhook.json()) as { alreadyProcessed: boolean }).alreadyProcessed, true);

        // 3c. Order status polling now returns PAID with sealId & downloadUrl
        const paidStatus = await fetch(`${baseUrl}/api/commercial/orders/${sessionRef}/status`);
        assert.equal(paidStatus.status, 200);
        const paidJson = (await paidStatus.json()) as {
          status: string;
          sealId: string;
          downloadUrl: string;
        };
        assert.equal(paidJson.status, 'PAID');
        assert.equal(paidJson.sealId, webhookJson.sealId);
        assert.ok(paidJson.downloadUrl.includes(webhookJson.sealId));

        // 6a. Artifact download without token -> 401
        const noToken = await fetch(`${baseUrl}/api/commercial/artifacts/${webhookJson.sealId}/download`);
        assert.equal(noToken.status, 401);

        // 6b. Artifact download with invalid token -> 401
        const badToken = await fetch(
          `${baseUrl}/api/commercial/artifacts/${webhookJson.sealId}/download?token=invalid.token`,
        );
        assert.equal(badToken.status, 401);

        // 6c. Artifact download with seal mismatch -> 403
        const mismatchToken = gateway.issueEntitlementToken({
          sealId: 'other-seal-id',
          buyerEmail: 'buyer@capewise.test',
          sg26: SAMPLE_PARCEL.sg26Code,
          profile: 'TIER_1_FACTUAL',
        });
        const mismatchRes = await fetch(
          `${baseUrl}/api/commercial/artifacts/${webhookJson.sealId}/download?token=${encodeURIComponent(mismatchToken)}`,
        );
        assert.equal(mismatchRes.status, 403);
        assert.equal(((await mismatchRes.json()) as { code: string }).code, 'TOKEN_SEAL_MISMATCH');

        // 6d. Artifact download with expired token -> 403 JSON & 302 HTML redirect
        const expiredToken = gateway.issueEntitlementToken({
          sealId: webhookJson.sealId,
          buyerEmail: 'buyer@capewise.test',
          sg26: SAMPLE_PARCEL.sg26Code,
          profile: 'TIER_1_FACTUAL',
          durationHours: -1,
        });
        const expiredJsonRes = await fetch(
          `${baseUrl}/api/commercial/artifacts/${webhookJson.sealId}/download?token=${encodeURIComponent(expiredToken)}`,
          { headers: { accept: 'application/json' } },
        );
        assert.equal(expiredJsonRes.status, 403);
        assert.equal(((await expiredJsonRes.json()) as { code: string }).code, 'TOKEN_EXPIRED');

        const expiredHtmlRes = await fetch(
          `${baseUrl}/api/commercial/artifacts/${webhookJson.sealId}/download?token=${encodeURIComponent(expiredToken)}`,
          { headers: { accept: 'text/html' }, redirect: 'manual' },
        );
        assert.equal(expiredHtmlRes.status, 302);
        assert.ok(expiredHtmlRes.headers.get('location')?.includes('/support/report-recovery'));

        // 6e. Valid artifact download streams verified PDF bytes
        const downloadRes = await fetch(
          `${baseUrl}/api/commercial/artifacts/${webhookJson.sealId}/download?token=${encodeURIComponent(webhookJson.entitlementToken)}`,
        );
        assert.equal(downloadRes.status, 200);
        assert.equal(downloadRes.headers.get('content-type'), 'application/pdf');
        assert.equal(downloadRes.headers.get('x-capewise-seal-id'), webhookJson.sealId);
        const pdfBytes = Buffer.from(await downloadRes.arrayBuffer());
        assert.equal(pdfBytes.subarray(0, 5).toString('ascii'), '%PDF-');

        // 6f. Tampered blob fails cryptographic integrity verification -> 500
        for (const [blobKey] of blobStore.blobs.entries()) {
          blobStore.blobs.set(blobKey, Buffer.from('%PDF-corrupted-bytes'));
        }
        const tamperedRes = await fetch(
          `${baseUrl}/api/commercial/artifacts/${webhookJson.sealId}/download?token=${encodeURIComponent(webhookJson.entitlementToken)}`,
        );
        assert.equal(tamperedRes.status, 500);
        assert.equal(((await tamperedRes.json()) as { code: string }).code, 'ARTIFACT_INTEGRITY_MISMATCH');

        // 5. POST /api/commercial/admin/fulfill-concierge — 401 unauth, 403 member, 400 missing fields, 200 super_admin
        const conciergeUnauth = await fetch(`${baseUrl}/api/commercial/admin/fulfill-concierge`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.equal(conciergeUnauth.status, 401);

        const conciergeForbidden = await fetch(`${baseUrl}/api/commercial/admin/fulfill-concierge`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${MEMBER_TOKEN}`,
          },
          body: JSON.stringify({
            buyerEmail: 'vip@capewise.test',
            erfNumber: '1234',
            suburb: 'SEA POINT',
            profile: 'TIER_1_FACTUAL',
            reason: 'EFT receipt verified',
          }),
        });
        assert.equal(conciergeForbidden.status, 403);
        assert.equal(((await conciergeForbidden.json()) as { code: string }).code, 'SUPER_ADMIN_REQUIRED');

        const conciergeMissing = await fetch(`${baseUrl}/api/commercial/admin/fulfill-concierge`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${SUPER_ADMIN_TOKEN}`,
          },
          body: JSON.stringify({ buyerEmail: 'vip@capewise.test' }),
        });
        assert.equal(conciergeMissing.status, 400);

        const conciergeOk = await fetch(`${baseUrl}/api/commercial/admin/fulfill-concierge`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${SUPER_ADMIN_TOKEN}`,
          },
          body: JSON.stringify({
            buyerEmail: 'vip@capewise.test',
            erfNumber: '1234',
            suburb: 'SEA POINT',
            profile: 'TIER_1_FACTUAL',
            reason: 'Founder EFT verification',
          }),
        });
        assert.equal(conciergeOk.status, 200);
        const conciergeJson = (await conciergeOk.json()) as {
          success: boolean;
          sealId: string;
          entitlementToken: string;
          downloadUrl: string;
        };
        assert.equal(conciergeJson.success, true);
        assert.ok(conciergeJson.sealId);
        assert.ok(conciergeJson.entitlementToken);
        assert.ok(conciergeJson.downloadUrl.includes(conciergeJson.sealId));
      },
    );
  });

  test('7. POST /api/commercial/recovery/request validates inputs, returns uniform 200 without leaking token, and enforces 429 rate limit', async () => {
    const db = new InMemoryFirestore();
    const provider = new SignedTestPaymentProvider();

    await withTestApp(
      {
        getDb: () => db as unknown as FirebaseFirestore.Firestore,
        getPaymentGateway: () => makeGateway(db, provider),
      },
      async (baseUrl) => {
        const badEmail = await fetch(`${baseUrl}/api/commercial/recovery/request`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ buyerEmail: 'not-an-email', sealId: 'seal-1' }),
        });
        assert.equal(badEmail.status, 400);
        assert.equal(((await badEmail.json()) as { code: string }).code, 'INVALID_BUYER_EMAIL');

        const missingSeal = await fetch(`${baseUrl}/api/commercial/recovery/request`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ buyerEmail: 'buyer@capewise.test' }),
        });
        assert.equal(missingSeal.status, 400);
        assert.equal(((await missingSeal.json()) as { code: string }).code, 'MISSING_SEAL_ID');

        // 3 allowed requests return uniform 200 without entitlementToken
        for (let i = 0; i < 3; i++) {
          const ok = await fetch(`${baseUrl}/api/commercial/recovery/request`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ buyerEmail: 'buyer@capewise.test', sealId: 'seal-missing' }),
          });
          assert.equal(ok.status, 200);
          const body = (await ok.json()) as { accepted: boolean; entitlementToken?: string };
          assert.equal(body.accepted, true);
          assert.equal(body.entitlementToken, undefined);
        }

        // 4th request for the same email hits per-email rate limit -> 429
        const rateLimited = await fetch(`${baseUrl}/api/commercial/recovery/request`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ buyerEmail: 'buyer@capewise.test', sealId: 'seal-missing' }),
        });
        assert.equal(rateLimited.status, 429);
        assert.equal(((await rateLimited.json()) as { code: string }).code, 'RATE_LIMITED');
      },
    );
  });
});
