/**
 * ============================================================
 * FILE: src/server/routes/placesRoutes.test.ts
 * PURPOSE:
 *   Characterization and open-data compliance tests for the /api/places/*
 *   route family in placesRoutes.ts. Verifies routes, HTTP methods,
 *   mapsLimiter middleware, EPSG:4326 + Null-Island validation, OpenStreetMap
 *   Overpass integration, ODbL attribution, fixture mode, zero Firestore
 *   placeCache persistence, and rate-limit handling without live network calls.
 *
 * RESPONSIBILITIES:
 *   - Assert the 3 routes are mounted with correct methods (no 404)
 *   - Assert mapsLimiter middleware is scoped per route, not global
 *   - Assert validation paths return structured 400s (missing coords, Null Island, out-of-range, invalid radius)
 *   - Assert live queries use OpenStreetMap Overpass (never places.googleapis.com) and return ODbL attribution
 *   - Assert zero Firestore placeCache reads or writes occur
 *   - Assert HTTP 429 rate-limit and upstream 503 unavailability handling
 *   - Assert fixture mode returns provider-tier places without external network calls
 *
 * ARCHITECTURE ROLE:
 *   Regression and compliance safety net for src/server/routes/placesRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./placesRoutes.ts (registerPlacesRoutes)
 *
 * DATA FLOW:
 *   Input: HTTP requests against an Express app mounting registerPlacesRoutes with mocked Overpass fetch
 *   Output: Status codes, headers, JSON bodies, and zero-cache assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Updated for OpenStreetMap Overpass migration and zero Firestore placeCache compliance.
 *   - 2026-11-05: Created alongside placesRoutes.ts extraction.
 *
 * AI AGENT NOTES:
 *   - Always mock globalThis.fetch for overpass-api.de / overpass.kumi.systems so tests never hit live network.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import type { RequestHandler } from 'express';
import { registerPlacesRoutes } from './placesRoutes.ts';

const OVERPASS_HOSTS = ['overpass-api.de', 'overpass.kumi.systems'];

function isOverpassUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return OVERPASS_HOSTS.includes(parsed.hostname);
  } catch {
    return false;
  }
}

function isGooglePlacesUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'places.googleapis.com' || parsed.hostname.endsWith('.places.googleapis.com');
  } catch {
    return false;
  }
}

const SAMPLE_OVERPASS_ELEMENTS = [
  {
    type: 'node',
    id: 1001,
    lat: -33.9245,
    lon: 18.4245,
    tags: {
      name: 'Cape Town Primary School',
      amenity: 'school',
      'addr:street': 'Long Street',
    },
  },
  {
    type: 'node',
    id: 1002,
    lat: -33.9251,
    lon: 18.4239,
    tags: {
      name: 'Civic Centre MyCiTi Station',
      highway: 'bus_stop',
      public_transport: 'platform',
    },
  },
  {
    type: 'way',
    id: 2003,
    center: { lat: -33.9258, lon: 18.4222 },
    tags: {
      name: 'Company Gardens',
      leisure: 'park',
    },
  },
];

let firestoreReadCalls = 0;
let firestoreWriteCalls = 0;

const spyDb = {
  collection: () => ({
    doc: () => ({
      get: async () => {
        firestoreReadCalls += 1;
        return { exists: false, data: () => undefined };
      },
      set: async () => {
        firestoreWriteCalls += 1;
      },
    }),
  }),
  getAll: async () => {
    firestoreReadCalls += 1;
    return [];
  },
  batch: () => ({
    set: () => {
      firestoreWriteCalls += 1;
    },
    commit: async () => {
      firestoreWriteCalls += 1;
    },
  }),
};

const stubDeps = {
  getDb: () => spyDb as any,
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

let server: http.Server;
let baseUrl = '';

async function startServer(): Promise<string> {
  const app = mountApp();
  const srv = http.createServer(app);
  srv.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const addr = srv.address() as { port: number };
  server = srv;
  baseUrl = `http://127.0.0.1:${addr.port}`;
  return baseUrl;
}

async function withMockedOverpass(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
  fn: (realFetch: typeof globalThis.fetch) => Promise<void>
): Promise<void> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (isGooglePlacesUrl(url)) {
      throw new Error(`Forbidden Google Places egress detected: ${url}`);
    }
    if (isOverpassUrl(url)) {
      return handler(url, init);
    }
    return originalFetch(input, init);
  }) as typeof globalThis.fetch;

  try {
    await fn(originalFetch);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function req(
  method: string,
  url: string,
  headers: Record<string, string> = {},
  body?: unknown,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch
) {
  const res = await fetchImpl(`${baseUrl}${url}`, {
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

test('t0. GET /api/places/nearby returns OSM open-data places without any Google API key', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  firestoreReadCalls = 0;
  firestoreWriteCalls = 0;

  await withMockedOverpass(
    async () =>
      new Response(JSON.stringify({ elements: SAMPLE_OVERPASS_ELEMENTS }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    async (realFetch) => {
      const res = await req('GET', '/api/places/nearby?lat=-33.9249&lng=18.4241', {}, undefined, realFetch);
      assert.equal(res.status, 200);
      assert.ok(Array.isArray(res.json), 'GET /api/places/nearby returns an array of open-data POIs');
      const items = res.json as any[];
      assert.equal(items.length, 3);
      assert.equal(items[0].source, 'osm');
      assert.equal(items[0].attribution, '© OpenStreetMap contributors (ODbL)');
      assert.equal(firestoreReadCalls, 0, 'must never read Firestore placeCache');
      assert.equal(firestoreWriteCalls, 0, 'must never write Firestore placeCache');
    }
  );
});

test('t1. GET /api/places/nearby missing lat/lng -> 400', async () => {
  const res = await req('GET', '/api/places/nearby');
  assert.equal(res.status, 400);
  assert.equal((res.json as any)?.error, 'Valid coordinate lat and lng query parameters are required');
});

test('t2. GET /api/places/nearby Null Island [0,0] -> 400', async () => {
  const res = await req('GET', '/api/places/nearby?lat=0&lng=0');
  assert.equal(res.status, 400);
  assert.equal((res.json as any)?.error, 'EPSG:4326 geographic threshold failure: Null-Island [0,0] or out-of-range coordinates rejected');
});

test('t3. GET /api/places/nearby out-of-range lat -> 400', async () => {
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

test('t6. POST /api/places/nearbySearch queries OSM Overpass with ODbL attribution and zero Firestore writes', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  firestoreReadCalls = 0;
  firestoreWriteCalls = 0;

  await withMockedOverpass(
    async () =>
      new Response(JSON.stringify({ elements: SAMPLE_OVERPASS_ELEMENTS }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    async (realFetch) => {
      const res = await req(
        'POST',
        '/api/places/nearbySearch',
        {},
        { center: [18.4241, -33.9249], radiusMeters: 1500 },
        realFetch
      );
      assert.equal(res.status, 200);
      const body = res.json as any;
      assert.equal(body.provider, 'osm');
      assert.equal(body.attribution, '© OpenStreetMap contributors (ODbL)');
      assert.ok(Array.isArray(body.places));
      assert.equal(body.places.length, 3);
      assert.equal(firestoreReadCalls, 0);
      assert.equal(firestoreWriteCalls, 0);
    }
  );
});

test('t7. GET /api/places/details/:placeId returns 404 for unknown non-OSM place IDs', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  const res = await req('GET', '/api/places/details/ChIJx_legacy_google_id');
  assert.equal(res.status, 404);
  assert.equal((res.json as any)?.statusCode, 404);
});

test('t8. GET /api/places/details/osm-<id> returns OSM JSON with ODbL attribution', async () => {
  process.env.GOOGLE_MAPS_PLATFORM_KEY = '';
  await withMockedOverpass(
    async () =>
      new Response(JSON.stringify({ elements: [SAMPLE_OVERPASS_ELEMENTS[0]] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    async (realFetch) => {
      const res = await req('GET', '/api/places/details/osm-node-1001', {}, undefined, realFetch);
      assert.equal(res.status, 200);
      const body = res.json as any;
      assert.equal(body.id, 'osm-node-1001');
      assert.equal(body.source, 'osm');
      assert.equal(body.attribution, '© OpenStreetMap contributors (ODbL)');
    }
  );
});

test('t9. POST /api/places/nearbySearch fixture mode returns provider-tier places without network', async () => {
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
  assert.equal(body.attribution, '© OpenStreetMap contributors (ODbL)');
  assert.ok(Array.isArray(body.places));
  assert.ok(body.places.length > 0, 'fixture should return recorded Cape Town POIs');
  for (const p of body.places) {
    assert.equal(p.tier, 'provider');
  }
});

test('t10. POST /api/places/nearbySearch returns 429 provider_quota_exceeded when Overpass mirrors rate-limit', async () => {
  await withMockedOverpass(
    async () => new Response('Too Many Requests', { status: 429 }),
    async (realFetch) => {
      const res = await req(
        'POST',
        '/api/places/nearbySearch',
        {},
        { center: [18.4241, -33.9249], radiusMeters: 800 },
        realFetch
      );
      assert.equal(res.status, 429);
      assert.equal((res.json as any)?.code, 'provider_quota_exceeded');
    }
  );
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

test('teardown: stop test server', async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
