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
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { rateLimit } from 'express-rate-limit';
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
import {
  PaymentGatewayService,
  MockPaymentProvider,
} from '../src/services/commercial/PaymentGatewayService.ts';
import { AuditLogService, InMemoryAuditLogStore } from '../src/services/audit/AuditLogService.ts';
import { createAdminReconciliationHandlers } from '../src/server/routes/adminReconciliationRoutes.ts';
import { createRequireRole } from '../src/server/authGuard.ts';
import express from 'express';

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
          pspReference: 'tx_paid_fixture_1',
          sessionId: 'pf_ord_fixture_session_1',
          sealId: SEAL_ID_64,
          erfNumber: '1042',
          suburb: 'Cape Town',
          status: 'PAID',
          buyerEmail: BUYER_EMAIL,
          profile: 'TIER_1_FACTUAL',
          paidAt: '2026-12-28T10:00:00.000Z',
        },
      },
    ],
  };

  const committedWrites: Array<{ name: string; fields: Record<string, any> }> = [];
  const dbPrefix = `projects/${PROJECT_ID}/databases/(default)/documents`;
  const nowTimestamp = { seconds: Math.floor(Date.now() / 1000), nanos: 0 };

  const server = new grpc.Server();
  server.addService(firestoreService, {
    BeginTransaction: (_call: any, callback: any) => {
      callback(null, { transaction: Buffer.from(`tx_${Date.now()}`) });
    },
    Rollback: (_call: any, callback: any) => {
      callback(null, {});
    },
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
    docs,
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
    assert.equal(queued[0].attemptCount, 1);
    assert.ok(String(queued[0].lastError || '').includes('502'));
    assert.ok(typeof queued[0].updatedAt === 'string' && queued[0].updatedAt.length > 0);
  });

  test('aborts slow outbound Resend and webhook calls on timeout and falls back with error metadata', async () => {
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

    const hangingFetch: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('FALLBACK_TIMEOUT')), 5000);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(init.signal?.reason || new Error('Request aborted by timeout'));
        });
      });

    const svc = new CommercialRecoveryEmailService({
      db: mockDb,
      env: {
        RECOVERY_EMAIL_WEBHOOK_URL: 'https://mail.example.invalid/hook',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'mail.example.invalid',
      },
      fetchImpl: hangingFetch,
      timeoutMs: 30,
      logger: { warn: () => {}, error: () => {} },
    });

    const detailed = await svc.deliverRecoveryLinkDetailed({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=secret.sig`,
      expiresInMinutes: 60,
    });

    assert.equal(detailed.dispatched, false);
    assert.equal(detailed.channel, 'support_queue');
    assert.equal(detailed.fallbackQueued, true);
    assert.equal(detailed.reason, 'email_delivery_failed');
    assert.ok(detailed.requestId && detailed.requestId.startsWith('rec_'));
    assert.equal(queued.length, 1);
    assert.equal(queued[0].attemptCount, 1);
    assert.ok(typeof queued[0].lastError === 'string' && queued[0].lastError.length > 0);
    assert.equal(String(queued[0].lastError).includes('secret.sig'), false);
    assert.ok(typeof queued[0].updatedAt === 'string');
    assert.equal('downloadUrl' in queued[0], false);
  });

  test('deliverPurchaseReceipt formats seal code, Erf/suburb, verification URL, and 24h download URL via Resend', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const svc = new CommercialRecoveryEmailService({
      env: { RESEND_API_KEY: 're_test_key', RECOVERY_EMAIL_FROM: 'receipts@capewise.co.za' },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ id: 'msg_receipt_1' }), { status: 200 });
      }) as typeof fetch,
    });

    const result = await svc.deliverPurchaseReceipt({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      erfNumber: '55443',
      suburb: 'Claremont',
      orderId: 'pf_order_100',
      amountZar: 199,
      verificationUrl: `https://capewise.co.za/verify/${SEAL_ID_64}`,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=receipt.sig`,
      expiresInHours: 24,
    });

    assert.deepEqual(result, { dispatched: true, channel: 'resend', fallbackQueued: false });
    assert.equal(calls.length, 1);
    const body = JSON.parse(String(calls[0].init?.body));
    assert.deepEqual(body.to, [BUYER_EMAIL]);
    assert.ok(body.text.includes(SHORT_CODE));
    assert.ok(body.text.includes(SEAL_ID_64));
    assert.ok(body.text.includes('Erf 55443, Claremont'));
    assert.ok(body.text.includes(`https://capewise.co.za/verify/${SEAL_ID_64}`));
    assert.ok(body.text.includes('token=receipt.sig'));
  });

  test('dispatchIdempotentPurchaseReceipt persists receiptEmailStatus and skips duplicates once sent', async () => {
    const store = new Map<string, Record<string, unknown>>();
    let sendCount = 0;
    const mockDb = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: async () => {
            const data = store.get(`${name}/${id}`);
            return { exists: Boolean(data), data: () => data };
          },
          set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
            const key = `${name}/${id}`;
            const prev = options?.merge ? store.get(key) || {} : {};
            store.set(key, { ...prev, ...data });
          },
        }),
      }),
    };

    const svc = new CommercialRecoveryEmailService({
      db: mockDb,
      env: { RESEND_API_KEY: 're_test_key' },
      fetchImpl: (async () => {
        sendCount += 1;
        return new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 });
      }) as typeof fetch,
    });

    const first = await svc.dispatchIdempotentPurchaseReceipt({
      transactionId: 'pf_tx_idem_1',
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      verificationUrl: `https://capewise.co.za/verify/${SEAL_ID_64}`,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=abc.def`,
      erfNumber: '1042',
      suburb: 'Cape Town',
      orderId: 'pf_tx_idem_1',
    });

    assert.equal(first.skipped, false);
    assert.equal(first.status, 'sent');
    assert.equal(first.channel, 'resend');
    assert.equal(sendCount, 1);

    const storedTx = store.get('commercial_transactions/pf_tx_idem_1');
    assert.equal(storedTx?.receiptEmailStatus, 'sent');
    assert.equal(storedTx?.receiptEmailChannel, 'resend');
    assert.equal(typeof storedTx?.receiptEmailSentAt, 'string');

    // Second call against same transactionId skips re-sending
    const second = await svc.dispatchIdempotentPurchaseReceipt({
      transactionId: 'pf_tx_idem_1',
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      verificationUrl: `https://capewise.co.za/verify/${SEAL_ID_64}`,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=abc.def`,
      orderId: 'pf_tx_idem_1',
    });

    assert.equal(second.skipped, true);
    assert.equal(second.skipReason, 'already_sent');
    assert.equal(sendCount, 1, 'must send zero duplicate emails once receiptEmailStatus is sent');
  });

  test('dispatchIdempotentPurchaseReceipt writes deterministic fallback queue doc when mail is unconfigured', async () => {
    const store = new Map<string, Record<string, unknown>>();
    const mockDb = {
      collection: (name: string) => ({
        doc: (id: string) => ({
          get: async () => {
            const data = store.get(`${name}/${id}`);
            return { exists: Boolean(data), data: () => data };
          },
          set: async (data: Record<string, unknown>, options?: { merge?: boolean }) => {
            const key = `${name}/${id}`;
            const prev = options?.merge ? store.get(key) || {} : {};
            store.set(key, { ...prev, ...data });
          },
        }),
      }),
    };

    const svc = new CommercialRecoveryEmailService({
      db: mockDb,
      env: {},
      logger: { warn: () => {}, error: () => {} },
    });

    const res = await svc.dispatchIdempotentPurchaseReceipt({
      transactionId: 'pf_tx_unconf_1',
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      verificationUrl: `https://capewise.co.za/verify/${SEAL_ID_64}`,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=secret.sig`,
      orderId: 'pf_tx_unconf_1',
    });

    assert.equal(res.skipped, false);
    assert.equal(res.status, 'queued_for_support');
    assert.equal(res.channel, 'support_queue');
    assert.equal(res.fallbackQueued, true);

    const queuedDoc = store.get('commercial_recovery_requests/receipt_pf_tx_unconf_1');
    assert.ok(queuedDoc, 'must write deterministic receipt_<orderId> fallback record');
    assert.equal(queuedDoc?.type, 'purchase_receipt');
    assert.equal(queuedDoc?.reason, 'outbound_mail_unconfigured');
    assert.equal('downloadUrl' in (queuedDoc || {}), false, 'fallback queue must never store token URL');
    assert.equal(
      store.get('commercial_transactions/pf_tx_unconf_1')?.receiptEmailStatus,
      'queued_for_support'
    );
  });

  test('blocks http: webhook URLs without calling fetchImpl and enqueues support fallback', async () => {
    const queued: Array<Record<string, unknown>> = [];
    const loggedErrors: string[] = [];
    let fetchCalled = false;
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
      env: {
        RECOVERY_EMAIL_WEBHOOK_URL: 'http://hooks.example.com/recovery',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com',
      },
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
      logger: { warn: () => {}, error: (...args: unknown[]) => loggedErrors.push(args.join(' ')) },
    });

    const result = await svc.deliverRecoveryLink({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=secret.sig`,
      expiresInMinutes: 60,
    });

    assert.equal(fetchCalled, false, 'fetchImpl must not be called for non-HTTPS webhook URLs');
    assert.deepEqual(result, { dispatched: false, channel: 'support_queue', fallbackQueued: true });
    assert.equal(queued.length, 1);
    assert.equal(queued[0].collection, 'commercial_recovery_requests');
    assert.equal(queued[0].reason, 'email_delivery_failed');
    assert.equal(loggedErrors.length, 1);
    assert.ok(loggedErrors[0].includes('https:'));
    assert.equal(loggedErrors[0].includes('secret.sig'), false, 'error log must never leak token');
    assert.equal(loggedErrors[0].includes(BUYER_EMAIL), false, 'error log must never leak buyer email');
  });

  test('blocks unallowlisted HTTPS webhook hosts without calling fetchImpl and enqueues support fallback', async () => {
    const queued: Array<Record<string, unknown>> = [];
    const loggedErrors: string[] = [];
    let fetchCalled = false;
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
      env: {
        RECOVERY_EMAIL_WEBHOOK_URL: 'https://untrusted.example.net/recovery',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'hooks.example.com, mail.capewise.co.za',
      },
      fetchImpl: (async () => {
        fetchCalled = true;
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
      logger: { warn: () => {}, error: (...args: unknown[]) => loggedErrors.push(args.join(' ')) },
    });

    const result = await svc.deliverRecoveryLink({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=secret.sig`,
      expiresInMinutes: 60,
    });

    assert.equal(fetchCalled, false, 'fetchImpl must not be called for unallowlisted hosts');
    assert.deepEqual(result, { dispatched: false, channel: 'support_queue', fallbackQueued: true });
    assert.equal(queued.length, 1);
    assert.equal(queued[0].reason, 'email_delivery_failed');
    assert.equal(loggedErrors.length, 1);
    assert.ok(loggedErrors[0].includes('OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS'));
  });

  test('permits valid HTTPS allowlisted webhook URLs', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const svc = new CommercialRecoveryEmailService({
      env: {
        RECOVERY_EMAIL_WEBHOOK_URL: 'https://hooks.example.com/recovery',
        OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'mail.capewise.co.za, Hooks.Example.COM',
      },
      fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
      logger: { warn: () => {}, error: () => {} },
    });

    const result = await svc.deliverRecoveryLink({
      toEmail: BUYER_EMAIL,
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      downloadUrl: `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=abc.def`,
      expiresInMinutes: 60,
    });

    assert.deepEqual(result, { dispatched: true, channel: 'webhook', fallbackQueued: false });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://hooks.example.com/recovery');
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
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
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
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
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

  test('emits audit event and alert webhook on fallback while preserving uniform HTTP 200 response', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const failingWebhook = await startWebhookReceiver({ failStatus: 500 });
    const alertWebhook = await startWebhookReceiver();
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      RECOVERY_EMAIL_WEBHOOK_URL: failingWebhook.url,
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
      OPS_ALERT_WEBHOOK_URL: alertWebhook.url,
      AUDIT_IP_SALT: 'test_audit_salt_for_recovery_http_regression',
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

      const recoveryWrite = firestoreMock.committedWrites.find((w) =>
        w.name.includes('/commercial_recovery_requests/')
      );
      assert.ok(recoveryWrite, 'Must enqueue commercial_recovery_requests fallback record');
      assert.equal(recoveryWrite.fields.attemptCount?.integerValue, '1');
      assert.ok(recoveryWrite.fields.lastError?.stringValue, 'Must record lastError');
      assert.ok(recoveryWrite.fields.updatedAt?.stringValue, 'Must record updatedAt');
      assert.equal('downloadUrl' in recoveryWrite.fields, false, 'Must not store downloadUrl');

      assert.ok(
        firestoreMock.committedWrites.some((w) => w.name.includes('/auditLogs/')),
        'Failed outbound email must write an audit log entry'
      );
      assert.equal(alertWebhook.received.length, 1, 'Must invoke OPS_ALERT_WEBHOOK_URL');
      assert.equal(alertWebhook.received[0].alertType, 'commercial.recovery_email_failed');
      assert.equal(
        JSON.stringify(alertWebhook.received[0]).includes('?token='),
        false,
        'Alert payload must never contain plaintext entitlement tokens'
      );
    } finally {
      await srv.stop();
      await alertWebhook.close();
      await failingWebhook.close();
      await firestoreMock.close();
    }
  });

  test('supports fallback recovery via erfNumber and paymentReference without sealId while preserving uniform response', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const webhook = await startWebhookReceiver();
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      RECOVERY_EMAIL_WEBHOOK_URL: webhook.url,
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
      RESEND_API_KEY: undefined,
    });

    try {
      // 1. Missing all lookup keys returns 400
      const missingResp = await fetch(`${srv.base}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ buyerEmail: BUYER_EMAIL }),
      });
      assert.equal(missingResp.status, 400);

      // 2. Fallback lookup by buyerEmail + erfNumber (no sealId)
      const erfResp = await fetch(`${srv.base}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerEmail: BUYER_EMAIL,
          erfNumber: '1042',
        }),
      });
      assert.equal(erfResp.status, 200);
      assert.deepEqual(await erfResp.json(), {
        accepted: true,
        message: UNIFORM_RECOVERY_RESPONSE_MESSAGE,
      });
      assert.equal(webhook.received.length, 1);
      assert.equal(webhook.received[0].to, BUYER_EMAIL);
      assert.equal(webhook.received[0].sealId, SEAL_ID_64);
      assert.ok(
        String(webhook.received[0].downloadUrl).startsWith(
          `https://capewise.co.za/api/commercial/artifacts/${SEAL_ID_64}/download?token=`
        )
      );

      // 3. Fallback lookup by buyerEmail + paymentReference (sessionId, no sealId)
      const refResp = await fetch(`${srv.base}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerEmail: BUYER_EMAIL,
          paymentReference: 'pf_ord_fixture_session_1',
        }),
      });
      assert.equal(refResp.status, 200);
      assert.deepEqual(await refResp.json(), {
        accepted: true,
        message: UNIFORM_RECOVERY_RESPONSE_MESSAGE,
      });
      assert.equal(webhook.received.length, 2);
      assert.equal(webhook.received[1].sealId, SEAL_ID_64);

      // 4. Unmatched erfNumber returns identical 200 and sends zero additional emails
      const unmatchedResp = await fetch(`${srv.base}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buyerEmail: 'nonbuyer@example.invalid',
          erfNumber: '999999',
        }),
      });
      assert.equal(unmatchedResp.status, 200);
      assert.deepEqual(await unmatchedResp.json(), {
        accepted: true,
        message: UNIFORM_RECOVERY_RESPONSE_MESSAGE,
      });
      assert.equal(webhook.received.length, 2);
    } finally {
      await srv.stop();
      await webhook.close();
      await firestoreMock.close();
    }
  });
});

