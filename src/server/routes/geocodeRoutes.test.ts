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
 *   - 2026-11-06: Created alongside geocodeRoutes.ts.
 *   - fetch is mocked per-test; no real OpenCage/Nominatim calls occur.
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
import { rateLimit } from 'express-rate-limit';
import { createGeocodeRouter, createPublicGeocodeRouter } from './geocodeRoutes.ts';

const stubDeps = {
  getDb: () => null,
  getAdminApp: () => ({ name: 'test', options: {} } as any),
};

function mountApp() {
  const app = express();
  app.use(express.json());
  app.use(createPublicGeocodeRouter());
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

test('POST /api/geocode/forward returns OpenCage results with [lng, lat]', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.OPENCAGE_API_KEY = 'test-key-that-is-valid-enough';
  (globalThis as any).fetch = makeFetch(async () => ({
    results: [
      {
        formatted: '5 Retreat Road, Cafda Village, Cape Town',
        geometry: { lat: -34.058, lng: 18.472 },
        confidence: 9,
      },
    ],
  }));
  try {
    const { status, json } = await req('post', '/api/geocode/forward', { q: '5 Retreat Road, Cape Town' });
    assert.strictEqual(status, 200);
    const body = json as { results: Array<{ lat: number; lng: number; source: string }>; source: string };
    assert.strictEqual(body.source, 'opencage');
    assert.strictEqual(body.results.length, 1);
    assert.strictEqual(body.results[0].lat, -34.058);
    assert.strictEqual(body.results[0].lng, 18.472);
    assert.ok(body.results[0].lng > 0 && body.results[0].lat < 0);
  } finally {
    process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/forward falls back to Nominatim when OpenCage key absent', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  delete process.env.OPENCAGE_API_KEY;
  (globalThis as any).fetch = makeFetch(async () => [
    {
      display_name: 'Cape Town, Western Cape, South Africa',
      lat: '-33.9249',
      lon: '18.4241',
      importance: 0.9,
    },
  ]);
  try {
    const { status, json } = await req('post', '/api/geocode/forward', { q: 'Cape Town' });
    assert.strictEqual(status, 200);
    const body = json as { results: Array<{ lat: number; lng: number; source: string }>; source: string };
    assert.strictEqual(body.source, 'nominatim');
    assert.strictEqual(body.results.length, 1);
    assert.strictEqual(body.results[0].lat, -33.9249);
    assert.strictEqual(body.results[0].lng, 18.4241);
  } finally {
    process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/reverse returns OpenCage result', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.OPENCAGE_API_KEY = 'test-key-that-is-valid-enough';
  (globalThis as any).fetch = makeFetch(async () => ({
    results: [
      { formatted: '5 Retreat Road, Cafda Village, Cape Town', geometry: { lat: -34.058, lng: 18.472 }, confidence: 9 },
    ],
  }));
  try {
    const { status, json } = await req('post', '/api/geocode/reverse', { lat: -34.058, lng: 18.472 });
    assert.strictEqual(status, 200);
    const body = json as { result: { lat: number; lng: number; source: string } | null };
    assert.ok(body.result);
    assert.strictEqual(body.result.source, 'opencage');
    assert.strictEqual(body.result.lat, -34.058);
    assert.strictEqual(body.result.lng, 18.472);
  } finally {
    process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/forward returns 502 when all providers fail', async () => {
  const originalFetch = globalThis.fetch;
  (globalThis as any).fetch = makeFetch(async () => {
    throw new Error('network down');
  });
  try {
    const { status, json } = await req('post', '/api/geocode/forward', { q: 'Unobtainium City, Nowhere' });
    assert.strictEqual(status, 502);
    const body = json as { error: { code: string } };
    assert.strictEqual(body.error.code, 'UPSTREAM_UNAVAILABLE');
  } finally {
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/public/forward rejects missing or too-short query', async () => {
  const empty = await req('post', '/api/geocode/public/forward', {});
  assert.strictEqual(empty.status, 400);
  const short = await req('post', '/api/geocode/public/forward', { q: 'a' });
  assert.strictEqual(short.status, 400);
});

test('POST /api/geocode/public/forward uses Nominatim only (even when OPENCAGE_API_KEY is set) and enforces Western Cape bounds + Null Island rejection + TTL cache', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.OPENCAGE_API_KEY = 'test-key-that-is-valid-enough';
  const fetchedUrls: string[] = [];
  (globalThis as any).fetch = makeFetch(async (url) => {
    fetchedUrls.push(url);
    return [
      // Valid Cape Town match (inside Western Cape bounds)
      {
        display_name: '15 Kloof Street, Gardens, Cape Town, South Africa',
        lat: '-33.9295',
        lon: '18.4125',
        importance: 0.85,
      },
      // Null Island — must be rejected
      {
        display_name: 'Null Island',
        lat: '0',
        lon: '0',
        importance: 0.5,
      },
      // Outside Western Cape (Johannesburg) — must be rejected
      {
        display_name: '15 Kloof Street, Johannesburg, Gauteng, South Africa',
        lat: '-26.2041',
        lon: '28.0473',
        importance: 0.8,
      },
    ];
  });
  try {
    const first = await req('post', '/api/geocode/public/forward', { q: '15 Kloof Street, Gardens' });
    assert.strictEqual(first.status, 200);
    const body1 = first.json as { results: Array<{ lat: number; lng: number; source: string; address: string }>; source: string; cached: boolean };
    assert.strictEqual(body1.source, 'nominatim');
    assert.strictEqual(body1.cached, false);
    assert.strictEqual(body1.results.length, 1);
    assert.strictEqual(body1.results[0].lng, 18.4125);
    assert.strictEqual(body1.results[0].lat, -33.9295);
    assert.strictEqual(body1.results[0].source, 'nominatim');

    assert.strictEqual(fetchedUrls.length, 1);
    assert.ok(fetchedUrls[0].startsWith('https://nominatim.openstreetmap.org/search'), 'public route must call Nominatim, never OpenCage');
    assert.ok(fetchedUrls[0].includes('bounded=1'), 'public route must set bounded=1');
    assert.ok(fetchedUrls[0].includes('countrycodes=za'), 'public route must set countrycodes=za');

    // Second identical request should hit server-side TTL cache without upstream call
    const second = await req('post', '/api/geocode/public/forward', { q: '  15 KLOOF STREET, GARDENS  ' });
    assert.strictEqual(second.status, 200);
    const body2 = second.json as { results: unknown[]; source: string; cached: boolean };
    assert.strictEqual(body2.cached, true);
    assert.strictEqual(body2.results.length, 1);
    assert.strictEqual(fetchedUrls.length, 1, 'cached public geocode must not trigger a second upstream fetch');
  } finally {
    process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/public/forward returns 429 when rate limit is exceeded', async () => {
  const limitedApp = express();
  limitedApp.use(express.json());
  limitedApp.use(
    '/api/geocode/public',
    rateLimit({
      windowMs: 60_000,
      max: 1,
      message: { error: { code: 'RATE_LIMITED', message: 'Guest geocoding rate limit reached.' }, isQuotaExceeded: true },
      validate: { trustProxy: false, forwardedHeader: false },
    }),
  );
  limitedApp.use(createPublicGeocodeRouter());

  const http = await import('node:http');
  const limitedSrv = http.createServer(limitedApp);
  limitedSrv.listen(0);
  await new Promise<void>((resolve) => limitedSrv.once('listening', resolve));
  const addr = limitedSrv.address() as { port: number };
  const limitedBase = `http://127.0.0.1:${addr.port}`;

  try {
    // First call hits cache from previous test -> 200
    const res1 = await fetch(`${limitedBase}/api/geocode/public/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: '15 Kloof Street, Gardens' }),
    });
    assert.strictEqual(res1.status, 200);

    // Second call exceeds max: 1 -> 429
    const res2 = await fetch(`${limitedBase}/api/geocode/public/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: '15 Kloof Street, Gardens' }),
    });
    assert.strictEqual(res2.status, 429);
    const body = (await res2.json()) as { error?: { code?: string }; isQuotaExceeded?: boolean };
    assert.strictEqual(body.error?.code, 'RATE_LIMITED');
    assert.strictEqual(body.isQuotaExceeded, true);
  } finally {
    await new Promise<void>((resolve) => {
      limitedSrv.close(() => resolve());
    });
  }
});

test('teardown: stop test server', async () => {
  await stopServer();
});
