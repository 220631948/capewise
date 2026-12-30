/**
 * ============================================================
 * FILE: src/server/routes/geocodeRoutes.test.ts
 * PURPOSE:
 *   Tests for the /api/geocode/* route family (forward + reverse).
 *   Verifies Zod validation, Null-Island/range rejection, server-side
 *   key handling, OpenCage primary + Nominatim fallback, and upstream
 *   failure (502) behavior — all without external network calls by
 *   mocking fetch.
 *
 * RESPONSIBILITIES:
 *   - Assert forward/reverse validation returns structured 400s.
 *   - Assert Null-Island [0,0] and out-of-range coords are rejected.
 *   - Assert OpenCage primary path returns normalized results.
 *   - Assert Nominatim fallback works when OpenCage key is absent.
 *   - Assert upstream failure returns 502 with structured error.
 *   - Assert results carry EPSG:4326 [lng, lat] ordering.
 *
 * ARCHITECTURE ROLE:
 *   Characterization safety net for geocodeRoutes.ts: any change to
 *   validation codes, source attribution, or error contracts is
 *   detected here.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express (test app)
 *   - ./geocodeRoutes.ts (createGeocodeRouter + stubbed deps)
 *   - globalThis.fetch mocked to avoid upstream network calls
 *
 * DATA FLOW:
 *   Input: HTTP requests against an express app mounting createGeocodeRouter
 *   Output: status codes + JSON bodies asserted against the contract
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added tests for Nominatim reverse single-object fallback,
 *     [0, 1] confidence parity, reverse TTL cache hits, and configurable
 *     Nominatim User-Agent header.
 *   - 2026-11-06: Created alongside geocodeRoutes.ts.
 *   - fetch is mocked per-test; no real OpenCage/Nominatim calls occur.
 *   - 2026-12-29: Switched OpenCage mock host check to parsed URL protocol/hostname to satisfy CodeQL.
 *
 * AI AGENT NOTES:
 *   - Do not add requireAuth removal — geocoding is authenticated.
 *   - Tests must not hit the network; mock fetch in every test that
 *     exercises an upstream path.
 *   - Coordinate ordering in results is [lng, lat] (EPSG:4326).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
  clearGeocodeCacheForTesting,
  createGeocodeRouter,
  type GeocodeRouteDependencies,
} from './geocodeRoutes.ts';
import { resolveSelfHostedGeocoderConfig } from '../services/selfHostedGeocoder.ts';

const stubDeps = {
  getDb: () => null,
  getAdminApp: () => ({ name: 'test', options: {} } as any),
};

function mountApp() {
  const app = express();
  app.use(express.json());
  app.use(createGeocodeRouter(stubDeps));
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

async function req(method: string, url: string, body?: unknown): Promise<{ status: number; json: unknown }> {
  const res = await fetch(`${baseUrl}${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: unknown = null;
  if (text) {
    try { json = JSON.parse(text); } catch { /* non-json body */ }
  }
  return { status: res.status, json };
}

async function stopServer(): Promise<void> {
  await new Promise<void>((resolve) => server.close(resolve));
}

// Mock fetch factory. Passes through localhost (test-server) requests to the
// real fetch, and returns controlled responses for upstream opencage/nominatim
// URLs so the test's own HTTP client keeps working.
type FetchResponder = (url: string, init?: any) => Promise<Response | object>;

function makeFetch(responder: FetchResponder): FetchResponder {
  const realFetch = globalThis.fetch.bind(globalThis);
  return async (url, init) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1:') || u.startsWith('http://localhost:')) {
      return realFetch(u, init);
    }
    const result = await responder(u, init);
    if (result instanceof Response) return result;
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

test('setup: start test server', async () => {
  await startServer();
});

test('POST /api/geocode/forward rejects missing/empty query', async () => {
  const { status, json } = await req('post', '/api/geocode/forward', {});
  assert.strictEqual(status, 400);
  assert.ok(json && typeof json === 'object' && 'error' in json);
  const err = (json as { error: { code: string } }).error;
  assert.strictEqual(err.code, 'VALIDATION_ERROR');
});

test('POST /api/geocode/forward rejects query over max length', async () => {
  const { status } = await req('post', '/api/geocode/forward', { q: 'x'.repeat(201) });
  assert.strictEqual(status, 400);
});

test('POST /api/geocode/reverse rejects missing lat/lng', async () => {
  const { status } = await req('post', '/api/geocode/reverse', {});
  assert.strictEqual(status, 400);
});

