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
  getNominatimUserAgent,
  type GeocodeRouteDependencies,
} from './geocodeRoutes.ts';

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

test('POST /api/geocode/forward returns 502 when all providers fail without leaking raw error details', async () => {
  const originalFetch = globalThis.fetch;
  (globalThis as any).fetch = makeFetch(async () => {
    throw new Error('connect ECONNREFUSED 10.0.0.9:443');
  });
  try {
    const { status, json } = await req('post', '/api/geocode/forward', { q: 'Unobtainium City, Nowhere' });
    assert.strictEqual(status, 502);
    const body = json as { error: { code: string; message: string; details?: string } };
    assert.strictEqual(body.error.code, 'UPSTREAM_UNAVAILABLE');
    assert.strictEqual(body.error.details, undefined);
  } finally {
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/reverse caches successful lookups via cacheSet', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.OPENCAGE_API_KEY = 'test-key-that-is-valid-enough';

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
      results: [
        { formatted: '10 Kloof Street, Gardens, Cape Town', geometry: { lat: -33.929, lng: 18.412 }, confidence: 9 },
      ],
    };
  }) as unknown as typeof fetch;

  try {
    const r1 = await fetch(`${localBase}/api/geocode/reverse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lat: -33.929, lng: 18.412 }),
    });
    assert.strictEqual(r1.status, 200);
    const body1 = (await r1.json()) as { result: { address: string }; cached: boolean };
    assert.strictEqual(body1.cached, false);
    assert.strictEqual(body1.result.address, '10 Kloof Street, Gardens, Cape Town');

    const r2 = await fetch(`${localBase}/api/geocode/reverse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lat: -33.929, lng: 18.412 }),
    });
    assert.strictEqual(r2.status, 200);
    const body2 = (await r2.json()) as { result: { address: string }; cached: boolean };
    assert.strictEqual(body2.cached, true);
    assert.strictEqual(body2.result.address, '10 Kloof Street, Gardens, Cape Town');
    assert.strictEqual(upstreamCalls, 1);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
    globalThis.fetch = originalFetch;
  }
});

test('POST /api/geocode/forward and /reverse coalesce concurrent identical misses', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  delete process.env.OPENCAGE_API_KEY;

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
    if (url.includes('/search')) {
      forwardUpstreamCalls += 1;
      await forwardGate;
      return [{ display_name: 'Sea Point, Cape Town', lat: '-33.916', lon: '18.387', importance: 0.8 }];
    }
    reverseUpstreamCalls += 1;
    await reverseGate;
    return [{ display_name: 'Sea Point Promenade, Cape Town', lat: '-33.916', lon: '18.387', importance: 0.8 }];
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
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
    globalThis.fetch = originalFetch;
  }
});

test('OpenCage failure activates cooldown failover to Nominatim, recovers after cooldown, and reports to Sentry', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  process.env.OPENCAGE_API_KEY = 'test-key-that-is-valid-enough';

  let currentTime = 1_000_000;
  let openCageCalls = 0;
  let nominatimCalls = 0;
  let openCageShouldFail = true;
  const capturedExceptions: unknown[] = [];
  const capturedMessages: string[] = [];

  const app = express();
  app.use(express.json());
  app.use(
    createGeocodeRouter({
      ...stubDeps,
      now: () => currentTime,
      openCageCooldownMs: 30_000,
      captureException: ((err: unknown) => {
        capturedExceptions.push(err);
        return 'exc-id';
      }) as GeocodeRouteDependencies['captureException'],
      captureMessage: ((msg: string) => {
        capturedMessages.push(msg);
        return 'msg-id';
      }) as GeocodeRouteDependencies['captureMessage'],
    })
  );
  const http = await import('node:http');
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  const localBase = `http://127.0.0.1:${addr.port}`;

  globalThis.fetch = makeFetch(async (url) => {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol === 'https:' && parsedUrl.hostname === 'api.opencagedata.com') {
      openCageCalls += 1;
      if (openCageShouldFail) {
        throw new Error('OpenCage 503 outage');
      }
      return {
        results: [{ formatted: 'Newlands, Cape Town', geometry: { lat: -33.978, lng: 18.464 }, confidence: 9 }],
      };
    }
    nominatimCalls += 1;
    return [{ display_name: 'Nominatim Fallback Result', lat: '-33.925', lon: '18.424', importance: 0.7 }];
  }) as unknown as typeof fetch;

  try {
    // 1. First request hits OpenCage, fails, triggers cooldown & Sentry, and falls back to Nominatim.
    const r1 = await fetch(`${localBase}/api/geocode/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'Claremont' }),
    });
    assert.strictEqual(r1.status, 200);
    const b1 = (await r1.json()) as { source: string };
    assert.strictEqual(b1.source, 'nominatim');
    assert.strictEqual(openCageCalls, 1);
    assert.strictEqual(nominatimCalls, 1);
    assert.strictEqual(capturedExceptions.length, 1);
    assert.strictEqual(capturedMessages.length, 1);

    // 2. Second request during cooldown skips OpenCage and queries Nominatim directly.
    currentTime += 10_000;
    const r2 = await fetch(`${localBase}/api/geocode/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'Rondebosch' }),
    });
    assert.strictEqual(r2.status, 200);
    const b2 = (await r2.json()) as { source: string };
    assert.strictEqual(b2.source, 'nominatim');
    assert.strictEqual(openCageCalls, 1, 'OpenCage must be skipped during cooldown');
    assert.strictEqual(nominatimCalls, 2);

    // 3. After cooldown expires, OpenCage is tried again and succeeds.
    currentTime += 25_000;
    openCageShouldFail = false;
    const r3 = await fetch(`${localBase}/api/geocode/forward`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q: 'Newlands' }),
    });
    assert.strictEqual(r3.status, 200);
    const b3 = (await r3.json()) as { source: string };
    assert.strictEqual(b3.source, 'opencage');
    assert.strictEqual(openCageCalls, 2);
    assert.strictEqual(nominatimCalls, 2);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
    globalThis.fetch = originalFetch;
  }
});

