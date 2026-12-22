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
import { registerPlacesRoutes } from './placesRoutes.ts';

const stubDeps = {
  getDb: () => null,
  adminApp: { auth: () => ({ verifyIdToken: async () => ({}) }) },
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

async function req(
  method: string,
  url: string,
  headers: Record<string, string> = {},
  body?: unknown
) {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      /* non-json body */
    }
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
  assert.equal(
    (res.json as any)?.error,
    'Valid coordinate lat and lng query parameters are required'
  );
});

test('t2. GET /api/places/nearby Null Island [0,0] -> 400', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'fake-key';
  const res = await req('GET', '/api/places/nearby?lat=0&lng=0');
  assert.equal(res.status, 400);
  assert.equal(
    (res.json as any)?.error,
    'EPSG:4326 geographic threshold failure: Null-Island [0,0] or out-of-range coordinates rejected'
  );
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
  const res = await req(
    'POST',
    '/api/places/nearbySearch',
    {},
    { center: [18.4241, -33.9249], radiusMeters: 999 }
  );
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
  const res = await req(
    'POST',
    '/api/places/nearbySearch',
    { 'x-places-fixture': 'true' },
    { center: [18.4241, -33.9249], radiusMeters: 1500 }
  );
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

  const mockAdminApp = {
    auth: () => ({
      verifyIdToken: async (token: string) => {
        if (token === 'token-tenant-a') return { tenantId: 'tenant-a', uid: 'uid-a' };
        if (token === 'token-dirty-tenant')
          return { tenantId: '../tenant-b/evil', uid: 'uid-dirty' };
        throw new Error('invalid token');
      },
    }),
  };

  const app = express();
  app.use(express.json());
  registerPlacesRoutes(app, {
    getDb: () => mockDb,
    adminApp: mockAdminApp,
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
    assert.ok(
      !readDocIds.some((id) => id.includes('tenant-b')),
      'must never query tenant-b cache key'
    );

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

  const mockAdminApp = {
    auth: () => ({
      verifyIdToken: async (token: string) => {
        if (token === 'token-tenant-a') return { tenantId: 'tenant-a', uid: 'uid-a' };
        throw new Error('invalid token');
      },
    }),
  };

  const app = express();
  app.use(express.json());
  registerPlacesRoutes(app, {
    getDb: () => mockDb,
    adminApp: mockAdminApp,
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

test('teardown: stop test server', async () => {
  await new Promise<void>((resolve) => (server as any).close(() => resolve()));
});
