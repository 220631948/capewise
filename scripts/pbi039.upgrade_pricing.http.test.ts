/**
 * ============================================================
 * FILE: scripts/pbi039.upgrade_pricing.http.test.ts
 * PURPOSE:
 *   End-to-end HTTP route regression tests verifying:
 *   - Server-side R251 Tier 2 upgrade pricing on both
 *     POST /api/billing/create-checkout-session and
 *     POST /api/commercial/checkout/snapshot
 *   - Client-spoofed priorPaidAmountZar is ignored on both routes
 *   - Authenticated uid propagation on POST /api/commercial/checkout/snapshot
 *     (custom_str5) while preserving unauthenticated guest checkout
 *   - Cross-modal entitlement unlock via verified buyerEmail fallback on
 *     GET /api/billing/entitlements/status for legacy uid: null guest orders
 *   - Upgrade eligibility metadata returned by GET /api/billing/entitlements/status
 *
 * ARCHITECTURE ROLE:
 *   HTTP integration test suite for PBI-039 commercial checkout & entitlement parity.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:http, node:net, node:fs, node:path
 *   - @grpc/grpc-js, @grpc/proto-loader
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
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
const SIGNING_SECRET = 'test_signing_secret_for_upgrade_pricing_http_regression_only';
const PARCEL_SG26 = 'C0160000000005544300000000';
const FRESH_PARCEL_SG26 = 'C0160000000009999900000000';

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

interface QueryFilter {
  field: string;
  value: string;
}

function extractFieldFilters(filter: Record<string, unknown> | undefined): QueryFilter[] {
  if (!filter) return [];
  const fieldFilter = filter.fieldFilter as
    | { field?: { fieldPath?: string }; value?: { stringValue?: string } }
    | undefined;
  if (fieldFilter) {
    return [
      {
        field: fieldFilter.field?.fieldPath || '',
        value: String(fieldFilter.value?.stringValue ?? ''),
      },
    ];
  }
  const compositeFilter = filter.compositeFilter as { filters?: Array<Record<string, unknown>> } | undefined;
  if (compositeFilter && Array.isArray(compositeFilter.filters)) {
    return compositeFilter.filters.flatMap((f) => extractFieldFilters(f));
  }
  return [];
}

async function startAuthEmulatorStub() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      let localId = 'user-upgrader';
      try {
        const parsed = JSON.parse(body || '{}') as { localId?: string[] };
        if (Array.isArray(parsed.localId) && parsed.localId[0]) {
          localId = parsed.localId[0];
        }
      } catch {
        // ignore
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          users: [
            {
              localId,
              email: 'buyer@example.com',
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
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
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
  const protoDescriptor = grpc.loadPackageDefinition(packageDef) as unknown as {
    google: { firestore: { v1: { Firestore: { service: grpc.ServiceDefinition } } } };
  };
  const firestoreService = protoDescriptor.google.firestore.v1.Firestore.service;

  const docs: Record<string, Array<{ id: string; data: Record<string, unknown> }>> = {
    commercial_transactions: [
      {
        id: 'ord_guest_tier1_paid',
        data: {
          pspReference: 'ord_guest_tier1_paid',
          sessionId: 'pf_ord_guest_tier1_paid_session',
          amountZar: 199,
          buyerEmail: 'buyer@example.com',
          uid: null,
          sg26: PARCEL_SG26,
          erfNumber: '55443',
          suburb: 'Claremont',
          profile: 'TIER_1_FACTUAL',
          status: 'PAID',
          entitlementToken: 'stub-entitlement-marker-tier1',
          expiresAt: new Date(Date.now() + 12 * 3600 * 1000).toISOString(),
        },
      },
    ],
    subscriptions: [],
  };

  const dbPrefix = `projects/${PROJECT_ID}/databases/(default)/documents`;
  const nowTimestamp = { seconds: Math.floor(Date.now() / 1000), nanos: 0 };

  const server = new grpc.Server();
  server.addService(firestoreService, {
    RunQuery: (call: grpc.ServerWritableStream<Record<string, unknown>, Record<string, unknown>>) => {
      const sq = call.request?.structuredQuery as
        | { from?: Array<{ collectionId?: string }>; where?: Record<string, unknown> }
        | undefined;
      const collectionId = sq?.from?.[0]?.collectionId || '';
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
    BatchGetDocuments: (
      call: grpc.ServerWritableStream<Record<string, unknown>, Record<string, unknown>>
    ) => {
      const requested = (call.request?.documents as string[]) || [];
      for (const fullName of requested) {
        call.write({
          missing: fullName,
          readTime: nowTimestamp,
        });
      }
      call.end();
    },
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, boundPort) => {
      if (err) reject(err);
      else resolve(boundPort);
    });
  });

  return {
    host: `127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.tryShutdown(() => resolve())),
  };
}

test('Checkout routes compute R251 Tier 2 upgrade server-side, propagate uid, and unlock legacy guest orders', { timeout: 60000 }, async () => {
  const firestoreStub = await startMockFirestoreGrpcServer();
  const authStub = await startAuthEmulatorStub();
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;

  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: 'production',
    GOOGLE_CLOUD_PROJECT: PROJECT_ID,
    GCLOUD_PROJECT: PROJECT_ID,
    FIREBASE_AUTH_EMULATOR_HOST: authStub.host,
    FIRESTORE_EMULATOR_HOST: firestoreStub.host,
    GCE_METADATA_HOST: '127.0.0.1:1',
    PORT: String(port),
    PAYFAST_MERCHANT_ID: '10000100',
    PAYFAST_MERCHANT_KEY: '46f0cd694581a',
    PAYFAST_PASSPHRASE: 'test-signing-key-value',
    PAYFAST_SANDBOX: 'true',
    PAYMENT_HMAC_SECRET: SIGNING_SECRET,
    APP_URL: 'https://capewise.co.za',
  };

  const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env,
    stdio: 'ignore',
  });

  try {
    let ready = false;
    for (let attempt = 0; attempt < 150; attempt += 1) {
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

    const jwt = makeEmulatorJwt({
      uid: 'user-upgrader',
      email: 'buyer@example.com',
      tenantId: 'tenant-upgrader',
    });

    // 1. Authenticated POST /api/billing/create-checkout-session computes R251 upgrade delta server-side
    const billingUpgradeResp = await fetch(`${base}/api/billing/create-checkout-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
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
    assert.equal(billingUpgradeResp.status, 200);
    const billingUpgradeData = (await billingUpgradeResp.json()) as {
      amountZar: number;
      isUpgrade: boolean;
      checkoutUrl: string;
    };
    assert.equal(billingUpgradeData.amountZar, 251);
    assert.equal(billingUpgradeData.isUpgrade, true);
    assert.equal(new URL(billingUpgradeData.checkoutUrl).searchParams.get('custom_str5'), 'user-upgrader');

    // 2. Spoofed priorPaidAmountZar for a parcel WITHOUT a prior Tier 1 order is ignored (charges full R450)
    const billingSpoofResp = await fetch(`${base}/api/billing/create-checkout-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '99999',
        suburb: 'Sea Point',
        sg26: FRESH_PARCEL_SG26,
        priorPaidAmountZar: 400,
        returnUrl: 'https://capewise.co.za/app/map',
        cancelUrl: 'https://capewise.co.za/app/map',
      }),
    });
    assert.equal(billingSpoofResp.status, 200);
    const billingSpoofData = (await billingSpoofResp.json()) as {
      amountZar: number;
      isUpgrade: boolean;
    };
    assert.equal(billingSpoofData.amountZar, 450);
    assert.equal(billingSpoofData.isUpgrade, false);

    // 3. Authenticated POST /api/commercial/checkout/snapshot computes R251 AND propagates uid via custom_str5
    const snapshotAuthResp = await fetch(`${base}/api/commercial/checkout/snapshot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
      body: JSON.stringify({
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '55443',
        suburb: 'Claremont',
        sg26: PARCEL_SG26,
        buyerEmail: 'buyer@example.com',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      }),
    });
    assert.equal(snapshotAuthResp.status, 200);
    const snapshotAuthData = (await snapshotAuthResp.json()) as {
      amountZar: number;
      isUpgrade: boolean;
      checkoutUrl: string;
    };
    assert.equal(snapshotAuthData.amountZar, 251);
    assert.equal(snapshotAuthData.isUpgrade, true);
    assert.equal(new URL(snapshotAuthData.checkoutUrl).searchParams.get('custom_str5'), 'user-upgrader');

    // 4. Unauthenticated guest POST /api/commercial/checkout/snapshot still succeeds without auth,
    //    gets R251 when matching paid Tier 1 order exists, and ignores spoofed priorPaidAmountZar on fresh parcel
    const snapshotGuestUpgradeResp = await fetch(`${base}/api/commercial/checkout/snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '55443',
        suburb: 'Claremont',
        buyerEmail: 'buyer@example.com',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      }),
    });
    assert.equal(snapshotGuestUpgradeResp.status, 200);
    const snapshotGuestUpgradeData = (await snapshotGuestUpgradeResp.json()) as {
      amountZar: number;
      isUpgrade: boolean;
      checkoutUrl: string;
    };
    assert.equal(snapshotGuestUpgradeData.amountZar, 251);
    assert.equal(snapshotGuestUpgradeData.isUpgrade, true);
    assert.equal(new URL(snapshotGuestUpgradeData.checkoutUrl).searchParams.get('custom_str5'), null);

    const snapshotGuestSpoofResp = await fetch(`${base}/api/commercial/checkout/snapshot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profile: 'TIER_2_FEASIBILITY',
        erfNumber: '99999',
        suburb: 'Sea Point',
        buyerEmail: 'guest-fresh@example.com',
        priorPaidAmountZar: 350,
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
      }),
    });
    assert.equal(snapshotGuestSpoofResp.status, 200);
    const snapshotGuestSpoofData = (await snapshotGuestSpoofResp.json()) as {
      amountZar: number;
      isUpgrade: boolean;
    };
    assert.equal(snapshotGuestSpoofData.amountZar, 450);
    assert.equal(snapshotGuestSpoofData.isUpgrade, false);

    // 5. GET /api/billing/entitlements/status unlocks Tier 1 for signed-in buyer with legacy uid:null purchase
    const tier1StatusResp = await fetch(
      `${base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_SG26)}&profile=TIER_1_FACTUAL`,
      { headers: { Authorization: `Bearer ${jwt}` } }
    );
    assert.equal(tier1StatusResp.status, 200);
    const tier1Status = (await tier1StatusResp.json()) as {
      entitled: boolean;
      entitlementSource?: string;
      token?: string;
    };
    assert.equal(tier1Status.entitled, true);
    assert.equal(tier1Status.entitlementSource, 'per_parcel_token');
    assert.equal(tier1Status.token, 'stub-entitlement-marker-tier1');

    // 6. GET /api/billing/entitlements/status for Tier 2 surfaces R251 upgrade eligibility
    const tier2StatusResp = await fetch(
      `${base}/api/billing/entitlements/status?sg26=${encodeURIComponent(PARCEL_SG26)}&profile=TIER_2_FEASIBILITY`,
      { headers: { Authorization: `Bearer ${jwt}` } }
    );
    assert.equal(tier2StatusResp.status, 200);
    const tier2Status = (await tier2StatusResp.json()) as {
      entitled: boolean;
      isUpgradeEligible?: boolean;
      priorPaidAmountZar?: number;
      upgradeAmountZar?: number;
    };
    assert.equal(tier2Status.entitled, false);
    assert.equal(tier2Status.isUpgradeEligible, true);
    assert.equal(tier2Status.priorPaidAmountZar, 199);
    assert.equal(tier2Status.upgradeAmountZar, 251);
  } finally {
    child.kill('SIGTERM');
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise<void>((resolve) => child.once('exit', () => resolve()));
    }
    await authStub.close();
    await firestoreStub.close();
  }
});
