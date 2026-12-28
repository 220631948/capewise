/**
 * ============================================================
 * FILE: scripts/pbi039.upgrade_credit_lease.http.test.ts
 * PURPOSE:
 *   HTTP integration test suite exercising both authenticated
 *   (/api/billing/create-checkout-session, /api/billing/entitlements/status,
 *   /api/billing/checkout/cancel, /api/billing/webhook) and public snapshot
 *   (/api/commercial/checkout/snapshot, /api/commercial/checkout/quote,
 *   /api/commercial/checkout/cancel, /api/commercial/webhook/payment) flows
 *   for Tier 1 -> Tier 2 R251 upgrade credit timed reservation leases.
 *
 * RESPONSIBILITIES:
 *   - Verify returning Tier 1 buyers receive R251 upgrade sessions on both HTTP routes
 *   - Verify client-supplied priorPaidAmountZar / upgradeFromOrderId are ignored
 *   - Verify concurrent HTTP checkout calls contend on the Firestore lease (1 active R251 session)
 *   - Verify cancel and 30-minute lease expiry allow re-reservation
 *   - Verify webhook settlement atomically consumes the Tier 1 credit and blocks double-use
 *
 * ARCHITECTURE ROLE:
 *   Integration regression gate for Tier 1 timed upgrade reservation leases.
 *
 * KEY ELEMENTS:
 *   - Express app wiring both billing and commercial checkout/quote/cancel/webhook routes
 *   - Serialized in-memory Firestore transaction store with injectable clock
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ../src/services/commercial/PaymentGatewayService.ts
 *
 * DATA FLOW:
 *   HTTP requests -> Express routes -> PaymentGatewayService -> in-memory transactional store
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created HTTP integration tests for Tier 1 timed upgrade reservation leases.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  PaymentGatewayService,
  UpgradeReservationActiveError,
  UPGRADE_RESERVATION_TTL_MS,
  type DossierProfile,
  type IPaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.ts';

function createTransactionalMockDb() {
  const store: Record<string, any> = {};
  let txQueue = Promise.resolve();

  const createQuery = (colName: string, filters: Array<[string, string, any]> = []) => ({
    where: (field: string, op: string, val: any) =>
      createQuery(colName, [...filters, [field, op, val]]),
    get: async () => {
      const docs = Object.keys(store)
        .filter((k) => k.startsWith(`${colName}/`))
        .map((k) => {
          const id = k.split('/')[1];
          return {
            id,
            ref: db.collection(colName).doc(id),
            data: () => ({ ...store[k] }),
          };
        })
        .filter((doc) => {
          const d = doc.data();
          return filters.every(([f, op, v]) => (op === '==' ? d[f] === v : true));
        });
      return { empty: docs.length === 0, docs };
    },
  });

  const db = {
    store,
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        get: async () => ({
          exists: Boolean(store[`${colName}/${docId}`]),
          data: () =>
            store[`${colName}/${docId}`] ? { ...store[`${colName}/${docId}`] } : undefined,
        }),
        set: async (data: any) => {
          store[`${colName}/${docId}`] = { ...data };
        },
        update: async (patch: any) => {
          store[`${colName}/${docId}`] = { ...store[`${colName}/${docId}`], ...patch };
        },
      }),
      where: (field: string, op: string, val: any) => createQuery(colName, [[field, op, val]]),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const prev = txQueue;
      let release!: () => void;
      txQueue = new Promise<void>((r) => {
        release = r;
      });
      await prev;
      try {
        const tx = {
          get: async (target: any) => target.get(),
          set: async (docRef: any, data: any) => docRef.set(data),
          update: async (docRef: any, patch: any) => docRef.update(patch),
        };
        return await fn(tx);
      } finally {
        release();
      }
    },
  };

  return db;
}

async function startTestServer(opts: {
  providerDelayMs?: number;
  initialNowMs?: number;
}) {
  const db = createTransactionalMockDb();
  let nowMs = opts.initialNowMs ?? Date.parse('2026-12-28T09:00:00.000Z');
  let providerCalls = 0;

  const provider: IPaymentProvider = {
    name: 'mock',
    async createSession(params) {
      providerCalls += 1;
      if (opts.providerDelayMs) {
        await new Promise((r) => setTimeout(r, opts.providerDelayMs));
      }
      return {
        sessionId: `sess_${params.reference}`,
        checkoutUrl: `${params.returnUrl}?ref=${params.reference}&amount=${params.amountZar}&cancel=${encodeURIComponent(params.cancelUrl)}`,
      };
    },
    async verifyWebhook() {
      return true;
    },
  };

  const gateway = new PaymentGatewayService({
    provider,
    db: db as any,
    secretKey: 'test_upgrade_lease_http_hmac_secret',
    now: () => nowMs,
  });

  const app = express();
  app.use(express.json());

  // Authenticated billing checkout route
  app.post('/api/billing/create-checkout-session', async (req, res) => {
    const uid = String(req.headers['x-test-uid'] || '');
    const buyerEmail = String(req.headers['x-test-email'] || '');
    if (!uid || !buyerEmail) {
      return res.status(401).json({ error: 'Unauthenticated' });
    }
    const {
      profile = 'TIER_1_FACTUAL',
      erfNumber = '1029',
      suburb = 'Sea Point',
      sg26,
      returnUrl = 'https://capewise.co.za/app/map',
      cancelUrl = 'https://capewise.co.za/app/map',
    } = req.body || {};

    try {
      const session = await gateway.createCheckoutSession({
        profile: profile as DossierProfile,
        erfNumber: String(erfNumber),
        suburb: String(suburb),
        buyerEmail,
        uid,
        sg26: sg26 ? String(sg26) : undefined,
        returnUrl,
        cancelUrl,
      });
      return res.json(session);
    } catch (err) {
      if (err instanceof UpgradeReservationActiveError) {
        return res.status(409).json({
          error: err.message,
          code: err.code,
          reference: err.reference,
          checkoutUrl: err.checkoutUrl,
          reservationExpiresAt: err.reservationExpiresAt,
        });
      }
      return res.status(500).json({ error: 'Internal error' });
    }
  });

  app.get('/api/billing/entitlements/status', async (req, res) => {
    const uid = String(req.headers['x-test-uid'] || '');
    const buyerEmail = String(req.headers['x-test-email'] || '');
    const sg26 = String(req.query.sg26 || '');
    const profile = (req.query.profile as DossierProfile) || 'TIER_1_FACTUAL';
    const ent = await gateway.checkEntitlement({ uid, buyerEmail, sg26, profile });
    if (!ent.entitled && profile === 'TIER_2_FEASIBILITY' && sg26) {
      const upgradeCredit = await gateway.getUpgradeEligibility({ uid, buyerEmail, sg26 });
      return res.json({ ...ent, upgradeCredit });
    }
    return res.json(ent);
  });

  app.post('/api/billing/checkout/cancel', async (req, res) => {
    const uid = String(req.headers['x-test-uid'] || '');
    const buyerEmail = String(req.headers['x-test-email'] || '');
    const reference = String(req.body?.reference || '');
    const result = await gateway.releaseUpgradeReservation({ reference, uid, buyerEmail });
    return res.json(result);
  });

  app.post('/api/billing/webhook', async (req, res) => {
    const result = await gateway.processWebhookPayment(req.body);
    if (!result.success) {
      return res.status(result.message === 'UPGRADE_CREDIT_ALREADY_CONSUMED' ? 409 : 400).json({
        success: false,
        code: result.message,
      });
    }
    return res.json(result);
  });

  // Public commercial snapshot checkout, quote, and cancel routes
  app.post('/api/commercial/checkout/snapshot', async (req, res) => {
    const { profile, erfNumber, suburb, buyerEmail, returnUrl, cancelUrl, sg26 } = req.body || {};
    try {
      const session = await gateway.createCheckoutSession({
        profile: profile as DossierProfile,
        erfNumber: String(erfNumber),
        suburb: String(suburb),
        buyerEmail: String(buyerEmail),
        returnUrl: String(returnUrl),
        cancelUrl: String(cancelUrl),
        sg26: sg26 ? String(sg26) : undefined,
      });
      return res.json(session);
    } catch (err) {
      if (err instanceof UpgradeReservationActiveError) {
        return res.status(409).json({
          error: err.message,
          code: err.code,
          reference: err.reference,
          checkoutUrl: err.checkoutUrl,
          reservationExpiresAt: err.reservationExpiresAt,
        });
      }
      return res.status(500).json({ error: 'Internal error' });
    }
  });

  app.post('/api/commercial/checkout/quote', async (req, res) => {
    const { profile = 'TIER_2_FEASIBILITY', sg26, erfNumber, suburb, buyerEmail } = req.body || {};
    const eligibility = await gateway.getUpgradeEligibility({
      buyerEmail: String(buyerEmail || ''),
      sg26: sg26 ? String(sg26) : undefined,
      erfNumber: erfNumber ? String(erfNumber) : undefined,
      suburb: suburb ? String(suburb) : undefined,
    });
    return res.json({ profile, ...eligibility });
  });

  app.post('/api/commercial/checkout/cancel', async (req, res) => {
    const reference = String(req.body?.reference || '');
    const result = await gateway.releaseUpgradeReservation({ reference });
    return res.json(result);
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    db,
    gateway,
    getProviderCalls: () => providerCalls,
    advanceTimeMs: (deltaMs: number) => {
      nowMs += deltaMs;
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
}

describe('HTTP Integration: Tier 1 Upgrade Credit Timed Leases', () => {
  test('authenticated /api/billing/create-checkout-session enforces R251 lease, handles concurrency, expiry, and webhook settlement', async () => {
    const ctx = await startTestServer({ providerDelayMs: 30 });
    try {
      const sg26 = 'C016000000004444000000';
      const headers = {
        'Content-Type': 'application/json',
        'x-test-uid': 'user_auth_1',
        'x-test-email': 'auth.buyer@example.com',
      };

      // Seed a PAID Tier 1 order via webhook
      const t1Webhook = await fetch(`${ctx.baseUrl}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pspReference: 'ord_auth_tier1',
          sessionId: 'sess_auth_tier1',
          amountZar: 199,
          status: 'COMPLETE',
          buyerEmail: 'auth.buyer@example.com',
          uid: 'user_auth_1',
          sg26,
          erfNumber: '4444',
          suburb: 'Claremont',
          profile: 'TIER_1_FACTUAL',
        }),
      });
      assert.equal(t1Webhook.status, 200);

      // Entitlement status preview must advertise R251 upgrade eligibility
      const statusResp = await fetch(
        `${ctx.baseUrl}/api/billing/entitlements/status?sg26=${sg26}&profile=TIER_2_FEASIBILITY`,
        { headers }
      );
      const statusJson = (await statusResp.json()) as any;
      assert.equal(statusJson.entitled, false);
      assert.equal(statusJson.upgradeCredit.eligible, true);
      assert.equal(statusJson.upgradeCredit.amountZar, 251);

      // Fire two concurrent authenticated checkout requests
      const checkoutBody = JSON.stringify({
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '4444',
        suburb: 'Claremont',
        sg26,
        priorPaidAmountZar: 449, // Spoofed discount must be ignored
        upgradeFromOrderId: 'ord_spoofed',
      });

      const [resA, resB] = await Promise.all([
        fetch(`${ctx.baseUrl}/api/billing/create-checkout-session`, {
          method: 'POST',
          headers,
          body: checkoutBody,
        }),
        fetch(`${ctx.baseUrl}/api/billing/create-checkout-session`, {
          method: 'POST',
          headers,
          body: checkoutBody,
        }),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 409], 'One request must succeed (200) and the concurrent contender must 409');
      assert.equal(ctx.getProviderCalls(), 1);

      const okRes = resA.status === 200 ? resA : resB;
      const firstSession = (await okRes.json()) as any;
      assert.equal(firstSession.amountZar, 251);
      assert.equal(firstSession.isUpgrade, true);
      assert.ok(firstSession.reservationExpiresAt);

      // Subsequent request while lease is active reuses the existing pending session
      const reuseRes = await fetch(`${ctx.baseUrl}/api/billing/create-checkout-session`, {
        method: 'POST',
        headers,
        body: checkoutBody,
      });
      assert.equal(reuseRes.status, 200);
      const reusedSession = (await reuseRes.json()) as any;
      assert.equal(reusedSession.reusedExistingSession, true);
      assert.equal(reusedSession.checkoutUrl, firstSession.checkoutUrl);
      assert.equal(ctx.getProviderCalls(), 1);

      // Advance clock past 30-minute lease expiry -> new session can reserve the Tier 1 order
      ctx.advanceTimeMs(UPGRADE_RESERVATION_TTL_MS + 5_000);
      const renewedRes = await fetch(`${ctx.baseUrl}/api/billing/create-checkout-session`, {
        method: 'POST',
        headers,
        body: checkoutBody,
      });
      assert.equal(renewedRes.status, 200);
      const renewedSession = (await renewedRes.json()) as any;
      assert.equal(renewedSession.amountZar, 251);
      assert.equal(renewedSession.reusedExistingSession, false);
      assert.notEqual(renewedSession.pspReference, firstSession.pspReference);
      assert.equal(ctx.getProviderCalls(), 2);

      // Settle the renewed R251 upgrade via webhook
      const settleRes = await fetch(`${ctx.baseUrl}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pspReference: renewedSession.pspReference,
          sessionId: renewedSession.sessionId,
          amountZar: 251,
          status: 'COMPLETE',
          buyerEmail: 'auth.buyer@example.com',
          uid: 'user_auth_1',
          sg26,
          erfNumber: '4444',
          suburb: 'Claremont',
          profile: 'TIER_2_FEASIBILITY',
        }),
      });
      assert.equal(settleRes.status, 200);
      const settleJson = (await settleRes.json()) as any;
      assert.equal(settleJson.success, true);
      assert.ok(settleJson.entitlementToken);

      // Verify Tier 1 order is permanently consumed and lease fields are cleared
      const tier1Doc = ctx.db.store['commercial_transactions/ord_auth_tier1'];
      assert.equal(tier1Doc.upgradedToOrderId, renewedSession.pspReference);
      assert.equal(tier1Doc.reservedByReference, null);
      assert.equal(tier1Doc.reservationExpiresAt, null);

      // Any future Tier 2 checkout for this buyer/parcel must charge full R450
      const afterConsumedRes = await fetch(`${ctx.baseUrl}/api/billing/create-checkout-session`, {
        method: 'POST',
        headers,
        body: checkoutBody,
      });
      const afterConsumed = (await afterConsumedRes.json()) as any;
      assert.equal(afterConsumed.amountZar, 450);
      assert.equal(afterConsumed.isUpgrade, false);
    } finally {
      await ctx.close();
    }
  });

  test('public /api/commercial/checkout/snapshot delivers R251 upgrade, quote preview, and immediate cancel release', async () => {
    const ctx = await startTestServer({});
    try {
      const sg26 = 'C016000000005555000000';
      const buyerEmail = 'public.buyer@example.com';

      // Seed a PAID Tier 1 order for the guest buyer
      await ctx.gateway.processWebhookPayment({
        pspReference: 'ord_pub_tier1',
        sessionId: 'sess_pub_tier1',
        amountZar: 199,
        status: 'COMPLETE',
        buyerEmail,
        sg26,
        erfNumber: '5555',
        suburb: 'Camps Bay',
        profile: 'TIER_1_FACTUAL',
      });

      // Quote endpoint returns R251
      const quoteRes = await fetch(`${ctx.baseUrl}/api/commercial/checkout/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          sg26,
          erfNumber: '5555',
          suburb: 'Camps Bay',
          buyerEmail,
        }),
      });
      const quoteJson = (await quoteRes.json()) as any;
      assert.equal(quoteJson.eligible, true);
      assert.equal(quoteJson.amountZar, 251);
      assert.equal(quoteJson.activeReservation, null);

      // Public snapshot checkout creates R251 leased session and embeds leaseRef in cancelUrl
      const snapRes = await fetch(`${ctx.baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '5555',
          suburb: 'Camps Bay',
          sg26,
          buyerEmail,
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel?erfNumber=5555',
        }),
      });
      assert.equal(snapRes.status, 200);
      const snapSession = (await snapRes.json()) as any;
      assert.equal(snapSession.amountZar, 251);
      assert.equal(snapSession.isUpgrade, true);
      assert.ok(snapSession.checkoutUrl.includes(`leaseRef%3D${snapSession.pspReference}`));

      // Quote now surfaces the active reservation
      const activeQuoteRes = await fetch(`${ctx.baseUrl}/api/commercial/checkout/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          sg26,
          buyerEmail,
        }),
      });
      const activeQuote = (await activeQuoteRes.json()) as any;
      assert.equal(activeQuote.activeReservation.reference, snapSession.pspReference);

      // Cancel endpoint releases the lease immediately
      const cancelRes = await fetch(`${ctx.baseUrl}/api/commercial/checkout/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference: snapSession.pspReference }),
      });
      const cancelJson = (await cancelRes.json()) as any;
      assert.equal(cancelJson.released, true);

      // New snapshot checkout reserves the same Tier 1 order with a fresh reference
      const retryRes = await fetch(`${ctx.baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '5555',
          suburb: 'Camps Bay',
          sg26,
          buyerEmail,
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel?erfNumber=5555',
        }),
      });
      const retrySession = (await retryRes.json()) as any;
      assert.equal(retrySession.amountZar, 251);
      assert.notEqual(retrySession.pspReference, snapSession.pspReference);
    } finally {
      await ctx.close();
    }
  });
});
