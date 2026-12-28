/**
 * ============================================================
 * FILE: src/server/http/checkoutUrls.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for `src/server/http/checkoutUrls.ts`,
 *   `PayFastPaymentProvider.createSession` defense-in-depth validation, and
 *   live Express checkout route enforcement in `server.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify allowlisted production origins (`https://capewise.co.za`,
 *     `PRODUCTION_CORS_ORIGINS`, `APP_BASE_URL`, `CORS_ORIGINS`) preserve
 *     paths and query strings intact
 *   - Verify non-production loopback origins are permitted outside production
 *     and rejected in production
 *   - Verify rejection of external origins, lookalike domains, non-HTTP
 *     schemes (`javascript:`, `data:`), credentialed URLs, and non-loopback `http:`
 *   - Verify `resolveCheckoutNotifyUrl` derives strictly from `PAYFAST_NOTIFY_URL`
 *     or canonical `APP_BASE_URL`
 *   - Verify live `POST /api/commercial/checkout/snapshot` rejects untrusted
 *     redirect URLs with HTTP 400 (`INVALID_REDIRECT_URL`) and ignores spoofed
 *     `Host` / `X-Forwarded-Proto` headers when constructing `notify_url`
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test security regression suite for CWE-601 checkout redirect
 *   and callback URL hardening.
 *
 * KEY ELEMENTS:
 *   - Pure unit tests for `validateCheckoutRedirectUrl`,
 *     `resolveOptionalCheckoutRedirectUrl`, `resolveCheckoutNotifyUrl`
 *   - Defense-in-depth tests for `PayFastPaymentProvider.createSession`
 *   - Live Express subprocess test against `POST /api/commercial/checkout/snapshot`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:child_process, node:net, node:timers/promises
 *   - ./checkoutUrls.ts
 *   - ../corsConfig.ts
 *   - ../../services/commercial/PaymentGatewayService.ts
 *
 * DATA FLOW:
 *   Input:  Candidate redirect URLs, server configs, and synthetic local HTTP requests
 *   Output: Verified allow/reject decisions and signed PayFast checkout URL params
 *
 * CHANGE NOTES:
 *   - Added as regression coverage for allowlisting checkout redirect URLs
 *     and deriving `notifyUrl` strictly from server configuration.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (ephemeral loopback port only).
 *   - Never use real payment credentials or high-entropy token literals.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import {
  DEFAULT_APP_BASE_URL,
  INVALID_REDIRECT_URL_CODE,
  getAllowedCheckoutOrigins,
  resolveCanonicalAppBaseUrl,
  resolveCheckoutNotifyUrl,
  resolveOptionalCheckoutRedirectUrl,
  validateCheckoutNotifyUrl,
  validateCheckoutRedirectUrl,
} from './checkoutUrls.ts';
import { PRODUCTION_CORS_ORIGINS } from '../corsConfig.ts';
import { PayFastPaymentProvider } from '../../services/commercial/PaymentGatewayService.ts';

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

interface FirestoreFieldValue {
  stringValue?: string;
  booleanValue?: boolean;
}

interface FirestoreCommitRequest {
  writes?: Array<{
    update?: {
      name?: string;
      fields?: Record<string, FirestoreFieldValue>;
    };
  }>;
}

interface FirestoreBatchGetRequest {
  documents?: string[];
}

interface MockFirestoreHandle {
  port: number;
  writtenDocs: Map<string, Record<string, FirestoreFieldValue>>;
  close: () => Promise<void>;
}

async function startMockFirestoreGrpcServer(): Promise<MockFirestoreHandle> {
  const protoRoot = path.resolve(
    process.cwd(),
    'node_modules/@google-cloud/firestore/build/protos'
  );
  const protoPath = path.join(protoRoot, 'google/firestore/v1/firestore.proto');
  const packageDef = protoLoader.loadSync(protoPath, {
    keepCase: false,
    longs: String,
    enums: String,
    defaults: true,
    oneofs: true,
    includeDirs: [protoRoot],
  });
  const grpcPkg = grpc.loadPackageDefinition(packageDef) as unknown as {
    google: {
      firestore: {
        v1: {
          Firestore: {
            service: grpc.ServiceDefinition;
          };
        };
      };
    };
  };
  const firestoreService = grpcPkg.google.firestore.v1.Firestore.service;
  const writtenDocs = new Map<string, Record<string, FirestoreFieldValue>>();

  const server = new grpc.Server();
  server.addService(firestoreService, {
    commit(
      call: grpc.ServerUnaryCall<FirestoreCommitRequest, unknown>,
      callback: grpc.sendUnaryData<unknown>
    ) {
      const writes = Array.isArray(call.request?.writes) ? call.request.writes : [];
      const writeResults = writes.map((write) => {
        if (write?.update?.name) {
          const existing = writtenDocs.get(write.update.name) || {};
          writtenDocs.set(write.update.name, {
            ...existing,
            ...(write.update.fields || {}),
          });
        }
        return { updateTime: { seconds: Math.floor(Date.now() / 1000), nanos: 0 } };
      });
      callback(null, {
        writeResults,
        commitTime: { seconds: Math.floor(Date.now() / 1000), nanos: 0 },
      });
    },
    getDocument(
      _call: grpc.ServerUnaryCall<unknown, unknown>,
      callback: grpc.sendUnaryData<unknown>
    ) {
      callback({ code: grpc.status.NOT_FOUND, details: 'Document not found' });
    },
    batchGetDocuments(call: grpc.ServerWritableStream<FirestoreBatchGetRequest, unknown>) {
      const docs = Array.isArray(call.request?.documents) ? call.request.documents : [];
      for (const name of docs) {
        call.write({ missing: name });
      }
      call.end();
    },
    runQuery(call: grpc.ServerWritableStream<unknown, unknown>) {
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
    port,
    writtenDocs,
    close: () =>
      new Promise<void>((resolve) => {
        server.tryShutdown(() => resolve());
      }),
  };
}

test('validateCheckoutRedirectUrl accepts production allowlisted origins and preserves paths and queries', () => {
  const config = {
    nodeEnv: 'production',
    port: 3000,
    appBaseUrl: 'https://app.capewise.co.za/',
    corsOriginsEnv: 'https://staging.capewise.co.za, https://preview.capewise.co.za',
  };

  const validUrls = [
    'https://capewise.co.za/app/settings?tab=billing&billing=success',
    'https://capewise.co.za/commercial/cancel?erfNumber=1234&suburb=Camps+Bay',
    `${PRODUCTION_CORS_ORIGINS[0]}/commercial/success`,
    `${PRODUCTION_CORS_ORIGINS[1]}/app/map?erf=55443#details`,
    'https://app.capewise.co.za/app/settings?tab=billing&billing=cancelled',
    'https://staging.capewise.co.za/commercial/success',
    'https://preview.capewise.co.za/app/map',
  ];

  for (const url of validUrls) {
    const result = validateCheckoutRedirectUrl(url, config);
    assert.equal(result.ok, true, `expected ${url} to be allowed`);
    if (result.ok) {
      assert.equal(result.url, new URL(url).toString());
    }
  }
});

test('validateCheckoutRedirectUrl allows loopback http origins only outside production', () => {
  const devConfig = { nodeEnv: 'development', port: 4123 };
  const prodConfig = { nodeEnv: 'production', port: 4123 };

  for (const devUrl of [
    'http://localhost:5173/commercial/success',
    'http://127.0.0.1:3000/app/settings?tab=billing&billing=success',
    'http://localhost:4123/commercial/cancel?erfNumber=1234',
    'http://127.0.0.1:4123/app/map',
  ]) {
    const devResult = validateCheckoutRedirectUrl(devUrl, devConfig);
    assert.equal(devResult.ok, true, `expected ${devUrl} to be allowed in development`);

    const prodResult = validateCheckoutRedirectUrl(devUrl, prodConfig);
    assert.equal(prodResult.ok, false, `expected ${devUrl} to be rejected in production`);
  }
});

test('validateCheckoutRedirectUrl rejects external origins, lookalikes, non-HTTP schemes, credentials, and non-loopback http', () => {
  const configs = [
    { nodeEnv: 'production', port: 3000 },
    { nodeEnv: 'development', port: 3000 },
  ];

  const badUrls: unknown[] = [
    'https://example.invalid/phish',
    'https://example.invalid/cancel',
    'https://capewise.co.za.evil.invalid/app',
    'https://capewise-fd-dev.web.app.evil.invalid/app',
    'http://capewise.co.za/app/map',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'ftp://capewise.co.za/file',
    'https://user:pass@capewise.co.za/app/map',
    'https://user@capewise.co.za/app/map',
    '//example.invalid/phish',
    '/relative/path',
    '',
    '   ',
    null,
    undefined,
    12345,
  ];

  for (const config of configs) {
    for (const candidate of badUrls) {
      const result = validateCheckoutRedirectUrl(candidate, config);
      assert.equal(
        result.ok,
        false,
        `expected ${String(candidate)} to be rejected in ${config.nodeEnv}`,
      );
    }
  }
});

test('resolveOptionalCheckoutRedirectUrl falls back to canonical APP_BASE_URL when omitted and rejects disallowed values', () => {
  const config = {
    nodeEnv: 'production',
    port: 3000,
    appBaseUrl: 'https://capewise.co.za/',
  };

  const omitted = resolveOptionalCheckoutRedirectUrl(
    undefined,
    '/app/settings?tab=billing&billing=success',
    config,
  );
  assert.deepEqual(omitted, {
    ok: true,
    url: 'https://capewise.co.za/app/settings?tab=billing&billing=success',
  });

  const empty = resolveOptionalCheckoutRedirectUrl('   ', '/app/map', config);
  assert.deepEqual(empty, {
    ok: true,
    url: 'https://capewise.co.za/app/map',
  });

  const rejected = resolveOptionalCheckoutRedirectUrl(
    'https://example.invalid/phish',
    '/app/map',
    config,
  );
  assert.equal(rejected.ok, false);
});

test('resolveCanonicalAppBaseUrl and resolveCheckoutNotifyUrl derive strictly from server config', () => {
  assert.equal(
    resolveCanonicalAppBaseUrl({ nodeEnv: 'production' }),
    DEFAULT_APP_BASE_URL,
  );
  assert.equal(
    resolveCanonicalAppBaseUrl({ nodeEnv: 'production', appBaseUrl: 'http://localhost:3000' }),
    DEFAULT_APP_BASE_URL,
  );
  assert.equal(
    resolveCanonicalAppBaseUrl({ nodeEnv: 'production', appBaseUrl: 'https://user:pw@capewise.co.za' }),
    DEFAULT_APP_BASE_URL,
  );
  assert.equal(
    resolveCanonicalAppBaseUrl({ nodeEnv: 'production', appBaseUrl: 'https://custom.capewise.co.za/' }),
    'https://custom.capewise.co.za',
  );

  // Explicit PAYFAST_NOTIFY_URL wins when valid
  assert.equal(
    resolveCheckoutNotifyUrl('/api/commercial/webhook/payment', {
      nodeEnv: 'production',
      payfastNotifyUrl: 'https://api.capewise.co.za/api/commercial/webhook/payment',
      appBaseUrl: 'https://capewise.co.za',
    }),
    'https://api.capewise.co.za/api/commercial/webhook/payment',
  );

  // Falls back to canonical APP_BASE_URL when PAYFAST_NOTIFY_URL is unset or invalid
  assert.equal(
    resolveCheckoutNotifyUrl('/api/billing/webhook', {
      nodeEnv: 'production',
      appBaseUrl: 'https://capewise.co.za/',
    }),
    'https://capewise.co.za/api/billing/webhook',
  );
  assert.equal(
    resolveCheckoutNotifyUrl('/api/billing/webhook', {
      nodeEnv: 'production',
      payfastNotifyUrl: 'javascript:alert(1)',
      appBaseUrl: 'https://capewise.co.za',
    }),
    'https://capewise.co.za/api/billing/webhook',
  );

  assert.equal(
    validateCheckoutNotifyUrl('https://user:pw@api.capewise.co.za/webhook', { nodeEnv: 'production' }).ok,
    false,
  );
  assert.ok(getAllowedCheckoutOrigins({ nodeEnv: 'production' }).has('https://capewise.co.za'));
});

test('PayFastPaymentProvider.createSession enforces defense-in-depth validation on redirect and notify URLs', async () => {
  const provider = new PayFastPaymentProvider({
    merchantId: '10000100',
    merchantKey: 'test-merchant-key',
    passphrase: 'test-signing-phrase',
    isSandbox: true,
  });

  await assert.rejects(
    () =>
      provider.createSession({
        amountZar: 199,
        reference: 'ord_test_1',
        buyerEmail: 'buyer@capewise.co.za',
        itemName: 'CapeWise Factual Snapshot',
        returnUrl: 'https://example.invalid/phish',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
        notifyUrl: 'https://capewise.co.za/api/commercial/webhook/payment',
      }),
    new RegExp(INVALID_REDIRECT_URL_CODE),
  );

  await assert.rejects(
    () =>
      provider.createSession({
        amountZar: 199,
        reference: 'ord_test_2',
        buyerEmail: 'buyer@capewise.co.za',
        itemName: 'CapeWise Factual Snapshot',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'javascript:alert(1)',
        notifyUrl: 'https://capewise.co.za/api/commercial/webhook/payment',
      }),
    new RegExp(INVALID_REDIRECT_URL_CODE),
  );

  await assert.rejects(
    () =>
      provider.createSession({
        amountZar: 199,
        reference: 'ord_test_3',
        buyerEmail: 'buyer@capewise.co.za',
        itemName: 'CapeWise Factual Snapshot',
        returnUrl: 'https://capewise.co.za/commercial/success',
        cancelUrl: 'https://capewise.co.za/commercial/cancel',
        notifyUrl: 'https://user:pw@api.capewise.co.za/api/commercial/webhook/payment',
      }),
    /INVALID_NOTIFY_URL/,
  );

  const validSession = await provider.createSession({
    amountZar: 199,
    reference: 'ord_test_4',
    buyerEmail: 'buyer@capewise.co.za',
    itemName: 'CapeWise Factual Snapshot',
    returnUrl: 'https://capewise.co.za/commercial/success',
    cancelUrl: 'https://capewise.co.za/commercial/cancel?erfNumber=1234',
    notifyUrl: 'https://capewise.co.za/api/commercial/webhook/payment',
  });
  const parsedCheckout = new URL(validSession.checkoutUrl);
  assert.equal(
    parsedCheckout.searchParams.get('cancel_url'),
    'https://capewise.co.za/commercial/cancel?erfNumber=1234',
  );
  assert.equal(
    parsedCheckout.searchParams.get('notify_url'),
    'https://capewise.co.za/api/commercial/webhook/payment',
  );
});

test(
  'live POST /api/commercial/checkout/snapshot rejects untrusted redirect URLs and ignores spoofed Host/X-Forwarded-Proto',
  { timeout: 45000 },
  async () => {
    const port = await freePort();
    const mockFirestore = await startMockFirestoreGrpcServer();
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: 'production',
      FIRESTORE_EMULATOR_HOST: `127.0.0.1:${mockFirestore.port}`,
      GCE_METADATA_HOST: '127.0.0.1:1',
      PORT: String(port),
      PAYFAST_MERCHANT_ID: '10000100',
      PAYFAST_MERCHANT_KEY: 'test-merchant-key',
      PAYFAST_PASSPHRASE: 'test-signing-phrase',
      PAYFAST_SANDBOX: 'true',
      PAYMENT_HMAC_SECRET: 'test-hmac-secret',
    };

    const child = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
      cwd: process.cwd(),
      env,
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

      // 0. Missing or outdated consent must return HTTP 400
      const missingConsentRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          profile: 'TIER_1_FACTUAL',
          erfNumber: '1234',
          suburb: 'Camps Bay',
          buyerEmail: 'test@capewise.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel?erfNumber=1234',
          termsAccepted: false,
          policyVersion: '2026-12-01',
        }),
      });
      assert.equal(missingConsentRes.status, 400);
      const missingConsentBody = (await missingConsentRes.json()) as { code?: string };
      assert.equal(missingConsentBody.code, 'TERMS_ACCEPTANCE_REQUIRED');

      const outdatedConsentRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          profile: 'TIER_1_FACTUAL',
          erfNumber: '1234',
          suburb: 'Camps Bay',
          buyerEmail: 'test@capewise.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel?erfNumber=1234',
          termsAccepted: true,
          policyVersion: '2024-01-01',
        }),
      });
      assert.equal(outdatedConsentRes.status, 400);
      const outdatedConsentBody = (await outdatedConsentRes.json()) as { code?: string };
      assert.equal(outdatedConsentBody.code, 'POLICY_VERSION_INVALID');

      // 1. Disallowed returnUrl/cancelUrl with spoofed Host and X-Forwarded-Proto must return HTTP 400
      const rejectedRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Host: 'example.invalid',
          'X-Forwarded-Proto': 'https',
        },
        body: JSON.stringify({
          profile: 'TIER_1_FACTUAL',
          erfNumber: '1234',
          suburb: 'Camps Bay',
          buyerEmail: 'test@example.invalid',
          returnUrl: 'https://example.invalid/phish',
          cancelUrl: 'https://example.invalid/cancel',
          termsAccepted: true,
          policyVersion: '2026-12-01',
          privacyPolicyVersion: '2026-12-01',
          marketingOptIn: false,
        }),
      });
      assert.equal(rejectedRes.status, 400);
      const rejectedBody = (await rejectedRes.json()) as { code?: string; checkoutUrl?: string };
      assert.equal(rejectedBody.code, INVALID_REDIRECT_URL_CODE);
      assert.equal(rejectedBody.checkoutUrl, undefined);

      // 2. Allowlisted returnUrl/cancelUrl with spoofed Host and X-Forwarded-Proto must derive notify_url from config
      const acceptedRes = await fetch(`${base}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Host: 'example.invalid',
          'X-Forwarded-Proto': 'https',
        },
        body: JSON.stringify({
          profile: 'TIER_1_FACTUAL',
          erfNumber: '1234',
          suburb: 'Camps Bay',
          buyerEmail: 'test@capewise.co.za',
          returnUrl: 'https://capewise.co.za/commercial/success',
          cancelUrl: 'https://capewise.co.za/commercial/cancel?erfNumber=1234',
          termsAccepted: true,
          policyVersion: '2026-12-01',
          privacyPolicyVersion: '2026-12-01',
          marketingOptIn: false,
        }),
      });
      assert.equal(acceptedRes.status, 200);
      const acceptedBody = (await acceptedRes.json()) as { checkoutUrl: string; sessionId: string };
      const checkoutUrl = new URL(acceptedBody.checkoutUrl);
      assert.equal(
        checkoutUrl.searchParams.get('notify_url'),
        'https://capewise.co.za/api/commercial/webhook/payment',
      );
      assert.equal(
        checkoutUrl.searchParams.get('cancel_url'),
        'https://capewise.co.za/commercial/cancel?erfNumber=1234',
      );
      assert.ok(
        !acceptedBody.checkoutUrl.includes('example.invalid'),
        'signed checkoutUrl must never contain spoofed Host domain',
      );

      // Verify embedded consent metadata was written to commercial_transactions/{sessionId}
      const txDocEntry = Array.from(mockFirestore.writtenDocs.entries()).find(([name]) =>
        name.endsWith(`/commercial_transactions/${acceptedBody.sessionId}`)
      );
      assert.ok(txDocEntry, 'checkout must persist embedded consent metadata onto commercial_transactions');
      const [, txFields] = txDocEntry;
      assert.equal(txFields.policyVersion?.stringValue, '2026-12-01');
      assert.equal(txFields.privacyPolicyVersion?.stringValue, '2026-12-01');
      assert.equal(txFields.marketingOptIn?.booleanValue, false);
      assert.ok(txFields.termsAcceptedAt?.stringValue, 'termsAcceptedAt must be stamped');

      // 3. Verify POST /api/leads/interest enforces privacyPolicyVersion and writes consent fields
      const badLeadRes = await fetch(`${base}/api/leads/interest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'lead@capewise.co.za',
          privacyPolicyVersion: '2020-01-01',
          marketingOptIn: false,
        }),
      });
      assert.equal(badLeadRes.status, 400);

      const goodLeadRes = await fetch(`${base}/api/leads/interest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'lead@capewise.co.za',
          privacyPolicyVersion: '2026-12-01',
          marketingOptIn: true,
        }),
      });
      assert.equal(goodLeadRes.status, 200);
      const leadDocEntry = Array.from(mockFirestore.writtenDocs.entries()).find(([name]) =>
        name.includes('/pilot_interest/')
      );
      assert.ok(leadDocEntry, 'pilot_interest document must be written');
      const [, leadFields] = leadDocEntry;
      assert.equal(leadFields.privacyPolicyVersion?.stringValue, '2026-12-01');
      assert.equal(leadFields.marketingOptIn?.booleanValue, true);
      assert.ok(leadFields.consentRecordedAt?.stringValue, 'consentRecordedAt must be stamped');
    } finally {
      child.kill('SIGTERM');
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => child.once('exit', () => resolve()));
      }
      await mockFirestore.close();
    }
  },
);
