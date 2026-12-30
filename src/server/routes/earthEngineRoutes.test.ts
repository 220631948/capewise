/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP contract tests for the public /api/earth-engine/* family
 *   covering both Google Earth Engine REST v1 OAuth2 (`projects.maps.create`
 *   session caching, TTL expiry refresh, single-retry 401/404 recovery, secret
 *   hygiene) when EE_SERVICE_ACCOUNT is configured, and Open STAC & COG tile
 *   fallback when GEE credentials are not configured.
 *
 * RESPONSIBILITIES:
 *   - Assert /api/earth-engine/status and /api/earth-engine/tiles/* share
 *     identical readiness for both GEE OAuth2 and Open STAC fallback modes
 *   - Assert disabling Open STAC or configuring a non-allowlisted host fails
 *     closed with 503 and 0 outbound fetches (and never leaks raw env values)
 *   - Assert projects.maps.create is invoked once per cache window per layer/year
 *   - Assert TTL expiry and upstream 401/404 trigger session refresh (capped at 1 retry)
 *   - Assert open STAC URL generation, caching headers, and 502/503 error mapping
 *   - Assert catalog metadata, public route contract, :layerId alias fallback,
 *     strict 400 validation, and EarthEngineProvider path alignment
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for the /api/earth-engine/* tile proxy. Uses an
 *   ephemeral runtime-generated RSA keypair (no hardcoded secrets) and mocks
 *   only outbound global fetch.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto, node:http
 *   - express
 *   - ./earthEngineRoutes.ts, ../earthEngineService.ts
 *   - ../../services/geospatialProviders/EarthEngineProvider.ts
 *
 * DATA FLOW:
 *   Input:  HTTP GET requests against an ephemeral Express test server
 *   Output: Assertions on HTTP statuses, headers, JSON/PNG bodies, and
 *           recorded outbound OAuth2 + GEE REST v1 or Open STAC fetch calls
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Unified GEE REST v1 OAuth2 map session tests with Open STAC/COG
 *     fallback tests after merging master (#1712).
 *
 * AI AGENT NOTES:
 *   - Never commit static PEM private keys; always generate ephemeral RSA keys
 *     at runtime via crypto.generateKeyPairSync.
 *   - These routes are public by contract: never add an auth guard.
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import http from 'node:http';
import {
  OPEN_STAC_TILE_CACHE_CONTROL,
  createEarthEngineStatusHandler,
  createEarthEngineCatalogHandler,
  createEarthEngineTileHandler,
  type EarthEngineTileHandlerOptions,
} from './earthEngineRoutes.ts';
import { resetEarthEngineCachesForTests } from '../earthEngineService.ts';
import { EarthEngineProvider } from '../../services/geospatialProviders/EarthEngineProvider.ts';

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

/** Register the family exactly as server.ts does, same order, same alias form. */
function mountApp(options: EarthEngineTileHandlerOptions = {}) {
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

async function start(options: EarthEngineTileHandlerOptions = {}) {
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

/** Stub only what Open STAC handlers fetch; records URLs and replays canned replies. */
function stubHandlerFetch(
  reply: { ok?: boolean; status?: number; bytes?: number[]; throwError?: Error } = {},
) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (reply.throwError) {
      throw reply.throwError;
    }
    const status = reply.status ?? 200;
    return {
      ok: reply.ok ?? (status >= 200 && status < 300),
      status,
      arrayBuffer: async () => new Uint8Array(reply.bytes ?? [137, 80, 78, 71]).buffer,
    };
  }) as unknown as typeof fetch;
  return calls;
}

const savedEnv = {
  GOOGLE_EARTH_ENGINE_API: process.env.GOOGLE_EARTH_ENGINE_API,
  EE_SERVICE_ACCOUNT: process.env.EE_SERVICE_ACCOUNT,
  OPEN_STAC_TILE_PROVIDER_URL: process.env.OPEN_STAC_TILE_PROVIDER_URL,
  OPEN_STAC_TILES_DISABLED: process.env.OPEN_STAC_TILES_DISABLED,
};

