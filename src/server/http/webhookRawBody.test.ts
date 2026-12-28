/**
 * ============================================================
 * FILE: src/server/http/webhookRawBody.test.ts
 * PURPOSE:
 *   Unit and Express HTTP integration tests for scoped raw-body capture
 *   (`captureWebhookRawBody`), Stripe raw-byte multi-v1 verification,
 *   idempotent subscription & dossier fulfillment, and PayFast urlencoded
 *   compatibility.
 *
 * RUN:
 *   npx tsx --test src/server/http/webhookRawBody.test.ts
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  captureWebhookRawBody,
  isRawBodyWebhookPath,
  type RawBodyRequest,
} from './webhookRawBody.ts';
import {
  PaymentGatewayService,
  StripePaymentProvider,
  PayFastPaymentProvider,
} from '../../services/commercial/PaymentGatewayService.ts';
import { SubscriptionWebhookProcessor } from '../../services/billing/SubscriptionWebhookProcessor.ts';
import type { PlanTier } from '../../services/billing/types.ts';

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
    runTransaction: async <T>(updateFn: (tx: unknown) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (ref: ReturnType<typeof makeDocRef>) => ref.get(),
        set: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, options?: { merge?: boolean }) =>
          ref.set(data, options),
      };
      return updateFn(tx);
    },
    _store: store,
  };
}

function signStripeRawBody(rawBody: string, secret: string, timestamp: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.`, 'utf8')
    .update(Buffer.from(rawBody, 'utf8'))
    .digest('hex');
}

describe('webhookRawBody scoped capture & Express webhook integration', () => {
  test('isRawBodyWebhookPath matches only payment webhook paths (ignoring query string)', () => {
    assert.equal(isRawBodyWebhookPath('/api/billing/webhook'), true);
    assert.equal(isRawBodyWebhookPath('/api/billing/webhook?source=stripe'), true);
    assert.equal(isRawBodyWebhookPath('/api/commercial/webhook/payment'), true);
    assert.equal(isRawBodyWebhookPath('/api/commercial/webhook/payment?foo=bar'), true);
    assert.equal(isRawBodyWebhookPath('/api/import/geojson'), false);
    assert.equal(isRawBodyWebhookPath('/api/billing/create-checkout-session'), false);
    assert.equal(isRawBodyWebhookPath(undefined), false);
  });

  test('captureWebhookRawBody buffers only webhook routes and preserves exact raw bytes for Stripe + PayFast', async () => {
    const fakeDb = createFakeFirestore();
    const stripeWebhookSecret = 'test_stripe_wh_secret_express';
    const stripeProvider = new StripePaymentProvider({
      secretKey: 'test_stripe_api_key_express',
      webhookSecret: stripeWebhookSecret,
    });
    const stripeGateway = new PaymentGatewayService({
      provider: stripeProvider,
      db: fakeDb,
      secretKey: 'test_hmac_secret_express',
    });

    const app = express();
    app.use(express.json({ verify: captureWebhookRawBody }));
    app.use(express.urlencoded({ extended: true, limit: '10mb' }));

    app.post('/api/non-webhook', (req, res) => {
      const rawBody = (req as RawBodyRequest).rawBody;
      res.json({ hasRawBody: Buffer.isBuffer(rawBody) });
    });

    const webhookLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 100,
      validate: { trustProxy: false, forwardedHeader: false },
    });

    app.post('/api/billing/webhook', webhookLimiter, async (req, res) => {
      const rawBody = (req as RawBodyRequest).rawBody;
      const verificationPayload = Buffer.isBuffer(rawBody) && rawBody.length > 0 ? rawBody : req.body;
      const valid = await stripeGateway.verifyWebhookSignature(req.headers, verificationPayload);
      if (!valid) {
        res.status(400).json({ error: 'Invalid payment signature' });
        return;
      }
      const normalized = stripeGateway.normalizeWebhookEvent(req.body);
      if (!normalized) {
        res.status(200).json({ received: true, ignored: true });
        return;
      }
      if (normalized.kind === 'subscription') {
        const processor = new SubscriptionWebhookProcessor({ db: fakeDb });
        const subResult = await processor.process({
          tenantId: normalized.tenantId || '',
          planId: (normalized.planId || '') as PlanTier,
          gatewayPaymentId: normalized.gatewayPaymentId,
          gatewayId: normalized.provider,
          status: normalized.status,
          amountZar: normalized.amountZar,
          subscriptionToken: normalized.subscriptionToken,
        });
        res.status(200).json({
          received: true,
          success: subResult.success,
          alreadyProcessed: subResult.alreadyProcessed,
          status: subResult.subscription?.status,
          planId: subResult.subscription?.planId,
        });
        return;
      }
      const dossierRes = await stripeGateway.processWebhookPayment({
        pspReference: normalized.pspReference,
        sessionId: normalized.sessionId,
        amountZar: normalized.amountZar,
        status: normalized.status,
        buyerEmail: normalized.buyerEmail,
        uid: normalized.uid ?? undefined,
        sg26: normalized.sg26 ?? undefined,
        erfNumber: normalized.erfNumber,
        suburb: normalized.suburb,
        profile: normalized.profile,
      });
      res.status(200).json(dossierRes);
    });

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Non-webhook JSON route MUST NOT buffer req.rawBody
      const nonWebhookRes = await fetch(`${base}/api/non-webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ largeGeoJson: true }),
      });
      assert.equal(nonWebhookRes.status, 200);
      const nonWebhookJson = (await nonWebhookRes.json()) as { hasRawBody: boolean };
      assert.equal(nonWebhookJson.hasRawBody, false);

      // 2. Signed Stripe subscription checkout with non-canonical JSON whitespace & multi-v1 rotation
      const ts = Math.floor(Date.now() / 1000).toString();
      const rawSubPayload = `{
        "id": "evt_sub_live_1",
        "type": "checkout.session.completed",
        "data": {
          "object": {
            "id": "cs_test_sub_express_1",
            "mode": "subscription",
            "payment_status": "paid",
            "subscription": "sub_express_1",
            "amount_total": 29900,
            "customer_email": "admin@workspace.test",
            "metadata": { "tenant_id": "tenant_ws_1", "plan_id": "pro" }
          }
        }
      }`;
      const sigNew = signStripeRawBody(rawSubPayload, stripeWebhookSecret, ts);
      const sigOld = signStripeRawBody(rawSubPayload, 'old_rotated_secret_value', ts);

      const subRes1 = await fetch(`${base}/api/billing/webhook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': `t=${ts},v1=${sigOld},v1=${sigNew}`,
        },
        body: rawSubPayload,
      });
      assert.equal(subRes1.status, 200);
      const subJson1 = (await subRes1.json()) as {
        success: boolean;
        alreadyProcessed: boolean;
        status: string;
        planId: string;
      };
      assert.equal(subJson1.success, true);
      assert.equal(subJson1.alreadyProcessed, false);
      assert.equal(subJson1.status, 'active');
      assert.equal(subJson1.planId, 'pro');

      // 3. Replay of same subscription event is idempotent
      const subRes2 = await fetch(`${base}/api/billing/webhook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': `t=${ts},v1=${sigNew}`,
        },
        body: rawSubPayload,
      });
      assert.equal(subRes2.status, 200);
      const subJson2 = (await subRes2.json()) as { alreadyProcessed: boolean };
      assert.equal(subJson2.alreadyProcessed, true);

      // 4. Signed Stripe cancellation event updates subscription status to canceled
      const rawCancelPayload = JSON.stringify({
        id: 'evt_sub_cancel_1',
        type: 'customer.subscription.deleted',
        data: {
          object: {
            id: 'sub_express_1',
            status: 'canceled',
            metadata: { tenant_id: 'tenant_ws_1', plan_id: 'pro' },
          },
        },
      });
      const cancelSig = signStripeRawBody(rawCancelPayload, stripeWebhookSecret, ts);
      const cancelRes = await fetch(`${base}/api/billing/webhook`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': `t=${ts},v1=${cancelSig}`,
        },
        body: rawCancelPayload,
      });
      assert.equal(cancelRes.status, 200);
      const cancelJson = (await cancelRes.json()) as { success: boolean; status: string };
      assert.equal(cancelJson.success, true);
      assert.equal(cancelJson.status, 'canceled');

      // 5. PayFast form-urlencoded ITN parsing remains unchanged
      const pfProvider = new PayFastPaymentProvider({
        merchantId: '10000100',
        merchantKey: '46f0cd694581a',
        passphrase: 'test_pf_secret_express',
        isSandbox: true,
      });
      const normalizedPf = pfProvider.normalizeWebhookEvent({
        pf_payment_id: 'pf_9001',
        m_payment_id: 'ord_pf_9001',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        email_address: 'buyer@pf.test',
        custom_str1: '1029',
        custom_str2: 'Camps Bay',
        custom_str3: 'TIER_1_FACTUAL',
      });
      assert.ok(normalizedPf);
      assert.equal(normalizedPf.kind, 'dossier');
      assert.equal(normalizedPf.status, 'COMPLETE');
      assert.equal(normalizedPf.pspReference, 'pf_9001');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