test('POST /api/geocode/reverse falls back to Nominatim single-object response with [0, 1] confidence', async () => {
  clearGeocodeCacheForTesting();
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  const originalContact = process.env.NOMINATIM_CONTACT_EMAIL;
  delete process.env.OPENCAGE_API_KEY;
  process.env.NOMINATIM_CONTACT_EMAIL = 'gis@capewise.co.za';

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
    assert.strictEqual(body.result.source, 'nominatim');
    assert.strictEqual(body.result.address, '12 Long Street, Cape Town City Centre, South Africa');
    assert.strictEqual(body.result.lat, -33.9212);
    assert.strictEqual(body.result.lng, 18.4201);
    assert.strictEqual(body.result.confidence, 0.78);
    assert.ok(body.result.confidence! >= 0 && body.result.confidence! <= 1);
    assert.strictEqual(seenHeaders.length, 1);
    assert.strictEqual(seenHeaders[0]['User-Agent'], 'CapeWise/1.0 (gis@capewise.co.za)');
    assert.ok(!seenHeaders[0]['User-Agent'].includes('ops@capewise.example'));
  } finally {
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
    if (originalContact === undefined) delete process.env.NOMINATIM_CONTACT_EMAIL;
    else process.env.NOMINATIM_CONTACT_EMAIL = originalContact;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/geocode/reverse caches successful lookup and serves repeated calls without duplicate upstream fetch', async () => {
  clearGeocodeCacheForTesting();
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;
  delete process.env.OPENCAGE_API_KEY;

  let upstreamCalls = 0;
  (globalThis as any).fetch = makeFetch(async () => {
    upstreamCalls += 1;
    return {
      display_name: '1 Adderley Street, Cape Town, South Africa',
      lat: '-33.9225',
      lon: '18.4235',
      importance: 0.85,
    };
  });
  try {
    const first = await req('post', '/api/geocode/reverse', { lat: -33.9225, lng: 18.4235 });
    assert.strictEqual(first.status, 200);
    const body1 = first.json as { result: { address: string; source: string } | null; cached: boolean };
    assert.strictEqual(body1.cached, false);
    assert.strictEqual(body1.result?.address, '1 Adderley Street, Cape Town, South Africa');
    assert.strictEqual(upstreamCalls, 1);

    const second = await req('post', '/api/geocode/reverse', { lat: -33.9225, lng: 18.4235 });
    assert.strictEqual(second.status, 200);
    const body2 = second.json as { result: { address: string; source: string } | null; cached: boolean };
    assert.strictEqual(body2.cached, true);
    assert.strictEqual(body2.result?.address, '1 Adderley Street, Cape Town, South Africa');
    assert.strictEqual(body2.result?.source, 'nominatim');
    assert.strictEqual(upstreamCalls, 1, 'second reverse lookup must hit cache without upstream fetch');
  } finally {
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
  }
});