describe('Super-Admin Commercial Recovery Queue Endpoints', () => {
  test('enforces super_admin RBAC, lists queued requests, retries with fresh token, and resolves idempotently', async () => {
    const store = new Map<string, Record<string, any>>();
    store.set(`report_seals/${SEAL_ID_64}`, {
      id: SEAL_ID_64,
      shortCode: SHORT_CODE,
      parcelId: 'C0160000000000010000000000',
    });
    store.set('commercial_transactions/tx_paid_1', {
      sealId: SEAL_ID_64,
      status: 'PAID',
      buyerEmail: BUYER_EMAIL,
      profile: 'TIER_1_FACTUAL',
    });
    store.set('commercial_recovery_requests/rec_queued_1', {
      requestId: 'rec_queued_1',
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      buyerEmail: BUYER_EMAIL,
      status: 'queued_for_support',
      reason: 'email_delivery_failed',
      attemptCount: 1,
      lastError: 'Resend returned HTTP 502',
      createdAt: '2026-12-28T08:00:00.000Z',
      updatedAt: '2026-12-28T08:00:00.000Z',
    });
    store.set('commercial_recovery_requests/rec_queued_2', {
      requestId: 'rec_queued_2',
      sealId: SEAL_ID_64,
      shortCode: SHORT_CODE,
      buyerEmail: BUYER_EMAIL,
      status: 'queued_for_support',
      reason: 'outbound_mail_unconfigured',
      attemptCount: 1,
      lastError: 'Outbound email delivery is not configured',
      createdAt: '2026-12-28T09:00:00.000Z',
      updatedAt: '2026-12-28T09:00:00.000Z',
    });

    const fakeDb = {
      collection: (collName: string) => ({
        doc: (docId: string) => {
          const key = `${collName}/${docId}`;
          return {
            get: async () => ({
              exists: store.has(key),
              id: docId,
              data: () => (store.has(key) ? { ...store.get(key) } : null),
            }),
            set: async (data: Record<string, any>, options?: { merge?: boolean }) => {
              store.set(key, options?.merge && store.has(key) ? { ...store.get(key), ...data } : { ...data });
            },
          };
        },
        where: (field: string, _op: string, val: any) => {
          const filters = [{ field, val }];
          const buildQuery = (current: Array<{ field: string; val: any }>) => ({
            where: (f2: string, _op2: string, v2: any) => buildQuery([...current, { field: f2, val: v2 }]),
            limit: (_n: number) => buildQuery(current),
            get: async () => {
              const prefix = `${collName}/`;
              const docs = Array.from(store.entries())
                .filter(([k, d]) => k.startsWith(prefix) && current.every((flt) => d[flt.field] === flt.val))
                .map(([k, d]) => ({ id: k.slice(prefix.length), data: () => ({ ...d }) }));
              return { docs };
            },
          });
          return buildQuery(filters);
        },
        limit: (_n: number) => ({
          get: async () => {
            const prefix = `${collName}/`;
            const docs = Array.from(store.entries())
              .filter(([k]) => k.startsWith(prefix))
              .map(([k, d]) => ({ id: k.slice(prefix.length), data: () => ({ ...d }) }));
            return { docs };
          },
        }),
      }),
    };

    const gateway = new PaymentGatewayService({
      db: fakeDb as any,
      provider: new MockPaymentProvider(),
      secretKey: STRONG_SECRET,
    });
    const auditStore = new InMemoryAuditLogStore();
    const auditService = new AuditLogService(auditStore, 'test_audit_salt_recovery_admin');
    const sentEmails: Array<Record<string, unknown>> = [];

    const handlers = createAdminReconciliationHandlers({
      getDb: () => fakeDb,
      resolvePaymentProvider: () => null,
      getPaymentGateway: () => gateway,
      getAuditLogService: () => auditService,
      env: { APP_BASE_URL: 'https://capewise.co.za' },
      createRecoveryEmailService: (db) =>
        new CommercialRecoveryEmailService({
          db,
          env: {
            RECOVERY_EMAIL_WEBHOOK_URL: 'https://mail.example.invalid/send',
            OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: 'mail.example.invalid',
          },
          fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
            sentEmails.push(JSON.parse(String(init?.body || '{}')));
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
          }) as typeof fetch,
        }),
    });

    const roleGuard = createRequireRole(['super_admin'], {
      verifyToken: async (idToken) =>
        idToken === 'super-admin-bearer'
          ? ({ uid: 'sa-99', email: 'sa@capewise.co.za', role: 'super_admin' } as any)
          : ({ uid: 'std-1', email: 'user@firm.co.za', role: 'standard_user' } as any),
      resolveIdentity: async (decoded: any) => ({
        role: decoded.role,
        tenantId: 'default',
        isSuperAdmin: decoded.role === 'super_admin',
        isTenantAdmin: decoded.role === 'super_admin',
      }),
    });

    const adminTestLimiter = rateLimit({
      windowMs: 60_000,
      max: 100,
      validate: { trustProxy: false, forwardedHeader: false },
    });

    const app = express();
    app.use(express.json());
    app.get('/api/admin/commercial/recovery-requests', adminTestLimiter, roleGuard, handlers.listRecoveryRequests);
    app.post('/api/admin/commercial/recovery-requests/:requestId/retry', adminTestLimiter, roleGuard, handlers.retryRecoveryRequest);
    app.post('/api/admin/commercial/recovery-requests/:requestId/resolve', adminTestLimiter, roleGuard, handlers.resolveRecoveryRequest);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      // 1. Non-super-admin rejected with 403
      const forbidden = await fetch(`${base}/api/admin/commercial/recovery-requests`, {
        headers: { Authorization: 'Bearer standard-user-bearer' },
      });
      assert.equal(forbidden.status, 403);

      // 2. Super-admin lists queued recovery requests
      const listRes = await fetch(`${base}/api/admin/commercial/recovery-requests`, {
        headers: { Authorization: 'Bearer super-admin-bearer' },
      });
      assert.equal(listRes.status, 200);
      const listBody = (await listRes.json()) as { count: number; items: Array<Record<string, unknown>> };
      assert.equal(listBody.count, 2);

      // 3. Super-admin retries rec_queued_1 -> issues fresh token, emails out-of-band, never stores token in Firestore
      const retryRes = await fetch(`${base}/api/admin/commercial/recovery-requests/rec_queued_1/retry`, {
        method: 'POST',
        headers: { Authorization: 'Bearer super-admin-bearer' },
      });
      assert.equal(retryRes.status, 200);
      assert.equal(sentEmails.length, 1);
      assert.equal(sentEmails[0].to, BUYER_EMAIL);
      const emailedUrl = String(sentEmails[0].downloadUrl || '');
      const tokenParam = new URL(emailedUrl).searchParams.get('token');
      assert.ok(tokenParam, 'Retry email must include a fresh entitlement token');
      const verified = gateway.verifyEntitlementToken(tokenParam);
      assert.equal(verified.valid, true);
      assert.equal(verified.sealId, SEAL_ID_64);

      const updatedDoc = store.get('commercial_recovery_requests/rec_queued_1');
      assert.equal(updatedDoc?.status, 'resent');
      assert.equal(updatedDoc?.attemptCount, 2);
      assert.equal(updatedDoc?.lastError, null);
      assert.equal('downloadUrl' in (updatedDoc || {}), false);
      assert.equal('entitlementToken' in (updatedDoc || {}), false);

      // 4. Second retry is idempotent and does not send another email
      const retryAgain = await fetch(`${base}/api/admin/commercial/recovery-requests/rec_queued_1/retry`, {
        method: 'POST',
        headers: { Authorization: 'Bearer super-admin-bearer' },
      });
      assert.equal(retryAgain.status, 200);
      const retryAgainBody = (await retryAgain.json()) as { alreadyResolved?: boolean };
      assert.equal(retryAgainBody.alreadyResolved, true);
      assert.equal(sentEmails.length, 1);

      // 5. Super-admin manually resolves rec_queued_2
      const resolveRes = await fetch(`${base}/api/admin/commercial/recovery-requests/rec_queued_2/resolve`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer super-admin-bearer',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ note: 'Sent link via support ticket #42' }),
      });
      assert.equal(resolveRes.status, 200);
      const resolvedDoc = store.get('commercial_recovery_requests/rec_queued_2');
      assert.equal(resolvedDoc?.status, 'resolved');
      assert.equal(resolvedDoc?.resolutionNote, 'Sent link via support ticket #42');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('POST /api/commercial/webhook/payment receipt email HTTP regression', () => {
  test('dispatches one receipt email on paid webhook, persists receiptEmailStatus, and sends zero emails on replay', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const webhook = await startWebhookReceiver();
    const blobStub = await startMockAzureBlobServer();
    const itnSalt = 'test_payfast_itn_salt_receipt_regression';
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      RECOVERY_EMAIL_WEBHOOK_URL: webhook.url,
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
      RESEND_API_KEY: undefined,
      PAYFAST_MERCHANT_ID: '10000100',
      PAYFAST_MERCHANT_KEY: '46f0cd694581a',
      PAYFAST_PASSPHRASE: itnSalt,
      AZURE_STORAGE_CONNECTION_STRING: blobStub.connectionString,
      AZURE_STORAGE_CONTAINER: 'commercial-dossiers',
    });

    try {
      const itnPayload: Record<string, string> = {
        m_payment_id: 'ord_receipt_live_001',
        pf_payment_id: 'pf_receipt_90001',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        email_address: BUYER_EMAIL,
        custom_str1: '55443',
        custom_str2: 'Claremont',
        custom_str3: 'TIER_1_FACTUAL',
      };
      const signature = buildPayFastSignature(itnPayload, itnSalt);

      const firstResp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...itnPayload, signature }),
      });
      const firstText = await firstResp.text();
      assert.equal(firstResp.status, 200, `Expected 200, got ${firstResp.status}: ${firstText}`);
      const firstBody = JSON.parse(firstText) as Record<string, unknown>;
      assert.equal(firstBody.success, true);
      assert.equal(firstBody.alreadyProcessed, false);
      assert.ok(firstBody.sealId);
      assert.ok(firstBody.shortCode);

      // Exactly one receipt email dispatched with shortCode, sealId, and download URL
      assert.equal(webhook.received.length, 1);
      assert.equal(webhook.received[0].type, 'purchase_receipt');
      assert.equal(webhook.received[0].to, BUYER_EMAIL);
      assert.equal(webhook.received[0].sealId, firstBody.sealId);
      assert.equal(webhook.received[0].shortCode, firstBody.shortCode);
      assert.ok(
        String(webhook.received[0].downloadUrl).includes(
          `/api/commercial/artifacts/${String(firstBody.sealId)}/download?token=`
        )
      );

      // receiptEmailStatus persisted on commercial_transactions
      const txDoc = firestoreMock.docs.commercial_transactions.find(
        (d) => d.id === 'pf_receipt_90001'
      );
      assert.ok(txDoc, 'transaction doc must exist in commercial_transactions');
      assert.equal(txDoc.data.receiptEmailStatus, 'sent');
      assert.equal(txDoc.data.receiptEmailChannel, 'webhook');

      // Replay with same pspReference returns alreadyProcessed=true and sends zero extra emails
      const replayResp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...itnPayload, signature }),
      });
      assert.equal(replayResp.status, 200);
      const replayBody = (await replayResp.json()) as Record<string, unknown>;
      assert.equal(replayBody.alreadyProcessed, true);
      assert.equal(webhook.received.length, 1, 'duplicate webhook replay must send zero additional emails');
    } finally {
      await srv.stop();
      await blobStub.close();
      await webhook.close();
      await firestoreMock.close();
    }
  });

  test('returns HTTP 200 and queues deterministic commercial_recovery_requests record when outbound email fails', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const failingWebhook = await startWebhookReceiver({ failStatus: 502 });
    const blobStub = await startMockAzureBlobServer();
    const itnSalt = 'test_payfast_itn_salt_fallback_regression';
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      RECOVERY_EMAIL_WEBHOOK_URL: failingWebhook.url,
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
      RESEND_API_KEY: undefined,
      PAYFAST_MERCHANT_ID: '10000100',
      PAYFAST_MERCHANT_KEY: '46f0cd694581a',
      PAYFAST_PASSPHRASE: itnSalt,
      AZURE_STORAGE_CONNECTION_STRING: blobStub.connectionString,
      AZURE_STORAGE_CONTAINER: 'commercial-dossiers',
    });

    try {
      const itnPayload: Record<string, string> = {
        m_payment_id: 'ord_receipt_fail_002',
        pf_payment_id: 'pf_receipt_90002',
        payment_status: 'COMPLETE',
        amount_gross: '450.00',
        email_address: BUYER_EMAIL,
        custom_str1: '1029',
        custom_str2: 'Camps Bay',
        custom_str3: 'TIER_2_FEASIBILITY',
      };
      const signature = buildPayFastSignature(itnPayload, itnSalt);

      const resp = await fetch(`${srv.base}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...itnPayload, signature }),
      });
      assert.equal(resp.status, 200, 'failed email must never fail HTTP 200 webhook ack');

      const queuedDoc = (firestoreMock.docs.commercial_recovery_requests || []).find(
        (d) => d.id === 'receipt_pf_receipt_90002'
      );
      assert.ok(queuedDoc, 'must write deterministic queued record in commercial_recovery_requests');
      assert.equal(queuedDoc.data.type, 'purchase_receipt');
      assert.equal(queuedDoc.data.status, 'queued_for_support');
      assert.equal(queuedDoc.data.reason, 'email_delivery_failed');

      const txDoc = firestoreMock.docs.commercial_transactions.find(
        (d) => d.id === 'pf_receipt_90002'
      );
      assert.equal(txDoc?.data.receiptEmailStatus, 'queued_for_support');
    } finally {
      await srv.stop();
      await blobStub.close();
      await failingWebhook.close();
      await firestoreMock.close();
    }
  });

  test('dispatches one idempotent receipt email on single-parcel POST /api/billing/webhook', { timeout: 60_000 }, async () => {
    const firestoreMock = await startMockFirestoreGrpcServer();
    const webhook = await startWebhookReceiver();
    const itnSalt = 'test_payfast_itn_salt_billing_webhook';
    const srv = await startServer({
      FIRESTORE_EMULATOR_HOST: firestoreMock.host,
      RECOVERY_EMAIL_WEBHOOK_URL: webhook.url,
      OUTBOUND_EMAIL_WEBHOOK_ALLOWED_HOSTS: '127.0.0.1',
      ALLOW_LOOPBACK_EMAIL_WEBHOOK_IN_TESTS: 'true',
      RESEND_API_KEY: undefined,
      PAYFAST_MERCHANT_ID: '10000100',
      PAYFAST_MERCHANT_KEY: '46f0cd694581a',
      PAYFAST_PASSPHRASE: itnSalt,
    });

    try {
      const itnPayload: Record<string, string> = {
        m_payment_id: 'pf_billing_single_001',
        pf_payment_id: '888001',
        payment_status: 'COMPLETE',
        amount_gross: '199.00',
        email_address: BUYER_EMAIL,
        item_name: '55443',
        custom_str1: 'uid_buyer_1',
        custom_str2: 'C01600070005544300000',
        custom_str3: 'TIER_1_FACTUAL',
      };
      const signature = buildPayFastSignature(itnPayload, itnSalt);

      const firstResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...itnPayload, signature }),
      });
      assert.equal(firstResp.status, 200);
      const firstBody = (await firstResp.json()) as Record<string, unknown>;
      assert.equal(firstBody.success, true);
      assert.equal(firstBody.alreadyProcessed, false);

      assert.equal(webhook.received.length, 1);
      assert.equal(webhook.received[0].type, 'purchase_receipt');
      assert.equal(webhook.received[0].to, BUYER_EMAIL);
      assert.ok(String(webhook.received[0].downloadUrl).includes('/download?token='));

      const replayResp = await fetch(`${srv.base}/api/billing/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...itnPayload, signature }),
      });
      assert.equal(replayResp.status, 200);
      const replayBody = (await replayResp.json()) as Record<string, unknown>;
      assert.equal(replayBody.alreadyProcessed, true);
      assert.equal(webhook.received.length, 1, 'billing webhook replay must send zero additional emails');
    } finally {
      await srv.stop();
      await webhook.close();
      await firestoreMock.close();
    }
  });
});
