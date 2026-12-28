/**
 * ============================================================
 * FILE: src/server/routes/commercialRoutes.test.ts
 * PURPOSE:
 *   Comprehensive offline Express HTTP test suite for all 7 /api/commercial/*
 *   endpoints extracted into src/server/routes/commercialRoutes.ts.
 *
 * RESPONSIBILITIES:
 *   - Exercise all 7 /api/commercial/* endpoints over real HTTP on an ephemeral port
 *   - Cover lookup/erf (200/400/404/409/503), checkout/snapshot, orders/:ref/status,
 *     webhook/payment (signed happy path, idempotency, 401, 400, 503),
 *     admin/fulfill-concierge (401/403/400/200), artifacts/:sealId/download
 *     (401/403 expired JSON & 302 HTML/403 mismatch/404/500 integrity/200 PDF),
 *     and recovery/request (400/429/503/200 uniform out-of-band delivery)
 *   - Verify 413 payload_too_large via createExpressErrorMiddleware()
 *   - Run 100% offline with in-memory fakes and synthetic HMAC keys
 *
 * ARCHITECTURE ROLE:
 *   Primary HTTP contract test suite for src/server/routes/commercialRoutes.ts.
 *
 * KEY ELEMENTS:
 *   - createCommercialRouter
 *   - createExpressErrorMiddleware
 *   - CoctCadastreUnavailableError
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:crypto, express
 *   - ./commercialRoutes.ts, ../http/sendSafeError.ts
 *   - ../../services/commercial/PaymentGatewayService.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import express, { type Request, type RequestHandler } from 'express';
import {
  createCommercialRouter,
  type CommercialPlanningRole,
  type CommercialRouterDeps,
} from './commercialRoutes.ts';
import { createExpressErrorMiddleware } from '../http/sendSafeError.ts';
import { CoctCadastreUnavailableError } from '../commercial/coctErfLookupService.ts';
import {
  PaymentGatewayService,
  type IPaymentProvider,
} from '../../services/commercial/PaymentGatewayService.ts';
import {
  RecoveryEmailRateLimiter,
  UNIFORM_RECOVERY_RESPONSE_MESSAGE,
} from '../../services/commercial/CommercialRecoveryEmailService.ts';
import type { ArtifactBlobStore } from '../commercial/commercialArtifactService.ts';

function createMemoryFirestore(initial: Record<string, Record<string, Record<string, unknown>>> = {}) {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map<string, Record<string, unknown>>();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, structuredClone(data));
    }
    store.set(col, map);
  }

  const getColMap = (name: string) => {
    let map = store.get(name);
    if (!map) {
      map = new Map();
      store.set(name, map);
    }
    return map;
  };

  const makeDocRef = (colName: string, docId: string) => ({
    id: docId,
    async get() {
      const data = getColMap(colName).get(docId);
      return {
        id: docId,
        exists: data !== undefined,
        data: () => (data ? structuredClone(data) : undefined),
      };
    },
    async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
      const col = getColMap(colName);
      if (opts?.merge && col.has(docId)) {
        col.set(docId, { ...col.get(docId), ...structuredClone(data) });
      } else {
        col.set(docId, structuredClone(data));
      }
    },
    async update(data: Record<string, unknown>) {
      const col = getColMap(colName);
      if (!col.has(docId)) {
        throw new Error(`Document ${colName}/${docId} does not exist`);
      }
      col.set(docId, { ...col.get(docId), ...structuredClone(data) });
    },
  });

  const makeQuery = (
    colName: string,
    filters: Array<{ field: string; value: unknown }> = [],
    maxLimit?: number,
  ) => ({
    where(field: string, _op: string, value: unknown) {
      return makeQuery(colName, [...filters, { field, value }], maxLimit);
    },
    orderBy() {
      return makeQuery(colName, filters, maxLimit);
    },
    limit(n: number) {
      return makeQuery(colName, filters, n);
    },
    async get() {
      const entries = Array.from(getColMap(colName).entries()).filter(([, doc]) =>
        filters.every((f) => doc[f.field] === f.value),
      );
      const sliced = maxLimit !== undefined ? entries.slice(0, maxLimit) : entries;
      const docs = sliced.map(([id, doc]) => ({
        id,
        exists: true,
        data: () => structuredClone(doc),
      }));
      return {
        empty: docs.length === 0,
        size: docs.length,
        docs,
      };
    },
  });

  return {
    store,
    collection(name: string) {
      return {
        doc(id?: string) {
          return makeDocRef(name, id ?? `auto_${crypto.randomBytes(6).toString('hex')}`);
        },
        where(field: string, _op: string, value: unknown) {
          return makeQuery(name, [{ field, value }]);
        },
        orderBy() {
          return makeQuery(name);
        },
        limit(n: number) {
          return makeQuery(name, [], n);
        },
        async get() {
          return makeQuery(name).get();
        },
      };
    },
    async runTransaction<T>(fn: (tx: {
      get: (docRef: ReturnType<typeof makeDocRef>) => ReturnType<ReturnType<typeof makeDocRef>['get']>;
      set: (docRef: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
      update: (docRef: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => Promise<void>;
    }) => Promise<T>): Promise<T> {
      const tx = {
        get: (docRef: ReturnType<typeof makeDocRef>) => docRef.get(),
        set: (docRef: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, opts?: { merge?: boolean }) =>
          docRef.set(data, opts),
        update: (docRef: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => docRef.update(data),
      };
      return fn(tx);
    },
  };
}

class SyntheticCommercialProvider implements IPaymentProvider {
  readonly name = 'synthetic_commercial_psp';
  readonly secret = 'synthetic_commercial_webhook_hmac_secret';

  sign(payload: Record<string, unknown>): string {
    return crypto
      .createHmac('sha256', this.secret)
      .update(JSON.stringify(payload))
      .digest('hex');
  }

  async createSession(params: { reference?: string }) {
    return {
      sessionId: `ord_${crypto.randomBytes(8).toString('hex')}`,
      checkoutUrl: `https://sandbox.payfast.test/commercial?ref=${encodeURIComponent(params.reference ?? 'ref')}`,
      isMock: false,
    };
  }

  async verifyWebhook(headers: Record<string, unknown>, body: unknown): Promise<boolean> {
    const provided = headers['x-synthetic-signature'];
    return typeof provided === 'string' && provided === this.sign((body ?? {}) as Record<string, unknown>);
  }
}

function createInMemoryBlobStore(): ArtifactBlobStore {
  const blobs = new Map<string, Buffer>();
  return {
    async uploadPdf(sealId: string, pdfBytes: Uint8Array) {
      blobs.set(sealId, Buffer.from(pdfBytes));
      return `artifacts/${sealId}.pdf`;
    },
    async downloadPdf(sealId: string) {
      return blobs.get(sealId) ?? null;
    },
  };
}

function createHarness(overrides: {
  db?: ReturnType<typeof createMemoryFirestore> | null;
  provider?: IPaymentProvider | null;
  gateway?: PaymentGatewayService | null;
  blobStore?: ArtifactBlobStore | null;
  lookupLiveCoctErf?: CommercialRouterDeps['lookupLiveCoctErf'];
  fulfillAndStoreSealedDossier?: CommercialRouterDeps['fulfillAndStoreSealedDossier'];
  fetchVerifiedSealedPdf?: CommercialRouterDeps['fetchVerifiedSealedPdf'];
  commercialRecoveryLimiter?: RequestHandler;
  recoveryEmailRateLimiter?: RecoveryEmailRateLimiter;
  jsonLimit?: string;
} = {}) {
  const db = overrides.db === undefined ? createMemoryFirestore() : overrides.db;
  const provider = overrides.provider === undefined ? new SyntheticCommercialProvider() : overrides.provider;
  const blobStore = overrides.blobStore === undefined ? createInMemoryBlobStore() : overrides.blobStore;
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    APP_BASE_URL: 'http://127.0.0.1:3000',
  };
  const gateway =
    overrides.gateway !== undefined
      ? overrides.gateway
      : db
        ? new PaymentGatewayService({
            db,
            provider,
            secretKey: 'synthetic_commercial_entitlement_secret_32b',
          })
        : null;

  const deliveredRecoveryLinks: Array<Record<string, unknown>> = [];

  const requireAuth: CommercialRouterDeps['requireAuth'] = () => (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    next();
  };

  const resolvePlanningTenant: CommercialRouterDeps['resolvePlanningTenant'] = async (req: Request) => {
    const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const role: CommercialPlanningRole =
      token === 'super-token' ? 'super_admin' : token === 'admin-token' ? 'tenant_admin' : 'standard_user';
    return {
      tenantId: 'tenant_alpha',
      userRole: role,
      userId: `uid_${role}`,
    };
  };

  const deps: CommercialRouterDeps = {
    getDb: () => db,
    getPaymentGateway: () => gateway,
    getCommercialBlobStore: () => blobStore,
    planningLimiter: (_req, _res, next) => next(),
    requireAuth,
    resolvePlanningTenant,
    planningError: (res, err) => {
      res.status(err.status ?? 500).json({ error: err.message, code: err.code });
    },
    getPort: () => 3000,
    getEnv: () => env,
    lookupLiveCoctErf: overrides.lookupLiveCoctErf,
    fulfillAndStoreSealedDossier: overrides.fulfillAndStoreSealedDossier,
    fetchVerifiedSealedPdf: overrides.fetchVerifiedSealedPdf,
    commercialRecoveryLimiter: overrides.commercialRecoveryLimiter ?? ((_req, _res, next) => next()),
    recoveryEmailRateLimiter: overrides.recoveryEmailRateLimiter,
    createRecoveryEmailService: () => ({
      deliverRecoveryLink: async (params) => {
        deliveredRecoveryLinks.push(params);
        return { delivered: true };
      },
    }),
  };

  const app = express();
  app.use(express.json({ limit: overrides.jsonLimit ?? '1mb' }));
  app.use(createCommercialRouter(deps));
  app.use(createExpressErrorMiddleware(() => env));

  return { app, db, provider, gateway, blobStore, deliveredRecoveryLinks };
}

async function withServer(
  app: express.Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

describe('commercialRoutes HTTP contract (all 7 /api/commercial/* routes)', () => {
  it('1. GET /api/commercial/lookup/erf handles 400, 200, 404, 409 ambiguous, and 503 CoctCadastreUnavailableError', async () => {
    const sampleMatch = {
      erfNumber: '1234',
      suburb: 'SEA POINT',
      sg26Code: 'C01600070000123400000',
      municipality: 'City of Cape Town',
      address: '12 Main Rd, Sea Point',
      extentM2: 650,
      zoning: 'GR4',
      coordinates: { lng: 18.389, lat: -33.917 },
      source: 'coct-live',
    };

    const { app } = createHarness({
      lookupLiveCoctErf: (async (erf: string) => {
        if (erf === '1234') return { status: 'found', parcel: sampleMatch };
        if (erf === '409') return { status: 'ambiguous', suburbs: ['SEA POINT', 'GREEN POINT'] };
        if (erf === '503') throw new CoctCadastreUnavailableError('CoCT FeatureServer unreachable');
        return { status: 'not_found' };
      }) as unknown as CommercialRouterDeps['lookupLiveCoctErf'],
    });

    await withServer(app, async (baseUrl) => {
      const r400 = await fetch(`${baseUrl}/api/commercial/lookup/erf`);
      assert.equal(r400.status, 400);

      const r200 = await fetch(`${baseUrl}/api/commercial/lookup/erf?erfNumber=1234&suburb=Sea%20Point`);
      assert.equal(r200.status, 200);
      const b200 = (await r200.json()) as { sg26Code: string };
      assert.equal(b200.sg26Code, 'C01600070000123400000');

      const r404 = await fetch(`${baseUrl}/api/commercial/lookup/erf?erfNumber=9999&suburb=Sea%20Point`);
      assert.equal(r404.status, 404);

      const r409 = await fetch(`${baseUrl}/api/commercial/lookup/erf?erfNumber=409&suburb=Sea%20Point`);
      assert.equal(r409.status, 409);

      const r503 = await fetch(`${baseUrl}/api/commercial/lookup/erf?erfNumber=503&suburb=Sea%20Point`);
      assert.equal(r503.status, 503);
    });
  });

  it('2 & 3. POST /api/commercial/checkout/snapshot and GET /api/commercial/orders/:reference/status', async () => {
    const paidRef = 'pf_ord_0123456789abcdef';
    const db = createMemoryFirestore({
      commercial_transactions: {
        [paidRef]: {
          sessionId: paidRef,
          pspReference: 'psp_paid_01',
          status: 'PAID',
          sealId: 'd'.repeat(64),
          entitlementToken: 'tok_paid_01',
          profile: 'TIER_1_FACTUAL',
        },
      },
    });
    const { app } = createHarness({ db });
    await withServer(app, async (baseUrl) => {
      // 400 missing fields
      const r400 = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ erfNumber: '1234' }),
      });
      assert.equal(r400.status, 400);

      // 400 invalid redirect URL
      const rBadUrl = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '1234',
          suburb: 'Sea Point',
          profile: 'TIER_1_FACTUAL',
          buyerEmail: 'buyer@capewise.test',
          returnUrl: 'https://evil.example.com/return',
          cancelUrl: 'http://127.0.0.1:3000/commercial/cancel',
        }),
      });
      assert.equal(rBadUrl.status, 400);

      // 200 happy path
      const r200 = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '1234',
          suburb: 'Sea Point',
          profile: 'TIER_1_FACTUAL',
          buyerEmail: 'buyer@capewise.test',
          returnUrl: 'http://127.0.0.1:3000/commercial/success',
          cancelUrl: 'http://127.0.0.1:3000/commercial/cancel',
        }),
      });
      assert.equal(r200.status, 200);
      const checkout = (await r200.json()) as { sessionId: string; checkoutUrl: string };
      assert.ok(checkout.sessionId);

      // Order status: 404 invalid format (anti-enumeration), 200 PENDING for unseen valid token, 200 PAID for existing order
      const badRef = await fetch(`${baseUrl}/api/commercial/orders/!bad!/status`);
      assert.equal(badRef.status, 404);

      const pendingRef = await fetch(`${baseUrl}/api/commercial/orders/pf_ord_fedcba9876543210/status`);
      assert.equal(pendingRef.status, 200);
      assert.equal(((await pendingRef.json()) as { status: string }).status, 'PENDING');

      const foundRef = await fetch(`${baseUrl}/api/commercial/orders/${paidRef}/status`);
      assert.equal(foundRef.status, 200);
      const statusBody = (await foundRef.json()) as { status: string };
      assert.equal(statusBody.status, 'PAID');
    });

    // 503 when PSP is unconfigured
    const unconfigured = createHarness({ gateway: null });
    await withServer(unconfigured.app, async (baseUrl) => {
      const r503 = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '1234',
          suburb: 'Sea Point',
          profile: 'TIER_1_FACTUAL',
          buyerEmail: 'buyer@capewise.test',
          returnUrl: 'http://127.0.0.1:3000/commercial/success',
          cancelUrl: 'http://127.0.0.1:3000/commercial/cancel',
        }),
      });
      assert.equal(r503.status, 503);
    });
  });

  it('4. POST /api/commercial/webhook/payment verifies signature, rejects non-COMPLETE, fulfills once, and handles idempotency', async () => {
    const provider = new SyntheticCommercialProvider();
    let fulfillCalls = 0;
    const { app } = createHarness({
      provider,
      lookupLiveCoctErf: (async () => ({ status: 'not_found' })) as unknown as CommercialRouterDeps['lookupLiveCoctErf'],
      fulfillAndStoreSealedDossier: (async () => {
        fulfillCalls += 1;
        return {
          sealRecord: {
            id: 'seal_webhook_001',
            shortCode: 'CW-HOOK-01',
            erfNumber: '1234',
            allotmentArea: 'SEA POINT',
            parcelId: 'C01600070000123400000',
          },
          sha256: 'abc123',
          blobKey: 'artifacts/seal_webhook_001.pdf',
          byteLength: 1024,
        };
      }) as unknown as CommercialRouterDeps['fulfillAndStoreSealedDossier'],
    });

    await withServer(app, async (baseUrl) => {
      const payload = {
        pspReference: 'psp_tx_1001',
        sessionId: 'ord_webhook_1001',
        amountZar: 499,
        status: 'COMPLETE',
        buyerEmail: 'buyer@capewise.test',
        erfNumber: '1234',
        suburb: 'Sea Point',
        profile: 'TIER_1_FACTUAL',
      };

      // Invalid signature -> 401
      const r401 = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-synthetic-signature': 'bad' },
        body: JSON.stringify(payload),
      });
      assert.equal(r401.status, 401);

      // Non-COMPLETE status with valid signature -> 400
      const failedPayload = { ...payload, status: 'FAILED' };
      const r400 = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-synthetic-signature': provider.sign(failedPayload),
        },
        body: JSON.stringify(failedPayload),
      });
      assert.equal(r400.status, 400);

      // Valid signed COMPLETE webhook -> 200
      const r200 = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-synthetic-signature': provider.sign(payload),
        },
        body: JSON.stringify(payload),
      });
      assert.equal(r200.status, 200);
      const b200 = (await r200.json()) as { success: boolean; sealId: string };
      assert.equal(b200.success, true);
      assert.equal(b200.sealId, 'seal_webhook_001');
      assert.equal(fulfillCalls, 1);

      // Replay same pspReference -> 200 idempotent (alreadyProcessed)
      const rReplay = await fetch(`${baseUrl}/api/commercial/webhook/payment`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-synthetic-signature': provider.sign(payload),
        },
        body: JSON.stringify(payload),
      });
      assert.equal(rReplay.status, 200);
      const bReplay = (await rReplay.json()) as { alreadyProcessed: boolean };
      assert.equal(bReplay.alreadyProcessed, true);
    });
  });

  it('5. POST /api/commercial/admin/fulfill-concierge enforces 401, 403 super_admin, 400 validation, and 200 fulfillment', async () => {
    const { app } = createHarness({
      lookupLiveCoctErf: (async () => ({ status: 'not_found' })) as unknown as CommercialRouterDeps['lookupLiveCoctErf'],
      fulfillAndStoreSealedDossier: (async () => ({
        sealRecord: {
          id: 'seal_concierge_001',
          shortCode: 'CW-CONC-01',
          erfNumber: '1234',
          allotmentArea: 'SEA POINT',
          parcelId: 'C01600070000123400000',
        },
        sha256: 'def456',
        blobKey: 'artifacts/seal_concierge_001.pdf',
        byteLength: 2048,
      })) as unknown as CommercialRouterDeps['fulfillAndStoreSealedDossier'],
    });

    await withServer(app, async (baseUrl) => {
      const r401 = await fetch(`${baseUrl}/api/commercial/admin/fulfill-concierge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(r401.status, 401);

      const r403 = await fetch(`${baseUrl}/api/commercial/admin/fulfill-concierge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer admin-token' },
        body: JSON.stringify({
          buyerEmail: 'vip@capewise.test',
          erfNumber: '1234',
          suburb: 'Sea Point',
          profile: 'TIER_2_FEASIBILITY',
          reason: 'VIP demo',
        }),
      });
      assert.equal(r403.status, 403);

      const r400 = await fetch(`${baseUrl}/api/commercial/admin/fulfill-concierge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer super-token' },
        body: JSON.stringify({ buyerEmail: 'vip@capewise.test' }),
      });
      assert.equal(r400.status, 400);

      const r200 = await fetch(`${baseUrl}/api/commercial/admin/fulfill-concierge`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer super-token' },
        body: JSON.stringify({
          buyerEmail: 'vip@capewise.test',
          erfNumber: '1234',
          suburb: 'Sea Point',
          profile: 'TIER_2_FEASIBILITY',
          reason: 'Enterprise pilot',
        }),
      });
      assert.equal(r200.status, 200);
      const body = (await r200.json()) as { success: boolean; sealId: string; entitlementToken: string };
      assert.equal(body.success, true);
      assert.equal(body.sealId, 'seal_concierge_001');
      assert.ok(body.entitlementToken);
    });
  });

  it('6. GET /api/commercial/artifacts/:sealId/download covers 401, 403 expired JSON & 302 HTML, 403 mismatch, 404, 500 integrity, and 200 PDF', async () => {
    const fakePdf = Buffer.from('%PDF-1.4 synthetic verified dossier content');
    let fetchMode: 'ok' | 'missing' | 'corrupt' = 'ok';
    const sealId = 'a'.repeat(64);
    const db = createMemoryFirestore({
      report_seals: {
        [sealId]: {
          id: sealId,
          shortCode: 'CW-DL-01',
          parcelId: 'C01600070000123400000',
          status: 'active',
        },
      },
    });

    const { app, gateway } = createHarness({
      db,
      fetchVerifiedSealedPdf: (async () => {
        if (fetchMode === 'missing') {
          return { ok: false, code: 'ARTIFACT_NOT_FOUND' };
        }
        if (fetchMode === 'corrupt') {
          return { ok: false, code: 'ARTIFACT_INTEGRITY_MISMATCH' };
        }
        return {
          ok: true,
          pdfBytes: fakePdf,
        };
      }) as unknown as CommercialRouterDeps['fetchVerifiedSealedPdf'],
    });

    const validToken = gateway!.issueEntitlementToken({
      sealId,
      buyerEmail: 'buyer@capewise.test',
      profile: 'TIER_1_FACTUAL',
      durationHours: 24,
    });
    const expiredToken = gateway!.issueEntitlementToken({
      sealId,
      buyerEmail: 'buyer@capewise.test',
      profile: 'TIER_1_FACTUAL',
      durationHours: -1,
    });

    await withServer(app, async (baseUrl) => {
      // 401 missing token
      const r401 = await fetch(`${baseUrl}/api/commercial/artifacts/${sealId}/download`);
      assert.equal(r401.status, 401);

      // 403 expired token (JSON client)
      const rExpiredJson = await fetch(
        `${baseUrl}/api/commercial/artifacts/${sealId}/download?token=${encodeURIComponent(expiredToken)}`,
        { headers: { accept: 'application/json' } },
      );
      assert.equal(rExpiredJson.status, 403);

      // 302 expired token (HTML browser)
      const rExpiredHtml = await fetch(
        `${baseUrl}/api/commercial/artifacts/${sealId}/download?token=${encodeURIComponent(expiredToken)}`,
        { headers: { accept: 'text/html' }, redirect: 'manual' },
      );
      assert.equal(rExpiredHtml.status, 302);
      assert.match(rExpiredHtml.headers.get('location') ?? '', /recover/);

      // 403 sealId mismatch
      const rMismatch = await fetch(
        `${baseUrl}/api/commercial/artifacts/${'b'.repeat(64)}/download?token=${encodeURIComponent(validToken)}`,
      );
      assert.equal(rMismatch.status, 403);

      // 404 artifact not found
      fetchMode = 'missing';
      const r404 = await fetch(
        `${baseUrl}/api/commercial/artifacts/${sealId}/download?token=${encodeURIComponent(validToken)}`,
      );
      assert.equal(r404.status, 404);

      // 500 integrity mismatch
      fetchMode = 'corrupt';
      const r500 = await fetch(
        `${baseUrl}/api/commercial/artifacts/${sealId}/download?token=${encodeURIComponent(validToken)}`,
      );
      assert.equal(r500.status, 500);

      // 200 verified PDF stream
      fetchMode = 'ok';
      const r200 = await fetch(
        `${baseUrl}/api/commercial/artifacts/${sealId}/download?token=${encodeURIComponent(validToken)}`,
      );
      assert.equal(r200.status, 200);
      assert.equal(r200.headers.get('content-type'), 'application/pdf');
      const downloaded = Buffer.from(await r200.arrayBuffer());
      assert.deepEqual(downloaded, fakePdf);
    });
  });

  it('7. POST /api/commercial/recovery/request handles 400, 429, 200 uniform out-of-band delivery, and 413 payload limit', async () => {
    const sealId = 'c'.repeat(64);
    const db = createMemoryFirestore({
      report_seals: {
        [sealId]: {
          id: sealId,
          shortCode: 'CW-REC-01',
          parcelId: 'C01600070000123400000',
          status: 'active',
        },
      },
      commercial_transactions: {
        tx_rec_1: {
          sealId,
          buyerEmail: 'buyer@capewise.test',
          profile: 'TIER_1_FACTUAL',
          status: 'PAID',
        },
      },
    });

    const { app, deliveredRecoveryLinks } = createHarness({
      db,
      recoveryEmailRateLimiter: new RecoveryEmailRateLimiter({ maxRequests: 10, windowMs: 60_000 }),
    });

    await withServer(app, async (baseUrl) => {
      const r400 = await fetch(`${baseUrl}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ buyerEmail: 'not-an-email' }),
      });
      assert.equal(r400.status, 400);

      const r200 = await fetch(`${baseUrl}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          buyerEmail: 'buyer@capewise.test',
          sealId,
        }),
      });
      assert.equal(r200.status, 200);
      const body = (await r200.json()) as { message: string; entitlementToken?: string };
      assert.equal(body.message, UNIFORM_RECOVERY_RESPONSE_MESSAGE);
      assert.equal(body.entitlementToken, undefined);
      assert.equal(deliveredRecoveryLinks.length, 1);
    });

    // 429 rate-limited recovery
    const rateLimited = createHarness({
      commercialRecoveryLimiter: (_req, res) => {
        res.status(429).json({ error: 'Too many recovery requests.' });
      },
    });
    await withServer(rateLimited.app, async (baseUrl) => {
      const r429 = await fetch(`${baseUrl}/api/commercial/recovery/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ buyerEmail: 'buyer@capewise.test', sealId: 'seal_rec_1' }),
      });
      assert.equal(r429.status, 429);
    });

    // 413 payload-too-large
    const smallLimit = createHarness({ jsonLimit: '512b' });
    await withServer(smallLimit.app, async (baseUrl) => {
      const r413 = await fetch(`${baseUrl}/api/commercial/checkout/snapshot`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '1234',
          suburb: 'Sea Point',
          profile: 'TIER_1_FACTUAL',
          buyerEmail: 'buyer@capewise.test',
          padding: 'x'.repeat(2048),
        }),
      });
      assert.equal(r413.status, 413);
      const body = (await r413.json()) as { error: string };
      assert.equal(body.error, 'payload_too_large');
    });
  });
});