test('OpenCage and Nominatim normalize confidence onto the same [0, 1] scale and clamp out-of-range values', async () => {
  clearGeocodeCacheForTesting();
  const originalKey = process.env.OPENCAGE_API_KEY;
  const originalFetch = globalThis.fetch;

  try {
    process.env.OPENCAGE_API_KEY = 'test-key-that-is-valid-enough';
    (globalThis as any).fetch = makeFetch(async () => ({
      results: [
        { formatted: 'OpenCage Match', geometry: { lat: -33.931, lng: 18.411 }, confidence: 8 },
      ],
    }));
    const openCageRes = await req('post', '/api/geocode/forward', { q: 'Confidence Parity OpenCage' });
    assert.strictEqual(openCageRes.status, 200);
    const ocBody = openCageRes.json as { results: Array<{ confidence?: number }> };
    assert.strictEqual(ocBody.results[0].confidence, 0.8);

    delete process.env.OPENCAGE_API_KEY;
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
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
  }
});

test('getNominatimUserAgent never defaults to placeholder ops@capewise.example', () => {
  const prevUa = process.env.NOMINATIM_USER_AGENT;
  const prevEmail = process.env.NOMINATIM_CONTACT_EMAIL;
  const prevContact = process.env.NOMINATIM_CONTACT;
  delete process.env.NOMINATIM_USER_AGENT;
  delete process.env.NOMINATIM_CONTACT_EMAIL;
  delete process.env.NOMINATIM_CONTACT;
  try {
    const defaultUa = getNominatimUserAgent();
    assert.ok(!defaultUa.includes('ops@capewise.example'));
    assert.ok(defaultUa.startsWith('CapeWise/1.0'));

    process.env.NOMINATIM_USER_AGENT = 'CapeWise-Prod/2.0 (https://capewise.co.za)';
    assert.strictEqual(getNominatimUserAgent(), 'CapeWise-Prod/2.0 (https://capewise.co.za)');
  } finally {
    if (prevUa === undefined) delete process.env.NOMINATIM_USER_AGENT;
    else process.env.NOMINATIM_USER_AGENT = prevUa;
    if (prevEmail === undefined) delete process.env.NOMINATIM_CONTACT_EMAIL;
    else process.env.NOMINATIM_CONTACT_EMAIL = prevEmail;
    if (prevContact === undefined) delete process.env.NOMINATIM_CONTACT;
    else process.env.NOMINATIM_CONTACT = prevContact;
  }
});

test('teardown: stop test server', async () => {
  await stopServer();
});

