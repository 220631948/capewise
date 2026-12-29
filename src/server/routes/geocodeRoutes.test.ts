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
    const body = json as { result: { lat: number; lng: number; source: string; confidence?: number } | null; cached: boolean };
    assert.ok(body.result);
    assert.strictEqual(body.result.source, 'opencage');
    assert.strictEqual(body.result.lat, -34.058);
    assert.strictEqual(body.result.lng, 18.472);
    assert.strictEqual(body.result.confidence, 0.9);
    assert.strictEqual(body.cached, false);
  } finally {
    process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/reverse parses single-object Nominatim fallback with [0, 1] confidence parity', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalUa = process.env.NOMINATIM_USER_AGENT;
  const originalContact = process.env.NOMINATIM_CONTACT_EMAIL;
  const originalFetch = globalThis.fetch;
  delete process.env.OPENCAGE_API_KEY;
  delete process.env.NOMINATIM_USER_AGENT;
  process.env.NOMINATIM_CONTACT_EMAIL = 'gis-ops@capewise.test';

  let capturedUserAgent = '';
  (globalThis as any).fetch = makeFetch(async (_url, init) => {
    capturedUserAgent = init?.headers?.['User-Agent'] ?? '';
    return {
      place_id: 123456,
      display_name: '12 Hertzog Boulevard, Foreshore, Cape Town, South Africa',
      lat: '-33.9212',
      lon: '18.4295',
      importance: 0.9,
    };
  });
  try {
    const { status, json } = await req('post', '/api/geocode/reverse', { lat: -33.9212, lng: 18.4295 });
    assert.strictEqual(status, 200);
    const body = json as {
      result: { address: string; lat: number; lng: number; source: string; confidence?: number } | null;
      cached: boolean;
    };
    assert.ok(body.result, 'Nominatim single-object reverse response must not return null');
    assert.strictEqual(body.result.source, 'nominatim');
    assert.strictEqual(body.result.address, '12 Hertzog Boulevard, Foreshore, Cape Town, South Africa');
    assert.strictEqual(body.result.lat, -33.9212);
    assert.strictEqual(body.result.lng, 18.4295);
    assert.strictEqual(body.result.confidence, 0.9, 'Nominatim confidence must share OpenCage [0, 1] scale');
    assert.strictEqual(body.cached, false);
    assert.strictEqual(capturedUserAgent, 'CapeWise/1.0 (contact: gis-ops@capewise.test)');
    assert.ok(!capturedUserAgent.includes('ops@capewise.example'));
  } finally {
    process.env.OPENCAGE_API_KEY = originalKey;
    if (originalUa === undefined) delete process.env.NOMINATIM_USER_AGENT;
    else process.env.NOMINATIM_USER_AGENT = originalUa;
    if (originalContact === undefined) delete process.env.NOMINATIM_CONTACT_EMAIL;
    else process.env.NOMINATIM_CONTACT_EMAIL = originalContact;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/reverse writes successful lookups to cache and serves subsequent calls from cache', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  delete process.env.OPENCAGE_API_KEY;

  let upstreamCalls = 0;
  (globalThis as any).fetch = makeFetch(async () => {
    upstreamCalls += 1;
    return {
      display_name: 'Table Mountain Aerial Cableway, Cape Town',
      lat: '-33.9573',
      lon: '18.4031',
      importance: 0.72,
    };
  });
  try {
    const first = await req('post', '/api/geocode/reverse', { lat: -33.9573, lng: 18.4031 });
    assert.strictEqual(first.status, 200);
    const firstBody = first.json as { result: { address: string; confidence?: number } | null; cached: boolean };
    assert.ok(firstBody.result);
    assert.strictEqual(firstBody.cached, false);
    assert.strictEqual(firstBody.result.confidence, 0.72);
    assert.strictEqual(upstreamCalls, 1);

    const second = await req('post', '/api/geocode/reverse', { lat: -33.9573, lng: 18.4031 });
    assert.strictEqual(second.status, 200);
    const secondBody = second.json as { result: { address: string; confidence?: number } | null; cached: boolean };
    assert.ok(secondBody.result);
    assert.strictEqual(secondBody.cached, true);
    assert.strictEqual(secondBody.result.address, 'Table Mountain Aerial Cableway, Cape Town');
    assert.strictEqual(secondBody.result.confidence, 0.72);
    assert.strictEqual(upstreamCalls, 1, 'second reverse geocode must be served from cache');
  } finally {
    process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/forward normalizes Nominatim confidence to [0, 1] and honors NOMINATIM_USER_AGENT', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalUa = process.env.NOMINATIM_USER_AGENT;
  const originalFetch = globalThis.fetch;
  delete process.env.OPENCAGE_API_KEY;
  process.env.NOMINATIM_USER_AGENT = 'CapeWise-Prod/2.0 (https://capewise.app)';

  let capturedUserAgent = '';
  (globalThis as any).fetch = makeFetch(async (_url, init) => {
    capturedUserAgent = init?.headers?.['User-Agent'] ?? '';
    return [
      {
        display_name: 'Sea Point, Cape Town, South Africa',
        lat: '-33.9169',
        lon: '18.3875',
        importance: 0.84,
      },
    ];
  });
  try {
    const { status, json } = await req('post', '/api/geocode/forward', { q: 'Sea Point, Cape Town' });
    assert.strictEqual(status, 200);
    const body = json as { results: Array<{ confidence?: number; source: string }> };
    assert.strictEqual(body.results.length, 1);
    assert.strictEqual(body.results[0].source, 'nominatim');
    assert.strictEqual(body.results[0].confidence, 0.84);
    assert.strictEqual(capturedUserAgent, 'CapeWise-Prod/2.0 (https://capewise.app)');
  } finally {
    process.env.OPENCAGE_API_KEY = originalKey;
    if (originalUa === undefined) delete process.env.NOMINATIM_USER_AGENT;
    else process.env.NOMINATIM_USER_AGENT = originalUa;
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

test('teardown: stop test server', async () => {
  await stopServer();
});
