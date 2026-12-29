/**
 * ============================================================
 * FILE: src/server/routes/placesRoutes.test.ts
 * PURPOSE:
 *   Characterization tests for the /api/places/* route family extracted from
 *   server.ts into placesRoutes.ts. Verifies routes, HTTP methods, the
 *   mapsLimiter middleware, coordinate validation, missing-key behavior and
 *   auth-optional semantics without any external network calls.
 *
 * RESPONSIBILITIES:
 *   - Assert the 3 routes are mounted with correct methods (no 404)
 *   - Assert mapsLimiter middleware is applied at mount (rate-limit headers)
 *   - Assert validation paths return structured 400s (missing coords, Null Island, out-of-range)
 *   - Assert missing GOOGLE_MAPS_PLATFORM_KEY yields 200 [] / 503 provider_unavailable (no fetch)
 *   - Assert routes work without an Authorization header (auth is optional/non-fatal)
 *   - Assert fixture mode returns provider-tier places without a key
 *
 * ARCHITECTURE ROLE:
 *   Characterization (golden-master) safety net for the places extraction:
 *   any change to URLs, methods, middleware order, validation codes or error
 *   contracts is detected here.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express (test app)
 *   - ./placesRoutes.ts (createPlacesRouter + stubbed getDb/adminApp)
 *
 * DATA FLOW:
 *   Input: HTTP requests against an express app mounting createPlacesRouter
 *   Output: status codes + JSON bodies asserted against the original contract
 *
 * CHANGE NOTES:
 *   - 2026-11-05: Created alongside placesRoutes.ts extraction. No network;
 *     GOOGLE_MAPS_PLATFORM_KEY is forced unset so no upstream fetch occurs.
 *   - 2026-11-06: Ported to registerPlacesRoutes(app, deps) with a spy limiter;
 *     t11 asserts the limiter is scoped to the three places routes only.
 *   - 2026-12-21: Added t12-t15 concurrency timing, 429/network abort, and
 *     non-429 partial-resilience regression tests using a scoped fetch mock.
 *
 * AI AGENT NOTES:
 *   - Do not add requireAuth to these routes — they are intentionally public.
 *   - keep GOOGLE_MAPS_PLATFORM_KEY unset/empty to avoid network calls.
 *   - If the extraction moves routes or changes validation, these tests fail.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { RequestHandler } from 'express';
import { registerPlacesRoutes, DEFAULT_NEARBY_SEARCH_CONCURRENCY } from './placesRoutes.ts';
import { buildPlacesNearbyCacheKey } from '../googleApiUrl.ts';
import {
  createStreetViewStaticHandler,
  TRANSPARENT_1X1_PNG_BUFFER,
} from './streetViewStaticRoute.ts';
import {
  ALL_CATEGORIES,
  CATEGORY_PLACE_TYPES,
  NEARBY_FIELD_MASK,
  type AmenityCategory,
} from '../../services/neighborhood/categoryMap.ts';

const stubDeps = {
  getDb: () => null,
  adminAuth: { verifyIdToken: async () => ({}) } as any,
};

let limiterCalls = 0;
const passThroughLimiter: RequestHandler = (_req, _res, next) => {
  limiterCalls += 1;
  next();
};

function mountApp() {
  const app = express();
  app.use(express.json());
  registerPlacesRoutes(app, { ...stubDeps, mapsLimiter: passThroughLimiter });
  return app;
}

let server: any;
let baseUrl = '';

async function startServer(): Promise<string> {
  const app = mountApp();
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const addr = srv.address() as { port: number };
  server = srv as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  return baseUrl;
}

async function req(method: string, url: string, headers: Record<string, string> = {}, body?: unknown) {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try { json = JSON.parse(text); } catch { /* non-json body */ }
  }
  return { status: res.status, headers: res.headers, body: text, json };
}

test('setup: start test server', async () => {
  await startServer();
  assert.ok(baseUrl, 'server started');
});

test('t0. GET /api/places/nearby is mounted and returns 200 [] when no API key', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  const res = await req('GET', '/api/places/nearby?lat=-33.9249&lng=18.4241');
  assert.equal(res.status, 200, 'nearby should return 200 (key missing -> empty array)');
  assert.deepEqual(res.json, []);
});

test('t1. GET /api/places/nearby missing lat/lng -> 400', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-key';
  const res = await req('GET', '/api/places/nearby');
  assert.equal(res.status, 400);
  assert.equal((res.json as any)?.error, 'Valid coordinate lat and lng query parameters are required');
});

