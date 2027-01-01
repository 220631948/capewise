/**
 * ============================================================
 * FILE: scripts/billing-credit-pack-webhook.http.test.ts
 * PURPOSE:
 *   Live HTTP regression tests verifying that POST /api/billing/webhook
 *   validates PayFast merchant_id and credit-pack amount_gross before writing
 *   to /credit_balances, /transactions, or /usage_ledger.
 *
 * RESPONSIBILITIES:
 *   - Reject underpaid credit-pack webhooks (e.g. amount_gross=1.00 for pack_50) with HTTP 400 AMOUNT_MISMATCH
 *   - Reject missing amount_gross credit-pack webhooks with HTTP 400 AMOUNT_MISMATCH
 *   - Reject mismatched or missing merchant_id PayFast ITNs with HTTP 400
 *   - Accept valid full-price pack_50 (2950.00) callbacks and grant credits idempotently
 *
 * ARCHITECTURE ROLE:
 *   Security regression gate for CWE-840 credit-pack webhook payment validation.
 *
 * KEY ELEMENTS:
 *   - Local gRPC Firestore v1 mock server (BeginTransaction, BatchGetDocuments, Commit)
 *   - Real Express server subprocess started from server.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto, node:child_process, node:fs, node:net, node:path
 *   - @grpc/grpc-js, @grpc/proto-loader
 *
 * DATA FLOW:
 *   Signed PayFast ITN HTTP POST -> local Express server -> gRPC Firestore mock -> assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to lock down credit-pack amount_gross and merchant_id webhook validation.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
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
const CONFIGURED_MERCHANT_ID = '10000100';
const TEST_PASSPHRASE = 'test_credit_pack_webhook_passphrase';
const TEST_HMAC_SECRET = 'test_strong_hmac_secret_for_credit_pack_webhook_regression_only';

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

function toFirestoreValue(val: unknown): Record<string, unknown> {
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (val === null || val === undefined) return { nullValue: 0 };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(toFirestoreValue) } };
  if (typeof val === 'object') {
    return { mapValue: { fields: toFirestoreFields(val as Record<string, unknown>) } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const fields: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(obj)) {
    fields[k] = toFirestoreValue(v);
  }
  return fields;
}

function fromFirestoreValue(val: any): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  if ('arrayValue' in val && Array.isArray(val.arrayValue?.values)) {
    return val.arrayValue.values.map(fromFirestoreValue);
  }
  if ('mapValue' in val && val.mapValue?.fields) {
    return fromFirestoreFields(val.mapValue.fields);
  }
  return undefined;
}

function fromFirestoreFields(fields: Record<string, any> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function buildPayFastSignature(params: Record<string, string>, passphrase: string): string {
  const paramString =
    Object.keys(params)
      .map((k) => `${k}=${encodeURIComponent(params[k]).replace(/%20/g, '+')}`)
      .join('&') + `&passphrase=${encodeURIComponent(passphrase).replace(/%20/g, '+')}`;
  return crypto.createHash('md5').update(paramString).digest('hex');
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

  const docs: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {};
  const committedWrites: Array<{ name: string; fields: Record<string, any> }> = [];
  const nowTimestamp = { seconds: Math.floor(Date.now() / 1000), nanos: 0 };

  const server = new grpc.Server();
  server.addService(firestoreService, {
    BeginTransaction: (_call: any, callback: any) => {
      callback(null, { transaction: Buffer.from(`tx_${Date.now()}`) });
    },
    Rollback: (_call: any, callback: any) => {
      callback(null, {});
    },
    BatchGetDocuments: (call: any) => {
      const requested: string[] = call.request?.documents || [];
      const txBytes = call.request?.newTransaction ? Buffer.from(`tx_${Date.now()}`) : undefined;
      for (let i = 0; i < requested.length; i++) {
        const fullName = requested[i];
        const parts = fullName.split('/');
        const docId = parts[parts.length - 1];
        const colId = parts[parts.length - 2];
        const found = (docs[colId] || []).find((d) => d.id === docId);
        const txField = i === 0 && txBytes ? { transaction: txBytes } : {};
        if (found) {
          call.write({
            found: {
              name: fullName,
              fields: toFirestoreFields(found.data),
              createTime: nowTimestamp,
              updateTime: nowTimestamp,
            },
            readTime: nowTimestamp,
            ...txField,
          });
        } else {
          call.write({ missing: fullName, readTime: nowTimestamp, ...txField });
        }
      }
      call.end();
    },
    Commit: (call: any, callback: any) => {
      const writes = call.request?.writes || [];
      const writeResults = writes.map((w: any) => {
        if (w.update) {
          committedWrites.push({
            name: w.update.name,
            fields: w.update.fields || {},
          });
          const parts = String(w.update.name || '').split('/');
          const docId = parts[parts.length - 1];
          const colId = parts[parts.length - 2];
          if (colId && docId) {
            if (!docs[colId]) docs[colId] = [];
            const decoded = fromFirestoreFields(w.update.fields);
            const existing = docs[colId].find((d) => d.id === docId);
            if (existing) {
              existing.data = { ...existing.data, ...decoded };
            } else {
              docs[colId].push({ id: docId, data: decoded });
            }
          }
        }
        return { updateTime: nowTimestamp };
      });
      callback(null, { writeResults, commitTime: nowTimestamp });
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
    projectId: PROJECT_ID,
    docs,
    committedWrites,
    close: () =>
      new Promise<void>((resolve) => {
        server.tryShutdown(() => resolve());
      }),
  };
}

async function startServer(extraEnv: Record<string, string>) {
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    GCE_METADATA_HOST: '127.0.0.1:1',
    PORT: String(port),
    PAYMENT_HMAC_SECRET: TEST_HMAC_SECRET,
    PAYFAST_MERCHANT_ID: CONFIGURED_MERCHANT_ID,
    PAYFAST_MERCHANT_KEY: '46f0cd694581a',
    PAYFAST_PASSPHRASE: TEST_PASSPHRASE,
    ...extraEnv,
  };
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

describe('POST /api/billing/webhook credit-pack amount and merchant_id validation', () => {
  test(
    'rejects underpaid, missing-amount, and mismatched-merchant callbacks with HTTP 400 and accepts valid full-price pack_50',
    { timeout: 60_000 },
    async () => {
      const firestoreMock = await startMockFirestoreGrpcServer();
      const srv = await startServer({
        FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      });

      try {
        const postWebhook = async (payload: Record<string, string>) => {
          const signature = buildPayFastSignature(payload, TEST_PASSPHRASE);
          const resp = await fetch(`${srv.base}/api/billing/webhook`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, signature }),
          });
          const body = (await resp.json()) as Record<string, unknown>;
          return { status: resp.status, body };
        };

        // 1. Combined proof case: wrong merchant_id AND underpaid amount_gross
        const combinedResp = await postWebhook({
          m_payment_id: 'cpk_underpaid_test_001',
          pf_payment_id: '900001',
          payment_status: 'COMPLETE',
          merchant_id: '99999999',
          amount_gross: '1.00',
          custom_str1: 'tenant_demo',
          custom_str2: 'pack_50',
          custom_str3: 'credit_pack',
        });
        assert.equal(combinedResp.status, 400, 'mismatched merchant + underpaid must return HTTP 400');

        // 2. Mismatched merchant_id even with full pack_50 amount
        const wrongMerchantResp = await postWebhook({
          m_payment_id: 'cpk_wrong_merchant_002',
          pf_payment_id: '900002',
          payment_status: 'COMPLETE',
          merchant_id: '99999999',
          amount_gross: '2950.00',
          custom_str1: 'tenant_demo',
          custom_str2: 'pack_50',
          custom_str3: 'credit_pack',
        });
        assert.equal(wrongMerchantResp.status, 400, 'mismatched merchant_id must return HTTP 400');

        // 3. Missing merchant_id with full pack_50 amount
        const missingMerchantResp = await postWebhook({
          m_payment_id: 'cpk_missing_merchant_003',
          pf_payment_id: '900003',
          payment_status: 'COMPLETE',
          amount_gross: '2950.00',
          custom_str1: 'tenant_demo',
          custom_str2: 'pack_50',
          custom_str3: 'credit_pack',
        });
        assert.equal(missingMerchantResp.status, 400, 'missing merchant_id must return HTTP 400');

        // 4. Valid merchant_id but underpaid amount_gross (1.00 vs R2950)
        const underpaidResp = await postWebhook({
          m_payment_id: 'cpk_underpaid_004',
          pf_payment_id: '900004',
          payment_status: 'COMPLETE',
          merchant_id: CONFIGURED_MERCHANT_ID,
          amount_gross: '1.00',
          custom_str1: 'tenant_demo',
          custom_str2: 'pack_50',
          custom_str3: 'credit_pack',
        });
        assert.equal(underpaidResp.status, 400, 'underpaid credit pack must return HTTP 400');
        assert.equal(underpaidResp.body.code, 'AMOUNT_MISMATCH');

        // 5. Valid merchant_id but missing amount_gross
        const missingAmountResp = await postWebhook({
          m_payment_id: 'cpk_missing_amount_005',
          pf_payment_id: '900005',
          payment_status: 'COMPLETE',
          merchant_id: CONFIGURED_MERCHANT_ID,
          custom_str1: 'tenant_demo',
          custom_str2: 'pack_50',
          custom_str3: 'credit_pack',
        });
        assert.equal(missingAmountResp.status, 400, 'missing amount_gross must return HTTP 400');
        assert.equal(missingAmountResp.body.code, 'AMOUNT_MISMATCH');

        // Verify zero Firestore writes occurred across all rejected webhooks
        assert.equal(
          firestoreMock.committedWrites.length,
          0,
          'no /credit_balances, /transactions, or /usage_ledger writes may occur on rejected webhooks'
        );
        assert.equal(firestoreMock.docs.credit_balances, undefined);
        assert.equal(firestoreMock.docs.transactions, undefined);
        assert.equal(firestoreMock.docs.usage_ledger, undefined);

        // 6. Valid full-price pack_50 (2950.00) with configured merchant_id -> HTTP 200 and 50 credits granted
        const validPayload: Record<string, string> = {
          m_payment_id: 'cpk_valid_006',
          pf_payment_id: '900006',
          payment_status: 'COMPLETE',
          merchant_id: CONFIGURED_MERCHANT_ID,
          amount_gross: '2950.00',
          custom_str1: 'tenant_demo',
          custom_str2: 'pack_50',
          custom_str3: 'credit_pack',
        };
        const validResp = await postWebhook(validPayload);
        assert.equal(validResp.status, 200, `valid full-price pack_50 must return HTTP 200: ${JSON.stringify(validResp.body)}`);
        assert.equal(validResp.body.received, true);
        assert.equal(validResp.body.success, true);
        assert.equal(validResp.body.alreadyProcessed, false);
        assert.equal(validResp.body.creditsGranted, 50);

        const balanceDoc = firestoreMock.docs.credit_balances?.find((d) => d.id === 'tenant_demo');
        assert.ok(balanceDoc, '/credit_balances/tenant_demo must exist after valid webhook');
        assert.equal(balanceDoc.data.balance, 50);
        assert.ok(
          firestoreMock.docs.transactions?.find((d) => d.id === 'tx_900006'),
          '/transactions/tx_900006 must be recorded'
        );
        assert.ok(
          firestoreMock.docs.usage_ledger?.find((d) => d.id === 'grant_900006'),
          '/usage_ledger/grant_900006 must be recorded'
        );

        // 7. Idempotent replay of the valid webhook must return HTTP 200 with 0 additional credits
        const replayResp = await postWebhook(validPayload);
        assert.equal(replayResp.status, 200);
        assert.equal(replayResp.body.alreadyProcessed, true);
        assert.equal(replayResp.body.creditsGranted, 0);
        assert.equal(
          firestoreMock.docs.credit_balances?.find((d) => d.id === 'tenant_demo')?.data.balance,
          50
        );
      } finally {
        await srv.stop();
        await firestoreMock.close();
      }
    }
  );
});
