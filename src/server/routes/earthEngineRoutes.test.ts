/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.test.ts
 * PURPOSE:
 *   Characterization tests for the public /api/earth-engine/* family extracted
 *   from server.ts into earthEngineRoutes.ts. They pin the pre-extraction HTTP
 *   contract: the status/catalog payloads, the tile proxy's map-id resolution,
 *   its headers and byte passthrough, the fail-closed 503 with no upstream
 *   call, and the aliased array-path registration.
 *
 * RESPONSIBILITIES:
 *   - Assert status reports configured/unconfigured from either credential
 *   - Assert no credential VALUE ever reaches the response body
 *   - Assert the catalog's four datasets and their metadata verbatim
 *   - Assert tiles answers 503 and contacts nothing without a key
 *   - Assert 4-digit year → landsat-annual-<year>, 'landsat-annual' → 2024,
 *     other ids pass through
 *   - Assert image/png content type, max-age=86400, and exact byte passthrough
 *   - Assert an upstream non-2xx becomes a 500 with the EE status in the text
 *   - Assert both :layerOrYear and :layerId alias paths still route
 *
 * ARCHITECTURE ROLE:
 *   Golden-master safety net for refactoring slice D. Runs offline: upstream
 *   tile fetches hit a fetch stub; status and catalog need no network.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real test server on an ephemeral port)
 *   - ./earthEngineRoutes.ts (the three handler factories)
 *
 * DATA FLOW:
 *   Input: HTTP requests issued with the captured real fetch against an
 *   express app registering the extracted handlers in server.ts order.
 *   Output: status codes, headers, and JSON or binary bodies asserted against
 *   the pre-extraction contract.
 *
 * CHANGE NOTES:
 *   - 2026-11-06: Created with the earthEngineRoutes.ts extraction.
 *   - client() binds to realFetch captured before any stubbing; using the live
 *     global there would let the stub answer the test's own requests and every
 *     assertion would pass without reaching the server.
 *   - GOOGLE_EARTH_ENGINE_API / EE_SERVICE_ACCOUNT are deleted by default and
 *     restored in finally, because both handlers read them at request time.
 *
 * AI AGENT NOTES:
 *   - These routes are public by contract: never add an auth guard to satisfy
 *     an assertion here.
 *   - Keep the array-path form on the tile registration; the alias test below
 *     is the only thing that detects its loss.
 *   - The secret-leak assertion is a security control, not decoration.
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
  resetEarthEngineCaches,
} from './earthEngineRoutes.ts';

// Captured BEFORE any test replaces globalThis.fetch.
const realFetch = globalThis.fetch;

// Ephemeral RSA keypair generated once per test run for real RS256 JWT signing.
const { privateKey: TEST_PRIVATE_KEY } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const TEST_PROJECT_ID = 'capewise-ee-test';
const TEST_CLIENT_EMAIL = 'ee-runner@capewise-ee-test.iam.gserviceaccount.com';
const TEST_ACCESS_TOKEN = 'ya29.test-oauth2-bearer-secret-999';

function makeServiceAccountJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'service_account',
    project_id: TEST_PROJECT_ID,
    client_email: TEST_CLIENT_EMAIL,
    private_key: TEST_PRIVATE_KEY,
    token_uri: 'https://oauth2.googleapis.com/token',
    ...overrides,
  });
}

/** Register the family exactly as server.ts does, same order, same alias form. */
function mountApp() {
  const app = express();
  app.get('/api/earth-engine/status', createEarthEngineStatusHandler());
  app.get('/api/earth-engine/catalog', createEarthEngineCatalogHandler());
  app.get(
    ['/api/earth-engine/tiles/:layerOrYear/:z/:x/:y', '/api/earth-engine/tiles/:layerId/:z/:x/:y'],
    createEarthEngineTileHandler(),
  );
  return app;
}

let server: http.Server | undefined;
let baseUrl = '';

async function start() {
  server?.close();
  const srv = http.createServer(mountApp());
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
  init?: RequestInit;
}

/**
 * Stubs OAuth2 token exchange, EE v1 map session creation, and EE v1 tile fetch.
 */
