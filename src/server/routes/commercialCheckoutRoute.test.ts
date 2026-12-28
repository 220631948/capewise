/**
 * ============================================================
 * FILE: src/server/routes/commercialCheckoutRoute.test.ts
 * PURPOSE:
 *   Live Express route contract tests against `server.ts` verifying:
 *   - `POST /api/commercial/checkout/snapshot` enforces required checkout
 *     fields and fails closed with HTTP 400 `MISSING_CHECKOUT_FIELDS` when
 *     `buyerEmail` is empty/omitted or other required fields are missing
 *   - `POST /api/workspace/auto-provision` enforces `requireAuth()` on the
 *     live Express mount and rejects unauthenticated calls with HTTP 401
 *
 * RESPONSIBILITIES:
 *   - Boot `server.ts` in isolated offline subprocess mode (no live Firebase
 *     credentials or external network calls)
 *   - Verify 400 `MISSING_CHECKOUT_FIELDS` on empty/missing `buyerEmail`
 *   - Verify 401 on unauthenticated `POST /api/workspace/auto-provision`
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe Express route test (`npm run test:discover`).
 *   Replaces the server.ts regex checks formerly in
 *   `scripts/commercial-checkout-buyer-email.static.test.ts` and
 *   `scripts/workspace-onboarding-flow.static.test.ts`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to bind ephemeral port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

test(
  'live server.ts enforces 400 MISSING_CHECKOUT_FIELDS on commercial checkout and 401 requireAuth on auto-provision',
  { timeout: 45000 },
  async () => {
    const port = await freePort();
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
      GCE_METADATA_HOST: '127.0.0.1:1',
      PORT: String(port),
      PAYFAST_MERCHANT_ID: '10000100',
      PAYFAST_MERCHANT_KEY: 'test-merchant-key',
      PAYFAST_PASSPHRASE: 'test-signing-phrase',
      PAYFAST_SANDBOX: 'true',
      PAYMENT_HMAC_SECRET: 'test-hmac-secret',
    };

    const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env,
      stdio: 'ignore',
    });
    const base = `http://127.0.0.1:${port}`;

    try {
      let ready = false;
      for (let attempt = 0; attempt < 150; attempt += 1) {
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
      assert.ok(ready, 'local server.ts must start');

      // 1. Empty string buyerEmail must fail closed with 400 MISSING_CHECKOUT_FIELDS
      const emptyEmailRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_1_FACTUAL',
          erfNumber: '1029',
          suburb: 'Camps Bay',
          buyerEmail: '',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel',
        }),
      });
      assert.equal(emptyEmailRes.status, 400);
      const emptyEmailBody = (await emptyEmailRes.json()) as { code?: string };
      assert.equal(emptyEmailBody.code, 'MISSING_CHECKOUT_FIELDS');

      // 2. Omitted buyerEmail must fail closed with 400 MISSING_CHECKOUT_FIELDS
      const missingEmailRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_1_FACTUAL',
          erfNumber: '1029',
          suburb: 'Camps Bay',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel',
        }),
      });
      assert.equal(missingEmailRes.status, 400);
      const missingEmailBody = (await missingEmailRes.json()) as { code?: string };
      assert.equal(missingEmailBody.code, 'MISSING_CHECKOUT_FIELDS');

      // 3. Missing erfNumber must also fail closed with 400 MISSING_CHECKOUT_FIELDS
      const missingErfRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_1_FACTUAL',
          suburb: 'Camps Bay',
          buyerEmail: 'buyer@capewise.test',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel',
        }),
      });
      assert.equal(missingErfRes.status, 400);
      const missingErfBody = (await missingErfRes.json()) as { code?: string };
      assert.equal(missingErfBody.code, 'MISSING_CHECKOUT_FIELDS');

      // 4. Unauthenticated POST /api/workspace/auto-provision must be rejected by requireAuth() with 401
      const unauthProvisionRes = await fetch(`${base}/api/workspace/auto-provision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      assert.equal(
        unauthProvisionRes.status,
        401,
        'POST /api/workspace/auto-provision must require authentication via requireAuth()',
      );
    } finally {
      child.kill('SIGTERM');
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
      }
    }
  },
);