function clearEnv() {
  delete process.env.GOOGLE_EARTH_ENGINE_API;
  delete process.env.EE_SERVICE_ACCOUNT;
  delete process.env.OPEN_STAC_TILE_PROVIDER_URL;
  delete process.env.OPEN_STAC_TILES_DISABLED;
  resetEarthEngineCachesForTests();
}

function restoreEnv() {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEarthEngineCachesForTests();
}

afterEach(() => {
  globalThis.fetch = realFetch;
  server?.close();
  server = undefined;
  restoreEnv();
});

// ---------------------------------------------------------------------------
// Unified Readiness (GEE OAuth2 Primary + Open STAC Fallback)
// ---------------------------------------------------------------------------

test('status and tiles are ready out of the box via Open STAC fallback without GEE credentials', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch({ bytes: [137, 80, 78, 71] });

  const statusRes = await client('/api/earth-engine/status');
  assert.equal(statusRes.status, 200);
  const statusBody = (await statusRes.json()) as {
    configured: boolean;
    status: string;
    provider: string;
    providerHost: string;
    supportedLayers: string[];
  };
  assert.equal(statusBody.configured, true);
  assert.equal(statusBody.status, 'configured');
  assert.equal(statusBody.provider, 'open-stac-cog');
  assert.equal(statusBody.providerHost, 'planetarycomputer.microsoft.com');
  assert.deepEqual(statusBody.supportedLayers, [
    'sentinel2-ndvi',
    'dynamic-world-landcover',
    'srtm-elevation',
    'landsat-annual',
  ]);

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(tileRes.status, 200);
  assert.equal(calls.length, 1);
});

test('status reports GEE configured when valid OAuth2 EE_SERVICE_ACCOUNT is present and never leaks key material', async () => {
  clearEnv();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();
  await start();

  const res = await client('/api/earth-engine/status');
  assert.equal(res.status, 200);
  const raw = await res.text();
  const body = JSON.parse(raw) as Record<string, unknown>;
  assert.equal(body.configured, true);
  assert.equal(body.status, 'configured');
  assert.equal(body.provider, 'google-earth-engine');
  assert.equal(body.message, 'Google Earth Engine active on server');
  assert.ok(!raw.includes('BEGIN PRIVATE KEY'), 'status must never leak private key material');
  assert.ok(!raw.includes('gee-runner@capewise-gee-test'), 'status must never leak service account email');
});

test('status and tiles both report disabled and make 0 outbound fetches when OPEN_STAC_TILES_DISABLED=true and GEE is unconfigured', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILES_DISABLED = 'true';
  await start();
  const calls = stubHandlerFetch();

  // 1. Neither GEE nor Open STAC active
  {
    const statusBody = (await (await client('/api/earth-engine/status')).json()) as {
      configured: boolean;
      status: string;
    };
    assert.equal(statusBody.configured, false);
    assert.equal(statusBody.status, 'disabled');

    const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
    assert.equal(tileRes.status, 503);
    assert.equal(tileRes.headers.get('cache-control'), 'no-store');
    const tileBody = (await tileRes.json()) as { configured: boolean; status: string };
    assert.equal(tileBody.configured, false);
    assert.equal(tileBody.status, 'disabled');
    assert.equal(calls.length, 0);
  }

  // 2. Legacy GOOGLE_EARTH_ENGINE_API alone or malformed EE_SERVICE_ACCOUNT must NOT report configured
  process.env.GOOGLE_EARTH_ENGINE_API = 'legacy-key';
  process.env.EE_SERVICE_ACCOUNT = 'service@project.iam.gserviceaccount.com';
  {
    const statusRaw = await (await client('/api/earth-engine/status')).text();
    assert.ok(!statusRaw.includes('legacy-key'));
    assert.ok(!statusRaw.includes('service@project.iam.gserviceaccount.com'));
    const statusBody = JSON.parse(statusRaw) as { configured: boolean };
    assert.equal(statusBody.configured, false);
    const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
    assert.equal(tileRes.status, 503);
    assert.equal(calls.length, 0);
  }
});

