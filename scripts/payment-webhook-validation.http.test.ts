/**
 * ============================================================
 * FILE: scripts/payment-webhook-validation.http.test.ts
 * PURPOSE:
 *   Live HTTP regression tests verifying that POST /api/commercial/webhook/payment
 *   and POST /api/billing/webhook reject underpaid, wrong-merchant, wrong-currency,
 *   and mismatched-session PayFast ITNs with HTTP 400 before PDF generation,
 *   ledger writes, or entitlement token minting, while accepting legitimate R199,
 *   R450, persisted R251 upgrade, and exact-price subscription ITNs idempotently.
 *
 * RESPONSIBILITIES:
 *   - Exercise live Express server with a loopback gRPC Firestore mock
 *   - Verify signed R1.00 + wrong merchant_id PayFast ITN returns HTTP 400 on both routes
 *   - Verify underpaid R1.00 / R199.00 for TIER_2_FEASIBILITY returns HTTP 400
 *   - Verify wrong currency (USD) and omitted amount_gross return HTTP 400
 *   - Verify underpaid subscription ITN returns HTTP 400
 *   - Verify legitimate R199, R450, R251 upgrade, and R299 Pro subscription ITNs return HTTP 200
 *
 * ARCHITECTURE ROLE:
 *   Security regression gate for CWE-840 payment webhook validation.
 *
 * KEY ELEMENTS:
 *   - Local gRPC Firestore v1 mock server (RunQuery, BatchGetDocuments, BeginTransaction, Commit)
 *   - Live Express server spawned via tsx with configured PayFast test credentials
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:crypto, node:net, node:fs, node:path
 *   - @grpc/grpc-js, @grpc/proto-loader
 *
 * DATA FLOW:
 *   Signed PayFast ITN HTTP requests -> local Express server -> gRPC Firestore mock -> assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for payment webhook amount, merchant, currency, and session validation.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
};
const PROJECT_ID = firebaseConfig.projectId;
const MERCHANT_ID = '10000100';
const MERCHANT_KEY = 'test_merchant_key_webhook_validation';
const PASSPHRASE = 'test_passphrase_webhook_validation';
const HMAC_SECRET = 'test_hmac_secret_webhook_validation_regression_only';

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

function signPayFastPayload(fields: Record<string, string>): Record<string, string> {
  const paramString =
    Object.keys(fields)
      .filter((k) => fields[k] !== undefined && fields[k] !== null && String(fields[k]).trim() !== '')
      .sort()
      .map((k) => `${k}=${encodeURIComponent(String(fields[k]).trim()).replace(/%20/g, '+')}`)
      .join('&') + `&passphrase=${encodeURIComponent(PASSPHRASE.trim()).replace(/%20/g, '+')}`;
  const signature = crypto.createHash('md5').update(paramString).digest('hex');
  return { ...fields, signature };
}

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (val === null || val === undefined) return { nullValue: 0 };
  return { stringValue: String(val) };
}

function fromFirestoreValue(val: Record<string, any> | undefined): unknown {
  if (!val) return null;
  if (val.stringValue !== undefined) return val.stringValue;
  if (val.booleanValue !== undefined) return val.booleanValue;
  if (val.integerValue !== undefined) return Number(val.integerValue);
  if (val.doubleValue !== undefined) return Number(val.doubleValue);
  if (val.nullValue !== undefined) return null;
  return null;
}

function toFirestoreFields(obj: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(obj)) {
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

function fromFirestoreFields(fields: Record<string, Record<string, any>> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

async function startMockFirestoreGrpcServer() {
  const protoRoot = path.resolve(process.cwd(), 'node_modules/@google-cloud/firestore/build/protos');
  const firestoreProtoPath = path.join(protoRoot, 'google/firestore/v1/firestore.proto');
  const packageDef = protoLoader.loadSync(firestoreProtoPath, {
    keepCase: false,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
    includeDirs: [protoRoot],
  });
  const protoDescriptor = grpc.loadPackageDefinition(packageDef) as any;
  const firestoreService = protoDescriptor.google.firestore.v1.Firestore.service;

  const store = new Map<string, Record<string, unknown>>();
  const committedWrites: string[] = [];

  // Seed a persisted R251 upgrade checkout session
  store.set('commercial_checkout_sessions/pf_ord_upgrade_session_01', {
    sessionId: 'pf_ord_upgrade_session_01',
    reference: 'ord_upgrade_session_01',
    expectedAmountZar: 251,
    currency: 'ZAR',
    profile: 'TIER_2_FEASIBILITY',
    erfNumber: '1029',
    suburb: 'Camps Bay',
    sg26: 'C01600010000102900000',
    buyerEmail: 'upgrade@example.com',
    uid: null,
    isUpgrade: true,
    upgradeFromOrderId: 'ord_prior_tier1',
    status: 'PENDING',
    createdAt: new Date().toISOString(),
  });

  const dbPrefix = `projects/${PROJECT_ID}/databases/(default)/documents`;
  const nowTimestamp = { seconds: Math.floor(Date.now() / 1000), nanos: 0 };

  const extractKey = (fullName: string): string => {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  };

  const server = new grpc.Server();
  server.addService(firestoreService, {
    BeginTransaction: (_call: any, callback: any) => {
      callback(null, { transaction: Buffer.from(`tx_${Date.now()}_${Math.random()}`) });
    },
    Rollback: (_call: any, callback: any) => {
      callback(null, {});
    },
    Commit: (call: any, callback: any) => {
      const writes: any[] = call.request?.writes || [];
      const writeResults = [];
      for (const write of writes) {
        if (write.update?.name) {
          const key = extractKey(write.update.name);
          const nextData = fromFirestoreFields(write.update.fields);
          const isMerge = Array.isArray(write.updateMask?.fieldPaths) && write.updateMask.fieldPaths.length > 0;
          if (isMerge && store.has(key)) {
            store.set(key, { ...store.get(key), ...nextData });
          } else {
            store.set(key, nextData);
          }
          committedWrites.push(key);
        }
        writeResults.push({ updateTime: nowTimestamp });
      }
      callback(null, { writeResults, commitTime: nowTimestamp });
    },
    RunQuery: (call: any) => {
      call.write({ readTime: nowTimestamp });
      call.end();
    },
    BatchGetDocuments: (call: any) => {
      const requested: string[] = call.request?.documents || [];
      const newTxBytes = call.request?.newTransaction
        ? Buffer.from(`tx_${Date.now()}_${Math.random()}`)
        : undefined;
      for (let i = 0; i < requested.length; i++) {
        const fullName = requested[i];
        const key = extractKey(fullName);
        const found = store.get(key);
        const txField = i === 0 && newTxBytes ? { transaction: newTxBytes } : {};
        if (found) {
          call.write({
            ...txField,
            found: {
              name: fullName,
              fields: toFirestoreFields(found),
              createTime: nowTimestamp,
              updateTime: nowTimestamp,
            },
            readTime: nowTimestamp,
          });
        } else {
          call.write({ ...txField, missing: fullName, readTime: nowTimestamp });
        }
      }
      call.end();
    },
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.bindAsync(
      '127.0.0.1:0',
      grpc.ServerCredentials.createInsecure(),
      (err, boundPort) => {
        if (err) reject(err);
        else resolve(boundPort);
      }
    );
  });

  return {
    host: `127.0.0.1:${port}`,
    store,
    committedWrites,
    close: () =>
      new Promise<void>((resolve) => {
        server.tryShutdown(() => resolve());
      }),
  };
}

async function startServer(firestoreEmulatorHost: string) {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    GOOGLE_CLOUD_PROJECT: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: firestoreEmulatorHost,
    GCE_METADATA_HOST: '127.0.0.1:1',
    PAYFAST_MERCHANT_ID: MERCHANT_ID,
    PAYFAST_MERCHANT_KEY: MERCHANT_KEY,
    PAYFAST_PASSPHRASE: PASSPHRASE,
    PAYFAST_SANDBOX: 'true',
    PAYMENT_HMAC_SECRET: HMAC_SECRET,
    APP_BASE_URL: 'https://capewise.co.za',
    PORT: String(port),
  };

  const stderrChunks: string[] = [];
  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr?.on('data', (chunk) => stderrChunks.push(String(chunk)));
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
    getStderr: () => stderrChunks.join(''),
    close: async () => {
      child.kill('SIGTERM');
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
      }
    },
  };
}

describe('Payment webhook amount, merchant_id, currency, and checkout session HTTP enforcement', () => {
  test(
    'rejects underpaid, wrong-merchant, wrong-currency, and underpaid-subscription ITNs with HTTP 400 and accepts valid payments',
    { timeout: 60000 },
    async () => {
      const firestore = await startMockFirestoreGrpcServer();
      const server = await startServer(firestore.host);

      try {
        // 1. Offline proof reproduction: signed R1.00 PayFast ITN with wrong merchant_id=99999999
        //    and TIER_2_FEASIBILITY must return HTTP 400 on BOTH webhook routes with no writes or tokens.
        const wrongMerchantUnderpaid = signPayFastPayload({
          merchant_id: '99999999',
          m_payment_id: 'ord_exploit_1',
          pf_payment_id: '9000001',
          payment_status: 'COMPLETE',
          amount_gross: '1.00',
          email_address: 'attacker@example.com',
          custom_str1: '1029',
          custom_str2: 'Camps Bay',
          custom_str3: 'TIER_2_FEASIBILITY',
        });

        for (const route of ['/api/commercial/webhook/payment', '/api/billing/webhook']) {
          const res = await fetch(`${server.base}${route}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(wrongMerchantUnderpaid),
          });
          assert.equal(res.status, 400, `${route} must reject wrong merchant_id with HTTP 400`);
          const body = (await res.json()) as Record<string, unknown>;
          assert.equal(body.entitlementToken, undefined, `${route} must not mint entitlementToken`);
          assert.equal(body.sealId, undefined, `${route} must not generate a sealed PDF`);
        }

        // 2. Signed PayFast ITN with valid merchant_id=10000100 but underpaid (R1.00 and R199.00) for TIER_2_FEASIBILITY
        for (const amountGross of ['1.00', '199.00']) {
          const underpaidTier2 = signPayFastPayload({
            merchant_id: MERCHANT_ID,
            m_payment_id: `ord_underpaid_${amountGross.replace('.', '_')}`,
            pf_payment_id: `900001_${amountGross.replace('.', '_')}`,
            payment_status: 'COMPLETE',
            amount_gross: amountGross,
            email_address: 'attacker@example.com',
            custom_str1: '1029',
            custom_str2: 'Camps Bay',
            custom_str3: 'TIER_2_FEASIBILITY',
          });

          for (const route of ['/api/commercial/webhook/payment', '/api/billing/webhook']) {
            const res = await fetch(`${server.base}${route}`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(underpaidTier2),
            });
            const body = (await res.json()) as Record<string, unknown>;
            assert.equal(
              res.status,
              400,
              `${route} must reject amount_gross=${amountGross} for TIER_2_FEASIBILITY with HTTP 400 (body=${JSON.stringify(body)}, stderr=${server.getStderr().slice(-600)})`
            );
            assert.equal(body.entitlementToken, undefined);
            assert.equal(body.sealId, undefined);
          }
        }

        // 3. Wrong currency (USD) must return HTTP 400 on both routes even with 450.00
        const wrongCurrency = signPayFastPayload({
          merchant_id: MERCHANT_ID,
          m_payment_id: 'ord_wrong_currency_1',
          pf_payment_id: '9000020',
          payment_status: 'COMPLETE',
          amount_gross: '450.00',
          currency: 'USD',
          email_address: 'attacker@example.com',
          custom_str1: '1029',
          custom_str2: 'Camps Bay',
          custom_str3: 'TIER_2_FEASIBILITY',
        });
        for (const route of ['/api/commercial/webhook/payment', '/api/billing/webhook']) {
          const res = await fetch(`${server.base}${route}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(wrongCurrency),
          });
          assert.equal(res.status, 400, `${route} must reject non-ZAR currency with HTTP 400`);
          const body = (await res.json()) as Record<string, unknown>;
          assert.equal(body.entitlementToken, undefined);
        }

        // 4. Omitted amount_gross on /api/billing/webhook must return HTTP 400 (no || 199 fallback)
        const omittedAmount = signPayFastPayload({
          merchant_id: MERCHANT_ID,
          m_payment_id: 'ord_missing_amount_1',
          pf_payment_id: '9000030',
          payment_status: 'COMPLETE',
          email_address: 'attacker@example.com',
          custom_str1: 'user_1',
          custom_str2: 'C01600010000102900000',
          custom_str3: 'TIER_1_FACTUAL',
        });
        const omittedRes = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(omittedAmount),
        });
        assert.equal(omittedRes.status, 400, '/api/billing/webhook must reject omitted amount_gross');
        assert.equal(((await omittedRes.json()) as Record<string, unknown>).entitlementToken, undefined);

        // 5. Underpaid subscription ITN on /api/billing/webhook must return HTTP 400
        const underpaidSub = signPayFastPayload({
          merchant_id: MERCHANT_ID,
          m_payment_id: 'sub_underpaid_1',
          pf_payment_id: '9000040',
          payment_status: 'COMPLETE',
          amount_gross: '1.00',
          custom_str1: 'tenant_underpaid',
          custom_str2: 'pro',
          custom_str3: 'subscription',
        });
        const underpaidSubRes = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(underpaidSub),
        });
        assert.equal(underpaidSubRes.status, 400, '/api/billing/webhook must reject underpaid subscription ITN');

        // Confirm zero Firestore writes occurred across all rejected requests
        assert.equal(
          firestore.committedWrites.length,
          0,
          `rejected webhooks must never write to Firestore, saw: ${firestore.committedWrites.join(', ')}`
        );

        // 6. Legitimate R199.00 TIER_1_FACTUAL on /api/billing/webhook succeeds and is idempotent
        const validTier1 = signPayFastPayload({
          merchant_id: MERCHANT_ID,
          m_payment_id: 'ord_valid_tier1_1',
          pf_payment_id: '9000101',
          payment_status: 'COMPLETE',
          amount_gross: '199.00',
          email_address: 'buyer@example.com',
          custom_str1: 'user_buyer_1',
          custom_str2: 'C01600010000102900000',
          custom_str3: 'TIER_1_FACTUAL',
        });
        const tier1First = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validTier1),
        });
        assert.equal(tier1First.status, 200);
        const tier1Body1 = (await tier1First.json()) as Record<string, unknown>;
        assert.equal(tier1Body1.success, true);
        assert.equal(tier1Body1.alreadyProcessed, false);
        assert.ok(typeof tier1Body1.entitlementToken === 'string' && tier1Body1.entitlementToken.length > 0);

        const tier1Replay = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validTier1),
        });
        assert.equal(tier1Replay.status, 200);
        const tier1Body2 = (await tier1Replay.json()) as Record<string, unknown>;
        assert.equal(tier1Body2.alreadyProcessed, true);
        assert.equal(tier1Body2.entitlementToken, tier1Body1.entitlementToken);

        // 7. Legitimate R450.00 TIER_2_FEASIBILITY on /api/billing/webhook succeeds
        const validTier2 = signPayFastPayload({
          merchant_id: MERCHANT_ID,
          m_payment_id: 'ord_valid_tier2_1',
          pf_payment_id: '9000102',
          payment_status: 'COMPLETE',
          amount_gross: '450.00',
          email_address: 'developer@example.com',
          custom_str1: 'user_dev_1',
          custom_str2: 'C01600010000102900000',
          custom_str3: 'TIER_2_FEASIBILITY',
        });
        const tier2Res = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validTier2),
        });
        assert.equal(tier2Res.status, 200);
        const tier2Body = (await tier2Res.json()) as Record<string, unknown>;
        assert.equal(tier2Body.success, true);
        assert.ok(typeof tier2Body.entitlementToken === 'string' && tier2Body.entitlementToken.length > 0);

        // 8. Legitimate R251.00 upgrade against persisted checkout session succeeds
        const validUpgrade = signPayFastPayload({
          merchant_id: MERCHANT_ID,
          m_payment_id: 'ord_upgrade_session_01',
          pf_payment_id: '9000103',
          payment_status: 'COMPLETE',
          amount_gross: '251.00',
          email_address: 'upgrade@example.com',
          custom_str1: 'user_upgrade_1',
          custom_str2: 'C01600010000102900000',
          custom_str3: 'TIER_2_FEASIBILITY',
        });
        const upgradeRes = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validUpgrade),
        });
        assert.equal(upgradeRes.status, 200);
        const upgradeBody = (await upgradeRes.json()) as Record<string, unknown>;
        assert.equal(upgradeBody.success, true);
        assert.ok(typeof upgradeBody.entitlementToken === 'string' && upgradeBody.entitlementToken.length > 0);

        // 9. Legitimate R299.00 Pro subscription ITN on /api/billing/webhook succeeds & stays idempotent
        const validSub = signPayFastPayload({
          merchant_id: MERCHANT_ID,
          m_payment_id: 'sub_pro_valid_1',
          pf_payment_id: '9000104',
          payment_status: 'COMPLETE',
          amount_gross: '299.00',
          custom_str1: 'tenant_pro_valid',
          custom_str2: 'pro',
          custom_str3: 'subscription',
          token: 'pf_sub_tok_valid_1',
        });
        const subRes1 = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validSub),
        });
        assert.equal(subRes1.status, 200);
        const subBody1 = (await subRes1.json()) as { success?: boolean; alreadyProcessed?: boolean; subscription?: { planId?: string } };
        assert.equal(subBody1.success, true);
        assert.equal(subBody1.alreadyProcessed, false);
        assert.equal(subBody1.subscription?.planId, 'pro');

        const subRes2 = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validSub),
        });
        assert.equal(subRes2.status, 200);
        const subBody2 = (await subRes2.json()) as { success?: boolean; alreadyProcessed?: boolean };
        assert.equal(subBody2.alreadyProcessed, true);
      } finally {
        await server.close();
        await firestore.close();
      }
    }
  );
});
