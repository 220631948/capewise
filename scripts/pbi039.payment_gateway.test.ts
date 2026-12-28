/**
 * ============================================================
 * FILE: scripts/pbi039.payment_gateway.test.ts
 * PURPOSE:
 *   Test suite for the pluggable commercial payment gateway service,
 *   entitlement token lifecycle, HMAC sealing, and webhook idempotency (PBI-039 / PBI-032).
 *
 * RUN:
 *   npx tsx scripts/pbi039.payment_gateway.test.ts
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  PaymentGatewayService,
  MockPaymentProvider,
  PayFastPaymentProvider,
  StripePaymentProvider,
  buildPaymentGatewayService,
  doesEntitlementTokenMatchRequest,
  doesProfileCover,
  isValidOrderLookupToken,
  resolvePaymentProvider,
  type CreateCheckoutParams,
  type WebhookPayload,
} from '../src/services/commercial/PaymentGatewayService.ts';

describe('PBI-039: Commercial Payment Gateway & Entitlement Service', () => {
  const secretKey = 'test-secret-key-for-commercial-tokens';
  const mockDbState: Record<string, any> = {};

  // Lightweight mock Firestore DB for transactional idempotency testing
  const createQuery = (colName: string, filters: Array<[string, string, any]> = []) => ({
    where: (field: string, op: string, val: any) => createQuery(colName, [...filters, [field, op, val]]),
    get: async () => {
      const docs = Object.keys(mockDbState)
        .filter((k) => k.startsWith(`${colName}/`))
        .map((k) => ({
          id: k.split('/')[1],
          data: () => mockDbState[k],
        }))
        .filter((doc) => {
          const d = doc.data();
          return filters.every(([f, op, v]) => {
            if (op === '==') return d[f] === v;
            return true;
          });
        });
      return {
        empty: docs.length === 0,
        docs,
      };
    },
  });

  const mockDb = {
    collection: (colName: string) => ({
      doc: (docId: string) => ({
        get: async () => ({
          exists: !!mockDbState[`${colName}/${docId}`],
          data: () => mockDbState[`${colName}/${docId}`],
        }),
        set: async (data: any) => {
          mockDbState[`${colName}/${docId}`] = data;
        },
      }),
      where: (field: string, op: string, val: any) => createQuery(colName, [[field, op, val]]),
    }),
    runTransaction: async (updateFunction: (transaction: any) => Promise<any>) => {
      const transaction = {
        get: async (docRef: any) => docRef.get(),
        set: async (docRef: any, data: any) => docRef.set(data),
      };
      return updateFunction(transaction);
    },
  };

  const gateway = new PaymentGatewayService({
    provider: new MockPaymentProvider(),
    db: mockDb as any,
    secretKey,
  });

  test('1. Checkout Session: generates checkout URL and reference for Profile A (R199)', async () => {
    const params: CreateCheckoutParams = {
      profile: 'TIER_1_FACTUAL',
      erfNumber: '55443',
      suburb: 'Claremont',
      buyerEmail: 'investor@example.com',
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    };

    const session = await gateway.createCheckoutSession(params);

    assert.ok(session.sessionId.startsWith('sess_'));
    assert.equal(session.amountZar, 199);
    assert.match(session.checkoutUrl, /^https?:\/\//);
    assert.equal(session.currency, 'ZAR');
  });

  test('2. Checkout Session: generates checkout URL and reference for Profile B (R450)', async () => {
    const params: CreateCheckoutParams = {
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '55443',
      suburb: 'Claremont',
      buyerEmail: 'developer@example.com',
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    };

    const session = await gateway.createCheckoutSession(params);

    assert.equal(session.amountZar, 450);
    assert.equal(session.profile, 'TIER_2_FEASIBILITY');
  });

  test('3. Upgrade Checkout: calculates R251 delta when upgrading from Profile A to Profile B', async () => {
    const params: CreateCheckoutParams = {
      profile: 'TIER_2_FEASIBILITY',
      upgradeFromOrderId: 'ord_prior_123',
      priorPaidAmountZar: 199,
      erfNumber: '55443',
      suburb: 'Claremont',
      buyerEmail: 'investor@example.com',
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    };

    const session = await gateway.createCheckoutSession(params);

    assert.equal(session.amountZar, 251); // 450 - 199 = 251
    assert.equal(session.isUpgrade, true);
  });

  test('4. Entitlement Token: issues and verifies valid 24-hour signed HMAC token', () => {
    const sealId = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const email = 'buyer@example.com';

    const token = gateway.issueEntitlementToken({
      sealId,
      buyerEmail: email,
      durationHours: 24,
    });

    const verification = gateway.verifyEntitlementToken(token);

    assert.equal(verification.valid, true);
    if (verification.valid) {
      assert.equal(verification.sealId, sealId);
      assert.equal(verification.buyerEmail, email);
      assert.ok(verification.expiresAt > Date.now());
    }
  });

  test('5. Entitlement Token: rejects tampered token with invalid signature', () => {
    const sealId = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const token = gateway.issueEntitlementToken({
      sealId,
      buyerEmail: 'buyer@example.com',
      durationHours: 24,
    });

    // Tamper with the base64 token payload
    const tampered = token.slice(0, -4) + 'AAAA';
    const verification = gateway.verifyEntitlementToken(tampered);

    assert.equal(verification.valid, false);
    assert.equal(verification.reason, 'INVALID_SIGNATURE');
  });

  test('6. Entitlement Token: detects expired token and returns buyer email for automated re-dispatch', () => {
    const sealId = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
    const email = 'buyer@example.com';

    // Issue expired token (-1 hour)
    const expiredToken = gateway.issueEntitlementToken({
      sealId,
      buyerEmail: email,
      durationHours: -1,
    });

    const verification = gateway.verifyEntitlementToken(expiredToken);

    assert.equal(verification.valid, false);
    assert.equal(verification.reason, 'TOKEN_EXPIRED');
    assert.equal(verification.sealId, sealId);
    assert.equal(verification.buyerEmail, email);
  });

  test('7. Webhook Idempotency: first payment marks PAID, duplicate delivery short-circuits gracefully', async () => {
    const pspReference = 'pf_pay_ref_987654';
    const payload: WebhookPayload = {
      pspReference,
      sessionId: 'sess_12345',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'buyer@example.com',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    };

    // First delivery
    const result1 = await gateway.processWebhookPayment(payload);
    assert.equal(result1.success, true);
    assert.equal(result1.alreadyProcessed, false);
    assert.ok(result1.entitlementToken);

    // Duplicate delivery
    const result2 = await gateway.processWebhookPayment(payload);
    assert.equal(result2.success, true);
    assert.equal(result2.alreadyProcessed, true);
    assert.equal(result2.message, 'Transaction already processed');
  });

  test('8. Founder Concierge Fulfillment: fulfills order with zero payment amount and admin audit trail', async () => {
    const conciergeResult = await gateway.fulfillConciergeOrder({
      adminUserId: 'admin_ferdi_1',
      buyerEmail: 'vip_client@estate.co.za',
      erfNumber: '1029',
      suburb: 'Camps Bay',
      profile: 'TIER_2_FEASIBILITY',
      reason: 'Manual EFT verification / concierge onboarding',
    });

    assert.equal(conciergeResult.success, true);
    assert.ok(conciergeResult.orderId.startsWith('ord_concierge_'));
    assert.ok(conciergeResult.entitlementToken);
    assert.equal(conciergeResult.amountZar, 0);

    // Verify stored audit document
    const auditDoc = mockDbState[`concierge_fulfillments/${conciergeResult.orderId}`];
    assert.ok(auditDoc);
    assert.equal(auditDoc.adminUserId, 'admin_ferdi_1');
    assert.equal(auditDoc.buyerEmail, 'vip_client@estate.co.za');
    assert.equal(auditDoc.reason, 'Manual EFT verification / concierge onboarding');
  });

  test('9. Entitlement Lookup: checkEntitlement returns active entitlement for paid parcel within 24h', async () => {
    const sg26 = 'C01600010000102900000';
    const uid = 'user_buyer_123';
    const email = 'buyer123@example.com';

    // Before payment: not entitled
    const beforeResult = await gateway.checkEntitlement({
      uid,
      buyerEmail: email,
      sg26,
      profile: 'TIER_1_FACTUAL',
    });
    assert.equal(beforeResult.entitled, false);

    // Process payment
    const pspReference = 'pf_pay_ref_entitlement_test';
    await gateway.processWebhookPayment({
      pspReference,
      sessionId: 'sess_entitlement_test',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: email,
      uid,
      sg26,
      erfNumber: '1029',
      suburb: 'Camps Bay',
      profile: 'TIER_1_FACTUAL',
    });

    // After payment: entitled!
    const afterResult = await gateway.checkEntitlement({
      uid,
      buyerEmail: email,
      sg26,
      profile: 'TIER_1_FACTUAL',
    });
    assert.equal(afterResult.entitled, true);
    assert.ok(afterResult.token);
    assert.equal(afterResult.orderId, pspReference);
  });

  test('10. PayFast Signature: generates valid MD5 signature when passphrase is configured', async () => {
    const pfProvider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: 'test_passphrase_secret',
      isSandbox: true,
    });

    const session = await pfProvider.createSession({
      amountZar: 199,
      reference: 'ord_pf_test_1',
      buyerEmail: 'buyer@example.com',
      itemName: 'CapeWise Factual Snapshot',
      returnUrl: 'https://capewise.co.za/return',
      cancelUrl: 'https://capewise.co.za/cancel',
    });

    assert.ok(session.checkoutUrl.includes('signature='));
    const url = new URL(session.checkoutUrl);
    const signature = url.searchParams.get('signature');
    assert.ok(signature && signature.length === 32, 'MD5 signature must be 32 hex chars');
  });

  test('10a. PayFast Webhook Signature: fails closed when passphrase is omitted or whitespace-only', async () => {
    const unsignedPayload = {
      m_payment_id: 'ord_pf_no_passphrase',
      payment_status: 'COMPLETE',
      amount_gross: '199.00',
    };

    const providerWithoutPassphrase = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      isSandbox: true,
    });
    assert.equal(await providerWithoutPassphrase.verifyWebhook({}, unsignedPayload), false);

    const providerEmptyPassphrase = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase: '   ',
      isSandbox: true,
    });
    assert.equal(await providerEmptyPassphrase.verifyWebhook({}, unsignedPayload), false);
  });

  test('10b. PayFast Webhook Signature: accepts valid signed payload and rejects tampered or malformed signatures', async () => {
    const passphrase = 'test_passphrase_secret';
    const pfProvider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      passphrase,
      isSandbox: true,
    });

    const fields = {
      m_payment_id: 'ord_pf_signed_1',
      payment_status: 'COMPLETE',
      amount_gross: '199.00',
      item_name: 'CapeWise Factual Snapshot',
    };
    const pfParamString =
      Object.keys(fields)
        .sort()
        .map((k) => `${k}=${encodeURIComponent(String((fields as Record<string, string>)[k]).trim()).replace(/%20/g, '+')}`)
        .join('&') + `&passphrase=${encodeURIComponent(passphrase.trim())}`;
    const validSignature = crypto.createHash('md5').update(pfParamString).digest('hex');

    assert.equal(await pfProvider.verifyWebhook({}, { ...fields, signature: validSignature }), true);

    // Tampered signature (same length)
    const tamperedSignature = (validSignature[0] === 'a' ? 'b' : 'a') + validSignature.slice(1);
    assert.equal(await pfProvider.verifyWebhook({}, { ...fields, signature: tamperedSignature }), false);

    // Odd-length / non-string / missing signatures must return false without throwing
    assert.equal(await pfProvider.verifyWebhook({}, { ...fields, signature: 'abc' }), false);
    assert.equal(await pfProvider.verifyWebhook({}, { ...fields, signature: 12345 as any }), false);
    assert.equal(await pfProvider.verifyWebhook({}, { ...fields }), false);
    assert.equal(await pfProvider.verifyWebhook({}, null), false);
  });

  describe('PBI-039 StripePaymentProvider', () => {
    const stripeSecretKey = 'test_fake_stripe_secret_for_unit_testing_only';
    const stripeWebhookSecret = 'test_fake_stripe_webhook_secret_for_unit_testing_only';

    const stripeProvider = new StripePaymentProvider({
      secretKey: stripeSecretKey,
      webhookSecret: stripeWebhookSecret,
    });

    // Mock fetch for Stripe API calls
    const originalFetch = globalThis.fetch;
    beforeEach(() => {
      globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/v1/checkout/sessions')) {
          const authHeader = (init as any)?.headers?.Authorization as string;
          if (authHeader && authHeader.includes('fake_invalid_key_for_testing')) {
            return new Response(
              JSON.stringify({ error: { message: 'Invalid API Key provided' } }),
              { status: 401, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({
              id: 'cs_test_mock_session',
              url: 'https://checkout.stripe.com/c/pay/cs_test_mock_session',
              status: 'open',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      };
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    test('11. Stripe Checkout: generates valid checkout session URL', async () => {
      const session = await stripeProvider.createSession({
        amountZar: 199,
        reference: 'ord_stripe_test_1',
        buyerEmail: 'buyer@example.com',
        itemName: 'CapeWise Factual Snapshot (Erf 1029 Camps Bay)',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      });

      assert.ok(session.sessionId.startsWith('cs_'), 'sessionId should start with cs_');
      assert.match(session.checkoutUrl, /^https:\/\/checkout\.stripe\.com\/c\//, 'checkoutUrl should be a Stripe Checkout URL');
      assert.equal(session.checkoutUrl.includes('checkout.stripe.com'), true);
    });

    test('12. Stripe Webhook Signature: verifies valid v1 signature with webhookSecret and rejects API-key signature', async () => {
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const payload = JSON.stringify({
        id: 'evt_1234567890',
        object: 'event',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_12345',
            amount_total: 19900,
            currency: 'zar',
            customer_email: 'buyer@example.com',
          },
        },
      });

      const signedPayload = `${timestamp}.${payload}`;
      const expectedSignature = crypto.createHmac('sha256', stripeWebhookSecret).update(signedPayload).digest('hex');
      const headers = { 'stripe-signature': `t=${timestamp},v1=${expectedSignature}` };

      const isValid = await stripeProvider.verifyWebhook(headers, payload);
      assert.equal(isValid, true, 'Valid Stripe webhook signature should verify');

      // Signature generated with API secretKey instead of webhookSecret must be rejected
      const wrongKeySignature = crypto.createHmac('sha256', stripeSecretKey).update(signedPayload).digest('hex');
      const wrongKeyValid = await stripeProvider.verifyWebhook(
        { 'stripe-signature': `t=${timestamp},v1=${wrongKeySignature}` },
        payload
      );
      assert.equal(wrongKeyValid, false, 'Signature signed with STRIPE_SECRET_KEY must be rejected');
    });

    test('12a. Stripe Webhook Signature: fails closed when webhookSecret is omitted or whitespace-only', async () => {
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const payload = JSON.stringify({ id: 'evt_no_secret', object: 'event' });
      const signedPayload = `${timestamp}.${payload}`;
      const apiKeySig = crypto.createHmac('sha256', stripeSecretKey).update(signedPayload).digest('hex');
      const headers = { 'stripe-signature': `t=${timestamp},v1=${apiKeySig}` };

      const noWebhookSecretProvider = new StripePaymentProvider({ secretKey: stripeSecretKey });
      assert.equal(await noWebhookSecretProvider.verifyWebhook(headers, payload), false);

      const blankWebhookSecretProvider = new StripePaymentProvider({
        secretKey: stripeSecretKey,
        webhookSecret: '   ',
      });
      assert.equal(await blankWebhookSecretProvider.verifyWebhook(headers, payload), false);
    });

    test('12b. Stripe Webhook Signature: rejects stale (>5 min), future (>5 min), and malformed timestamps', async () => {
      const payload = JSON.stringify({ id: 'evt_stale_ts', object: 'event' });

      const staleTimestamp = (Math.floor(Date.now() / 1000) - 301).toString();
      const staleSig = crypto
        .createHmac('sha256', stripeWebhookSecret)
        .update(`${staleTimestamp}.${payload}`)
        .digest('hex');
      assert.equal(
        await stripeProvider.verifyWebhook({ 'stripe-signature': `t=${staleTimestamp},v1=${staleSig}` }, payload),
        false,
        'Timestamp older than 5 minutes must be rejected'
      );

      const futureTimestamp = (Math.floor(Date.now() / 1000) + 301).toString();
      const futureSig = crypto
        .createHmac('sha256', stripeWebhookSecret)
        .update(`${futureTimestamp}.${payload}`)
        .digest('hex');
      assert.equal(
        await stripeProvider.verifyWebhook({ 'stripe-signature': `t=${futureTimestamp},v1=${futureSig}` }, payload),
        false,
        'Timestamp more than 5 minutes in the future must be rejected'
      );

      const nonNumericSig = crypto
        .createHmac('sha256', stripeWebhookSecret)
        .update(`notanumber.${payload}`)
        .digest('hex');
      assert.equal(
        await stripeProvider.verifyWebhook({ 'stripe-signature': `t=notanumber,v1=${nonNumericSig}` }, payload),
        false,
        'Non-numeric timestamp must be rejected'
      );
    });

    test('13. Stripe Webhook Signature: rejects invalid signature', async () => {
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const payload = JSON.stringify({
        id: 'evt_1234567890',
        object: 'event',
        type: 'checkout.session.completed',
      });

      const headers = { 'stripe-signature': `t=${timestamp},v1=invalidsignature00000000000000000000` };

      const isValid = await stripeProvider.verifyWebhook(headers, payload);
      assert.equal(isValid, false, 'Invalid Stripe webhook signature should be rejected');
    });

    test('14. Stripe Webhook Signature: rejects missing signature header', async () => {
      const payload = JSON.stringify({ id: 'evt_1234567890', object: 'event' });

      const isValid = await stripeProvider.verifyWebhook({}, payload);
      assert.equal(isValid, false, 'Missing stripe-signature header should be rejected');
    });

    test('15. Stripe Webhook Signature: rejects malformed payload', async () => {
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const headers = { 'stripe-signature': `t=${timestamp},v1=somefakesignature` };

      const isValid = await stripeProvider.verifyWebhook(headers, null);
      assert.equal(isValid, false, 'Null payload should be rejected');

      const isValid2 = await stripeProvider.verifyWebhook(headers, 'not-json');
      assert.equal(isValid2, false, 'Invalid JSON payload should be rejected');
    });

    test('16. resolvePaymentProvider: returns Stripe provider when STRIPE_SECRET_KEY is set', () => {
      const env = { STRIPE_SECRET_KEY: 'test_fake_stripe_secret_for_unit_testing_only' };
      const provider = resolvePaymentProvider(env);

      assert.ok(provider instanceof StripePaymentProvider, 'Should return StripePaymentProvider');
      assert.equal(provider.name, 'stripe', 'Provider name should be stripe');
    });

    test('17. resolvePaymentProvider: returns null when no credentials configured', () => {
      const env = {};
      const provider = resolvePaymentProvider(env);

      assert.equal(provider, null, 'Should return null when no provider configured');
    });

    test('18. resolvePaymentProvider: PayFast takes precedence over Stripe when both configured', () => {
      const env = {
        PAYFAST_MERCHANT_ID: '10000100',
        PAYFAST_MERCHANT_KEY: '46f0cd694581a',
        STRIPE_SECRET_KEY: 'test_fake_stripe_secret_for_unit_testing_only',
      };
      const provider = resolvePaymentProvider(env);

      assert.ok(provider instanceof PayFastPaymentProvider, 'Should return PayFastPaymentProvider when both configured');
      assert.equal(provider.name, 'payfast', 'Provider name should be payfast');
    });

    test('19. Stripe createSession: throws when Stripe API returns error', async () => {
      // Use an invalid secret key to trigger an API error
      const invalidProvider = new StripePaymentProvider({ secretKey: 'fake_invalid_key_for_testing' });

      await assert.rejects(
        async () => {
          await invalidProvider.createSession({
            amountZar: 199,
            reference: 'ord_stripe_invalid',
            buyerEmail: 'buyer@example.com',
            itemName: 'Test Item',
            returnUrl: 'https://capewise.co.za/success',
            cancelUrl: 'https://capewise.co.za/cancel',
          });
        },
        (err) => {
          assert.ok(err.message.includes('Stripe checkout session creation failed'), 'Should throw Stripe error');
          return true;
        }
      );
    });
  });

  describe('Secret Fail-Closed & Entitlement Token Claim Binding', () => {
    test('20. buildPaymentGatewayService returns null when no HMAC secret is configured', () => {
      const svc = buildPaymentGatewayService(mockDb as any, {});
      assert.equal(svc, null, 'Must fail closed when PAYMENT_HMAC_SECRET and COMMERCIAL_SECRET_KEY are unset');

      const svcWithPaymentSecret = buildPaymentGatewayService(mockDb as any, {
        PAYMENT_HMAC_SECRET: 'strong-test-secret',
      });
      assert.ok(svcWithPaymentSecret instanceof PaymentGatewayService);

      const svcWithCommercialSecret = buildPaymentGatewayService(mockDb as any, {
        COMMERCIAL_SECRET_KEY: 'strong-commercial-secret',
      });
      assert.ok(svcWithCommercialSecret instanceof PaymentGatewayService);
    });

    test('21. doesProfileCover enforces tier hierarchy and fails closed on unknown tiers', () => {
      assert.equal(doesProfileCover('TIER_1_FACTUAL', 'TIER_1_FACTUAL'), true);
      assert.equal(doesProfileCover('TIER_2_FEASIBILITY', 'TIER_1_FACTUAL'), true);
      assert.equal(doesProfileCover('TIER_2_FEASIBILITY', 'TIER_2_FEASIBILITY'), true);
      assert.equal(doesProfileCover('TIER_1_FACTUAL', 'TIER_2_FEASIBILITY'), false);
      assert.equal(doesProfileCover(undefined, 'TIER_1_FACTUAL'), false);
      assert.equal(doesProfileCover('TIER_1_FACTUAL', undefined), false);
      assert.equal(doesProfileCover('UNKNOWN_TIER', 'TIER_1_FACTUAL'), false);
      assert.equal(doesProfileCover('TIER_2_FEASIBILITY', 'UNKNOWN_TIER'), false);
    });

    test('22. doesEntitlementTokenMatchRequest binds uid/buyerEmail, sg26, and profile', () => {
      const token = gateway.issueEntitlementToken({
        sealId: 'seal_bind_1',
        buyerEmail: 'usera@example.com',
        uid: 'user-a',
        sg26: 'C0160000000000010000000000',
        profile: 'TIER_1_FACTUAL',
      });
      const verified = gateway.verifyEntitlementToken(token);
      assert.equal(verified.valid, true);

      // Exact match succeeds
      assert.equal(
        doesEntitlementTokenMatchRequest(verified, {
          uid: 'user-a',
          buyerEmail: 'usera@example.com',
          sg26: 'C0160000000000010000000000',
          profile: 'TIER_1_FACTUAL',
        }),
        true
      );

      // Cross-user uid mismatch fails even if email matches
      assert.equal(
        doesEntitlementTokenMatchRequest(verified, {
          uid: 'user-b',
          buyerEmail: 'usera@example.com',
          sg26: 'C0160000000000010000000000',
          profile: 'TIER_1_FACTUAL',
        }),
        false
      );

      // Cross-parcel sg26 mismatch fails
      assert.equal(
        doesEntitlementTokenMatchRequest(verified, {
          uid: 'user-a',
          buyerEmail: 'usera@example.com',
          sg26: 'C0160000000000999999999999',
          profile: 'TIER_1_FACTUAL',
        }),
        false
      );

      // Missing request sg26 fails
      assert.equal(
        doesEntitlementTokenMatchRequest(verified, {
          uid: 'user-a',
          buyerEmail: 'usera@example.com',
          sg26: undefined,
          profile: 'TIER_1_FACTUAL',
        }),
        false
      );

      // Tier upgrade replay fails
      assert.equal(
        doesEntitlementTokenMatchRequest(verified, {
          uid: 'user-a',
          buyerEmail: 'usera@example.com',
          sg26: 'C0160000000000010000000000',
          profile: 'TIER_2_FEASIBILITY',
        }),
        false
      );

      // Email-only token (no uid) matches case-insensitively and rejects other emails
      const emailOnlyToken = gateway.issueEntitlementToken({
        sealId: 'seal_bind_2',
        buyerEmail: 'Buyer@Example.com',
        sg26: 'C0160000000000010000000000',
        profile: 'TIER_2_FEASIBILITY',
      });
      const verifiedEmailOnly = gateway.verifyEntitlementToken(emailOnlyToken);
      assert.equal(
        doesEntitlementTokenMatchRequest(verifiedEmailOnly, {
          uid: 'some-uid',
          buyerEmail: '  buyer@example.com ',
          sg26: 'C0160000000000010000000000',
          profile: 'TIER_1_FACTUAL',
        }),
        true
      );
      assert.equal(
        doesEntitlementTokenMatchRequest(verifiedEmailOnly, {
          uid: 'some-uid',
          buyerEmail: 'other@example.com',
          sg26: 'C0160000000000010000000000',
          profile: 'TIER_1_FACTUAL',
        }),
        false
      );

      // Unbound token without sg26 fails
      const unboundToken = gateway.issueEntitlementToken({
        sealId: 'seal_bind_3',
        buyerEmail: 'usera@example.com',
        uid: 'user-a',
        profile: 'TIER_2_FEASIBILITY',
      });
      const verifiedUnbound = gateway.verifyEntitlementToken(unboundToken);
      assert.equal(
        doesEntitlementTokenMatchRequest(verifiedUnbound, {
          uid: 'user-a',
          buyerEmail: 'usera@example.com',
          sg26: 'C0160000000000010000000000',
          profile: 'TIER_1_FACTUAL',
        }),
        false
      );
    });
  });

  describe('High-entropy order status lookup tokens', () => {
    test('24. createCheckoutSession uses 128-bit ord_ reference and PayFast embeds session_id in return_url', async () => {
      const passphrase = 'test_passphrase_secret';
      const pfProvider = new PayFastPaymentProvider({
        merchantId: '10000100',
        merchantKey: '46f0cd694581a',
        passphrase,
        isSandbox: true,
      });
      const pfGateway = new PaymentGatewayService({
        provider: pfProvider,
        db: mockDb as any,
        secretKey,
      });

      const session = await pfGateway.createCheckoutSession({
        profile: 'TIER_1_FACTUAL',
        erfNumber: '55443',
        suburb: 'Claremont',
        buyerEmail: 'investor@example.com',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      });

      assert.match(session.sessionId, /^pf_ord_[0-9a-f]{32}$/);
      assert.equal(isValidOrderLookupToken(session.sessionId), true);

      const checkoutUrl = new URL(session.checkoutUrl);
      assert.match(checkoutUrl.searchParams.get('m_payment_id') || '', /^ord_[0-9a-f]{32}$/);
      assert.equal(checkoutUrl.searchParams.get('m_payment_id'), session.sessionId.replace(/^pf_/, ''));

      const returnUrl = new URL(checkoutUrl.searchParams.get('return_url') || '');
      assert.equal(returnUrl.pathname, '/commercial/success');
      assert.equal(returnUrl.searchParams.get('session_id'), session.sessionId);

      // Verify PayFast signature is a 32-hex digest that covers the updated return_url
      const providedSig = checkoutUrl.searchParams.get('signature');
      assert.ok(providedSig && /^[0-9a-f]{32}$/.test(providedSig));
      const sameParamsSession = await pfProvider.createSession({
        amountZar: session.amountZar,
        reference: checkoutUrl.searchParams.get('m_payment_id') || '',
        buyerEmail: 'investor@example.com',
        itemName: checkoutUrl.searchParams.get('item_name') || '',
        returnUrl: returnUrl.toString(),
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
        customFields: {
          erfNumber: '55443',
          suburb: 'Claremont',
          profile: 'TIER_1_FACTUAL',
        },
      });
      assert.equal(new URL(sameParamsSession.checkoutUrl).searchParams.get('signature'), providedSig);

      const differentReturnSession = await pfProvider.createSession({
        amountZar: session.amountZar,
        reference: checkoutUrl.searchParams.get('m_payment_id') || '',
        buyerEmail: 'investor@example.com',
        itemName: checkoutUrl.searchParams.get('item_name') || '',
        returnUrl: 'https://capewise.co.za/commercial/other',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
        customFields: {
          erfNumber: '55443',
          suburb: 'Claremont',
          profile: 'TIER_1_FACTUAL',
        },
      });
      assert.notEqual(new URL(differentReturnSession.checkoutUrl).searchParams.get('signature'), providedSig);
    });

    test('25. isValidOrderLookupToken accepts high-entropy session tokens and rejects numeric pf_payment_id', () => {
      assert.equal(isValidOrderLookupToken(`pf_ord_${'a'.repeat(32)}`), true);
      assert.equal(isValidOrderLookupToken(`pf_ord_${'0123456789abcdef'}`), true);
      assert.equal(isValidOrderLookupToken(`sess_${'b'.repeat(32)}`), true);
      assert.equal(isValidOrderLookupToken(`cs_live_${'a'.repeat(20)}`), true);

      // Sequential numeric PayFast payment IDs and arbitrary doc IDs must be rejected
      assert.equal(isValidOrderLookupToken('1000001'), false);
      assert.equal(isValidOrderLookupToken('12345678901234567890'), false);
      assert.equal(isValidOrderLookupToken('ord_concierge_12345678'), false);
      assert.equal(isValidOrderLookupToken('pf_ord_1234'), false);
      assert.equal(isValidOrderLookupToken('pf_ord_' + 'g'.repeat(32)), false);
      assert.equal(isValidOrderLookupToken(''), false);
    });
  });

  describe('Stripe checkout metadata/subscription encoding, multi-v1 raw-body verification & event normalization', () => {
    const testWebhookSecret = 'test_stripe_webhook_signing_key_unit';

    test('26. Stripe createSession encodes bracketed metadata[key] for single-parcel dossier without JSON stringifying metadata', async () => {
      let capturedBody: URLSearchParams | null = null;
      const provider = new StripePaymentProvider({
        secretKey: 'test_stripe_api_key_unit',
        webhookSecret: testWebhookSecret,
        fetchFn: async (_input, init) => {
          capturedBody = new URLSearchParams(String(init?.body ?? ''));
          return new Response(
            JSON.stringify({
              id: 'cs_test_dossier_0001',
              url: 'https://checkout.stripe.com/c/pay/cs_test_dossier_0001',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      });

      const result = await provider.createSession({
        amountZar: 450,
        reference: 'ord_dossier_ref_01',
        buyerEmail: 'buyer@capewise.test',
        itemName: 'CapeWise Feasibility Dossier (Erf 55443 Claremont)',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
        customFields: {
          erfNumber: '55443',
          suburb: 'Claremont',
          profile: 'TIER_2_FEASIBILITY',
          sg26: 'C01600010005544300000',
          uid: 'user_uid_42',
        },
      });

      assert.equal(result.sessionId, 'cs_test_dossier_0001');
      assert.ok(capturedBody, 'fetch should receive form-encoded URLSearchParams');
      const params = capturedBody as URLSearchParams;
      assert.equal(params.get('mode'), 'payment');
      assert.equal(params.get('line_items[0][price_data][currency]'), 'zar');
      assert.equal(params.get('line_items[0][price_data][unit_amount]'), '45000');
      assert.equal(params.get('metadata'), null, 'must never send JSON-stringified metadata');
      assert.equal(params.get('metadata[reference]'), 'ord_dossier_ref_01');
      assert.equal(params.get('metadata[buyer_email]'), 'buyer@capewise.test');
      assert.equal(params.get('metadata[erf_number]'), '55443');
      assert.equal(params.get('metadata[suburb]'), 'Claremont');
      assert.equal(params.get('metadata[profile]'), 'TIER_2_FEASIBILITY');
      assert.equal(params.get('metadata[sg26]'), 'C01600010005544300000');
      assert.equal(params.get('metadata[uid]'), 'user_uid_42');
      assert.equal(params.get('line_items[0][price_data][recurring][interval]'), null);
    });

    test('27. Stripe createSession configures subscription mode, recurring monthly ZAR price data, and subscription_data metadata', async () => {
      let capturedBody: URLSearchParams | null = null;
      const provider = new StripePaymentProvider({
        secretKey: 'test_stripe_api_key_unit',
        webhookSecret: testWebhookSecret,
        fetchFn: async (_input, init) => {
          capturedBody = new URLSearchParams(String(init?.body ?? ''));
          return new Response(
            JSON.stringify({
              id: 'cs_test_sub_0001',
              url: 'https://checkout.stripe.com/c/pay/cs_test_sub_0001',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      });

      const stripeGateway = new PaymentGatewayService({
        provider,
        db: mockDb as any,
        secretKey,
      });

      const session = await stripeGateway.createSubscriptionCheckoutSession({
        planId: 'pro',
        tenantId: 'tenant_alpha',
        userId: 'user_admin_1',
        buyerEmail: 'admin@alpha.test',
        returnUrl: 'https://capewise.co.za/app/settings?tab=billing',
        cancelUrl: 'https://capewise.co.za/app/settings?tab=billing',
      });

      assert.equal(session.sessionId, 'cs_test_sub_0001');
      assert.ok(capturedBody);
      const params = capturedBody as URLSearchParams;
      assert.equal(params.get('mode'), 'subscription');
      assert.equal(params.get('line_items[0][price_data][currency]'), 'zar');
      assert.equal(params.get('line_items[0][price_data][unit_amount]'), '29900');
      assert.equal(params.get('line_items[0][price_data][recurring][interval]'), 'month');
      assert.equal(params.get('line_items[0][price_data][recurring][interval_count]'), '1');
      assert.equal(params.get('metadata[tenant_id]'), 'tenant_alpha');
      assert.equal(params.get('metadata[plan_id]'), 'pro');
      assert.equal(params.get('metadata[custom_str1]'), 'tenant_alpha');
      assert.equal(params.get('metadata[custom_str2]'), 'pro');
      assert.equal(params.get('metadata[custom_str3]'), 'subscription');
      assert.equal(params.get('subscription_data[metadata][tenant_id]'), 'tenant_alpha');
      assert.equal(params.get('subscription_data[metadata][plan_id]'), 'pro');
    });

    test('28. Stripe verifyWebhook verifies exact raw UTF-8 Buffer bytes, supports multi-v1 key rotation, and rejects parsed objects', async () => {
      const provider = new StripePaymentProvider({
        secretKey: 'test_stripe_api_key_unit',
        webhookSecret: testWebhookSecret,
      });

      const timestamp = Math.floor(Date.now() / 1000).toString();
      // Deliberately non-canonical JSON formatting so JSON.stringify(JSON.parse(raw)) differs
      const rawJson = '{\n  "id": "evt_raw_bytes_1",\n  "type": "checkout.session.completed",\n  "data": { "object": { "id": "cs_test_raw_1" } }\n}';
      const rawBuf = Buffer.from(rawJson, 'utf8');

      const validSig = crypto
        .createHmac('sha256', testWebhookSecret)
        .update(`${timestamp}.`, 'utf8')
        .update(rawBuf)
        .digest('hex');
      const oldRotatedSig = crypto
        .createHmac('sha256', 'previous_rotated_webhook_signing_key')
        .update(`${timestamp}.`, 'utf8')
        .update(rawBuf)
        .digest('hex');

      // Single valid signature over raw Buffer succeeds
      assert.equal(
        await provider.verifyWebhook({ 'stripe-signature': `t=${timestamp},v1=${validSig}` }, rawBuf),
        true
      );

      // Multi-v1 rotation: matching signature first, stale/old key second
      assert.equal(
        await provider.verifyWebhook(
          { 'stripe-signature': `t=${timestamp},v1=${validSig},v1=${oldRotatedSig}` },
          rawBuf
        ),
        true
      );

      // Multi-v1 rotation: old key first, matching signature second
      assert.equal(
        await provider.verifyWebhook(
          { 'stripe-signature': `t=${timestamp},v1=${oldRotatedSig},v1=${validSig}` },
          rawBuf
        ),
        true
      );

      // Multi-v1 rotation: no matching signature fails
      assert.equal(
        await provider.verifyWebhook(
          { 'stripe-signature': `t=${timestamp},v1=${oldRotatedSig},v1=${'0'.repeat(64)}` },
          rawBuf
        ),
        false
      );

      // Parsed/re-serialized object must be rejected even if signature was valid for raw bytes
      const parsedObj = JSON.parse(rawJson);
      assert.equal(
        await provider.verifyWebhook({ 'stripe-signature': `t=${timestamp},v1=${validSig}` }, parsedObj),
        false
      );

      // Tampered raw bytes (e.g. canonicalized JSON) must fail verification
      const reserializedBuf = Buffer.from(JSON.stringify(parsedObj), 'utf8');
      assert.equal(
        await provider.verifyWebhook({ 'stripe-signature': `t=${timestamp},v1=${validSig}` }, reserializedBuf),
        false
      );
    });

    test('29. Stripe normalizeWebhookEvent maps checkout.session.completed, invoice.paid, and customer.subscription.deleted', () => {
      const provider = new StripePaymentProvider({
        secretKey: 'test_stripe_api_key_unit',
        webhookSecret: testWebhookSecret,
      });

      // 1. Single-parcel dossier checkout.session.completed
      const dossierEvent = provider.normalizeWebhookEvent({
        id: 'evt_dossier_1',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_dossier_norm_1',
            mode: 'payment',
            payment_status: 'paid',
            payment_intent: 'pi_dossier_1',
            amount_total: 45000,
            customer_details: { email: 'buyer@capewise.test' },
            metadata: {
              reference: 'ord_ref_1',
              erf_number: '1029',
              suburb: 'Camps Bay',
              profile: 'TIER_2_FEASIBILITY',
              sg26: 'C01600010000102900000',
              uid: 'uid_buyer_1',
            },
          },
        },
      });
      assert.ok(dossierEvent);
      assert.equal(dossierEvent.provider, 'stripe');
      assert.equal(dossierEvent.kind, 'dossier');
      assert.equal(dossierEvent.status, 'COMPLETE');
      assert.equal(dossierEvent.pspReference, 'pi_dossier_1');
      assert.equal(dossierEvent.sessionId, 'cs_test_dossier_norm_1');
      assert.equal(dossierEvent.amountZar, 450);
      assert.equal(dossierEvent.buyerEmail, 'buyer@capewise.test');
      assert.equal(dossierEvent.erfNumber, '1029');
      assert.equal(dossierEvent.suburb, 'Camps Bay');
      assert.equal(dossierEvent.profile, 'TIER_2_FEASIBILITY');
      assert.equal(dossierEvent.sg26, 'C01600010000102900000');
      assert.equal(dossierEvent.uid, 'uid_buyer_1');

      // 2. Subscription checkout.session.completed
      const subCheckout = provider.normalizeWebhookEvent({
        id: 'evt_sub_checkout_1',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_sub_norm_1',
            mode: 'subscription',
            payment_status: 'paid',
            subscription: 'sub_stripe_001',
            amount_total: 29900,
            customer_email: 'admin@alpha.test',
            metadata: {
              tenant_id: 'tenant_alpha',
              plan_id: 'pro',
              custom_str3: 'subscription',
            },
          },
        },
      });
      assert.ok(subCheckout);
      assert.equal(subCheckout.kind, 'subscription');
      assert.equal(subCheckout.status, 'COMPLETE');
      assert.equal(subCheckout.tenantId, 'tenant_alpha');
      assert.equal(subCheckout.planId, 'pro');
      assert.equal(subCheckout.subscriptionToken, 'sub_stripe_001');
      assert.equal(subCheckout.amountZar, 299);

      // 3. Subscription renewal invoice.paid
      const invoicePaid = provider.normalizeWebhookEvent({
        id: 'evt_inv_paid_1',
        type: 'invoice.paid',
        data: {
          object: {
            id: 'in_stripe_001',
            status: 'paid',
            paid: true,
            amount_paid: 66000,
            customer_email: 'admin@alpha.test',
            subscription: 'sub_stripe_001',
            payment_intent: 'pi_renewal_001',
            subscription_details: {
              metadata: {
                tenant_id: 'tenant_alpha',
                plan_id: 'team',
              },
            },
          },
        },
      });
      assert.ok(invoicePaid);
      assert.equal(invoicePaid.kind, 'subscription');
      assert.equal(invoicePaid.status, 'COMPLETE');
      assert.equal(invoicePaid.gatewayPaymentId, 'pi_renewal_001');
      assert.equal(invoicePaid.tenantId, 'tenant_alpha');
      assert.equal(invoicePaid.planId, 'team');
      assert.equal(invoicePaid.subscriptionToken, 'sub_stripe_001');
      assert.equal(invoicePaid.amountZar, 660);

      // 4. Subscription cancellation customer.subscription.deleted
      const subDeleted = provider.normalizeWebhookEvent({
        id: 'evt_sub_del_1',
        type: 'customer.subscription.deleted',
        data: {
          object: {
            id: 'sub_stripe_001',
            status: 'canceled',
            metadata: {
              tenant_id: 'tenant_alpha',
              plan_id: 'team',
              buyer_email: 'admin@alpha.test',
            },
          },
        },
      });
      assert.ok(subDeleted);
      assert.equal(subDeleted.kind, 'subscription');
      assert.equal(subDeleted.status, 'CANCELLED');
      assert.equal(subDeleted.tenantId, 'tenant_alpha');
      assert.equal(subDeleted.planId, 'team');
      assert.equal(subDeleted.subscriptionToken, 'sub_stripe_001');

      // 5. Unrecognized Stripe event returns null
      assert.equal(
        provider.normalizeWebhookEvent({
          id: 'evt_other_1',
          type: 'customer.created',
          data: { object: { id: 'cus_123' } },
        }),
        null
      );
    });

    test('30. PayFast normalizeWebhookEvent maps flat ITN subscription and dossier payloads', () => {
      const pfProvider = new PayFastPaymentProvider({
        merchantId: '10000100',
        merchantKey: '46f0cd694581a',
        passphrase: 'test_pf_signing_secret',
        isSandbox: true,
      });

      const subItn = pfProvider.normalizeWebhookEvent({
        pf_payment_id: 'pf_pay_777',
        m_payment_id: 'sub_tenant_beta_abc',
        payment_status: 'COMPLETE',
        amount_gross: '299.00',
        email_address: 'owner@beta.test',
        custom_str1: 'tenant_beta',
        custom_str2: 'pro',
        custom_str3: 'subscription',
        subscription_type: '1',
        token: 'pf_sub_ref_999',
      });
      assert.ok(subItn);
      assert.equal(subItn.provider, 'payfast');
      assert.equal(subItn.kind, 'subscription');
      assert.equal(subItn.status, 'COMPLETE');
      assert.equal(subItn.tenantId, 'tenant_beta');
      assert.equal(subItn.planId, 'pro');
      assert.equal(subItn.gatewayPaymentId, 'pf_pay_777');
      assert.equal(subItn.subscriptionToken, 'pf_sub_ref_999');
      assert.equal(subItn.amountZar, 299);

      const dossierItn = pfProvider.normalizeWebhookEvent({
        pf_payment_id: 'pf_pay_888',
        m_payment_id: 'ord_dossier_888',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        email_address: 'buyer@beta.test',
        custom_str1: '55443',
        custom_str2: 'Claremont',
        custom_str3: 'TIER_1_FACTUAL',
        custom_str4: 'C01600010005544300000',
      });
      assert.ok(dossierItn);
      assert.equal(dossierItn.provider, 'payfast');
      assert.equal(dossierItn.kind, 'dossier');
      assert.equal(dossierItn.status, 'COMPLETE');
      assert.equal(dossierItn.pspReference, 'pf_pay_888');
      assert.equal(dossierItn.sessionId, 'pf_ord_dossier_888');
      assert.equal(dossierItn.erfNumber, '55443');
      assert.equal(dossierItn.suburb, 'Claremont');
      assert.equal(dossierItn.profile, 'TIER_1_FACTUAL');
      assert.equal(dossierItn.sg26, 'C01600010005544300000');
      assert.equal(dossierItn.amountZar, 199);
    });
  });
});
