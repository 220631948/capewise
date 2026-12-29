/**
 * ============================================================
 * FILE: src/server/commercial/__tests__/reassessmentCheckout.unit.test.ts
 * PURPOSE:
 *   Unit and HTTP contract tests for R99 statutory reassessment checkout,
 *   public verification currency enrichment, PayFast/Stripe provider metadata
 *   forwarding, webhook signature/status/idempotency enforcement, and
 *   immutable seal supersession persistence.
 *
 * RUN:
 *   npx tsx --test src/server/commercial/__tests__/reassessmentCheckout.unit.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import {
  PaymentGatewayService,
  PayFastPaymentProvider,
  StripePaymentProvider,
} from '../../../services/commercial/PaymentGatewayService.ts';
import { ReportSealStore } from '../../../services/reports/ReportSealStore.ts';
import type { ReportSealRecord } from '../../../services/reports/types.ts';
import {
  handleReportVerification,
  type ReportVerificationDeps,
} from '../../../services/reports/ReportVerificationService.ts';
import {
  fulfillAndStoreSealedDossier,
  type ArtifactBlobMetadata,
  type ArtifactBlobStore,
} from '../commercialArtifactService.ts';
import {
  handleReassessmentCheckout,
  isValidBuyerEmail,
} from '../reassessmentCheckoutRoute.ts';
import {
  computeNormativeRuleHash,
  getCurrentSchemeVersion,
} from '../../../services/permitwise/statutoryVersions.ts';

function createInMemoryDb() {
  const docs = new Map<string, Record<string, any>>();
  return {
    docs,
    collection: (colName: string) => ({
      doc: (id: string) => ({
        set: async (data: Record<string, any>) => {
          docs.set(`${colName}/${id}`, data);
        },
        get: async () => {
          const val = docs.get(`${colName}/${id}`);
          return { exists: !!val, data: () => val };
        },
      }),
      where: (field: string, op: string, val: any) => ({
        limit: (_n: number) => ({
          get: async () => {
            const matched = [...docs.entries()]
              .filter(([k, d]) => k.startsWith(`${colName}/`) && op === '==' && d[field] === val)
              .map(([k, d]) => ({ id: k.split('/')[1], data: () => d }));
            return { empty: matched.length === 0, docs: matched };
          },
        }),
      }),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (docRef: any) => docRef.get(),
        set: async (docRef: any, data: any) => docRef.set(data),
      };
      return fn(tx);
    },
  };
}

function createInMemoryBlobStore(): ArtifactBlobStore & {
  blobs: Map<string, { bytes: Buffer; metadata: ArtifactBlobMetadata }>;
} {
  const blobs = new Map<string, { bytes: Buffer; metadata: ArtifactBlobMetadata }>();
  return {
    blobs,
    async uploadPdf(
      sealId: string,
      pdfBytes: Uint8Array,
      metadata: ArtifactBlobMetadata
    ): Promise<string> {
      const key = `commercial-dossiers/${sealId.toLowerCase()}.pdf`;
      blobs.set(key, { bytes: Buffer.from(pdfBytes), metadata });
      return key;
    },
    async downloadPdf(sealId: string): Promise<Buffer | null> {
      const key = `commercial-dossiers/${sealId.toLowerCase()}.pdf`;
      return blobs.get(key)?.bytes ?? null;
    },
  };
}

const STALE_SEAL_ID = crypto.createHash('sha256').update('stale-seal-erf-1029').digest('hex');
const CURRENT_SEAL_ID = crypto.createHash('sha256').update('current-seal-erf-2040').digest('hex');
const SUPERSEDING_SEAL_ID = crypto.createHash('sha256').update('superseding-seal-erf-1029').digest('hex');

const STALE_SEAL: ReportSealRecord = {
  id: STALE_SEAL_ID,
  shortCode: 'CW-STALE001',
  parcelId: 'C01600070000102900000',
  erfNumber: '1029',
  allotmentArea: 'Camps Bay',
  valuationZar: 9500000,
  monthlyRatesZar: 5127,
  zoningCode: 'SR1',
  coordinates: [18.3776, -33.9508],
  tenantId: 'tenant-private-123',
  generatedByUserId: 'uid-private-456',
  generatedAt: '2023-05-15T10:00:00.000Z',
  expiresAt: null,
  reportType: 'feasibility_dossier',
  canonicalJson: JSON.stringify({
    erfNumber: '1029',
    zoningCode: 'SR1',
    dossierProfile: 'TIER_2_FEASIBILITY',
    ownerName: 'Private Owner Name',
  }),
  statutorySchemeVersion: 'DMS-2015-v2.0',
};

const CURRENT_SEAL: ReportSealRecord = {
  id: CURRENT_SEAL_ID,
  shortCode: 'CW-CURR0001',
  parcelId: 'C01600070000204000000',
  erfNumber: '2040',
  allotmentArea: 'Claremont',
  valuationZar: 4500000,
  monthlyRatesZar: 2400,
  zoningCode: 'GR2',
  coordinates: [18.464, -33.98],
  tenantId: 'tenant-private-123',
  generatedAt: '2026-07-01T10:00:00.000Z',
  expiresAt: null,
  reportType: 'feasibility_dossier',
  canonicalJson: JSON.stringify({
    erfNumber: '2040',
    zoningCode: 'GR2',
    dossierProfile: 'TIER_2_FEASIBILITY',
  }),
  statutorySchemeVersion: getCurrentSchemeVersion().versionId,
  zoningRuleHash: computeNormativeRuleHash('GR2', getCurrentSchemeVersion().versionId),
};

const CHECKOUT_URL_CONFIG = {
  appBaseUrl: 'https://capewise.co.za',
  nodeEnv: 'test',
};

describe('R99 Reassessment Checkout, Verification Enrichment & Supersession Persistence', () => {
  it('1. GET /api/reports/verify/:sealId returns zoning-specific amendment metadata, R99 eligibility, and zero PII for stale seal', async () => {
    const db = createInMemoryDb();
    const sealStore = new ReportSealStore({ db });
    await sealStore.saveSeal(STALE_SEAL);

    let statusCode = 200;
    let body: any = null;
    const req: any = { params: { sealId: STALE_SEAL.shortCode }, query: {} };
    const res: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: any) {
        body = payload;
        return this;
      },
    };
    const deps: ReportVerificationDeps = {
      getSeal: (id) => sealStore.getSealByIdOrShortCode(id),
      getSupersedingSeal: (id) => sealStore.getSupersedingSeal(id),
      sealStore,
    };

    await handleReportVerification(req, res, deps);

    assert.equal(statusCode, 200);
    assert.equal(body.statutoryCurrency.schemeCurrent, false);
    assert.equal(body.statutoryCurrency.discountedReassessmentAvailable, true);
    assert.equal(body.statutoryCurrency.discountedPriceZar, 99);
    assert.ok(body.statutoryCurrency.amendmentTitle?.includes('2024'));
    assert.ok(body.statutoryCurrency.amendmentDate);
    assert.ok(body.statutoryCurrency.summaryOfChanges?.includes('Second dwelling'));
    assert.ok(body.statutoryCurrency.affectedFields?.includes('secondDwellingParking'));
    assert.equal(body.supersededBySealId, undefined);

    const serialized = JSON.stringify(body);
    assert.equal(serialized.includes('tenant-private-123'), false, 'Must strip tenantId');
    assert.equal(serialized.includes('uid-private-456'), false, 'Must strip generatedByUserId');
    assert.equal(serialized.includes('Private Owner Name'), false, 'Must strip ownerName PII');
  });

  it('2. GET /api/reports/verify/:sealId returns supersededBySealId and disables duplicate R99 upsell after supersession', async () => {
    const db = createInMemoryDb();
    const sealStore = new ReportSealStore({ db });
    await sealStore.saveSeal(STALE_SEAL);
    await sealStore.saveSeal({
      ...CURRENT_SEAL,
      id: SUPERSEDING_SEAL_ID,
      shortCode: 'CW-FRESH009',
      supersedesSealId: STALE_SEAL.id,
    });

    let body: any = null;
    await handleReportVerification(
      { params: { sealId: STALE_SEAL.shortCode }, query: {} } as any,
      {
        status() {
          return this;
        },
        json(payload: any) {
          body = payload;
          return this;
        },
      } as any,
      {
        getSeal: (id) => sealStore.getSealByIdOrShortCode(id),
        getSupersedingSeal: (id) => sealStore.getSupersedingSeal(id),
        sealStore,
      }
    );

    assert.equal(body.statutoryCurrency.schemeCurrent, false);
    assert.equal(body.statutoryCurrency.discountedReassessmentAvailable, false);
    assert.equal(body.statutoryCurrency.supersededBySealId, 'CW-FRESH009');
    assert.equal(body.supersededBySealId, 'CW-FRESH009');
  });

  it('3. PaymentGatewayService prices TIER_REASSESSMENT strictly at R99, rejects client price, and forwards supersedesSealId to PayFast and Stripe', async () => {
    const db = createInMemoryDb();
    const pfProvider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: 'test_merchant_key',
      passphrase: 'test_passphrase_value',
      isSandbox: true,
    });
    const pfGateway = new PaymentGatewayService({
      provider: pfProvider,
      db,
      secretKey: 'test-hmac-secret',
    });

    assert.deepEqual(pfGateway.calculatePriceZar('TIER_REASSESSMENT'), {
      amountZar: 99,
      isUpgrade: false,
    });
    assert.deepEqual(pfGateway.calculatePriceZar('TIER_REASSESSMENT', 199), {
      amountZar: 99,
      isUpgrade: false,
    });

    await assert.rejects(
      () =>
        pfGateway.createCheckoutSession({
          profile: 'TIER_REASSESSMENT',
          erfNumber: '1029',
          suburb: 'Camps Bay',
          buyerEmail: 'buyer@firm.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/verify/CW-STALE001',
          supersedesSealId: STALE_SEAL.id,
          amountZar: 1,
        } as any),
      /CLIENT_PRICE_NOT_ALLOWED/
    );

    await assert.rejects(
      () =>
        pfGateway.createCheckoutSession({
          profile: 'TIER_REASSESSMENT',
          erfNumber: '1029',
          suburb: 'Camps Bay',
          buyerEmail: 'buyer@firm.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/verify/CW-STALE001',
        }),
      /MISSING_SUPERSEDES_SEAL_ID/
    );

    const prevOrigin = process.env.ALLOWED_CHECKOUT_ORIGINS;
    process.env.ALLOWED_CHECKOUT_ORIGINS = 'https://capewise.co.za';
    try {
      const pfSession = await pfGateway.createCheckoutSession({
        profile: 'TIER_REASSESSMENT',
        erfNumber: '1029',
        suburb: 'Camps Bay',
        buyerEmail: 'buyer@firm.co.za',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/verify/CW-STALE001',
        sg26: STALE_SEAL.parcelId,
        supersedesSealId: STALE_SEAL.id,
      });

      assert.equal(pfSession.amountZar, 99);
      assert.equal(pfSession.profile, 'TIER_REASSESSMENT');
      const pfUrl = new URL(pfSession.checkoutUrl);
      assert.equal(pfUrl.searchParams.get('amount'), '99.00');
      assert.equal(pfUrl.searchParams.get('custom_str3'), 'TIER_REASSESSMENT');
      assert.equal(pfUrl.searchParams.get('custom_str5'), STALE_SEAL.id);
      assert.ok(pfUrl.searchParams.get('signature'), 'PayFast URL must include MD5 signature');
    } finally {
      if (prevOrigin === undefined) delete process.env.ALLOWED_CHECKOUT_ORIGINS;
      else process.env.ALLOWED_CHECKOUT_ORIGINS = prevOrigin;
    }

    // Verify Stripe provider forwards supersedesSealId and unit_amount=9900
    let capturedStripeBody = '';
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedStripeBody = String(init?.body || '');
      return new Response(
        JSON.stringify({
          id: 'cs_test_reassessment_session_01',
          url: 'https://checkout.stripe.com/c/pay/cs_test_reassessment_session_01',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const stripeProvider = new StripePaymentProvider({
        secretKey: 'test_stripe_secret_key',
        webhookSecret: 'test_stripe_webhook_secret',
      });
      const stripeGateway = new PaymentGatewayService({
        provider: stripeProvider,
        db,
        secretKey: 'test-hmac-secret',
      });

      const stripeSession = await stripeGateway.createCheckoutSession({
        profile: 'TIER_REASSESSMENT',
        erfNumber: '1029',
        suburb: 'Camps Bay',
        buyerEmail: 'buyer@firm.co.za',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/verify/CW-STALE001',
        sg26: STALE_SEAL.parcelId,
        supersedesSealId: STALE_SEAL.id,
      });

      assert.equal(stripeSession.amountZar, 99);
      const parsedBody = new URLSearchParams(capturedStripeBody);
      assert.equal(parsedBody.get('line_items[0][price_data][unit_amount]'), '9900');
      const metadata = JSON.parse(parsedBody.get('metadata') || '{}');
      assert.equal(metadata.supersedesSealId, STALE_SEAL.id);
      assert.equal(metadata.profile, 'TIER_REASSESSMENT');
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('4. HTTP POST /api/commercial/checkout/reassessment rejects missing, current, superseded, client-priced, and bad-redirect requests without creating a session, and succeeds for stale seal', async () => {
    const db = createInMemoryDb();
    const sealStore = new ReportSealStore({ db });
    await sealStore.saveSeal(STALE_SEAL);
    await sealStore.saveSeal(CURRENT_SEAL);

    let sessionCreations = 0;
    const trackingProvider = {
      name: 'payfast',
      async createSession(params: any) {
        sessionCreations += 1;
        return {
          sessionId: `pf_${params.reference}`,
          checkoutUrl: `https://sandbox.payfast.co.za/eng/process?amount=${params.amountZar.toFixed(2)}&custom_str5=${encodeURIComponent(params.customStr5 || '')}`,
        };
      },
      async verifyWebhook() {
        return true;
      },
    };
    const gateway = new PaymentGatewayService({
      provider: trackingProvider,
      db,
      secretKey: 'test-hmac-secret',
    });

    const app = express();
    app.use(express.json());
    app.post('/api/commercial/checkout/reassessment', async (req, res) => {
      await handleReassessmentCheckout(req, res, {
        checkoutUrlConfig: CHECKOUT_URL_CONFIG,
        getGateway: () => gateway,
        getSealStore: () => sealStore,
      });
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      // 4a. Client-supplied price rejected
      const priceRes = await fetch(`${baseUrl}/api/commercial/checkout/reassessment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sealId: STALE_SEAL.shortCode,
          buyerEmail: 'conveyancer@law.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/verify/CW-STALE001',
          amountZar: 10,
        }),
      });
      assert.equal(priceRes.status, 400);
      assert.equal((await priceRes.json()).code, 'CLIENT_PRICE_NOT_ALLOWED');

      // 4b. Disallowed redirect URL rejected
      const badRedirectRes = await fetch(`${baseUrl}/api/commercial/checkout/reassessment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sealId: STALE_SEAL.shortCode,
          buyerEmail: 'conveyancer@law.co.za',
          returnUrl: 'https://evil.example/phish',
          cancelUrl: 'https://capewise.co.za/verify/CW-STALE001',
        }),
      });
      assert.equal(badRedirectRes.status, 400);
      assert.equal((await badRedirectRes.json()).code, 'INVALID_REDIRECT_URL');

      // 4c. Missing seal -> 404
      const missingRes = await fetch(`${baseUrl}/api/commercial/checkout/reassessment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sealId: 'CW-00000000',
          buyerEmail: 'conveyancer@law.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/verify/CW-00000000',
        }),
      });
      assert.equal(missingRes.status, 404);
      assert.equal((await missingRes.json()).code, 'SEAL_NOT_FOUND');

      // 4d. Current seal -> 409
      const currentRes = await fetch(`${baseUrl}/api/commercial/checkout/reassessment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sealId: CURRENT_SEAL.shortCode,
          buyerEmail: 'conveyancer@law.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/verify/CW-CURR0001',
        }),
      });
      assert.equal(currentRes.status, 409);
      assert.equal((await currentRes.json()).code, 'SEAL_ALREADY_CURRENT');

      assert.equal(sessionCreations, 0, 'Rejected requests must create zero payment sessions');

      // 4e. Valid stale seal -> 200 R99 session with supersedesSealId
      const okRes = await fetch(`${baseUrl}/api/commercial/checkout/reassessment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sealId: STALE_SEAL.shortCode,
          buyerEmail: 'conveyancer@law.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/verify/CW-STALE001',
        }),
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.equal(okBody.amountZar, 99);
      assert.equal(okBody.profile, 'TIER_REASSESSMENT');
      assert.equal(okBody.supersedesSealId, STALE_SEAL.id);
      assert.ok(okBody.checkoutUrl.includes(`custom_str5=${STALE_SEAL.id}`));
      assert.equal(sessionCreations, 1);

      // 4f. After supersession, checkout returns 409 SEAL_ALREADY_SUPERSEDED and creates no new session
      await sealStore.saveSeal({
        ...CURRENT_SEAL,
        id: SUPERSEDING_SEAL_ID,
        shortCode: 'CW-FRESH009',
        supersedesSealId: STALE_SEAL.id,
      });

      const supersededRes = await fetch(`${baseUrl}/api/commercial/checkout/reassessment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sealId: STALE_SEAL.shortCode,
          buyerEmail: 'conveyancer@law.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/verify/CW-STALE001',
        }),
      });
      assert.equal(supersededRes.status, 409);
      const supersededBody = await supersededRes.json();
      assert.equal(supersededBody.code, 'SEAL_ALREADY_SUPERSEDED');
      assert.equal(supersededBody.supersededBySealId, 'CW-FRESH009');
      assert.equal(sessionCreations, 1, 'Superseded seal must not create a new payment session');
    } finally {
      server.close();
    }
  });

  it('5. Signed COMPLETE webhook fulfillment stores sealed PDF with supersedesSealId, statutorySchemeVersion, zoningRuleHash, and deduplicates retries', async () => {
    const db = createInMemoryDb();
    const sealStore = new ReportSealStore({ db });
    const blobStore = createInMemoryBlobStore();
    await sealStore.saveSeal(STALE_SEAL);

    const pfProvider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: 'test_merchant_key',
      passphrase: 'test_webhook_passphrase',
      isSandbox: true,
    });
    const gateway = new PaymentGatewayService({
      provider: pfProvider,
      db,
      secretKey: 'test-hmac-secret',
    });

    // Reject invalid signature
    assert.equal(
      await gateway.verifyWebhookSignature({}, { payment_status: 'COMPLETE', signature: 'bad' }),
      false
    );

    // Reject non-COMPLETE status before writing
    const nonComplete = await gateway.processWebhookPayment({
      pspReference: 'pf_ref_pending_1',
      sessionId: 'pf_ord_0123456789abcdef0123456789abcdef',
      amountZar: 99,
      status: 'FAILED',
      buyerEmail: 'conveyancer@law.co.za',
      erfNumber: '1029',
      suburb: 'Camps Bay',
      profile: 'TIER_REASSESSMENT',
      supersedesSealId: STALE_SEAL.id,
    });
    assert.equal(nonComplete.success, false);
    assert.equal(nonComplete.message, 'PAYMENT_NOT_COMPLETE');

    // Fulfill sealed PDF for reassessment
    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: STALE_SEAL.erfNumber,
        suburb: STALE_SEAL.allotmentArea,
        profile: 'TIER_REASSESSMENT',
        sg26Code: STALE_SEAL.parcelId,
        zoningCode: STALE_SEAL.zoningCode,
        valuationZar: STALE_SEAL.valuationZar,
        coordinates: STALE_SEAL.coordinates,
        supersedesSealId: STALE_SEAL.id,
      },
      { sealStore, blobStore }
    );

    assert.equal(fulfilled.sealRecord.supersedesSealId, STALE_SEAL.id);
    assert.equal(
      fulfilled.sealRecord.statutorySchemeVersion,
      getCurrentSchemeVersion().versionId
    );
    assert.equal(
      fulfilled.sealRecord.zoningRuleHash,
      computeNormativeRuleHash(
        fulfilled.sealRecord.zoningCode,
        getCurrentSchemeVersion().versionId
      )
    );
    assert.ok(fulfilled.pdfBytes.length > 0);
    assert.ok(await blobStore.downloadPdf(fulfilled.sealRecord.id));

    // Reverse lookup on ReportSealStore resolves superseding seal
    const superseding = await sealStore.getSupersedingSeal(STALE_SEAL.id);
    assert.ok(superseding);
    assert.equal(superseding.id, fulfilled.sealRecord.id);

    // Process webhook payment first time + duplicate retry
    const first = await gateway.processWebhookPayment({
      pspReference: 'pf_ref_reassess_99',
      sessionId: 'pf_ord_abcdef0123456789abcdef0123456789',
      amountZar: 99,
      status: 'COMPLETE',
      buyerEmail: 'conveyancer@law.co.za',
      erfNumber: fulfilled.sealRecord.erfNumber,
      suburb: fulfilled.sealRecord.allotmentArea,
      profile: 'TIER_REASSESSMENT',
      sg26: fulfilled.sealRecord.parcelId,
      sealId: fulfilled.sealRecord.id,
      supersedesSealId: STALE_SEAL.id,
    });
    assert.equal(first.success, true);
    assert.equal(first.alreadyProcessed, false);
    assert.equal(first.sealId, fulfilled.sealRecord.id);

    const duplicate = await gateway.processWebhookPayment({
      pspReference: 'pf_ref_reassess_99',
      sessionId: 'pf_ord_abcdef0123456789abcdef0123456789',
      amountZar: 99,
      status: 'COMPLETE',
      buyerEmail: 'conveyancer@law.co.za',
      erfNumber: fulfilled.sealRecord.erfNumber,
      suburb: fulfilled.sealRecord.allotmentArea,
      profile: 'TIER_REASSESSMENT',
      sg26: fulfilled.sealRecord.parcelId,
      sealId: fulfilled.sealRecord.id,
      supersedesSealId: STALE_SEAL.id,
    });
    assert.equal(duplicate.success, true);
    assert.equal(duplicate.alreadyProcessed, true);
    assert.equal(duplicate.sealId, fulfilled.sealRecord.id);
    assert.equal(duplicate.entitlementToken, first.entitlementToken);
  });

  it('6. isValidBuyerEmail validates addresses in linear time without ReDoS backtracking', async () => {
    assert.equal(isValidBuyerEmail('conveyancer@law.co.za'), true);
    assert.equal(isValidBuyerEmail('buyer+tag@sub.firm.co.za'), true);
    assert.equal(isValidBuyerEmail(''), false);
    assert.equal(isValidBuyerEmail('missing-at-sign.co.za'), false);
    assert.equal(isValidBuyerEmail('two@@example.com'), false);
    assert.equal(isValidBuyerEmail('bad domain@example.com'), false);
    assert.equal(isValidBuyerEmail('user@localhost'), false);
    assert.equal(isValidBuyerEmail('user@.example.com'), false);
    assert.equal(isValidBuyerEmail('user@example.com.'), false);
    assert.equal(isValidBuyerEmail('user@example..com'), false);

    // Adversarial payload that triggered quadratic backtracking on /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const adversarial = `!@!.${'!.'.repeat(40000)}@`;
    const startMs = performance.now();
    const valid = isValidBuyerEmail(adversarial);
    const elapsedMs = performance.now() - startMs;
    assert.equal(valid, false);
    assert.ok(elapsedMs < 50, `Expected linear-time email validation, took ${elapsedMs.toFixed(2)}ms`);

    let statusCode = 0;
    let body: { code?: string } | null = null;
    const mockRes = {
      status(code: number) {
        statusCode = code;
        return mockRes;
      },
      json(payload: unknown) {
        body = payload as { code?: string };
        return mockRes;
      },
    };
    await handleReassessmentCheckout(
      {
        body: {
          sealId: STALE_SEAL.shortCode,
          buyerEmail: adversarial,
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/verify/CW-STALE001',
        },
      },
      mockRes as unknown as Parameters<typeof handleReassessmentCheckout>[1],
      {
        checkoutUrlConfig: CHECKOUT_URL_CONFIG,
        getGateway: () => null,
        getSealStore: () => null,
      }
    );
    assert.equal(statusCode, 400);
    assert.equal(body?.code, 'INVALID_BUYER_EMAIL');
  });
});
