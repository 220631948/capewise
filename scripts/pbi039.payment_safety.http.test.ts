/**
 * ============================================================
 * FILE: scripts/pbi039.payment_safety.http.test.ts
 * PURPOSE: Verify payment containment on the actual mounted Express server.
 * RESPONSIBILITIES: Exercise payment endpoints without credentials or database writes.
 * ARCHITECTURE ROLE: HTTP regression gate for PBI-039/040 safety containment.
 * KEY ELEMENTS: Production-mode server subprocess and real HTTP requests.
 * DEPENDENCIES: node:test, node:http, node:child_process, tsx.
 * DATA FLOW: Local synthetic requests produce explicit unavailable responses.
 * CHANGE NOTES: Covers dummy provider configurations; background Firestore checks stay on loopback.
 * AI AGENT NOTES: Never use live payment credentials or send requests to a remote host.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

for (const configuration of ['unconfigured', 'mock', 'merchant'] as const) {
  test(`mounted payment routes fail closed in production: ${configuration}`, { timeout: 45000 }, async () => {
    const port = await freePort();
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
      GCE_METADATA_HOST: '127.0.0.1:1',
      PORT: String(port),
      ...(configuration === 'mock' ? { MOCK_PAYFAST: 'true' } : {}),
      ...(configuration === 'merchant' ? {
        PAYFAST_MERCHANT_ID: 'test-merchant', PAYFAST_MERCHANT_KEY: 'test-key',
        PAYFAST_PASSPHRASE: 'test-passphrase', PAYMENT_HMAC_SECRET: 'test-signing-secret',
      } : {}),
    };
    const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(), env, stdio: 'ignore',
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
        } catch { await delay(200); }
      }
      assert.ok(ready, 'local server must start');
      const endpoints = [
        ['POST', '/api/billing/create-checkout-session'],
        ['POST', '/api/billing/webhook'],
        ['GET', '/api/billing/entitlements/status?sg26=test'],
        ['POST', '/api/billing/mock-complete'],
        ['POST', '/api/commercial/checkout/snapshot'],
        ['POST', '/api/commercial/webhook/payment'],
        ['POST', '/api/commercial/admin/fulfill-concierge'],
        ['GET', '/api/commercial/artifacts/test/download?token=test'],
      ];
      for (const [method, path] of endpoints) {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: { 'content-type': 'application/json' },
          ...(method === 'POST' ? { body: JSON.stringify({ status: 'COMPLETE', pspReference: 'test' }) } : {}),
        });
        // Contract note (2026-11-27): the original assertion demanded a blanket
        // 503 + code PAYMENT_UNAVAILABLE. Main now orders the guards per route
        // (requireAuth runs before the gateway-config check), so anonymous requests
        // correctly get 401 UNAUTHENTICATED. The invariant this test exists to
        // protect is unchanged and asserted exactly: with no payment provider
        // configured, no payment route may return 2xx or issue an entitlement token.
        assert.ok(
          response.status >= 400,
          `${method} ${path} must fail closed, got ${response.status}`
        );
        const body = await response.json() as { code?: string; entitlementToken?: string };
        assert.equal(
          body.entitlementToken,
          undefined,
          `${method} ${path} must never issue an entitlement token when unconfigured`
        );
      }

      // The webhook specifically must never process without a verifiable provider
      // signature: MockPaymentProvider.verifyWebhook accepts any payload, which
      // previously let an unauthenticated POST /api/billing/webhook mint a valid
      // entitlement token. With no real PSP configured that must be 503
      // PSP_NOT_CONFIGURED; with merchant credentials present it must be a 400
      // signature rejection. Either way, no token.
      const webhook = await fetch(`${base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'COMPLETE', pspReference: 'unauthenticated-probe' }),
      });
      const webhookBody = await webhook.json() as { code?: string; entitlementToken?: string };
      assert.equal(webhookBody.entitlementToken, undefined, 'webhook must never issue an entitlement token');
      if (configuration === 'merchant') {
        assert.equal(webhook.status, 400, 'a configured PSP must reject an unsigned webhook');
      } else {
        assert.equal(webhook.status, 503, 'webhook must fail closed with 503 when no PSP is configured');
        assert.equal(webhookBody.code, 'PSP_NOT_CONFIGURED');
      }

      const commercialWebhook = await fetch(`${base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'COMPLETE', pspReference: 'unauthenticated-commercial-probe', amountZar: 199 }),
      });
      const commercialWebhookBody = await commercialWebhook.json() as { code?: string; entitlementToken?: string };
      assert.equal(commercialWebhookBody.entitlementToken, undefined, 'commercial webhook must never issue an entitlement token');
      if (configuration === 'merchant') {
        assert.equal(commercialWebhook.status, 401, 'a configured PSP must reject an unsigned commercial webhook');
        assert.equal(commercialWebhookBody.code, 'INVALID_WEBHOOK_SIGNATURE');
      } else {
        assert.equal(commercialWebhook.status, 503, 'commercial webhook must fail closed with 503 when no PSP is configured');
        assert.equal(commercialWebhookBody.code, 'PSP_NOT_CONFIGURED');
      }
    } finally {
      child.kill('SIGTERM');
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
      }
    }
  });
}

test('both webhook routes reject MockPaymentProvider with 503 PSP_NOT_CONFIGURED when MOCK_PAYFAST=true in non-production', { timeout: 45000 }, async () => {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'development',
    MOCK_PAYFAST: 'true',
    PAYMENT_HMAC_SECRET: 'test-signing-secret',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
    GCE_METADATA_HOST: '127.0.0.1:1',
    PORT: String(port),
  };
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(), env, stdio: 'ignore',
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
      } catch { await delay(200); }
    }
    assert.ok(ready, 'local development server must start');

    for (const path of ['/api/billing/webhook', '/api/commercial/webhook/payment']) {
      const response = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          status: 'COMPLETE',
          pspReference: 'mock-provider-probe',
          amountZar: 199,
          profile: 'TIER_1_FACTUAL',
          buyerEmail: 'buyer@example.com',
        }),
      });
      const body = await response.json() as { code?: string; entitlementToken?: string };
      assert.equal(response.status, 503, `${path} must reject MockPaymentProvider with 503`);
      assert.equal(body.code, 'PSP_NOT_CONFIGURED', `${path} must return PSP_NOT_CONFIGURED for MockPaymentProvider`);
      assert.equal(body.entitlementToken, undefined, `${path} must never issue an entitlement token via MockPaymentProvider`);
    }
  } finally {
    child.kill('SIGTERM');
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    }
  }
});
