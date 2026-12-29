/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.test.ts
 * PURPOSE:
 *   Unit and characterization tests for the public /api/earth-engine/*
 *   endpoints verifying OAuth2 service account readiness, `projects.maps.create`
 *   session caching, TTL expiry refresh, single-retry recovery on upstream
 *   401/404, Bearer token headers, secret hygiene, and strict input validation.
 *
 * RESPONSIBILITIES:
 *   - Assert status and tile readiness match identically for valid EE_SERVICE_ACCOUNT
 *   - Assert legacy GOOGLE_EARTH_ENGINE_API alone or malformed credentials fail closed
 *   - Assert no private key, bearer token, or raw upstream error body leaks
 *   - Assert catalog metadata for the four supported datasets remains intact
 *   - Assert projects.maps.create is invoked once per cache window per layer/year
 *   - Assert TTL expiry and upstream 401/404 trigger session refresh (capped at 1 retry)
 *   - Assert image/png content type, max-age=86400, and exact byte passthrough
 *   - Assert public route contract, :layerId alias fallback, and 400 validation
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for the GEE REST v1 OAuth2 tile proxy. Uses an
 *   ephemeral runtime-generated RSA keypair (no hardcoded secrets) and mocks
 *   only outbound global fetch.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto, node:http
 *   - express
 *   - ./earthEngineRoutes.ts, ../earthEngineService.ts
 *
 * DATA FLOW:
 *   Input:  HTTP GET requests against an ephemeral Express test server
 *   Output: Assertions on HTTP statuses, headers, JSON/PNG bodies, and
 *           recorded outbound OAuth2 + GEE REST v1 fetch calls
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Replaced static public API-key map URL assertions with
 *     OAuth2 JWT token exchange, projects.maps.create caching, TTL refresh,
 *     and 401/404 single-retry coverage.
 *
 * AI AGENT NOTES:
 *   - Never commit static PEM private keys; always generate ephemeral RSA keys
 *     at runtime via crypto.generateKeyPairSync.
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import http from 'node:http';
import {
  createEarthEngineStatusHandler,
  createEarthEngineCatalogHandler,
  createEarthEngineTileHandler,
} from './earthEngineRoutes.ts';
import {
  resetEarthEngineCachesForTests,
  type EarthEngineRuntimeOptions,
} from '../earthEngineService.ts';

// Captured BEFORE any test replaces globalThis.fetch.
const realFetch = globalThis.fetch;

// Ephemeral RSA keypair generated at runtime (no static secrets in repo).
const { privateKey: TEST_RSA_PRIVATE_KEY } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

function makeValidServiceAccountJson(projectId = 'capewise-gee-test'): string {
  return JSON.stringify({
    type: 'service_account',
    project_id: projectId,
    client_email: 'gee-runner@capewise-gee-test.iam.gserviceaccount.com',
    private_key: TEST_RSA_PRIVATE_KEY,
    token_uri: 'https://oauth2.googleapis.com/token',
  });
}

function mountApp(options: EarthEngineRuntimeOptions = {}) {
  const app = express();
  app.get('/api/earth-engine/status', createEarthEngineStatusHandler(options));
  app.get('/api/earth-engine/catalog', createEarthEngineCatalogHandler());
  app.get(
    ['/api/earth-engine/tiles/:layerOrYear/:z/:x/:y', '/api/earth-engine/tiles/:layerId/:z/:x/:y'],
    createEarthEngineTileHandler(options),
  );
  return app;
}

let server: http.Server | undefined;
let baseUrl = '';

async function start(options: EarthEngineRuntimeOptions = {}) {
  server?.close();
  const srv = http.createServer(mountApp(options));
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

function client(path: string, init?: RequestInit) {
  return realFetch(`${baseUrl}${path}`, init);
}

interface RecordedCall {
  url: string;
  method: string;
  authorization?: string;
  body?: string;
}

interface MockGeeOptions {
  tokenValue?: string;
  tileBytes?: number[];
  tileStatuses?: number[];
  mapCreateStatus?: number;
  rawErrorBody?: string;
}

function stubGeeFetch(opts: MockGeeOptions = {}) {
  const calls: RecordedCall[] = [];
  let tokenCounter = 0;
  let mapCounter = 0;
  let tileAttempt = 0;

  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const authorization = headers.get('authorization') ?? undefined;
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url, method, authorization, body });

    if (url === 'https://oauth2.googleapis.com/token') {
      tokenCounter += 1;
      const accessToken = opts.tokenValue
        ? `${opts.tokenValue}-${tokenCounter}`
        : `mock-ee-bearer-token-${tokenCounter}`;
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: accessToken, expires_in: 3600 }),
      };
    }

    if (/^https:\/\/earthengine\.googleapis\.com\/v1\/projects\/[^/]+\/maps$/.test(url)) {
      const status = opts.mapCreateStatus ?? 200;
      if (status < 200 || status >= 300) {
        return {
          ok: false,
          status,
          text: async () => opts.rawErrorBody ?? 'RAW_UPSTREAM_MAP_CREATE_SECRET_BODY',
        };
      }
      mapCounter += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          name: `projects/capewise-gee-test/maps/session-${mapCounter}`,
          id: `session-${mapCounter}`,
        }),
      };
    }

    if (/^https:\/\/earthengine\.googleapis\.com\/v1\/projects\/[^/]+\/maps\/[^/]+\/tiles\//.test(url)) {
      const status = opts.tileStatuses?.[tileAttempt] ?? 200;
      tileAttempt += 1;
      if (status < 200 || status >= 300) {
        return {
          ok: false,
          status,
          text: async () => opts.rawErrorBody ?? 'RAW_UPSTREAM_TILE_SECRET_ERROR_BODY',
        };
      }
      const bytes = opts.tileBytes ?? [137, 80, 78, 71, 13, 10];
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => new Uint8Array(bytes).buffer,
      };
    }

    throw new Error(`Unexpected outbound URL in test: ${url}`);
  }) as unknown as typeof fetch;

  return {
    calls,
    get tokenCalls() {
      return calls.filter((c) => c.url === 'https://oauth2.googleapis.com/token');
    },
    get mapCreateCalls() {
      return calls.filter((c) => /\/v1\/projects\/[^/]+\/maps$/.test(c.url));
    },
    get tileCalls() {
      return calls.filter((c) => /\/v1\/projects\/[^/]+\/maps\/[^/]+\/tiles\//.test(c.url));
    },
  };
}

const savedApiKey = process.env.GOOGLE_EARTH_ENGINE_API;
const savedSaKey = process.env.EE_SERVICE_ACCOUNT;

function clearCredentials() {
  delete process.env.GOOGLE_EARTH_ENGINE_API;
  delete process.env.EE_SERVICE_ACCOUNT;
  resetEarthEngineCachesForTests();
}

function restoreCredentials() {
  if (savedApiKey === undefined) delete process.env.GOOGLE_EARTH_ENGINE_API;
  else process.env.GOOGLE_EARTH_ENGINE_API = savedApiKey;
  if (savedSaKey === undefined) delete process.env.EE_SERVICE_ACCOUNT;
  else process.env.EE_SERVICE_ACCOUNT = savedSaKey;
  resetEarthEngineCachesForTests();
}

afterEach(() => {
  globalThis.fetch = realFetch;
  server?.close();
  server = undefined;
  restoreCredentials();
});

// ---------------------------------------------------------------------------
// Status & Readiness Parity
// ---------------------------------------------------------------------------

test('status reports unconfigured when EE_SERVICE_ACCOUNT is absent, malformed, or only API key is set', async () => {
  clearCredentials();
  await start();

  // 1. Neither set
  {
    const res = await client('/api/earth-engine/status');
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.configured, false);
    assert.equal(body.status, 'unconfigured');
    assert.match(String(body.message), /EE_SERVICE_ACCOUNT/);
    assert.deepEqual(body.supportedLayers, [
      'sentinel2-ndvi',
      'dynamic-world-landcover',
      'srtm-elevation',
      'landsat-annual',
    ]);
    assert.equal(body.setupGuide, 'https://developers.google.com/earth-engine/guides/service_account');
  }

  // 2. Legacy GOOGLE_EARTH_ENGINE_API alone must NOT report configured
  process.env.GOOGLE_EARTH_ENGINE_API = 'legacy-key';
  {
    const statusBody = (await (await client('/api/earth-engine/status')).json()) as Record<string, unknown>;
    assert.equal(statusBody.configured, false);
    const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
    assert.equal(tileRes.status, 503);
  }

  // 3. Plain email string (not valid JSON with private_key) must NOT report configured
  process.env.EE_SERVICE_ACCOUNT = 'service@project.iam.gserviceaccount.com';
  {
    const statusBody = (await (await client('/api/earth-engine/status')).json()) as Record<string, unknown>;
    assert.equal(statusBody.configured, false);
    const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
    assert.equal(tileRes.status, 503);
  }
});

test('status reports configured iff valid OAuth2 EE_SERVICE_ACCOUNT is present and never leaks key material', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();
  await start();

  const res = await client('/api/earth-engine/status');
  assert.equal(res.status, 200);
  const raw = await res.text();
  const body = JSON.parse(raw) as Record<string, unknown>;
  assert.equal(body.configured, true);
  assert.equal(body.status, 'configured');
  assert.equal(body.message, 'Google Earth Engine active on server');
  assert.ok(!raw.includes('BEGIN PRIVATE KEY'), 'status must never leak private key material');
  assert.ok(!raw.includes('gee-runner@capewise-gee-test'), 'status must never leak service account email');
});

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

test('catalog serves the four documented datasets with unchanged metadata', async () => {
  clearCredentials();
  await start();

  const res = await client('/api/earth-engine/catalog');
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    catalog: Array<{
      id: string;
      title: string;
      resolutionMeters: number;
      revisitDays?: number;
      bands?: string[];
      formula?: string;
      classes?: string[];
      metrics?: string[];
    }>;
  };
  assert.deepEqual(
    body.catalog.map((d) => d.id),
    ['sentinel2-ndvi', 'dynamic-world-landcover', 'srtm-elevation', 'landsat-annual'],
  );

  const [ndvi, dw, srtm, landsat] = body.catalog;
  assert.equal(ndvi.resolutionMeters, 10);
  assert.equal(ndvi.revisitDays, 5);
  assert.deepEqual(ndvi.bands, ['B4_Red', 'B8_NIR']);
  assert.equal(ndvi.formula, '(NIR - Red) / (NIR + Red)');

  assert.equal(dw.classes.length, 9);
  assert.ok(dw.classes.includes('flooded_vegetation'));

  assert.equal(srtm.resolutionMeters, 30);
  assert.deepEqual(srtm.metrics, ['elevation_m', 'slope_deg', 'aspect_deg']);

  assert.match(landsat.title, /2020-2025/);
  assert.deepEqual(landsat.metrics, ['annual_composite_timeseries']);
});

// ---------------------------------------------------------------------------
// OAuth2 Map Sessions, Caching, TTL Refresh & Retry
// ---------------------------------------------------------------------------

test('tiles fails closed with 503 and contacts no upstream without valid EE_SERVICE_ACCOUNT', async () => {
  clearCredentials();
  await start();
  const mock = stubGeeFetch();

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(res.status, 503);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.error, 'Google Earth Engine unconfigured on server');
  assert.equal(body.configured, false);
  assert.match(String(body.message), /EE_SERVICE_ACCOUNT/);
  assert.equal(mock.calls.length, 0, 'unconfigured server must make zero outbound requests');
});

test('tiles authenticates via OAuth2 Bearer token and caches projects.maps.create across supported layers and years', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();
  await start();
  const mock = stubGeeFetch({ tokenValue: 'secret-ee-oauth-tok' });

  // Request two tiles for each supported layer + a 4-digit Landsat year
  const layers = [
    'sentinel2-ndvi',
    'dynamic-world-landcover',
    'srtm-elevation',
    'landsat-annual',
    '2021',
  ];

  for (const layer of layers) {
    const r1 = await client(`/api/earth-engine/tiles/${layer}/12/2000/1300`);
    const r2 = await client(`/api/earth-engine/tiles/${layer}/12/2001/1300`);
    assert.equal(r1.status, 200, `first tile for ${layer} should succeed`);
    assert.equal(r2.status, 200, `second tile for ${layer} should succeed`);
  }

  // OAuth2 token should be minted once and reused across all requests
  assert.equal(mock.tokenCalls.length, 1, 'OAuth2 token should be cached');
  // projects.maps.create should be called once per distinct layer (5 total, not 10)
  assert.equal(mock.mapCreateCalls.length, 5, 'projects.maps.create should be called once per layer per cache window');
  assert.equal(mock.tileCalls.length, 10, 'each tile request fetches from the active map session');

  for (const call of [...mock.mapCreateCalls, ...mock.tileCalls]) {
    assert.equal(
      call.authorization,
      'Bearer secret-ee-oauth-tok-1',
      'all GEE REST v1 requests must carry Authorization: Bearer header',
    );
    assert.ok(!call.url.includes('key='), 'GEE REST v1 URLs must never include ?key=');
  }

  // Verify 2024 and landsat-annual share the same canonical cache entry
  const r2024 = await client('/api/earth-engine/tiles/2024/12/2002/1300');
  assert.equal(r2024.status, 200);
  assert.equal(mock.mapCreateCalls.length, 5, '2024 should reuse landsat-annual canonical session');
});

test('tiles refreshes map session when cache TTL expires', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();
  let currentTime = 1_700_000_000_000;
  await start({ now: () => currentTime, mapSessionTtlMs: 60_000 });
  const mock = stubGeeFetch();

  const r1 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(r1.status, 200);
  assert.equal(mock.mapCreateCalls.length, 1);
  assert.match(mock.tileCalls[0].url, /\/maps\/session-1\/tiles\/12\/1\/1$/);

  // Within TTL -> reuses session-1
  currentTime += 30_000;
  const r2 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/2');
  assert.equal(r2.status, 200);
  assert.equal(mock.mapCreateCalls.length, 1);
  assert.match(mock.tileCalls[1].url, /\/maps\/session-1\/tiles\/12\/1\/2$/);

  // Past TTL -> creates session-2
  currentTime += 31_000;
  const r3 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/3');
  assert.equal(r3.status, 200);
  assert.equal(mock.mapCreateCalls.length, 2);
  assert.match(mock.tileCalls[2].url, /\/maps\/session-2\/tiles\/12\/1\/3$/);
});

test('tiles automatically refreshes expired map session once on upstream 404 or 401 and caps retries', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();
  await start();

  // Case 1: 404 on first tile attempt -> refreshes map session and succeeds on retry
  {
    const mock = stubGeeFetch({ tileStatuses: [404, 200], tileBytes: [137, 80, 78, 71] });
    const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
    assert.equal(res.status, 200);
    assert.equal(mock.mapCreateCalls.length, 2, '404 must invalidate session and recreate once');
    assert.equal(mock.tileCalls.length, 2);
    assert.match(mock.tileCalls[0].url, /\/maps\/session-1\/tiles\//);
    assert.match(mock.tileCalls[1].url, /\/maps\/session-2\/tiles\//);
  }

  // Case 2: 401 on first tile attempt -> refreshes OAuth2 token + map session and succeeds on retry
  resetEarthEngineCachesForTests();
  {
    const mock = stubGeeFetch({ tileStatuses: [401, 200], tokenValue: 'tok' });
    const res = await client('/api/earth-engine/tiles/srtm-elevation/12/1/1');
    assert.equal(res.status, 200);
    assert.equal(mock.tokenCalls.length, 2, '401 must force OAuth2 token refresh');
    assert.equal(mock.mapCreateCalls.length, 2);
    assert.equal(mock.tileCalls[1].authorization, 'Bearer tok-2');
  }

  // Case 3: Persistent 404 must stop after 1 retry (2 total attempts) and never leak raw upstream body
  resetEarthEngineCachesForTests();
  {
    const mock = stubGeeFetch({
      tileStatuses: [404, 404, 200],
      rawErrorBody: 'SENSITIVE_UPSTREAM_GEE_STACK_TRACE',
    });
    const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
    assert.equal(res.status, 500);
    const raw = await res.text();
    assert.ok(!raw.includes('SENSITIVE_UPSTREAM_GEE_STACK_TRACE'), 'raw upstream body must never leak');
    assert.equal(mock.tileCalls.length, 2, 'must cap session refresh retries to 1');
  }
});

test('tiles returns the upstream bytes as image/png with a one-day cache', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();
  await start();
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  stubGeeFetch({ tileBytes: png });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400');
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], png, 'tile bytes must pass through unaltered');
});

test('tile handler falls back to layerId when the route binds that param name', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();

  const app = express();
  app.get('/api/earth-engine/tiles/:layerId/:z/:x/:y', createEarthEngineTileHandler());
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  try {
    const mock = stubGeeFetch();
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/earth-engine/tiles/dynamic-world-landcover/9/8/7`,
    );
    assert.equal(res.status, 200);
    assert.equal(mock.mapCreateCalls.length, 1);
    assert.match(mock.tileCalls[0].url, /\/maps\/session-1\/tiles\/9\/8\/7$/);
  } finally {
    srv.close();
  }
});

test('all three earth-engine routes stay public and demand no authentication', async () => {
  clearCredentials();
  await start();

  const paths = [
    '/api/earth-engine/status',
    '/api/earth-engine/catalog',
    '/api/earth-engine/tiles/sentinel2-ndvi/1/1/1',
  ];
  for (const p of paths) {
    const anon = await client(p);
    const withToken = await client(p, { headers: { Authorization: 'Bearer not-a-real-token' } });
    for (const res of [anon, withToken]) {
      assert.notEqual(res.status, 401, `${p} must stay public`);
      assert.notEqual(res.status, 403, `${p} must stay public`);
    }
  }
});

test('tiles rejects traversal, query injection, unsupported layers, and invalid coordinates with 400 and 0 outbound fetches', async () => {
  clearCredentials();
  await start();
  const mock = stubGeeFetch();

  const invalidPaths = [
    '/api/earth-engine/tiles/%2E%2E%2F%2E%2E%2Fcanary-proj%2Fmaps%2Fcanary/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi%3Fextra%3D1/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi%26extra%3D1/1/2/3',
    '/api/earth-engine/tiles/dynamic-world/1/2/3',
    '/api/earth-engine/tiles/unknown-layer/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi/25/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/-1/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/abc/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/1%26x%3D2/3',
  ];

  for (const p of invalidPaths) {
    const res = await client(p);
    assert.equal(res.status, 400, `expected HTTP 400 for ${p}`);
  }
  assert.equal(mock.calls.length, 0, 'malformed tile requests must never invoke outbound fetch');
});
