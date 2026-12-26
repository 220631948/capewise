/**
 * ============================================================
 * FILE: scripts/commercial-recovery-out-of-band.http.test.ts
 * PURPOSE:
 *   Unit and live HTTP regression tests verifying that commercial dossier
 *   recovery links are delivered strictly out of band, that POST
 *   /api/commercial/recovery/request returns one uniform response for matched
 *   and unmatched requests (never returning verified: true, entitlementToken,
 *   or downloadUrl inline), and that per-email rate limiting and support-queue
 *   fallbacks operate without leaking purchase existence.
 *
 * RESPONSIBILITIES:
 *   - Test CommercialRecoveryEmailService (Resend, webhook, unconfigured fallback, error fallback)
 *   - Test RecoveryEmailRateLimiter sliding window behavior
 *   - Verify ReportRecoveryPage.tsx no longer renders inline download links
 *   - Exercise live Express server with a local gRPC Firestore mock serving
 *     report_seals (shortCode: CW-TEST9999) and PAID commercial_transactions
 *
 * ARCHITECTURE ROLE:
 *   Security regression gate for CWE-287 commercial recovery authorization.
 *
 * KEY ELEMENTS:
 *   - Local gRPC Firestore v1 mock server (RunQuery, BatchGetDocuments, Commit)
 *   - Local HTTP webhook receiver capturing out-of-band recovery emails
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:http, node:net, node:fs, node:path
 *   - @grpc/grpc-js, @grpc/proto-loader
 *
 * DATA FLOW:
 *   HTTP requests -> local Express server -> gRPC Firestore mock + webhook receiver -> assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to lock down out-of-band commercial recovery delivery.
 *   - 2026-12-26: Added unit and live HTTP regression tests for PayFast webhook fulfillment receipt emails.
 * ============================================================
 */

import { test, describe } from 'node:test';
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
import {
  CommercialRecoveryEmailService,
  RecoveryEmailRateLimiter,
  UNIFORM_RECOVERY_RESPONSE_MESSAGE,
} from '../src/services/commercial/CommercialRecoveryEmailService.ts';

const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
};
const PROJECT_ID = firebaseConfig.projectId;
const SEAL_ID_64 = 'a'.repeat(64);
const SHORT_CODE = 'CW-TEST9999';
const BUYER_EMAIL = 'buyer-fixture@example.invalid';
const STRONG_SECRET = 'test_strong_hmac_secret_for_commercial_recovery_regression_only';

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
  if (!val || typeof val !== 'object') return null;
  if ('stringValue' in val && val.stringValue !== undefined) return val.stringValue;
  if ('booleanValue' in val && val.booleanValue !== undefined) return val.booleanValue;
  if ('integerValue' in val && val.integerValue !== undefined) return Number(val.integerValue);
  if ('doubleValue' in val && val.doubleValue !== undefined) return Number(val.doubleValue);
  if ('nullValue' in val) return null;
  return null;
}

function fromFirestoreFields(fields: Record<string, any> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFirestoreValue(v);
  }
  return out;
}

