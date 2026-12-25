/**
 * ============================================================
 * FILE: scripts/webhook-payment-validation.test.ts
 * PURPOSE:
 *   Security regression suite verifying explicit payment type discrimination,
 *   PayFast merchant_id matching, and server-authoritative amount validation
 *   across billing and commercial webhook paths.
 *
 * RESPONSIBILITIES:
 *   - Verify isSubscriptionWebhookPayload requires custom_str3 === 'subscription'
 *     and rejects dossier profiles or custom_str2 plan-tier fallbacks
 *   - Verify SubscriptionWebhookProcessor rejects missing, non-finite, or
 *     mismatched amountZar (> R0.01) before running Firestore transactions
 *   - Verify PayFastPaymentProvider.verifyWebhook enforces merchant_id matching
 *   - Verify PaymentGatewayService.processWebhookPayment validates catalog
 *     prices and verified TIER_2_FEASIBILITY R251 upgrade deltas
 *   - Verify mounted Express webhook routes (/api/billing/webhook and
 *     /api/commercial/webhook/payment) reject mismatched merchant_id,
 *     snapshot-to-subscription confusion, and underpaid payloads
 *
 * ARCHITECTURE ROLE:
 *   Domain & HTTP security regression test suite (npm run test:domain).
 *
 * KEY ELEMENTS:
 *   - Unit tests for isSubscriptionWebhookPayload, SubscriptionWebhookProcessor,
 *     PayFastPaymentProvider.verifyWebhook, and PaymentGatewayService.processWebhookPayment
 *   - Mounted HTTP server tests against server.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto, node:child_process, node:net
 *   - ../src/services/billing/SubscriptionWebhookProcessor.ts
 *   - ../src/services/commercial/PaymentGatewayService.ts
 *
 * DATA FLOW:
 *   Input: Synthetic PayFast ITN payloads and in-memory Firestore stubs
 *   Output: Assertions confirming fail-closed rejection and valid payment acceptance
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial security regression suite for webhook type, merchant_id,
 *     and amount validation.
 *
 * AI AGENT NOTES:
 *   - Never use live credentials or external network hosts.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

import {
  SubscriptionWebhookProcessor,
  isSubscriptionWebhookPayload,
} from '../src/services/billing/SubscriptionWebhookProcessor.ts';
import {
  MockPaymentProvider,
  PayFastPaymentProvider,
  PaymentGatewayService,
} from '../src/services/commercial/PaymentGatewayService.ts';

function signPayFastPayload(fields: Record<string, string>, testFakeSalt: string): string {
  const paramString =
    Object.keys(fields)
      .filter((k) => fields[k] !== undefined && fields[k] !== null && String(fields[k]).trim() !== '')
      .map((k) => `${k}=${encodeURIComponent(String(fields[k]).trim()).replace(/%20/g, '+')}`)
      .join('&') + `&passphrase=${encodeURIComponent(testFakeSalt.trim()).replace(/%20/g, '+')}`;
  return crypto.createHash('md5').update(paramString).digest('hex');
}

function createFakeFirestore() {
  const store = new Map<string, Record<string, any>>();
  let transactionCount = 0;

  const createQuery = (colName: string, filters: Array<[string, string, any]> = []) => ({
    where: (field: string, op: string, val: any) => createQuery(colName, [...filters, [field, op, val]]),
    get: async () => {
      const docs = [...store.entries()]
        .filter(([key]) => key.startsWith(`${colName}/`))
        .map(([key, data]) => ({
          id: key.slice(colName.length + 1),
          data: () => ({ ...data }),
        }))
        .filter((doc) => {
          const d = doc.data();
          return filters.every(([f, op, v]) => (op === '==' ? d[f] === v : true));
        });
      return { empty: docs.length === 0, docs };
    },
  });

  return {
    collection: (colName: string) => ({
      doc: (docId: string) => {
        const key = `${colName}/${docId}`;
        return {
          get: async () => ({
            exists: store.has(key),
            data: () => (store.has(key) ? { ...store.get(key) } : null),
          }),
          set: async (data: Record<string, any>, options?: { merge?: boolean }) => {
            if (options?.merge && store.has(key)) {
              store.set(key, { ...store.get(key), ...data });
            } else {
              store.set(key, { ...data });
            }
          },
        };
      },
      where: (field: string, op: string, val: any) => createQuery(colName, [[field, op, val]]),
    }),
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      transactionCount += 1;
      const tx = {
        get: async (ref: any) => ref.get(),
        set: async (ref: any, data: any, options?: any) => ref.set(data, options),
      };
      return fn(tx);
    },
    getTransactionCount: () => transactionCount,
    store,
  };
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  return address.port;
}

describe('1. Explicit subscription webhook type discrimination', () => {
  test('rejects snapshot webhooks with custom_str2=enterprise and dossier custom_str3', () => {
    assert.equal(
      isSubscriptionWebhookPayload({
        custom_str1: 'tenant-victim',
        custom_str2: 'enterprise',
        custom_str3: 'TIER_1_FACTUAL',
      }),
      false
    );
    assert.equal(
      isSubscriptionWebhookPayload({
        custom_str1: 'tenant-victim',
        custom_str2: 'pro',
        custom_str3: 'TIER_2_FEASIBILITY',
      }),
      false
    );
  });

  test('rejects payloads without custom_str3=subscription even if custom_str2 is a plan tier or subscription_type=1', () => {
    assert.equal(
      isSubscriptionWebhookPayload({
        custom_str1: 'tenant-victim',
        custom_str2: 'enterprise',
      }),
      false
    );
    assert.equal(
      isSubscriptionWebhookPayload({
        custom_str1: 'tenant-victim',
        custom_str2: 'enterprise',
        subscription_type: '1',
      }),
      false
    );
    assert.equal(
      isSubscriptionWebhookPayload({
        custom_str1: 'tenant-victim',
        custom_str2: 'enterprise',
        custom_str3: 'TIER_1_FACTUAL',
        subscription_type: '1',
      }),
      false
    );
  });

  test('accepts explicit subscription payloads with custom_str3=subscription', () => {
    assert.equal(
      isSubscriptionWebhookPayload({
        custom_str1: 'tenant-legit',
        custom_str2: 'enterprise',
        custom_str3: 'subscription',
        subscription_type: '1',
      }),
      true
    );
  });
});

describe('2. SubscriptionWebhookProcessor amount validation', () => {
  test('rejects missing, non-finite, underpaid, and out-of-tolerance amounts with AMOUNT_MISMATCH before Firestore transaction', async () => {
    const fakeDb = createFakeFirestore();
    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });

    const invalidAmounts: Array<number | undefined> = [
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      0,
      -1990,
      199,
      1989.98,
      1990.02,
    ];

    for (const amountZar of invalidAmounts) {
      const res = await processor.process({
        tenantId: 'tenant-victim',
        planId: 'enterprise',
        gatewayPaymentId: `pf_bad_${String(amountZar)}`,
        gatewayId: 'payfast',
        status: 'COMPLETE',
        amountZar,
      });
      assert.equal(res.success, false, `Expected failure for amountZar=${String(amountZar)}`);
      assert.equal(res.message, 'AMOUNT_MISMATCH');
    }

    assert.equal(fakeDb.getTransactionCount(), 0, 'Must never start a Firestore transaction on AMOUNT_MISMATCH');
    assert.equal(fakeDb.store.size, 0, 'Must never write subscription or transaction records on AMOUNT_MISMATCH');
  });

  test('accepts exact monthlyPriceZar and R0.01 rounding tolerance, and preserves CANCELLED handling', async () => {
    const fakeDb = createFakeFirestore();
    const processor = new SubscriptionWebhookProcessor({ db: fakeDb as any });

    const exact = await processor.process({
      tenantId: 'tenant-pro',
      planId: 'pro',
      gatewayPaymentId: 'pf_pro_exact',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 299,
    });
    assert.equal(exact.success, true);
    assert.equal(exact.subscription?.planId, 'pro');

    const roundedDown = await processor.process({
      tenantId: 'tenant-team',
      planId: 'team',
      gatewayPaymentId: 'pf_team_tol_down',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 659.99,
    });
    assert.equal(roundedDown.success, true);

    const roundedUp = await processor.process({
      tenantId: 'tenant-ent',
      planId: 'enterprise',
      gatewayPaymentId: 'pf_ent_tol_up',
      gatewayId: 'payfast',
      status: 'COMPLETE',
      amountZar: 1990.01,
    });
    assert.equal(roundedUp.success, true);

    // CANCELLED ITN does not require a payment amount
    const cancelled = await processor.process({
      tenantId: 'tenant-pro',
      planId: 'pro',
      gatewayPaymentId: 'pf_pro_cancel',
      gatewayId: 'payfast',
      status: 'CANCELLED',
    });
    assert.equal(cancelled.success, true);
    assert.equal(cancelled.subscription?.status, 'canceled');
  });
});

describe('3. PayFastPaymentProvider merchant_id validation', () => {
  const testFakeSalt = 'test_fake_payfast_itn_salt_for_unit_testing';
  const provider = new PayFastPaymentProvider({
    merchantId: '10000100',
    merchantKey: '46f0cd694581a',
    passphrase: testFakeSalt,
    isSandbox: true,
  });

  test('accepts valid signed ITN with matching merchant_id and rejects missing or mismatched merchant_id', async () => {
    const validFields = {
      merchant_id: '10000100',
      m_payment_id: 'ord_valid_mid',
      payment_status: 'COMPLETE',
      amount_gross: '199.00',
    };
    const validSig = signPayFastPayload(validFields, testFakeSalt);
    assert.equal(await provider.verifyWebhook({}, { ...validFields, signature: validSig }), true);

    const mismatchedFields = {
      merchant_id: '99999999',
      m_payment_id: 'ord_wrong_mid',
      payment_status: 'COMPLETE',
      amount_gross: '199.00',
    };
    const mismatchedSig = signPayFastPayload(mismatchedFields, testFakeSalt);
    assert.equal(await provider.verifyWebhook({}, { ...mismatchedFields, signature: mismatchedSig }), false);

    const missingMidFields = {
      m_payment_id: 'ord_missing_mid',
      payment_status: 'COMPLETE',
      amount_gross: '199.00',
    };
    const missingMidSig = signPayFastPayload(missingMidFields, testFakeSalt);
    assert.equal(await provider.verifyWebhook({}, { ...missingMidFields, signature: missingMidSig }), false);
  });
});

describe('4. PaymentGatewayService snapshot & upgrade amount validation', () => {
  test('rejects underpaid TIER_1_FACTUAL and TIER_2_FEASIBILITY webhooks without minting entitlement token', async () => {
    const fakeDb = createFakeFirestore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: fakeDb as any,
      secretKey: 'test-hmac-secret',
    });

    const underpaidTier1 = await gateway.processWebhookPayment({
      pspReference: 'pf_underpaid_t1',
      sessionId: 'pf_underpaid_t1',
      amountZar: 1,
      status: 'COMPLETE',
      buyerEmail: 'attacker@example.com',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    });
    assert.equal(underpaidTier1.success, false);
    assert.equal(underpaidTier1.message, 'AMOUNT_MISMATCH');
    assert.equal(underpaidTier1.entitlementToken, undefined);
    assert.equal(fakeDb.store.has('commercial_transactions/pf_underpaid_t1'), false);

    const underpaidTier2 = await gateway.processWebhookPayment({
      pspReference: 'pf_underpaid_t2',
      sessionId: 'pf_underpaid_t2',
      amountZar: 199,
      status: 'COMPLETE',
      buyerEmail: 'attacker@example.com',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
    });
    assert.equal(underpaidTier2.success, false);
    assert.equal(underpaidTier2.message, 'AMOUNT_MISMATCH');
    assert.equal(underpaidTier2.entitlementToken, undefined);

    // R251 without upgrade session or prior PAID TIER_1_FACTUAL must be rejected
    const unverifiedDelta = await gateway.processWebhookPayment({
      pspReference: 'pf_unverified_delta',
      sessionId: 'pf_unverified_delta',
      amountZar: 251,
      status: 'COMPLETE',
      buyerEmail: 'attacker@example.com',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
    });
    assert.equal(unverifiedDelta.success, false);
    assert.equal(unverifiedDelta.message, 'AMOUNT_MISMATCH');
    assert.equal(unverifiedDelta.entitlementToken, undefined);
  });

  test('accepts R0.01 tolerance and verified TIER_2_FEASIBILITY R251 upgrade deltas via checkout session or prior paid transaction', async () => {
    const fakeDb = createFakeFirestore();
    const gateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: fakeDb as any,
      secretKey: 'test-hmac-secret',
    });

    // R0.01 tolerance for TIER_1_FACTUAL
    const tolRes = await gateway.processWebhookPayment({
      pspReference: 'pf_t1_tol',
      sessionId: 'pf_t1_tol',
      amountZar: 198.99,
      status: 'COMPLETE',
      buyerEmail: 'buyer@example.com',
      uid: 'user-upgrade-1',
      sg26: 'C016000100005544300000',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_1_FACTUAL',
    });
    assert.equal(tolRes.success, true);
    assert.ok(tolRes.entitlementToken);

    // Upgrade delta backed by stored checkout session
    const upgradeSession = await gateway.createCheckoutSession({
      profile: 'TIER_2_FEASIBILITY',
      priorPaidAmountZar: 199,
      upgradeFromOrderId: 'pf_t1_tol',
      erfNumber: '55443',
      suburb: 'Claremont',
      buyerEmail: 'session-upgrader@example.com',
      returnUrl: 'https://capewise.co.za/commercial/success',
      cancelUrl: 'https://capewise.co.za/commercial/cancel',
    });
    assert.equal(upgradeSession.amountZar, 251);

    const sessionUpgradeRes = await gateway.processWebhookPayment({
      pspReference: 'pf_t2_upgrade_session',
      sessionId: upgradeSession.sessionId,
      amountZar: 251,
      status: 'COMPLETE',
      buyerEmail: 'session-upgrader@example.com',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
    });
    assert.equal(sessionUpgradeRes.success, true);
    assert.ok(sessionUpgradeRes.entitlementToken);

    // Upgrade delta backed by prior PAID TIER_1_FACTUAL transaction for same uid + sg26
    const priorTxUpgradeRes = await gateway.processWebhookPayment({
      pspReference: 'pf_t2_upgrade_prior_tx',
      sessionId: 'pf_unknown_session',
      amountZar: 251,
      status: 'COMPLETE',
      buyerEmail: 'buyer@example.com',
      uid: 'user-upgrade-1',
      sg26: 'C016000100005544300000',
      erfNumber: '55443',
      suburb: 'Claremont',
      profile: 'TIER_2_FEASIBILITY',
    });
    assert.equal(priorTxUpgradeRes.success, true);
    assert.ok(priorTxUpgradeRes.entitlementToken);
  });
});

describe('5. Mounted HTTP webhook routes regression tests', () => {
  test('POST /api/billing/webhook and POST /api/commercial/webhook/payment reject mismatched merchant_id, snapshot-to-subscription confusion, and underpaid payloads', { timeout: 45000 }, async () => {
    const port = await freePort();
    const merchantId = '10000100';
    const testFakeSalt = 'test_fake_http_payfast_itn_salt_for_unit_testing';
    const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'production',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
        GCE_METADATA_HOST: '127.0.0.1:1',
        PORT: String(port),
        PAYFAST_MERCHANT_ID: merchantId,
        PAYFAST_MERCHANT_KEY: 'test-merchant-key',
        PAYFAST_PASSPHRASE: testFakeSalt,
        PAYMENT_HMAC_SECRET: 'test-hmac-secret',
      },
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

      // 5a. Mismatched merchant_id on /api/billing/webhook -> 400
      const wrongMidBilling = {
        merchant_id: '99999999',
        m_payment_id: 'sub_wrong_mid_1',
        payment_status: 'COMPLETE',
        amount_gross: '1990.00',
        custom_str1: 'tenant-1',
        custom_str2: 'enterprise',
        custom_str3: 'subscription',
      };
      const resWrongMidBilling = await fetch(`${base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...wrongMidBilling,
          signature: signPayFastPayload(wrongMidBilling, testFakeSalt),
        }),
      });
      assert.equal(resWrongMidBilling.status, 400);

      // 5b. Mismatched merchant_id on /api/commercial/webhook/payment -> 401
      const wrongMidCommercial = {
        merchant_id: '99999999',
        m_payment_id: 'ord_wrong_mid_1',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        custom_str1: '55443',
        custom_str2: 'Claremont',
        custom_str3: 'TIER_1_FACTUAL',
      };
      const resWrongMidCommercial = await fetch(`${base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...wrongMidCommercial,
          signature: signPayFastPayload(wrongMidCommercial, testFakeSalt),
        }),
      });
      assert.equal(resWrongMidCommercial.status, 401);

      // 5c. Underpaid enterprise subscription on /api/billing/webhook -> 400 AMOUNT_MISMATCH
      const underpaidSub = {
        merchant_id: merchantId,
        m_payment_id: 'sub_underpaid_1',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        custom_str1: 'tenant-victim',
        custom_str2: 'enterprise',
        custom_str3: 'subscription',
      };
      const resUnderpaidSub = await fetch(`${base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...underpaidSub,
          signature: signPayFastPayload(underpaidSub, testFakeSalt),
        }),
      });
      assert.equal(resUnderpaidSub.status, 400);
      const bodyUnderpaidSub = (await resUnderpaidSub.json()) as { code?: string; subscription?: unknown };
      assert.equal(bodyUnderpaidSub.code, 'AMOUNT_MISMATCH');
      assert.equal(bodyUnderpaidSub.subscription, undefined);

      // 5d. Snapshot webhook with custom_str2='enterprise' and custom_str3='TIER_1_FACTUAL'
      // (with underpaid amount to confirm it routes to dossier validation, not subscription)
      const snapshotConfused = {
        merchant_id: merchantId,
        m_payment_id: 'ord_confused_1',
        payment_status: 'COMPLETE',
        amount_gross: '1.00',
        custom_str1: 'tenant-victim',
        custom_str2: 'enterprise',
        custom_str3: 'TIER_1_FACTUAL',
      };
      const resSnapshotConfused = await fetch(`${base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...snapshotConfused,
          signature: signPayFastPayload(snapshotConfused, testFakeSalt),
        }),
      });
      assert.equal(resSnapshotConfused.status, 400);
      const bodySnapshotConfused = (await resSnapshotConfused.json()) as {
        code?: string;
        subscription?: unknown;
        entitlementToken?: string;
      };
      assert.equal(bodySnapshotConfused.code, 'AMOUNT_MISMATCH');
      assert.equal(bodySnapshotConfused.subscription, undefined);
      assert.equal(bodySnapshotConfused.entitlementToken, undefined);

      // 5e. Underpaid snapshot webhook on /api/commercial/webhook/payment -> 400 AMOUNT_MISMATCH
      const underpaidCommercial = {
        merchant_id: merchantId,
        m_payment_id: 'ord_underpaid_comm_1',
        payment_status: 'COMPLETE',
        amount_gross: '1.00',
        email_address: 'attacker@example.com',
        custom_str1: '55443',
        custom_str2: 'Claremont',
        custom_str3: 'TIER_1_FACTUAL',
      };
      const resUnderpaidCommercial = await fetch(`${base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...underpaidCommercial,
          signature: signPayFastPayload(underpaidCommercial, testFakeSalt),
        }),
      });
      assert.equal(resUnderpaidCommercial.status, 400);
      const bodyUnderpaidCommercial = (await resUnderpaidCommercial.json()) as {
        code?: string;
        entitlementToken?: string;
      };
      assert.equal(bodyUnderpaidCommercial.code, 'AMOUNT_MISMATCH');
      assert.equal(bodyUnderpaidCommercial.entitlementToken, undefined);
    } finally {
      child.kill('SIGTERM');
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
      }
    }
  });
});