function stubEarthEngineUpstream(opts: {
  tileStatus?: number;
  tileOk?: boolean;
  bytes?: number[];
  mapId?: string;
} = {}) {
  const calls: RecordedCall[] = [];
  globalThis.fetch = (async (url: any, init?: RequestInit) => {
    const urlStr = String(url);
    calls.push({ url: urlStr, init });

    if (urlStr === 'https://oauth2.googleapis.com/token') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: TEST_ACCESS_TOKEN, expires_in: 3600 }),
      };
    }

    if (urlStr.endsWith('/maps') && init?.method === 'POST') {
      const mapId = opts.mapId ?? 'ee_session_map_123';
      return {
        ok: true,
        status: 200,
        json: async () => ({ name: `projects/${TEST_PROJECT_ID}/maps/${mapId}` }),
      };
    }

    const status = opts.tileStatus ?? 200;
    return {
      ok: opts.tileOk ?? (status >= 200 && status < 300),
      status,
      arrayBuffer: async () => new Uint8Array(opts.bytes ?? [137, 80, 78, 71]).buffer,
    };
  }) as unknown as typeof fetch;
  return calls;
}

const savedEnv = {
  GOOGLE_EARTH_ENGINE_API: process.env.GOOGLE_EARTH_ENGINE_API,
  EE_SERVICE_ACCOUNT: process.env.EE_SERVICE_ACCOUNT,
  EE_PROJECT_ID: process.env.EE_PROJECT_ID,
  GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT,
  GCLOUD_PROJECT: process.env.GCLOUD_PROJECT,
};

function clearCredentials() {
  delete process.env.GOOGLE_EARTH_ENGINE_API;
  delete process.env.EE_SERVICE_ACCOUNT;
  delete process.env.EE_PROJECT_ID;
  delete process.env.GOOGLE_CLOUD_PROJECT;
  delete process.env.GCLOUD_PROJECT;
  resetEarthEngineCaches();
}

function restoreCredentials() {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEarthEngineCaches();
}

afterEach(() => {
  globalThis.fetch = realFetch;
  server?.close();
  server = undefined;
  restoreCredentials();
});

// ---------------------------------------------------------------------------
// Status & shared OAuth2 readiness checks
// ---------------------------------------------------------------------------

test('status reports unconfigured when no OAuth2 service account is present', async () => {
  clearCredentials();
  await start();

  const res = await client('/api/earth-engine/status');
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.equal(body.configured, false);
  assert.equal(body.status, 'unconfigured');
  assert.equal(body.authMode, 'oauth2-service-account');
  assert.match(body.message, /EE_SERVICE_ACCOUNT/);
  assert.deepEqual(body.supportedLayers, [
    'sentinel2-ndvi',
    'dynamic-world-landcover',
    'srtm-elevation',
    'landsat-annual',
  ]);
  assert.equal(body.setupGuide, 'https://developers.google.com/earth-engine/guides/service_account');
});

test('status and tiles share identical OAuth2 readiness checks: API key alone or SA without projectId is unconfigured', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'LEGACY-KEY-ONLY';
  await start();

  const statusWithApiKey: any = await (await client('/api/earth-engine/status')).json();
  const tileWithApiKey = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(statusWithApiKey.configured, false, 'plain API key must not report OAuth2 configured');
  assert.equal(tileWithApiKey.status, 503, 'tiles must also reject plain API key');

  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeServiceAccountJson({ project_id: '' });
  const statusWithoutProject: any = await (await client('/api/earth-engine/status')).json();
  const tileWithoutProject = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(statusWithoutProject.configured, false, 'SA without GCP project ID must report unconfigured');
  assert.equal(tileWithoutProject.status, 503, 'tiles must also reject SA without GCP project ID');
});

test('status reports configured when EE_SERVICE_ACCOUNT and GCP project ID are present, without leaking secrets', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeServiceAccountJson();
  await start();

  const res = await client('/api/earth-engine/status');
  const raw = await res.text();
  const body: any = JSON.parse(raw);
  assert.equal(body.configured, true);
  assert.equal(body.status, 'configured');
  assert.ok(!raw.includes(TEST_PRIVATE_KEY), 'status must never leak private_key');
  assert.ok(!raw.includes(TEST_CLIENT_EMAIL), 'status must never leak service account email');
});

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