function extractFieldFilters(filter: any): Array<{ field: string; value: string }> {
  if (!filter) return [];
  if (filter.fieldFilter) {
    const field = filter.fieldFilter.field?.fieldPath || '';
    const v = filter.fieldFilter.value?.stringValue ?? '';
    return [{ field, value: String(v) }];
  }
  if (filter.compositeFilter && Array.isArray(filter.compositeFilter.filters)) {
    return filter.compositeFilter.filters.flatMap((f: any) => extractFieldFilters(f));
  }
  return [];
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

  const docs: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {
    report_seals: [
      {
        id: SEAL_ID_64,
        data: {
          id: SEAL_ID_64,
          shortCode: SHORT_CODE,
          parcelId: 'C0160000000000010000000000',
          erfNumber: '1042',
          allotmentArea: 'Cape Town',
        },
      },
    ],
    commercial_transactions: [
      {
        id: 'tx_paid_fixture_1',
        data: {
          sealId: SEAL_ID_64,
          status: 'PAID',
          buyerEmail: BUYER_EMAIL,
          profile: 'TIER_1_FACTUAL',
        },
      },
    ],
  };

  const committedWrites: Array<{ name: string; fields: Record<string, any> }> = [];
  const dbPrefix = `projects/${PROJECT_ID}/databases/(default)/documents`;
  const nowTimestamp = { seconds: Math.floor(Date.now() / 1000), nanos: 0 };

  const server = new grpc.Server();
  server.addService(firestoreService, {
    RunQuery: (call: any) => {
      const sq = call.request?.structuredQuery;
      const collectionId: string = sq?.from?.[0]?.collectionId || '';
      const filters = extractFieldFilters(sq?.where);
      const collectionDocs = docs[collectionId] || [];

      const matched = collectionDocs.filter((entry) =>
        filters.every((f) => String(entry.data[f.field] ?? '') === f.value)
      );

      if (matched.length === 0) {
        call.write({ readTime: nowTimestamp });
      } else {
        for (const entry of matched) {
          call.write({
            document: {
              name: `${dbPrefix}/${collectionId}/${entry.id}`,
              fields: toFirestoreFields(entry.data),
              createTime: nowTimestamp,
              updateTime: nowTimestamp,
            },
            readTime: nowTimestamp,
          });
        }
      }
      call.end();
    },
    BatchGetDocuments: (call: any) => {
      const requested: string[] = call.request?.documents || [];
      const txToken = call.request?.newTransaction ? Buffer.from('mock_tx_1') : undefined;
      let sentTx = false;
      for (const fullName of requested) {
        const parts = fullName.split('/');
        const docId = parts[parts.length - 1];
        const colId = parts[parts.length - 2];
        const found = (docs[colId] || []).find((d) => d.id === docId);
        const txField = txToken && !sentTx ? { transaction: txToken } : {};
        sentTx = true;
        if (found) {
          call.write({
            ...txField,
            found: {
              name: fullName,
              fields: toFirestoreFields(found.data),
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
    BeginTransaction: (_call: any, callback: any) => {
      callback(null, { transaction: Buffer.from('mock_tx_1') });
    },
    Rollback: (_call: any, callback: any) => {
      callback(null, {});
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
            const existingIdx = docs[colId].findIndex((d) => d.id === docId);
            if (existingIdx >= 0) {
              docs[colId][existingIdx] = {
                id: docId,
                data: { ...docs[colId][existingIdx].data, ...decoded },
              };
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
    committedWrites,
    close: () =>
      new Promise<void>((resolve) => {
        server.tryShutdown(() => resolve());
      }),
  };
}

async function startWebhookReceiver(options: { failStatus?: number } = {}) {
  const received: Array<Record<string, any>> = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      try {
        received.push(JSON.parse(body || '{}'));
      } catch {
        received.push({ raw: body });
      }
      if (options.failStatus) {
        res.writeHead(options.failStatus, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'simulated mail failure' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return {
    url: `http://127.0.0.1:${address.port}/webhook`,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function startMockAzureBlobServer() {
  const uploads: Array<{ method: string; url: string; size: number }> = [];
  const server = http.createServer((req, res) => {
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
    });
    req.on('end', () => {
      uploads.push({ method: req.method || '', url: req.url || '', size });
      res.writeHead(201, {
        etag: '"mock-etag"',
        'x-ms-request-id': 'mock-req-id',
        'last-modified': new Date().toUTCString(),
        'content-length': '0',
      });
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const syntheticKey = Buffer.from('capewise-local-test-blob-key-000').toString('base64');
  const connectionString = `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=${syntheticKey};BlobEndpoint=http://127.0.0.1:${address.port}/devstoreaccount1;`;
  return {
    connectionString,
    uploads,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function buildSignedWebhookHeader(bodyObj: Record<string, unknown>, secret: string): string {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${JSON.stringify(bodyObj)}`)
    .digest('hex');
  return `t=${ts},v1=${sig}`;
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

describe('CommercialRecoveryEmailService unit tests', () => {
  test('dispatches via Resend when RESEND_API_KEY is configured', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const svc = new CommercialRecoveryEmailService({
      env: { RESEND_API_KEY: 're_test_key', RECOVERY_EMAIL_FROM: 'recovery@capewise.co.za' },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 });
      }) as typeof fetch,
    });

    const result = await svc.deliverRecoveryLink({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=abc.def`,
      expiresInMinutes: 60,
    });

    assert.deepEqual(result, { dispatched: true, channel: 'resend', fallbackQueued: false });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.resend.com/emails');
    const body = JSON.parse(String(calls[0].init?.body));
    assert.deepEqual(body.to, [BUYER_EMAIL]);
    assert.ok(body.text.includes('token=abc.def'));
  });

  test('falls back to Firestore support recovery queue when outbound mail is unconfigured', async () => {
    const queued: Array<Record<string, unknown>> = [];
    const mockDb = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          set: async (data: Record<string, unknown>) => {
            queued.push({ collection: name, id, ...data });
          },
        }),
      }),
    };
    const svc = new CommercialRecoveryEmailService({
      db: mockDb,
      env: {},
      logger: { warn: () => {}, error: () => {} },
    });

    const result = await svc.deliverRecoveryLink({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=secret.sig`,
      expiresInMinutes: 60,
    });

    assert.deepEqual(result, { dispatched: false, channel: 'support_queue', fallbackQueued: true });
    assert.equal(queued.length, 1);
    assert.equal(queued[0].collection, 'commercial_recovery_requests');
    assert.equal(queued[0].reason, 'outbound_mail_unconfigured');
    assert.equal(queued[0].buyerEmail, BUYER_EMAIL);
    assert.equal('downloadUrl' in queued[0], false, 'support queue must not persist raw token URL');
  });

  test('falls back to support queue and does not throw when outbound email delivery fails', async () => {
    const queued: Array<Record<string, unknown>> = [];
    const loggedErrors: string[] = [];
    const mockDb = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          set: async (data: Record<string, unknown>) => {
            queued.push({ collection: name, id, ...data });
          },
        }),
      }),
    };
    const svc = new CommercialRecoveryEmailService({
      db: mockDb,
      env: { RESEND_API_KEY: 're_test_key' },
      fetchImpl: (async () => new Response('upstream error', { status: 502 })) as typeof fetch,
      logger: { warn: () => {}, error: (...args: unknown[]) => loggedErrors.push(args.join(' ')) },
    });

    const result = await svc.deliverRecoveryLink({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=secret.sig`,
      expiresInMinutes: 60,
    });

    assert.deepEqual(result, { dispatched: false, channel: 'support_queue', fallbackQueued: true });
    assert.equal(queued.length, 1);
    assert.equal(queued[0].reason, 'email_delivery_failed');
    assert.equal(loggedErrors.length, 1);
    assert.equal(loggedErrors[0].includes('secret.sig'), false, 'error log must never leak token');
  });

  test('buildFulfillmentEmailMessage escapes HTML and includes shortCode, sealId, 24h link, and recovery instructions', () => {
    const svc = new CommercialRecoveryEmailService({ env: {} });
    const expectedRecoveryUrl = 'https://capewise.co.za/support/report-recovery';
    const message = svc.buildFulfillmentEmailMessage({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=abc.def&x=1`,
      expiresInHours: 24,
      erfNumber: '1042',
      suburb: 'Sea Point <script>alert(1)</script>',
      recoveryUrl: expectedRecoveryUrl,
    });

    assert.ok(message.subject.includes(SHORT_CODE));
    assert.ok(message.text.includes(SHORT_CODE));
    assert.ok(message.text.includes(SEAL_ID_64));
    assert.ok(message.text.includes('token=abc.def&x=1'));
    assert.ok(message.text.includes('24 hours'));
    assert.ok(
      message.text.split('\n').some((line) => line === expectedRecoveryUrl),
      'plain-text body must include exact recovery URL line'
    );
    assert.equal(message.html.includes('<script>'), false, 'HTML must escape untrusted suburb text');
    assert.ok(message.html.includes('&lt;script&gt;'));
    assert.ok(message.html.includes('token=abc.def&amp;x=1'));
    assert.ok(message.html.includes(SHORT_CODE));
    assert.ok(message.html.includes(SEAL_ID_64));
  });

  test('deliverFulfillmentReceipt dispatches via Resend and falls back to support queue on failure', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const svc = new CommercialRecoveryEmailService({
      env: { RESEND_API_KEY: 're_test_key', RECOVERY_EMAIL_FROM: 'receipts@capewise.co.za' },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ id: 'msg_2' }), { status: 200 });
      }) as typeof fetch,
    });

    const okResult = await svc.deliverFulfillmentReceipt({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=fulfill.sig`,
      expiresInHours: 24,
    });
    assert.deepEqual(okResult, { dispatched: true, channel: 'resend', fallbackQueued: false });
    assert.equal(calls.length, 1);
    const body = JSON.parse(String(calls[0].init?.body));
    assert.deepEqual(body.to, [BUYER_EMAIL]);
    assert.ok(body.text.includes(SHORT_CODE));
    assert.ok(body.text.includes(SEAL_ID_64));
    assert.ok(body.text.includes('token=fulfill.sig'));

    const queued: Array<Record<string, unknown>> = [];
    const mockDb = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          set: async (data: Record<string, unknown>) => {
            queued.push({ collection: name, id, ...data });
          },
        }),
      }),
    };
    const failingSvc = new CommercialRecoveryEmailService({
      db: mockDb,
      env: {},
      logger: { warn: () => {}, error: () => {} },
    });
    const fallbackResult = await failingSvc.deliverFulfillmentReceipt({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=secret.sig`,
    });
    assert.deepEqual(fallbackResult, { dispatched: false, channel: 'support_queue', fallbackQueued: true });
    assert.equal(queued.length, 1);
    assert.equal(queued[0].collection, 'commercial_recovery_requests');
    assert.equal(queued[0].kind, 'fulfillment_receipt');
    assert.equal('downloadUrl' in queued[0], false, 'support queue must not persist raw token URL');
  });
});

describe('RecoveryEmailRateLimiter unit tests', () => {
  test('enforces per-email request limit within sliding window', () => {
    const limiter = new RecoveryEmailRateLimiter({ windowMs: 60_000, maxRequests: 2 });
    const t0 = 1_700_000_000_000;
    assert.equal(limiter.consume('Buyer@Example.COM', t0), true);
    assert.equal(limiter.consume('buyer@example.com', t0 + 1_000), true);
    assert.equal(limiter.consume('buyer@example.com', t0 + 2_000), false);
    assert.equal(limiter.consume('other@example.com', t0 + 2_000), true);
    assert.equal(limiter.consume('buyer@example.com', t0 + 61_000), true);
  });
});

describe('ReportRecoveryPage static out-of-band contract', () => {
  test('removes inline verified/downloadUrl rendering while preserving support and verify links', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/ReportRecoveryPage.tsx'), 'utf8');
    assert.equal(src.includes('data?.verified'), false, 'ReportRecoveryPage must not branch on data?.verified');
    assert.equal(src.includes('data?.downloadUrl'), false, 'ReportRecoveryPage must not render data?.downloadUrl');
    assert.equal(src.includes('Download Sealed PDF'), false, 'ReportRecoveryPage must not render inline PDF download button');
    assert.ok(src.includes("searchParams.get('reason') === 'TOKEN_EXPIRED'"), 'Must keep expired-link banner');
    assert.ok(src.includes('to="/verify"'), 'Must keep Public Verification link');
    assert.ok(src.includes('to="/support"'), 'Must keep Support link');
  });
});

describe('POST /api/commercial/recovery/request HTTP regression', () => {
  test('delivers link out of band, returns uniform response for matched/unmatched, and blocks unauthenticated download', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const webhook = await startWebhookReceiver();
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      RECOVERY_EMAIL_WEBHOOK_URL: webhook.url,
      RESEND_API_KEY: undefined,
    });

    try {
      // 1. Matched buyerEmail + public shortCode CW-TEST9999
      const matchedResp = await fetch(`${srv.base}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          buyerEmail: BUYER_EMAIL,
          sealId: SHORT_CODE,
        }),
      });
      assert.equal(matchedResp.status, 200);
      const matchedBody = (await matchedResp.json()) as Record<string, unknown>;
      assert.deepEqual(matchedBody, {
        accepted: true,
        message: UNIFORM_RECOVERY_RESPONSE_MESSAGE,
      });
      assert.equal('verified' in matchedBody, false, 'Must never return verified field');
      assert.equal('entitlementToken' in matchedBody, false, 'Must never return entitlementToken');
      assert.equal('downloadUrl' in matchedBody, false, 'Must never return downloadUrl');

      // Out-of-band webhook received the email addressed only to BUYER_EMAIL
      assert.equal(webhook.received.length, 1);
      assert.equal(webhook.received[0].to, BUYER_EMAIL);
      assert.ok(
        String(webhook.received[0].downloadUrl).startsWith(
          `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=`
        ),
        'Emailed downloadUrl must use server-controlled base URL, never attacker Origin'
      );

      // 2. Unmatched email for existing seal returns the exact same body and sends no email
      const wrongEmailResp = await fetch(`${srv.base}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerEmail: 'other-user@example.invalid',
          sealId: SHORT_CODE,
        }),
      });
      assert.equal(wrongEmailResp.status, 200);
      const wrongEmailBody = (await wrongEmailResp.json()) as Record<string, unknown>;
      assert.deepEqual(wrongEmailBody, matchedBody, 'Unmatched email must return identical response');
      assert.equal(webhook.received.length, 1, 'Unmatched email must not dispatch outbound email');

      // 3. Unknown seal returns the exact same body and sends no email
      const unknownSealResp = await fetch(`${srv.base}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerEmail: 'another-user@example.invalid',
          sealId: 'CW-UNKNOWN1',
        }),
      });
      assert.equal(unknownSealResp.status, 200);
      const unknownSealBody = (await unknownSealResp.json()) as Record<string, unknown>;
      assert.deepEqual(unknownSealBody, matchedBody, 'Unknown seal must return identical response');
      assert.equal(webhook.received.length, 1);

      // 4. Unauthenticated download without token is rejected with 401
      const downloadResp = await fetch(`${srv.base}/api/commercial/artifacts/${SEAL_ID_64}/download`);
      assert.equal(downloadResp.status, 401);

      // 5. Per-email rate limiting (max 3 per 15 min) returns 429 on 4th request for same email
      for (let i = 0; i < 2; i++) {
        const r = await fetch(`${srv.base}/api/commercial/recovery/request`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ buyerEmail: BUYER_EMAIL, sealId: SHORT_CODE }),
        });
        assert.equal(r.status, 200);
      }
      const throttledResp = await fetch(`${srv.base}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ buyerEmail: BUYER_EMAIL, sealId: SHORT_CODE }),
      });
      assert.equal(throttledResp.status, 429);
      const throttledBody = (await throttledResp.json()) as { code?: string };
      assert.equal(throttledBody.code, 'RATE_LIMITED');
    } finally {
      await srv.stop();
      await webhook.close();
      await firestoreMock.close();
    }
  });

  test('falls back to support queue without changing client response when outbound email fails', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const failingWebhook = await startWebhookReceiver({ failStatus: 500 });
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      RECOVERY_EMAIL_WEBHOOK_URL: failingWebhook.url,
      RESEND_API_KEY: undefined,
    });

    try {
      const resp = await fetch(`${srv.base}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerEmail: BUYER_EMAIL,
          sealId: SHORT_CODE,
        }),
      });
      assert.equal(resp.status, 200);
      const body = (await resp.json()) as Record<string, unknown>;
      assert.deepEqual(body, {
        accepted: true,
        message: UNIFORM_RECOVERY_RESPONSE_MESSAGE,
      });
      assert.ok(
        firestoreMock.committedWrites.some((w) => w.name.includes('/commercial_recovery_requests/')),
        'Failed outbound email must enqueue a commercial_recovery_requests fallback record'
      );
    } finally {
      await srv.stop();
      await failingWebhook.close();
      await firestoreMock.close();
    }
  });
});