test('POST /api/geocode/reverse rejects out-of-range latitude', async () => {
  const { status } = await req('post', '/api/geocode/reverse', { lat: 91, lng: 18 });
  assert.strictEqual(status, 400);
});

test('POST /api/geocode/reverse rejects Null Island [0,0]', async () => {
  const { status } = await req('post', '/api/geocode/reverse', { lat: 0, lng: 0 });
  assert.strictEqual(status, 400);
});

test('POST /api/geocode/reverse rejects out-of-range longitude', async () => {
  const { status } = await req('post', '/api/geocode/reverse', { lat: -33, lng: 200 });
  assert.strictEqual(status, 400);
});

test('POST /api/geocode/forward routes exclusively to self-hosted Nominatim with [lng, lat] and never calls public OSM', async () => {
  const originalUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const originalProvider = process.env.SELF_HOSTED_GEOCODER_PROVIDER;
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';
  process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'nominatim';
  (globalThis as any).fetch = makeFetch(async (url) => {
    calledUrls.push(url);
    return [
      {
        display_name: '5 Retreat Road, Cafda Village, Cape Town, South Africa',
        lat: '-34.058',
        lon: '18.472',
        importance: 0.9,
      },
    ];
  });
  try {
    const { status, json } = await req('post', '/api/geocode/forward', { q: '5 Retreat Road, Cape Town' });
    assert.strictEqual(status, 200);
    const body = json as { results: Array<{ lat: number; lng: number; source: string }>; source: string };
    assert.strictEqual(body.source, 'self-hosted-geocoder');
    assert.strictEqual(body.results.length, 1);
    assert.strictEqual(body.results[0].lat, -34.058);
    assert.strictEqual(body.results[0].lng, 18.472);
    assert.ok(body.results[0].lng > 0 && body.results[0].lat < 0);
    assert.strictEqual(calledUrls.length, 1);
    const calledUrl = new URL(calledUrls[0]);
    assert.strictEqual(calledUrl.origin, 'http://geocoder.internal:8080');
    assert.strictEqual(calledUrl.pathname, '/search');
    assert.ok(calledUrls.every((u) => new URL(u).hostname === 'geocoder.internal'));
  } finally {
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    if (originalProvider === undefined) delete process.env.SELF_HOSTED_GEOCODER_PROVIDER;
    else process.env.SELF_HOSTED_GEOCODER_PROVIDER = originalProvider;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/forward supports self-hosted Pelias provider', async () => {
  const originalUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const originalProvider = process.env.SELF_HOSTED_GEOCODER_PROVIDER;
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://pelias.internal:4000';
  process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'pelias';
  (globalThis as any).fetch = makeFetch(async (url) => {
    calledUrls.push(url);
    return {
      features: [
        {
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: { label: 'Cape Town, Western Cape, South Africa', confidence: 0.95 },
        },
      ],
    };
  });
  try {
    const { status, json } = await req('post', '/api/geocode/forward', { q: 'Cape Town' });
    assert.strictEqual(status, 200);
    const body = json as { results: Array<{ lat: number; lng: number; source: string }>; source: string };
    assert.strictEqual(body.source, 'self-hosted-geocoder');
    assert.strictEqual(body.results.length, 1);
    assert.strictEqual(body.results[0].lat, -33.9249);
    assert.strictEqual(body.results[0].lng, 18.4241);
    assert.ok(calledUrls[0].startsWith('http://pelias.internal:4000/v1/search'));
  } finally {
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    if (originalProvider === undefined) delete process.env.SELF_HOSTED_GEOCODER_PROVIDER;
    else process.env.SELF_HOSTED_GEOCODER_PROVIDER = originalProvider;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/reverse returns self-hosted geocoder result', async () => {
  const originalUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const originalProvider = process.env.SELF_HOSTED_GEOCODER_PROVIDER;
  const originalFetch = globalThis.fetch;
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';
  process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'nominatim';
  (globalThis as any).fetch = makeFetch(async () => ({
    display_name: '5 Retreat Road, Cafda Village, Cape Town',
    lat: '-34.058',
    lon: '18.472',
  }));
  try {
    const { status, json } = await req('post', '/api/geocode/reverse', { lat: -34.058, lng: 18.472 });
    assert.strictEqual(status, 200);
    const body = json as { result: { lat: number; lng: number; source: string } | null };
    assert.ok(body.result);
    assert.strictEqual(body.result.source, 'self-hosted-geocoder');
    assert.strictEqual(body.result.lat, -34.058);
    assert.strictEqual(body.result.lng, 18.472);
  } finally {
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    if (originalProvider === undefined) delete process.env.SELF_HOSTED_GEOCODER_PROVIDER;
    else process.env.SELF_HOSTED_GEOCODER_PROVIDER = originalProvider;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/forward returns 502 without leaking raw error details when pointing to disallowed public host', async () => {
  const originalUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const originalFetch = globalThis.fetch;
  process.env.SELF_HOSTED_GEOCODER_URL = 'https://nominatim.openstreetmap.org';
  let fetchCalled = false;
  (globalThis as any).fetch = makeFetch(async () => {
    fetchCalled = true;
    return [];
  });
  try {
    const { status, json } = await req('post', '/api/geocode/forward', { q: 'Unobtainium City, Nowhere' });
    assert.strictEqual(status, 502);
    assert.strictEqual(fetchCalled, false, 'public nominatim host must be blocked before calling fetch');
    const body = json as { error: { code: string; message: string; details?: string } };
    assert.strictEqual(body.error.code, 'UPSTREAM_UNAVAILABLE');
    assert.strictEqual(body.error.details, undefined);
  } finally {
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/forward returns 502 without leaking raw error details and reports upstream outage to Sentry', async () => {
  clearGeocodeCacheForTesting();
  const originalUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const originalFetch = globalThis.fetch;
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';

  const capturedExceptions: unknown[] = [];
  const app = express();
  app.use(express.json());
  app.use(
    createGeocodeRouter({
      ...stubDeps,
      captureException: ((err: unknown) => {
        capturedExceptions.push(err);
        return 'exc-id';
      }) as GeocodeRouteDependencies['captureException'],
    }),
  );
  const http = await import('node:http');
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  const localBase = `http://127.0.0.1:${addr.port}`;

  globalThis.fetch = makeFetch(async () => {
    throw new Error('connect ECONNREFUSED 10.0.0.9:8080');
  }) as unknown as typeof fetch;

  try {
    const r1 = await fetch(`${localBase}/api/geocode/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'Claremont Outage Test' }),
    });
    assert.strictEqual(r1.status, 502);
    const b1 = (await r1.json()) as { error: { code: string; message: string; details?: string } };
    assert.strictEqual(b1.error.code, 'UPSTREAM_UNAVAILABLE');
    assert.strictEqual(b1.error.details, undefined);
    assert.strictEqual(capturedExceptions.length, 1);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    globalThis.fetch = originalFetch;
  }
});

test('POST /api/geocode/reverse caches successful lookups via cacheSet', async () => {
  const originalUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const originalProvider = process.env.SELF_HOSTED_GEOCODER_PROVIDER;
  const originalFetch = globalThis.fetch;
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';
  process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'nominatim';

  let upstreamCalls = 0;
  const app = express();
  app.use(express.json());
  app.use(createGeocodeRouter(stubDeps));
  const http = await import('node:http');
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  const localBase = `http://127.0.0.1:${addr.port}`;

  globalThis.fetch = makeFetch(async () => {
    upstreamCalls += 1;
    return {
      display_name: '10 Kloof Street, Gardens, Cape Town',
      lat: '-33.929',
      lon: '18.412',
      importance: 0.9,
    };
  }) as unknown as typeof fetch;

  try {
    const r1 = await fetch(`${localBase}/api/geocode/reverse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lat: -33.929, lng: 18.412 }),
    });
    assert.strictEqual(r1.status, 200);
    const body1 = (await r1.json()) as { result: { address: string; source: string }; cached: boolean };
    assert.strictEqual(body1.cached, false);
    assert.strictEqual(body1.result.source, 'self-hosted-geocoder');
    assert.strictEqual(body1.result.address, '10 Kloof Street, Gardens, Cape Town');

    const r2 = await fetch(`${localBase}/api/geocode/reverse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lat: -33.929, lng: 18.412 }),
    });
    assert.strictEqual(r2.status, 200);
    const body2 = (await r2.json()) as { result: { address: string; source: string }; cached: boolean };
    assert.strictEqual(body2.cached, true);
    assert.strictEqual(body2.result.source, 'self-hosted-geocoder');
    assert.strictEqual(body2.result.address, '10 Kloof Street, Gardens, Cape Town');
    assert.strictEqual(upstreamCalls, 1);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    if (originalProvider === undefined) delete process.env.SELF_HOSTED_GEOCODER_PROVIDER;
    else process.env.SELF_HOSTED_GEOCODER_PROVIDER = originalProvider;
    globalThis.fetch = originalFetch;
  }
});

test('POST /api/geocode/forward and /reverse coalesce concurrent identical misses', async () => {
  const originalUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const originalProvider = process.env.SELF_HOSTED_GEOCODER_PROVIDER;
  const originalFetch = globalThis.fetch;
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';
  process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'nominatim';

  let forwardUpstreamCalls = 0;
  let reverseUpstreamCalls = 0;
  let releaseForward!: () => void;
  let releaseReverse!: () => void;
  const forwardGate = new Promise<void>((resolve) => { releaseForward = resolve; });
  const reverseGate = new Promise<void>((resolve) => { releaseReverse = resolve; });

  const app = express();
  app.use(express.json());
  app.use(createGeocodeRouter(stubDeps));
  const http = await import('node:http');
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  const localBase = `http://127.0.0.1:${addr.port}`;

  globalThis.fetch = makeFetch(async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname === '/search') {
      forwardUpstreamCalls += 1;
      await forwardGate;
      return [{ display_name: 'Sea Point, Cape Town', lat: '-33.916', lon: '18.387', importance: 0.8 }];
    }
    reverseUpstreamCalls += 1;
    await reverseGate;
    return { display_name: 'Sea Point Promenade, Cape Town', lat: '-33.916', lon: '18.387', importance: 0.8 };
  }) as unknown as typeof fetch;

  try {
    const fwd1 = fetch(`${localBase}/api/geocode/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'Sea Point' }),
    });
    const fwd2 = fetch(`${localBase}/api/geocode/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: '  sea point  ' }),
    });
    await new Promise((r) => setTimeout(r, 25));
    releaseForward();
    const [fRes1, fRes2] = await Promise.all([fwd1, fwd2]);
    assert.strictEqual(fRes1.status, 200);
    assert.strictEqual(fRes2.status, 200);
    assert.strictEqual(forwardUpstreamCalls, 1);

    const rev1 = fetch(`${localBase}/api/geocode/reverse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lat: -33.916, lng: 18.387 }),
    });
    const rev2 = fetch(`${localBase}/api/geocode/reverse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lat: -33.916, lng: 18.387 }),
    });
    await new Promise((r) => setTimeout(r, 25));
    releaseReverse();
    const [rRes1, rRes2] = await Promise.all([rev1, rev2]);
    assert.strictEqual(rRes1.status, 200);
    assert.strictEqual(rRes2.status, 200);
    assert.strictEqual(reverseUpstreamCalls, 1);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    if (originalProvider === undefined) delete process.env.SELF_HOSTED_GEOCODER_PROVIDER;
    else process.env.SELF_HOSTED_GEOCODER_PROVIDER = originalProvider;
    globalThis.fetch = originalFetch;
  }
});