async function withIsolatedGeocodeServer(
  deps: Partial<import('./geocodeRoutes.ts').GeocodeRouteDependencies>,
  run: (url: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(createGeocodeRouter({ ...stubDeps, ...deps }));
  const http = await import('node:http');
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as { port: number };
  try {
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('POST /api/geocode/forward coalesces concurrent identical misses into one upstream fetch', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  process.env.OPENCAGE_API_KEY = 'test-key-that-is-valid-enough';
  let upstreamCalls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  const mockFetch: typeof fetch = async () => {
    upstreamCalls += 1;
    await gate;
    return new Response(
      JSON.stringify({
        results: [{ formatted: '10 Main Road, Claremont, Cape Town', geometry: { lat: -33.98, lng: 18.46 }, confidence: 8 }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  try {
    await withIsolatedGeocodeServer({ fetchImpl: mockFetch }, async (url) => {
      const p1 = fetch(`${url}/api/geocode/forward`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: '10 Main Road, Claremont' }),
      });
      const p2 = fetch(`${url}/api/geocode/forward`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ q: '10 Main Road, Claremont' }),
      });
      await new Promise((resolve) => setTimeout(resolve, 25));
      release();

      const [r1, r2] = await Promise.all([p1, p2]);
      assert.strictEqual(r1.status, 200);
      assert.strictEqual(r2.status, 200);
      assert.strictEqual(upstreamCalls, 1);
    });
  } finally {
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
  }
});

test('POST /api/geocode/reverse persists successful lookup via cacheSet and serves repeat request from cache', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  process.env.OPENCAGE_API_KEY = 'test-key-that-is-valid-enough';
  let upstreamCalls = 0;

  const mockFetch: typeof fetch = async () => {
    upstreamCalls += 1;
    return new Response(
      JSON.stringify({
        results: [{ formatted: '12 Loop Street, Cape Town', geometry: { lat: -33.921, lng: 18.419 }, confidence: 9 }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  try {
    await withIsolatedGeocodeServer({ fetchImpl: mockFetch }, async (url) => {
      const first = await fetch(`${url}/api/geocode/reverse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lat: -33.921, lng: 18.419 }),
      });
      assert.strictEqual(first.status, 200);
      const firstBody = (await first.json()) as { result: { address: string }; cached: boolean };
      assert.strictEqual(firstBody.cached, false);
      assert.strictEqual(firstBody.result.address, '12 Loop Street, Cape Town');

      const second = await fetch(`${url}/api/geocode/reverse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lat: -33.921, lng: 18.419 }),
      });
      assert.strictEqual(second.status, 200);
      const secondBody = (await second.json()) as { result: { address: string }; cached: boolean };
      assert.strictEqual(secondBody.cached, true);
      assert.strictEqual(secondBody.result.address, '12 Loop Street, Cape Town');
      assert.strictEqual(upstreamCalls, 1);
    });
  } finally {
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
  }
});

test('OpenCage circuit opens after repeated failures and routes directly to Nominatim while reporting to Sentry', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  process.env.OPENCAGE_API_KEY = 'test-key-that-is-valid-enough';

  let openCageCalls = 0;
  let nominatimCalls = 0;
  const exceptions: Array<{ err: unknown; context?: { tags?: Record<string, string> } }> = [];
  const messages: Array<{ message: string; context?: { tags?: Record<string, string> } }> = [];

  const mockFetch: typeof fetch = async (input) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (new URL(u).hostname === 'api.opencagedata.com') {
      openCageCalls += 1;
      throw new Error('connect ECONNREFUSED 10.2.0.5:443');
    }
    nominatimCalls += 1;
    return new Response(
      JSON.stringify([{ display_name: 'Sea Point, Cape Town', lat: '-33.916', lon: '18.387', importance: 0.8 }]),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  try {
    await withIsolatedGeocodeServer(
      {
        fetchImpl: mockFetch,
        circuitBreakerOptions: { failureThreshold: 2, resetTimeoutMs: 30_000 },
        telemetry: {
          captureException(err, context) {
            exceptions.push({ err, context });
          },
          captureMessage(message, context) {
            messages.push({ message, context });
          },
        },
      },
      async (url) => {
        // Two distinct queries trip the OpenCage circuit breaker while succeeding via Nominatim
        for (const q of ['Sea Point 1', 'Sea Point 2']) {
          const res = await fetch(`${url}/api/geocode/forward`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ q }),
          });
          assert.strictEqual(res.status, 200);
          const body = (await res.json()) as { source: string };
          assert.strictEqual(body.source, 'nominatim');
        }
        assert.strictEqual(openCageCalls, 2);
        assert.strictEqual(nominatimCalls, 2);

        // Third query skips OpenCage completely (circuit open) and hits Nominatim directly
        const res3 = await fetch(`${url}/api/geocode/forward`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ q: 'Sea Point 3' }),
        });
        assert.strictEqual(res3.status, 200);
        const body3 = (await res3.json()) as { source: string };
        assert.strictEqual(body3.source, 'nominatim');
        assert.strictEqual(openCageCalls, 2, 'OpenCage must not be called while its circuit is open');
        assert.strictEqual(nominatimCalls, 3);
      }
    );

    assert.strictEqual(exceptions.length, 2);
    assert.strictEqual(exceptions[0].context?.tags?.provider, 'opencage');
    assert.strictEqual(exceptions[0].context?.tags?.route, '/api/geocode/forward');
    assert.ok(
      messages.some((m) => m.context?.tags?.provider === 'opencage' && m.context?.tags?.circuit_state === 'open'),
      'expected Sentry message for OpenCage circuit open'
    );
  } finally {
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
  }
});

test('geocode endpoints return sanitized HTTP 504 on timeout and never leak raw err.message', async () => {
  const originalKey = process.env.OPENCAGE_API_KEY;
  delete process.env.OPENCAGE_API_KEY;

  const slowFetch: typeof fetch = (_input, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(init.signal?.reason ?? new Error('internal-secret-host-timeout'));
      });
    });

  try {
    await withIsolatedGeocodeServer({ fetchImpl: slowFetch, timeoutMs: 20 }, async (url) => {
      const res = await fetch(`${url}/api/geocode/reverse`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ lat: -33.92, lng: 18.42 }),
      });
      assert.strictEqual(res.status, 504);
      const body = (await res.json()) as { error: { code: string; message: string; details?: unknown } };
      assert.strictEqual(body.error.code, 'UPSTREAM_UNAVAILABLE');
      assert.strictEqual(body.error.details, undefined);
      assert.doesNotMatch(body.error.message, /internal-secret-host/);
    });
  } finally {
    if (originalKey === undefined) delete process.env.OPENCAGE_API_KEY;
    else process.env.OPENCAGE_API_KEY = originalKey;
  }
});
