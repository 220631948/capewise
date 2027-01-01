/**
 * ============================================================
 * FILE: scripts/commercial-orders-upgrade-and-library.http.test.ts
 * PURPOSE:
 *   Live HTTP regression tests verifying that:
 *   1) POST /api/commercial/checkout/snapshot ignores spoofed client-supplied
 *      priorPaidAmountZar and charges full R450 (isUpgrade: false) when the
 *      caller has no verified prior Tier 1 purchase.
 *   2) GET /api/commercial/orders/mine rejects unauthenticated requests with 401.
 *   3) POST /api/commercial/orders/:sealId/refresh-download rejects unauthenticated
 *      requests with 401.
 *
 * RESPONSIBILITIES:
 *   - Spawn live Express server (server.ts) in production mode with sandbox
 *     PayFast test credentials and loopback Firestore emulator host (avoiding
 *     slow Vite dev middleware startup under parallel test:discover shards)
 *   - Assert anti-spoofing on POST /api/commercial/checkout/snapshot
 *   - Assert fail-closed auth on GET /api/commercial/orders/mine and
 *     POST /api/commercial/orders/:sealId/refresh-download
 *
 * ARCHITECTURE ROLE:
 *   HTTP integration test for commercial upgrade anti-spoofing and library order routes.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Switched subprocess to NODE_ENV=production with sandbox PayFast test
 *     config (matching pbi039.payment_safety.http.test.ts) so shard 1/4 does not time
 *     out booting Vite dev middleware under parallel worker contention.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const STRONG_SECRET = 'test_strong_hmac_secret_for_commercial_upgrade_http_test_only';

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  );
  return address.port;
}

async function startServer() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      APP_BASE_URL: 'https://capewise.co.za',
      PAYFAST_MERCHANT_ID: 'test-merchant',
      PAYFAST_MERCHANT_KEY: 'test-key',
      PAYFAST_SANDBOX: 'true',
      PAYMENT_HMAC_SECRET: STRONG_SECRET,
      AUDIT_IP_SALT: 'test-audit-ip-salt-commercial-upgrade',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
      GCE_METADATA_HOST: '127.0.0.1:1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const logs: string[] = [];
  child.stdout?.on('data', (chunk) => logs.push(chunk.toString()));
  child.stderr?.on('data', (chunk) => logs.push(chunk.toString()));

  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Server exited before startup (${child.signalCode || child.exitCode}). Logs:\n${logs.join('')}`
      );
    }
    try {
      const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(500) });
      if (res.status < 500) {
        return {
          base,
          stop: () => {
            child.kill('SIGKILL');
          },
        };
      }
    } catch {
      // Server still booting
    }
    await delay(200);
  }
  child.kill('SIGKILL');
  throw new Error(`Server did not start in time. Logs:\n${logs.join('')}`);
}

describe('Commercial upgrade anti-spoofing and authenticated order routes (HTTP)', () => {
  test('ignores spoofed priorPaidAmountZar on checkout and enforces 401 on /orders/mine and /refresh-download', async () => {
    const server = await startServer();
    try {
      // 1. Spoofed client discount must be ignored -> full R450, isUpgrade: false
      const checkoutRes = await fetch(`${server.base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '1029',
          suburb: 'Sea Point',
          sg26: 'C01600070000102900000',
          buyerEmail: 'spoof@example.com',
          priorPaidAmountZar: 199,
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel',
        }),
      });
      assert.strictEqual(checkoutRes.status, 200);
      const checkoutJson = (await checkoutRes.json()) as {
        amountZar: number;
        isUpgrade: boolean;
        profile: string;
      };
      assert.strictEqual(checkoutJson.amountZar, 450, 'spoofed client discount must charge full R450');
      assert.strictEqual(checkoutJson.isUpgrade, false, 'spoofed client discount must return isUpgrade: false');
      assert.strictEqual(checkoutJson.profile, 'TIER_2_FEASIBILITY');

      // 2. GET /api/commercial/orders/mine must require authentication
      const mineRes = await fetch(`${server.base}/api/commercial/orders/mine`);
      assert.strictEqual(mineRes.status, 401);
      const mineJson = (await mineRes.json()) as { code?: string };
      assert.strictEqual(mineJson.code, 'UNAUTHENTICATED');

      // 3. POST /api/commercial/orders/:sealId/refresh-download must require authentication
      const refreshRes = await fetch(
        `${server.base}/api/commercial/orders/seal-other-user-1/refresh-download`,
        { method: 'POST' }
      );
      assert.strictEqual(refreshRes.status, 401);
      const refreshJson = (await refreshRes.json()) as { code?: string };
      assert.strictEqual(refreshJson.code, 'UNAUTHENTICATED');
    } finally {
      server.stop();
    }
  });
});