test('t2. GET /api/places/nearby Null Island [0,0] -> 400', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-key';
  const res = await req('GET', '/api/places/nearby?lat=0&lng=0');
  assert.equal(res.status, 400);
  assert.equal((res.json as any)?.error, 'EPSG:4326 geographic threshold failure: Null-Island [0,0] or out-of-range coordinates rejected');
});

test('t3. GET /api/places/nearby out-of-range lat -> 400', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-key';
  const res = await req('GET', '/api/places/nearby?lat=91&lng=18');
  assert.equal(res.status, 400);
});

test('t4. POST /api/places/nearbySearch invalid center -> 400 spatial_boundary_failure', async () => {
  const res = await req('POST', '/api/places/nearbySearch', {}, { center: [200, -33] });
  assert.equal(res.status, 400);
  assert.equal((res.json as any)?.code, 'spatial_boundary_failure');
  assert.equal((res.json as any)?.statusCode, 400);
});

test('t5. POST /api/places/nearbySearch radius not in allowlist -> 400 invalid_radius', async () => {
  const res = await req('POST', '/api/places/nearbySearch', {}, { center: [18.4241, -33.9249], radiusMeters: 999 });
  assert.equal(res.status, 400);
  assert.equal((res.json as any)?.code, 'invalid_radius');
});

test('t6. POST /api/places/nearbySearch missing API key -> 503 provider_unavailable', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  const res = await req('POST', '/api/places/nearbySearch', {}, { center: [18.4241, -33.9249] });
  assert.equal(res.status, 503);
  assert.equal((res.json as any)?.code, 'provider_unavailable');
});

test('t7. GET /api/places/details/:placeId missing API key -> 503 provider_unavailable', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  const res = await req('GET', '/api/places/details/ChIJx_test');
  assert.equal(res.status, 503);
  assert.equal((res.json as any)?.code, 'provider_unavailable');
});

test('t8. GET /api/places/details/osm-<id> returns OSM JSON without a key or network', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  const res = await req('GET', '/api/places/details/osm-test-123');
  assert.equal(res.status, 200);
  assert.equal((res.json as any)?.id, 'osm-test-123');
  assert.equal((res.json as any)?.source, 'osm');
});

test('t9. POST /api/places/nearbySearch fixture mode returns provider-tier places without a key', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  const res = await req('POST', '/api/places/nearbySearch', { 'x-places-fixture': 'true' }, { center: [18.4241, -33.9249], radiusMeters: 1500 });
  assert.equal(res.status, 200);
  const body = res.json as any;
  assert.equal(body.provider, 'fixture');
  assert.ok(Array.isArray(body.places));
  assert.ok(body.places.length > 0, 'fixture should return recorded Cape Town POIs');
  // provider tier, never tier 1
  for (const p of body.places) {
    assert.equal(p.tier, 'provider');
  }
});

test('t10. routes require no Authorization header (auth optional / non-fatal)', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  const noAuth = await req('GET', '/api/places/nearby?lat=-33.9249&lng=18.4241');
  assert.equal(noAuth.status, 200, 'nearby works without auth header');
  const details = await req('GET', '/api/places/details/ChIJx');
  assert.equal(details.status, 503, 'details reaches provider-unavailable branch without auth');
});

test('t11. mapsLimiter is scoped per route, not global', async () => {
  const beforeNonPlaces = limiterCalls;
  const res = await req('GET', '/api/not-places');
  assert.equal(res.status, 404);
  assert.equal(limiterCalls, beforeNonPlaces, 'limiter must not run for non-places paths');
  const beforePlaces = limiterCalls;
  await req('GET', '/api/places/nearby');
  assert.equal(limiterCalls, beforePlaces + 1, 'limiter must run for the places route');
});

const GOOGLE_PLACES_NEARBY_URL = 'https://places.googleapis.com/v1/places:searchNearby';

function identifyCategoryFromBody(rawBody: unknown): AmenityCategory {
  const parsed = typeof rawBody === 'string' ? JSON.parse(rawBody) : {};
  const includedTypes = Array.isArray(parsed.includedTypes) ? parsed.includedTypes : [];
  for (const cat of ALL_CATEGORIES) {
    const expected = CATEGORY_PLACE_TYPES[cat] as readonly string[];
    if (
      includedTypes.length === expected.length &&
      expected.every((t, i) => includedTypes[i] === t)
    ) {
      return cat;
    }
  }
  throw new Error(`Unexpected includedTypes payload: ${JSON.stringify(includedTypes)}`);
}

