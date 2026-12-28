/**
 * ============================================================
 * FILE: scripts/pbi039.stripe_webhooks.http.test.ts
 * PURPOSE:
 *   End-to-end HTTP regression tests against the actual mounted Express
 *   `server.ts` verifying raw-body capture, multi-v1 Stripe HMAC verification,
 *   fail-closed signature rejection, and provider-agnostic webhook normalization
 *   on both `/api/billing/webhook` and `/api/commercial/webhook/payment`.
 *
 * RUN:
 *   npx tsx --test scripts/pbi039.stripe_webhooks.http.test.ts
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  return address.port;
}

function signPayload(rawBody: string, secret: string, timestamp: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.`, 'utf8')
    .update(Buffer.from(rawBody, 'utf8'))
    .digest('hex');
}

test('mounted server.ts verifies Stripe raw-body multi-v1 signatures on both webhook routes', { timeout: 45000 }, async () => {
  const port = await freePort();
  const stripeWebhookSecret = 'test_stripe_wh_secret_mounted_http';
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
    GCE_METADATA_HOST: '127.0.0.1:1',
    PORT: String(port),
    STRIPE_SECRET_KEY: 'test_stripe_api_key_mounted_http',
    STRIPE_WEBHOOK_SECRET: stripeWebhookSecret,
    PAYMENT_HMAC_SECRET: 'test_payment_hmac_secret_mounted_http',
  };

  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env,
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;

  try {
    let ready = false;
    for (let attempt = 0; attempt < 150; attempt++) {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`server exited before startup: ${child.signalCode || child.exitCode}`);
      }
      try {
        await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) });
        ready = true;
        break;
      } catch {
        await delay(200);
      }
    }
    assert.ok(ready, 'mounted server must become ready');

    const timestamp = Math.floor(Date.now() / 1000).toString();

    // 1. /api/billing/webhook rejects invalid signature with 400
    const badBillingRes = await fetch(`${base}/api/billing/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': `t=${timestamp},v1=${'0'.repeat(64)}`,
      },
      body: JSON.stringify({ id: 'evt_bad_1', type: 'customer.created', data: { object: {} } }),
    });
    assert.equal(badBillingRes.status, 400);

    // 2. /api/billing/webhook accepts non-canonical raw JSON with multi-v1 rotation header
    const rawIgnoredEvent = '{\n  "id": "evt_ignored_raw_1",\n  "type": "customer.created",\n  "data": { "object": { "id": "cus_001" } }\n}';
    const validSig = signPayload(rawIgnoredEvent, stripeWebhookSecret, timestamp);
    const oldSig = signPayload(rawIgnoredEvent, 'previous_secret_for_rotation', timestamp);

    const goodBillingRes = await fetch(`${base}/api/billing/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': `t=${timestamp},v1=${oldSig},v1=${validSig}`,
      },
      body: rawIgnoredEvent,
    });
    assert.equal(goodBillingRes.status, 200);
    const goodBillingJson = (await goodBillingRes.json()) as { received: boolean; ignored: boolean };
    assert.equal(goodBillingJson.received, true);
    assert.equal(goodBillingJson.ignored, true);

    // 3. /api/billing/webhook fails closed when Stripe receives urlencoded body (no raw JSON bytes)
    const formBillingRes = await fetch(`${base}/api/billing/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'stripe-signature': `t=${timestamp},v1=${validSig}`,
      },
      body: 'payment_status=COMPLETE&m_payment_id=ord_fake',
    });
    assert.equal(formBillingRes.status, 400);

    // 4. /api/commercial/webhook/payment rejects invalid signature with 401
    const badCommercialRes = await fetch(`${base}/api/commercial/webhook/payment`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': `t=${timestamp},v1=${'f'.repeat(64)}`,
      },
      body: JSON.stringify({
        id: 'evt_comm_bad_1',
        type: 'checkout.session.completed',
        data: { object: { id: 'cs_test_bad', payment_status: 'paid' } },
      }),
    });
    assert.equal(badCommercialRes.status, 401);

    // 5. /api/commercial/webhook/payment verifies raw bytes (multi-v1) and normalizes Stripe envelope
    //    Using payment_status=unpaid returns 400 PAYMENT_NOT_COMPLETE (proving signature passed & normalizer ran)
    const rawUnpaidCheckout = '{\n  "id": "evt_comm_unpaid_1",\n  "type": "checkout.session.completed",\n  "data": {\n    "object": {\n      "id": "cs_test_unpaid_1",\n      "mode": "payment",\n      "payment_status": "unpaid",\n      "amount_total": 19900,\n      "metadata": { "erf_number": "1029", "suburb": "Camps Bay", "profile": "TIER_1_FACTUAL" }\n    }\n  }\n}';
    const unpaidSig = signPayload(rawUnpaidCheckout, stripeWebhookSecret, timestamp);
    const unpaidOldSig = signPayload(rawUnpaidCheckout, 'previous_secret_for_rotation', timestamp);

    const commercialRes = await fetch(`${base}/api/commercial/webhook/payment`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'stripe-signature': `t=${timestamp},v1=${unpaidOldSig},v1=${unpaidSig}`,
      },
      body: rawUnpaidCheckout,
    });
    assert.equal(commercialRes.status, 400);
    const commercialJson = (await commercialRes.json()) as { code?: string };
    assert.equal(commercialJson.code, 'PAYMENT_NOT_COMPLETE');
  } finally {
    child.kill('SIGTERM');
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    }
  }
});
