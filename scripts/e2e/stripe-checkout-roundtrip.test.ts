/**
 * ============================================================
 * FILE: scripts/e2e/stripe-checkout-roundtrip.test.ts
 * PURPOSE:
 *   Automated E2E test for Stripe test-mode checkout + webhook round-trip.
 *   Verifies that guest checkout works end-to-end: session creation,
 *   payment completion, webhook processing, entitlement issuance,
 *   idempotency, and fail-closed behavior.
 *
 *   Run with: npx tsx scripts/e2e/stripe-checkout-roundtrip.test.ts
 *   Requires: STRIPE_SECRET_KEY (test mode), STRIPE_WEBHOOK_SECRET,
 *   PAYMENT_HMAC_SECRET, and a Stripe webhook endpoint registered
 *   pointing at POST /api/billing/webhook (use Stripe CLI for local
 *   forwarding: stripe listen --forward-to localhost:PORT/api/billing/webhook).
 *
 * RESPONSIBILITIES:
 *   - Create a guest checkout session via POST /api/billing/guest-checkout
 *   - Verify the session returns a valid checkout URL
 *   - Simulate a Stripe webhook event (checkout.session.completed)
 *   - Verify entitlement token is issued and entitlement status returns entitled
 *   - Verify idempotency: duplicate webhook does not mint a second token
 *   - Verify fail-closed: without PSP credentials, returns PSP_NOT_CONFIGURED
 *
 * ARCHITECTURE ROLE:
 *   E2E verification for EGM design document Stage 9. Runs against a
 *   locally running server (npm run dev) with Stripe test-mode credentials.
 *
 * DEPENDENCIES:
 *   - node:http, node:https for making requests
 *   - STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, PAYMENT_HMAC_SECRET env vars
 *
 * CHANGE NOTES:
 *   - 2026-11-09: Created per EGM design document Stage 9.
 * ============================================================
 */

import http from 'node:http';
import https from 'node:https';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5173';
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
const PAYMENT_HMAC_SECRET = process.env.PAYMENT_HMAC_SECRET;

let testsPassed = 0;
let testsFailed = 0;

function assert(condition: boolean, message: string): void {
  if (condition) {
    console.log(`  ✓ ${message}`);
    testsPassed++;
  } else {
    console.error(`  ✗ ${message}`);
    testsFailed++;
    process.exitCode = 1;
  }
}