test('POST /api/geocode/reverse handles self-hosted Nominatim single-object response with [0, 1] confidence and configurable User-Agent', async () => {
  clearGeocodeCacheForTesting();
  const originalUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const originalProvider = process.env.SELF_HOSTED_GEOCODER_PROVIDER;
  const originalUa = process.env.SELF_HOSTED_GEOCODER_USER_AGENT;
  const originalFetch = globalThis.fetch;
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';
  process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'nominatim';
  process.env.SELF_HOSTED_GEOCODER_USER_AGENT = 'CapeWise-Internal/2.0 (gis@capewise.co.za)';

  const seenHeaders: Record<string, string>[] = [];
  (globalThis as any).fetch = makeFetch(async (_url, init) => {
    seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
    return {
      place_id: 12345,
      display_name: '12 Long Street, Cape Town City Centre, South Africa',
      lat: '-33.9212',
      lon: '18.4201',
      importance: 0.78,
    };
  });
  try {
    const { status, json } = await req('post', '/api/geocode/reverse', { lat: -33.9212, lng: 18.4201 });
    assert.strictEqual(status, 200);
    const body = json as {
      result: { address: string; lat: number; lng: number; source: string; confidence?: number } | null;
      cached: boolean;
    };
    assert.strictEqual(body.cached, false);
    assert.ok(body.result);
    assert.strictEqual(body.result.source, 'self-hosted-geocoder');
    assert.strictEqual(body.result.address, '12 Long Street, Cape Town City Centre, South Africa');
    assert.strictEqual(body.result.lat, -33.9212);
    assert.strictEqual(body.result.lng, 18.4201);
    assert.strictEqual(body.result.confidence, 0.78);
    assert.ok(body.result.confidence! >= 0 && body.result.confidence! <= 1);
    assert.strictEqual(seenHeaders.length, 1);
    assert.strictEqual(seenHeaders[0]['User-Agent'], 'CapeWise-Internal/2.0 (gis@capewise.co.za)');
    assert.ok(!seenHeaders[0]['User-Agent'].includes('ops@capewise.example'));
  } finally {
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    if (originalProvider === undefined) delete process.env.SELF_HOSTED_GEOCODER_PROVIDER;
    else process.env.SELF_HOSTED_GEOCODER_PROVIDER = originalProvider;
    if (originalUa === undefined) delete process.env.SELF_HOSTED_GEOCODER_USER_AGENT;
    else process.env.SELF_HOSTED_GEOCODER_USER_AGENT = originalUa;
    (globalThis as any).fetch = originalFetch;
  }
});

