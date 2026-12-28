/**
 * ============================================================
 * FILE: scripts/billing-routes.test.ts
 * PURPOSE:
 *   Self-contained HTTP regression suite for both mounted payment webhook routes:
 *   POST /api/billing/webhook and POST /api/commercial/webhook/payment.
 *
 * RESPONSIBILITIES:
 *   - Verify signed PayFast ITN form payloads (dossier & subscription) succeed (200)
 *   - Verify signed Stripe raw-body JSON events with non-canonical whitespace
 *     verify exact wire bytes and succeed (200) on both webhook routes
 *   - Verify duplicate replay idempotency returns alreadyProcessed=true with
 *     the same entitlementToken without re-uploading artifacts
 *   - Verify malformed JSON bodies, empty bodies, and invalid signatures fail closed
 *     with 4xx and never issue an entitlementToken
 *   - Verify MockPaymentProvider is explicitly rejected with HTTP 503 PSP_NOT_CONFIGURED
 *     on both routes even in non-production mode with MOCK_PAYFAST=true
 *   - Verify Firestore hangs abort after 10 seconds with HTTP 503 FIRESTORE_TIMEOUT
 *     on both routes and never issue an entitlementToken
 *
 * ARCHITECTURE ROLE:
 *   CI-blocking HTTP regression gate registered in npm run test:domain and
 *   discovered by npm run test:all. Uses only local loopback stubs (gRPC Firestore v1
 *   mock + HTTP Azure Blob stub); makes zero remote network calls.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:crypto, node:fs,
 *     node:http, node:net, node:path, node:timers/promises
 *   - @grpc/grpc-js, @grpc/proto-loader
 * ============================================================
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
};
const PROJECT_ID = firebaseConfig.projectId;

const TEST_HMAC_SECRET = 'local-billing-webhook-hmac-signing-key-only';
const TEST_PAYFAST_MERCHANT_ID = '10000100';
const TEST_PAYFAST_MERCHANT_KEY = 'local-payfast-merchant-key';
const TEST_PAYFAST_SALT = 'local-payfast-salt';
const TEST_STRIPE_API_KEY = 'local-stripe-api-key';
const TEST_STRIPE_WEBHOOK_KEY = 'local-stripe-webhook-signing-key';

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

function signPayFastFields(fields: Record<string, string>, salt: string): Record<string, string> {
  const encodeEntry = (k: string) =>
    `${k}=${encodeURIComponent(String(fields[k]).trim()).replace(/%20/g, '+')}`;
  const nonEmptyKeys = Object.keys(fields).filter(
    (k) => fields[k] !== undefined && fields[k] !== null && String(fields[k]).trim() !== ''
  );
  const paramString =
    nonEmptyKeys.map(encodeEntry).join('&') +
    `&passphrase=${encodeURIComponent(salt.trim()).replace(/%20/g, '+')}`;
  const signature = crypto.createHash('md5').update(paramString).digest('hex');
  return { ...fields, signature };
}

function signStripeRawBody(rawBody: string, webhookKey: string): string {
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = crypto
    .createHmac('sha256', webhookKey)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return `t=${timestamp},v1=${digest}`;
}

async function startMockFirestoreGrpcServer(options: { hang?: boolean } = {}) {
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

  const docs = new Map<string, Record<string, unknown>>();
  let txCounter = 0;
  let hangMode = Boolean(options.hang);
  const openHangingCalls: Array<() => void> = [];

  const nowTimestamp = () => ({ seconds: Math.floor(Date.now() / 1000), nanos: 0 });

  const server = new grpc.Server();
  server.addService(firestoreService, {
    BeginTransaction: (_call: any, callback: any) => {
      if (hangMode) {
        openHangingCalls.push(() => callback(new Error('SHUTDOWN')));
        return;
      }
      txCounter += 1;
      callback(null, { transaction: Buffer.from(`tx_${txCounter}`, 'utf8') });
    },
    Rollback: (_call: any, callback: any) => {
      callback(null, {});
    },
    BatchGetDocuments: (call: any) => {
      if (hangMode) {
        openHangingCalls.push(() => {
          try {
            call.end();
          } catch {
            // ignore already-closed stream
          }
        });
        return;
      }
      const requested: string[] = call.request?.documents || [];
      const ts = nowTimestamp();
      let txId: Buffer | undefined;
      if (call.request?.newTransaction) {
        txCounter += 1;
        txId = Buffer.from(`tx_${txCounter}`, 'utf8');
      } else if (call.request?.transaction && call.request.transaction.length > 0) {
        txId = Buffer.from(call.request.transaction);
      }
      for (const fullName of requested) {
        const stored = docs.get(fullName);
        if (stored) {
          call.write({
            found: {
              name: fullName,
              fields: stored,
              createTime: ts,
              updateTime: ts,
            },
            ...(txId ? { transaction: txId } : {}),
            readTime: ts,
          });
        } else {
          call.write({
            missing: fullName,
            ...(txId ? { transaction: txId } : {}),
            readTime: ts,
          });
        }
      }
      call.end();
    },
    Commit: (call: any, callback: any) => {
      if (hangMode) {
        openHangingCalls.push(() => callback(new Error('SHUTDOWN')));
        return;
      }
      const writes = call.request?.writes || [];
      const ts = nowTimestamp();
      const writeResults = writes.map((w: any) => {
        if (w.update?.name) {
          const existing = docs.get(w.update.name) ?? {};
          const incoming = (w.update.fields ?? {}) as Record<string, unknown>;
          const nextFields =
            Array.isArray(w.updateMask?.fieldPaths) && w.updateMask.fieldPaths.length > 0
              ? { ...existing, ...incoming }
              : { ...incoming };
          docs.set(w.update.name, nextFields);
        }
        return { updateTime: ts };
      });
      callback(null, { writeResults, commitTime: ts });
    },
    RunQuery: (call: any) => {
      if (hangMode) {
        openHangingCalls.push(() => {
          try {
            call.end();
          } catch {
            // ignore
          }
        });
        return;
      }
      call.write({ readTime: nowTimestamp() });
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
    docs,
    setHang: (next: boolean) => {
      hangMode = next;
    },
    close: async () => {
      for (const release of openHangingCalls.splice(0)) {
        release();
      }
      server.forceShutdown();
    },
  };
}

async function startMockAzureBlobServer() {
  const uploads: Array<{ url: string; bytes: number }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      if (req.method === 'PUT') {
        const body = Buffer.concat(chunks);
        uploads.push({ url: req.url || '', bytes: body.length });
        res.writeHead(201, {
          etag: '"0x8D0000000000001"',
          'last-modified': new Date().toUTCString(),
          'x-ms-request-id': 'local-blob-req-1',
          'x-ms-version': '2023-11-03',
          'content-length': '0',
        });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');

  const dummyKey = Buffer.alloc(32, 0x41).toString('base64');
  const connectionString =
    `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;` +
    `AccountKey=${dummyKey};BlobEndpoint=http://127.0.0.1:${address.port}/devstoreaccount1;`;

  return {
    connectionString,
    uploads,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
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
    PORT: String(port),
    ...extraEnv,
  };

  for (const [k, v] of Object.entries(env)) {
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
  assert.ok(ready, 'local Express server must start');

  return {
    base,
    stop: async () => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        const exited = await Promise.race([
          new Promise<boolean>((resolve) => child.once('exit', () => resolve(true))),
          delay(3000).then(() => false),
        ]);
        if (!exited && child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
          await new Promise<void>((resolve) => child.once('exit', () => resolve()));
        }
      }
    },
  };
}

describe('Mounted payment webhook HTTP regression suite', () => {
  test(
    'PayFast signed ITN, duplicate replay idempotency, malformed JSON, and invalid signature on both webhook routes',
    { timeout: 45000 },
    async () => {
      const firestore = await startMockFirestoreGrpcServer();
      const blobServer = await startMockAzureBlobServer();
      const server = await startServer({
        FIRESTORE_EMULATOR_HOST: firestore.host,
        PAYMENT_HMAC_SECRET: TEST_HMAC_SECRET,
        PAYFAST_MERCHANT_ID: TEST_PAYFAST_MERCHANT_ID,
        PAYFAST_MERCHANT_KEY: TEST_PAYFAST_MERCHANT_KEY,
        PAYFAST_PASSPHRASE: TEST_PAYFAST_SALT,
        AZURE_STORAGE_CONNECTION_STRING: blobServer.connectionString,
        AZURE_STORAGE_CONTAINER: 'commercial-test',
      });

      try {
        // 1. Signed PayFast ITN form payload on POST /api/billing/webhook (single-parcel dossier)
        const billingFields = signPayFastFields(
          {
            m_payment_id: 'ord_pf_billing_001',
            pf_payment_id: 'pf_billing_001',
            payment_status: 'COMPLETE',
            item_name: 'ERF_1042',
            amount_gross: '199.00',
            email_address: 'buyer-pf@example.invalid',
            custom_str1: 'user_pf_1',
            custom_str2: 'C0160000000000010000000000',
            custom_str3: 'TIER_1_FACTUAL',
          },
          TEST_PAYFAST_SALT
        );

        const billingRes1 = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(billingFields).toString(),
        });
        assert.equal(billingRes1.status, 200);
        const billingBody1 = (await billingRes1.json()) as {
          received?: boolean;
          success?: boolean;
          alreadyProcessed?: boolean;
          entitlementToken?: string;
        };
        assert.equal(billingBody1.received, true);
        assert.equal(billingBody1.success, true);
        assert.equal(billingBody1.alreadyProcessed, false);
        assert.equal(typeof billingBody1.entitlementToken, 'string');
        assert.ok((billingBody1.entitlementToken || '').includes('.'));

        // 2. Duplicate replay on POST /api/billing/webhook -> idempotent alreadyProcessed=true
        const billingRes2 = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(billingFields).toString(),
        });
        assert.equal(billingRes2.status, 200);
        const billingBody2 = (await billingRes2.json()) as {
          alreadyProcessed?: boolean;
          entitlementToken?: string;
        };
        assert.equal(billingBody2.alreadyProcessed, true);
        assert.equal(billingBody2.entitlementToken, billingBody1.entitlementToken);

        // 3. Signed PayFast subscription ITN on POST /api/billing/webhook + replay
        const subFields = signPayFastFields(
          {
            m_payment_id: 'sub_pf_001',
            pf_payment_id: 'pf_sub_001',
            payment_status: 'COMPLETE',
            amount_gross: '2999.00',
            email_address: 'admin-pf@example.invalid',
            custom_str1: 'tenant_pf_01',
            custom_str2: 'pro',
            custom_str3: 'subscription',
            subscription_type: '1',
          },
          TEST_PAYFAST_SALT
        );

        const subRes1 = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(subFields).toString(),
        });
        assert.equal(subRes1.status, 200);
        const subBody1 = (await subRes1.json()) as {
          success?: boolean;
          alreadyProcessed?: boolean;
          subscription?: { planId?: string; status?: string };
        };
        assert.equal(subBody1.success, true);
        assert.equal(subBody1.alreadyProcessed, false);
        assert.equal(subBody1.subscription?.planId, 'pro');
        assert.equal(subBody1.subscription?.status, 'active');

        const subRes2 = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(subFields).toString(),
        });
        assert.equal(subRes2.status, 200);
        const subBody2 = (await subRes2.json()) as { alreadyProcessed?: boolean };
        assert.equal(subBody2.alreadyProcessed, true);

        // 4. Signed PayFast ITN form payload on POST /api/commercial/webhook/payment
        const commercialFields = signPayFastFields(
          {
            m_payment_id: 'ord_pf_comm_001',
            pf_payment_id: 'pf_comm_001',
            payment_status: 'COMPLETE',
            amount_gross: '199.00',
            email_address: 'buyer-comm@example.invalid',
            custom_str1: 'ERF_1042',
            custom_str2: 'Claremont',
            custom_str3: 'TIER_1_FACTUAL',
            custom_str4: 'C0160000000000010000000000',
          },
          TEST_PAYFAST_SALT
        );

        const commRes1 = await fetch(`${server.base}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(commercialFields).toString(),
        });
        assert.equal(commRes1.status, 200);
        const commBody1 = (await commRes1.json()) as {
          success?: boolean;
          alreadyProcessed?: boolean;
          entitlementToken?: string;
          sealId?: string;
        };
        assert.equal(commBody1.success, true);
        assert.equal(commBody1.alreadyProcessed, false);
        assert.equal(typeof commBody1.entitlementToken, 'string');
        assert.equal(typeof commBody1.sealId, 'string');
        const uploadsAfterFirst = blobServer.uploads.length;
        assert.equal(uploadsAfterFirst, 1, 'first commercial webhook should upload one sealed PDF');

        // 5. Duplicate replay on POST /api/commercial/webhook/payment -> short-circuits without re-uploading PDF
        const commRes2 = await fetch(`${server.base}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams(commercialFields).toString(),
        });
        assert.equal(commRes2.status, 200);
        const commBody2 = (await commRes2.json()) as {
          alreadyProcessed?: boolean;
          entitlementToken?: string;
          sealId?: string;
        };
        assert.equal(commBody2.alreadyProcessed, true);
        assert.equal(commBody2.entitlementToken, commBody1.entitlementToken);
        assert.equal(commBody2.sealId, commBody1.sealId);
        assert.equal(
          blobServer.uploads.length,
          uploadsAfterFirst,
          'duplicate replay must not rebuild or re-upload PDF'
        );

        // 6. Malformed JSON bodies on both routes -> HTTP 400 invalid_json, no entitlementToken
        for (const routePath of ['/api/billing/webhook', '/api/commercial/webhook/payment']) {
          const malformedRes = await fetch(`${server.base}${routePath}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{"broken": [',
          });
          assert.equal(malformedRes.status, 400, `${routePath} must reject malformed JSON with 400`);
          const malformedBody = (await malformedRes.json()) as {
            error?: string;
            entitlementToken?: string;
          };
          assert.equal(malformedBody.error, 'invalid_json');
          assert.equal(malformedBody.entitlementToken, undefined);

          // Invalid signature -> 4xx, no entitlementToken
          const badSigRes = await fetch(`${server.base}${routePath}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              payment_status: 'COMPLETE',
              pf_payment_id: 'pf_bad_sig',
              signature: '00000000000000000000000000000000',
            }),
          });
          assert.ok(
            badSigRes.status === 400 || badSigRes.status === 401,
            `${routePath} must reject invalid signature with 400/401, got ${badSigRes.status}`
          );
          const badSigBody = (await badSigRes.json()) as { entitlementToken?: string };
          assert.equal(badSigBody.entitlementToken, undefined);
        }
      } finally {
        await server.stop();
        await blobServer.close();
        await firestore.close();
      }
    }
  );

  test(
    'Stripe signed raw-body events (with non-canonical whitespace) and replay idempotency on both webhook routes',
    { timeout: 45000 },
    async () => {
      const firestore = await startMockFirestoreGrpcServer();
      const blobServer = await startMockAzureBlobServer();
      const server = await startServer({
        FIRESTORE_EMULATOR_HOST: firestore.host,
        PAYMENT_HMAC_SECRET: TEST_HMAC_SECRET,
        STRIPE_SECRET_KEY: TEST_STRIPE_API_KEY,
        STRIPE_WEBHOOK_SECRET: TEST_STRIPE_WEBHOOK_KEY,
        AZURE_STORAGE_CONNECTION_STRING: blobServer.connectionString,
        AZURE_STORAGE_CONTAINER: 'commercial-test',
      });

      try {
        // Pretty-printed JSON with extra whitespace so JSON.stringify(req.body) would NOT match the HMAC.
        // This proves express.json({ verify }) preserved exact wire bytes for StripePaymentProvider.verifyWebhook.
        const billingStripeEvent = {
          id: 'evt_billing_raw_001',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'sess_billing_001',
              payment_status: 'paid',
              amount_total: 19900,
              customer_email: 'stripe-buyer@example.invalid',
              metadata: {
                reference: 'ord_stripe_billing_001',
                buyer_email: 'stripe-buyer@example.invalid',
                sg26: 'C0160000000000020000000000',
                profile: 'TIER_1_FACTUAL',
                erfNumber: 'ERF_2042',
                suburb: 'Sea Point',
                uid: 'user_stripe_1',
              },
            },
          },
        };
        const billingRawWireBody = JSON.stringify(billingStripeEvent, null, 2) + '\n';
        const billingSig = signStripeRawBody(billingRawWireBody, TEST_STRIPE_WEBHOOK_KEY);

        const billingRes1 = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': billingSig,
          },
          body: billingRawWireBody,
        });
        assert.equal(billingRes1.status, 200);
        const billingBody1 = (await billingRes1.json()) as {
          received?: boolean;
          success?: boolean;
          alreadyProcessed?: boolean;
          entitlementToken?: string;
        };
        assert.equal(billingBody1.received, true);
        assert.equal(billingBody1.success, true);
        assert.equal(billingBody1.alreadyProcessed, false);
        assert.equal(typeof billingBody1.entitlementToken, 'string');

        // Replay the same signed Stripe raw-body event -> idempotent
        const billingRes2 = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': billingSig,
          },
          body: billingRawWireBody,
        });
        assert.equal(billingRes2.status, 200);
        const billingBody2 = (await billingRes2.json()) as {
          alreadyProcessed?: boolean;
          entitlementToken?: string;
        };
        assert.equal(billingBody2.alreadyProcessed, true);
        assert.equal(billingBody2.entitlementToken, billingBody1.entitlementToken);

        // Signed Stripe raw-body event on POST /api/commercial/webhook/payment
        const commercialStripeEvent = {
          id: 'evt_commercial_raw_001',
          type: 'checkout.session.completed',
          data: {
            object: {
              id: 'sess_comm_001',
              payment_status: 'paid',
              amount_total: 45000,
              customer_email: 'stripe-comm@example.invalid',
              metadata: {
                reference: 'ord_stripe_comm_001',
                buyer_email: 'stripe-comm@example.invalid',
                erfNumber: 'ERF_3042',
                suburb: 'Newlands',
                profile: 'TIER_2_FEASIBILITY',
                sg26: 'C0160000000000030000000000',
                uid: 'user_stripe_2',
              },
            },
          },
        };
        const commercialRawWireBody = JSON.stringify(commercialStripeEvent, null, 2) + '\n';
        const commercialSig = signStripeRawBody(commercialRawWireBody, TEST_STRIPE_WEBHOOK_KEY);

        const commRes1 = await fetch(`${server.base}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': commercialSig,
          },
          body: commercialRawWireBody,
        });
        assert.equal(commRes1.status, 200);
        const commBody1 = (await commRes1.json()) as {
          success?: boolean;
          alreadyProcessed?: boolean;
          entitlementToken?: string;
          sealId?: string;
        };
        assert.equal(commBody1.success, true);
        assert.equal(commBody1.alreadyProcessed, false);
        assert.equal(typeof commBody1.entitlementToken, 'string');
        assert.equal(typeof commBody1.sealId, 'string');

        // Replay on commercial webhook -> alreadyProcessed=true
        const commRes2 = await fetch(`${server.base}/api/commercial/webhook/payment`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': commercialSig,
          },
          body: commercialRawWireBody,
        });
        assert.equal(commRes2.status, 200);
        const commBody2 = (await commRes2.json()) as {
          alreadyProcessed?: boolean;
          entitlementToken?: string;
        };
        assert.equal(commBody2.alreadyProcessed, true);
        assert.equal(commBody2.entitlementToken, commBody1.entitlementToken);

        // Tampered whitespace (signature computed over compact JSON, sent pretty-printed) must fail!
        const compactSig = signStripeRawBody(JSON.stringify(billingStripeEvent), TEST_STRIPE_WEBHOOK_KEY);
        const tamperedRes = await fetch(`${server.base}/api/billing/webhook`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'stripe-signature': compactSig,
          },
          body: billingRawWireBody,
        });
        assert.equal(tamperedRes.status, 400, 'signature over re-serialized JSON must not match wire bytes');
        const tamperedBody = (await tamperedRes.json()) as { entitlementToken?: string };
        assert.equal(tamperedBody.entitlementToken, undefined);
      } finally {
        await server.stop();
        await blobServer.close();
        await firestore.close();
      }
    }
  );

  test(
    'MockPaymentProvider is explicitly rejected with HTTP 503 PSP_NOT_CONFIGURED on both webhook routes in non-production',
    { timeout: 45000 },
    async () => {
      const firestore = await startMockFirestoreGrpcServer();
      const server = await startServer({
        NODE_ENV: 'development',
        FIRESTORE_EMULATOR_HOST: firestore.host,
        PAYMENT_HMAC_SECRET: TEST_HMAC_SECRET,
        MOCK_PAYFAST: 'true',
      });

      try {
        for (const routePath of ['/api/billing/webhook', '/api/commercial/webhook/payment']) {
          const res = await fetch(`${server.base}${routePath}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              payment_status: 'COMPLETE',
              pf_payment_id: 'mock_probe_001',
              custom_str1: 'ERF_1042',
            }),
          });
          assert.equal(res.status, 503, `${routePath} must reject MockPaymentProvider with HTTP 503`);
          const body = (await res.json()) as { code?: string; entitlementToken?: string };
          assert.equal(body.code, 'PSP_NOT_CONFIGURED');
          assert.equal(body.entitlementToken, undefined);
        }
      } finally {
        await server.stop();
        await firestore.close();
      }
    }
  );

  test(
    'Firestore hang triggers 10-second timeout and returns HTTP 503 FIRESTORE_TIMEOUT on both webhook routes',
    { timeout: 45000 },
    async () => {
      const firestore = await startMockFirestoreGrpcServer({ hang: true });
      const blobServer = await startMockAzureBlobServer();
      const server = await startServer({
        FIRESTORE_EMULATOR_HOST: firestore.host,
        PAYMENT_HMAC_SECRET: TEST_HMAC_SECRET,
        PAYFAST_MERCHANT_ID: TEST_PAYFAST_MERCHANT_ID,
        PAYFAST_MERCHANT_KEY: TEST_PAYFAST_MERCHANT_KEY,
        PAYFAST_PASSPHRASE: TEST_PAYFAST_SALT,
        AZURE_STORAGE_CONNECTION_STRING: blobServer.connectionString,
        AZURE_STORAGE_CONTAINER: 'commercial-test',
      });

      try {
        const billingFields = signPayFastFields(
          {
            m_payment_id: 'ord_timeout_billing',
            pf_payment_id: 'pf_timeout_billing',
            payment_status: 'COMPLETE',
            amount_gross: '199.00',
            email_address: 'timeout@example.invalid',
            custom_str1: 'user_timeout',
            custom_str2: 'C0160000000000090000000000',
            custom_str3: 'TIER_1_FACTUAL',
          },
          TEST_PAYFAST_SALT
        );

        const commercialFields = signPayFastFields(
          {
            m_payment_id: 'ord_timeout_comm',
            pf_payment_id: 'pf_timeout_comm',
            payment_status: 'COMPLETE',
            amount_gross: '199.00',
            email_address: 'timeout@example.invalid',
            custom_str1: 'ERF_9042',
            custom_str2: 'Claremont',
            custom_str3: 'TIER_1_FACTUAL',
          },
          TEST_PAYFAST_SALT
        );

        // Run both timeout probes in parallel so total wall time is ~10s instead of ~20s
        const [billingRes, commRes] = await Promise.all([
          fetch(`${server.base}/api/billing/webhook`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(billingFields).toString(),
          }),
          fetch(`${server.base}/api/commercial/webhook/payment`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(commercialFields).toString(),
          }),
        ]);

        assert.equal(billingRes.status, 503, '/api/billing/webhook must return 503 on FIRESTORE_TIMEOUT');
        const billingBody = (await billingRes.json()) as { code?: string; entitlementToken?: string };
        assert.equal(billingBody.code, 'FIRESTORE_TIMEOUT');
        assert.equal(billingBody.entitlementToken, undefined);

        assert.equal(
          commRes.status,
          503,
          '/api/commercial/webhook/payment must return 503 on FIRESTORE_TIMEOUT'
        );
        const commBody = (await commRes.json()) as { code?: string; entitlementToken?: string };
        assert.equal(commBody.code, 'FIRESTORE_TIMEOUT');
        assert.equal(commBody.entitlementToken, undefined);
      } finally {
        await server.stop();
        await blobServer.close();
        await firestore.close();
      }
    }
  );
});