function delayWithAbort(
  ms: number,
  signal?: AbortSignal | null,
  onAbort?: () => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      onAbort?.();
      reject(new DOMException('The operation was aborted.', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort);
      resolve();
    }, ms);
    const handleAbort = () => {
      clearTimeout(timer);
      onAbort?.();
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}

async function withMockedPlacesFetch(
  handler: (init?: RequestInit) => Promise<Response>,
  fn: () => Promise<void>
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const prevApiKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
  const prevConcurrency = process.env.PLACES_NEARBY_CONCURRENCY;
  const unhandledRejections: unknown[] = [];
  const onUnhandledRejection = (reason: unknown) => {
    unhandledRejections.push(reason);
  };
  process.on('unhandledRejection', onUnhandledRejection);
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-google-places-key';
  delete process.env.PLACES_NEARBY_CONCURRENCY;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url === GOOGLE_PLACES_NEARBY_URL) {
      return handler(init);
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    await fn();
    assert.equal(unhandledRejections.length, 0, `Unexpected unhandled rejections: ${String(unhandledRejections)}`);
  } finally {
    globalThis.fetch = originalFetch;
    process.off('unhandledRejection', onUnhandledRejection);
    if (prevApiKey === undefined) {
      delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
    } else {
      process.env.GOOGLE_MAPS_PLATFORM_KEY = prevApiKey;
    }
    if (prevConcurrency === undefined) {
      delete process.env.PLACES_NEARBY_CONCURRENCY;
    } else {
      process.env.PLACES_NEARBY_CONCURRENCY = prevConcurrency;
    }
  }
}