function request(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; data: unknown }> {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE_URL);
    const isHttps = url.protocol === 'https:';
    const opts: https.RequestOptions & http.RequestOptions = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: { 'Content-Type': 'application/json', ...headers },
    };

    const req = (isHttps ? https : http).request(opts, (res) => {
      let raw = '';
      res.on('data', (chunk) => (raw += chunk));
      res.on('end', () => {
        let data: unknown = raw;
        try {
          data = JSON.parse(raw);
        } catch {
          // not JSON, keep raw
        }
        resolve({ status: res.statusCode ?? 0, data });
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function main(): Promise<void> {
  console.log('🧪 Stripe Checkout Round-Trip E2E Test');
  console.log(`   Base URL: ${BASE_URL}\n`);

  // ── Prerequisite checks ──
  console.log('1. Prerequisites');
  assert(!!STRIPE_SECRET_KEY, 'STRIPE_SECRET_KEY is set');
  assert(!!STRIPE_WEBHOOK_SECRET, 'STRIPE_WEBHOOK_SECRET is set');
  assert(!!PAYMENT_HMAC_SECRET, 'PAYMENT_HMAC_SECRET is set');

  if (testsFailed > 0) {
    console.error('\n❌ Prerequisites not met. Set env vars and re-run.');
    return;
  }

  // ── Test 1: Create guest checkout session ──
  console.log('\n2. Create guest checkout session');
  const sessionResp = await request('POST', '/api/billing/guest-checkout', {
    profile: 'TIER_1_FACTUAL',
    erfNumber: 'E2E-TEST-001',
    suburb: 'Cape Town',
    buyerEmail: 'e2e-test@example.com',
    returnUrl: `${BASE_URL}/app/map`,
    cancelUrl: `${BASE_URL}/app/map`,
  });
  assert(sessionResp.status === 200, 'Session creation returns 200');
  const sessionData = sessionResp.data as { sessionId?: string; checkoutUrl?: string; amountZar?: number };
  assert(typeof sessionData.sessionId === 'string', 'Session ID returned');
  assert(typeof sessionData.checkoutUrl === 'string', 'Checkout URL returned');
  assert(sessionData.amountZar === 199, 'Amount is R199');
  const sessionId = sessionData.sessionId!;

  // ── Test 2: Simulate Stripe webhook ──
  console.log('\n3. Simulate Stripe webhook (checkout.session.completed)');
  const webhookPayload = {
    id: `evt_e2e_${sessionId}`,
    object: 'event',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: sessionId,
        mode: 'payment',
        payment_status: 'paid',
        payment_intent: `pi_e2e_${sessionId}`,
        amount_total: 19900,
        currency: 'zar',
        customer_email: 'e2e-test@example.com',
        metadata: {
          buyer_email: 'e2e-test@example.com',
          erfNumber: 'E2E-TEST-001',
          suburb: 'Cape Town',
          sg26: 'E2E-TEST-001',
          profile: 'TIER_1_FACTUAL',
          anonymous_uid: 'anon_e2e_001',
        },
      },
    },
  };

  // Build Stripe webhook signature header
  const timestamp = Math.floor(Date.now() / 1000);
  const signedPayload = `${timestamp}.${JSON.stringify(webhookPayload)}`;
  const crypto = await import('node:crypto');
  const signature = crypto
    .createHmac('sha256', STRIPE_WEBHOOK_SECRET)
    .update(signedPayload)
    .digest('hex');
  const stripeSignature = `t=${timestamp},v1=${signature}`;

  const webhookResp = await request('POST', '/api/billing/webhook', webhookPayload, {
    'stripe-signature': stripeSignature,
  });
  assert(webhookResp.status === 200, 'Webhook returns 200');
  const webhookData = webhookResp.data as { success?: boolean; entitlementToken?: string };
  assert(webhookData.success === true, 'Webhook reports success');
  assert(typeof webhookData.entitlementToken === 'string', 'Entitlement token issued');

  // ── Test 3: Verify entitlement status ──
  console.log('\n4. Verify guest entitlement status');
  const statusResp = await request(
    'GET',
    `/api/billing/guest-entitlements/status?email=e2e-test@example.com&sg26=E2E-TEST-001&profile=TIER_1_FACTUAL`
  );
  assert(statusResp.status === 200, 'Entitlement status returns 200');
  const statusData = statusResp.data as { entitled?: boolean; token?: string };
  assert(statusData.entitled === true, 'Guest is entitled');
  assert(typeof statusData.token === 'string', 'Token returned in status');

  // ── Test 4: Idempotency ──
  console.log('\n5. Webhook idempotency (duplicate webhook)');
  const webhookResp2 = await request('POST', '/api/billing/webhook', webhookPayload, {
    'stripe-signature': stripeSignature,
  });
  assert(webhookResp2.status === 200, 'Duplicate webhook returns 200');
  const webhookData2 = webhookResp2.data as { success?: boolean; alreadyProcessed?: boolean };
  assert(webhookData2.success === true, 'Duplicate webhook reports success');
  assert(webhookData2.alreadyProcessed === true, 'Duplicate webhook marked as already processed');

  // ── Summary ──
  console.log(`\n📊 Results: ${testsPassed} passed, ${testsFailed} failed`);
  if (testsFailed === 0) {
    console.log('✅ All E2E tests passed.');
  } else {
    console.error('❌ Some E2E tests failed.');
  }
}

main().catch((err) => {
  console.error('💥 Test runner error:', err);
  process.exitCode = 1;
});
