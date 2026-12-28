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
  UpgradeReservationActiveError,
  UPGRADE_RESERVATION_TTL_MS,
  buildPaymentGatewayService,
  doesEntitlementTokenMatchRequest,
  doesProfileCover,
  isValidOrderLookupToken,
  resolvePaymentProvider,
  type CreateCheckoutParams,
  type IPaymentProvider,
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

  test('3. Upgrade Checkout: calculates R251 delta strictly from leased Tier 1 order and ignores client overrides', async () => {
    const sg26 = 'C016000000005544300000';
    const buyerEmail = 'upgrade_buyer@example.com';

    // Without a PAID Tier 1 order in Firestore, client-supplied priorPaidAmountZar must be ignored (R450)
    const spoofedSession = await gateway.createCheckoutSession({
      profile: 'TIER_2_FEASIBILITY',
      upgradeFromOrderId: 'ord_fake_123',
      priorPaidAmountZar: 199,
      erfNumber: '55443',
      suburb: 'Claremont',
      sg26,
      buyerEmail,
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    });
    assert.equal(spoofedSession.amountZar, 450);
    assert.equal(spoofedSession.isUpgrade, false);

    // Seed a real PAID TIER_1_FACTUAL order for this parcel & buyer
    mockDbState['commercial_transactions/ord_tier1_prior_123'] = {
      pspReference: 'ord_tier1_prior_123',
      sessionId: 'sess_tier1_prior_123',
      amountZar: 199,
      buyerEmail,
      uid: null,
      sg26,
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
      status: 'PAID',
      upgradedToOrderId: null,
      reservedByReference: null,
      reservedCheckoutUrl: null,
      reservedSessionId: null,
      reservationExpiresAt: null,
    };

    const session = await gateway.createCheckoutSession({
      profile: 'TIER_2_FEASIBILITY',
      erfNumber: '55443',
      suburb: 'Claremont',
      sg26,
      buyerEmail,
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    });

    assert.equal(session.amountZar, 251); // 450 - 199 = 251
    assert.equal(session.isUpgrade, true);
    assert.equal(session.upgradeFromOrderId, 'ord_tier1_prior_123');
    assert.ok(session.reservationExpiresAt);

    // Verify lease fields were written onto the Tier 1 document
    const leasedDoc = mockDbState['commercial_transactions/ord_tier1_prior_123'];
    assert.equal(leasedDoc.reservedByReference, session.pspReference);
    assert.equal(leasedDoc.reservedCheckoutUrl, session.checkoutUrl);
    assert.equal(leasedDoc.reservationExpiresAt, session.reservationExpiresAt);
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

  describe('Tier 1 Upgrade Credit Timed Leases', () => {
    function createSerializedMockDb() {
      const store: Record<string, any> = {};
      let txChain = Promise.resolve();

      const createQueryFn = (colName: string, filters: Array<[string, string, any]> = []) => ({
        where: (field: string, op: string, val: any) =>
          createQueryFn(colName, [...filters, [field, op, val]]),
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
              data: () => (store[`${colName}/${docId}`] ? { ...store[`${colName}/${docId}`] } : undefined),
            }),
            set: async (data: any) => {
              store[`${colName}/${docId}`] = { ...data };
            },
            update: async (patch: any) => {
              store[`${colName}/${docId}`] = { ...store[`${colName}/${docId}`], ...patch };
            },
          }),
          where: (field: string, op: string, val: any) => createQueryFn(colName, [[field, op, val]]),
        }),
        runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
          const prev = txChain;
          let release!: () => void;
          txChain = new Promise<void>((r) => {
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

    test('26. Concurrent checkout calls produce only one active R251 provider session', async () => {
      const db = createSerializedMockDb();
      let nowMs = Date.parse('2026-12-28T10:00:00.000Z');
      let providerCalls = 0;

      const slowProvider: IPaymentProvider = {
        name: 'mock',
        async createSession(params) {
          providerCalls += 1;
          await new Promise((r) => setTimeout(r, 25));
          return {
            sessionId: `sess_concurrent_${providerCalls}`,
            checkoutUrl: `${params.returnUrl}?ref=${params.reference}&call=${providerCalls}`,
          };
        },
        async verifyWebhook() {
          return true;
        },
      };

      const svc = new PaymentGatewayService({
        provider: slowProvider,
        db: db as any,
        secretKey,
        now: () => nowMs,
      });

      const sg26 = 'C016000000001111000000';
      await svc.processWebhookPayment({
        pspReference: 'ord_t1_concurrent',
        sessionId: 'sess_t1_concurrent',
        amountZar: 199,
        status: 'COMPLETE',
        buyerEmail: 'parallel@example.com',
        uid: 'uid_parallel',
        sg26,
        erfNumber: '1111',
        suburb: 'Sea Point',
        profile: 'TIER_1_FACTUAL',
      });

      const reqParams: CreateCheckoutParams = {
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '1111',
        suburb: 'Sea Point',
        sg26,
        uid: 'uid_parallel',
        buyerEmail: 'parallel@example.com',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      };

      // Two parallel calls while provider is mid-flight
      const [r1, r2] = await Promise.allSettled([
        svc.createCheckoutSession(reqParams),
        svc.createCheckoutSession(reqParams),
      ]);

      assert.equal(providerCalls, 1, 'Provider must only be invoked once for parallel upgrade calls');
      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
      const rejected = [r1, r2].filter((r) => r.status === 'rejected');
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      assert.ok((rejected[0] as PromiseRejectedResult).reason instanceof UpgradeReservationActiveError);

      const activeSession = (fulfilled[0] as PromiseFulfilledResult<any>).value;
      assert.equal(activeSession.amountZar, 251);

      // Once checkoutUrl is persisted, a subsequent call reuses the existing pending session
      const reused = await svc.createCheckoutSession(reqParams);
      assert.equal(providerCalls, 1, 'Reusing active pending session must not call provider again');
      assert.equal(reused.reusedExistingSession, true);
      assert.equal(reused.checkoutUrl, activeSession.checkoutUrl);
      assert.equal(reused.pspReference, activeSession.pspReference);
      assert.equal(reused.amountZar, 251);

      // Advancing past 30-minute TTL expires the lease lazily and allows a fresh session
      nowMs += UPGRADE_RESERVATION_TTL_MS + 1000;
      const renewed = await svc.createCheckoutSession(reqParams);
      assert.equal(providerCalls, 2);
      assert.equal(renewed.reusedExistingSession, false);
      assert.equal(renewed.amountZar, 251);
      assert.notEqual(renewed.pspReference, activeSession.pspReference);
    });

    test('27. Provider failure releases lease immediately via compensating update', async () => {
      const db = createSerializedMockDb();
      let shouldFail = true;
      const flakyProvider: IPaymentProvider = {
        name: 'mock',
        async createSession(params) {
          if (shouldFail) {
            throw new Error('PSP_UPSTREAM_TIMEOUT');
          }
          return {
            sessionId: 'sess_recovered',
            checkoutUrl: `${params.returnUrl}?ref=${params.reference}`,
          };
        },
        async verifyWebhook() {
          return true;
        },
      };

      const svc = new PaymentGatewayService({
        provider: flakyProvider,
        db: db as any,
        secretKey,
      });

      const sg26 = 'C016000000002222000000';
      await svc.processWebhookPayment({
        pspReference: 'ord_t1_flaky',
        sessionId: 'sess_t1_flaky',
        amountZar: 199,
        status: 'COMPLETE',
        buyerEmail: 'flaky@example.com',
        sg26,
        erfNumber: '2222',
        suburb: 'Claremont',
        profile: 'TIER_1_FACTUAL',
      });

      await assert.rejects(
        () =>
          svc.createCheckoutSession({
            profile: 'TIER_2_FEASIBILITY',
            erfNumber: '2222',
            suburb: 'Claremont',
            sg26,
            buyerEmail: 'flaky@example.com',
            returnUrl: 'https://capewise.co.za/commercial/success',
            cancelUrl: 'https://capewise.co.za/commercial/cancel',
          }),
        /PSP_UPSTREAM_TIMEOUT/
      );

      // Lease must be cleared immediately after provider error
      const tier1Doc = db.store['commercial_transactions/ord_t1_flaky'];
      assert.equal(tier1Doc.reservedByReference, null);
      assert.equal(tier1Doc.reservedCheckoutUrl, null);
      assert.equal(tier1Doc.reservationExpiresAt, null);

      // Retry succeeds immediately with R251
      shouldFail = false;
      const retried = await svc.createCheckoutSession({
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '2222',
        suburb: 'Claremont',
        sg26,
        buyerEmail: 'flaky@example.com',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      });
      assert.equal(retried.amountZar, 251);
      assert.equal(retried.isUpgrade, true);
    });

    test('28. Cancel releases lease, webhook settles slightly after expiry, and prevents double consumption', async () => {
      const db = createSerializedMockDb();
      let nowMs = Date.parse('2026-12-28T12:00:00.000Z');
      const svc = new PaymentGatewayService({
        provider: new MockPaymentProvider(),
        db: db as any,
        secretKey,
        now: () => nowMs,
      });

      const sg26 = 'C016000000003333000000';
      await svc.processWebhookPayment({
        pspReference: 'ord_t1_settle',
        sessionId: 'sess_t1_settle',
        amountZar: 199,
        status: 'COMPLETE',
        buyerEmail: 'settle@example.com',
        sg26,
        erfNumber: '3333',
        suburb: 'Gardens',
        profile: 'TIER_1_FACTUAL',
      });

      // Reserve then cancel
      const first = await svc.createCheckoutSession({
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '3333',
        suburb: 'Gardens',
        sg26,
        buyerEmail: 'settle@example.com',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      });
      assert.equal(first.amountZar, 251);

      const released = await svc.releaseUpgradeReservation({ reference: first.pspReference! });
      assert.equal(released.released, true);
      assert.equal(db.store['commercial_transactions/ord_t1_settle'].reservedByReference, null);

      // Reserve a second session
      const second = await svc.createCheckoutSession({
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '3333',
        suburb: 'Gardens',
        sg26,
        buyerEmail: 'settle@example.com',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      });
      assert.equal(second.amountZar, 251);
      assert.notEqual(second.pspReference, first.pspReference);

      // Mismatched amount (R100) must fail closed without consuming lease
      const badAmount = await svc.processWebhookPayment({
        pspReference: second.pspReference!,
        sessionId: second.sessionId,
        amountZar: 100,
        status: 'COMPLETE',
        buyerEmail: 'settle@example.com',
        sg26,
        erfNumber: '3333',
        suburb: 'Gardens',
        profile: 'TIER_2_FEASIBILITY',
      });
      assert.equal(badAmount.success, false);
      assert.equal(badAmount.message, 'UPGRADE_AMOUNT_MISMATCH');
      assert.equal(db.store['commercial_transactions/ord_t1_settle'].upgradedToOrderId, null);

      // Advance slightly past 30-minute lease expiry — webhook must STILL succeed when upgradedToOrderId is null and ref matches
      nowMs += UPGRADE_RESERVATION_TTL_MS + 60_000;
      const settled = await svc.processWebhookPayment({
        pspReference: second.pspReference!,
        sessionId: second.sessionId,
        amountZar: 251,
        status: 'COMPLETE',
        buyerEmail: 'settle@example.com',
        sg26,
        erfNumber: '3333',
        suburb: 'Gardens',
        profile: 'TIER_2_FEASIBILITY',
      });
      assert.equal(settled.success, true);
      assert.ok(settled.entitlementToken);

      const consumedTier1 = db.store['commercial_transactions/ord_t1_settle'];
      assert.equal(consumedTier1.upgradedToOrderId, second.pspReference);
      assert.equal(consumedTier1.reservedByReference, null);
      assert.equal(consumedTier1.reservedCheckoutUrl, null);
      assert.equal(consumedTier1.reservationExpiresAt, null);

      // Future checkout must NOT claim the already-consumed Tier 1 credit (must charge R450)
      const nextSession = await svc.createCheckoutSession({
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '3333',
        suburb: 'Gardens',
        sg26,
        buyerEmail: 'settle@example.com',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      });
      assert.equal(nextSession.amountZar, 450);
      assert.equal(nextSession.isUpgrade, false);
    });
  });
});
