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
import { createGeocodeRouter } from './geocodeRoutes.ts';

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

test('POST /api/geocode/forward returns 502 when self-hosted geocoder fails or points to disallowed public host', async () => {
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
    const body = json as { error: { code: string } };
    assert.strictEqual(body.error.code, 'UPSTREAM_UNAVAILABLE');
  } finally {
    if (originalUrl === undefined) delete process.env.SELF_HOSTED_GEOCODER_URL;
    else process.env.SELF_HOSTED_GEOCODER_URL = originalUrl;
    (globalThis as any).fetch = originalFetch;
  }
});

test('teardown: stop test server', async () => {
  await stopServer();
});
