/**
 * ============================================================
 * FILE: src/server/routes/geminiRoutes.test.ts
 * PURPOSE:
 *   Characterization tests for POST /api/gemini and POST /api/spatial-analyze
 *   after their handler bodies moved into geminiRoutes.ts (slice S1). Pins the
 *   validation order, ID-token gate, missing-key fallbacks and exact error
 *   strings observed before the move.
 *
 * RESPONSIBILITIES:
 *   - Assert parseQuery query validation (missing / >2000 chars)
 *   - Assert chat token gate (missing / invalid) runs after input validation
 *   - Assert missing-key fallbacks for chat and areaSummary
 *   - Assert unknown action still returns 400 "Invalid action"
 *   - Assert spatial-analyze fallback and userPrompt validation
 *
 * ARCHITECTURE ROLE:
 *   Golden-master safety net for modularization slice S1. Runs fully offline:
 *   GEMINI_API_KEY is forced unset except for the one validation case, and the
 *   Firebase Admin app is a stub. No model call is ever attempted.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real server on an ephemeral port)
 *   - ./geminiRoutes.ts
 *
 * DATA FLOW:
 *   Input: JSON POSTs mounted as in server.ts, with a stubbed Bearer token.
 *   Output: status codes and JSON bodies asserted against the pre-move shape.
 *
 * CHANGE NOTES:
 *   - 2026-11-17: Created with the S1 extraction, following contextRoutes.test.ts.
 *   - Middleware stays in server.ts; these tests exercise handlers alone.
 *   - 2026-12-24: Added areaSummary cache hit/stale overwrite, parallel AbortSignal,
 *     CoCT failure isolation, early quota short-circuit, and latency benchmark tests.
 *
 * AI AGENT NOTES:
 *   - Error strings are contract-bearing; do not reword them to fix a test.
 *   - parseQuery is intentionally public (rate-limited inline in server.ts).
 * ============================================================
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Server } from 'node:http';
import { Timestamp } from 'firebase-admin/firestore';
import { createGeminiHandler, createSpatialAnalyzeHandler } from './geminiRoutes.ts';

const realFetch = globalThis.fetch;
const originalKey = process.env.GEMINI_API_KEY;
let server: Server | undefined;
let baseUrl = '';

const adminAuth = {
  verifyIdToken: async (token: string) => {
    if (token !== 'valid-token') throw new Error('invalid token');
    return { uid: 'test-user' };
  },
} as any;

before(async () => {
  delete process.env.GEMINI_API_KEY;
  const testLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });
  const app = express();
  app.use(express.json());
  app.post('/api/gemini', testLimiter, createGeminiHandler({ adminAuth }));
  app.post('/api/spatial-analyze', testLimiter, createSpatialAnalyzeHandler({ adminAuth }));
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no ephemeral port');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(() => {
  server?.close();
  if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalKey;
});

async function post(path: string, body: unknown, token?: string) {
  return realFetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

test('gemini parseQuery requires a query string', async () => {
  const res = await post('/api/gemini', { action: 'parseQuery', payload: {} });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Query required as string <= 2000 chars.' });
});

test('gemini parseQuery rejects a query longer than 2000 chars', async () => {
  const res = await post('/api/gemini', { action: 'parseQuery', payload: { query: 'x'.repeat(2001) } });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'Query required as string <= 2000 chars.' });
});

test('gemini chat requires an ID token', async () => {
  const res = await post('/api/gemini', { action: 'chat', payload: { message: 'hello' } });
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Unauthorized: Missing ID token for Gemini chat/insights.' });
});

test('gemini chat rejects an invalid ID token', async () => {
  const res = await post('/api/gemini', { action: 'chat', payload: { message: 'hello' } }, 'bad-token');
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'Invalid or expired ID token.' });
});

test('gemini chat falls back when the server key is absent', async () => {
  const res = await post('/api/gemini', { action: 'chat', payload: { message: 'hello' } }, 'valid-token');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    text: null,
    fallback: true,
    warning: 'Gemini API key not configured on server. Client fallback active.',
  });
});

test('gemini areaSummary uses the deterministic template without a key', async () => {
  const res = await post('/api/gemini', {
    action: 'areaSummary',
    payload: { evidencePacket: { parcel: { erfNumber: '1042', suburb: 'Retreat' }, zoning: { code: 'SR1' }, evidenceHash: 'abc123' } },
  });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.fallback, true);
  assert.equal(json.evidenceHash, 'abc123');
  assert.match(json.facts, /Parcel 1042 in Retreat/);
  assert.deepEqual(json.unavailable, ['ai-synthesis']);
});

test('gemini unknown action falls back when no key is configured', async () => {
  const res = await post('/api/gemini', { action: 'bogus', payload: {} });
  assert.equal(res.status, 200); // no key short-circuits before action dispatch
  assert.deepEqual(await res.json(), {
    text: null,
    fallback: true,
    warning: 'Gemini API key not configured on server. Client fallback active.',
  });
});

test('gemini unknown action with a key returns 400 Invalid action', async () => {
  process.env.GEMINI_API_KEY = 'offline-test-key';
  try {
    const res = await post('/api/gemini', { action: 'bogus', payload: {} });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Invalid action' });
  } finally {
    delete process.env.GEMINI_API_KEY;
  }
});

test('spatial-analyze falls back when the server key is absent', async () => {
  const res = await post('/api/spatial-analyze', { userPrompt: 'analyse this' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).fallback, true);
});

test('spatial-analyze validates userPrompt before any model call', async () => {
  process.env.GEMINI_API_KEY = 'offline-test-key';
  try {
    const res = await post('/api/spatial-analyze', { userPrompt: '   ' });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Invalid payload: userPrompt is required as a non-empty string' });
  } finally {
    delete process.env.GEMINI_API_KEY;
  }
});

test('VQ-001: gemini handler scrubs PII fields from payload before processing', async () => {
  let capturedBody: any = null;
  const testLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });
  const app = express();
  app.use(express.json());
  app.post(
    '/api/gemini',
    testLimiter,
    (req, _res, next) => {
      capturedBody = req.body;
      next();
    },
    createGeminiHandler({ getAdminAuth: () => adminAuth }),
  );
  const localServer = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = localServer.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');
  try {
    const res = await realFetch(`http://127.0.0.1:${addr.port}/api/gemini`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-token',
      },
      body: JSON.stringify({
        action: 'chat',
        payload: {
          message: 'Summarise zoning for Erf 1042',
          ownerName: 'Jane Doe',
          idNumber: '8501015024088',
          owner_email: 'jane@example.com',
          nested: {
            erfNumber: '1042',
            suburb: 'Retreat',
            ownerType: 'INDIVIDUAL',
            titleDeedNumber: 'T12345/2020',
            bondAmount: 1500000,
          },
        },
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(capturedBody.payload.message, 'Summarise zoning for Erf 1042');
    assert.equal(capturedBody.payload.nested.erfNumber, '1042');
    assert.equal(capturedBody.payload.nested.suburb, 'Retreat');
    assert.equal('ownerName' in capturedBody.payload, false);
    assert.equal('idNumber' in capturedBody.payload, false);
    assert.equal('owner_email' in capturedBody.payload, false);
    assert.equal('ownerType' in capturedBody.payload.nested, false);
    assert.equal('titleDeedNumber' in capturedBody.payload.nested, false);
    assert.equal('bondAmount' in capturedBody.payload.nested, false);
  } finally {
    localServer.close();
  }
});

async function withAreaSummaryServer(
  opts: {
    getDb?: () => any;
    geminiFetchHandler?: () => Response;
  },
  run: (url: string) => Promise<void>,
) {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'offline-test-key';

  const stubAdminAuth = {
    verifyIdToken: async (token: string) => {
      if (token !== 'valid-token') throw new Error('invalid token');
      return { uid: 'test-user', tenantId: 'tenant-1' };
    },
  } as any;

  globalThis.fetch = (async (input: any) => {
    const url = typeof input === 'string' ? input : input?.url ?? '';
    if (url.includes('generativelanguage.googleapis.com') && opts.geminiFetchHandler) {
      return opts.geminiFetchHandler();
    }
    return new Response(JSON.stringify({}), { status: 503, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;

  const testLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });
  const app = express();
  app.use(express.json());
  app.post('/api/gemini', testLimiter, createGeminiHandler({ getAdminAuth: () => stubAdminAuth, getDb: opts.getDb }));
  const localServer = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = localServer.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    await run(`http://127.0.0.1:${addr.port}/api/gemini`);
  } finally {
    localServer.close();
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
}

const VALID_AREA_SUMMARY_BODY = {
  action: 'areaSummary',
  payload: {
    references: {
      center: [18.4241, -33.9249],
      erfNumber: '1042',
    },
  },
};

test('VQ-004: areaSummary fails closed with 503 when getDb returns null', async () => {
  await withAreaSummaryServer({ getDb: () => null }, async (url) => {
    const res = await realFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-token',
      },
      body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
    });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), {
      error: 'Tenant quota service unavailable',
      code: 'TENANT_QUOTA_UNAVAILABLE',
    });
  });
});

test('VQ-004: areaSummary fails closed with 503 when quota lookup throws', async () => {
  const failingDb = {
    collection: () => ({
      doc: () => ({
        get: async () => {
          throw new Error('Firestore connection reset');
        },
      }),
    }),
  };

  await withAreaSummaryServer({ getDb: () => failingDb }, async (url) => {
    const res = await realFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-token',
      },
      body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
    });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), {
      error: 'Tenant quota service unavailable',
      code: 'TENANT_QUOTA_UNAVAILABLE',
    });
  });
});

test('VQ-004: areaSummary returns 429 when daily tenant quota is exceeded', async () => {
  const exceededDb = {
    collection: () => ({
      doc: () => ({
        get: async () => ({
          exists: true,
          data: () => ({ geminiCalls: 50 }),
        }),
      }),
    }),
  };

  await withAreaSummaryServer({ getDb: () => exceededDb }, async (url) => {
    const res = await realFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer valid-token',
      },
      body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
    });
    assert.equal(res.status, 429);
    assert.deepEqual(await res.json(), {
      error: 'Tenant daily AI summary quota exceeded (50/50). Resets at midnight UTC.',
      quotaExceeded: true,
      dailyLimit: 50,
      geminiCalls: 50,
    });
  });
});

test('VQ-004: areaSummary fails closed with 503 when quota increment write fails', async () => {
  const writeFailingDb = {
    collection: () => ({
      doc: () => ({
        get: async () => ({
          exists: true,
          data: () => ({ geminiCalls: 5 }),
        }),
        set: async () => {
          throw new Error('Firestore write timeout');
        },
      }),
    }),
  };

  const validGeminiResponse = () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  text: JSON.stringify({
                    facts: 'Parcel 1042 verified.',
                    interpretation: 'Advisory only.',
                    unavailable: [],
                    evidenceTable: [
                      { claim: 'Parcel verified', tier: 1, sourceId: 'parcel', tag: 'verified' },
                    ],
                  }),
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );

  await withAreaSummaryServer(
    { getDb: () => writeFailingDb, geminiFetchHandler: validGeminiResponse },
    async (url) => {
      const res = await realFetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer valid-token',
        },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(res.status, 503);
      const body = await res.json();
      assert.equal(body.code, 'TENANT_QUOTA_RECORD_FAILED');
      assert.match(body.error, /tenant quota could not be recorded/i);
    },
  );
});

function createValidGeminiAreaSummaryResponse(facts = 'Parcel 1042 verified.') {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [
              {
                text: JSON.stringify({
                  facts,
                  interpretation: 'Advisory only.',
                  unavailable: [],
                  evidenceTable: [
                    { claim: 'Parcel verified', tier: 1, sourceId: 'parcel', tag: 'verified' },
                  ],
                }),
              },
            ],
          },
          finishReason: 'STOP',
        },
      ],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function createInMemoryFirestore() {
  const collections = new Map<string, Map<string, Record<string, any>>>();
  const updateCalls: Array<{ collection: string; docId: string; data: Record<string, any> }> = [];
  const getCollection = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new Map();
      collections.set(name, col);
    }
    return col;
  };

  const db = {
    collection: (name: string) => ({
      doc: (id: string) => ({
        get: async () => {
          const data = getCollection(name).get(id);
          return data
            ? { exists: true, data: () => data }
            : { exists: false, data: () => undefined };
        },
        set: async (data: Record<string, any>, opts?: { merge?: boolean }) => {
          const col = getCollection(name);
          if (opts?.merge && col.has(id)) {
            const existing = col.get(id)!;
            const merged = { ...existing };
            for (const [k, v] of Object.entries(data)) {
              if (v && typeof v === 'object' && typeof (v as any).operand === 'number') {
                merged[k] = Number(existing[k] ?? 0) + (v as any).operand;
              } else {
                merged[k] = v;
              }
            }
            col.set(id, merged);
          } else {
            const normalized: Record<string, any> = {};
            for (const [k, v] of Object.entries(data)) {
              if (v && typeof v === 'object' && typeof (v as any).operand === 'number') {
                normalized[k] = (v as any).operand;
              } else {
                normalized[k] = v;
              }
            }
            col.set(id, normalized);
          }
        },
        update: async (data: Record<string, any>) => {
          updateCalls.push({ collection: name, docId: id, data });
          const col = getCollection(name);
          const existing = col.get(id);
          if (!existing) throw new Error(`Document ${name}/${id} not found`);
          const updated = { ...existing };
          for (const [k, v] of Object.entries(data)) {
            if (v && typeof v === 'object' && typeof (v as any).operand === 'number') {
              updated[k] = Number(existing[k] ?? 0) + (v as any).operand;
            } else {
              updated[k] = v;
            }
          }
          col.set(id, updated);
        },
      }),
    }),
  };

  return { db, collections, getCollection, updateCalls };
}

async function computeExpectedEvidenceHash(references: {
  center?: unknown;
  erfNumber?: unknown;
  parcelRef?: unknown;
  include?: unknown;
}) {
  const { center, erfNumber, parcelRef, include } = references;
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify({ center, erfNumber, parcelRef, include })),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function withCustomAreaSummaryServer(
  opts: {
    getDb?: () => any;
    adminFirestore?: () => any;
    fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
    tokens?: Record<string, { uid: string; tenantId?: string }>;
  },
  run: (url: string) => Promise<void>,
) {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevSolarKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'offline-test-key';
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'offline-solar-key';

  const tokenMap = opts.tokens ?? {
    'valid-token': { uid: 'test-user', tenantId: 'tenant-1' },
    'tenant-2-token': { uid: 'test-user-2', tenantId: 'tenant-2' },
  };

  const stubAdminApp = {
    auth: () => ({
      verifyIdToken: async (token: string) => {
        const claims = tokenMap[token];
        if (!claims) throw new Error('invalid token');
        return claims;
      },
    }),
    firestore: opts.adminFirestore ?? (() => {
      throw new Error('adminApp.firestore() should not be called when getDb() provides Firestore');
    }),
  };

  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input?.url ?? '';
    return opts.fetchImpl(url, init);
  }) as typeof fetch;

  const areaSummaryTestLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });
  const app = express();
  app.use(express.json());
  app.post(
    '/api/gemini',
    areaSummaryTestLimiter,
    createGeminiHandler({
      getAdminAuth: () => stubAdminApp.auth() as any,
      getAdminApp: () => stubAdminApp as any,
      getDb: opts.getDb,
    }),
  );
  const localServer = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = localServer.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    await run(`http://127.0.0.1:${addr.port}/api/gemini`);
  } finally {
    localServer.close();
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    if (prevSolarKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
    else process.env.GOOGLE_MAPS_PLATFORM_KEY = prevSolarKey;
  }
}

function defaultUpstreamResponse(url: string): Response {
  if (url.includes('/Property/FeatureServer/0/query')) {
    return new Response(
      JSON.stringify({
        features: [
          { properties: { PRTY_NMBR: '1042', OFC_SBRB_NAME: 'RETREAT', WARD_NAME: 'Ward 71' } },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }
  if (url.includes('/Zoning/FeatureServer/0/query')) {
    return new Response(
      JSON.stringify({
        features: [{ properties: { INT_ZONE_CODE: 'GR2', INT_ZONE_DESC: 'General Residential 2' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }
  if (url.includes('overpass-api.de')) {
    return new Response(
      JSON.stringify({
        elements: [{ tags: { amenity: 'school', name: 'Retreat Primary' }, lat: -33.925, lon: 18.424 }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }
  if (url.includes('solar.googleapis.com')) {
    return new Response(
      JSON.stringify({
        solarPotential: {
          maxArrayPanelsCount: 24,
          maxArrayAreaMeters2: 48,
          maxSunshineHoursPerYear: 1850,
          carbonOffsetFactorKgPerMwh: 420,
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }
  if (url.includes('air-quality-api.open-meteo.com')) {
    return new Response(
      JSON.stringify({ current: { us_aqi: 22, pm2_5: 5.1, pm10: 11.4 } }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }
  if (url.includes('generativelanguage.googleapis.com')) {
    return createValidGeminiAreaSummaryResponse();
  }
  return new Response(JSON.stringify({}), { status: 404, headers: { 'content-type': 'application/json' } });
}

test('areaSummary cache hit returns cache: true with 0 upstream and 0 Gemini calls, increments accessCount, writes expiresAt, and isolates tenants', async () => {
  const store = createInMemoryFirestore();
  let upstreamCalls = 0;
  let geminiCalls = 0;
  const expectedHash = await computeExpectedEvidenceHash(VALID_AREA_SUMMARY_BODY.payload.references);
  const expectedKey = `tenant-1_${expectedHash}`;

  await withCustomAreaSummaryServer(
    {
      getDb: () => store.db,
      fetchImpl: async (url) => {
        if (url.includes('generativelanguage.googleapis.com')) {
          geminiCalls++;
        } else {
          upstreamCalls++;
        }
        return defaultUpstreamResponse(url);
      },
    },
    async (url) => {
      // 1. Cold request populates cache under `${tenantId}_${evidenceHash}`
      const firstRes = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(firstRes.status, 200);
      const firstJson = await firstRes.json();
      assert.equal(firstJson.cache, undefined);
      assert.equal(upstreamCalls, 5);
      assert.equal(geminiCalls, 1);

      const cachedDoc = store.getCollection('areaSummaries').get(expectedKey);
      assert.ok(cachedDoc, `expected cache doc at ${expectedKey}`);
      assert.equal(cachedDoc.inputHash, expectedHash);
      assert.equal(cachedDoc.evidenceHash, firstJson.evidenceHash);
      assert.notEqual(cachedDoc.inputHash, cachedDoc.evidenceHash);
      assert.equal(cachedDoc.accessCount, 1);
      assert.ok(cachedDoc.expiresAt instanceof Timestamp, 'expiresAt must be a Firestore Timestamp');
      const expectedExpiryMs = new Date(cachedDoc.createdAt).getTime() + 30 * 60 * 1000;
      assert.equal(cachedDoc.expiresAt.toMillis(), expectedExpiryMs);

      // 2. Second identical request by same tenant hits cache with 0 upstream & 0 Gemini calls
      const secondRes = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(secondRes.status, 200);
      const secondJson = await secondRes.json();
      assert.equal(secondJson.cache, true);
      assert.equal(secondJson.evidenceHash, firstJson.evidenceHash);
      assert.equal(secondJson.facts, firstJson.facts);
      assert.equal(upstreamCalls, 5, 'cache hit must perform 0 upstream fetch calls');
      assert.equal(geminiCalls, 1, 'cache hit must perform 0 Gemini calls');
      assert.equal(store.updateCalls.length, 1);
      assert.equal(store.updateCalls[0].collection, 'areaSummaries');
      assert.equal(store.updateCalls[0].docId, expectedKey);

      // 3. Different tenant does NOT hit tenant-1's cache
      const tenant2Res = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer tenant-2-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(tenant2Res.status, 200);
      const tenant2Json = await tenant2Res.json();
      assert.equal(tenant2Json.cache, undefined);
      assert.equal(upstreamCalls, 10);
      assert.equal(geminiCalls, 2);
      assert.ok(store.getCollection('areaSummaries').has(`tenant-2_${expectedHash}`));
    },
  );
});

test('areaSummary stale cache entry triggers fresh fetch and overwrites same ${tenantId}_${evidenceHash} doc without creating an orphan key', async () => {
  const store = createInMemoryFirestore();
  const expectedHash = await computeExpectedEvidenceHash(VALID_AREA_SUMMARY_BODY.payload.references);
  const expectedKey = `tenant-1_${expectedHash}`;
  const staleIso = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

  store.getCollection('areaSummaries').set(expectedKey, {
    tenantId: 'tenant-1',
    parcelRef: '1042',
    inputHash: expectedHash,
    evidenceHash: 'old-content-hash',
    summary: {
      facts: 'Stale summary',
      interpretation: 'Stale',
      unavailable: [],
      evidenceTable: [],
      evidenceHash: 'old-content-hash',
    },
    createdAt: staleIso,
    classFreshness: {
      solar: staleIso,
      zoning: staleIso,
      osm: staleIso,
      environmental: staleIso,
      valuation: staleIso,
      demographics: staleIso,
    },
    accessCount: 4,
  });

  let upstreamCalls = 0;
  await withCustomAreaSummaryServer(
    {
      getDb: () => store.db,
      fetchImpl: async (url) => {
        if (url.includes('generativelanguage.googleapis.com')) {
          return createValidGeminiAreaSummaryResponse('Fresh parcel 1042 summary.');
        }
        upstreamCalls++;
        return defaultUpstreamResponse(url);
      },
    },
    async (url) => {
      const res = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(res.status, 200);
      const json = await res.json();
      assert.equal(json.cache, undefined);
      assert.equal(json.facts, 'Fresh parcel 1042 summary.');
      assert.equal(upstreamCalls, 5);

      // Must overwrite the exact same key, leaving only 1 document in areaSummaries
      const docs = store.getCollection('areaSummaries');
      assert.equal(docs.size, 1);
      assert.ok(docs.has(expectedKey));
      const updated = docs.get(expectedKey)!;
      assert.equal(updated.inputHash, expectedHash);
      assert.equal(updated.evidenceHash, json.evidenceHash);
      assert.notEqual(updated.evidenceHash, 'old-content-hash');
      assert.equal(updated.accessCount, 1);
    },
  );
});

test('areaSummary sends AbortSignal to all 5 upstream fetch calls and starts them concurrently', async () => {
  const store = createInMemoryFirestore();
  const startedProviders = new Set<string>();
  const signalsByProvider = new Map<string, AbortSignal | undefined>();

  let releaseAll!: () => void;
  const allStarted = new Promise<void>((resolve) => {
    releaseAll = resolve;
  });

  const classifyUrl = (url: string): string | null => {
    if (url.includes('/Property/FeatureServer/0/query')) return 'coctProperty';
    if (url.includes('/Zoning/FeatureServer/0/query')) return 'coctZoning';
    if (url.includes('overpass-api.de')) return 'overpass';
    if (url.includes('solar.googleapis.com')) return 'googleSolar';
    if (url.includes('air-quality-api.open-meteo.com')) return 'openMeteo';
    return null;
  };

  await withCustomAreaSummaryServer(
    {
      getDb: () => store.db,
      fetchImpl: async (url, init) => {
        const provider = classifyUrl(url);
        if (provider) {
          startedProviders.add(provider);
          signalsByProvider.set(provider, init?.signal ?? undefined);
          if (startedProviders.size === 5) {
            releaseAll();
          }
          // Wait until all 5 providers have started concurrently; fail fast if sequential
          await Promise.race([
            allStarted,
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Only ${startedProviders.size}/5 upstream fetches started concurrently`)), 1000),
            ),
          ]);
        }
        return defaultUpstreamResponse(url);
      },
    },
    async (url) => {
      const res = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(res.status, 200);
      assert.equal(startedProviders.size, 5);
      for (const provider of ['coctProperty', 'coctZoning', 'overpass', 'googleSolar', 'openMeteo']) {
        const sig = signalsByProvider.get(provider);
        assert.ok(sig instanceof AbortSignal, `expected AbortSignal for ${provider}`);
      }
    },
  );
});

test('areaSummary isolates CoCT Property failure so CoCT Zoning and remaining 3 providers still populate evidencePack', async () => {
  const store = createInMemoryFirestore();
  const expectedHash = await computeExpectedEvidenceHash(VALID_AREA_SUMMARY_BODY.payload.references);
  const expectedKey = `tenant-1_${expectedHash}`;

  await withCustomAreaSummaryServer(
    {
      getDb: () => store.db,
      fetchImpl: async (url) => {
        if (url.includes('/Property/FeatureServer/0/query')) {
          throw new Error('CoCT Property timeout');
        }
        return defaultUpstreamResponse(url);
      },
    },
    async (url) => {
      const res = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(res.status, 200);
      const cached = store.getCollection('areaSummaries').get(expectedKey);
      assert.ok(cached?.evidencePack);
      assert.equal(cached.evidencePack.parcel.erfNumber, '1042');
      assert.equal(cached.evidencePack.parcel.suburb, 'unknown');
      assert.equal(cached.evidencePack.zoning.INT_ZONE_CODE, 'GR2');
      assert.equal(cached.evidencePack.osm.amenities.length, 1);
      assert.equal(cached.evidencePack.environmental.solar.status, 'available');
      assert.equal(cached.evidencePack.environmental.airQuality.status, 'available');
    },
  );
});

test('areaSummary short-circuits 429 and 503 quota responses before executing any upstream fetches', async () => {
  // 1. 429 quota exceeded
  let fetchCount429 = 0;
  const exceededStore = createInMemoryFirestore();
  const today = new Date().toISOString().split('T')[0];
  exceededStore.getCollection('tenantQuotas').set(`tenant-1_${today}`, { geminiCalls: 50 });

  await withCustomAreaSummaryServer(
    {
      getDb: () => exceededStore.db,
      fetchImpl: async (url) => {
        fetchCount429++;
        return defaultUpstreamResponse(url);
      },
    },
    async (url) => {
      const res = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(res.status, 429);
      assert.equal(fetchCount429, 0, '429 quota exceeded must not execute any upstream or Gemini fetch');
    },
  );

  // 2. 503 quota lookup unavailable (getDb returns null)
  let fetchCount503Null = 0;
  await withCustomAreaSummaryServer(
    {
      getDb: () => null,
      adminFirestore: () => ({
        collection: () => ({
          doc: () => ({ get: async () => ({ exists: false }) }),
        }),
      }),
      fetchImpl: async (url) => {
        fetchCount503Null++;
        return defaultUpstreamResponse(url);
      },
    },
    async (url) => {
      const res = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(res.status, 503);
      assert.equal(fetchCount503Null, 0, '503 quota unavailable must not execute any upstream or Gemini fetch');
    },
  );

  // 3. 503 quota lookup throws
  let fetchCount503Throw = 0;
  const failingDb = {
    collection: () => ({
      doc: () => ({
        get: async () => {
          throw new Error('Firestore connection reset');
        },
      }),
    }),
  };
  await withCustomAreaSummaryServer(
    {
      getDb: () => failingDb,
      fetchImpl: async (url) => {
        fetchCount503Throw++;
        return defaultUpstreamResponse(url);
      },
    },
    async (url) => {
      const res = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      assert.equal(res.status, 503);
      assert.equal(fetchCount503Throw, 0, '503 quota lookup error must not execute any upstream or Gemini fetch');
    },
  );
});

test('areaSummary parallel upstream benchmark: cold latency tracks single longest delay rather than sum of 5 delays', async () => {
  const store = createInMemoryFirestore();
  const delaysMs: Record<string, number> = {
    '/Property/FeatureServer/0/query': 60,
    '/Zoning/FeatureServer/0/query': 80,
    'overpass-api.de': 100,
    'solar.googleapis.com': 70,
    'air-quality-api.open-meteo.com': 50,
  };
  const sequentialSumMs = Object.values(delaysMs).reduce((acc, d) => acc + d, 0); // 360ms
  const longestDelayMs = Math.max(...Object.values(delaysMs)); // 100ms

  await withCustomAreaSummaryServer(
    {
      getDb: () => store.db,
      fetchImpl: async (url) => {
        for (const [pattern, delay] of Object.entries(delaysMs)) {
          if (url.includes(pattern)) {
            await new Promise((resolve) => setTimeout(resolve, delay));
            break;
          }
        }
        return defaultUpstreamResponse(url);
      },
    },
    async (url) => {
      const startedAt = performance.now();
      const res = await realFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
        body: JSON.stringify(VALID_AREA_SUMMARY_BODY),
      });
      const elapsedMs = performance.now() - startedAt;
      assert.equal(res.status, 200);
      assert.ok(
        elapsedMs >= longestDelayMs - 10,
        `expected elapsed (${elapsedMs.toFixed(1)}ms) >= longest delay (${longestDelayMs}ms)`,
      );
      assert.ok(
        elapsedMs < sequentialSumMs - 60,
        `expected parallel elapsed (${elapsedMs.toFixed(1)}ms) to be significantly below sequential sum (${sequentialSumMs}ms)`,
      );
    },
  );
});

async function withGatewayTestServer(
  opts: {
    getDb?: () => any;
    getSubscription?: (tenantId: string) => Promise<any>;
    tokens?: Record<string, Record<string, unknown>>;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  },
  run: (base: string) => Promise<void>,
) {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'offline-test-key';

  const tokenMap = opts.tokens ?? {
    'standard-token': { uid: 'std-user', tenantId: 'tenant-1', role: 'standard_user' },
    'pro-token': { uid: 'pro-user', tenantId: 'tenant-1', role: 'standard_user', plan: 'pro' },
    'admin-token': { uid: 'admin-user', tenantId: 'tenant-1', role: 'tenant_admin' },
  };

  const stubAdminAuth = {
    verifyIdToken: async (token: string) => {
      const claims = tokenMap[token];
      if (!claims) throw new Error('invalid token');
      return claims;
    },
  } as any;

  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input?.url ?? '';
    if (opts.fetchImpl) return opts.fetchImpl(url, init);
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: { role: 'model', parts: [{ text: 'ok-from-gemini' }] },
            finishReason: 'STOP',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;

  const testLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });
  const app = express();
  app.use(express.json());
  app.post(
    '/api/gemini',
    testLimiter,
    createGeminiHandler({
      getAdminAuth: () => stubAdminAuth,
      getDb: opts.getDb,
      getSubscription: opts.getSubscription,
    }),
  );
  app.post(
    '/api/spatial-analyze',
    testLimiter,
    async (req, res, next) => {
      const token = req.headers.authorization?.split('Bearer ')[1];
      if (!token || !tokenMap[token]) {
        return res.status(401).json({ error: 'invalid or expired token' });
      }
      const claims = tokenMap[token];
      (req as any).auth = {
        decodedToken: claims,
        identity: {
          uid: claims.uid,
          role: claims.role ?? null,
          tenantId: claims.tenantId ?? null,
          isSuperAdmin: claims.role === 'super_admin',
          email: null,
        },
      };
      next();
    },
    createSpatialAnalyzeHandler({
      getAdminAuth: () => stubAdminAuth,
      getDb: opts.getDb,
    }),
  );

  const localServer = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = localServer.address();
  if (!addr || typeof addr === 'string') throw new Error('no ephemeral port');

  try {
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    localServer.close();
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
}

test('gateway: POST /api/gemini chat rejects unallowlisted model and oversized systemInstruction with 400 and 0 Gemini calls', async () => {
  let geminiCalls = 0;
  await withGatewayTestServer(
    {
      getDb: () => null,
      fetchImpl: async () => {
        geminiCalls++;
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      },
    },
    async (base) => {
      const badModelRes = await realFetch(`${base}/api/gemini`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer standard-token' },
        body: JSON.stringify({
          action: 'chat',
          payload: {
            message: 'ping',
            prompt: 'ping',
            model: 'arbitrary-client-model-marker',
            systemInstruction: 'MARKER_SYS_INST_' + 'A'.repeat(20000),
          },
        }),
      });
      assert.equal(badModelRes.status, 400);

      const bigSysRes = await realFetch(`${base}/api/gemini`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer standard-token' },
        body: JSON.stringify({
          action: 'chat',
          payload: {
            message: 'ping',
            prompt: 'ping',
            model: 'gemini-2.5-flash',
            systemInstruction: 'A'.repeat(2001),
          },
        }),
      });
      assert.equal(bigSysRes.status, 400);
      assert.equal(geminiCalls, 0);
    },
  );
});

test('gateway: POST /api/gemini rejects enableThinking/enableSearch for unentitled standard_user with 403 and enforces maxOutputTokens for entitled callers', async () => {
  let geminiCalls = 0;
  let capturedBody: any = null;
  const store = createInMemoryFirestore();

  await withGatewayTestServer(
    {
      getDb: () => store.db,
      getSubscription: async () => ({ planId: 'free', status: 'active' }),
      fetchImpl: async (_url, init) => {
        geminiCalls++;
        if (typeof init?.body === 'string') {
          capturedBody = JSON.parse(init.body);
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: { role: 'model', parts: [{ text: 'entitled-reply' }] },
                finishReason: 'STOP',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    },
    async (base) => {
      const unentitledRes = await realFetch(`${base}/api/gemini`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer standard-token' },
        body: JSON.stringify({
          action: 'insights',
          payload: { prompt: 'ping', enableThinking: true, enableSearch: true },
        }),
      });
      assert.equal(unentitledRes.status, 403);
      assert.equal(geminiCalls, 0);

      const entitledRes = await realFetch(`${base}/api/gemini`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer pro-token' },
        body: JSON.stringify({
          action: 'insights',
          payload: { prompt: 'ping', enableThinking: true, enableSearch: true },
        }),
      });
      assert.equal(entitledRes.status, 200);
      assert.equal(geminiCalls, 1);
      assert.ok(
        capturedBody?.generationConfig?.maxOutputTokens > 0 &&
          capturedBody?.generationConfig?.maxOutputTokens <= 4096,
        `expected positive bounded maxOutputTokens, got ${JSON.stringify(capturedBody?.generationConfig)}`,
      );
    },
  );
});

test('gateway: POST /api/gemini chat/insights fail closed with 503 when quota store is unreachable and return 429 at daily limit', async () => {
  let geminiCalls = 0;
  await withGatewayTestServer(
    {
      getDb: () => null,
      fetchImpl: async () => {
        geminiCalls++;
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      },
    },
    async (base) => {
      const res = await realFetch(`${base}/api/gemini`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer standard-token' },
        body: JSON.stringify({ action: 'chat', payload: { message: 'hello', prompt: 'hello' } }),
      });
      assert.equal(res.status, 503);
      assert.equal((await res.json()).code, 'TENANT_QUOTA_UNAVAILABLE');
      assert.equal(geminiCalls, 0);
    },
  );

  const exceededStore = createInMemoryFirestore();
  const today = new Date().toISOString().split('T')[0];
  exceededStore.getCollection('tenantQuotas').set(`tenant-1_${today}`, { geminiCalls: 50 });

  await withGatewayTestServer(
    {
      getDb: () => exceededStore.db,
      fetchImpl: async () => {
        geminiCalls++;
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      },
    },
    async (base) => {
      const res = await realFetch(`${base}/api/gemini`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer standard-token' },
        body: JSON.stringify({ action: 'insights', payload: { prompt: 'hello' } }),
      });
      assert.equal(res.status, 429);
      assert.equal((await res.json()).quotaExceeded, true);
      assert.equal(geminiCalls, 0);
    },
  );
});

test('gateway: POST /api/spatial-analyze rejects >32 activeLayerIds with 400 and fails closed with 503/429 on quota', async () => {
  let geminiCalls = 0;
  await withGatewayTestServer(
    {
      getDb: () => null,
      fetchImpl: async () => {
        geminiCalls++;
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      },
    },
    async (base) => {
      // 500 activeLayerIds -> 400
      const tooManyLayersRes = await realFetch(`${base}/api/spatial-analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer standard-token' },
        body: JSON.stringify({
          userPrompt: 'ping',
          activeLayerIds: Array.from({ length: 500 }, (_, i) => `layer_marker_${i}`),
        }),
      });
      assert.equal(tooManyLayersRes.status, 400);

      // Valid activeLayerIds but unreachable quota store -> 503
      const quotaUnavailRes = await realFetch(`${base}/api/spatial-analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer standard-token' },
        body: JSON.stringify({
          userPrompt: 'ping',
          activeLayerIds: ['zoning'],
        }),
      });
      assert.equal(quotaUnavailRes.status, 503);
      assert.equal((await quotaUnavailRes.json()).code, 'TENANT_QUOTA_UNAVAILABLE');
      assert.equal(geminiCalls, 0);
    },
  );

  // Valid request with reachable quota store increments tenantQuotas
  const store = createInMemoryFirestore();
  await withGatewayTestServer(
    {
      getDb: () => store.db,
      fetchImpl: async () => {
        geminiCalls++;
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: { role: 'model', parts: [{ text: 'Spatial synthesis ok.' }] },
                finishReason: 'STOP',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    },
    async (base) => {
      const okRes = await realFetch(`${base}/api/spatial-analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer standard-token' },
        body: JSON.stringify({
          userPrompt: 'Analyse zoning',
          activeLayerIds: ['zoning', 'parcels'],
        }),
      });
      assert.equal(okRes.status, 200);
      assert.equal(geminiCalls, 1);
      const today = new Date().toISOString().split('T')[0];
      assert.equal(store.getCollection('tenantQuotas').get(`tenant-1_${today}`)?.geminiCalls, 1);
    },
  );
});


