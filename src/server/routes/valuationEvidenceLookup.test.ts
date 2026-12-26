/**
 * ============================================================
 * FILE: src/server/routes/valuationEvidenceLookup.test.ts
 * PURPOSE:
 *   HTTP contract tests for POST /api/valuation/appeal/evidence-lookup:
 *   - 403 TENANT_REQUIRED when verified auth tenantId is missing
 *   - 400 NULL_ISLAND when [0, 0] coordinates are supplied
 *   - 400 INVALID_ERF when erfNumber is missing
 *   - 429 EVIDENCE_QUOTA_EXCEEDED when tenant lookup quota is exhausted
 *   - 200 normalized provenance-tagged response with cache hit on repeat lookup
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import { createValuationEvidenceLookupHandler } from './valuationEvidenceLookup.ts';
import { sanitizeAgentText } from '../text/sanitizeAgentText.ts';
import { InMemoryEvidenceCacheStore } from '../../services/valuation/valuationEvidenceService.ts';
import type { ValuationEvidenceProvider } from '../../services/valuation/valuationEvidenceProvider.ts';

import type { ValuationEvidenceLookupResponse } from '../../types/valuationAppeal.ts';

const realFetch = globalThis.fetch;

type MockAuth = { identity?: { uid?: string; tenantId?: string | null; role?: string } };
type MockAuthRequest = express.Request & { auth?: MockAuth };
type MockDocRef = { __col: string; __id: string };
type MockTx = {
  get: (ref: MockDocRef) => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  update: (ref: MockDocRef, patch: Record<string, unknown>) => void;
};

function createStubProvider(): ValuationEvidenceProvider {
  return {
    id: 'lightstone',
    displayName: 'Lightstone Property API',
    cacheTtlSeconds: 3600,
    licenseNotice: 'Licensed Lightstone valuation & Deeds Office feed',
    isConfigured: () => true,
    lookupParcelEvidence: async () => ({
      providerId: 'lightstone',
      providerName: 'Lightstone Property API',
      configured: true,
      retrievedAt: '2025-07-10T12:00:00Z',
      gv2022: {
        rollCycle: 'GV2022',
        marketValueZar: 3400000,
        valuationDate: '2022-07-01',
        sourceReference: 'COCT-GV2022-1042',
      },
      gv2025: {
        rollCycle: 'GV2025',
        marketValueZar: 4750000,
        valuationDate: '2025-07-01',
        sourceReference: 'COCT-GV2025-1042',
      },
      comparables: [
        {
          id: 'ls-comp-1',
          erfNumber: '1049',
          address: '14 Protea Road',
          suburb: 'Claremont',
          saleDate: '2025-02-14',
          salePriceZar: 3920000,
          extentM2: 710,
          distanceMeters: 290,
          transferReference: 'T19022/2025',
          deedNumber: 'T19022/2025',
        },
      ],
    }),
  };
}

function mount(options?: {
  auth?: MockAuth | null;
  db?: ReturnType<Parameters<typeof createValuationEvidenceLookupHandler>[0]['getDb']>;
  provider?: ValuationEvidenceProvider;
}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const authReq = req as MockAuthRequest;
    if (options && 'auth' in options) {
      if (options.auth) authReq.auth = options.auth;
    } else {
      authReq.auth = {
        identity: { uid: 'u-test', tenantId: 'tenant-1', role: 'standard_user' },
      };
    }
    next();
  });
  app.post(
    '/api/valuation/appeal/evidence-lookup',
    createValuationEvidenceLookupHandler({
      getDb: () => options?.db,
      sanitizeAgentText,
      planningError: (res, err) => {
        const e = err as { status?: number; message?: string; code?: string } | undefined;
        res.status(e?.status || 500).json({
          success: false,
          error: e?.message || 'Planning request failed',
          code: e?.code || 'PLANNING_ERROR',
        });
      },
      provider: options?.provider ?? createStubProvider(),
      cacheStore: new InMemoryEvidenceCacheStore(),
    })
  );
  return app;
}

async function withServer(app: express.Express, fn: (baseUrl: string) => Promise<void>) {
  const srv = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = srv.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('evidence-lookup rejects missing tenantId with 403 TENANT_REQUIRED', async () => {
  await withServer(mount({ auth: null }), async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/valuation/appeal/evidence-lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tenant-id': 'spoofed' },
      body: JSON.stringify({ erfNumber: '1042', suburb: 'Claremont' }),
    });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), {
      error: 'Missing tenant isolation context',
      code: 'TENANT_REQUIRED',
    });
  });
});

test('evidence-lookup rejects Null Island [0,0] with 400 NULL_ISLAND and missing erfNumber with 400 INVALID_ERF', async () => {
  await withServer(mount(), async (baseUrl) => {
    const nullIslandRes = await realFetch(`${baseUrl}/api/valuation/appeal/evidence-lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ erfNumber: '1042', coordinates: [0, 0] }),
    });
    assert.equal(nullIslandRes.status, 400);
    assert.deepEqual(await nullIslandRes.json(), {
      success: false,
      error: 'Spatial operations cannot be anchored on Null Island [0,0]',
      code: 'NULL_ISLAND',
    });

    const missingErfRes = await realFetch(`${baseUrl}/api/valuation/appeal/evidence-lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ suburb: 'Claremont' }),
    });
    assert.equal(missingErfRes.status, 400);
    const missingErfJson = (await missingErfRes.json()) as { code?: string };
    assert.equal(missingErfJson.code, 'INVALID_ERF');
  });
});

test('evidence-lookup returns 200 normalized provenance evidence and caches repeat queries', async () => {
  await withServer(mount(), async (baseUrl) => {
    const firstRes = await realFetch(`${baseUrl}/api/valuation/appeal/evidence-lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Claremont',
        sg21Code: 'C01600070000104200000',
        zoningCode: 'SR1',
      }),
    });
    assert.equal(firstRes.status, 200);
    const firstJson = (await firstRes.json()) as ValuationEvidenceLookupResponse;
    assert.equal(firstJson.success, true);
    assert.equal(firstJson.status, 'ok');
    assert.equal(firstJson.cache.hit, false);
    assert.equal(firstJson.gv2022Roll?.marketValueZar, 3400000);
    assert.equal(firstJson.gv2025Roll?.marketValueZar, 4750000);
    assert.equal(firstJson.comparables.length, 1);
    assert.equal(firstJson.comparables[0].transferReference, 'T19022/2025');
    assert.match(firstJson.evidenceDigest ?? '', /^[0-9a-f]{64}$/);

    const secondRes = await realFetch(`${baseUrl}/api/valuation/appeal/evidence-lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Claremont',
        sg21Code: 'C01600070000104200000',
        zoningCode: 'SR1',
      }),
    });
    assert.equal(secondRes.status, 200);
    const secondJson = (await secondRes.json()) as ValuationEvidenceLookupResponse;
    assert.equal(secondJson.cache.hit, true);
  });
});

test('evidence-lookup returns 429 EVIDENCE_QUOTA_EXCEEDED when tenant lookup quota is exhausted', async () => {
  const store: Record<string, Record<string, Record<string, unknown>>> = {
    subscriptions: {
      'tenant-1': {
        tenantId: 'tenant-1',
        planId: 'free',
        status: 'active',
        exportsUsed: 0,
        exportQuota: 3,
        evidenceLookupsUsed: 5,
        evidenceLookupQuota: 5,
      },
    },
    valuation_evidence_cache: {},
  };

  const mockDb = {
    collection: (col: string) => ({
      doc: (id: string) => ({
        __col: col,
        __id: id,
        get: async () => ({
          exists: Boolean(store[col]?.[id]),
          data: () => store[col]?.[id],
        }),
        set: async (data: Record<string, unknown>) => {
          store[col] = store[col] || {};
          store[col][id] = data;
        },
        delete: async () => {
          if (store[col]) delete store[col][id];
        },
      }),
    }),
    runTransaction: async <T>(fn: (tx: MockTx) => Promise<T>): Promise<T> => {
      const tx: MockTx = {
        get: async (ref: MockDocRef) => ({
          exists: Boolean(store[ref.__col]?.[ref.__id]),
          data: () => store[ref.__col]?.[ref.__id],
        }),
        update: (ref: MockDocRef, patch: Record<string, unknown>) => {
          store[ref.__col][ref.__id] = { ...store[ref.__col][ref.__id], ...patch };
        },
      };
      return fn(tx);
    },
  };

  await withServer(mount({ db: mockDb }), async (baseUrl) => {
    const res = await realFetch(`${baseUrl}/api/valuation/appeal/evidence-lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ erfNumber: '1042', suburb: 'Claremont' }),
    });
    assert.equal(res.status, 429);
    const json = (await res.json()) as ValuationEvidenceLookupResponse;
    assert.equal(json.code, 'EVIDENCE_QUOTA_EXCEEDED');
    assert.equal(json.allowManualEntry, true);
  });
});
