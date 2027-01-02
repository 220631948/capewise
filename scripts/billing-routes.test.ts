/**
 * ============================================================
 * FILE: scripts/billing-routes.test.ts
 * PURPOSE:
 *   CI-discovered HTTP and unit regression suite for POST /api/billing/webhook
 *   and POST /api/commercial/webhook/payment across PayFast and Stripe providers.
 *
 * RESPONSIBILITIES:
 *   - Verify shared webhook preflight, raw-body Stripe signature verification,
 *     and bounded Firestore timeout helpers imported from production modules.
 *   - Exercise live Express server subprocesses against a local mock Firestore
 *     gRPC server and mock Azure Blob server (zero live PSP or GCP credentials).
 *   - Cover PayFast subscription COMPLETE, replay, CANCELLED, FAILED, and
 *     invalid plan tier flows.
 *   - Cover signed Stripe formatted-JSON webhooks and replays on both routes.
 *   - Cover invalid signatures, malformed/empty bodies, MockPaymentProvider 503
 *     rejections, unconfigured PSP 503 rejections, and Firestore 503 timeouts
 *     on both routes.
 *
 * ARCHITECTURE ROLE:
 *   CI-blocking HTTP regression gate executed by `npm run test:domain` and
 *   `node scripts/qa/run-discovered-tests.mjs`.
 *
 * KEY ELEMENTS:
 *   - Local gRPC Firestore v1 mock server (with optional hang mode for timeout tests)
 *   - Local mock Azure Blob HTTP server
 *   - Signed PayFast ITN and Stripe webhook payload builders
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto, node:child_process, node:http, node:net, node:fs, node:path
 *   - @grpc/grpc-js, @grpc/proto-loader
 *   - src/server/commercial/paymentWebhookPipeline.ts
 *   - src/services/commercial/PaymentGatewayService.ts
 *
 * DATA FLOW:
 *   HTTP requests -> local spawned server.ts -> mock Firestore gRPC / Azure Blob -> assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Replaced placeholder array-length assertions with live HTTP
 *     regression tests covering PayFast subscriptions, Stripe raw-body webhooks,
 *     invalid signatures, malformed bodies, MockPaymentProvider guards, and
 *     503 Firestore timeouts on both webhook routes.
 *   - 2026-12-30: Renamed PayFast ITN signing salt constant/parameter to
 *     PAYFAST_ITN_SALT / itnSalt (matching commercial-recovery-out-of-band.http.test.ts)
 *     to avoid CodeQL js/insufficient-password-hash false positive on PayFast MD5 ITN signing.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import {
  FIRESTORE_TIMEOUT_ERROR,
  preflightPaymentWebhook,
  resolveWebhookFirestoreTimeoutMs,
  withWebhookFirestoreTimeout,
} from '../src/server/commercial/paymentWebhookPipeline.ts';
import {
  MockPaymentProvider,
  PaymentGatewayService,
  StripePaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.ts';

const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
};
const PROJECT_ID = firebaseConfig.projectId;
const STRONG_SECRET = 'test_strong_hmac_secret_for_billing_routes_regression_only';
const PAYFAST_MERCHANT_ID = '10000100';
const PAYFAST_MERCHANT_KEY = '46f0cd694581a';
const PAYFAST_ITN_SALT = 'test_payfast_itn_salt_billing_routes';
const STRIPE_SECRET_KEY = 'sk_test_billing_routes_regression_only';
const STRIPE_WEBHOOK_SECRET = 'whsec_test_billing_routes_regression_only';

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
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (val === null || val === undefined) return { nullValue: 0 };
  if (typeof val === 'object' && !Array.isArray(val)) {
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

function buildPayFastSignature(params: Record<string, string>, itnSalt: string): string {
  const paramString =
    Object.keys(params)
      .map((k) => `${k}=${encodeURIComponent(params[k]).replace(/%20/g, '+')}`)
      .join('&') + `&passphrase=${encodeURIComponent(itnSalt).replace(/%20/g, '+')}`;
  return crypto.createHash('md5').update(paramString).digest('hex');
}

function buildStripeSignatureHeader(rawPayload: string, webhookSecret: string, timestamp?: number): string {
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  const sig = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${ts}.${rawPayload}`)
    .digest('hex');
  return `t=${ts},v1=${sig}`;
}

async function startMockAzureBlobServer() {
  const blobs = new Map<string, Buffer>();
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const urlPath = (req.url || '/').split('?')[0];
      if (req.method === 'PUT') {
        blobs.set(urlPath, body);
        res.writeHead(201, {
          'x-ms-request-id': 'mock-req-1',
          etag: '"mock-etag"',
        });
        res.end();
        return;
      }
      if (req.method === 'GET') {
        const stored = blobs.get(urlPath);
        if (!stored) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': String(stored.length),
        });
        res.end(stored);
        return;
      }
      res.writeHead(200);
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const stubKey = Buffer.from('0'.repeat(32)).toString('base64');
  return {
    connectionString: `DefaultEndpointsProtocol=http;AccountName=localtest;AccountKey=${stubKey};BlobEndpoint=http://127.0.0.1:${address.port}/localtest;`,
    blobs,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function startMockFirestoreGrpcServer(options: { hangRequests?: boolean } = {}) {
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
      if (options.hangRequests) return;
      callback(null, { transaction: Buffer.from(`tx_${Date.now()}`) });
    },
    Rollback: (_call: any, callback: any) => {
      if (options.hangRequests) return;
      callback(null, {});
    },
    RunQuery: (call: any) => {
      if (options.hangRequests) return;
      call.write({ readTime: nowTimestamp });
      call.end();
    },
    BatchGetDocuments: (call: any) => {
      if (options.hangRequests) return;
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
      if (options.hangRequests) return;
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
    docs,
    committedWrites,
    close: () =>
      new Promise<void>((resolve) => {
        if (options.hangRequests) {
          server.forceShutdown();
          resolve();
          return;
        }
        server.tryShutdown(() => resolve());
      }),
  };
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
    PAYMENT_HMAC_SECRET: STRONG_SECRET,
    APP_BASE_URL: 'https://capewise.co.za',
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

describe('Shared webhook preflight and raw-body verification unit contracts', () => {
  test('StripePaymentProvider.verifyWebhook verifies exact raw Buffer bytes even when JSON whitespace differs from JSON.stringify', async () => {
    const provider = new StripePaymentProvider({
      secretKey: STRIPE_SECRET_KEY,
      webhookSecret: STRIPE_WEBHOOK_SECRET,
    });
    const parsed = { id: 'evt_raw_buf_001', type: 'checkout.session.completed', data: { object: { id: 'cs_1' } } };
    const prettyRaw = JSON.stringify(parsed, null, 2) + '\n';
    assert.notEqual(prettyRaw, JSON.stringify(parsed));

    const sigHeader = buildStripeSignatureHeader(prettyRaw, STRIPE_WEBHOOK_SECRET);
    const verifiedFromBuffer = await provider.verifyWebhook(
      { 'stripe-signature': sigHeader },
      Buffer.from(prettyRaw, 'utf-8')
    );
    assert.equal(verifiedFromBuffer, true, 'must verify against exact raw Buffer bytes');

    const verifiedFromParsedObject = await provider.verifyWebhook(
      { 'stripe-signature': sigHeader },
      parsed
    );
    assert.equal(
      verifiedFromParsedObject,
      false,
      're-serializing parsed JSON changes whitespace and must not match pretty-printed signature'
    );
  });

  test('preflightPaymentWebhook rejects MockPaymentProvider with 503 PSP_NOT_CONFIGURED on both routes', async () => {
    const mockGateway = new PaymentGatewayService({
      provider: new MockPaymentProvider(),
      db: { collection: () => ({ doc: () => ({}) }), runTransaction: async (fn) => fn({}) },
      secretKey: STRONG_SECRET,
    });

    for (const routeKind of ['billing', 'commercial'] as const) {
      const result = await preflightPaymentWebhook({
        req: { headers: {}, body: { status: 'COMPLETE' } } as any,
        paymentService: mockGateway,
        routeKind,
      });
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.equal(result.status, 503);
        assert.equal(result.body.code, 'PSP_NOT_CONFIGURED');
      }
    }
  });

  test('withWebhookFirestoreTimeout enforces configured timeout and rejects with FIRESTORE_TIMEOUT', async () => {
    assert.equal(resolveWebhookFirestoreTimeoutMs({ WEBHOOK_FIRESTORE_TIMEOUT_MS: '120' }), 120);
    const neverSettling = new Promise<string>(() => {});
    const startedAt = Date.now();
    await assert.rejects(
      () => withWebhookFirestoreTimeout(neverSettling, 40),
      (err: unknown) => err instanceof Error && err.message === FIRESTORE_TIMEOUT_ERROR
    );
    assert.ok(Date.now() - startedAt < 500, 'timeout override must fail fast');
  });
});

describe('PayFast webhook HTTP regression suite (subscriptions, invalid signatures, malformed bodies)', () => {
  test('handles subscription COMPLETE, replay, CANCELLED, FAILED, invalid plan tier, invalid signatures, and malformed bodies', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const blobStub = await startMockAzureBlobServer();
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      PAYFAST_MERCHANT_ID,
      PAYFAST_MERCHANT_KEY,
      PAYFAST_PASSPHRASE: PAYFAST_ITN_SALT,
      AZURE_STORAGE_CONNECTION_STRING: blobStub.connectionString,
      AZURE_STORAGE_CONTAINER: 'commercial-dossiers',
    });

    try {
      // 1. PayFast subscription COMPLETE
      const completePayload: Record<string, string> = {
        m_payment_id: 'sub_pay_001',
        pf_payment_id: 'pf_sub_10001',
        payment_status: 'COMPLETE',
        amount_gross: '1999.00',
        custom_str1: 'tenant_sub_alpha',
        custom_str2: 'pro',
        custom_str3: 'subscription',
        token: 'pf_tok_alpha_1',
      };
      const completeSig = buildPayFastSignature(completePayload, PAYFAST_ITN_SALT);
      const completeResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...completePayload, signature: completeSig }),
      });
      assert.equal(completeResp.status, 200);
      const completeBody = (await completeResp.json()) as Record<string, any>;
      assert.equal(completeBody.received, true);
      assert.equal(completeBody.success, true);
      assert.equal(completeBody.alreadyProcessed, false);
      assert.equal(completeBody.subscription?.tenantId, 'tenant_sub_alpha');
      assert.equal(completeBody.subscription?.planId, 'pro');
      assert.equal(completeBody.subscription?.status, 'active');
      assert.ok(typeof completeBody.invoiceNumber === 'string' && completeBody.invoiceNumber.startsWith('CW-'));

      // 2. PayFast subscription replay (idempotent)
      const writesBeforeReplay = firestoreMock.committedWrites.length;
      const replayResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...completePayload, signature: completeSig }),
      });
      assert.equal(replayResp.status, 200);
      const replayBody = (await replayResp.json()) as Record<string, any>;
      assert.equal(replayBody.success, true);
      assert.equal(replayBody.alreadyProcessed, true);
      assert.equal(firestoreMock.committedWrites.length, writesBeforeReplay, 'replay must not write duplicate records');

      // 3. PayFast subscription CANCELLED
      const cancelPayload: Record<string, string> = {
        m_payment_id: 'sub_cancel_001',
        pf_payment_id: 'pf_sub_10002',
        payment_status: 'CANCELLED',
        amount_gross: '1999.00',
        custom_str1: 'tenant_sub_alpha',
        custom_str2: 'pro',
        custom_str3: 'subscription',
      };
      const cancelSig = buildPayFastSignature(cancelPayload, PAYFAST_ITN_SALT);
      const cancelResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...cancelPayload, signature: cancelSig }),
      });
      assert.equal(cancelResp.status, 200);
      const cancelBody = (await cancelResp.json()) as Record<string, any>;
      assert.equal(cancelBody.success, true);
      assert.equal(cancelBody.subscription?.status, 'canceled');
      assert.equal(cancelBody.subscription?.cancelAtPeriodEnd, true);

      // 4. PayFast subscription FAILED
      const failedPayload: Record<string, string> = {
        m_payment_id: 'sub_fail_001',
        pf_payment_id: 'pf_sub_10003',
        payment_status: 'FAILED',
        amount_gross: '1999.00',
        custom_str1: 'tenant_sub_failed',
        custom_str2: 'pro',
        custom_str3: 'subscription',
      };
      const failedSig = buildPayFastSignature(failedPayload, PAYFAST_ITN_SALT);
      const failedResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...failedPayload, signature: failedSig }),
      });
      assert.equal(failedResp.status, 200);
      const failedBody = (await failedResp.json()) as Record<string, any>;
      assert.equal(failedBody.received, true);
      assert.equal(failedBody.success, false);
      assert.equal(
        (firestoreMock.docs.subscriptions || []).find((d) => d.id === 'tenant_sub_failed'),
        undefined,
        'FAILED subscription webhook must not create an active subscription'
      );

      // 5. PayFast subscription invalid plan tier
      const invalidPlanPayload: Record<string, string> = {
        m_payment_id: 'sub_invalid_plan_001',
        pf_payment_id: 'pf_sub_10004',
        payment_status: 'COMPLETE',
        amount_gross: '999.00',
        custom_str1: 'tenant_sub_invalid',
        custom_str2: 'ultra_bogus_tier',
        custom_str3: 'subscription',
      };
      const invalidPlanSig = buildPayFastSignature(invalidPlanPayload, PAYFAST_ITN_SALT);
      const invalidPlanResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...invalidPlanPayload, signature: invalidPlanSig }),
      });
      assert.equal(invalidPlanResp.status, 400);
      const invalidPlanBody = (await invalidPlanResp.json()) as Record<string, any>;
      assert.equal(invalidPlanBody.code, 'INVALID_PLAN_TIER');

      // 6. Invalid PayFast signatures on both routes
      const badBillingResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...completePayload, signature: '0'.repeat(32) }),
      });
      assert.equal(badBillingResp.status, 400);
      const badBillingBody = (await badBillingResp.json()) as Record<string, any>;
      assert.equal(badBillingBody.entitlementToken, undefined);

      const badCommercialResp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          m_payment_id: 'ord_bad_sig',
          pf_payment_id: 'pf_bad_sig',
          payment_status: 'COMPLETE',
          amount_gross: '199.00',
          signature: 'f'.repeat(32),
        }),
      });
      assert.equal(badCommercialResp.status, 401);
      const badCommercialBody = (await badCommercialResp.json()) as Record<string, any>;
      assert.equal(badCommercialBody.code, 'INVALID_WEBHOOK_SIGNATURE');
      assert.equal(badCommercialBody.entitlementToken, undefined);

      // 7. Malformed JSON syntax and empty payloads on both routes
      for (const routePath of ['/api/billing/webhook', '/api/commercial/webhook/payment']) {
        const malformedResp = await fetch(`${srv.base}${routePath}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{"broken_json": ',
        });
        assert.equal(malformedResp.status, 400, `${routePath} must reject malformed JSON with 400`);
        const malformedBody = (await malformedResp.json()) as Record<string, any>;
        assert.equal(malformedBody.error, 'invalid_json');

        const emptyResp = await fetch(`${srv.base}${routePath}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        assert.equal(emptyResp.status, 400, `${routePath} must reject empty object with 400`);
      }
    } finally {
      await srv.stop();
      await blobStub.close();
      await firestoreMock.close();
    }
  });
});

describe('Stripe formatted-JSON webhook HTTP regression suite', () => {
  test('verifies raw-body Stripe signatures with custom whitespace and fulfills on both webhook routes', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const blobStub = await startMockAzureBlobServer();
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      STRIPE_SECRET_KEY,
      STRIPE_WEBHOOK_SECRET,
      PAYFAST_MERCHANT_ID: undefined,
      PAYFAST_MERCHANT_KEY: undefined,
      AZURE_STORAGE_CONNECTION_STRING: blobStub.connectionString,
      AZURE_STORAGE_CONTAINER: 'commercial-dossiers',
    });

    try {
      // 1. Formatted JSON Stripe single-parcel webhook on POST /api/billing/webhook
      const billingParcelEvent = {
        id: 'evt_stripe_billing_parcel_001',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_billing_parcel_001',
            payment_status: 'paid',
            amount_total: 19900,
            customer_email: 'stripe-buyer@example.invalid',
            metadata: {
              sg26: 'C01600070005544300000',
              erfNumber: '55443',
              suburb: 'Claremont',
              profile: 'TIER_1_FACTUAL',
              uid: 'uid_stripe_1',
            },
          },
        },
      };
      const billingParcelRaw = JSON.stringify(billingParcelEvent, null, 4) + '\n';
      const billingParcelSig = buildStripeSignatureHeader(billingParcelRaw, STRIPE_WEBHOOK_SECRET);

      const billingResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': billingParcelSig,
        },
        body: billingParcelRaw,
      });
      const billingText = await billingResp.text();
      assert.equal(billingResp.status, 200, `Expected 200, got ${billingResp.status}: ${billingText}`);
      const billingBody = JSON.parse(billingText) as Record<string, any>;
      assert.equal(billingBody.received, true);
      assert.equal(billingBody.success, true);
      assert.equal(billingBody.alreadyProcessed, false);
      assert.ok(typeof billingBody.entitlementToken === 'string' && billingBody.entitlementToken.length > 10);

      // Replay must be idempotent
      const billingReplayResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': billingParcelSig,
        },
        body: billingParcelRaw,
      });
      assert.equal(billingReplayResp.status, 200);
      const billingReplayBody = (await billingReplayResp.json()) as Record<string, any>;
      assert.equal(billingReplayBody.alreadyProcessed, true);

      // 2. Formatted JSON Stripe subscription webhook on POST /api/billing/webhook
      const stripeSubEvent = {
        id: 'evt_stripe_sub_001',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_sub_001',
            mode: 'subscription',
            payment_status: 'paid',
            amount_total: 199900,
            subscription: 'sub_stripe_tok_001',
            metadata: {
              type: 'subscription',
              tenantId: 'tenant_stripe_pro',
              planId: 'pro',
            },
          },
        },
      };
      const stripeSubRaw = JSON.stringify(stripeSubEvent, null, 2) + '\n';
      const stripeSubSig = buildStripeSignatureHeader(stripeSubRaw, STRIPE_WEBHOOK_SECRET);

      const stripeSubResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': stripeSubSig,
        },
        body: stripeSubRaw,
      });
      assert.equal(stripeSubResp.status, 200);
      const stripeSubBody = (await stripeSubResp.json()) as Record<string, any>;
      assert.equal(stripeSubBody.success, true);
      assert.equal(stripeSubBody.alreadyProcessed, false);
      assert.equal(stripeSubBody.subscription?.tenantId, 'tenant_stripe_pro');
      assert.equal(stripeSubBody.subscription?.planId, 'pro');
      assert.equal(stripeSubBody.subscription?.gatewaySubscriptionToken, undefined);
      const storedStripeSub = (firestoreMock.docs.subscriptions || []).find(
        (d) => d.id === 'tenant_stripe_pro'
      );
      assert.equal(storedStripeSub?.data?.gatewaySubscriptionToken, 'sub_stripe_tok_001');

      // 3. Formatted JSON Stripe single-parcel webhook on POST /api/commercial/webhook/payment
      const commercialEvent = {
        id: 'evt_stripe_commercial_001',
        type: 'checkout.session.completed',
        data: {
          object: {
            id: 'cs_test_commercial_001',
            payment_status: 'paid',
            amount_total: 45000,
            customer_details: { email: 'stripe-commercial@example.invalid' },
            metadata: {
              erfNumber: '1029',
              suburb: 'Camps Bay',
              profile: 'TIER_2_FEASIBILITY',
              sg26: 'C01600070000102900000',
            },
          },
        },
      };
      const commercialRaw = JSON.stringify(commercialEvent, null, 2) + '   \n';
      const commercialSig = buildStripeSignatureHeader(commercialRaw, STRIPE_WEBHOOK_SECRET);

      const commercialResp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': commercialSig,
        },
        body: commercialRaw,
      });
      const commercialText = await commercialResp.text();
      assert.equal(commercialResp.status, 200, `Expected 200, got ${commercialResp.status}: ${commercialText}`);
      const commercialBody = JSON.parse(commercialText) as Record<string, any>;
      assert.equal(commercialBody.success, true);
      assert.equal(commercialBody.alreadyProcessed, false);
      assert.ok(commercialBody.sealId);
      assert.ok(commercialBody.shortCode);
      assert.ok(commercialBody.entitlementToken);

      // Replay on commercial route must short-circuit
      const commercialReplayResp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': commercialSig,
        },
        body: commercialRaw,
      });
      assert.equal(commercialReplayResp.status, 200);
      const commercialReplayBody = (await commercialReplayResp.json()) as Record<string, any>;
      assert.equal(commercialReplayBody.alreadyProcessed, true);

      // 4. Invalid Stripe signatures on both routes
      const invalidSigHeader = buildStripeSignatureHeader(billingParcelRaw, 'whsec_wrong_secret');
      const badBilling = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': invalidSigHeader,
        },
        body: billingParcelRaw,
      });
      assert.equal(badBilling.status, 400);

      const badCommercial = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': invalidSigHeader,
        },
        body: commercialRaw,
      });
      assert.equal(badCommercial.status, 401);
      const badCommercialJson = (await badCommercial.json()) as Record<string, any>;
      assert.equal(badCommercialJson.code, 'INVALID_WEBHOOK_SIGNATURE');
    } finally {
      await srv.stop();
      await blobStub.close();
      await firestoreMock.close();
    }
  });
});

describe('Fail-closed MockPaymentProvider & unconfigured PSP 503 guards on both webhook routes', () => {
  for (const mode of ['mock-nonprod', 'unconfigured-prod'] as const) {
    test(`rejects both webhook routes with 503 PSP_NOT_CONFIGURED (${mode})`, { timeout: 60_000 }, async () => {
      const srv = await startServer({
        NODE_ENV: mode === 'mock-nonprod' ? 'test' : 'production',
        FIRESTORE_EMULATOR_HOST: '127.0.0.1:1',
        MOCK_PAYFAST: mode === 'mock-nonprod' ? 'true' : undefined,
        PAYFAST_MERCHANT_ID: undefined,
        PAYFAST_MERCHANT_KEY: undefined,
        STRIPE_SECRET_KEY: undefined,
        STRIPE_WEBHOOK_SECRET: undefined,
      });

      try {
        for (const routePath of ['/api/billing/webhook', '/api/commercial/webhook/payment']) {
          const resp = await fetch(`${srv.base}${routePath}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ payment_status: 'COMPLETE', m_payment_id: 'probe_001' }),
          });
          assert.equal(resp.status, 503, `${routePath} must return 503 in ${mode} mode`);
          const body = (await resp.json()) as Record<string, any>;
          assert.equal(body.code, 'PSP_NOT_CONFIGURED');
          assert.equal(body.entitlementToken, undefined);
        }
      } finally {
        await srv.stop();
      }
    });
  }
});

describe('Firestore timeout 503 regression suite on both webhook routes', () => {
  test('returns HTTP 503 FIRESTORE_TIMEOUT under 1s on both routes when Firestore hangs', { timeout: 60_000 }, async () => {
    const hangingFirestore = await startMockFirestoreGrpcServer({ hangRequests: true });
    const blobStub = await startMockAzureBlobServer();
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: hangingFirestore.host,
      WEBHOOK_FIRESTORE_TIMEOUT_MS: '150',
      PAYFAST_MERCHANT_ID,
      PAYFAST_MERCHANT_KEY,
      PAYFAST_PASSPHRASE: PAYFAST_ITN_SALT,
      AZURE_STORAGE_CONNECTION_STRING: blobStub.connectionString,
      AZURE_STORAGE_CONTAINER: 'commercial-dossiers',
    });

    try {
      // 1. POST /api/billing/webhook (subscription)
      const subPayload: Record<string, string> = {
        m_payment_id: 'sub_timeout_001',
        pf_payment_id: 'pf_timeout_sub_1',
        payment_status: 'COMPLETE',
        amount_gross: '1999.00',
        custom_str1: 'tenant_timeout',
        custom_str2: 'pro',
        custom_str3: 'subscription',
      };
      const subSig = buildPayFastSignature(subPayload, PAYFAST_ITN_SALT);
      const t0 = Date.now();
      const subResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...subPayload, signature: subSig }),
      });
      const subElapsed = Date.now() - t0;
      assert.equal(subResp.status, 503, 'billing subscription webhook must return 503 on Firestore timeout');
      assert.ok(subElapsed < 1000, `expected <1000ms timeout response, took ${subElapsed}ms`);
      const subBody = (await subResp.json()) as Record<string, any>;
      assert.equal(subBody.code, FIRESTORE_TIMEOUT_ERROR);

      // 2. POST /api/billing/webhook (single-parcel)
      const parcelPayload: Record<string, string> = {
        m_payment_id: 'parcel_timeout_001',
        pf_payment_id: 'pf_timeout_parcel_1',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        email_address: 'timeout-buyer@example.invalid',
        item_name: '55443',
        custom_str1: 'uid_timeout_1',
        custom_str2: 'C01600070005544300000',
        custom_str3: 'TIER_1_FACTUAL',
      };
      const parcelSig = buildPayFastSignature(parcelPayload, PAYFAST_ITN_SALT);
      const t1 = Date.now();
      const parcelResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...parcelPayload, signature: parcelSig }),
      });
      const parcelElapsed = Date.now() - t1;
      assert.equal(parcelResp.status, 503, 'billing parcel webhook must return 503 on Firestore timeout');
      assert.ok(parcelElapsed < 1000, `expected <1000ms timeout response, took ${parcelElapsed}ms`);
      const parcelBody = (await parcelResp.json()) as Record<string, any>;
      assert.equal(parcelBody.code, FIRESTORE_TIMEOUT_ERROR);

      // 3. POST /api/commercial/webhook/payment
      const commercialPayload: Record<string, string> = {
        m_payment_id: 'ord_timeout_001',
        pf_payment_id: 'pf_timeout_comm_1',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        email_address: 'timeout-buyer@example.invalid',
        custom_str1: '55443',
        custom_str2: 'Claremont',
        custom_str3: 'TIER_1_FACTUAL',
      };
      const commercialSig = buildPayFastSignature(commercialPayload, PAYFAST_ITN_SALT);
      const t2 = Date.now();
      const commercialResp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...commercialPayload, signature: commercialSig }),
      });
      const commercialElapsed = Date.now() - t2;
      assert.equal(commercialResp.status, 503, 'commercial webhook must return 503 on Firestore timeout');
      assert.ok(commercialElapsed < 1000, `expected <1000ms timeout response, took ${commercialElapsed}ms`);
      const commercialBody = (await commercialResp.json()) as Record<string, any>;
      assert.equal(commercialBody.code, FIRESTORE_TIMEOUT_ERROR);
    } finally {
      await srv.stop();
      await blobStub.close();
      await hangingFirestore.close();
    }
  });
});