describe('POST /api/commercial/webhook/payment receipt email HTTP regression', () => {
  test('dispatches one receipt email on first fulfillment and none on duplicate webhook', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const emailWebhook = await startWebhookReceiver();
    const blobServer = await startMockAzureBlobServer();
    const webhookSigningSecret = 'local_test_webhook_signing_key_only';
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      RECOVERY_EMAIL_WEBHOOK_URL: emailWebhook.url,
      RESEND_API_KEY: undefined,
      AZURE_STORAGE_CONNECTION_STRING: blobServer.connectionString,
      AZURE_STORAGE_CONTAINER: 'commercial-test',
      STRIPE_SECRET_KEY: 'local_test_provider_key_only',
      STRIPE_WEBHOOK_SECRET: webhookSigningSecret,
    });

    try {
      const paymentBody = {
        pf_payment_id: 'pf_itn_receipt_test_001',
        m_payment_id: 'ord_receipt_test_001',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        email_address: BUYER_EMAIL,
        custom_str1: '1042',
        custom_str2: 'Cape Town',
        custom_str3: 'TIER_1_FACTUAL',
      };

      const firstResp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': buildSignedWebhookHeader(paymentBody, webhookSigningSecret),
        },
        body: JSON.stringify(paymentBody),
      });
      const firstText = await firstResp.text();
      assert.equal(firstResp.status, 200, `Unexpected status ${firstResp.status}: ${firstText}`);
      const firstJson = JSON.parse(firstText) as Record<string, any>;
      assert.equal(firstJson.success, true);
      assert.equal(firstJson.alreadyProcessed, false);
      assert.ok(firstJson.sealId);
      assert.ok(firstJson.shortCode);
      assert.ok(firstJson.entitlementToken);

      assert.equal(emailWebhook.received.length, 1, 'First fulfillment must dispatch exactly one receipt email');
      const receipt = emailWebhook.received[0];
      assert.equal(receipt.to, BUYER_EMAIL);
      assert.equal(receipt.kind, 'fulfillment_receipt');
      assert.equal(receipt.sealId, firstJson.sealId);
      assert.equal(receipt.shortCode, firstJson.shortCode);
      assert.equal(receipt.expiresInMinutes, 24 * 60);
      assert.ok(
        String(receipt.downloadUrl).startsWith(
          `https://capewise.co.za/api/commercial/artifacts/${encodeURIComponent(firstJson.sealId)}/download?token=`
        ),
        'Receipt email downloadUrl must use server-configured base URL with signed entitlement token'
      );
      assert.ok(String(receipt.text).includes(firstJson.shortCode));
      assert.ok(String(receipt.text).includes(firstJson.sealId));
      assert.ok(String(receipt.text).includes('support/report-recovery'));

      // Duplicate webhook delivery must short-circuit and send NO additional email
      const dupResp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': buildSignedWebhookHeader(paymentBody, webhookSigningSecret),
        },
        body: JSON.stringify(paymentBody),
      });
      assert.equal(dupResp.status, 200);
      const dupJson = (await dupResp.json()) as Record<string, any>;
      assert.equal(dupJson.success, true);
      assert.equal(dupJson.alreadyProcessed, true);
      assert.equal(emailWebhook.received.length, 1, 'Duplicate webhook must not dispatch a second receipt email');
    } finally {
      await srv.stop();
      await blobServer.close();
      await emailWebhook.close();
      await firestoreMock.close();
    }
  });

  test('returns HTTP 200 and queues commercial_recovery_requests when receipt email delivery fails', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const failingEmailWebhook = await startWebhookReceiver({ failStatus: 500 });
    const blobServer = await startMockAzureBlobServer();
    const webhookSigningSecret = 'local_test_webhook_signing_key_only';
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      RECOVERY_EMAIL_WEBHOOK_URL: failingEmailWebhook.url,
      RESEND_API_KEY: undefined,
      AZURE_STORAGE_CONNECTION_STRING: blobServer.connectionString,
      AZURE_STORAGE_CONTAINER: 'commercial-test',
      STRIPE_SECRET_KEY: 'local_test_provider_key_only',
      STRIPE_WEBHOOK_SECRET: webhookSigningSecret,
    });

    try {
      const paymentBody = {
        pf_payment_id: 'pf_itn_receipt_fail_002',
        m_payment_id: 'ord_receipt_fail_002',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        email_address: BUYER_EMAIL,
        custom_str1: '1042',
        custom_str2: 'Cape Town',
        custom_str3: 'TIER_1_FACTUAL',
      };

      const resp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': buildSignedWebhookHeader(paymentBody, webhookSigningSecret),
        },
        body: JSON.stringify(paymentBody),
      });
      assert.equal(resp.status, 200);
      const json = (await resp.json()) as Record<string, any>;
      assert.equal(json.success, true);
      assert.equal(json.alreadyProcessed, false);
      assert.ok(json.sealId);
      assert.ok(json.shortCode);

      assert.ok(
        firestoreMock.committedWrites.some(
          (w) =>
            w.name.includes('/commercial_recovery_requests/') &&
            w.fields?.kind?.stringValue === 'fulfillment_receipt' &&
            w.fields?.reason?.stringValue === 'email_delivery_failed'
        ),
        'Failed fulfillment receipt email must enqueue a commercial_recovery_requests fallback record'
      );
    } finally {
      await srv.stop();
      await blobServer.close();
      await failingEmailWebhook.close();
      await firestoreMock.close();
    }
  });
});
