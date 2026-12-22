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
import express from 'express';
import http from 'node:http';
import {
  createEarthEngineStatusHandler,
  createEarthEngineCatalogHandler,
  createEarthEngineTileHandler,
} from './earthEngineRoutes.ts';

// Captured BEFORE any test replaces globalThis.fetch.
const realFetch = globalThis.fetch;

/** Register the family exactly as server.ts does, same order, same alias form. */
function mountApp() {
  const app = express();
  app.get('/api/earth-engine/status', createEarthEngineStatusHandler());
  app.get('/api/earth-engine/catalog', createEarthEngineCatalogHandler());
  app.get(
    ['/api/earth-engine/tiles/:layerOrYear/:z/:x/:y', '/api/earth-engine/tiles/:layerId/:z/:x/:y'],
    createEarthEngineTileHandler()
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

/** Stub only what the handlers fetch; records URLs and replays canned replies. */
function stubHandlerFetch(reply: { ok?: boolean; status?: number; bytes?: number[] } = {}) {
  const calls: string[] = [];
  globalThis.fetch = (async (url: any) => {
    calls.push(String(url));
    const status = reply.status ?? 200;
    return {
      ok: reply.ok ?? (status >= 200 && status < 300),
      status,
      arrayBuffer: async () => new Uint8Array(reply.bytes ?? [137, 80, 78, 71]).buffer,
    };
  }) as unknown as typeof fetch;
  return calls;
}

const savedApiKey = process.env.GOOGLE_EARTH_ENGINE_API;
const savedSaKey = process.env.EE_SERVICE_ACCOUNT;

function clearCredentials() {
  delete process.env.GOOGLE_EARTH_ENGINE_API;
  delete process.env.EE_SERVICE_ACCOUNT;
}

function restoreCredentials() {
  if (savedApiKey === undefined) delete process.env.GOOGLE_EARTH_ENGINE_API;
  else process.env.GOOGLE_EARTH_ENGINE_API = savedApiKey;
  if (savedSaKey === undefined) delete process.env.EE_SERVICE_ACCOUNT;
  else process.env.EE_SERVICE_ACCOUNT = savedSaKey;
}

afterEach(() => {
  globalThis.fetch = realFetch;
  server?.close();
  server = undefined;
  restoreCredentials();
});

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

test('status reports unconfigured when neither credential is present', async () => {
  clearCredentials();
  await start();

  const res = await client('/api/earth-engine/status');
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.equal(body.configured, false);
  assert.equal(body.status, 'unconfigured');
  assert.match(body.message, /GOOGLE_EARTH_ENGINE_API or EE_SERVICE_ACCOUNT/);
  assert.deepEqual(body.supportedLayers, [
    'sentinel2-ndvi',
    'dynamic-world-landcover',
    'srtm-elevation',
    'landsat-annual',
  ]);
  assert.equal(
    body.setupGuide,
    'https://developers.google.com/earth-engine/guides/service_account'
  );
});

test('status reports configured on the API key alone', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'EE-API-SECRET-abcdef123456';
  await start();

  const res = await client('/api/earth-engine/status');
  const body: any = await res.json();
  assert.equal(body.configured, true);
  assert.equal(body.status, 'configured');
  assert.equal(body.message, 'Google Earth Engine active on server');
});

test('status reports configured on the service account alone', async () => {
  clearCredentials();
  process.env.EE_SERVICE_ACCOUNT = 'service@project.iam.gserviceaccount.com';
  await start();

  const body: any = await (await client('/api/earth-engine/status')).json();
  assert.equal(body.configured, true);
  assert.equal(body.status, 'configured');
});

test('status never leaks the credential value it inspected', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'EE-API-SECRET-abcdef123456';
  await start();

  const raw = await (await client('/api/earth-engine/status')).text();
  assert.ok(
    !raw.includes('EE-API-SECRET-abcdef123456'),
    'the status handler must report presence, never the key itself'
  );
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
  assert.deepEqual(
    body.catalog.map((d: any) => d.id),
    ['sentinel2-ndvi', 'dynamic-world-landcover', 'srtm-elevation', 'landsat-annual']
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
// Tile proxy
// ---------------------------------------------------------------------------

test('tiles fails closed with 503 and contacts no upstream without a key', async () => {
  clearCredentials();
  await start();
  const calls = stubHandlerFetch({ bytes: [1, 2, 3] });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/2000/1300');
  assert.equal(res.status, 503);
  const body: any = await res.json();
  assert.equal(body.error, 'Google Earth Engine unconfigured on server');
  assert.equal(body.configured, false);
  assert.match(body.message, /GOOGLE_EARTH_ENGINE_API/);
  assert.equal(calls.length, 0, 'no credential means no outbound request');
});

test('tiles resolves a four-digit year to the landsat annual map id', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'TEST-EE-KEY';
  await start();
  const calls = stubHandlerFetch({ bytes: [137, 80, 78, 71, 13, 10] });

  const res = await client('/api/earth-engine/tiles/2021/12/2000/1300');
  assert.equal(res.status, 200);
  assert.equal(
    calls[0],
    'https://earthengine.googleapis.com/v1beta/projects/earthengine-public/maps/landsat-annual-2021/tiles/12/2000/1300?key=TEST-EE-KEY'
  );
});

test('tiles defaults the bare landsat-annual id to the 2024 composite', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'TEST-EE-KEY';
  await start();
  const calls = stubHandlerFetch();

  await client('/api/earth-engine/tiles/landsat-annual/12/1/1');
  assert.match(calls[0], /\/maps\/landsat-annual-2024\/tiles\//);
});

test('tiles passes a non-year layer id through unchanged', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'TEST-EE-KEY';
  await start();
  const calls = stubHandlerFetch();

  await client('/api/earth-engine/tiles/sentinel2-ndvi/14/3/4');
  assert.match(calls[0], /\/maps\/sentinel2-ndvi\/tiles\/14\/3\/4\?key=TEST-EE-KEY$/);
});

test('tiles returns the upstream bytes as image/png with a one-day cache', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'TEST-EE-KEY';
  await start();
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  stubHandlerFetch({ bytes: png });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400');
  assert.deepEqual(
    [...new Uint8Array(await res.arrayBuffer())],
    png,
    'tile bytes must pass through unaltered'
  );
});