test('status and tiles fail closed when OPEN_STAC_TILE_PROVIDER_URL points to a non-allowlisted host', async () => {
  clearEnv();
  process.env.OPEN_STAC_TILE_PROVIDER_URL = 'https://evil-internal-host.local/secret-token-123';
  await start();
  const calls = stubHandlerFetch();

  const statusRaw = await (await client('/api/earth-engine/status')).text();
  assert.ok(!statusRaw.includes('secret-token-123'), 'status must never leak raw env values');
  const statusBody = JSON.parse(statusRaw) as { configured: boolean; status: string };
  assert.equal(statusBody.configured, false);
  assert.equal(statusBody.status, 'unconfigured');

  const tileRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(tileRes.status, 503);
  assert.equal(calls.length, 0, 'non-allowlisted provider URL must never be fetched');
});

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

test('catalog serves the four open STAC datasets with honest attribution', async () => {
  clearEnv();
  await start();

  const res = await client('/api/earth-engine/catalog');
  assert.equal(res.status, 200);
  const body = (await res.json()) as { catalog: Array<Record<string, unknown>> };
  assert.deepEqual(
    body.catalog.map((d) => d.id),
    ['sentinel2-ndvi', 'dynamic-world-landcover', 'srtm-elevation', 'landsat-annual'],
  );

  const [ndvi, lc, dem, landsat] = body.catalog;
  assert.equal(ndvi.collection, 'sentinel-2-l2a');
  assert.equal(lc.collection, 'esa-worldcover');
  assert.match(String(lc.title), /ESA WorldCover/);
  assert.equal(dem.collection, 'cop-dem-glo-30');
  assert.match(String(dem.title), /Copernicus DEM/);
  assert.equal(landsat.collection, 'landsat-c2-l2');
});

// ---------------------------------------------------------------------------
// GEE REST v1 OAuth2 Map Sessions, Caching, TTL Refresh & Retry
// ---------------------------------------------------------------------------

test('tiles authenticates via OAuth2 Bearer token and caches projects.maps.create across supported layers and years', async () => {
  clearEnv();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();
  await start();
  const mock = stubGeeFetch({ tokenValue: 'secret-ee-oauth-tok' });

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

  assert.equal(mock.tokenCalls.length, 1, 'OAuth2 token should be cached');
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

  const r2024 = await client('/api/earth-engine/tiles/2024/12/2002/1300');
  assert.equal(r2024.status, 200);
  assert.equal(mock.mapCreateCalls.length, 5, '2024 should reuse landsat-annual canonical session');
});

test('tiles refreshes map session when cache TTL expires', async () => {
  clearEnv();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();
  let currentTime = 1_700_000_000_000;
  await start({ now: () => currentTime, mapSessionTtlMs: 60_000 });
  const mock = stubGeeFetch();

  const r1 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(r1.status, 200);
  assert.equal(mock.mapCreateCalls.length, 1);
  assert.match(mock.tileCalls[0].url, /\/maps\/session-1\/tiles\/12\/1\/1$/);

  currentTime += 30_000;
  const r2 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/2');
  assert.equal(r2.status, 200);
  assert.equal(mock.mapCreateCalls.length, 1);
  assert.match(mock.tileCalls[1].url, /\/maps\/session-1\/tiles\/12\/1\/2$/);

  currentTime += 31_000;
  const r3 = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/3');
  assert.equal(r3.status, 200);
  assert.equal(mock.mapCreateCalls.length, 2);
  assert.match(mock.tileCalls[2].url, /\/maps\/session-2\/tiles\/12\/1\/3$/);
});

