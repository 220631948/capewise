/**
 * ============================================================
 * FILE: src/server/routes/stripeWebhookRoute.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for the dedicated raw-body
 *   `POST /api/webhooks/stripe` route backed by the official Stripe SDK.
 *
 * RESPONSIBILITIES:
 *   - Verify `express.raw()` mounting before global `express.json()` preserves
 *     raw request bytes while keeping JSON parsing intact for other routes.
 *   - Verify fail-closed 503 when `STRIPE_WEBHOOK_SECRET` or `STRIPE_SECRET_KEY`
 *     is missing.
 *   - Verify 400 rejection on missing/invalid signatures and tampered payloads.
 *   - Verify multi-v1 secret rotation headers over real HTTP.
 *   - Verify idempotent event routing for `checkout.session.completed`
 *     (subscriptions + commercial dossiers), `invoice.paid`, and
 *     `customer.subscription.deleted`.
 *
 * RUN:
 *   npx tsx --test src/server/routes/stripeWebhookRoute.test.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { registerStripeWebhookRoute, type StripeWebhookRouteDeps } from './stripeWebhookRoute.ts';
import type { ArtifactBlobStore } from '../commercial/commercialArtifactService.ts';

interface InMemoryDocRef {
  id: string;
  get: () => Promise<{ exists: boolean; id: string; data: () => Record<string, unknown> | null }>;
  set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<void>;
}

interface InMemoryTx {
  get: (ref: InMemoryDocRef) => Promise<{ exists: boolean; id: string; data: () => Record<string, unknown> | null }>;
  set: (ref: InMemoryDocRef, data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<void>;
  update: (ref: InMemoryDocRef, data: Record<string, unknown>) => Promise<void>;
}

function createInMemoryFirestore() {
  const store = new Map<string, Record<string, unknown>>();

  const makeDocRef = (collName: string, docId: string): InMemoryDocRef => {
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
      where: (field: string, _op: string, val: unknown) => ({
        limit: () => ({
          get: async () => {
            const docs = Array.from(store.entries())
              .filter(([k, v]) => k.startsWith(`${collName}/`) && v[field] === val)
              .map(([k, v]) => ({ id: k.split('/')[1], data: () => ({ ...v }) }));
            return { empty: docs.length === 0, docs };
          },
        }),
        get: async () => {
          const docs = Array.from(store.entries())
            .filter(([k, v]) => k.startsWith(`${collName}/`) && v[field] === val)
            .map(([k, v]) => ({ id: k.split('/')[1], data: () => ({ ...v }) }));
          return { empty: docs.length === 0, docs };
        },
      }),
    }),
    runTransaction: async <T>(updateFn: (tx: InMemoryTx) => Promise<T>): Promise<T> => {
      const tx: InMemoryTx = {
        get: async (ref) => ref.get(),
        set: (ref, data, options) => ref.set(data, options),
        update: (ref, data) => ref.set(data, { merge: true }),
      };
      return updateFn(tx);
    },
    _store: store,
  };
}

function signStripePayload(
  rawBody: string,
  secret: string,
  opts?: { timestamp?: number; extraV1Secret?: string; extraV1First?: boolean }
): string {
  const ts = opts?.timestamp ?? Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  if (opts?.extraV1Secret) {
    const otherSig = crypto
      .createHmac('sha256', opts.extraV1Secret)
      .update(`${ts}.${rawBody}`)
      .digest('hex');
    return opts.extraV1First
      ? `t=${ts},v1=${otherSig},v1=${sig}`
      : `t=${ts},v1=${sig},v1=${otherSig}`;
  }
  return `t=${ts},v1=${sig}`;
}

async function withStripeTestServer(
  options: {
    env: Record<string, string | undefined>;
    db?: ReturnType<typeof createInMemoryFirestore> | null;
    fulfillDossier?: StripeWebhookRouteDeps['fulfillDossier'];
    blobStore?: ArtifactBlobStore | null;
  },
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  registerStripeWebhookRoute(app, {
    getDb: () => (options.db ?? null) as ReturnType<StripeWebhookRouteDeps['getDb']>,
    getCommercialBlobStore: () => options.blobStore ?? null,
    getEnv: () => options.env,
    lookupErf: async () => ({ status: 'not_found' }),
    ...(options.fulfillDossier ? { fulfillDossier: options.fulfillDossier } : {}),
  });

  // Mount global express.json() AFTER registerStripeWebhookRoute — mirrors server.ts
  app.use(express.json());
  app.post('/api/test-json-route', (req, res) => {
    res.json({ parsed: req.body });
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

interface WebhookJsonResponse {
  received?: boolean;
  success?: boolean;
  alreadyProcessed?: boolean;
  code?: string;
  sealId?: string;
  entitlementToken?: string;
  subscription?: { planId?: string; status?: string };
}

describe('POST /api/webhooks/stripe dedicated raw-body route', () => {
  const fakeSecretKey = 'test_fake_stripe_secret_key_route_suite';
  const fakeWebhookSecret = 'test_fake_stripe_webhook_secret_route_suite';
  const fakeHmacSecret = 'test_fake_payment_hmac_secret_route_suite';

  test('1. Fails closed with 503 when STRIPE_WEBHOOK_SECRET or STRIPE_SECRET_KEY is missing', async () => {
    const db = createInMemoryFirestore();

    await withStripeTestServer(
      { env: { STRIPE_SECRET_KEY: fakeSecretKey }, db },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: 'evt_missing_secret' }),
        });
        assert.equal(res.status, 503);
        const body = (await res.json()) as WebhookJsonResponse;
        assert.equal(body.code, 'PSP_NOT_CONFIGURED');
      }
    );

    await withStripeTestServer(
      { env: { STRIPE_WEBHOOK_SECRET: fakeWebhookSecret }, db },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: 'evt_missing_api_key' }),
        });
        assert.equal(res.status, 503);
        const body = (await res.json()) as WebhookJsonResponse;
        assert.equal(body.code, 'PSP_NOT_CONFIGURED');
      }
    );
  });

  test('2. Rejects missing or invalid stripe-signature with 400 and preserves global express.json() on non-Stripe routes', async () => {
    const db = createInMemoryFirestore();

    await withStripeTestServer(
      {
        env: {
          STRIPE_SECRET_KEY: fakeSecretKey,
          STRIPE_WEBHOOK_SECRET: fakeWebhookSecret,
        },
        db,
      },
      async (baseUrl) => {
        const payload = JSON.stringify({ id: 'evt_bad_sig', object: 'event', type: 'invoice.paid' });

        const missingHeaderRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: payload,
        });
        assert.equal(missingHeaderRes.status, 400);

        const wrongSigRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': signStripePayload(payload, 'wrong_webhook_secret'),
          },
          body: payload,
        });
        assert.equal(wrongSigRes.status, 400);
        const wrongSigBody = (await wrongSigRes.json()) as WebhookJsonResponse;
        assert.equal(wrongSigBody.code, 'INVALID_WEBHOOK_SIGNATURE');

        // Confirm global express.json() still works for non-Stripe routes
        const jsonRes = await fetch(`${baseUrl}/api/test-json-route`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ hello: 'world' }),
        });
        assert.equal(jsonRes.status, 200);
        const jsonBody = (await jsonRes.json()) as { parsed: { hello: string } };
        assert.equal(jsonBody.parsed.hello, 'world');
      }
    );
  });

  test('3. Verifies multi-v1 rotation header over raw HTTP bytes and routes subscription lifecycle events idempotently', async () => {
    const db = createInMemoryFirestore();

    await withStripeTestServer(
      {
        env: {
          STRIPE_SECRET_KEY: fakeSecretKey,
          STRIPE_WEBHOOK_SECRET: fakeWebhookSecret,
          PAYMENT_HMAC_SECRET: fakeHmacSecret,
        },
        db,
      },
      async (baseUrl) => {
        // Use intentionally non-canonical whitespace to prove raw bytes are verified without JSON re-serialization
        const checkoutRaw = `{  "id": "evt_sub_checkout_1",  "object": "event",  "type": "checkout.session.completed",  "data": { "object": { "id": "cs_test_sub_1234567890", "mode": "subscription", "payment_status": "paid", "amount_total": 149900, "invoice": "in_initial_001", "subscription": "sub_stripe_001", "metadata": { "tenant_id": "tenant-stripe-1", "plan_id": "pro", "custom_str1": "tenant-stripe-1", "custom_str2": "pro", "custom_str3": "subscription" } } } }`;

        const checkoutRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': signStripePayload(checkoutRaw, fakeWebhookSecret, {
              extraV1Secret: 'old_rotated_secret_value',
              extraV1First: false,
            }),
          },
          body: checkoutRaw,
        });
        assert.equal(checkoutRes.status, 200);
        const checkoutBody = (await checkoutRes.json()) as WebhookJsonResponse;
        assert.equal(checkoutBody.received, true);
        assert.equal(checkoutBody.success, true);
        assert.equal(checkoutBody.alreadyProcessed, false);
        assert.equal(checkoutBody.subscription?.planId, 'pro');
        assert.equal(checkoutBody.subscription?.status, 'active');
        assert.equal(db._store.get('subscriptions/tenant-stripe-1')?.gatewaySubscriptionToken, 'sub_stripe_001');
        assert.equal(db._store.get('transactions/tx_in_initial_001')?.gatewayId, 'stripe');

        // Concurrent invoice.paid for the SAME initial invoice must be idempotent (alreadyProcessed=true)
        const initialInvoiceRaw = JSON.stringify({
          id: 'evt_inv_initial_001',
          object: 'event',
          type: 'invoice.paid',
          data: {
            object: {
              id: 'in_initial_001',
              amount_paid: 149900,
              parent: {
                subscription_details: {
                  subscription: 'sub_stripe_001',
                  metadata: {
                    tenant_id: 'tenant-stripe-1',
                    plan_id: 'pro',
                  },
                },
              },
            },
          },
        });
        const initialInvoiceRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': signStripePayload(initialInvoiceRaw, fakeWebhookSecret),
          },
          body: initialInvoiceRaw,
        });
        assert.equal(initialInvoiceRes.status, 200);
        const initialInvoiceBody = (await initialInvoiceRes.json()) as WebhookJsonResponse;
        assert.equal(initialInvoiceBody.alreadyProcessed, true);

        // Next month renewal invoice.paid with new invoice ID records a new transaction
        const renewalInvoiceRaw = JSON.stringify({
          id: 'evt_inv_renewal_002',
          object: 'event',
          type: 'invoice.paid',
          data: {
            object: {
              id: 'in_renewal_002',
              amount_paid: 149900,
              parent: {
                subscription_details: {
                  subscription: 'sub_stripe_001',
                  metadata: {
                    tenant_id: 'tenant-stripe-1',
                    plan_id: 'pro',
                  },
                },
              },
            },
          },
        });
        const renewalRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': signStripePayload(renewalInvoiceRaw, fakeWebhookSecret),
          },
          body: renewalInvoiceRaw,
        });
        assert.equal(renewalRes.status, 200);
        const renewalBody = (await renewalRes.json()) as WebhookJsonResponse;
        assert.equal(renewalBody.success, true);
        assert.equal(renewalBody.alreadyProcessed, false);
        assert.ok(db._store.has('transactions/tx_in_renewal_002'));

        // customer.subscription.deleted marks subscription canceled
        const deletedRaw = JSON.stringify({
          id: 'evt_sub_deleted_001',
          object: 'event',
          type: 'customer.subscription.deleted',
          data: {
            object: {
              id: 'sub_stripe_001',
              metadata: {
                tenant_id: 'tenant-stripe-1',
                plan_id: 'pro',
              },
            },
          },
        });
        const deletedRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': signStripePayload(deletedRaw, fakeWebhookSecret),
          },
          body: deletedRaw,
        });
        assert.equal(deletedRes.status, 200);
        const deletedBody = (await deletedRes.json()) as WebhookJsonResponse;
        assert.equal(deletedBody.success, true);
        assert.equal(deletedBody.subscription?.status, 'canceled');
        assert.equal(db._store.get('subscriptions/tenant-stripe-1')?.status, 'canceled');
      }
    );
  });

  test('4. Routes checkout.session.completed for single-parcel dossier to sealed fulfillment idempotently', async () => {
    const db = createInMemoryFirestore();
    let fulfillCalls = 0;

    const fakeBlobStore: ArtifactBlobStore = {
      uploadPdf: async (sealId: string) => `commercial-dossiers/${sealId}.pdf`,
      downloadPdf: async () => Buffer.from('%PDF-1.4'),
    };

    const fulfillDossier: StripeWebhookRouteDeps['fulfillDossier'] = async (input) => {
      fulfillCalls += 1;
      return {
        pdfBytes: new Uint8Array([37, 80, 68, 70]),
        pdfBinarySha256: 'a'.repeat(64),
        blobPath: 'commercial-dossiers/seal_stripe_dossier_001.pdf',
        sealRecord: {
          id: 'seal_stripe_dossier_001',
          shortCode: 'CW-TEST01',
          erfNumber: input.erfNumber || '1029',
          allotmentArea: input.suburb || 'Camps Bay',
          parcelId: input.sg26Code || 'C01600010000102900000',
          sha256Hash: 'a'.repeat(64),
          reportType: 'feasibility_dossier',
          generatedAt: new Date().toISOString(),
          tenantId: input.tenantId || 'public',
          status: 'sealed',
        },
      } as unknown as Awaited<ReturnType<NonNullable<StripeWebhookRouteDeps['fulfillDossier']>>>;
    };

    await withStripeTestServer(
      {
        env: {
          STRIPE_SECRET_KEY: fakeSecretKey,
          STRIPE_WEBHOOK_SECRET: fakeWebhookSecret,
          PAYMENT_HMAC_SECRET: fakeHmacSecret,
        },
        db,
        blobStore: fakeBlobStore,
        fulfillDossier,
      },
      async (baseUrl) => {
        const dossierRaw = JSON.stringify({
          id: 'evt_dossier_001',
          object: 'event',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_test_dossier_9876543210',
              mode: 'payment',
              payment_status: 'paid',
              payment_intent: 'pi_dossier_001',
              amount_total: 45000,
              customer_details: { email: 'buyer@estate.co.za' },
              metadata: {
                reference: 'ord_dossier_001',
                buyer_email: 'buyer@estate.co.za',
                erf_number: '1029',
                suburb: 'Camps Bay',
                profile: 'TIER_2_FEASIBILITY',
                sg26: 'C01600010000102900000',
                checkout_type: 'dossier',
              },
            },
          },
        });

        const sigHeader = signStripePayload(dossierRaw, fakeWebhookSecret);

        // First delivery fulfills sealed PDF and issues entitlement token
        const res1 = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'stripe-signature': sigHeader },
          body: dossierRaw,
        });
        assert.equal(res1.status, 200);
        const body1 = (await res1.json()) as WebhookJsonResponse;
        assert.equal(body1.received, true);
        assert.equal(body1.success, true);
        assert.equal(body1.alreadyProcessed, false);
        assert.equal(body1.sealId, 'seal_stripe_dossier_001');
        assert.ok(typeof body1.entitlementToken === 'string' && body1.entitlementToken.includes('.'));
        assert.equal(fulfillCalls, 1);

        const storedTx = db._store.get('commercial_transactions/pi_dossier_001');
        assert.equal(storedTx?.status, 'PAID');
        assert.equal(storedTx?.sessionId, 'cs_test_dossier_9876543210');
        assert.equal(storedTx?.amountZar, 450);

        // Duplicate delivery short-circuits without rebuilding PDF
        const res2 = await fetch(`${baseUrl}/api/webhooks/stripe`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'stripe-signature': sigHeader },
          body: dossierRaw,
        });
        assert.equal(res2.status, 200);
        const body2 = (await res2.json()) as WebhookJsonResponse;
        assert.equal(body2.alreadyProcessed, true);
        assert.equal(body2.entitlementToken, body1.entitlementToken);
        assert.equal(fulfillCalls, 1, 'Duplicate webhook must not re-run PDF fulfillment');
      }
    );
  });
});
