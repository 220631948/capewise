/**
 * ============================================================
 * FILE: scripts/pbi039.guest_cookie_entitlement.http.test.ts
 * PURPOSE:
 *   End-to-end HTTP integration tests verifying the signed HttpOnly guest
 *   entitlement cookie session across:
 *   - POST /api/commercial/guest-session
 *   - GET /api/billing/entitlements/status
 *   - GET /api/commercial/artifacts/:sealId/download
 *   - POST /api/permitwise/parcels/:sg26/dossier (still Firebase-gated)
 *
 * RESPONSIBILITIES:
 *   - Verify guest-session sets HttpOnly, SameSite=Lax, Secure, Path=/api cookie
 *   - Verify guest-session rejects tampered (401) and expired (403) tokens
 *   - Verify entitlements/status returns entitled=true with sealId/shortCode/downloadUrl
 *     for exact (sg26, profile) and fails closed for unpaid tier, different parcel,
 *     tampered cookie, or expired cookie
 *   - Verify artifact download accepts valid guest cookie without ?token= and
 *     rejects missing/tampered/mismatched cookies with 401
 *   - Verify POST /api/permitwise/parcels/:sg26/dossier remains gated by requireAuth
 *
 * ARCHITECTURE ROLE:
 *   End-to-end HTTP regression gate for unified guest cookie entitlements.
 *
 * KEY ELEMENTS:
 *   - Real Express server subprocess in production mode with PAYMENT_HMAC_SECRET
 *   - Synthetic HMAC-SHA256 entitlement tokens matching PaymentGatewayService format
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:crypto, node:fs, node:net
 *
 * DATA FLOW:
 *   Signed HMAC token -> POST /api/commercial/guest-session -> Set-Cookie ->
 *   GET /api/billing/entitlements/status & GET /api/commercial/artifacts/:sealId/download
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to verify unified guest cookie session end-to-end.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
};
const PROJECT_ID = firebaseConfig.projectId;
const PARCEL_1 = 'C0160000000000010000000000';
const PARCEL_2 = 'C0160000000000999999999999';
const STRONG_SECRET = 'test_strong_hmac_secret_for_guest_cookie_session_http_regression';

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

function signEntitlementToken(
  secret: string,
  payloadObj: {
    sealId: string;
    buyerEmail: string;
    sg26: string;
    profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
    expiresAt?: number;
  }
): string {
  const payload = JSON.stringify({
    ...payloadObj,
    buyerEmail: payloadObj.buyerEmail.toLowerCase().trim(),
    expiresAt: payloadObj.expiresAt ?? Date.now() + 24 * 3600 * 1000,
  });
  const encodedPayload = Buffer.from(payload).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

async function startServer(extraEnv: Record<string, string | undefined>) {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    GOOGLE_CLOUD_PROJECT: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    GCE_METADATA_HOST: '127.0.0.1:1',
    PORT: String(port),
    ...extraEnv,
  };
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === undefined) delete env[k];
  }

  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env,
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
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

  return {
    base,
    stop: async () => {
      child.kill('SIGTERM');
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
      }
    },
  };
}

test('Guest cookie session: handoff, scoped status resolution, tamper/expiry fail-closed, cookie artifact download, and Firebase-only seal registration', { timeout: 45000 }, async () => {
  const srv = await startServer({
    PAYMENT_HMAC_SECRET: STRONG_SECRET,
    COMMERCIAL_SECRET_KEY: undefined,
  });

  try {
    const validToken = signEntitlementToken(STRONG_SECRET, {
      sealId: 'seal_guest_http_1',
      buyerEmail: 'guest@example.com',
      sg26: PARCEL_1,
      profile: 'TIER_2_FEASIBILITY',
    });
    const expiredToken = signEntitlementToken(STRONG_SECRET, {
      sealId: 'seal_guest_expired',
      buyerEmail: 'guest@example.com',
      sg26: PARCEL_1,
      profile: 'TIER_1_FACTUAL',
      expiresAt: Date.now() - 60_000,
    });
    const tamperedToken = `${validToken.slice(0, -1)}${validToken.endsWith('a') ? 'b' : 'a'}`;

    // 1. Tampered and expired tokens are rejected by POST /api/commercial/guest-session
    const tamperedResp = await fetch(`${srv.base}/api/commercial/guest-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entitlementToken: tamperedToken }),
    });
    assert.equal(tamperedResp.status, 401);
    assert.equal(tamperedResp.headers.get('set-cookie'), null);

    const expiredResp = await fetch(`${srv.base}/api/commercial/guest-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entitlementToken: expiredToken }),
    });
    assert.equal(expiredResp.status, 403);
    assert.equal(expiredResp.headers.get('set-cookie'), null);

    // 2. Valid HMAC token sets HttpOnly, SameSite=Lax, Secure, Path=/api cookie
    const sessionResp = await fetch(`${srv.base}/api/commercial/guest-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entitlementToken: validToken,
        shortCode: 'CW-HTTP0001',
      }),
    });
    assert.equal(sessionResp.status, 200);
    const setCookie = sessionResp.headers.get('set-cookie');
    assert.ok(setCookie, 'POST /api/commercial/guest-session must emit Set-Cookie');
    assert.match(setCookie, /^cw_guest_entitlements=[^;]+/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /Path=\/api/i);

    const cookiePair = setCookie.split(';')[0];

    // 3. Matching (PARCEL_1, TIER_2_FEASIBILITY) returns entitled via guest_cookie without Bearer auth
    const paidStatusResp = await fetch(
      `${srv.base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_1)}&profile=TIER_2_FEASIBILITY`,
      { headers: { Cookie: cookiePair } }
    );
    assert.equal(paidStatusResp.status, 200);
    const paidStatus = (await paidStatusResp.json()) as Record<string, unknown>;
    assert.equal(paidStatus.isEntitled, true);
    assert.equal(paidStatus.entitled, true);
    assert.equal(paidStatus.entitlementSource, 'guest_cookie');
    assert.equal(paidStatus.sealId, 'seal_guest_http_1');
    assert.equal(paidStatus.shortCode, 'CW-HTTP0001');
    assert.equal(paidStatus.downloadUrl, '/api/commercial/artifacts/seal_guest_http_1/download');
    assert.ok(typeof paidStatus.expiresAt === 'string');

    // 4. Unpaid tier (TIER_1_FACTUAL) on same parcel fails closed
    const unpaidTierResp = await fetch(
      `${srv.base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_1)}&profile=TIER_1_FACTUAL`,
      { headers: { Cookie: cookiePair } }
    );
    assert.equal(unpaidTierResp.status, 200);
    const unpaidTier = (await unpaidTierResp.json()) as Record<string, unknown>;
    assert.equal(unpaidTier.isEntitled, false);
    assert.equal(unpaidTier.entitled, false);
    assert.equal(unpaidTier.sealId, null);

    // 5. Different parcel fails closed
    const unpaidParcelResp = await fetch(
      `${srv.base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_2)}&profile=TIER_2_FEASIBILITY`,
      { headers: { Cookie: cookiePair } }
    );
    assert.equal(unpaidParcelResp.status, 200);
    const unpaidParcel = (await unpaidParcelResp.json()) as Record<string, unknown>;
    assert.equal(unpaidParcel.isEntitled, false);

    // 6. Tampered cookie fails closed
    const tamperedCookie = `${cookiePair.slice(0, -1)}${cookiePair.endsWith('a') ? 'b' : 'a'}`;
    const tamperedStatusResp = await fetch(
      `${srv.base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_1)}&profile=TIER_2_FEASIBILITY`,
      { headers: { Cookie: tamperedCookie } }
    );
    assert.equal(tamperedStatusResp.status, 200);
    const tamperedStatus = (await tamperedStatusResp.json()) as Record<string, unknown>;
    assert.equal(tamperedStatus.isEntitled, false);

    // 7. Artifact download rejects missing/tampered/mismatched-sealId cookies with 401
    const noCookieDownload = await fetch(
      `${srv.base}/api/commercial/artifacts/seal_guest_http_1/download`
    );
    assert.equal(noCookieDownload.status, 401);

    const wrongSealDownload = await fetch(
      `${srv.base}/api/commercial/artifacts/seal_other_parcel/download`,
      { headers: { Cookie: cookiePair } }
    );
    assert.equal(wrongSealDownload.status, 401);

    const tamperedCookieDownload = await fetch(
      `${srv.base}/api/commercial/artifacts/seal_guest_http_1/download`,
      { headers: { Cookie: tamperedCookie } }
    );
    assert.equal(tamperedCookieDownload.status, 401);

    // 8. Valid guest cookie passes auth on artifact download (reaches seal lookup instead of 401)
    const validCookieDownload = await fetch(
      `${srv.base}/api/commercial/artifacts/seal_guest_http_1/download`,
      { headers: { Cookie: cookiePair } }
    );
    assert.notEqual(
      validCookieDownload.status,
      401,
      'Valid guest cookie must pass authentication on /api/commercial/artifacts/:sealId/download'
    );

    // 9. POST /api/permitwise/parcels/:sg26/dossier remains gated behind requireAuth (401)
    const sealRegisterResp = await fetch(
      `${srv.base}/api/permitwise/parcels/${encodeURIComponent(PARCEL_1)}/dossier`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookiePair,
        },
        body: JSON.stringify({ dossierPayload: {}, coordinates: [18.42, -33.92] }),
      }
    );
    assert.equal(
      sealRegisterResp.status,
      401,
      'POST /api/permitwise/parcels/:sg26/dossier must remain gated behind Firebase requireAuth'
    );
  } finally {
    await srv.stop();
  }
});