test('tiles automatically refreshes expired map session once on upstream 404 or 401 and caps retries', async () => {
  clearEnv();
  process.env.EE_SERVICE_ACCOUNT = makeValidServiceAccountJson();
  await start();

  {
    const mock = stubGeeFetch({ tileStatuses: [404, 200], tileBytes: [137, 80, 78, 71] });
    const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
    assert.equal(res.status, 200);
    assert.equal(mock.mapCreateCalls.length, 2, '404 must invalidate session and recreate once');
    assert.equal(mock.tileCalls.length, 2);
    assert.match(mock.tileCalls[0].url, /\/maps\/session-1\/tiles\//);
    assert.match(mock.tileCalls[1].url, /\/maps\/session-2\/tiles\//);
  }

  resetEarthEngineCachesForTests();
  {
    const mock = stubGeeFetch({ tileStatuses: [401, 200], tokenValue: 'tok' });
    const res = await client('/api/earth-engine/tiles/srtm-elevation/12/1/1');
    assert.equal(res.status, 200);
    assert.equal(mock.tokenCalls.length, 2, '401 must force OAuth2 token refresh');
    assert.equal(mock.mapCreateCalls.length, 2);
    assert.equal(mock.tileCalls[1].authorization, 'Bearer tok-2');
  }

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

// ---------------------------------------------------------------------------
// Open STAC/COG Tile Proxy Fallback
// ---------------------------------------------------------------------------

test('tiles builds open STAC mosaic URLs for all four layers and four-digit historical years when GEE is unconfigured', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch();

  const yearRes = await client('/api/earth-engine/tiles/2021/12/2000/1300');
  assert.equal(yearRes.status, 200);
  const yearUrl = new URL(calls[0].url);
  assert.equal(yearUrl.origin, 'https://planetarycomputer.microsoft.com');
  assert.equal(yearUrl.pathname, '/api/data/v1/mosaic/tiles/WebMercatorQuad/12/2000/1300@1x.png');
  assert.equal(yearUrl.searchParams.get('collection'), 'landsat-c2-l2');
  assert.equal(yearUrl.searchParams.get('datetime'), '2021-01-01T00:00:00Z/2021-12-31T23:59:59Z');
  assert.ok(calls[0].init?.signal, 'upstream fetch must pass an abort/timeout signal');

  await client('/api/earth-engine/tiles/landsat-annual/12/1/1');
  const annualUrl = new URL(calls[1].url);
  assert.equal(annualUrl.searchParams.get('collection'), 'landsat-c2-l2');
  assert.equal(annualUrl.searchParams.get('datetime'), '2024-01-01T00:00:00Z/2024-12-31T23:59:59Z');

  await client('/api/earth-engine/tiles/sentinel2-ndvi/14/3/4');
  const ndviUrl = new URL(calls[2].url);
  assert.equal(ndviUrl.searchParams.get('collection'), 'sentinel-2-l2a');
  assert.equal(ndviUrl.searchParams.get('expression'), '(B08-B04)/(B08+B04)');
  assert.deepEqual(ndviUrl.searchParams.getAll('assets'), ['B08', 'B04']);

  await client('/api/earth-engine/tiles/dynamic-world-landcover/11/100/200');
  const lcUrl = new URL(calls[3].url);
  assert.equal(lcUrl.searchParams.get('collection'), 'esa-worldcover');
  assert.deepEqual(lcUrl.searchParams.getAll('assets'), ['map']);

  await client('/api/earth-engine/tiles/srtm-elevation/10/50/60');
  const demUrl = new URL(calls[4].url);
  assert.equal(demUrl.searchParams.get('collection'), 'cop-dem-glo-30');
  assert.deepEqual(demUrl.searchParams.getAll('assets'), ['data']);
});

test('tiles returns the upstream bytes as image/png with caching headers', async () => {
  clearEnv();
  await start();
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  stubHandlerFetch({ bytes: png });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('cache-control'), OPEN_STAC_TILE_CACHE_CONTROL);
  assert.deepEqual(
    [...new Uint8Array(await res.arrayBuffer())],
    png,
    'tile bytes must pass through unaltered',
  );
});

test('tiles maps upstream Open STAC HTTP failures to 502/503 with no-store cache header', async () => {
  clearEnv();
  await start();

  stubHandlerFetch({ status: 404, ok: false });
  const notFoundRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(notFoundRes.status, 502);
  assert.equal(notFoundRes.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await notFoundRes.json(), {
    error: 'Open STAC tile provider returned HTTP 404',
    code: 'UPSTREAM_ERROR',
  });

  stubHandlerFetch({ status: 503, ok: false });
  const unavailableRes = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(unavailableRes.status, 503);
  assert.equal(unavailableRes.headers.get('cache-control'), 'no-store');
});

test('tiles returns 503 when upstream Open STAC tile renderer is unreachable or times out', async () => {
  clearEnv();
  await start();

  const timeoutErr = new Error('The operation timed out');
  timeoutErr.name = 'TimeoutError';
  stubHandlerFetch({ throwError: timeoutErr });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = (await res.json()) as { error: string; code: string };
  assert.equal(body.code, 'UPSTREAM_UNREACHABLE');
  assert.match(body.error, /timed out/i);
});

test('tile handler falls back to layerId when the route binds that param name', async () => {
  clearEnv();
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
  clearEnv();
  await start();
  stubHandlerFetch();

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

test('tiles fails closed with 400 and 0 outbound fetches on traversal, query injection, unknown layers, and invalid coords', async () => {
  clearEnv();
  await start();
  const calls = stubHandlerFetch();

  const invalidPaths = [
    '/api/earth-engine/tiles/%2E%2E%2F%2E%2E%2Fcanary-proj%2Fmaps%2Fcanary/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi%3Fextra%3D1/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi%26extra%3D1/1/2/3',
    '/api/earth-engine/tiles/unsupported-layer-id/1/2/3',
    '/api/earth-engine/tiles/1900/1/2/3',
    '/api/earth-engine/tiles/sentinel2-ndvi/25/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/-1/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/abc/1/1',
    '/api/earth-engine/tiles/sentinel2-ndvi/12/1%26x%3D2/3',
  ];

  for (const p of invalidPaths) {
    const res = await client(p);
    assert.equal(res.status, 400, `expected HTTP 400 for ${p}`);
  }
  assert.equal(calls.length, 0, 'malformed or unsupported tile requests must never invoke outbound fetch');
});

// ---------------------------------------------------------------------------
// EarthEngineProvider Path Alignment & Attribution
// ---------------------------------------------------------------------------

test('EarthEngineProvider.discoverLayers and getTileUrlTemplate return matching paths for every supported layer ID', async () => {
  globalThis.fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({ configured: true, status: 'configured', message: 'Open STAC active' }),
  })) as unknown as typeof fetch;

  const provider = new EarthEngineProvider();
  const layers = await provider.discoverLayers();
  assert.equal(layers.length, 4);

  for (const layer of layers) {
    const fromTemplate = provider.getTileUrlTemplate(layer.id);
    assert.ok(fromTemplate, `expected non-null tileUrlTemplate for ${layer.id}`);
    assert.equal(
      layer.tileUrlTemplate,
      fromTemplate,
      `discoverLayers tileUrlTemplate must match getTileUrlTemplate for ${layer.id}`,
    );
    assert.match(layer.metadata.attribution, /Open STAC/);
  }

  const landcover = layers.find((l) => l.id === 'dynamic-world-landcover');
  assert.ok(landcover);
  assert.equal(
    landcover.tileUrlTemplate,
    '/api/earth-engine/tiles/dynamic-world-landcover/{z}/{x}/{y}',
  );
  assert.match(landcover.title, /ESA WorldCover/);
});
