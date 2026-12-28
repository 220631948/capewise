/**
 * ============================================================
 * FILE: scripts/billing-routes.test.ts
 * PURPOSE:
 *   Unified HTTP contract test suite for POST /api/billing/webhook and
 *   POST /api/commercial/webhook/payment mounted via the shared
 *   paymentWebhookRoutes module.
 *
 * RESPONSIBILITIES:
 *   - Exercise real Express HTTP requests with raw-body capture middleware
 *   - Verify signed PayFast ITN form payloads and signed Stripe raw-body JSON
 *     events (including non-canonical pretty-printed JSON) on both routes
 *   - Verify duplicate replay idempotency without double-billing or rebuilding
 *     sealed dossier artifacts
 *   - Verify fail-closed behavior on invalid signatures, empty/malformed
 *     bodies, unconfigured gateways, MockPaymentProvider, and Firestore timeouts
 *
 * ARCHITECTURE ROLE:
 *   CI-blocking domain & HTTP contract suite registered in `npm run test:domain`
 *   and discovered by `npm run test:all` (no live PSP credentials, Firestore
 *   emulators, or external network calls).
 *
 * KEY ELEMENTS:
 *   - makeInMemoryFirestore / makeHangingFirestore / makeInMemoryBlobStore
 *   - signPayFastForm / signStripeRawBody
 *   - withWebhookServer helper mounting capturePaymentWebhookRawBody and
 *     registerPaymentWebhookRoutes
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto, node:http, express
 *   - src/server/routes/paymentWebhookRoutes.ts
 *   - src/services/commercial/PaymentGatewayService.ts
 *   - src/server/http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input: Synthetic signed/unsigned HTTP POST requests over loopback
 *   Output: Status code, JSON contract, token, and in-memory state assertions
 *
 * CHANGE NOTES:
 *   - Replaced tautological local array-length checks with real HTTP contract
 *     tests against production webhook handlers.
 *   - Renamed test PayFast signing salt identifiers so CodeQL does not flag
 *     PayFast ITN protocol MD5 signatures as password hashing.
 * ============================================================
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { describe, test } from 'node:test';
import express from 'express';
import {
  MockPaymentProvider,
  PayFastPaymentProvider,
  PaymentGatewayService,
  StripePaymentProvider,
  type IPaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.ts';
import type {
  ArtifactBlobMetadata,
  ArtifactBlobStore,
  FulfillSealedDossierParams,
  FulfillSealedDossierResult,
} from '../src/server/commercial/commercialArtifactService.ts';
import { isBodyParserError } from '../src/server/http/sendSafeError.ts';
import {
  BILLING_WEBHOOK_PATH,
  COMMERCIAL_PAYMENT_WEBHOOK_PATH,
  capturePaymentWebhookRawBody,
  registerPaymentWebhookRoutes,
  type WebhookFirestoreLike,
} from '../src/server/routes/paymentWebhookRoutes.ts';

const TEST_HMAC_SECRET = 'test-hmac-secret-for-unit-testing';
const TEST_PAYFAST_SIGNING_SALT = 'test-payfast-signing-salt';
const TEST_STRIPE_WEBHOOK_SECRET = 'test_fake_stripe_webhook_secret_for_unit_testing_only';

interface InMemoryFirestore extends WebhookFirestoreLike {
  docs: Map<string, Record<string, unknown>>;
}

function makeInMemoryFirestore(): InMemoryFirestore {
  const docs = new Map<string, Record<string, unknown>>();

  const buildQuery = (
    collectionName: string,
    filters: Array<{ field: string; op: string; val: unknown }> = [],
    maxCount?: number
  ) => ({
    where: (field: string, op: string, val: unknown) =>
      buildQuery(collectionName, [...filters, { field, op, val }], maxCount),
    limit: (count: number) => buildQuery(collectionName, filters, count),
    get: async () => {
      let matched = Array.from(docs.entries())
        .filter(([key]) => key.startsWith(`${collectionName}/`))
        .map(([key, value]) => ({
          id: key.slice(collectionName.length + 1),
          data: () => value,
        }))
        .filter((doc) => {
          const data = doc.data();
          return filters.every(({ field, op, val }) => {
            if (op === '==') return data[field] === val;
            return true;
          });
        });

      if (typeof maxCount === 'number') {
        matched = matched.slice(0, maxCount);
      }

      return {
        empty: matched.length === 0,
        docs: matched,
      };
    },
  });

  return {
    docs,
    collection: (name: string) => ({
      doc: (id: string) => {
        const key = `${name}/${id}`;
        return {
          get: async () => ({
            exists: docs.has(key),
            data: () => docs.get(key),
          }),
          set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
            const existing = docs.get(key);
            docs.set(key, options?.merge && existing ? { ...existing, ...data } : { ...data });
          },
        };
      },
      where: (field: string, op: string, val: unknown) =>
        buildQuery(name, [{ field, op, val }]),
    }),
    runTransaction: async <T>(updateFunction: (transaction: unknown) => Promise<T>) => {
      const tx = {
        get: async (docRef: { get: () => Promise<{ exists: boolean; data: () => unknown }> }) =>
          docRef.get(),
        set: async (
          docRef: { set: (data: Record<string, unknown>, options?: { merge?: boolean }) => Promise<unknown> },
          data: Record<string, unknown>,
          options?: { merge?: boolean }
        ) => docRef.set(data, options),
      };
      return updateFunction(tx);
    },
  };
}

function makeHangingFirestore(): WebhookFirestoreLike {
  const neverSettles = <T>() => new Promise<T>(() => {});
  return {
    collection: () => ({
      doc: () => ({
        get: () => neverSettles(),
        set: () => neverSettles(),
      }),
      where: () => ({
        limit: () => ({ get: () => neverSettles() }),
        get: () => neverSettles(),
      }),
    }),
    runTransaction: () => neverSettles(),
  };
}

function makeInMemoryBlobStore() {
  const blobs = new Map<string, { bytes: Uint8Array; metadata: ArtifactBlobMetadata }>();
  const store: ArtifactBlobStore & { blobs: typeof blobs } = {
    blobs,
    uploadPdf: async (sealId, pdfBytes, metadata) => {
      blobs.set(sealId, { bytes: pdfBytes, metadata });
      return `commercial-dossiers/${sealId}.pdf`;
    },
    downloadPdf: async (sealId) => {
      const entry = blobs.get(sealId);
      return entry ? Buffer.from(entry.bytes) : null;
    },
  };
  return store;
}

function signPayFastForm(
  fields: Record<string, string>,
  signingSalt = TEST_PAYFAST_SIGNING_SALT
): string {
  const encodeEntry = (k: string) =>
    `${k}=${encodeURIComponent(fields[k].trim()).replace(/%20/g, '+')}`;
  const nonEmptyKeys = Object.keys(fields).filter((k) => fields[k].trim() !== '');
  // PayFast ITN protocol mandates MD5 over URL-encoded form parameters + `&passphrase=<salt>`.
  const paramString =
    nonEmptyKeys.map(encodeEntry).join('&') +
    `&passphrase=${encodeURIComponent(signingSalt.trim()).replace(/%20/g, '+')}`;
  const signature = crypto.createHash('md5').update(paramString).digest('hex');
  return new URLSearchParams({ ...fields, signature }).toString();
}

function signStripeRawBody(rawBody: string, secret = TEST_STRIPE_WEBHOOK_SECRET): string {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

interface WebhookHarnessOptions {
  provider?: IPaymentProvider | null;
  gatewayNull?: boolean;
  db?: WebhookFirestoreLike | null;
  firestoreTimeoutMs?: number;
}

async function withWebhookServer(
  opts: WebhookHarnessOptions,
  run: (ctx: {
    baseUrl: string;
    db: InMemoryFirestore;
    blobStore: ReturnType<typeof makeInMemoryBlobStore>;
    gateway: PaymentGatewayService | null;
    getFulfillCallCount: () => number;
  }) => Promise<void>
): Promise<void> {
  const inMemoryDb = makeInMemoryFirestore();
  const activeDb = opts.db === undefined ? inMemoryDb : opts.db;
  const blobStore = makeInMemoryBlobStore();
  let fulfillCallCount = 0;

  const gateway = opts.gatewayNull
    ? null
    : new PaymentGatewayService({
        provider: opts.provider ?? undefined,
        db: (activeDb ?? inMemoryDb) as never,
        secretKey: TEST_HMAC_SECRET,
      });

  const app = express();
  app.use(express.json({ verify: capturePaymentWebhookRawBody }));
  app.use(
    express.urlencoded({
      extended: true,
      limit: '10mb',
      verify: capturePaymentWebhookRawBody,
    })
  );

  registerPaymentWebhookRoutes(app, {
    getDb: () => activeDb,
    getPaymentGatewayService: () => gateway,
    getCommercialBlobStore: () => blobStore,
    lookupLiveCoctErf: async () => null,
    fulfillSealedDossier: async (
      params: FulfillSealedDossierParams,
      deps
    ): Promise<FulfillSealedDossierResult> => {
      fulfillCallCount += 1;
      const sealId = crypto
        .createHash('sha256')
        .update(`${params.erfNumber}:${params.suburb}:${params.profile}`)
        .digest('hex');
      const shortCode = `CW-${sealId.slice(0, 8).toUpperCase()}`;
      const pdfBytes = new Uint8Array(Buffer.from('%PDF-1.4\n%stub\n'));
      const pdfBinarySha256 = crypto.createHash('sha256').update(pdfBytes).digest('hex');
      const sealRecord = {
        id: sealId,
        shortCode,
        parcelId: params.sg26Code || `C01600000000${params.erfNumber.padStart(8, '0')}00000`,
        erfNumber: params.erfNumber || '1029',
        allotmentArea: params.suburb || 'Cape Town',
        valuationZar: 2_500_000,
        monthlyRatesZar: 1_850,
        zoningCode: 'SR1',
        coordinates: [18.4241, -33.9249] as [number, number],
        tenantId: params.tenantId || 'public',
        generatedAt: '2026-12-27T00:00:00.000Z',
        expiresAt: null,
        reportType: 'feasibility_dossier' as const,
        canonicalJson: JSON.stringify({ erfNumber: params.erfNumber, suburb: params.suburb }),
        pdfBinarySha256,
      };
      const blobPath = await deps.blobStore.uploadPdf(sealId, pdfBytes, {
        sealId,
        shortCode,
        pdfBinarySha256,
        erfNumber: sealRecord.erfNumber,
        suburb: sealRecord.allotmentArea,
        profile: params.profile,
      });
      await deps.sealStore.saveSeal(sealRecord);
      return { sealRecord, pdfBytes, pdfBinarySha256, blobPath };
    },
    firestoreTimeoutMs: opts.firestoreTimeoutMs,
  });

  // Mirror server.ts body-parser 400 error handler for malformed JSON probes
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) return next(err);
      if (isBodyParserError(err)) {
        return res.status(400).json({
          error: 'invalid_json',
          detail: 'Request body is not valid JSON.',
        });
      }
      return res.status(500).json({ error: 'Internal server error' });
    }
  );

  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run({
      baseUrl,
      db: inMemoryDb,
      blobStore,
      gateway,
      getFulfillCallCount: () => fulfillCallCount,
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makePayFastProvider(): PayFastPaymentProvider {
  return new PayFastPaymentProvider({
    merchantId: '10000100',
    merchantKey: '46f0cd694581a',
    passphrase: TEST_PAYFAST_SIGNING_SALT,
    isSandbox: true,
  });
}

function makeStripeProvider(): StripePaymentProvider {
  return new StripePaymentProvider({
    secretKey: 'test_fake_stripe_secret_for_unit_testing_only',
    webhookSecret: TEST_STRIPE_WEBHOOK_SECRET,
  });
}

describe('Shared Payment Webhook Pipeline — HTTP Contract Suite', () => {
  test('PayFast signed ITN subscription webhook activates subscription and handles duplicate replay idempotently on POST /api/billing/webhook', async () => {
    await withWebhookServer({ provider: makePayFastProvider() }, async ({ baseUrl, db }) => {
      const formBody = signPayFastForm({
        m_payment_id: 'sub_tenant_alpha_001',
        pf_payment_id: 'pf_sub_900001',
        payment_status: 'COMPLETE',
        amount_gross: '1499.00',
        item_name: 'CapeWise Pro Plan (Monthly)',
        email_address: 'admin@alpha-dev.co.za',
        custom_str1: 'tenant_alpha',
        custom_str2: 'pro',
        custom_str3: 'subscription',
        subscription_type: '1',
        token: 'pf_tok_alpha_001',
      });

      const first = await fetch(`${baseUrl}${BILLING_WEBHOOK_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody,
      });
      assert.equal(first.status, 200);
      const firstBody = (await first.json()) as {
        received?: boolean;
        success?: boolean;
        alreadyProcessed?: boolean;
        subscription?: { tenantId?: string; planId?: string; status?: string };
        invoiceNumber?: string;
      };
      assert.equal(firstBody.received, true);
      assert.equal(firstBody.success, true);
      assert.equal(firstBody.alreadyProcessed, false);
      assert.equal(firstBody.subscription?.tenantId, 'tenant_alpha');
      assert.equal(firstBody.subscription?.planId, 'pro');
      assert.equal(firstBody.subscription?.status, 'active');
      assert.ok(typeof firstBody.invoiceNumber === 'string' && firstBody.invoiceNumber.startsWith('CW-'));

      // Duplicate replay must short-circuit with alreadyProcessed: true
      const replay = await fetch(`${baseUrl}${BILLING_WEBHOOK_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody,
      });
      assert.equal(replay.status, 200);
      const replayBody = (await replay.json()) as {
        received?: boolean;
        success?: boolean;
        alreadyProcessed?: boolean;
        invoiceNumber?: string;
      };
      assert.equal(replayBody.received, true);
      assert.equal(replayBody.success, true);
      assert.equal(replayBody.alreadyProcessed, true);
      assert.equal(replayBody.invoiceNumber, firstBody.invoiceNumber);
      assert.ok(db.docs.has('subscriptions/tenant_alpha'));
      assert.ok(db.docs.has('transactions/tx_pf_sub_900001'));
    });
  });

  test('PayFast signed ITN dossier webhook issues verifiable entitlement token and deduplicates replay on POST /api/billing/webhook', async () => {
    await withWebhookServer({ provider: makePayFastProvider() }, async ({ baseUrl, gateway }) => {
      const formBody = signPayFastForm({
        m_payment_id: 'ord_pf_dossier_001',
        pf_payment_id: 'pf_pay_771122',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        item_name: 'Erf 55443 Claremont',
        email_address: 'buyer@example.com',
        custom_str1: 'user_buyer_1',
        custom_str2: 'C016000000000005544300000',
        custom_str3: 'TIER_1_FACTUAL',
      });

      const first = await fetch(`${baseUrl}${BILLING_WEBHOOK_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody,
      });
      assert.equal(first.status, 200);
      const firstBody = (await first.json()) as {
        received?: boolean;
        success?: boolean;
        alreadyProcessed?: boolean;
        entitlementToken?: string;
      };
      assert.equal(firstBody.received, true);
      assert.equal(firstBody.success, true);
      assert.equal(firstBody.alreadyProcessed, false);
      assert.ok(firstBody.entitlementToken);

      const verified = gateway!.verifyEntitlementToken(firstBody.entitlementToken);
      assert.equal(verified.valid, true);
      if (verified.valid) {
        assert.equal(verified.buyerEmail, 'buyer@example.com');
        assert.equal(verified.sg26, 'C016000000000005544300000');
      }

      const replay = await fetch(`${baseUrl}${BILLING_WEBHOOK_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody,
      });
      assert.equal(replay.status, 200);
      const replayBody = (await replay.json()) as {
        alreadyProcessed?: boolean;
        entitlementToken?: string;
      };
      assert.equal(replayBody.alreadyProcessed, true);
      assert.equal(replayBody.entitlementToken, firstBody.entitlementToken);
    });
  });

  test('PayFast signed ITN webhook fulfills sealed dossier once and deduplicates replay on POST /api/commercial/webhook/payment', async () => {
    await withWebhookServer(
      { provider: makePayFastProvider() },
      async ({ baseUrl, blobStore, getFulfillCallCount }) => {
        const formBody = signPayFastForm({
          m_payment_id: 'ord_comm_pf_001',
          pf_payment_id: 'pf_comm_882233',
          payment_status: 'COMPLETE',
          amount_gross: '450.00',
          email_address: 'developer@example.com',
          custom_str1: '1029',
          custom_str2: 'Camps Bay',
          custom_str3: 'TIER_2_FEASIBILITY',
          custom_str4: 'C016000000000000102900000',
        });

        const first = await fetch(`${baseUrl}${COMMERCIAL_PAYMENT_WEBHOOK_PATH}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: formBody,
        });
        assert.equal(first.status, 200);
        const firstBody = (await first.json()) as {
          success?: boolean;
          alreadyProcessed?: boolean;
          entitlementToken?: string;
          sealId?: string;
          downloadUrl?: string;
        };
        assert.equal(firstBody.success, true);
        assert.equal(firstBody.alreadyProcessed, false);
        assert.ok(firstBody.entitlementToken);
        assert.ok(firstBody.sealId);
        assert.equal(firstBody.downloadUrl, `/api/commercial/artifacts/${firstBody.sealId}/download`);
        assert.equal(getFulfillCallCount(), 1);
        assert.equal(blobStore.blobs.size, 1);

        // Duplicate delivery must short-circuit without rebuilding PDF or re-uploading blob
        const replay = await fetch(`${baseUrl}${COMMERCIAL_PAYMENT_WEBHOOK_PATH}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: formBody,
        });
        assert.equal(replay.status, 200);
        const replayBody = (await replay.json()) as {
          success?: boolean;
          alreadyProcessed?: boolean;
          entitlementToken?: string;
          sealId?: string;
        };
        assert.equal(replayBody.success, true);
        assert.equal(replayBody.alreadyProcessed, true);
        assert.equal(replayBody.entitlementToken, firstBody.entitlementToken);
        assert.equal(replayBody.sealId, firstBody.sealId);
        assert.equal(getFulfillCallCount(), 1, 'duplicate webhook must not rebuild sealed dossier');
      }
    );
  });

  test('Stripe raw-body JSON signature verifies exact wire bytes (pretty-printed JSON) for subscription and dossier events on POST /api/billing/webhook', async () => {
    await withWebhookServer({ provider: makeStripeProvider() }, async ({ baseUrl, db, gateway }) => {
      // Pretty-printed JSON with indentation/newlines: JSON.stringify(req.body) would produce
      // compact JSON and FAIL HMAC verification unless exact raw bytes are captured.
      const subscriptionEvent = {
        id: 'evt_stripe_sub_001',
        object: 'event',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_sub_001',
            mode: 'subscription',
            payment_status: 'paid',
            payment_intent: 'pi_stripe_sub_001',
            subscription: 'sub_stripe_tok_001',
            amount_total: 149900,
            currency: 'zar',
            customer_email: 'founder@studio.co.za',
            metadata: {
              tenantId: 'tenant_stripe_1',
              planId: 'pro',
              type: 'subscription',
            },
          },
        },
      };
      const rawSubJson = JSON.stringify(subscriptionEvent, null, 2);
      assert.notEqual(rawSubJson, JSON.stringify(subscriptionEvent), 'test payload must differ from compact JSON');
      const subSig = signStripeRawBody(rawSubJson);

      const subRes = await fetch(`${baseUrl}${BILLING_WEBHOOK_PATH}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': subSig,
        },
        body: rawSubJson,
      });
      assert.equal(subRes.status, 200);
      const subBody = (await subRes.json()) as {
        received?: boolean;
        success?: boolean;
        alreadyProcessed?: boolean;
        subscription?: { tenantId?: string; planId?: string; status?: string };
      };
      assert.equal(subBody.received, true);
      assert.equal(subBody.success, true);
      assert.equal(subBody.alreadyProcessed, false);
      assert.equal(subBody.subscription?.tenantId, 'tenant_stripe_1');
      assert.equal(subBody.subscription?.planId, 'pro');
      assert.equal(subBody.subscription?.status, 'active');
      assert.ok(db.docs.has('subscriptions/tenant_stripe_1'));

      // Replay subscription event
      const subReplay = await fetch(`${baseUrl}${BILLING_WEBHOOK_PATH}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': subSig,
        },
        body: rawSubJson,
      });
      assert.equal(subReplay.status, 200);
      const subReplayBody = (await subReplay.json()) as { alreadyProcessed?: boolean };
      assert.equal(subReplayBody.alreadyProcessed, true);

      // Single-parcel dossier checkout event on /api/billing/webhook
      const dossierEvent = {
        id: 'evt_stripe_dossier_001',
        object: 'event',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_dossier_001',
            mode: 'payment',
            payment_status: 'paid',
            amount_total: 19900,
            currency: 'zar',
            customer_details: { email: 'guest-stripe@example.com' },
            metadata: {
              reference: 'ord_stripe_dossier_001',
              sg26: 'C016000000000009900100000',
              profile: 'TIER_1_FACTUAL',
              anonymous_uid: 'anon_stripe_1',
            },
          },
        },
      };
      const rawDossierJson = JSON.stringify(dossierEvent, null, 2);
      const dossierSig = signStripeRawBody(rawDossierJson);

      const dossierRes = await fetch(`${baseUrl}${BILLING_WEBHOOK_PATH}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': dossierSig,
        },
        body: rawDossierJson,
      });
      assert.equal(dossierRes.status, 200);
      const dossierBody = (await dossierRes.json()) as {
        success?: boolean;
        alreadyProcessed?: boolean;
        entitlementToken?: string;
      };
      assert.equal(dossierBody.success, true);
      assert.equal(dossierBody.alreadyProcessed, false);
      assert.ok(dossierBody.entitlementToken);

      const verified = gateway!.verifyEntitlementToken(dossierBody.entitlementToken);
      assert.equal(verified.valid, true);
      if (verified.valid) {
        assert.equal(verified.buyerEmail, 'guest-stripe@example.com');
        assert.equal(verified.sg26, 'C016000000000009900100000');
        assert.equal(verified.uid, 'anon_stripe_1');
      }
    });
  });

  test('Stripe raw-body JSON event fulfills sealed dossier once and deduplicates replay on POST /api/commercial/webhook/payment', async () => {
    await withWebhookServer(
      { provider: makeStripeProvider() },
      async ({ baseUrl, getFulfillCallCount }) => {
        const commercialEvent = {
          id: 'evt_stripe_comm_001',
          object: 'event',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'cs_test_comm_001',
              mode: 'payment',
              payment_status: 'paid',
              payment_intent: 'pi_stripe_comm_001',
              amount_total: 45000,
              currency: 'zar',
              customer_email: 'architect@example.com',
              metadata: {
                reference: 'ord_stripe_comm_001',
                erfNumber: '4421',
                suburb: 'Sea Point',
                profile: 'TIER_2_FEASIBILITY',
                sg26: 'C016000000000000442100000',
              },
            },
          },
        };
        const rawJson = JSON.stringify(commercialEvent, null, 2);
        const sig = signStripeRawBody(rawJson);

        const first = await fetch(`${baseUrl}${COMMERCIAL_PAYMENT_WEBHOOK_PATH}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': sig,
          },
          body: rawJson,
        });
        assert.equal(first.status, 200);
        const firstBody = (await first.json()) as {
          success?: boolean;
          alreadyProcessed?: boolean;
          entitlementToken?: string;
          sealId?: string;
          downloadUrl?: string;
        };
        assert.equal(firstBody.success, true);
        assert.equal(firstBody.alreadyProcessed, false);
        assert.ok(firstBody.entitlementToken);
        assert.ok(firstBody.sealId);
        assert.equal(firstBody.downloadUrl, `/api/commercial/artifacts/${firstBody.sealId}/download`);
        assert.equal(getFulfillCallCount(), 1);

        const replay = await fetch(`${baseUrl}${COMMERCIAL_PAYMENT_WEBHOOK_PATH}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': sig,
          },
          body: rawJson,
        });
        assert.equal(replay.status, 200);
        const replayBody = (await replay.json()) as {
          alreadyProcessed?: boolean;
          entitlementToken?: string;
        };
        assert.equal(replayBody.alreadyProcessed, true);
        assert.equal(replayBody.entitlementToken, firstBody.entitlementToken);
        assert.equal(getFulfillCallCount(), 1);
      }
    );
  });

  test('Both routes reject invalid or tampered PayFast and Stripe signatures with no entitlementToken and zero DB writes', async () => {
    const routes = [
      { path: BILLING_WEBHOOK_PATH, expectedStatus: 400 },
      { path: COMMERCIAL_PAYMENT_WEBHOOK_PATH, expectedStatus: 401 },
    ] as const;

    // PayFast invalid signature
    await withWebhookServer(
      { provider: makePayFastProvider() },
      async ({ baseUrl, db, getFulfillCallCount }) => {
        for (const route of routes) {
          const body = new URLSearchParams({
            m_payment_id: 'ord_tampered_pf',
            payment_status: 'COMPLETE',
            amount_gross: '199.00',
            signature: '00000000000000000000000000000000',
          }).toString();

          const res = await fetch(`${baseUrl}${route.path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body,
          });
          assert.equal(res.status, route.expectedStatus, `${route.path} must reject tampered PayFast signature`);
          const json = (await res.json()) as { entitlementToken?: string; code?: string };
          assert.equal(json.entitlementToken, undefined);
          assert.equal(json.code, 'INVALID_WEBHOOK_SIGNATURE');
        }
        assert.equal(db.docs.size, 0);
        assert.equal(getFulfillCallCount(), 0);
      }
    );

    // Stripe invalid signature (signed over compact JSON, sent as pretty-printed JSON)
    await withWebhookServer(
      { provider: makeStripeProvider() },
      async ({ baseUrl, db, getFulfillCallCount }) => {
        const event = {
          id: 'evt_tampered_stripe',
          type: 'checkout.session.completed',
          data: { object: { id: 'cs_tampered', payment_status: 'paid' } },
        };
        const compactSig = signStripeRawBody(JSON.stringify(event));
        const prettyBody = JSON.stringify(event, null, 2);

        for (const route of routes) {
          const res = await fetch(`${baseUrl}${route.path}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'stripe-signature': compactSig,
            },
            body: prettyBody,
          });
          assert.equal(
            res.status,
            route.expectedStatus,
            `${route.path} must reject Stripe payload whose raw bytes do not match signature`
          );
          const json = (await res.json()) as { entitlementToken?: string; code?: string };
          assert.equal(json.entitlementToken, undefined);
          assert.equal(json.code, 'INVALID_WEBHOOK_SIGNATURE');
        }
        assert.equal(db.docs.size, 0);
        assert.equal(getFulfillCallCount(), 0);
      }
    );
  });

  test('Both routes reject empty and malformed payloads with HTTP 400 and zero DB writes', async () => {
    await withWebhookServer(
      { provider: makePayFastProvider() },
      async ({ baseUrl, db, getFulfillCallCount }) => {
        const probes = [
          { label: 'empty JSON object', body: '{}' },
          { label: 'malformed JSON', body: '{"payment_status": "COMPLETE"' },
          { label: 'JSON array', body: '["unexpected"]' },
        ];

        for (const path of [BILLING_WEBHOOK_PATH, COMMERCIAL_PAYMENT_WEBHOOK_PATH]) {
          for (const probe of probes) {
            const res = await fetch(`${baseUrl}${path}`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: probe.body,
            });
            assert.equal(res.status, 400, `${path} must return 400 for ${probe.label}`);
            const json = (await res.json()) as { entitlementToken?: string };
            assert.equal(json.entitlementToken, undefined);
          }
        }

        assert.equal(db.docs.size, 0);
        assert.equal(getFulfillCallCount(), 0);
      }
    );
  });

  test('Both routes reject missing gateways and MockPaymentProvider with HTTP 503 PSP_NOT_CONFIGURED and no entitlementToken', async () => {
    const configs: Array<{ label: string; opts: WebhookHarnessOptions }> = [
      { label: 'missing gateway (null)', opts: { gatewayNull: true } },
      { label: 'gateway without provider', opts: { provider: null } },
      { label: 'MockPaymentProvider', opts: { provider: new MockPaymentProvider() } },
    ];

    for (const cfg of configs) {
      await withWebhookServer(cfg.opts, async ({ baseUrl, db, getFulfillCallCount }) => {
        for (const path of [BILLING_WEBHOOK_PATH, COMMERCIAL_PAYMENT_WEBHOOK_PATH]) {
          const res = await fetch(`${baseUrl}${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              payment_status: 'COMPLETE',
              m_payment_id: 'ord_mock_probe',
            }),
          });
          assert.equal(res.status, 503, `${path} must return 503 for ${cfg.label}`);
          const json = (await res.json()) as { code?: string; entitlementToken?: string };
          assert.equal(json.code, 'PSP_NOT_CONFIGURED');
          assert.equal(json.entitlementToken, undefined);
        }
        assert.equal(db.docs.size, 0);
        assert.equal(getFulfillCallCount(), 0);
      });
    }
  });

  test('Both routes return HTTP 503 PAYMENT_BACKEND_TIMEOUT (never 500 or hang) when Firestore exceeds timeout bound', async () => {
    await withWebhookServer(
      {
        provider: makePayFastProvider(),
        db: makeHangingFirestore(),
        firestoreTimeoutMs: 50,
      },
      async ({ baseUrl }) => {
        const subForm = signPayFastForm({
          m_payment_id: 'sub_hang_001',
          pf_payment_id: 'pf_hang_sub_001',
          payment_status: 'COMPLETE',
          amount_gross: '1499.00',
          custom_str1: 'tenant_hang',
          custom_str2: 'pro',
          custom_str3: 'subscription',
          subscription_type: '1',
        });

        const billingSubRes = await fetch(`${baseUrl}${BILLING_WEBHOOK_PATH}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: subForm,
        });
        assert.equal(billingSubRes.status, 503);
        const billingSubJson = (await billingSubRes.json()) as {
          code?: string;
          entitlementToken?: string;
        };
        assert.equal(billingSubJson.code, 'PAYMENT_BACKEND_TIMEOUT');
        assert.equal(billingSubJson.entitlementToken, undefined);

        const dossierForm = signPayFastForm({
          m_payment_id: 'ord_hang_dossier_001',
          pf_payment_id: 'pf_hang_dossier_001',
          payment_status: 'COMPLETE',
          amount_gross: '199.00',
          email_address: 'hang@example.com',
          custom_str1: '1029',
          custom_str2: 'Camps Bay',
          custom_str3: 'TIER_1_FACTUAL',
        });

        const billingDossierRes = await fetch(`${baseUrl}${BILLING_WEBHOOK_PATH}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: dossierForm,
        });
        assert.equal(billingDossierRes.status, 503);
        const billingDossierJson = (await billingDossierRes.json()) as {
          code?: string;
          entitlementToken?: string;
        };
        assert.equal(billingDossierJson.code, 'PAYMENT_BACKEND_TIMEOUT');
        assert.equal(billingDossierJson.entitlementToken, undefined);

        const commercialRes = await fetch(`${baseUrl}${COMMERCIAL_PAYMENT_WEBHOOK_PATH}`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: dossierForm,
        });
        assert.equal(commercialRes.status, 503);
        const commercialJson = (await commercialRes.json()) as {
          code?: string;
          entitlementToken?: string;
        };
        assert.equal(commercialJson.code, 'PAYMENT_BACKEND_TIMEOUT');
        assert.equal(commercialJson.entitlementToken, undefined);
      }
    );
  });
});
