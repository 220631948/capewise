/**
 * ============================================================
 * FILE: scripts/pbi039_040.payment_factory_failclosed.test.ts
 * PURPOSE:
 *   B-T1/B-T2 contract tests for the single env-aware payment gateway factory and the
 *   fail-closed webhook/fulfilment semantics (PBI-039/PBI-040 remediation lane).
 *   Asserts provider-resolution precedence, absence of credential defaults, and that no
 *   money-moving path can succeed without a deliberately configured provider.
 *
 * RESPONSIBILITIES:
 *   - resolvePaymentProvider env matrix: unconfigured→null, partial creds→null,
 *     full PayFast pair→PayFast, MOCK_PAYFAST=true→Mock, precedence PayFast>Mock.
 *   - No hardcoded sandbox credential defaults reachable through the factory.
 *   - Provider-less service fails closed (signature false, checkout throws).
 *   - processWebhookPayment is status-guarded: FAILED never writes PAID nor mints a token.
 *   - COMPLETE path regression + idempotent replay.
 *   - Cross-factory HMAC secret parity (single secret resolution chain).
 *   - Concierge (founder out-of-band wedge) works without any provider.
 *
 * ARCHITECTURE ROLE: scripts/ behavioral suite; wired into npm run test:domain.
 * DEPENDENCIES: node:test, node:assert/strict, ../src/services/commercial/PaymentGatewayService.ts
 * DATA FLOW:  Synthetic env records + in-memory Firestore-shaped stubs; no network, no DB.
 * CHANGE NOTES:
 *   - 2026-10-30 (B-T1+T2): created. HTTP route 503 wiring itself is compile-verified (tsc)
 *     and code-reviewed in server.ts; server.ts cannot be booted inside a unit runner, so
 *     these tests pin the decision semantics the routes now delegate to.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  PaymentGatewayService,
  MockPaymentProvider,
  PayFastPaymentProvider,
  StripePaymentProvider,
  resolvePaymentProvider,
  buildPaymentGatewayService,
  type WebhookPayload,
  type CreateCheckoutParams,
} from '../src/services/commercial/PaymentGatewayService.ts';

type DbState = Record<string, any>;

const makeDb = (state: DbState) => ({
  collection: (colName: string) => ({
    doc: (docId: string) => ({
      get: async () => ({
        exists: !!state[`${colName}/${docId}`],
        data: () => state[`${colName}/${docId}`],
      }),
      set: async (data: any) => {
        state[`${colName}/${docId}`] = data;
      },
    }),
  }),
  runTransaction: async (updateFunction: (transaction: any) => Promise<any>) =>
    updateFunction({
      get: async (docRef: any) => docRef.get(),
      set: async (docRef: any, data: any) => docRef.set(data),
    }),
});

const checkoutParams: CreateCheckoutParams = {
  profile: 'TIER_1_FACTUAL',
  erfNumber: '1029',
  suburb: 'Cafda Village, Retreat',
  buyerEmail: 'buyer@example.com',
  returnUrl: 'https://capewise.co.za/commercial/success',
  cancelUrl: 'https://capewise.co.za/commercial/cancel',
};

const webhookPayload = (
  status: WebhookPayload['status'],
  pspReference: string,
  sealId?: string
): WebhookPayload => ({
  pspReference,
  sessionId: `sess_${pspReference}`,
  amountZar: 199,
  status,
  buyerEmail: 'buyer@example.com',
  erfNumber: '1029',
  suburb: 'Cafda Village, Retreat',
  profile: 'TIER_1_FACTUAL',
  ...(sealId ? { sealId } : {}),
});

describe('B-T1: single env-aware provider resolution', () => {
  test('T1.1 unconfigured environment resolves to no provider; requireProvider build returns null', () => {
    assert.equal(resolvePaymentProvider({}), null);
    const state: DbState = {};
    assert.equal(
      buildPaymentGatewayService(makeDb(state) as any, {}, {}),
      null,
      'missing HMAC configuration must fail closed before service construction'
    );
    assert.equal(
      buildPaymentGatewayService(
        makeDb(state) as any,
        { PAYMENT_HMAC_SECRET: 'test-secret' },
        { requireProvider: true }
      ),
      null,
      'HMAC configuration alone must not satisfy the provider requirement'
    );
  });

  test('T1.2 partial PayFast credentials are NOT treated as configured (fail closed)', () => {
    assert.equal(resolvePaymentProvider({ PAYFAST_MERCHANT_ID: 'mid' }), null);
    assert.equal(resolvePaymentProvider({ PAYFAST_MERCHANT_KEY: 'key' }), null);
  });

  test('T1.3 full PayFast pair yields the PayFast provider', () => {
    const provider = resolvePaymentProvider({ PAYFAST_MERCHANT_ID: 'mid', PAYFAST_MERCHANT_KEY: 'key' });
    assert.ok(provider instanceof PayFastPaymentProvider);
    assert.equal(provider?.name, 'payfast');
  });

  test('T1.4 mock exists only under explicit MOCK_PAYFAST=true; PayFast wins when both set', () => {
    assert.ok(resolvePaymentProvider({ MOCK_PAYFAST: 'true' }) instanceof MockPaymentProvider);
    assert.equal(resolvePaymentProvider({ MOCK_PAYFAST: 'false' }), null);
    assert.equal(resolvePaymentProvider({ MOCK_PAYFAST: 'TRUE' }), null);
    const both = resolvePaymentProvider({
      PAYFAST_MERCHANT_ID: 'mid',
      PAYFAST_MERCHANT_KEY: 'key',
      MOCK_PAYFAST: 'true',
    });
    assert.ok(both instanceof PayFastPaymentProvider);
  });

  test('T1.5 no hardcoded sandbox credentials are reachable through the factory', async () => {
    const provider = resolvePaymentProvider({
      PAYFAST_MERCHANT_ID: 'env_merchant',
      PAYFAST_MERCHANT_KEY: 'env_key',
    })!;
    const session = await provider.createSession({
      amountZar: 199,
      reference: 'ord_t15',
      buyerEmail: 'buyer@example.com',
      itemName: 'CapeWise snapshot',
      returnUrl: 'https://capewise.co.za/ret',
      cancelUrl: 'https://capewise.co.za/cancel',
    });
    assert.match(session.checkoutUrl, /merchant_id=env_merchant/);
    assert.match(session.checkoutUrl, /merchant_key=env_key/);
    assert.doesNotMatch(session.checkoutUrl, /10000100/);
    assert.doesNotMatch(session.checkoutUrl, /46f0cd694581a/);
  });
});

describe('B-T2: fail-closed webhook, status guard, secret parity', () => {
  test('T2.1 provider-less service rejects webhook signatures outright (replaces the old ?? true bypass)', async () => {
    const state: DbState = {};
    const svc = buildPaymentGatewayService(makeDb(state) as any, { PAYMENT_HMAC_SECRET: 'test-secret' }, {})!;
    assert.equal(await svc.verifyWebhookSignature({}, { status: 'COMPLETE', pspReference: 'x' }), false);
  });

  test('T2.2 provider-less checkout attempt throws instead of silently mocking', async () => {
    const state: DbState = {};
    const svc = buildPaymentGatewayService(makeDb(state) as any, { PAYMENT_HMAC_SECRET: 'test-secret' }, {})!;
    await assert.rejects(() => svc.createCheckoutSession(checkoutParams), /PSP_NOT_CONFIGURED/);
  });

  test('T2.3 FAILED webhook never writes PAID and never mints an entitlement token', async () => {
    const state: DbState = {};
    const svc = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: makeDb(state) as any,
      secretKey: 'test-secret',
    });
    const result = await svc.processWebhookPayment(webhookPayload('FAILED', 'pf_t23_failed'));
    assert.equal(result.success, false);
    assert.equal(result.alreadyProcessed, false);
    assert.equal(result.message, 'PAYMENT_NOT_COMPLETE');
    assert.equal(result.entitlementToken, undefined);
    assert.equal(state['commercial_transactions/pf_t23_failed'], undefined);

    const cancelled = await svc.processWebhookPayment(webhookPayload('CANCELLED', 'pf_t23_cancelled'));
    assert.equal(cancelled.success, false);
    assert.equal(state['commercial_transactions/pf_t23_cancelled'], undefined);
  });

  test('T2.4 COMPLETE regression: PAID record + 24h token issued; duplicate delivery stays idempotent', async () => {
    const state: DbState = {};
    const svc = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: makeDb(state) as any,
      secretKey: 'test-secret',
    });
    const verifiedSealId = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const first = await svc.processWebhookPayment(
      webhookPayload('COMPLETE', 'pf_t24_ok', verifiedSealId)
    );
    assert.equal(first.success, true);
    assert.equal(first.sealId, verifiedSealId);
    assert.ok(first.entitlementToken);
    const verification = svc.verifyEntitlementToken(first.entitlementToken!);
    assert.equal(verification.valid, true);

    const replay = await svc.processWebhookPayment(
      webhookPayload('COMPLETE', 'pf_t24_ok', verifiedSealId)
    );
    assert.equal(replay.success, true);
    assert.equal(replay.alreadyProcessed, true);
  });

  test('T2.4b COMPLETE without verified sealId fails fast instead of synthesizing dummySealId', async () => {
    const state: DbState = {};
    const svc = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: makeDb(state) as any,
      secretKey: 'test-secret',
    });
    await assert.rejects(
      () => svc.processWebhookPayment(webhookPayload('COMPLETE', 'pf_t24b_no_seal')),
      /VERIFIED_SEAL_ID_REQUIRED/
    );
    assert.equal(state['commercial_transactions/pf_t24b_no_seal'], undefined);
  });

  test('T2.5 one secret resolution — token minted via PAYMENT_HMAC_SECRET verifies via COMMERCIAL_SECRET_KEY fallback', () => {
    const stateA: DbState = {};
    const stateB: DbState = {};
    const svcA = buildPaymentGatewayService(makeDb(stateA) as any, {
      MOCK_PAYFAST: 'true',
      PAYMENT_HMAC_SECRET: 'shared-secret',
    })!;
    const svcB = buildPaymentGatewayService(makeDb(stateB) as any, {
      MOCK_PAYFAST: 'true',
      COMMERCIAL_SECRET_KEY: 'shared-secret',
    })!;
    const token = svcA.issueEntitlementToken({ sealId: 'seal_t25', buyerEmail: 'buyer@example.com' });
    assert.equal(svcB.verifyEntitlementToken(token).valid, true);
  });

  test('T2.6 concierge founder wedge works with no provider configured (not money-moving)', async () => {
    const state: DbState = {};
    const svc = buildPaymentGatewayService(makeDb(state) as any, { PAYMENT_HMAC_SECRET: 'test-secret' }, {})!;
    const result = await svc.fulfillConciergeOrder({
      adminUserId: 'admin_t26',
      buyerEmail: 'vip@example.co.za',
      erfNumber: '1029',
      suburb: 'Camps Bay',
      profile: 'TIER_2_FEASIBILITY',
      reason: 'Manual EFT verification',
    });
    assert.equal(result.success, true);
    assert.ok(result.entitlementToken);
    assert.ok(state[`concierge_fulfillments/${result.orderId}`]);
  });

  test('T2.7 PayFast resolved without PAYFAST_PASSPHRASE fails closed on verifyWebhook', async () => {
    const state: DbState = {};
    const svc = buildPaymentGatewayService(
      makeDb(state) as any,
      {
        PAYFAST_MERCHANT_ID: '10000100',
        PAYFAST_MERCHANT_KEY: 'test_key',
        PAYMENT_HMAC_SECRET: 'test-secret',
      },
      {}
    )!;

    assert.equal(
      await svc.verifyWebhookSignature({}, { status: 'COMPLETE', pspReference: 'pf_unsigned' }),
      false,
      'PayFast without PAYFAST_PASSPHRASE must reject unsigned webhooks'
    );
  });

  test('T2.8 PayFast with PAYFAST_PASSPHRASE accepts valid signature and rejects tampered signature', async () => {
    const state: DbState = {};
    const passphrase = 'factory_test_passphrase';
    const svc = buildPaymentGatewayService(
      makeDb(state) as any,
      {
        PAYFAST_MERCHANT_ID: '10000100',
        PAYFAST_MERCHANT_KEY: 'test_key',
        PAYFAST_PASSPHRASE: passphrase,
        PAYMENT_HMAC_SECRET: 'test-secret',
      },
      {}
    )!;

    const fields = {
      m_payment_id: 'pf_t28',
      merchant_id: '10000100',
      payment_status: 'COMPLETE',
      amount_gross: '199.00',
    };
    const buildSig = (payload: Record<string, string>) => {
      const pfParamString =
        Object.keys(payload)
          .sort()
          .map((k) => `${k}=${encodeURIComponent(String(payload[k]).trim()).replace(/%20/g, '+')}`)
          .join('&') + `&passphrase=${encodeURIComponent(passphrase)}`;
      return crypto.createHash('md5').update(pfParamString).digest('hex');
    };
    const validSignature = buildSig(fields);

    assert.equal(await svc.verifyWebhookSignature({}, { ...fields, signature: validSignature }), true);
    assert.equal(await svc.verifyWebhookSignature({}, { ...fields, signature: '0'.repeat(32) }), false);
    const wrongMerchantFields = { ...fields, merchant_id: '99999999' };
    assert.equal(
      await svc.verifyWebhookSignature({}, { ...wrongMerchantFields, signature: buildSig(wrongMerchantFields) }),
      false
    );
  });

  test('T2.9 Stripe resolved without STRIPE_WEBHOOK_SECRET fails closed; stale timestamps rejected when configured', async () => {
    const payload = JSON.stringify({ id: 'evt_t29', type: 'checkout.session.completed' });
    const nowTs = Math.floor(Date.now() / 1000).toString();
    const apiKey = 'test_fake_stripe_api_key_t29';
    const webhookSecret = 'test_fake_stripe_webhook_secret_t29';

    const providerWithoutWebhookSecret = resolvePaymentProvider({
      STRIPE_SECRET_KEY: apiKey,
    });
    assert.ok(providerWithoutWebhookSecret instanceof StripePaymentProvider);
    const apiKeySig = crypto.createHmac('sha256', apiKey).update(`${nowTs}.${payload}`).digest('hex');
    assert.equal(
      await providerWithoutWebhookSecret.verifyWebhook({ 'stripe-signature': `t=${nowTs},v1=${apiKeySig}` }, payload),
      false,
      'Stripe without STRIPE_WEBHOOK_SECRET must fail closed'
    );

    const providerWithWebhookSecret = resolvePaymentProvider({
      STRIPE_SECRET_KEY: apiKey,
      STRIPE_WEBHOOK_SECRET: webhookSecret,
    });
    assert.ok(providerWithWebhookSecret instanceof StripePaymentProvider);

    const validSig = crypto.createHmac('sha256', webhookSecret).update(`${nowTs}.${payload}`).digest('hex');
    assert.equal(
      await providerWithWebhookSecret.verifyWebhook({ 'stripe-signature': `t=${nowTs},v1=${validSig}` }, payload),
      true
    );

    const staleTs = (Math.floor(Date.now() / 1000) - 360).toString();
    const staleSig = crypto.createHmac('sha256', webhookSecret).update(`${staleTs}.${payload}`).digest('hex');
    assert.equal(
      await providerWithWebhookSecret.verifyWebhook({ 'stripe-signature': `t=${staleTs},v1=${staleSig}` }, payload),
      false,
      'Stripe must reject webhooks with timestamps outside the 5-minute tolerance'
    );
  });
});
