/**
 * ============================================================
 * FILE: scripts/pbi039.checkout_intents_upgrade.http.test.ts
 * PURPOSE:
 *   End-to-end HTTP route integration tests for server checkout intents,
 *   server-verified Tier 1 -> Tier 2 R251 upgrade pricing, client tamper
 *   resistance, and atomic webhook credit consumption with replay rejection.
 *
 * RESPONSIBILITIES:
 *   - Verify GET /api/billing/entitlements/status exposes upgradeEligible,
 *     upgradeAmountZar (251), and priorPaidAmountZar (199) for returning buyers.
 *   - Verify POST /api/billing/create-checkout-session and
 *     POST /api/commercial/checkout/snapshot persist checkout_intents linked
 *     to upgradeFromOrderId and ignore tampered client priorPaidAmountZar.
 *   - Verify GET /api/commercial/checkout/quote returns R251 for returning
 *     Tier 1 buyers and R450 for non-buyers.
 *   - Verify signed PayFast webhook settlement atomically marks the Tier 1
 *     order with upgradedToOrderId + consumedAt, issues Tier 2 entitlement,
 *     and rejects a second concurrent/replayed R251 webhook with HTTP 409
 *     CONFLICT and no entitlement token.
 *
 * ARCHITECTURE ROLE:
 *   End-to-end HTTP regression gate for server checkout intents and atomic
 *   credit consumption against the real mounted Express server.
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
import { startFirestoreEmulatorStub } from '../src/server/http/__tests__/firestoreEmulatorStub.ts';

const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
};
const PROJECT_ID = firebaseConfig.projectId;
const PASSPHRASE = 'test_payfast_upgrade_signing_phrase';
const HMAC_SECRET = 'test_strong_hmac_secret_for_checkout_intents_http_tests';
const PARCEL_SG26 = 'C016000100005544300000';
const OTHER_PARCEL_SG26 = 'C016000100009999900000';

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

function signPayFastPayload(fields: Record<string, string>, passphrase: string): Record<string, string> {
  const nonEmptyKeys = Object.keys(fields).filter(
    (k) => fields[k] !== undefined && fields[k] !== null && String(fields[k]).trim() !== ''
  );
  const paramString =
    nonEmptyKeys
      .map((k) => `${k}=${encodeURIComponent(String(fields[k]).trim()).replace(/%20/g, '+')}`)
      .join('&') + `&passphrase=${encodeURIComponent(passphrase.trim()).replace(/%20/g, '+')}`;
  const signature = crypto.createHash('md5').update(paramString).digest('hex');
  return { ...fields, signature };
}

async function startAuthEmulatorStub() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      let localId = 'buyer-uid-1';
      try {
        const parsed = JSON.parse(body || '{}') as { localId?: string[] };
        if (Array.isArray(parsed.localId) && parsed.localId[0]) {
          localId = parsed.localId[0];
        }
      } catch {
        // ignore parse errors
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          kind: 'identitytoolkit#GetAccountInfoResponse',
          users: [
            {
              localId,
              email: `${localId}@example.com`,
              emailVerified: true,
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
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      ),
  };
}

test(
  'HTTP end-to-end: checkout intents, R251 upgrade pricing, tamper resistance, and atomic webhook credit consumption',
  { timeout: 60000 },
  async () => {
    const firestoreStub = await startFirestoreEmulatorStub(PROJECT_ID);
    const authStub = await startAuthEmulatorStub();
    const port = await freePort();

    // Seed a PAID, unconsumed Tier 1 order for buyer-uid-1 / buyer1@example.com on PARCEL_SG26
    const priorTier1OrderId = 'ord_tier1_paid_seed_001';
    firestoreStub.seedDoc('commercial_transactions', priorTier1OrderId, {
      pspReference: priorTier1OrderId,
      sessionId: 'pf_ord_tier1_paid_seed_001',
      amountZar: 199,
      buyerEmail: 'buyer1@example.com',
      uid: 'buyer-uid-1',
      sg26: PARCEL_SG26,
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
      status: 'PAID',
      paidAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() - 3600 * 1000).toISOString(), // expired 24h download window, still eligible for upgrade
    });

    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      FIRESTORE_EMULATOR_HOST: firestoreStub.host,
      FIREBASE_AUTH_EMULATOR_HOST: authStub.host,
      GCE_METADATA_HOST: '127.0.0.1:1',
      PORT: String(port),
      PAYFAST_MERCHANT_ID: '10000100',
      PAYFAST_MERCHANT_KEY: 'test-merchant-key',
      PAYFAST_PASSPHRASE: PASSPHRASE,
      PAYFAST_SANDBOX: 'true',
      PAYMENT_HMAC_SECRET: HMAC_SECRET,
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

      const buyer1Jwt = makeEmulatorJwt({
        uid: 'buyer-uid-1',
        email: 'buyer1@example.com',
        tenantId: 'tenant-1',
      });
      const otherBuyerJwt = makeEmulatorJwt({
        uid: 'buyer-uid-2',
        email: 'other@example.com',
        tenantId: 'tenant-2',
      });

      // 1. Entitlement status exposes R251 upgrade quote for returning Tier 1 buyer
      const statusRes = await fetch(
        `${base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_SG26)}&profile=TIER_2_FEASIBILITY`,
        { headers: { Authorization: `Bearer ${buyer1Jwt}` } }
      );
      assert.equal(statusRes.status, 200);
      const statusBody = (await statusRes.json()) as {
        entitled: boolean;
        upgradeEligible: boolean;
        upgradeAmountZar: number;
        priorPaidAmountZar: number;
      };
      assert.equal(statusBody.entitled, false);
      assert.equal(statusBody.upgradeEligible, true);
      assert.equal(statusBody.upgradeAmountZar, 251);
      assert.equal(statusBody.priorPaidAmountZar, 199);

      // 2. Public quote endpoint returns R251 for returning email buyer and R450 for non-buyer
      const quoteRes = await fetch(
        `${base}/api/commercial/checkout/quote?sg26=${encodeURIComponent(PARCEL_SG26)}&buyerEmail=${encodeURIComponent('BUYER1@example.com')}&profile=TIER_2_FEASIBILITY`
      );
      assert.equal(quoteRes.status, 200);
      const quoteBody = (await quoteRes.json()) as {
        upgradeEligible: boolean;
        upgradeAmountZar: number;
        priorPaidAmountZar: number;
      };
      assert.equal(quoteBody.upgradeEligible, true);
      assert.equal(quoteBody.upgradeAmountZar, 251);
      assert.equal(quoteBody.priorPaidAmountZar, 199);

      const nonBuyerQuoteRes = await fetch(
        `${base}/api/commercial/checkout/quote?sg26=${encodeURIComponent(PARCEL_SG26)}&buyerEmail=stranger@example.com&profile=TIER_2_FEASIBILITY`
      );
      assert.equal(nonBuyerQuoteRes.status, 200);
      const nonBuyerQuoteBody = (await nonBuyerQuoteRes.json()) as {
        upgradeEligible: boolean;
        upgradeAmountZar: number;
        priorPaidAmountZar: number;
      };
      assert.equal(nonBuyerQuoteBody.upgradeEligible, false);
      assert.equal(nonBuyerQuoteBody.upgradeAmountZar, 450);
      assert.equal(nonBuyerQuoteBody.priorPaidAmountZar, 0);

      // 3. Authenticated checkout creates R251 checkout_intents linked to priorTier1OrderId
      const authCheckout1Res = await fetch(`${base}/api/billing/create-checkout-session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${buyer1Jwt}`,
        },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '55443',
          suburb: 'Claremont',
          sg26: PARCEL_SG26,
          returnUrl: 'https://capewise.co.za/app/map',
          cancelUrl: 'https://capewise.co.za/app/map',
        }),
      });
      assert.equal(authCheckout1Res.status, 200);
      const authCheckout1 = (await authCheckout1Res.json()) as {
        sessionId: string;
        reference: string;
        amountZar: number;
        isUpgrade: boolean;
        upgradeFromOrderId: string | null;
      };
      assert.equal(authCheckout1.amountZar, 251);
      assert.equal(authCheckout1.isUpgrade, true);
      assert.equal(authCheckout1.upgradeFromOrderId, priorTier1OrderId);

      const persistedIntent1 = firestoreStub.getDoc('checkout_intents', authCheckout1.reference);
      assert.ok(persistedIntent1, 'auth checkout must persist checkout_intents document');
      assert.equal(persistedIntent1.amountZar, 251);
      assert.equal(persistedIntent1.upgradeFromOrderId, priorTier1OrderId);
      assert.equal(persistedIntent1.status, 'PENDING');
      assert.equal(persistedIntent1.uid, 'buyer-uid-1');

      // 4. Public commercial snapshot checkout creates a second concurrent R251 checkout_intents
      const publicCheckout2Res = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '55443',
          suburb: 'Claremont',
          sg26: PARCEL_SG26,
          buyerEmail: 'BUYER1@example.com',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel',
        }),
      });
      assert.equal(publicCheckout2Res.status, 200);
      const publicCheckout2 = (await publicCheckout2Res.json()) as {
        sessionId: string;
        reference: string;
        amountZar: number;
        isUpgrade: boolean;
        upgradeFromOrderId: string | null;
      };
      assert.equal(publicCheckout2.amountZar, 251);
      assert.equal(publicCheckout2.isUpgrade, true);
      assert.equal(publicCheckout2.upgradeFromOrderId, priorTier1OrderId);

      const persistedIntent2 = firestoreStub.getDoc('checkout_intents', publicCheckout2.reference);
      assert.ok(persistedIntent2, 'public snapshot checkout must persist checkout_intents document');
      assert.equal(persistedIntent2.upgradeFromOrderId, priorTier1OrderId);

      // 5. Tampering from another buyer or different parcel cannot reduce R450 to R251
      const tamperedAuthRes = await fetch(`${base}/api/billing/create-checkout-session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${otherBuyerJwt}`,
        },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '55443',
          suburb: 'Claremont',
          sg26: PARCEL_SG26,
          priorPaidAmountZar: 199,
          upgradeFromOrderId: priorTier1OrderId,
          buyerEmail: 'buyer1@example.com', // spoofed body email must be ignored
          returnUrl: 'https://capewise.co.za/app/map',
          cancelUrl: 'https://capewise.co.za/app/map',
        }),
      });
      assert.equal(tamperedAuthRes.status, 200);
      const tamperedAuth = (await tamperedAuthRes.json()) as { amountZar: number; isUpgrade: boolean };
      assert.equal(tamperedAuth.amountZar, 450);
      assert.equal(tamperedAuth.isUpgrade, false);

      const tamperedPublicRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '99999',
          suburb: 'Claremont',
          sg26: OTHER_PARCEL_SG26,
          buyerEmail: 'buyer1@example.com',
          priorPaidAmountZar: 199,
          upgradeFromOrderId: priorTier1OrderId,
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel',
        }),
      });
      assert.equal(tamperedPublicRes.status, 200);
      const tamperedPublic = (await tamperedPublicRes.json()) as { amountZar: number; isUpgrade: boolean };
      assert.equal(tamperedPublic.amountZar, 450);
      assert.equal(tamperedPublic.isUpgrade, false);

      // 6. Settle first R251 checkout via signed PayFast webhook -> atomically consumes Tier 1 credit
      const webhook1Body = signPayFastPayload(
        {
          m_payment_id: authCheckout1.reference,
          pf_payment_id: 'pf_settled_upgrade_001',
          payment_status: 'COMPLETE',
          amount_gross: '251.00',
          email_address: 'buyer1@example.com',
          item_name: 'CapeWise Feasibility Dossier (Erf 55443 Claremont)',
          custom_str1: '55443',
          custom_str2: 'Claremont',
          custom_str3: 'TIER_2_FEASIBILITY',
          custom_str4: PARCEL_SG26,
        },
        PASSPHRASE
      );
      const webhook1Res = await fetch(`${base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(webhook1Body),
      });
      assert.equal(webhook1Res.status, 200);
      const webhook1Json = (await webhook1Res.json()) as {
        success: boolean;
        entitlementToken?: string;
        orderId?: string;
      };
      assert.equal(webhook1Json.success, true);
      assert.ok(webhook1Json.entitlementToken, 'first settled upgrade must issue entitlementToken');

      const consumedTier1 = firestoreStub.getDoc('commercial_transactions', priorTier1OrderId);
      assert.ok(consumedTier1);
      assert.equal(consumedTier1.upgradedToOrderId, 'pf_settled_upgrade_001');
      assert.ok(consumedTier1.consumedAt, 'Tier 1 order must record consumedAt');

      // 7. Settle second concurrent R251 checkout via signed PayFast webhook -> HTTP 409 CONFLICT, no token
      const webhook2Body = signPayFastPayload(
        {
          m_payment_id: publicCheckout2.reference,
          pf_payment_id: 'pf_settled_upgrade_002',
          payment_status: 'COMPLETE',
          amount_gross: '251.00',
          email_address: 'buyer1@example.com',
          item_name: 'CapeWise Feasibility Dossier (Erf 55443 Claremont)',
          custom_str1: '55443',
          custom_str2: 'Claremont',
          custom_str3: 'TIER_2_FEASIBILITY',
          custom_str4: PARCEL_SG26,
        },
        PASSPHRASE
      );
      const webhook2Res = await fetch(`${base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(webhook2Body),
      });
      assert.equal(webhook2Res.status, 409);
      const webhook2Json = (await webhook2Res.json()) as {
        success: boolean;
        conflict?: boolean;
        code?: string;
        entitlementToken?: string;
      };
      assert.equal(webhook2Json.success, false);
      assert.equal(webhook2Json.conflict, true);
      assert.equal(webhook2Json.code, 'UPGRADE_CREDIT_ALREADY_CONSUMED');
      assert.equal(webhook2Json.entitlementToken, undefined);

      const conflictDoc = firestoreStub.getDoc('commercial_transactions', 'pf_settled_upgrade_002');
      assert.ok(conflictDoc);
      assert.equal(conflictDoc.status, 'CONFLICT');
      assert.equal(conflictDoc.reconciliationRequired, true);

      // 8. After credit consumption, new checkout quotes full R450 price
      const afterCheckoutRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '55443',
          suburb: 'Claremont',
          sg26: PARCEL_SG26,
          buyerEmail: 'buyer1@example.com',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel',
        }),
      });
      assert.equal(afterCheckoutRes.status, 200);
      const afterCheckout = (await afterCheckoutRes.json()) as {
        amountZar: number;
        isUpgrade: boolean;
        upgradeFromOrderId: string | null;
      };
      assert.equal(afterCheckout.amountZar, 450);
      assert.equal(afterCheckout.isUpgrade, false);
      assert.equal(afterCheckout.upgradeFromOrderId, null);
    } finally {
      child.kill('SIGTERM');
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
      }
      await authStub.close();
      await firestoreStub.close();
    }
  }
);
