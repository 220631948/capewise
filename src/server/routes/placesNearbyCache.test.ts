/**
 * ============================================================
 * FILE: src/server/routes/placesNearbyCache.test.ts
 * PURPOSE:
 *   Unit tests for per-category placeCache batching, legacy combined-key
 *   read fallback, bounded in-flight request coalescing, bounded parallel
 *   Google Places fetching, AbortController cancellation, and partial-success
 *   cache persistence in POST /api/places/nearbySearch.
 *
 * RESPONSIBILITIES:
 *   - Verify cold-cache 9-category lookups run in bounded parallel waves
 *   - Verify partial-cache lookups fetch only missed categories and preserve order
 *   - Verify full-cache hits, expired entries, and legacy combined-key fallback
 *   - Verify concurrent requests coalesce onto shared in-flight promises (<= 9 calls)
 *   - Verify HTTP 429 and network errors return 429/502 while persisting succeeded categories
 *   - Verify non-OK HTTP statuses are not cached and Firestore failures are non-blocking
 *
 * ARCHITECTURE ROLE:
 *   Complements the unmodified characterization suite in placesRoutes.test.ts
 *   with mocked fetch and stubbed Firestore tests for nearbySearch caching/coalescing.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http
 *   - express
 *   - ./placesRoutes.ts (registerPlacesRoutes, buildCategoryCacheKey)
 *   - ../../services/neighborhood/categoryMap.ts (ALL_CATEGORIES, CATEGORY_PLACE_TYPES)
 *
 * DATA FLOW:
 *   Input: HTTP POST /api/places/nearbySearch requests with mocked global fetch and stubbed Firestore
 *   Output: Assertions on HTTP status, headers, JSON payload, upstream call counts, and Firestore state
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to verify per-category caching, coalescing, and bounded parallelism.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch and GOOGLE_MAPS_PLATFORM_KEY in finally blocks.
 *   - Never make real network requests; local test server calls bypass the Google Places mock.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { registerPlacesRoutes, buildCategoryCacheKey } from './placesRoutes.ts';
import {
  ALL_CATEGORIES,
  CATEGORY_PLACE_TYPES,
  type AmenityCategory,
} from '../../services/neighborhood/categoryMap.ts';
import type { PlaceRecord } from '../../types/neighborhood.ts';

interface StubDocRef {
  path: string;
  id: string;
  get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  set: (data: Record<string, unknown>) => Promise<void>;
}

function createStubFirestore(options?: { failGetAll?: boolean; failBatchCommit?: boolean }) {
  const store = new Map<string, Record<string, unknown>>();
  let getAllCalls = 0;
  let batchCommitCalls = 0;
  const batchWrittenKeys: string[] = [];

  const makeDocRef = (colName: string, docId: string): StubDocRef => {
    const path = `${colName}/${docId}`;
    return {
      path,
      id: docId,
      get: async () => ({
        exists: store.has(path),
        data: () => store.get(path),
      }),
      set: async (data: Record<string, unknown>) => {
        store.set(path, data);
      },
    };
  };

  const db = {
    collection: (colName: string) => ({
      doc: (docId: string) => makeDocRef(colName, docId),
    }),
    getAll: async (...refs: StubDocRef[]) => {
      getAllCalls += 1;
      if (options?.failGetAll) {
        throw new Error('Simulated Firestore getAll outage');
      }
      return refs.map((ref) => ({
        exists: store.has(ref.path),
        data: () => store.get(ref.path),
      }));
    },
    batch: () => {
      const pending: Array<{ ref: StubDocRef; data: Record<string, unknown> }> = [];
      return {
        set: (ref: StubDocRef, data: Record<string, unknown>) => {
          pending.push({ ref, data });
        },
        commit: async () => {
          batchCommitCalls += 1;
          if (options?.failBatchCommit) {
            throw new Error('Simulated Firestore batch commit outage');
          }
          for (const op of pending) {
            store.set(op.ref.path, op.data);
            batchWrittenKeys.push(op.ref.id);
          }
        },
      };
    },
  };

  return {
    db,
    store,
    getStats: () => ({ getAllCalls, batchCommitCalls, batchWrittenKeys: [...batchWrittenKeys] }),
    resetStats: () => {
      getAllCalls = 0;
      batchCommitCalls = 0;
      batchWrittenKeys.length = 0;
    },
  };
}

function inferCategoryFromIncludedTypes(includedTypes: string[] | undefined): AmenityCategory {
  if (!Array.isArray(includedTypes) || includedTypes.length === 0) {
    return 'education';
  }
  const first = includedTypes[0];
  for (const cat of ALL_CATEGORIES) {
    if ((CATEGORY_PLACE_TYPES[cat] as readonly string[]).includes(first)) {
      return cat;
    }
  }
  return 'education';
}

function makeGooglePlacePayload(cat: AmenityCategory, suffix = '1') {
  return {
    places: [
      {
        id: `place_${cat}_${suffix}`,
        displayName: { text: `${cat} Place ${suffix}` },
        formattedAddress: `123 ${cat} St, Cape Town`,
        location: { latitude: -33.925, longitude: 18.425 },
        primaryType: CATEGORY_PLACE_TYPES[cat][0],
        types: [...CATEGORY_PLACE_TYPES[cat]],
      },
    ],
  };
}

function makeCachedPlaceRecord(cat: AmenityCategory, suffix = 'cached'): PlaceRecord {
  return {
    id: `place_${cat}_${suffix}`,
    name: `${cat} Cached Place`,
    category: cat,
    primaryType: CATEGORY_PLACE_TYPES[cat][0],
    types: [...CATEGORY_PLACE_TYPES[cat]],
    formattedAddress: `Cached ${cat} St, Cape Town`,
    location: [18.425, -33.925],
    straightLineDistanceMeters: 120,
    routeDistanceMeters: null,
    routeDurationMinutes: null,
    routeUnavailableReason: 'routes_api_unconfigured',
    source: 'google-places',
    tier: 'provider',
    fetchedAt: '2026-12-20T00:00:00.000Z',
  };
}

async function withTestServer(db: unknown, fn: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  registerPlacesRoutes(app, {
    getDb: () => db as any,
    adminApp: {
      auth: () => ({
        verifyIdToken: async (token: string) =>
          token === 'token-tenant-a' ? { tenantId: 'tenant-a', uid: 'uid-a' } : {},
      }),
    },
    mapsLimiter: (_req, _res, next) => next(),
  });

  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function postNearbySearch(
  realFetch: typeof globalThis.fetch,
  baseUrl: string,
  body: Record<string, unknown>,
  headers: Record<string, string> = {}
) {
  const res = await realFetch(`${baseUrl}/api/places/nearbySearch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, headers: res.headers, json };
}

describe('POST /api/places/nearbySearch per-category caching & coalescing', () => {
  test('cold-cache fetches 9 categories in bounded parallel waves and persists per-category docs', async () => {
    const stub = createStubFirestore();
    const realFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-google-key';

    let activeFetches = 0;
    let maxConcurrentFetches = 0;
    let totalGoogleCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.startsWith('https://places.googleapis.com/')) {
        return realFetch(input, init);
      }
      totalGoogleCalls += 1;
      activeFetches += 1;
      maxConcurrentFetches = Math.max(maxConcurrentFetches, activeFetches);
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const cat = inferCategoryFromIncludedTypes(parsedBody.includedTypes);
      await new Promise((resolve) => setTimeout(resolve, 25));
      activeFetches -= 1;
      return new Response(JSON.stringify(makeGooglePlacePayload(cat)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;

    try {
      await withTestServer(stub.db, async (baseUrl) => {
        const res = await postNearbySearch(realFetch, baseUrl, {
          center: [18.4241, -33.9249],
          parcelId: 'ERF-1001',
          radiusMeters: 1500,
        });

        assert.equal(res.status, 200);
        assert.equal(totalGoogleCalls, 9);
        assert.ok(
          maxConcurrentFetches > 1 && maxConcurrentFetches <= 4,
          `expected bounded parallelism (2..4), observed maxConcurrent=${maxConcurrentFetches}`
        );
        assert.equal(res.headers.get('x-places-cache'), 'MISS');
        assert.equal(res.headers.get('x-places-provider'), 'google-places');
        assert.ok(res.headers.get('x-trace-id'));

        const body = res.json as { places: PlaceRecord[]; totalCount: number; provider: string };
        assert.equal(body.provider, 'google-places');
        assert.equal(body.totalCount, 9);
        assert.deepEqual(
          body.places.map((p) => p.category),
          ALL_CATEGORIES,
          'places must be assembled in requestedCategories order'
        );

        const stats = stub.getStats();
        assert.equal(
          stats.getAllCalls,
          1,
          'should read all category cache docs in one db.getAll call'
        );
        assert.equal(
          stats.batchCommitCalls,
          1,
          'should persist all succeeded categories in one write batch'
        );
        assert.equal(stats.batchWrittenKeys.length, 9);
      });
    } finally {
      globalThis.fetch = realFetch;
      if (prevKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      else process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    }
  });

  test('partial-cache hit (4 cached, 5 missed) issues only 5 upstream calls and returns all 9 in order', async () => {
    const stub = createStubFirestore();
    const realFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-google-key';

    const cachedCategories: AmenityCategory[] = [
      'education',
      'parks',
      'food',
      'emergency_services',
    ];
    const futureExpiry = Date.now() + 60 * 60 * 1000;
    for (const cat of cachedCategories) {
      const key = buildCategoryCacheKey('tenant-a', 'ERF-2002', 1500, cat);
      stub.store.set(`placeCache/${key}`, {
        tenantId: 'tenant-a',
        parcelId: 'ERF-2002',
        radiusMeters: 1500,
        category: cat,
        places: [makeCachedPlaceRecord(cat)],
        provider: 'google-places',
        fetchedAt: '2026-12-20T00:00:00.000Z',
        expiresAt: futureExpiry,
      });
    }

    const fetchedCategories: AmenityCategory[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.startsWith('https://places.googleapis.com/')) {
        return realFetch(input, init);
      }
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const cat = inferCategoryFromIncludedTypes(parsedBody.includedTypes);
      fetchedCategories.push(cat);
      return new Response(JSON.stringify(makeGooglePlacePayload(cat, 'live')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;

    try {
      await withTestServer(stub.db, async (baseUrl) => {
        const res = await postNearbySearch(
          realFetch,
          baseUrl,
          { center: [18.4241, -33.9249], parcelId: 'ERF-2002', radiusMeters: 1500 },
          { authorization: 'Bearer token-tenant-a' }
        );

        assert.equal(res.status, 200);
        assert.equal(res.headers.get('x-places-cache'), 'PARTIAL');
        assert.equal(
          fetchedCategories.length,
          5,
          'should issue upstream requests only for the 5 missed categories'
        );
        for (const cachedCat of cachedCategories) {
          assert.ok(
            !fetchedCategories.includes(cachedCat),
            `cached category ${cachedCat} should not be fetched`
          );
        }

        const body = res.json as { places: PlaceRecord[]; totalCount: number };
        assert.equal(body.totalCount, 9);
        assert.deepEqual(
          body.places.map((p) => p.category),
          ALL_CATEGORIES,
          'returned places must preserve requestedCategories order'
        );

        const stats = stub.getStats();
        assert.equal(stats.getAllCalls, 1);
        assert.equal(stats.batchCommitCalls, 1);
        assert.equal(
          stats.batchWrittenKeys.length,
          5,
          'should persist only the 5 newly fetched categories'
        );
      });
    } finally {
      globalThis.fetch = realFetch;
      if (prevKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      else process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    }
  });

  test('full-cache hit and legacy combined cache key fallback issue 0 upstream calls', async () => {
    const stub = createStubFirestore();
    const realFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-google-key';

    const catHash = ALL_CATEGORIES.slice().sort().join(',');
    const legacyKey = `tenant_default_parcel_ERF-LEGACY_r1500_cat_${Buffer.from(catHash).toString('base64').substring(0, 32)}`;
    stub.store.set(`placeCache/${legacyKey}`, {
      tenantId: 'default',
      parcelId: 'ERF-LEGACY',
      radiusMeters: 1500,
      categories: ALL_CATEGORIES,
      places: ALL_CATEGORIES.map((cat) => makeCachedPlaceRecord(cat, 'legacy')),
      provider: 'google-places',
      fetchedAt: '2026-12-19T12:00:00.000Z',
      expiresAt: Date.now() + 60 * 60 * 1000,
    });

    let googleCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://places.googleapis.com/')) {
        googleCalls += 1;
      }
      return realFetch(input, init);
    }) as typeof globalThis.fetch;

    try {
      await withTestServer(stub.db, async (baseUrl) => {
        const res = await postNearbySearch(realFetch, baseUrl, {
          center: [18.4241, -33.9249],
          parcelId: 'ERF-LEGACY',
          radiusMeters: 1500,
        });

        assert.equal(res.status, 200);
        assert.equal(googleCalls, 0, 'legacy combined cache hit should issue zero upstream calls');
        assert.equal(res.headers.get('x-places-cache'), 'HIT');
        const body = res.json as { cached: boolean; places: PlaceRecord[]; fetchedAt: string };
        assert.equal(body.cached, true);
        assert.equal(body.fetchedAt, '2026-12-19T12:00:00.000Z');
        assert.deepEqual(
          body.places.map((p) => p.category),
          ALL_CATEGORIES
        );
      });
    } finally {
      globalThis.fetch = realFetch;
      if (prevKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      else process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    }
  });

  test('two concurrent requests for the same parcel and radius coalesce to at most 9 upstream calls', async () => {
    const stub = createStubFirestore();
    const realFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-google-key';

    let googleCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.startsWith('https://places.googleapis.com/')) {
        return realFetch(input, init);
      }
      googleCalls += 1;
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const cat = inferCategoryFromIncludedTypes(parsedBody.includedTypes);
      await new Promise((resolve) => setTimeout(resolve, 40));
      return new Response(JSON.stringify(makeGooglePlacePayload(cat, 'coalesced')), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;

    try {
      await withTestServer(stub.db, async (baseUrl) => {
        const payload = {
          center: [18.4241, -33.9249],
          parcelId: 'ERF-COALESCE',
          radiusMeters: 1500,
        };

        const [resA, resB] = await Promise.all([
          postNearbySearch(realFetch, baseUrl, payload),
          postNearbySearch(realFetch, baseUrl, payload),
        ]);

        assert.equal(resA.status, 200);
        assert.equal(resB.status, 200);
        assert.ok(
          googleCalls <= 9,
          `expected at most 9 upstream calls for 2 concurrent requests, got ${googleCalls}`
        );
        assert.equal(googleCalls, 9);

        const bodyA = resA.json as { places: PlaceRecord[] };
        const bodyB = resB.json as { places: PlaceRecord[] };
        assert.deepEqual(
          bodyA.places.map((p) => p.id),
          bodyB.places.map((p) => p.id)
        );

        // Verify in-flight entries were cleaned up in finally: clearing cache triggers fresh fetch
        stub.store.clear();
        const resC = await postNearbySearch(realFetch, baseUrl, {
          ...payload,
          categories: ['education'],
        });
        assert.equal(resC.status, 200);
        assert.equal(
          googleCalls,
          10,
          'post-settlement request after cache clear should issue a fresh fetch'
        );
      });
    } finally {
      globalThis.fetch = realFetch;
      if (prevKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      else process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    }
  });

  test('HTTP 429 aborts remaining requests, persists already-succeeded categories, and returns 429 provider_quota_exceeded', async () => {
    const stub = createStubFirestore();
    const realFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-google-key';

    let abortedSignals = 0;
    let googleCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.startsWith('https://places.googleapis.com/')) {
        return realFetch(input, init);
      }
      googleCalls += 1;
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const cat = inferCategoryFromIncludedTypes(parsedBody.includedTypes);

      if (cat === 'education' || cat === 'healthcare') {
        return new Response(JSON.stringify(makeGooglePlacePayload(cat, 'ok')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (cat === 'public_transport') {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return new Response(JSON.stringify({ error: 'quota' }), { status: 429 });
      }
      // Slower category that should observe abort signal
      return await new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => {
          resolve(new Response(JSON.stringify(makeGooglePlacePayload(cat)), { status: 200 }));
        }, 200);
        init?.signal?.addEventListener('abort', () => {
          abortedSignals += 1;
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    }) as typeof globalThis.fetch;

    try {
      await withTestServer(stub.db, async (baseUrl) => {
        const res = await postNearbySearch(realFetch, baseUrl, {
          center: [18.4241, -33.9249],
          parcelId: 'ERF-429',
          radiusMeters: 1500,
        });

        assert.equal(res.status, 429);
        assert.equal((res.json as any).code, 'provider_quota_exceeded');
        assert.ok(abortedSignals >= 1, 'AbortController should cancel in-flight requests on 429');
        assert.ok(
          googleCalls < 9,
          `should not start all 9 calls after 429 abort, got ${googleCalls}`
        );

        // Verify already-succeeded categories were persisted
        const eduKey = buildCategoryCacheKey('default', 'ERF-429', 1500, 'education');
        const healthKey = buildCategoryCacheKey('default', 'ERF-429', 1500, 'healthcare');
        const transitKey = buildCategoryCacheKey('default', 'ERF-429', 1500, 'public_transport');
        assert.ok(
          stub.store.has(`placeCache/${eduKey}`),
          'education should be persisted before returning 429'
        );
        assert.ok(
          stub.store.has(`placeCache/${healthKey}`),
          'healthcare should be persisted before returning 429'
        );
        assert.ok(
          !stub.store.has(`placeCache/${transitKey}`),
          'failed 429 category must not be persisted'
        );
      });
    } finally {
      globalThis.fetch = realFetch;
      if (prevKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      else process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    }
  });

  test('network error aborts remaining requests, persists succeeded categories, and returns 502 provider_error', async () => {
    const stub = createStubFirestore();
    const realFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-google-key';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.startsWith('https://places.googleapis.com/')) {
        return realFetch(input, init);
      }
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const cat = inferCategoryFromIncludedTypes(parsedBody.includedTypes);

      if (cat === 'education') {
        return new Response(JSON.stringify(makeGooglePlacePayload(cat, 'ok')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (cat === 'healthcare') {
        await new Promise((resolve) => setTimeout(resolve, 15));
        throw new Error('ECONNRESET simulated');
      }
      return await new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => {
          resolve(new Response(JSON.stringify(makeGooglePlacePayload(cat)), { status: 200 }));
        }, 200);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    }) as typeof globalThis.fetch;

    try {
      await withTestServer(stub.db, async (baseUrl) => {
        const res = await postNearbySearch(realFetch, baseUrl, {
          center: [18.4241, -33.9249],
          parcelId: 'ERF-502',
          radiusMeters: 1500,
        });

        assert.equal(res.status, 502);
        assert.equal((res.json as any).code, 'provider_error');
        assert.match(String((res.json as any).details), /ECONNRESET simulated/);

        const eduKey = buildCategoryCacheKey('default', 'ERF-502', 1500, 'education');
        const healthKey = buildCategoryCacheKey('default', 'ERF-502', 1500, 'healthcare');
        assert.ok(
          stub.store.has(`placeCache/${eduKey}`),
          'succeeded category should be persisted before 502'
        );
        assert.ok(
          !stub.store.has(`placeCache/${healthKey}`),
          'errored category must not be persisted'
        );
      });
    } finally {
      globalThis.fetch = realFetch;
      if (prevKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      else process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    }
  });

  test('non-OK non-429 HTTP status is not cached, and Firestore read/write errors are non-blocking', async () => {
    const stub = createStubFirestore();
    const realFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-google-key';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (!url.startsWith('https://places.googleapis.com/')) {
        return realFetch(input, init);
      }
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const cat = inferCategoryFromIncludedTypes(parsedBody.includedTypes);
      if (cat === 'parks') {
        return new Response('Upstream error', { status: 500 });
      }
      return new Response(JSON.stringify(makeGooglePlacePayload(cat)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;

    try {
      await withTestServer(stub.db, async (baseUrl) => {
        const res = await postNearbySearch(realFetch, baseUrl, {
          center: [18.4241, -33.9249],
          parcelId: 'ERF-500-NONOK',
          radiusMeters: 1500,
          categories: ['education', 'parks'],
        });

        assert.equal(res.status, 200);
        const eduKey = buildCategoryCacheKey('default', 'ERF-500-NONOK', 1500, 'education');
        const parksKey = buildCategoryCacheKey('default', 'ERF-500-NONOK', 1500, 'parks');
        assert.ok(stub.store.has(`placeCache/${eduKey}`), 'succeeded category should be cached');
        assert.ok(
          !stub.store.has(`placeCache/${parksKey}`),
          'non-OK HTTP 500 category must NOT be cached'
        );
      });

      // Now verify Firestore read & write outages are non-blocking
      const failingStub = createStubFirestore({ failGetAll: true, failBatchCommit: true });
      await withTestServer(failingStub.db, async (baseUrl) => {
        const res = await postNearbySearch(realFetch, baseUrl, {
          center: [18.4241, -33.9249],
          parcelId: 'ERF-DB-OUTAGE',
          radiusMeters: 1500,
          categories: ['education'],
        });

        assert.equal(res.status, 200);
        const body = res.json as { places: PlaceRecord[] };
        assert.equal(body.places.length, 1);
        assert.equal(body.places[0].category, 'education');
      });
    } finally {
      globalThis.fetch = realFetch;
      if (prevKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      else process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    }
  });
});
