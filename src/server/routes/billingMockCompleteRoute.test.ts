/**
 * ============================================================
 * FILE: src/server/routes/billingMockCompleteRoute.test.ts
 * PURPOSE:
 *   Verify that POST /api/billing/mock-complete is disabled in production,
 *   when MOCK_PAYFAST is not explicitly enabled, or when PayFast credentials
 *   are configured, while remaining functional in non-production mock mode.
 *
 * RESPONSIBILITIES:
 *   - Test conditional route registration across production and dev/test envs
 *   - Test defense-in-depth handler checks against non-MockPaymentProvider
 *   - Confirm no entitlementToken or Firestore write occurs when denied
 *   - Confirm happy-path mock completion succeeds in non-production mock mode
 *
 * ARCHITECTURE ROLE:
 *   Security regression test suite for POST /api/billing/mock-complete.
 *
 * KEY ELEMENTS:
 *   - isMockPaymentCompleteEnabled matrix tests
 *   - registerMockPaymentCompleteRoute Express HTTP tests
 *   - createMockPaymentCompleteHandler defense-in-depth tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./billingMockCompleteRoute.ts
 *   - ../../services/commercial/PaymentGatewayService.ts
 *
 * DATA FLOW:
 *   Input: Synthetic Express HTTP requests and in-memory Firestore stub
 *   Output: Status code and JSON payload assertions
 *
 * CHANGE NOTES:
 *   - Added with CWE-489 fix gating /api/billing/mock-complete.
 *
 * AI AGENT NOTES:
 *   - Uses dummy in-memory stubs only; never uses live credentials.
 * ============================================================
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import express, { type RequestHandler } from 'express';
import {
  MockPaymentProvider,
  PayFastPaymentProvider,
  PaymentGatewayService,
} from '../../services/commercial/PaymentGatewayService.ts';
import {
  createMockPaymentCompleteHandler,
  isMockPaymentCompleteEnabled,
  registerMockPaymentCompleteRoute,
} from './billingMockCompleteRoute.ts';

function makeInMemoryDb() {
  const docs = new Map<string, Record<string, unknown>>();
  return {
    docs,
    collection: (name: string) => ({
      doc: (id: string) => ({ key: `${name}/${id}` }),
    }),
    runTransaction: async <T>(
      fn: (tx: {
        get: (ref: { key: string }) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
        set: (ref: { key: string }, data: Record<string, unknown>) => Promise<void>;
      }) => Promise<T>
    ) => {
      const tx = {
        get: async (ref: { key: string }) => ({
          exists: docs.has(ref.key),
          data: () => docs.get(ref.key),
        }),
        set: async (ref: { key: string }, data: Record<string, unknown>) => {
          docs.set(ref.key, data);
        },
      };
      return fn(tx);
    },
  };
}

const fakeAuthMiddleware: RequestHandler = (req, _res, next) => {
  (req as unknown as { auth: { uid: string; email: string } }).auth = {
    uid: 'test-user-1',
    email: 'tester@example.com',
  };
  next();
};

async function withServer(
  env: NodeJS.ProcessEnv,
  providerFactory: () => MockPaymentProvider | PayFastPaymentProvider | undefined,
  run: (baseUrl: string, db: ReturnType<typeof makeInMemoryDb>, registered: boolean) => Promise<void>
) {
  const db = makeInMemoryDb();
  const app = express();
  app.use(express.json());

  const registered = registerMockPaymentCompleteRoute(app, {
    authMiddleware: fakeAuthMiddleware,
    getDb: () => db,
    getEnv: () => env,
    getPaymentGatewayService: (database) =>
      new PaymentGatewayService({
        provider: providerFactory(),
        db: database as ReturnType<typeof makeInMemoryDb>,
        secretKey: 'unit-test-hmac-secret',
      }),
  });

  // Match server.ts unmatched /api/* JSON 404 middleware
  app.use((req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      return res.status(404).json({
        error: 'not_found',
        detail: `No API route is mounted for ${req.method} ${req.path}`,
      });
    }
    next();
  });

  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await run(baseUrl, db, registered);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('isMockPaymentCompleteEnabled enforces non-production, explicit MOCK_PAYFAST=true, and absent PayFast creds', () => {
  assert.equal(isMockPaymentCompleteEnabled({ NODE_ENV: 'production' }), false);
  assert.equal(isMockPaymentCompleteEnabled({ NODE_ENV: 'production', MOCK_PAYFAST: 'true' }), false);
  assert.equal(isMockPaymentCompleteEnabled({ NODE_ENV: 'development' }), false);
  assert.equal(isMockPaymentCompleteEnabled({ NODE_ENV: 'development', MOCK_PAYFAST: 'false' }), false);
  assert.equal(
    isMockPaymentCompleteEnabled({
      NODE_ENV: 'development',
      MOCK_PAYFAST: 'true',
      PAYFAST_MERCHANT_ID: '10000100',
      PAYFAST_MERCHANT_KEY: 'test-key',
    }),
    false
  );
  assert.equal(
    isMockPaymentCompleteEnabled({
      NODE_ENV: 'development',
      MOCK_PAYFAST: 'true',
      PAYFAST_MERCHANT_ID: '10000100',
    }),
    false
  );
  assert.equal(
    isMockPaymentCompleteEnabled({
      NODE_ENV: 'development',
      MOCK_PAYFAST: 'true',
      PAYFAST_MERCHANT_KEY: 'test-key',
    }),
    false
  );
  assert.equal(isMockPaymentCompleteEnabled({ NODE_ENV: 'development', MOCK_PAYFAST: 'true' }), true);
  assert.equal(isMockPaymentCompleteEnabled({ NODE_ENV: 'test', MOCK_PAYFAST: 'true' }), true);
});

for (const scenario of [
  {
    name: 'NODE_ENV=production with MOCK_PAYFAST unset',
    env: { NODE_ENV: 'production' },
  },
  {
    name: 'NODE_ENV=production with MOCK_PAYFAST=true',
    env: { NODE_ENV: 'production', MOCK_PAYFAST: 'true' },
  },
  {
    name: 'NODE_ENV=production with PayFast credentials',
    env: {
      NODE_ENV: 'production',
      PAYFAST_MERCHANT_ID: 'prod_test_merchant_id',
      PAYFAST_MERCHANT_KEY: 'prod_test_merchant_key',
    },
  },
  {
    name: 'non-production with MOCK_PAYFAST unset',
    env: { NODE_ENV: 'development' },
  },
  {
    name: 'non-production with MOCK_PAYFAST=true and PayFast credentials present',
    env: {
      NODE_ENV: 'development',
      MOCK_PAYFAST: 'true',
      PAYFAST_MERCHANT_ID: 'dev_merchant_id',
      PAYFAST_MERCHANT_KEY: 'dev_merchant_key',
    },
  },
]) {
  test(`POST /api/billing/mock-complete returns 404 and writes nothing when ${scenario.name}`, async () => {
    await withServer(scenario.env, () => new MockPaymentProvider(), async (baseUrl, db, registered) => {
      assert.equal(registered, false, 'route must not be registered');
      const response = await fetch(`${baseUrl}/api/billing/mock-complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'test_sess_marker_001',
          pspReference: 'test_pf_marker_001',
          sg26: 'TEST_SG26_MARKER_001',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
        }),
      });
      assert.equal(response.status, 404);
      const body = (await response.json()) as { entitlementToken?: string };
      assert.equal(body.entitlementToken, undefined);
      assert.equal(db.docs.size, 0, 'no transaction may be written when route is disabled');
    });
  });
}

test('POST /api/billing/mock-complete succeeds in non-production when MOCK_PAYFAST=true and PayFast is unconfigured', async () => {
  await withServer(
    { NODE_ENV: 'development', MOCK_PAYFAST: 'true' },
    () => new MockPaymentProvider(),
    async (baseUrl, db, registered) => {
      assert.equal(registered, true, 'route must be registered in non-production mock mode');
      const response = await fetch(`${baseUrl}/api/billing/mock-complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sessionId: 'dev_sess_001',
          pspReference: 'dev_pf_001',
          sg26: 'C01600000000012300000',
          profile: 'TIER_1_FACTUAL',
          amountZar: 199,
        }),
      });
      assert.equal(response.status, 200);
      const body = (await response.json()) as {
        success?: boolean;
        entitlementToken?: string;
        orderId?: string;
      };
      assert.equal(body.success, true);
      assert.equal(body.orderId, 'dev_pf_001');
      assert.ok(typeof body.entitlementToken === 'string' && body.entitlementToken.includes('.'));
      assert.equal(db.docs.size, 2);
      const txDoc = db.docs.get('commercial_transactions/dev_pf_001');
      assert.ok(txDoc, 'commercial transaction document must be written');
      assert.match(String(txDoc.invoiceNumber ?? ''), /^CW-\d{6}-000001$/);
      const seqDoc = db.docs.get('invoice_sequences/global');
      assert.equal(seqDoc?.lastSequence, 1);
    }
  );
});

test('createMockPaymentCompleteHandler defense-in-depth returns 403 when active provider is not MockPaymentProvider', async () => {
  for (const provider of [
    undefined,
    new PayFastPaymentProvider({ merchantId: 'id', merchantKey: 'key' }),
  ]) {
    const db = makeInMemoryDb();
    const handler = createMockPaymentCompleteHandler({
      getDb: () => db,
      getEnv: () => ({ NODE_ENV: 'development', MOCK_PAYFAST: 'true' }),
      getPaymentGatewayService: (database) =>
        new PaymentGatewayService({
          provider,
          db: database as ReturnType<typeof makeInMemoryDb>,
          secretKey: 'unit-test-hmac-secret',
        }),
    });

    let statusCode = 200;
    let responseBody: Record<string, unknown> | undefined;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: Record<string, unknown>) {
        responseBody = payload;
        return this;
      },
    };

    await handler(
      {
        body: { pspReference: 'defense_test_1', sg26: 'TEST_SG26' },
        auth: { uid: 'u1', email: 'u1@example.com' },
      } as never,
      res as never,
      (() => {}) as never
    );

    assert.equal(statusCode, 403);
    assert.equal(responseBody?.code, 'MOCK_PAYMENT_DISABLED');
    assert.equal(responseBody?.entitlementToken, undefined);
    assert.equal(db.docs.size, 0);
  }
});