test('t12. POST /api/places/nearbySearch ignores spoofed x-tenant-id and never reads another tenant placeCache', async () => {
  const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';

  const center = [18.4241, -33.9249];
  const radiusMeters = 1500;
  const categories = ['public_transport'];
  const catHash = categories.slice().sort().join(',');
  const safeParcelId = 'erf_1042';
  const suffix = `parcel_${safeParcelId}_r${radiusMeters}_cat_${Buffer.from(catHash).toString('base64').substring(0, 32)}`;

  const cacheDocs: Record<string, any> = {
    [`tenant_tenant-b_${suffix}`]: {
      tenantId: 'tenant-b',
      places: [{ id: 'secret-tenant-b-place', name: 'Tenant B Private Cache' }],
      provider: 'google-places',
      fetchedAt: '2026-12-21T00:00:00Z',
      expiresAt: Date.now() + 60_000,
    },
    [`tenant_tenant-a_${suffix}`]: {
      tenantId: 'tenant-a',
      places: [{ id: 'tenant-a-place', name: 'Tenant A Cache' }],
      provider: 'google-places',
      fetchedAt: '2026-12-21T00:00:00Z',
      expiresAt: Date.now() + 60_000,
    },
    [`tenant_default_${suffix}`]: {
      tenantId: 'default',
      places: [{ id: 'public-default-place', name: 'Public Default Cache' }],
      provider: 'google-places',
      fetchedAt: '2026-12-21T00:00:00Z',
      expiresAt: Date.now() + 60_000,
    },
  };

  const readDocIds: string[] = [];
  const mockDb: any = {
    collection: (_col: string) => ({
      doc: (docId: string) => ({
        get: async () => {
          readDocIds.push(docId);
          return {
            exists: Boolean(cacheDocs[docId]),
            data: () => cacheDocs[docId],
          };
        },
        set: async (data: any) => {
          cacheDocs[docId] = data;
        },
      }),
    }),
  };

  const mockAdminAuth = {
    verifyIdToken: async (token: string) => {
      if (token === 'token-tenant-a') return { tenantId: 'tenant-a', uid: 'uid-a' };
      if (token === 'token-dirty-tenant') return { tenantId: '../tenant-b/evil', uid: 'uid-dirty' };
      throw new Error('invalid token');
    },
  } as any;

  const app = express();
  app.use(express.json());
  registerPlacesRoutes(app, {
    getDb: () => mockDb,
    adminAuth: mockAdminAuth,
    mapsLimiter: (_req, _res, next) => next(),
  });

  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  const localBase = `http://127.0.0.1:${port}`;

  try {
    // 1. Authenticated as tenant-a with spoofed x-tenant-id: tenant-b -> must read tenant-a cache only
    const authedRes = await fetch(`${localBase}/api/places/nearbySearch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer token-tenant-a',
        'x-tenant-id': 'tenant-b',
      },
      body: JSON.stringify({ center, parcelId: safeParcelId, radiusMeters, categories }),
    });
    assert.equal(authedRes.status, 200);
    assert.equal(authedRes.headers.get('x-places-cache'), 'HIT');
    const authedJson: any = await authedRes.json();
    assert.equal(authedJson.places[0].id, 'tenant-a-place');
    assert.ok(!readDocIds.some((id) => id.includes('tenant-b')), 'must never query tenant-b cache key');

    // 2. Unauthenticated request with spoofed x-tenant-id: tenant-b -> must use default namespace
    readDocIds.length = 0;
    const publicRes = await fetch(`${localBase}/api/places/nearbySearch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-tenant-id': 'tenant-b',
      },
      body: JSON.stringify({ center, parcelId: safeParcelId, radiusMeters, categories }),
    });
    assert.equal(publicRes.status, 200);
    const publicJson: any = await publicRes.json();
    assert.equal(publicJson.places[0].id, 'public-default-place');
    assert.equal(readDocIds[0], `tenant_default_${suffix}`);

    // 3. Unsafe characters in verified tenantId claim are sanitized before Firestore doc ID interpolation
    readDocIds.length = 0;
    const dirtyRes = await fetch(`${localBase}/api/places/nearbySearch`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer token-dirty-tenant',
      },
      body: JSON.stringify({ center, parcelId: safeParcelId, radiusMeters, categories }),
    });
    assert.equal(dirtyRes.status, 503);
    assert.equal(readDocIds[0], `tenant____tenant-b_evil_${suffix}`);
  } finally {
    process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('t13. GET /api/places/details/:placeId ignores spoofed x-tenant-id and scopes placeCache to verified token', async () => {
  const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-key-for-cache-test';

  const cacheDocs: Record<string, any> = {
    'tenant_tenant-b_place_details_ChIJ_test': {
      tenantId: 'tenant-b',
      payload: { id: 'ChIJ_test', displayName: { text: 'Tenant B Secret Place' } },
      expiresAt: Date.now() + 60_000,
    },
    'tenant_tenant-a_place_details_ChIJ_test': {
      tenantId: 'tenant-a',
      payload: { id: 'ChIJ_test', displayName: { text: 'Tenant A Place' } },
      expiresAt: Date.now() + 60_000,
    },
  };

  const readDocIds: string[] = [];
  const mockDb: any = {
    collection: (_col: string) => ({
      doc: (docId: string) => ({
        get: async () => {
          readDocIds.push(docId);
          return {
            exists: Boolean(cacheDocs[docId]),
            data: () => cacheDocs[docId],
          };
        },
        set: async (data: any) => {
          cacheDocs[docId] = data;
        },
      }),
    }),
  };

  const mockAdminAuth = {
    verifyIdToken: async (token: string) => {
      if (token === 'token-tenant-a') return { tenantId: 'tenant-a', uid: 'uid-a' };
      throw new Error('invalid token');
    },
  } as any;

  const app = express();
  app.use(express.json());
  registerPlacesRoutes(app, {
    getDb: () => mockDb,
    adminAuth: mockAdminAuth,
    mapsLimiter: (_req, _res, next) => next(),
  });

  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  const localBase = `http://127.0.0.1:${port}`;

  try {
    const res = await fetch(`${localBase}/api/places/details/ChIJ_test`, {
      method: 'GET',
      headers: {
        authorization: 'Bearer token-tenant-a',
        'x-tenant-id': 'tenant-b',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-places-cache'), 'HIT');
    const json: any = await res.json();
    assert.equal(json.displayName.text, 'Tenant A Place');
    assert.deepEqual(readDocIds, ['tenant_tenant-a_place_details_ChIJ_test']);
  } finally {
    process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('t12. POST /api/places/nearbySearch runs 9 categories in bounded parallel waves with deterministic order', async () => {
  const baseDelayMs = 60;
  let inFlight = 0;
  let maxInFlight = 0;
  let totalCalls = 0;

  await withMockedPlacesFetch(
    async (init) => {
      const cat = identifyCategoryFromBody(init?.body);
      const catIndex = ALL_CATEGORIES.indexOf(cat);
      const headers = init?.headers as Record<string, string> | undefined;
      assert.equal(headers?.['X-Goog-FieldMask'], NEARBY_FIELD_MASK);
      assert.equal(headers?.['X-Goog-Api-Key'], 'test-google-places-key');
      assert.ok(init?.signal, 'upstream fetch must receive an AbortSignal');

      totalCalls += 1;
      inFlight += 1;
      if (inFlight > maxInFlight) {
        maxInFlight = inFlight;
      }

      try {
        // Earlier categories in each wave take slightly longer to prove output order is preserved by index.
        const waveOffsetMs = (2 - (catIndex % 3)) * 10;
        await delayWithAbort(baseDelayMs + waveOffsetMs, init?.signal);
      } finally {
        inFlight -= 1;
      }

      return new Response(
        JSON.stringify({
          places: [
            {
              id: `place-${cat}`,
              displayName: { text: `Place for ${cat}` },
              primaryType: CATEGORY_PLACE_TYPES[cat][0],
              types: [...CATEGORY_PLACE_TYPES[cat]],
              formattedAddress: 'Cape Town, South Africa',
              location: { latitude: -33.9249, longitude: 18.4241 },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    },
    async () => {
      const startedAt = Date.now();
      const res = await req(
        'POST',
        '/api/places/nearbySearch',
        { 'x-trace-id': 'trace-parallel-timing' },
        { center: [18.4241, -33.9249], radiusMeters: 1500 }
      );
      const elapsedMs = Date.now() - startedAt;

      assert.equal(res.status, 200);
      assert.equal(totalCalls, ALL_CATEGORIES.length, 'should invoke all 9 categories');
      assert.ok(maxInFlight > 1, `expected concurrent execution, saw maxInFlight=${maxInFlight}`);
      assert.ok(
        maxInFlight <= DEFAULT_NEARBY_SEARCH_CONCURRENCY,
        `expected maxInFlight <= ${DEFAULT_NEARBY_SEARCH_CONCURRENCY}, saw ${maxInFlight}`
      );
      // 9 serial calls would take >= 9 * 60ms = 540ms; 3 waves take ~210-240ms.
      assert.ok(
        elapsedMs < baseDelayMs * ALL_CATEGORIES.length * 0.75,
        `expected bounded parallel waves to finish well under serial time, took ${elapsedMs}ms`
      );

      const body = res.json as any;
      assert.equal(body.totalCount, ALL_CATEGORIES.length);
      assert.deepEqual(
        body.places.map((p: any) => p.category),
        ALL_CATEGORIES,
        'places must be concatenated in original requestedCategories order'
      );
      assert.equal(body.places[0].straightLineDistanceMeters, 0);
      assert.equal(body.traceId, 'trace-parallel-timing');
    }
  );
});

test('t13. POST /api/places/nearbySearch aborts sibling fetches on HTTP 429 and returns provider_quota_exceeded', async () => {
  let totalCalls = 0;
  let abortedSiblings = 0;

  await withMockedPlacesFetch(
    async (init) => {
      const cat = identifyCategoryFromBody(init?.body);
      totalCalls += 1;

      if (cat === ALL_CATEGORIES[1]) {
        await delayWithAbort(10, init?.signal);
        return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        });
      }

      await delayWithAbort(300, init?.signal, () => {
        abortedSiblings += 1;
      });

      return new Response(JSON.stringify({ places: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
    async () => {
      const res = await req(
        'POST',
        '/api/places/nearbySearch',
        { 'x-trace-id': 'trace-429-abort' },
        { center: [18.4241, -33.9249], radiusMeters: 1500 }
      );

      assert.equal(res.status, 429);
      const body = res.json as any;
      assert.equal(body.code, 'provider_quota_exceeded');
      assert.equal(body.statusCode, 429);
      assert.equal(body.traceId, 'trace-429-abort');
      assert.ok(abortedSiblings >= 1, `expected sibling fetches to be aborted, saw ${abortedSiblings}`);
      assert.ok(
        totalCalls < ALL_CATEGORIES.length,
        `expected remaining queued categories to be skipped after 429, saw ${totalCalls} calls`
      );
    }
  );
});

test('t14. POST /api/places/nearbySearch aborts sibling fetches on network error and returns 502 provider_error', async () => {
  let totalCalls = 0;
  let abortedSiblings = 0;
  const origConsoleError = console.error;
  console.error = () => {};

  try {
    await withMockedPlacesFetch(
      async (init) => {
        const cat = identifyCategoryFromBody(init?.body);
        totalCalls += 1;

        if (cat === ALL_CATEGORIES[0]) {
          await delayWithAbort(10, init?.signal);
          throw new Error('ECONNRESET upstream failure');
        }

        await delayWithAbort(300, init?.signal, () => {
          abortedSiblings += 1;
        });

        return new Response(JSON.stringify({ places: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
      async () => {
        const res = await req(
          'POST',
          '/api/places/nearbySearch',
          { 'x-trace-id': 'trace-502-abort' },
          { center: [18.4241, -33.9249], radiusMeters: 1500 }
        );

        assert.equal(res.status, 502);
        const body = res.json as any;
        assert.equal(body.code, 'provider_error');
        assert.equal(body.statusCode, 502);
        assert.equal(body.details, 'ECONNRESET upstream failure');
        assert.equal(body.traceId, 'trace-502-abort');
        assert.ok(abortedSiblings >= 1, `expected sibling fetches to be aborted, saw ${abortedSiblings}`);
        assert.ok(
          totalCalls < ALL_CATEGORIES.length,
          `expected remaining queued categories to be skipped after network error, saw ${totalCalls} calls`
        );
      }
    );
  } finally {
    console.error = origConsoleError;
  }
});

test('t15. POST /api/places/nearbySearch warns on non-429 HTTP error and returns remaining 8 categories in order', async () => {
  const failingCategory: AmenityCategory = 'parks';
  const warnings: string[] = [];
  const origConsoleWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(' '));
  };

  try {
    await withMockedPlacesFetch(
      async (init) => {
        const cat = identifyCategoryFromBody(init?.body);
        const catIndex = ALL_CATEGORIES.indexOf(cat);
        await delayWithAbort((ALL_CATEGORIES.length - catIndex) * 5, init?.signal);

        if (cat === failingCategory) {
          return new Response(JSON.stringify({ error: { message: 'Internal error' } }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          });
        }

        return new Response(
          JSON.stringify({
            places: [
              {
                id: `place-${cat}`,
                displayName: { text: `Place for ${cat}` },
                primaryType: CATEGORY_PLACE_TYPES[cat][0],
                types: [...CATEGORY_PLACE_TYPES[cat]],
                formattedAddress: 'Cape Town, South Africa',
                location: { latitude: -33.9249, longitude: 18.4241 },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      },
      async () => {
        const res = await req(
          'POST',
          '/api/places/nearbySearch',
          { 'x-trace-id': 'trace-non-429-warn' },
          { center: [18.4241, -33.9249], radiusMeters: 1500 }
        );

        assert.equal(res.status, 200);
        const body = res.json as any;
        const expectedCategories = ALL_CATEGORIES.filter((c) => c !== failingCategory);
        assert.equal(body.totalCount, expectedCategories.length);
        assert.deepEqual(
          body.places.map((p: any) => p.category),
          expectedCategories,
          'remaining 8 categories must be returned in requestedCategories order'
        );
        assert.ok(
          warnings.some((w) => w.includes(failingCategory) && w.includes('500')),
          `expected console.warn for ${failingCategory} HTTP 500, got: ${JSON.stringify(warnings)}`
        );
      }
    );
  } finally {
    console.warn = origConsoleWarn;
  }
});

test('t16. GET /api/places/nearby rejects invalid radius values with HTTP 400', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-key';
  const invalidRadii = ['-100', '0', '50001', 'abc', '1000abc', 'Infinity', 'NaN', ''];
  for (const r of invalidRadii) {
    const res = await req('GET', `/api/places/nearby?lat=-33.9249&lng=18.4241&radius=${encodeURIComponent(r)}`);
    assert.equal(res.status, 400, `expected 400 for radius=${JSON.stringify(r)}, got ${res.status}`);
  }
});

test('t17. GET /api/places/nearby rejects invalid categories with HTTP 400', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-key';
  const tooMany = Array.from({ length: 21 }, (_, i) => `type_${i}`).join(',');
  const invalidCategories = [
    'cafe/bar',
    '../secret',
    'cafe,,restaurant',
    'cafe,restaurant!',
    'coffee shop',
    tooMany,
  ];
  for (const cat of invalidCategories) {
    const res = await req(
      'GET',
      `/api/places/nearby?lat=-33.9249&lng=18.4241&radius=1000&categories=${encodeURIComponent(cat)}`,
    );
    assert.equal(res.status, 400, `expected 400 for categories=${JSON.stringify(cat)}, got ${res.status}`);
  }
});

async function withSpyPlacesServer(
  fn: (ctx: {
    url: string;
    docIds: string[];
    setCalls: Array<{ docId: string; payload: unknown }>;
  }) => Promise<void>,
): Promise<void> {
  const store = new Map<string, unknown>();
  const docIds: string[] = [];
  const setCalls: Array<{ docId: string; payload: unknown }> = [];
  const spyDb = {
    collection: (colName: string) => ({
      doc: (docId: string) => {
        if (colName === 'placeCache') docIds.push(docId);
        return {
          get: async () => ({
            exists: store.has(`${colName}/${docId}`),
            data: () => store.get(`${colName}/${docId}`),
          }),
          set: async (payload: unknown) => {
            setCalls.push({ docId, payload });
            store.set(`${colName}/${docId}`, payload);
          },
        };
      },
    }),
  } as unknown as ReturnType<typeof stubDeps.getDb>;

  const app = express();
  app.use(express.json());
  registerPlacesRoutes(app, {
    getDb: () => spyDb,
    adminAuth: null,
    mapsLimiter: passThroughLimiter,
  });

  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const addr = srv.address() as { port: number };
  const url = `http://127.0.0.1:${addr.port}`;
  try {
    await fn({ url, docIds, setCalls });
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('t18. GET /api/places/nearby uses slash-free SHA-256 cache key, attaches AbortSignal, and caches 200 responses', async () => {
  await withSpyPlacesServer(async ({ url, docIds, setCalls }) => {
    let fetchCount = 0;
    let capturedSignal: AbortSignal | null | undefined;
    let capturedBody: { includedTypes?: string[] } | null = null;

    await withMockedPlacesFetch(
      async (init) => {
        fetchCount += 1;
        capturedSignal = init?.signal;
        capturedBody =
          typeof init?.body === 'string'
            ? (JSON.parse(init.body) as { includedTypes?: string[] })
            : null;
        return new Response(
          JSON.stringify({ places: [{ id: 'place-1', displayName: { text: 'Test Cafe' } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
      async () => {
        const res1 = await fetch(
          `${url}/api/places/nearby?lat=-33.9249&lng=18.4241&radius=1200&categories=Restaurant,%20cafe%20,CAFE`,
        );
        assert.equal(res1.status, 200);
        const body1 = await res1.json();
        assert.equal(Array.isArray(body1), true);
        assert.equal(body1.length, 1);

        assert.equal(fetchCount, 1);
        assert.ok(capturedSignal instanceof AbortSignal, 'fetch must attach an AbortSignal timeout');
        assert.deepEqual(capturedBody?.includedTypes, ['cafe', 'restaurant']);

        const expectedKey = buildPlacesNearbyCacheKey(
          { circle: { center: { latitude: -33.9249, longitude: 18.4241 }, radius: 1200 } },
          ['cafe', 'restaurant'],
        );
        assert.ok(docIds.length >= 2);
        assert.equal(docIds[0], expectedKey);
        assert.match(docIds[0], /^places_nearby_[0-9a-f]{64}$/);
        assert.ok(!docIds[0].includes('/'));
        assert.equal(setCalls.length, 1);
        assert.equal(setCalls[0].docId, expectedKey);

        // Second request with reordered categories hits cache without another fetch
        const res2 = await fetch(
          `${url}/api/places/nearby?lat=-33.9249&lng=18.4241&radius=1200&categories=cafe,restaurant`,
        );
        assert.equal(res2.status, 200);
        const body2 = await res2.json();
        assert.deepEqual(body2, body1);
        assert.equal(fetchCount, 1);
      },
    );
  });
});

test('t19. GET /api/places/nearby does not cache upstream HTTP 429 or HTTP 400 errors', async () => {
  await withSpyPlacesServer(async ({ url, setCalls }) => {
    await withMockedPlacesFetch(
      async () =>
        new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        }),
      async () => {
        const res429 = await fetch(`${url}/api/places/nearby?lat=-33.9249&lng=18.4241&radius=1000`);
        assert.equal(res429.status, 429);
        assert.equal(setCalls.length, 0, 'HTTP 429 must never be written to placeCache');
      },
    );

    await withMockedPlacesFetch(
      async () =>
        new Response(JSON.stringify({ error: { message: 'Invalid argument' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
      async () => {
        const res400 = await fetch(`${url}/api/places/nearby?lat=-33.9249&lng=18.4241&radius=1000`);
        assert.equal(res400.status, 502);
        assert.equal(setCalls.length, 0, 'HTTP 400 upstream error must never be written to placeCache');
      },
    );
  });
});

test('t20. GET /api/places/nearby returns HTTP 504 on fetch TimeoutError without caching', async () => {
  const origConsoleError = console.error;
  console.error = () => {};
  try {
    await withSpyPlacesServer(async ({ url, setCalls }) => {
      await withMockedPlacesFetch(
        async (init) => {
          assert.ok(init?.signal instanceof AbortSignal, 'fetch must attach an AbortSignal');
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        },
        async () => {
          const res = await fetch(`${url}/api/places/nearby?lat=-33.9249&lng=18.4241&radius=1000`);
          assert.equal(res.status, 504);
          assert.equal(setCalls.length, 0, 'timed-out request must never write to placeCache');
        },
      );
    });
  } finally {
    console.error = origConsoleError;
  }
});

async function withStreetViewServer(fn: (url: string) => Promise<void>): Promise<void> {
  const app = express();
  app.get('/api/streetview/static', createStreetViewStaticHandler());
  const http = await import('node:http');
  const srv = http.createServer(app);
  srv.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const addr = srv.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('t21. GET /api/streetview/static rejects ?location=0,0 and malformed location strings with 1x1 PNG fallback', async () => {
  await withStreetViewServer(async (url) => {
    const originalFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-streetview-key';
    let upstreamCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (target.startsWith('https://maps.googleapis.com/maps/api/streetview')) {
        upstreamCalls += 1;
        return new Response(Buffer.from('should-not-be-called'), { status: 200 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const badLocations = [
        '0,0',
        '0.00005,-0.00005',
        'not-a-coord',
        '91,18',
        '-33.9,181',
        '-33.9,18,5',
        '-33.9,18abc',
        'NaN,18.42',
      ];
      for (const loc of badLocations) {
        const res = await fetch(`${url}/api/streetview/static?location=${encodeURIComponent(loc)}`);
        assert.equal(res.status, 200, `expected 200 fallback PNG for location=${loc}`);
        assert.equal(res.headers.get('content-type'), 'image/png');
        const buf = Buffer.from(await res.arrayBuffer());
        assert.deepEqual(buf, TRANSPARENT_1X1_PNG_BUFFER, `expected 1x1 PNG fallback for location=${loc}`);
      }
      assert.equal(upstreamCalls, 0, 'invalid location values must never call Google Street View API');

      // Missing both location and lat/lng still returns HTTP 400
      const missingRes = await fetch(`${url}/api/streetview/static`);
      assert.equal(missingRes.status, 400);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevKey === undefined) {
        delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      } else {
        process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
      }
    }
  });
});

test('t22. GET /api/streetview/static attaches AbortSignal timeout and falls back to 1x1 PNG on TimeoutError', async () => {
  await withStreetViewServer(async (url) => {
    const originalFetch = globalThis.fetch;
    const prevKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
    process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-streetview-key';
    const capturedSignals: Array<AbortSignal | null | undefined> = [];
    const capturedUrls: string[] = [];
    let shouldTimeout = false;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (target.startsWith('https://maps.googleapis.com/maps/api/streetview')) {
        capturedUrls.push(target);
        capturedSignals.push(init?.signal);
        if (shouldTimeout) {
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        }
        return new Response(Buffer.from('fake-jpeg-bytes'), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      const okRes = await fetch(`${url}/api/streetview/static?location=-33.9249,18.4241`);
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('content-type'), 'image/jpeg');
      assert.equal(Buffer.from(await okRes.arrayBuffer()).toString(), 'fake-jpeg-bytes');
      assert.equal(capturedSignals.length, 1);
      assert.ok(capturedSignals[0] instanceof AbortSignal, 'Street View fetch must attach an AbortSignal');
      assert.ok(capturedUrls[0].includes('location=-33.9249%2C18.4241'));

      shouldTimeout = true;
      const timeoutRes = await fetch(`${url}/api/streetview/static?lat=-33.9249&lng=18.4241`);
      assert.equal(timeoutRes.status, 200);
      assert.equal(timeoutRes.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await timeoutRes.arrayBuffer()), TRANSPARENT_1X1_PNG_BUFFER);
      assert.equal(capturedSignals.length, 2);
      assert.ok(capturedSignals[1] instanceof AbortSignal);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevKey === undefined) {
        delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
      } else {
        process.env.GOOGLE_MAPS_PLATFORM_KEY = prevKey;
      }
    }
  });
});

test('teardown: stop test server', async () => {
  await new Promise<void>((resolve) => (server as any).close(() => resolve()));
});
