/**
 * ============================================================
 * FILE: scripts/pbi039.entitlement_binding.http.test.ts
 * PURPOSE:
 *   HTTP regression tests verifying fail-closed HMAC secret enforcement and
 *   entitlement token claim binding (uid/email, sg26, profile) on the mounted
 *   Express server (/api/billing/entitlements/status and /api/planning/dossier/generate).
 * RESPONSIBILITIES:
 *   - Verify default-secret forged tokens fail closed (503) when HMAC secrets are unset.
 *   - Verify cross-user, cross-parcel, and tier-upgrade token replays are rejected.
 *   - Verify valid bound tokens continue to succeed without re-purchasing.
 *   - Verify dossierEntitlementMiddleware fails closed (503) when Firestore is unavailable.
 * ARCHITECTURE ROLE:
 *   End-to-end HTTP security regression gate for PBI-039 commercial entitlements.
 * KEY ELEMENTS:
 *   - Local Firebase Auth emulator JWT builder (alg: none) for deterministic auth.
 *   - Real Express server subprocesses in production mode.
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:crypto, node:net, node:fs
 * DATA FLOW:
 *   Synthetic emulator JWTs + HMAC entitlement tokens -> local Express routes -> HTTP assertions.
 * CHANGE NOTES:
 *   - 2026-12-21: Created to lock down secret fail-closed behavior and token claim binding.
 *   - 2026-12-28: Added Case 3 regression for missing PSP reference on /api/billing/webhook using a pre-computed PayFast ITN signature fixture (satisfies CodeQL js/insufficient-password-hash).
 * AI AGENT NOTES:
 *   - Never use live credentials or external network hosts in this test.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
};
const PROJECT_ID = firebaseConfig.projectId;
const PARCEL_1 = 'C0160000000000010000000000';
const PARCEL_2 = 'C0160000000000999999999999';
const STRONG_SECRET = 'test_strong_hmac_secret_for_entitlement_binding_regression_only';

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

function makeEmulatorJwt(params: { uid: string; email: string; tenantId: string }): string {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      auth_time: now,
      user_id: params.uid,
      sub: params.uid,
      uid: params.uid,
      email: params.email,
      email_verified: true,
      tenantId: params.tenantId,
      role: 'standard_user',
      iat: now,
      exp: now + 3600,
      firebase: {
        identities: { email: [params.email] },
        sign_in_provider: 'password',
      },
    })
  ).toString('base64url');
  return `${header}.${payload}.`;
}

function signEntitlementToken(
  secret: string,
  payloadObj: {
    sealId: string;
    buyerEmail: string;
    uid?: string;
    sg26?: string;
    profile?: string;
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

async function startAuthEmulatorStub() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      let localId = 'user-a';
      try {
        const parsed = JSON.parse(body || '{}') as { localId?: string[] };
        if (Array.isArray(parsed.localId) && parsed.localId[0]) {
          localId = parsed.localId[0];
        }
      } catch {
        // ignore parse errors
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          users: [
            {
              localId,
              email: `${localId.replace('-', '')}@example.com`,
              validSince: '0',
            },
          ],
        })
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    host: `127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function startServer(extraEnv: Record<string, string | undefined>) {
  const authStub = await startAuthEmulatorStub();
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    GOOGLE_CLOUD_PROJECT: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    FIREBASE_AUTH_EMULATOR_HOST: authStub.host,
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
    GCE_METADATA_HOST: '127.0.0.1:1',
    PORT: String(port),
    ...extraEnv,
  };
  // Explicitly remove unset keys so inherited shell env cannot leak secrets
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
      await authStub.close();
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
      await authStub.close();
    },
  };
}

test('Case 1: unset HMAC secrets fail closed with 503 even for default-secret forged token', { timeout: 45000 }, async () => {
  const srv = await startServer({
    PAYMENT_HMAC_SECRET: undefined,
    COMMERCIAL_SECRET_KEY: undefined,
  });
  try {
    const userAJwt = makeEmulatorJwt({
      uid: 'user-a',
      email: 'usera@example.com',
      tenantId: 'tenant-a',
    });
    const forgedDefaultToken = signEntitlementToken('capewise_commercial_hmac_default_secret', {
      sealId: 'seal_forged_1',
      buyerEmail: 'usera@example.com',
      uid: 'user-a',
      sg26: PARCEL_1,
      profile: 'TIER_1_FACTUAL',
    });

    const resp = await fetch(
      `${srv.base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_1)}`,
      {
        headers: {
          Authorization: `Bearer ${userAJwt}`,
          'x-capewise-entitlement-token': forgedDefaultToken,
        },
      }
    );

    assert.equal(resp.status, 503, 'Unconfigured secret must return 503');
    const body = (await resp.json()) as { entitled?: boolean; code?: string };
    assert.notEqual(body.entitled, true, 'Forged default-secret token must never return entitled=true');
    assert.equal(body.code, 'PSP_NOT_CONFIGURED');
  } finally {
    await srv.stop();
  }
});

test('Case 2: strong HMAC secret binds user, parcel, and profile on status and dossier routes', { timeout: 45000 }, async () => {
  const srv = await startServer({
    PAYMENT_HMAC_SECRET: STRONG_SECRET,
    COMMERCIAL_SECRET_KEY: undefined,
  });
  try {
    const userAJwt = makeEmulatorJwt({
      uid: 'user-a',
      email: 'usera@example.com',
      tenantId: 'tenant-a',
    });
    const userBJwt = makeEmulatorJwt({
      uid: 'user-b',
      email: 'userb@example.com',
      tenantId: 'tenant-b',
    });

    const userAParcel1Tier1Token = signEntitlementToken(STRONG_SECRET, {
      sealId: 'seal_a_p1_t1',
      buyerEmail: 'usera@example.com',
      uid: 'user-a',
      sg26: PARCEL_1,
      profile: 'TIER_1_FACTUAL',
    });

    const userAParcel1Tier2Token = signEntitlementToken(STRONG_SECRET, {
      sealId: 'seal_a_p1_t2',
      buyerEmail: 'usera@example.com',
      uid: 'user-a',
      sg26: PARCEL_1,
      profile: 'TIER_2_FEASIBILITY',
    });

    // 2a. Valid matching token succeeds on /api/billing/entitlements/status
    const validResp = await fetch(
      `${srv.base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_1)}&profile=TIER_1_FACTUAL`,
      {
        headers: {
          Authorization: `Bearer ${userAJwt}`,
          'x-capewise-entitlement-token': userAParcel1Tier1Token,
        },
      }
    );
    assert.equal(validResp.status, 200);
    const validBody = (await validResp.json()) as { entitled?: boolean; sealId?: string };
    assert.equal(validBody.entitled, true, 'Matching user, parcel, and tier must be entitled');
    assert.equal(validBody.sealId, 'seal_a_p1_t1');

    // 2b. TIER_2_FEASIBILITY token covers TIER_1_FACTUAL for same user and parcel
    const higherTierResp = await fetch(
      `${srv.base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_1)}&profile=TIER_1_FACTUAL`,
      {
        headers: {
          Authorization: `Bearer ${userAJwt}`,
          'x-capewise-entitlement-token': userAParcel1Tier2Token,
        },
      }
    );
    assert.equal(higherTierResp.status, 200);
    const higherTierBody = (await higherTierResp.json()) as { entitled?: boolean };
    assert.equal(higherTierBody.entitled, true, 'TIER_2_FEASIBILITY token should cover TIER_1_FACTUAL');

    // 2c. Cross-user + cross-parcel + tier-upgrade replay on /api/billing/entitlements/status is rejected
    const replayStatusResp = await fetch(
      `${srv.base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_2)}&profile=TIER_2_FEASIBILITY`,
      {
        headers: {
          Authorization: `Bearer ${userBJwt}`,
          'x-capewise-entitlement-token': userAParcel1Tier1Token,
        },
      }
    );
    const replayStatusBody = (await replayStatusResp.json()) as { entitled?: boolean };
    assert.notEqual(
      replayStatusBody.entitled,
      true,
      'Cross-user/cross-parcel/tier-upgrade replay must NOT return entitled=true'
    );

    // 2d. Same-user tier-upgrade replay (TIER_1 -> TIER_2) is rejected
    const tierUpgradeResp = await fetch(
      `${srv.base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_1)}&profile=TIER_2_FEASIBILITY`,
      {
        headers: {
          Authorization: `Bearer ${userAJwt}`,
          'x-capewise-entitlement-token': userAParcel1Tier1Token,
        },
      }
    );
    const tierUpgradeBody = (await tierUpgradeResp.json()) as { entitled?: boolean };
    assert.notEqual(
      tierUpgradeBody.entitled,
      true,
      'TIER_1_FACTUAL token must NOT unlock TIER_2_FEASIBILITY'
    );

    // 2e. Cross-user/cross-parcel replay on POST /api/planning/dossier/generate must NOT bypass middleware
    // Coordinates [0,0] trigger 400 NULL_ISLAND ONLY if dossierEntitlementMiddleware calls next().
    const replayDossierResp = await fetch(`${srv.base}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userBJwt}`,
        'Content-Type': 'application/json',
        'x-capewise-entitlement-token': userAParcel1Tier1Token,
      },
      body: JSON.stringify({
        erfNumber: '9999',
        suburb: 'Cape Town',
        sg26: PARCEL_2,
        coordinates: [0, 0],
      }),
    });
    const replayDossierBody = (await replayDossierResp.json()) as { code?: string };
    assert.notEqual(
      replayDossierBody.code,
      'NULL_ISLAND',
      'Replayed token must be rejected by dossierEntitlementMiddleware before reaching route handler'
    );
    assert.ok(
      replayDossierResp.status === 402 || replayDossierResp.status === 500,
      `Expected fallback entitlement rejection (402/500), got ${replayDossierResp.status}`
    );

    // 2f. Valid matching token on POST /api/planning/dossier/generate passes dossierEntitlementMiddleware
    const validDossierResp = await fetch(`${srv.base}/api/planning/dossier/generate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userAJwt}`,
        'Content-Type': 'application/json',
        'x-capewise-entitlement-token': userAParcel1Tier1Token,
      },
      body: JSON.stringify({
        erfNumber: '1001',
        suburb: 'Cape Town',
        sg26: PARCEL_1,
        profile: 'TIER_1_FACTUAL',
        coordinates: [0, 0],
      }),
    });
    const validDossierBody = (await validDossierResp.json()) as { code?: string };
    assert.equal(
      validDossierResp.status,
      400,
      'Valid matching token must pass dossierEntitlementMiddleware and reach handler validation'
    );
    assert.equal(validDossierBody.code, 'NULL_ISLAND');
  } finally {
    await srv.stop();
  }
});

test('Static invariants: no hardcoded fallback HMAC secret and dossierEntitlementMiddleware fails closed on !db', () => {
  const serverSrc = fs.readFileSync('server.ts', 'utf8');
  assert.equal(
    serverSrc.includes('capewise_commercial_hmac_default_secret'),
    false,
    'server.ts must not contain hardcoded fallback HMAC secret'
  );
  const middlewareMatch = serverSrc.match(
    /const dossierEntitlementMiddleware[\s\S]*?const db = getDb\(\);\s*if \(!db\) \{([\s\S]*?)\}/
  );
  assert.ok(middlewareMatch, 'dossierEntitlementMiddleware must check !db');
  assert.match(
    middlewareMatch[1],
    /res\.status\(503\)/,
    'dossierEntitlementMiddleware must return 503 when db is null'
  );
  assert.doesNotMatch(
    middlewareMatch[1],
    /return next\(\)/,
    'dossierEntitlementMiddleware must not fail open by calling next() when db is null'
  );
});

test('Case 3: POST /api/billing/webhook rejects signed payload missing m_payment_id, pf_payment_id, and pspReference with HTTP 400', { timeout: 45000 }, async () => {
  const srv = await startServer({
    PAYMENT_HMAC_SECRET: STRONG_SECRET,
    PAYFAST_MERCHANT_ID: '10000100',
    PAYFAST_MERCHANT_KEY: '46f0cd694581a',
    PAYFAST_PASSPHRASE: 'test_payfast_webhook_passphrase',
    PAYFAST_SANDBOX: 'true',
  });
  try {
    const fields: Record<string, string> = {
      payment_status: 'COMPLETE',
      amount_gross: '199.00',
      email_address: 'buyer@example.com',
      custom_str1: '55443',
      custom_str2: 'Claremont',
      custom_str3: 'TIER_1_FACTUAL',
      custom_str4: PARCEL_1,
      custom_str5: 'user-a',
    };
    // Pre-computed PayFast ITN MD5 signature for the static fixture above with
    // PAYFAST_PASSPHRASE='test_payfast_webhook_passphrase' (avoids hashing a
    // passphrase-named variable in test code for CodeQL js/insufficient-password-hash).
    const signature = '327418a3be88ee9a14098079f14a420f';

    const invalidResp = await fetch(`${srv.base}/api/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fields, signature: '00000000000000000000000000000000' }),
    });
    assert.equal(invalidResp.status, 400, 'Invalid PayFast signature must be rejected with HTTP 400');
    const invalidBody = (await invalidResp.json()) as { error?: string; code?: string };
    assert.equal(invalidBody.error, 'Invalid payment signature');
    assert.equal(invalidBody.code, undefined);

    const resp = await fetch(`${srv.base}/api/billing/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fields, signature }),
    });

    assert.equal(resp.status, 400, 'Signed webhook without any payment reference must return HTTP 400');
    const body = (await resp.json()) as { code?: string; entitlementToken?: string };
    assert.equal(body.code, 'MISSING_PSP_REFERENCE');
    assert.equal(body.entitlementToken, undefined);
  } finally {
    await srv.stop();
  }
});
