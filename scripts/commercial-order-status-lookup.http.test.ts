/**
 * ============================================================
 * FILE: scripts/commercial-order-status-lookup.http.test.ts
 * PURPOSE:
 *   Live HTTP regression tests verifying that GET /api/commercial/orders/:reference/status
 *   rejects sequential numeric PayFast pf_payment_id lookups and arbitrary Firestore
 *   document IDs without disclosing entitlementToken or downloadUrl, while allowing
 *   legitimate polling with high-entropy sessionId tokens.
 *
 * RESPONSIBILITIES:
 *   - Exercise live Express server with a loopback gRPC Firestore mock serving
 *     PAID commercial_transactions keyed by sequential numeric pf_payment_id
 *   - Verify unauthenticated GET /api/commercial/orders/1000001/status returns 404
 *     with no entitlementToken or downloadUrl and performs no direct doc lookup
 *   - Verify polling with high-entropy 32-hex (and rollout 16-hex) pf_ord_ sessionId
 *     succeeds and returns entitlementToken + downloadUrl
 *   - Verify polling with an unmatched high-entropy pf_ord_ token returns PENDING
 *
 * ARCHITECTURE ROLE:
 *   Security regression gate for CWE-639 commercial order status enumeration.
 *
 * KEY ELEMENTS:
 *   - Local gRPC Firestore v1 mock server (RunQuery, BatchGetDocuments)
 *   - Live Express server spawned via tsx against loopback mock Firestore
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:net, node:fs, node:path
 *   - @grpc/grpc-js, @grpc/proto-loader
 *
 * DATA FLOW:
 *   HTTP requests -> local Express server -> gRPC Firestore mock -> assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created to lock down high-entropy order status lookup enforcement.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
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
const STRONG_SECRET = 'test_strong_hmac_secret_for_order_status_lookup_regression_only';
const HIGH_ENTROPY_SESSION_ID = 'pf_ord_0123456789abcdef0123456789abcdef';
const LEGACY_INFLIGHT_SESSION_ID = 'pf_ord_fedcba9876543210';
const UNMATCHED_SESSION_ID = 'pf_ord_ffffffffffffffffffffffffffffffff';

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
    commercial_transactions: [
      {
        id: '1000001',
        data: {
          pspReference: '1000001',
          sessionId: HIGH_ENTROPY_SESSION_ID,
          status: 'PAID',
          sealId: 'seal_marker_1',
          shortCode: 'CW-MARKER01',
          entitlementToken: 'tok_marker_inert_1',
          erfNumber: '1042',
          suburb: 'Cape Town',
          profile: 'TIER_1_FACTUAL',
        },
      },
      {
        id: '1000002',
        data: {
          pspReference: '1000002',
          sessionId: LEGACY_INFLIGHT_SESSION_ID,
          status: 'PAID',
          sealId: 'seal_marker_2',
          shortCode: 'CW-MARKER02',
          entitlementToken: 'tok_marker_inert_2',
          erfNumber: '1043',
          suburb: 'Claremont',
          profile: 'TIER_2_FEASIBILITY',
        },
      },
    ],
  };

  const batchGetRequests: string[] = [];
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
      for (const fullName of requested) {
        batchGetRequests.push(fullName);
        const parts = fullName.split('/');
        const docId = parts[parts.length - 1];
        const colId = parts[parts.length - 2];
        const found = (docs[colId] || []).find((d) => d.id === docId);
        if (found) {
          call.write({
            found: {
              name: fullName,
              fields: toFirestoreFields(found.data),
              createTime: nowTimestamp,
              updateTime: nowTimestamp,
            },
            readTime: nowTimestamp,
          });
        } else {
          call.write({ missing: fullName, readTime: nowTimestamp });
        }
      }
      call.end();
    },
    Commit: (call: any, callback: any) => {
      const writes = call.request?.writes || [];
      const writeResults = writes.map(() => ({ updateTime: nowTimestamp }));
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
    batchGetRequests,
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
    PAYMENT_HMAC_SECRET: STRONG_SECRET,
    APP_BASE_URL: 'https://capewise.co.za',
    PORT: String(port),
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
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 5000);
        child.once('exit', () => {
          clearTimeout(timeout);
          resolve();
        });
      });
    },
  };
}

describe('Commercial order status lookup high-entropy token boundary', () => {
  test('blocks sequential numeric pf_payment_id enumeration and allows high-entropy sessionId polling', async () => {
    const firestore = await startMockFirestoreGrpcServer();
    const server = await startServer(firestore.host);

    try {
      // 1. Sequential numeric pf_payment_id must NOT disclose entitlementToken or downloadUrl
      const numericRes = await fetch(`${server.base}/api/commercial/orders/1000001/status`);
      assert.equal(numericRes.status, 404);
      const numericBody = (await numericRes.json()) as Record<string, unknown>;
      assert.equal(numericBody.entitlementToken, undefined);
      assert.equal(numericBody.downloadUrl, undefined);
      assert.equal(numericBody.sealId, undefined);
      assert.equal(
        firestore.batchGetRequests.some((doc) => doc.includes('commercial_transactions/1000001')),
        false,
        'route must never perform direct commercial_transactions/{reference} document lookup'
      );

      // 2. High-entropy 32-hex pf_ord_ sessionId succeeds
      const validRes = await fetch(
        `${server.base}/api/commercial/orders/${encodeURIComponent(HIGH_ENTROPY_SESSION_ID)}/status`
      );
      assert.equal(validRes.status, 200);
      const validBody = (await validRes.json()) as Record<string, unknown>;
      assert.equal(validBody.status, 'PAID');
      assert.equal(validBody.sealId, 'seal_marker_1');
      assert.equal(validBody.entitlementToken, undefined);
      assert.equal(typeof validBody.downloadCode, 'string');
      assert.ok(String(validBody.downloadCode).length >= 32);
      assert.equal(
        validBody.downloadUrl,
        '/api/commercial/artifacts/seal_marker_1/download'
      );

      // 3. In-flight 16-hex pf_ord_ sessionId continues to work during rollout
      const legacyRes = await fetch(
        `${server.base}/api/commercial/orders/${encodeURIComponent(LEGACY_INFLIGHT_SESSION_ID)}/status`
      );
      assert.equal(legacyRes.status, 200);
      const legacyBody = (await legacyRes.json()) as Record<string, unknown>;
      assert.equal(legacyBody.status, 'PAID');
      assert.equal(legacyBody.sealId, 'seal_marker_2');
      assert.equal(legacyBody.entitlementToken, undefined);
      assert.equal(typeof legacyBody.downloadCode, 'string');
      assert.ok(String(legacyBody.downloadCode).length >= 32);

      // 4. Unmatched high-entropy token returns PENDING with no secrets
      const pendingRes = await fetch(
        `${server.base}/api/commercial/orders/${encodeURIComponent(UNMATCHED_SESSION_ID)}/status`
      );
      assert.equal(pendingRes.status, 200);
      const pendingBody = (await pendingRes.json()) as Record<string, unknown>;
      assert.deepEqual(pendingBody, { status: 'PENDING' });
    } finally {
      await server.stop();
      await firestore.close();
    }
  });
});