test('tiles converts an upstream failure into a 500 naming the EE status', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'TEST-EE-KEY';
  await start();
  stubHandlerFetch({ status: 404, ok: false });

  const res = await client('/api/earth-engine/tiles/sentinel2-ndvi/12/1/1');
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'EE API returned HTTP 404', code: 'INTERNAL_ERROR' });
});

test('tile path shape routes and the layer param is extracted', async () => {
  clearCredentials();
  await start();

  // NOTE: this does NOT prove the :layerId alias is load-bearing. The two
  // registered patterns differ only in the param NAME, so they are structurally
  // equivalent and Express matches the first either way — dropping the alias
  // has no observable effect at all (verified by a positive control: a
  // single-pattern app answers the same request identically). The assertion
  // here is that the five-segment tile path still routes after extraction.
  const res = await client('/api/earth-engine/tiles/anything/1/2/3');
  assert.equal(res.status, 503, 'tile path must remain routable');
  assert.equal((await res.json()).error, 'Google Earth Engine unconfigured on server');
});

test('tile handler falls back to layerId when the route binds that param name', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'TEST-EE-KEY';

  // Separate app binding ONLY :layerId, to exercise the
  // `req.params.layerOrYear || req.params.layerId` fallback the handler uses.
  const app = express();
  app.get('/api/earth-engine/tiles/:layerId/:z/:x/:y', createEarthEngineTileHandler());
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  try {
    const calls = stubHandlerFetch();
    const res = await realFetch(
      `http://127.0.0.1:${(srv.address() as { port: number }).port}/api/earth-engine/tiles/sentinel2-ndvi/9/8/7`
    );
    assert.equal(res.status, 200);
    assert.match(
      calls[0],
      /\/maps\/sentinel2-ndvi\/tiles\/9\/8\/7\?key=TEST-EE-KEY$/,
      'layerId must resolve like layerOrYear'
    );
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

test('tiles rejects traversal, query injection, and invalid coordinates with 400 and 0 outbound fetches', async () => {
  clearCredentials();
  process.env.GOOGLE_EARTH_ENGINE_API = 'TEST-EE-KEY';
  await start();
  const calls = stubHandlerFetch();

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