test('Self-hosted Pelias and Nominatim normalize confidence onto the same [0, 1] scale and clamp out-of-range values', async () => {
  clearGeocodeCacheForTesting();
  const originalUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const originalProvider = process.env.SELF_HOSTED_GEOCODER_PROVIDER;
  const originalFetch = globalThis.fetch;

  try {
    process.env.SELF_HOSTED_GEOCODER_URL = 'http://pelias.internal:4000';
    process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'pelias';
    (globalThis as any).fetch = makeFetch(async () => ({
      features: [
        { geometry: { type: 'Point', coordinates: [18.411, -33.931] }, properties: { label: 'Pelias Normal', confidence: 0.8 } },
        { geometry: { type: 'Point', coordinates: [18.412, -33.932] }, properties: { label: 'Pelias High', confidence: 1.5 } },
      ],
    }));
    const peliasRes = await req('post', '/api/geocode/forward', { q: 'Confidence Parity Pelias' });
    assert.strictEqual(peliasRes.status, 200);
    const peliasBody = peliasRes.json as { results: Array<{ confidence?: number }> };
    assert.strictEqual(peliasBody.results[0].confidence, 0.8);
    assert.strictEqual(peliasBody.results[1].confidence, 1);

    process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';
    process.env.SELF_HOSTED_GEOCODER_PROVIDER = 'nominatim';
    (globalThis as any).fetch = makeFetch(async () => [
      { display_name: 'Nominatim Normal', lat: '-33.932', lon: '18.412', importance: 0.8 },
      { display_name: 'Nominatim High', lat: '-33.933', lon: '18.413', importance: 1.4 },
      { display_name: 'Nominatim Negative', lat: '-33.934', lon: '18.414', importance: -0.3 },
    ]);
    const nomRes = await req('post', '/api/geocode/forward', { q: 'Confidence Parity Nominatim' });
    assert.strictEqual(nomRes.status, 200);
    const nomBody = nomRes.json as { results: Array<{ confidence?: number }> };
    assert.strictEqual(nomBody.results[0].confidence, 0.8);
    assert.strictEqual(nomBody.results[1].confidence, 1);
    assert.strictEqual(nomBody.results[2].confidence, 0);
  } finally {
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    if (originalProvider === undefined) delete process.env.SELF_HOSTED_GEOCODER_PROVIDER;
    else process.env.SELF_HOSTED_GEOCODER_PROVIDER = originalProvider;
    (globalThis as any).fetch = originalFetch;
  }
});

test('resolveSelfHostedGeocoderConfig never defaults User-Agent to placeholder ops@capewise.example', () => {
  const prevUrl = process.env.SELF_HOSTED_GEOCODER_URL;
  const prevUa = process.env.SELF_HOSTED_GEOCODER_USER_AGENT;
  process.env.SELF_HOSTED_GEOCODER_URL = 'http://geocoder.internal:8080';
  delete process.env.SELF_HOSTED_GEOCODER_USER_AGENT;
  try {
    const cfg = resolveSelfHostedGeocoderConfig();
    assert.ok(!cfg.userAgent.includes('ops@capewise.example'));
    assert.ok(cfg.userAgent.startsWith('CapeWise-Internal-Geocoder-Client/'));
  } finally {
    if (prevUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = prevUrl;
    if (prevUa === undefined) delete process.env.SELF_HOSTED_GEOCODER_USER_AGENT;
    else process.env.SELF_HOSTED_GEOCODER_USER_AGENT = prevUa;
  }
});

test('teardown: stop test server', async () => {
  await stopServer();
});
