/**
 * ============================================================
 * FILE: scripts/commercial-tier-upgrade.http.test.ts
 * PURPOSE:
 *   Live HTTP integration tests for POST /api/commercial/checkout/snapshot
 *   verifying server-side Tier 1 -> Tier 2 upgrade credit enforcement:
 *   - Valid PAID Tier 1 priorOrderReference + priorEntitlementToken produces
 *     amountZar === 251 and isUpgrade === true even when buyerEmail is omitted
 *     (resolved server-side from the verified prior transaction).
 *   - Client-supplied priorPaidAmountZar without verified prior credentials
 *     is ignored (full R450, isUpgrade === false).
 *   - Invalid, expired, non-PAID, Tier 2, or mismatched-parcel upgrade claims
 *     fail closed with 400 or 403 and never apply a discount.
 *
 * RESPONSIBILITIES:
 *   - Exercise live Express server with loopback gRPC Firestore mock and mock PSP
 *   - Verify checkout redirect URLs remain validated via validateCheckoutRedirectUrl
 *
 * ARCHITECTURE ROLE:
 *   HTTP security and commercial regression gate for R251 Tier 2 upgrades.
 *
 * KEY ELEMENTS:
 *   - Local gRPC Firestore v1 mock server
 *   - PaymentGatewayService HMAC token generator sharing test PAYMENT_HMAC_SECRET
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:net, node:fs, node:path
 *   - @grpc/grpc-js, @grpc/proto-loader
 *   - ../src/services/commercial/PaymentGatewayService.ts
 *
 * DATA FLOW:
 *   HTTP POST /api/commercial/checkout/snapshot -> Express -> gRPC Firestore mock -> assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created live HTTP regression suite for Tier 1 -> Tier 2 upgrade verification.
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
import { PaymentGatewayService } from '../src/services/commercial/PaymentGatewayService.ts';

const firebaseConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')) as {
  projectId: string;
};
const PROJECT_ID = firebaseConfig.projectId;
const STRONG_SECRET = 'test_strong_hmac_secret_for_tier2_upgrade_http_regression_only';
const TIER1_PAID_SESSION = 'pf_ord_11111111111111111111111111111111';
const TIER1_PENDING_SESSION = 'pf_ord_22222222222222222222222222222222';
const TIER2_PAID_SESSION = 'pf_ord_33333333333333333333333333333333';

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
        id: 'tx_tier1_paid',
        data: {
          pspReference: 'tx_tier1_paid',
          sessionId: TIER1_PAID_SESSION,
          status: 'PAID',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
          sealId: 'seal_t1_paid_1029',
          shortCode: 'CW-T1PAID01',
          erfNumber: '1029',
          suburb: 'Sea Point',
          sg26: 'C01600070000102900000',
          buyerEmail: 'guest.buyer@example.co.za',
        },
      },
      {
        id: 'tx_tier1_pending',
        data: {
          pspReference: 'tx_tier1_pending',
          sessionId: TIER1_PENDING_SESSION,
          status: 'PENDING',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
          sealId: 'seal_t1_pending_1029',
          erfNumber: '1029',
          suburb: 'Sea Point',
          buyerEmail: 'guest.buyer@example.co.za',
        },
      },
      {
        id: 'tx_tier2_paid',
        data: {
          pspReference: 'tx_tier2_paid',
          sessionId: TIER2_PAID_SESSION,
          status: 'PAID',
          profile: 'TIER_2_FEASIBILITY',
          amountZar: 450,
          sealId: 'seal_t2_paid_1029',
          erfNumber: '1029',
          suburb: 'Sea Point',
          buyerEmail: 'guest.buyer@example.co.za',
        },
      },
    ],
  };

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
    NODE_ENV: 'test',
    GOOGLE_CLOUD_PROJECT: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: firestoreEmulatorHost,
    GCE_METADATA_HOST: '127.0.0.1:1',
    PAYMENT_HMAC_SECRET: STRONG_SECRET,
    MOCK_PAYFAST: 'true',
    APP_BASE_URL: 'https://capewise.co.za',
    AUDIT_IP_SALT: 'test_audit_salt_for_tier2_upgrade',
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

describe('POST /api/commercial/checkout/snapshot Tier 1 -> Tier 2 upgrade verification', () => {
  test('verifies prior Tier 1 order server-side, returns R251 upgrade session, and rejects invalid claims', async () => {
    const firestore = await startMockFirestoreGrpcServer();
    const server = await startServer(firestore.host);

    const tokenIssuer = new PaymentGatewayService({
      secretKey: STRONG_SECRET,
      db: {
        collection: () => ({ doc: () => ({}) }),
        runTransaction: async (fn) => fn({}),
      },
    });

    const validTier1Token = tokenIssuer.issueEntitlementToken({
      sealId: 'seal_t1_paid_1029',
      buyerEmail: 'guest.buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
      sg26: 'C01600070000102900000',
    });

    const expiredTier1Token = tokenIssuer.issueEntitlementToken({
      sealId: 'seal_t1_paid_1029',
      buyerEmail: 'guest.buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
      durationHours: -1,
    });

    const pendingTier1Token = tokenIssuer.issueEntitlementToken({
      sealId: 'seal_t1_pending_1029',
      buyerEmail: 'guest.buyer@example.co.za',
      profile: 'TIER_1_FACTUAL',
    });

    const tier2Token = tokenIssuer.issueEntitlementToken({
      sealId: 'seal_t2_paid_1029',
      buyerEmail: 'guest.buyer@example.co.za',
    });

    const returnUrl = 'https://capewise.co.za/commercial/success';
    const cancelUrl =
      'https://capewise.co.za/commercial/cancel?erfNumber=1029&suburb=Sea+Point&profile=TIER_2_FEASIBILITY';

    try {
      // 1. Valid Tier 1 upgrade with omitted buyerEmail resolves email server-side and returns R251
      const upgradeRes = await fetch(`${server.base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '1029',
          suburb: 'Sea Point',
          priorOrderReference: TIER1_PAID_SESSION,
          priorEntitlementToken: validTier1Token,
          returnUrl,
          cancelUrl,
        }),
      });
      assert.equal(upgradeRes.status, 200);
      const upgradeBody = (await upgradeRes.json()) as Record<string, unknown>;
      assert.equal(upgradeBody.amountZar, 251);
      assert.equal(upgradeBody.isUpgrade, true);
      assert.equal(upgradeBody.profile, 'TIER_2_FEASIBILITY');
      assert.equal(typeof upgradeBody.checkoutUrl, 'string');

      // 2. Spoofed client priorPaidAmountZar without prior order credentials is ignored (full R450)
      const spoofedRes = await fetch(`${server.base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '1029',
          suburb: 'Sea Point',
          buyerEmail: 'spoof@example.co.za',
          priorPaidAmountZar: 199,
          returnUrl,
          cancelUrl,
        }),
      });
      assert.equal(spoofedRes.status, 200);
      const spoofedBody = (await spoofedRes.json()) as Record<string, unknown>;
      assert.equal(spoofedBody.amountZar, 450);
      assert.equal(spoofedBody.isUpgrade, false);

      // 3. Invalid priorOrderReference fails closed with 400
      const badRefRes = await fetch(`${server.base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '1029',
          suburb: 'Sea Point',
          priorOrderReference: '1000001',
          priorEntitlementToken: validTier1Token,
          returnUrl,
          cancelUrl,
        }),
      });
      assert.equal(badRefRes.status, 400);

      // 4. Expired entitlement token fails closed with 403
      const expiredRes = await fetch(`${server.base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '1029',
          suburb: 'Sea Point',
          priorOrderReference: TIER1_PAID_SESSION,
          priorEntitlementToken: expiredTier1Token,
          returnUrl,
          cancelUrl,
        }),
      });
      assert.equal(expiredRes.status, 403);

      // 5. Non-PAID prior transaction fails closed with 403
      const pendingRes = await fetch(`${server.base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '1029',
          suburb: 'Sea Point',
          priorOrderReference: TIER1_PENDING_SESSION,
          priorEntitlementToken: pendingTier1Token,
          returnUrl,
          cancelUrl,
        }),
      });
      assert.equal(pendingRes.status, 403);

      // 6. Tier 2 prior transaction fails closed with 400
      const tier2PriorRes = await fetch(`${server.base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '1029',
          suburb: 'Sea Point',
          priorOrderReference: TIER2_PAID_SESSION,
          priorEntitlementToken: tier2Token,
          returnUrl,
          cancelUrl,
        }),
      });
      assert.equal(tier2PriorRes.status, 400);

      // 7. Mismatched parcel fails closed with 400
      const mismatchRes = await fetch(`${server.base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profile: 'TIER_2_FEASIBILITY',
          erfNumber: '9999',
          suburb: 'Sea Point',
          priorOrderReference: TIER1_PAID_SESSION,
          priorEntitlementToken: validTier1Token,
          returnUrl,
          cancelUrl,
        }),
      });
      assert.equal(mismatchRes.status, 400);
    } finally {
      await server.stop();
      await firestore.close();
    }
  });
});