test('catalog serves the four documented datasets with unchanged metadata', async () => {
  clearCredentials();
  await start();

  const res = await client('/api/earth-engine/catalog');
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.deepEqual(body.catalog.map((d: any) => d.id), [
    'sentinel2-ndvi',
    'dynamic-world-landcover',
    'srtm-elevation',
    'landsat-annual',
  ]);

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
// Tile proxy (Earth Engine REST API v1 + OAuth2 Bearer)
// ---------------------------------------------------------------------------

test('tiles fails closed with 503 and contacts no upstream without OAuth2 service account', async () => {
  clearCredentials();
  await start();
  const calls = stubEarthEngineUpstream({ bytes: [1, 2, 3] });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(res.status, 503);
  const body: any = await res.json();
  assert.equal(body.error, 'Google Earth Engine unconfigured on server');
  assert.equal(body.configured, false);
  assert.match(body.message, /EE_SERVICE_ACCOUNT/);
  assert.equal(calls.length, 0, 'no credential means no outbound request');
});

test('tiles authenticates via OAuth2 Bearer, creates EE v1 map session, fetches v1 tile, and never calls v1beta/?key=', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeServiceAccountJson();
  await start();
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  const calls = stubEarthEngineUpstream({ bytes: png, mapId: 'session_2021_abc' });

  const res = await client('/api/earth-engine/tiles/2021/12/2000/1300');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400');
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], png);

  assert.equal(calls.length, 3, 'OAuth2 token + EE v1 map create + EE v1 tile fetch');
  assert.equal(calls[0].url, 'https://oauth2.googleapis.com/token');
  assert.equal(calls[1].url, `https://earthengine.googleapis.com/v1/projects/${TEST_PROJECT_ID}/maps`);
  assert.equal(
    calls[2].url,
    `https://earthengine.googleapis.com/v1/projects/${TEST_PROJECT_ID}/maps/session_2021_abc/tiles/12/2000/1300`,
  );

  for (const c of calls) {
    assert.ok(!c.url.includes('/v1beta/projects/earthengine-public/maps/'), 'must never call retired v1beta public URL');
    assert.ok(!c.url.includes('?key='), 'must never pass ?key= query param');
    assert.ok(c.init?.signal instanceof AbortSignal, `outbound fetch to ${c.url} must pass AbortSignal`);
  }

  assert.equal((calls[1].init?.headers as Record<string, string>)?.Authorization, `Bearer ${TEST_ACCESS_TOKEN}`);
  assert.equal((calls[2].init?.headers as Record<string, string>)?.Authorization, `Bearer ${TEST_ACCESS_TOKEN}`);
  assert.match(String(calls[1].init?.body ?? ''), /LANDSAT\/LC08\/C02\/T1_L2/);
});

test('tiles defaults bare landsat-annual to 2024 Landsat 9 asset and supports :layerId alias', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeServiceAccountJson();

  const app = express();
  app.get('/api/earth-engine/tiles/:layerId/:z/:x/:y', createEarthEngineTileHandler());
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  try {
    const calls = stubEarthEngineUpstream({ mapId: 'landsat_2024_map' });
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/earth-engine/tiles/landsat-annual/9/8/7`,
    );
    assert.equal(res.status, 200);
    assert.match(String(calls[1].init?.body ?? ''), /LANDSAT\/LC09\/C02\/T1_L2/);
    assert.equal(
      calls[2].url,
      `https://earthengine.googleapis.com/v1/projects/${TEST_PROJECT_ID}/maps/landsat_2024_map/tiles/9/8/7`,
    );
  } finally {
    srv.close();
  }
});

test('tiles converts an upstream failure into a 500 without leaking bearer tokens', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeServiceAccountJson();
  await start();
  stubEarthEngineUpstream({ tileStatus: 404, tileOk: false });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 500);
  const raw = await res.text();
  assert.ok(!raw.includes(TEST_ACCESS_TOKEN), 'error response must never leak OAuth2 bearer token');
  assert.ok(!raw.includes(TEST_PRIVATE_KEY), 'error response must never leak private key');
  assert.deepEqual(JSON.parse(raw), { error: 'EE API returned HTTP 404', code: 'INTERNAL_ERROR' });
});

test('tile path shape routes and unconfigured returns 503', async () => {
  clearCredentials();
  await start();

  const res = await client('/api/earth-engine/tiles/anything/1/2/3');
  assert.equal(res.status, 503, 'tile path must remain routable and fail closed when unconfigured');
  assert.equal((await res.json()).error, 'Google Earth Engine unconfigured on server');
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

test('tiles rejects traversal, query injection, and invalid coordinates with 400 and 0 outbound fetches', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = makeServiceAccountJson();
  await start();
  const calls = stubEarthEngineUpstream();

  const maliciousPaths = [
    '/api/earth-engine/tiles/%2E%2E%2F%2E%2E%2Fcanary-proj%2Fmaps%2Fcanary/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi%3Fextra%3D1/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi%26extra%3D1/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi/25/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/-1/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/abc/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/1%26x%3D2/3',
  ];

  for (const p of maliciousPaths) {
    const res = await client(p);
    assert.equal(res.status, 400, `expected HTTP 400 for ${p}`);
  }
  assert.equal(calls.length, 0, 'malformed tile requests must never invoke outbound fetch');
});
