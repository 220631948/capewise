/**
 * ============================================================
 * FILE: src/server/commercial/coctClearanceGuard.test.ts
 * PURPOSE:
 *   Verify fail-closed City of Cape Town commercial clearance enforcement
 *   both at the middleware unit level and against the live mounted Express
 *   server in server.ts.
 *
 * RESPONSIBILITIES:
 *   - Assert COCT_COMMERCIAL_CLEARANCE_APPROVED is false and middleware returns
 *     HTTP 403 with code COCT_CLEARANCE_PENDING without invoking next()
 *   - Assert live mounted commercial routes (lookup/erf, checkout/snapshot,
 *     webhook/payment, admin/fulfill-concierge) all return HTTP 403 with
 *     code COCT_CLEARANCE_PENDING while clearance is false
 *   - Assert order status lookups (/api/commercial/orders/:reference/status)
 *     are not blocked by COCT_CLEARANCE_PENDING
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/server/commercial/coctClearanceGuard.ts and
 *   commercial route guards in server.ts.
 *
 * KEY ELEMENTS:
 *   - Unit assertions on requireCoctCommercialClearance / assertCoctCommercialClearance
 *   - Live Express subprocess HTTP assertions across commercial endpoints
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:net, node:timers/promises
 *   - ./coctClearanceGuard
 *   - ../../config/complianceFlags
 *
 * DATA FLOW:
 *   Input:  Synthetic Express req/res mocks and local loopback HTTP requests
 *   Output: TAP test assertions verifying fail-closed HTTP 403 responses
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside fail-closed CoCT clearance guard rollout.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../../config/complianceFlags.ts';
import {
  COCT_CLEARANCE_PENDING_CODE,
  assertCoctCommercialClearance,
  isCoctCommercialClearanceApproved,
  requireCoctCommercialClearance,
} from './coctClearanceGuard.ts';

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

test('requireCoctCommercialClearance fails closed with HTTP 403 COCT_CLEARANCE_PENDING when flag is false', () => {
  assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
  assert.strictEqual(isCoctCommercialClearanceApproved(), false);

  let statusCode = 0;
  let jsonBody: Record<string, unknown> | null = null;
  let nextCalled = false;

  const mockRes = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      jsonBody = body;
      return this;
    },
  };

  requireCoctCommercialClearance({} as never, mockRes as never, () => {
    nextCalled = true;
  });

  assert.strictEqual(nextCalled, false, 'next() must not be called when clearance is false');
  assert.strictEqual(statusCode, 403);
  assert.ok(jsonBody);
  assert.strictEqual((jsonBody as Record<string, unknown>).code, COCT_CLEARANCE_PENDING_CODE);
  assert.throws(() => assertCoctCommercialClearance(), /COCT_CLEARANCE_PENDING/);
});

test(
  'mounted commercial routes return HTTP 403 COCT_CLEARANCE_PENDING while order status remains readable',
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
      assert.ok(ready, 'local server must start');

      const blockedRequests: Array<{ method: string; path: string; body?: Record<string, unknown> }> = [
        { method: 'GET', path: '/api/commercial/lookup/erf?erfNumber=1029' },
        {
          method: 'POST',
          path: '/api/commercial/checkout/snapshot',
          body: {
            profile: 'TIER_1_FACTUAL',
            erfNumber: '1234',
            suburb: 'Camps Bay',
            buyerEmail: 'buyer@capewise.co.za',
            returnUrl: 'https://capewise.co.za/commercial/success',
            cancelUrl: 'https://capewise.co.za/commercial/cancel',
          },
        },
        {
          method: 'POST',
          path: '/api/commercial/webhook/payment',
          body: { payment_status: 'COMPLETE', pf_payment_id: 'pf_123', custom_str1: '1234' },
        },
        {
          method: 'POST',
          path: '/api/commercial/admin/fulfill-concierge',
          body: {
            buyerEmail: 'buyer@capewise.co.za',
            erfNumber: '1234',
            suburb: 'Camps Bay',
            profile: 'TIER_1_FACTUAL',
            reason: 'EFT',
          },
        },
      ];

      for (const req of blockedRequests) {
        const res = await fetch(`${base}${req.path}`, {
          method: req.method,
          headers: req.body ? { 'Content-Type': 'application/json' } : undefined,
          body: req.body ? JSON.stringify(req.body) : undefined,
        });
        assert.strictEqual(
          res.status,
          403,
          `${req.method} ${req.path} must return HTTP 403 while clearance is pending`,
        );
        assert.ok(
          res.headers.get('x-ratelimit-limit'),
          `${req.method} ${req.path} must be rate-limited (x-ratelimit-limit header present)`,
        );
        const payload = (await res.json()) as { code?: string };
        assert.strictEqual(
          payload.code,
          COCT_CLEARANCE_PENDING_CODE,
          `${req.method} ${req.path} must return code COCT_CLEARANCE_PENDING`,
        );
      }

      // Order status lookup must remain reachable (not gated by COCT_CLEARANCE_PENDING)
      const statusRes = await fetch(`${base}/api/commercial/orders/invalid/status`);
      const statusBody = (await statusRes.json()) as { code?: string };
      assert.notStrictEqual(
        statusBody.code,
        COCT_CLEARANCE_PENDING_CODE,
        'GET /api/commercial/orders/:reference/status must remain readable',
      );
    } finally {
      child.kill('SIGTERM');
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
      }
    }
  },
);
