/**
 * ============================================================
 * FILE: src/server/routes/contextRoutes.test.ts
 * PURPOSE:
 *   Characterization tests for the public /api/context/* family extracted from
 *   server.ts into contextRoutes.ts. They pin the HTTP contract the extraction
 *   must preserve: route paths and methods, EPSG:4326 validation order,
 *   Null-Island rejection, exact error strings, cache/provenance headers,
 *   provider passthrough shapes, and the [longitude, latitude] call order.
 *
 * RESPONSIBILITIES:
 *   - Assert all six registrations answer (no 404) and stay unauthenticated
 *   - Assert bounds/Null-Island 400 bodies verbatim for weather, air-quality,
 *     earth-observation GET and POST
 *   - Assert weather/air-quality/fires/seismic success shapes and cache headers
 *   - Assert FIRMS CSV parsing emits Point coordinates as [lon, lat]
 *   - Assert the USGS envelope filter keeps Southern Africa and drops the rest
 *   - Assert the STAC provider is called as getParcelObservation(lon, lat)
 *   - Assert provider Spatial*Failure throws map to 400, any other error to 500
 *
 * ARCHITECTURE ROLE:
 *   Golden-master safety net for refactoring slice C. Runs offline: upstream
 *   calls made by the handlers hit a fetch stub, and the STAC provider is
 *   injected as a stub rather than the real singleton.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express + node:http (real test server over an ephemeral port)
 *   - ./contextRoutes.ts (the six handler factories)
 *
 * DATA FLOW:
 *   Input: HTTP requests issued with the captured real fetch against an express
 *   app registering the extracted handlers in server.ts order.
 *   Output: status codes, headers, and JSON bodies asserted against the
 *   pre-extraction contract.
 *
 * CHANGE NOTES:
 *   - 2026-11-06: Created with the contextRoutes.ts extraction.
 *   - client() below deliberately uses realFetch, captured before any stubbing.
 *     Using the live global there would let the stub answer the test's own
 *     requests and every assertion would pass without reaching the server.
 *   - FIRMS_MAP_KEY and OPENAQ_API_KEY are forced unset unless a test needs
 *     them, because their presence changes which upstreams a handler contacts.
 *   - 2026-12-29: Added GET/POST 503 unavailability tests for null, undefined,
 *     and UNAVAILABLE GovernedResponse payloads plus a server.ts wiring
 *     regression test asserting contextRouteDeps binds stacSentinelProvider.
 *
 * AI AGENT NOTES:
 *   - These routes are public by contract: never add an auth guard to satisfy a
 *     failing assertion here — fix the handler instead.
 *   - Error strings are contract-bearing (SpatialThresholdFailure /
 *     SpatialBoundaryFailure prefixes). Do not reword them in the handlers.
 *   - If client() is ever switched to globalThis.fetch, these tests go green
 *     vacuously. Keep the realFetch binding.
 * ============================================================
 */

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import http from 'node:http';
import {
  createWeatherHandler,
  createAirQualityHandler,
  createFiresHandler,
  createSeismicHandler,
  createEarthObservationGetHandler,
  createEarthObservationPostHandler,
  classifyContextErrorReason,
  roundSpatialGridKey,
  SpatialTtlCache,
  type ContextCacheOptions,
  type StacObservationProvider,
} from './contextRoutes.ts';

// Captured BEFORE any test replaces globalThis.fetch. All client requests in
// this file must go through realFetch, never through the global.
const realFetch = globalThis.fetch;

/** Mount exactly the way server.ts does, in the same order. */
function mountApp(deps: StacObservationProvider) {
  const app = express();
  app.use(express.json());
  app.get('/api/context/weather', createWeatherHandler());
  app.get('/api/context/air-quality', createAirQualityHandler());
  app.get('/api/context/fires', createFiresHandler());
  app.get('/api/context/seismic', createSeismicHandler());
  app.get('/api/context/earth-observation', createEarthObservationGetHandler({ stacProvider: deps }));
  app.post('/api/context/earth-observation', createEarthObservationPostHandler({ stacProvider: deps }));
  return app;
}

let server: http.Server | undefined;
let baseUrl = '';

async function start(deps: StacObservationProvider) {
  server?.close();
  const srv = http.createServer(mountApp(deps));
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

function client(path: string, init?: RequestInit) {
  return realFetch(`${baseUrl}${path}`, init);
}

function jsonClient(path: string, body: unknown) {
  return realFetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  globalThis.fetch = realFetch;
  server?.close();
  server = undefined;
});

/**
 * Replace only what the handlers see. Records the URLs they request so the
 * upstream query contracts stay under test, and replays canned responses.
 */
function stubHandlerFetch(responses: Array<{ ok?: boolean; status?: number; json?: unknown; text?: string }>) {
  const calls: string[] = [];
  let i = 0;
  globalThis.fetch = (async (url: any) => {
    calls.push(String(url));
    const r = responses[Math.min(i, responses.length - 1)];
    i += 1;
    const status = r.status ?? 200;
    return {
      ok: r.ok ?? (status >= 200 && status < 300),
      status,
      json: async () => r.json,
      text: async () => r.text ?? '',
    };
  }) as unknown as typeof fetch;
  return calls;
}

const unusedProvider: StacObservationProvider = {
  getParcelObservation: async () => {
    throw new Error('stub provider must not be reached by this test');
  },
};

// ---------------------------------------------------------------------------
// Route presence + public (unauthenticated) posture
// ---------------------------------------------------------------------------

test('all six context routes are mounted and none demands authentication', async () => {
  await start(unusedProvider);
  stubHandlerFetch([{ status: 500, json: { error: 'upstream down' } }]);

  const w = await client('/api/context/weather?lat=abc&lon=abc');
  const a = await client('/api/context/air-quality?lat=abc&lon=abc');
  const s = await client('/api/context/seismic');
  const eg = await client('/api/context/earth-observation?lat=abc&lon=abc');
  const ep = await jsonClient('/api/context/earth-observation', { coordinates: 'nope' });
  const f = await client('/api/context/fires');

  const labeled: Array<[string, number]> = [
    ['GET /api/context/weather', w.status],
    ['GET /api/context/air-quality', a.status],
    ['GET /api/context/seismic', s.status],
    ['GET /api/context/earth-observation', eg.status],
    ['POST /api/context/earth-observation', ep.status],
    ['GET /api/context/fires', f.status],
  ];

  for (const [label, status] of labeled) {
    assert.notEqual(status, 404, `${label} must remain mounted`);
    assert.notEqual(status, 401, `${label} must stay public`);
    assert.notEqual(status, 403, `${label} must stay public`);
  }

  // A bogus Authorization header must not change anything either.
  const withToken = await client('/api/context/weather?lat=abc&lon=abc', {
    headers: { Authorization: 'Bearer not-a-real-token' },
  });
  assert.equal(withToken.status, 400, 'an invalid token must not gate a public route');
});

// ---------------------------------------------------------------------------
// EPSG:4326 bounds + Null-Island validation (exact contract strings)
// ---------------------------------------------------------------------------

test('weather rejects missing, non-numeric and out-of-range coordinates', async () => {
  await start(unusedProvider);
  const cases = ['lat=abc&lon=abc', 'lat=&lon=', 'lat=91&lon=18', 'lat=-33.9&lon=181', 'lat=-91&lon=18'];
  for (const q of cases) {
    const res = await client(`/api/context/weather?${q}`);
    assert.equal(res.status, 400, `expected 400 for ${q}`);
    assert.deepEqual(await res.json(), { error: 'Missing or invalid geographic lat/lon parameters' });
  }
});

test('weather rejects Null Island with the SpatialThresholdFailure contract', async () => {
  await start(unusedProvider);
  const res = await client('/api/context/weather?lat=0&lon=0');
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), {
    error: 'SpatialThresholdFailure: Null-Island coordinates rejected',
  });
});

test('air-quality keeps its distinct bounds message and Null-Island rejection', async () => {
  await start(unusedProvider);
  const bad = await client('/api/context/air-quality?lat=abc&lon=abc');
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), {
    error: 'Missing or invalid geographic lat/lon parameters. Expected EPSG:4326.',
  });

  const nullIsland = await client('/api/context/air-quality?lat=0.0005&lon=0.0005');
  assert.equal(nullIsland.status, 400);
  assert.deepEqual(await nullIsland.json(), {
    error: 'SpatialThresholdFailure: Null-Island coordinates rejected',
  });
});

// ---------------------------------------------------------------------------
// Weather success contract
// ---------------------------------------------------------------------------

test('weather passes the provider payload through with a 5-minute public cache', async () => {
  await start(unusedProvider);
  const payload = { current: { temperature_2m: 21.4, weather_code: 1 } };
  const calls = stubHandlerFetch([{ json: payload }]);

  const res = await client('/api/context/weather?lat=-33.92&lon=18.42');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), payload);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
  assert.match(res.headers.get('content-type') ?? '', /^application\/json/);

  assert.match(calls[0], /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=-33\.9200&longitude=18\.4200/);
  assert.match(calls[0], /timezone=Africa%2FJohannesburg$/);
});

test('weather surfaces an upstream HTTP status instead of inventing data', async () => {
  await start(unusedProvider);
  stubHandlerFetch([{ status: 503, json: { error: 'upstream' } }]);
  const res = await client('/api/context/weather?lat=-33.92&lon=18.42');
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: 'Open-Meteo returned HTTP 503' });
});

// ---------------------------------------------------------------------------
// Air-quality evidence model
// ---------------------------------------------------------------------------

test('air-quality answers modelled tier-1 evidence with [lon, lat] center and no OpenAQ key', async () => {
  delete process.env.OPENAQ_API_KEY;
  await start(unusedProvider);
  stubHandlerFetch([{
    json: {
      current: {
        time: '2026-11-06T06:00', us_aqi: 41, pm2_5: 8.2, pm10: 12.1,
        nitrogen_dioxide: 5.0, ozone: 60.4, sulphur_dioxide: 1.1, carbon_monoxide: 220,
      },
    },
  }]);

  const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300');

  const body: any = await res.json();
  assert.equal(body.status, 'available');
  assert.deepEqual(body.center, [18.42, -33.92], 'center must be EPSG:4326 [longitude, latitude]');
  assert.equal(body.measured, null, 'no OpenAQ key means no measured station');
  assert.equal(body.current.dominantPollutant, 'carbon_monoxide', 'dominant is the highest finite value');
  assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });
  assert.deepEqual(body.warnings, []);
  assert.match(body.current.attribution, /Not a CoCT station reading/);
});

test('air-quality warns when the modelled upstream fails and degrades to unavailable', async () => {
  delete process.env.OPENAQ_API_KEY;
  await start(unusedProvider);
  stubHandlerFetch([{ status: 500, json: { error: 'boom' } }]);

  const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.equal(body.status, 'unavailable');
  assert.equal(body.current, null);
  assert.deepEqual(body.warnings, ['Open-Meteo: Open-Meteo air-quality returned HTTP 500']);
});

test('air-quality swallows an upstream throw into a warning and still answers 200 unavailable', async () => {
  delete process.env.OPENAQ_API_KEY;
  await start(unusedProvider);
  globalThis.fetch = (async () => {
    throw new Error('network blown');
  }) as unknown as typeof fetch;

  // The Open-Meteo call sits in its own try/catch inside the handler, so a
  // transport throw becomes openMeteoError, not the outer 503. That is the
  // pre-existing behaviour this extraction preserves verbatim: the outer
  // 503/reason:'timeout' branch is NOT reachable from a fetch throw.
  const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
  assert.equal(res.status, 200);
  const body: any = await res.json();
  assert.equal(body.status, 'unavailable');
  assert.equal(body.current, null);
  assert.deepEqual(body.warnings, ['Open-Meteo: network blown']);
});

// ---------------------------------------------------------------------------
// OpenAQ measured-station merge (requires OPENAQ_API_KEY)
// ---------------------------------------------------------------------------

const STATION_ISO = (offsetMs: number) => new Date(Date.now() - offsetMs).toISOString();

/** Canned triple: Open-Meteo modelled, OpenAQ v3 location lookup, OpenAQ v3 latest. */
function stubAirQualityUpstream(opts: {
  stationLat: number;
  stationLon: number;
  ageMs: number;
  sensors?: Array<{ id: number | string; parameter: { name: string; units?: string } }>;
  latestResults?: unknown[];
}) {
  const iso = STATION_ISO(opts.ageMs);
  const sensors = opts.sensors ?? [
    { id: 3916, parameter: { name: 'pm25', units: 'µg/m³' } },
    { id: 3917, parameter: { name: 'no2', units: 'µg/m³' } },
  ];
  const latestResults = opts.latestResults ?? [
    { sensorsId: 3916, value: 11.3, datetime: { utc: iso } },
    { sensorsId: 3917, value: 14.0, datetime: { utc: iso } },
  ];
  return stubHandlerFetch([
    {
      json: {
        current: {
          time: '2026-11-06T06:00', us_aqi: 41, pm2_5: 8.2, pm10: 12.1,
          nitrogen_dioxide: 5.0, ozone: 60.4, sulphur_dioxide: 1.1, carbon_monoxide: 220,
        },
      },
    },
    {
      json: {
        results: [{
          id: 2178,
          name: 'Cape Town Station',
          coordinates: { latitude: opts.stationLat, longitude: opts.stationLon },
          sensors,
          datetimeLast: { utc: iso },
        }],
      },
    },
    {
      json: {
        results: latestResults,
      },
    },
  ]);
}

test('air-quality merges a fresh OpenAQ station within 10km and promotes the badge to measured', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    const calls = stubAirQualityUpstream({ stationLat: -33.92, stationLon: 18.42, ageMs: 60 * 60 * 1000 });

    const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(res.status, 200);
    const body: any = await res.json();

    assert.equal(body.status, 'available');
    assert.equal(body.measured.stationId, 2178);
    assert.equal(body.measured.stationName, 'Cape Town Station');
    assert.equal(body.measured.distanceKm, 0);
    assert.deepEqual(
      body.measured.coordinates, [18.42, -33.92],
      'station coordinates must be emitted as EPSG:4326 [longitude, latitude]',
    );
    assert.deepEqual(body.measured.parameters.pm25, 11.3);
    assert.deepEqual(body.measured.parameters.no2, 14.0);
    assert.equal(body.measured.parameters.o3, undefined, 'only returned parameters are mapped');
    assert.equal(body.measured.unit, 'µg/m³');
    assert.equal(body.measured.role, 'measured');
    assert.equal(body.measured.attribution, 'OpenAQ measured station');
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'measured', source: 'open-aq-measured' });
    // Modelled base is still returned alongside the measured station.
    assert.equal(body.current.role, 'current');
    assert.equal(body.current.usAqi, 41);

    assert.equal(calls.length, 3, 'modelled + location + latest = three upstream calls');
    assert.match(calls[1], /^https:\/\/api\.openaq\.org\/v3\/locations\?coordinates=-33\.92,18\.42&radius=10000/);
    assert.match(calls[2], /^https:\/\/api\.openaq\.org\/v3\/locations\/2178\/latest$/);
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('air-quality keeps open-data badge when OpenAQ v3 returns zero mappable pollutant readings or legacy v2 shape', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);

    // 1. Unmapped sensorsId -> zero finite pollutant readings
    stubAirQualityUpstream({
      stationLat: -33.92,
      stationLon: 18.42,
      ageMs: 60 * 60 * 1000,
      latestResults: [
        { datetime: { utc: STATION_ISO(60 * 60 * 1000) }, value: 99, sensorsId: 999999, locationsId: 2178 },
      ],
    });
    const unmappedRes = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(unmappedRes.status, 200);
    const unmappedBody: any = await unmappedRes.json();
    assert.equal(unmappedBody.measured, null, 'unmapped sensorsId must not emit measured station');
    assert.deepEqual(unmappedBody.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });

    // 2. Removed OpenAQ v2 nested measurements[] shape -> rejected by Zod schema
    stubAirQualityUpstream({
      stationLat: -33.92,
      stationLon: 18.42,
      ageMs: 60 * 60 * 1000,
      latestResults: [
        {
          datetime: { utc: STATION_ISO(60 * 60 * 1000) },
          measurements: [{ parameter: 'pm25', value: 11.3 }],
        },
      ],
    });
    const legacyRes = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(legacyRes.status, 200);
    const legacyBody: any = await legacyRes.json();
    assert.equal(legacyBody.measured, null, 'legacy v2 nested measurements must be rejected');
    assert.deepEqual(legacyBody.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('air-quality drops an OpenAQ station beyond the 10km merge radius', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    // 0.13 deg lat offset -> ~14.4 km by the handler's rough 111 km/deg rule.
    stubAirQualityUpstream({ stationLat: -34.05, stationLon: 18.42, ageMs: 60 * 60 * 1000 });

    const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    const body: any = await res.json();
    assert.equal(body.measured, null, 'a station past 10km must not be merged');
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });
    assert.equal(body.current.role, 'current', 'modelled data still answers');
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('air-quality drops a stale OpenAQ station past the 24h freshness cut-off', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    stubAirQualityUpstream({ stationLat: -33.92, stationLon: 18.42, ageMs: 25 * 60 * 60 * 1000 });

    const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    const body: any = await res.json();
    assert.equal(body.measured, null, 'a station older than 24h must not be merged');
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('air-quality maps all seven OpenAQ v3 pollutants via sensorsId and computes Haversine distance', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    const iso = STATION_ISO(30 * 60 * 1000);
    // 0.10 deg longitude offset at -33.92 lat is ~9.23 km via Haversine (<= 10 km),
    // whereas naive degree scaling (0.10 * 111 = 11.1 km) would wrongly drop it.
    stubAirQualityUpstream({
      stationLat: -33.92,
      stationLon: 18.52,
      ageMs: 30 * 60 * 1000,
      sensors: [
        { id: 1, parameter: { name: 'pm25' } },
        { id: 2, parameter: { name: 'pm10' } },
        { id: 3, parameter: { name: 'no2' } },
        { id: 4, parameter: { name: 'o3' } },
        { id: 5, parameter: { name: 'so2' } },
        { id: 6, parameter: { name: 'co' } },
        { id: 7, parameter: { name: 'bc' } },
        { id: 8, parameter: { name: 'temperature' } },
      ],
      latestResults: [
        { sensorsId: 1, value: 9.5, datetime: { utc: iso } },
        { sensorsId: 2, value: 18.2, datetime: { utc: iso } },
        { sensorsId: 3, value: 12.1, datetime: { utc: iso } },
        { sensorsId: 4, value: 44.0, datetime: { utc: iso } },
        { sensorsId: 5, value: 3.4, datetime: { utc: iso } },
        { sensorsId: 6, value: 180.5, datetime: { utc: iso } },
        { sensorsId: 7, value: 0.8, datetime: { utc: iso } },
        { sensorsId: 8, value: 22.0, datetime: { utc: iso } },
      ],
    });

    const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      measured: { distanceKm: number; parameters: Record<string, number | undefined> } | null;
      evidenceBadge: { tier: number; label: string; source: string };
    };

    assert.ok(body.measured, 'station ~9.23 km away via Haversine must be merged');
    assert.ok(
      body.measured.distanceKm > 9.0 && body.measured.distanceKm < 9.5,
      `expected Haversine distance ~9.23 km, got ${body.measured.distanceKm}`,
    );
    assert.deepEqual(body.measured.parameters, {
      pm25: 9.5,
      pm10: 18.2,
      no2: 12.1,
      o3: 44.0,
      so2: 3.4,
      co: 180.5,
      bc: 0.8,
    });
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'measured', source: 'open-aq-measured' });
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('air-quality keeps measured null and open-data badge when OpenAQ returns no finite pollutant values', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    const iso = STATION_ISO(30 * 60 * 1000);
    stubAirQualityUpstream({
      stationLat: -33.92,
      stationLon: 18.42,
      ageMs: 30 * 60 * 1000,
      sensors: [
        { id: 3916, parameter: { name: 'pm25' } },
        { id: 9999, parameter: { name: 'temperature' } },
      ],
      latestResults: [
        { sensorsId: 3916, value: null, datetime: { utc: iso } },
        { sensorsId: 9999, value: 21.5, datetime: { utc: iso } },
        { sensorsId: 7777, value: 15.0, datetime: { utc: iso } },
      ],
    });

    const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      status: string;
      measured: unknown;
      evidenceBadge: { tier: number; label: string; source: string };
      current: { usAqi: number };
    };

    assert.equal(body.status, 'available');
    assert.equal(body.measured, null, 'empty/non-finite pollutant readings must not create measured object');
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });
    assert.equal(body.current.usAqi, 41, 'modelled Open-Meteo fallback remains available');
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('air-quality rejects v2-style nested measurements payload via Zod and falls back to modelled data', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    const iso = STATION_ISO(30 * 60 * 1000);
    stubHandlerFetch([
      {
        json: {
          current: {
            time: '2026-11-06T06:00', us_aqi: 41, pm2_5: 8.2, pm10: 12.1,
            nitrogen_dioxide: 5.0, ozone: 60.4, sulphur_dioxide: 1.1, carbon_monoxide: 220,
          },
        },
      },
      {
        json: {
          results: [{
            id: 'loc-1',
            name: 'Cape Town Station',
            coordinates: { latitude: -33.92, longitude: 18.42 },
            sensors: [{ id: 3916, parameter: { name: 'pm25' } }],
            datetimeLast: { utc: iso },
          }],
        },
      },
      {
        json: {
          results: [{
            datetime: { utc: iso },
            measurements: [{ parameter: 'pm25', value: 11.3 }],
          }],
        },
      },
    ]);

    const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      measured: unknown;
      evidenceBadge: { tier: number; label: string; source: string };
      current: { usAqi: number };
    };

    assert.equal(body.measured, null, 'v2 nested measurements payload must not pass v3 Zod validation');
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });
    assert.equal(body.current.usAqi, 41);
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('air-quality still answers modelled data when the OpenAQ lookup itself fails', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    let n = 0;
    globalThis.fetch = (async (url: any) => {
      n += 1;
      if (n === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current: { time: '2026-11-06T06:00', us_aqi: 41, pm2_5: 8.2, pm10: 12.1, nitrogen_dioxide: 5, ozone: 60, sulphur_dioxide: 1, carbon_monoxide: 220 },
          }),
        };
      }
      throw new Error('openaq down');
    }) as unknown as typeof fetch;

    const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(res.status, 200, 'an OpenAQ outage must not fail the endpoint');
    const body: any = await res.json();
    assert.equal(body.status, 'available');
    assert.equal(body.measured, null);
    assert.equal(body.current.usAqi, 41);
    assert.deepEqual(body.warnings, [], 'an OpenAQ failure is swallowed, not surfaced as a modelled warning');
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

// ---------------------------------------------------------------------------
// FIRMS
// ---------------------------------------------------------------------------

test('fires returns HTTP 503 with structured unavailable provenance when FIRMS_MAP_KEY is unset and contacts no upstream', async () => {
  delete process.env.FIRMS_MAP_KEY;
  await start(unusedProvider);
  const calls = stubHandlerFetch([{ json: {} }]);

  const res = await client('/api/context/fires');
  assert.equal(res.status, 503);
  const body: any = await res.json();
  assert.equal(body.status, 'unavailable');
  assert.equal(body.reason, 'missing_api_key');
  assert.equal(body.type, 'FeatureCollection');
  assert.deepEqual(body.features, []);
  assert.equal(body.provenance.source, 'NASA EOSDIS FIRMS');
  assert.equal(body.provenance.status, 'unavailable');
  assert.equal(body.provenance.reason, 'missing_api_key');
  assert.equal(calls.length, 0, 'no FIRMS key must mean no upstream call');
});

test('fires parses VIIRS CSV into Point features with [lon, lat] order and attaches AbortSignal timeout', async () => {
  process.env.FIRMS_MAP_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    const csv = [
      'latitude,longitude,bright_ti4,confidence',
      '-33.90,18.40,305.2,high',
      '-34.10,19.20,280.0,nominal',
      'bad,row,1,2',
    ].join('\n');
    const calls: string[] = [];
    let sawSignal = false;
    globalThis.fetch = (async (url: any, init?: RequestInit) => {
      calls.push(String(url));
      if (init?.signal) sawSignal = true;
      return {
        ok: true,
        status: 200,
        text: async () => csv,
      };
    }) as unknown as typeof fetch;

    const res = await client('/api/context/fires');
    assert.equal(res.status, 200);
    assert.equal(sawSignal, true, 'FIRMS upstream fetch must attach AbortSignal timeout');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=1800');
    assert.equal(
      calls[0],
      'https://firms.modaps.eosdis.nasa.gov/api/area/csv/TESTKEY/VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/1',
    );

    const body: any = await res.json();
    assert.equal(body.features.length, 2, 'the malformed row must be skipped');
    assert.deepEqual(body.features[0].geometry.coordinates, [18.40, -33.90], 'Point coordinates must be [lon, lat]');
    assert.equal(body.features[0].properties.brightness, 305.2);
    assert.equal(body.features[0].properties.confidence, 'high');
    assert.equal(body.features[0].properties.satellite, 'VIIRS_NOAA20');
  } finally {
    delete process.env.FIRMS_MAP_KEY;
  }
});

test('fires returns HTTP 503 with structured unavailable provenance when NASA FIRMS returns non-OK', async () => {
  process.env.FIRMS_MAP_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    stubHandlerFetch([{ status: 403, text: 'forbidden' }]);
    const res = await client('/api/context/fires');
    assert.equal(res.status, 503);
    const body: any = await res.json();
    assert.equal(body.status, 'unavailable');
    assert.equal(body.reason, 'upstream_error');
    assert.equal(body.upstreamStatus, 403);
    assert.equal(body.type, 'FeatureCollection');
    assert.deepEqual(body.features, []);
    assert.equal(body.provenance.source, 'NASA EOSDIS FIRMS');
    assert.equal(body.provenance.status, 'unavailable');
    assert.equal(body.provenance.reason, 'upstream_error');
  } finally {
    delete process.env.FIRMS_MAP_KEY;
  }
});

// ---------------------------------------------------------------------------
// USGS seismic
// ---------------------------------------------------------------------------

test('seismic clips the USGS feed to the Southern Africa envelope, attaches AbortSignal, and reports the count', async () => {
  await start(unusedProvider);
  let sawSignal = false;
  globalThis.fetch = (async (_url: any, init?: RequestInit) => {
    if (init?.signal) sawSignal = true;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        features: [
          { geometry: { coordinates: [18.42, -33.92, 5] } },  // Cape Town — inside
          { geometry: { coordinates: [28.0, -26.0, 10] } },    // Gauteng — inside
          { geometry: { coordinates: [-122.0, 37.0, 8] } },    // California — outside
          { geometry: { coordinates: [15.0, -36.0, 8] } },     // lon below 16 — outside
          { geometry: {} },                                    // malformed — dropped
        ],
      }),
    };
  }) as unknown as typeof fetch;

  const res = await client('/api/context/seismic');
  assert.equal(res.status, 200);
  assert.equal(sawSignal, true, 'USGS seismic upstream fetch must attach AbortSignal timeout');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=900');
  const body: any = await res.json();
  assert.equal(body.type, 'FeatureCollection');
  assert.equal(body.features.length, 2);
  assert.equal(body.metadata.source, 'USGS Earthquake Hazards Program');
  assert.equal(body.metadata.count, 2, 'metadata count must track the filtered set');
});

test('seismic surfaces an unreachable USGS feed without inventing events', async () => {
  await start(unusedProvider);
  stubHandlerFetch([{ status: 502, json: {} }]);
  const res = await client('/api/context/seismic');
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: 'USGS feed unreachable', features: [] });
});

// ---------------------------------------------------------------------------
// Sentinel-2 earth observation (GET + POST) via injected provider
// ---------------------------------------------------------------------------

test('earth-observation GET forwards [lon, lat] to the provider and stamps provenance', async () => {
  const seen: Array<[number, number]> = [];
  await start({
    getParcelObservation: async (lon, lat) => {
      seen.push([lon, lat]);
      return { ndvi: 0.42, source: 'stub' };
    },
  });

  const res = await client('/api/context/earth-observation?lat=-33.92&lon=18.42');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-capewise-provenance'), 'copernicus-sentinel-stac');
  assert.match(res.headers.get('content-type') ?? '', /^application\/json/);
  assert.deepEqual(await res.json(), { ndvi: 0.42, source: 'stub' });
  assert.deepEqual(seen, [[18.42, -33.92]], 'provider must receive (longitude, latitude)');
});

test('earth-observation GET rejects out-of-bounds and Null Island with the exact spatial contracts', async () => {
  await start(unusedProvider);

  const oob = await client('/api/context/earth-observation?lat=95&lon=18');
  assert.equal(oob.status, 400);
  assert.deepEqual(await oob.json(), {
    error: 'SpatialBoundaryFailure: Missing or invalid geographic lat/lon parameters. Latitude [-90, 90], Longitude [-180, 180].',
  });

  const ni = await client('/api/context/earth-observation?lat=0&lon=0');
  assert.equal(ni.status, 400);
  assert.deepEqual(await ni.json(), {
    error: 'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
  });
});

test('earth-observation POST validates the body shape before touching the provider', async () => {
  const seen: Array<[number, number]> = [];
  await start({
    getParcelObservation: async (lon, lat) => {
      seen.push([lon, lat]);
      return { ok: true };
    },
  });

  const notArray = await jsonClient('/api/context/earth-observation', { coordinates: '18.42,-33.92' });
  assert.equal(notArray.status, 400);
  assert.deepEqual(await notArray.json(), {
    error: 'Invalid coordinates. Expected [longitude, latitude] array in EPSG:4326 format.',
  });

  const wrongLen = await jsonClient('/api/context/earth-observation', { coordinates: [18.42] });
  assert.equal(wrongLen.status, 400);
  assert.deepEqual(await wrongLen.json(), {
    error: 'Invalid coordinates. Expected [longitude, latitude] array in EPSG:4326 format.',
  });

  const nonFinite = await jsonClient('/api/context/earth-observation', { coordinates: ['abc', 'def'] });
  assert.equal(nonFinite.status, 400);
  assert.deepEqual(await nonFinite.json(), {
    error: 'SpatialBoundaryFailure: Coordinates must be valid finite numbers.',
  });

  const nullIsland = await jsonClient('/api/context/earth-observation', { coordinates: [0.0001, 0.0001] });
  assert.equal(nullIsland.status, 400);
  assert.deepEqual(await nullIsland.json(), {
    error: 'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
  });

  const oob = await jsonClient('/api/context/earth-observation', { coordinates: [200, -33.92] });
  assert.equal(oob.status, 400);
  assert.deepEqual(await oob.json(), {
    error: 'SpatialBoundaryFailure: Coordinates [200, -33.92] exceed valid geographic bounds.',
  });

  assert.deepEqual(seen, [], 'no rejected request may reach the provider');

  const good = await jsonClient('/api/context/earth-observation', { coordinates: [18.42, -33.92] });
  assert.equal(good.status, 200);
  assert.equal(good.headers.get('x-capewise-provenance'), 'copernicus-sentinel-stac');
  assert.deepEqual(seen, [[18.42, -33.92]], 'provider must receive (longitude, latitude)');
});

test('earth-observation maps Spatial failures to 400 and any other provider error to 500', async () => {
  await start({
    getParcelObservation: async () => {
      throw new Error('SpatialThresholdFailure: scene unavailable');
    },
  });
  const bad = await client('/api/context/earth-observation?lat=-33.92&lon=18.42');
  assert.equal(bad.status, 400);
  assert.deepEqual(await bad.json(), { error: 'SpatialThresholdFailure: scene unavailable' });

  await start({
    getParcelObservation: async () => {
      throw new Error('STAC catalog timed out');
    },
  });
  const err = await client('/api/context/earth-observation?lat=-33.92&lon=18.42');
  assert.equal(err.status, 500);
  assert.deepEqual(await err.json(), { error: 'STAC catalog timed out' });
});

test('earth-observation GET and POST return 503 unavailable without provenance when provider returns null or undefined', async () => {
  for (const emptyResult of [null, undefined]) {
    await start({
      getParcelObservation: async () => emptyResult,
    });

    const getRes = await client('/api/context/earth-observation?lat=-33.92&lon=18.42');
    assert.equal(getRes.status, 503);
    assert.equal(getRes.headers.get('x-capewise-provenance'), null);
    const getBody = (await getRes.json()) as {
      status: string;
      provider: string;
      message: string;
      retrievedAt: string;
    };
    assert.equal(getBody.status, 'unavailable');
    assert.equal(getBody.provider, 'copernicus-sentinel-stac');
    assert.equal(typeof getBody.message, 'string');
    assert.ok(getBody.message.length > 0);
    assert.ok(!Number.isNaN(Date.parse(getBody.retrievedAt)));

    const postRes = await jsonClient('/api/context/earth-observation', { coordinates: [18.42, -33.92] });
    assert.equal(postRes.status, 503);
    assert.equal(postRes.headers.get('x-capewise-provenance'), null);
    const postBody = (await postRes.json()) as {
      status: string;
      provider: string;
      message: string;
      retrievedAt: string;
    };
    assert.equal(postBody.status, 'unavailable');
    assert.equal(postBody.provider, 'copernicus-sentinel-stac');
    assert.equal(typeof postBody.message, 'string');
    assert.ok(postBody.message.length > 0);
    assert.ok(!Number.isNaN(Date.parse(postBody.retrievedAt)));
  }
});

test('earth-observation GET and POST return 503 unavailable without provenance for UNAVAILABLE or data:null GovernedResponse', async () => {
  const retrievedAtMs = Date.parse('2026-12-29T08:00:00.000Z');
  const unavailableEnvelope = {
    data: null,
    state: 'UNAVAILABLE',
    retrievedAt: retrievedAtMs,
    expiresAt: retrievedAtMs,
    latencyMs: 42,
    fromCache: false,
    error: 'No Sentinel-2 scenes available within 90 days for target parcel bounding box.',
    sourceAttribution: 'Copernicus Sentinel-2 STAC',
  };

  await start({
    getParcelObservation: async () => unavailableEnvelope,
  });

  const getRes = await client('/api/context/earth-observation?lat=-33.92&lon=18.42');
  assert.equal(getRes.status, 503);
  assert.equal(getRes.headers.get('x-capewise-provenance'), null);
  assert.deepEqual(await getRes.json(), {
    status: 'unavailable',
    provider: 'copernicus-sentinel-stac',
    message: 'No Sentinel-2 scenes available within 90 days for target parcel bounding box.',
    retrievedAt: '2026-12-29T08:00:00.000Z',
  });

  const postRes = await jsonClient('/api/context/earth-observation', { coordinates: [18.42, -33.92] });
  assert.equal(postRes.status, 503);
  assert.equal(postRes.headers.get('x-capewise-provenance'), null);
  assert.deepEqual(await postRes.json(), {
    status: 'unavailable',
    provider: 'copernicus-sentinel-stac',
    message: 'No Sentinel-2 scenes available within 90 days for target parcel bounding box.',
    retrievedAt: '2026-12-29T08:00:00.000Z',
  });
});

test('earth-observation GET and POST return 200 with provenance for LIVE, CACHED, and STALE GovernedResponse with data', async () => {
  for (const state of ['LIVE', 'CACHED', 'STALE'] as const) {
    const envelope = {
      data: { ndviMean: 0.48, canopyCoverPct: 32 },
      state,
      retrievedAt: Date.parse('2026-12-29T08:00:00.000Z'),
      expiresAt: Date.parse('2026-12-29T09:00:00.000Z'),
      latencyMs: 15,
      fromCache: state !== 'LIVE',
    };
    await start({
      getParcelObservation: async () => envelope,
    });

    const getRes = await client('/api/context/earth-observation?lat=-33.92&lon=18.42');
    assert.equal(getRes.status, 200, `GET should return 200 for ${state}`);
    assert.equal(getRes.headers.get('x-capewise-provenance'), 'copernicus-sentinel-stac');
    assert.deepEqual(await getRes.json(), envelope);

    const postRes = await jsonClient('/api/context/earth-observation', { coordinates: [18.42, -33.92] });
    assert.equal(postRes.status, 200, `POST should return 200 for ${state}`);
    assert.equal(postRes.headers.get('x-capewise-provenance'), 'copernicus-sentinel-stac');
    assert.deepEqual(await postRes.json(), envelope);
  }
});

test('server.ts wires contextRouteDeps.stacProvider to stacSentinelProvider instead of an inline null stub', () => {
  const serverSource = fs.readFileSync(fileURLToPath(new URL('../../../server.ts', import.meta.url)), 'utf8');

  assert.match(
    serverSource,
    /import\s*\{[^}]*\bstacSentinelProvider\b[^}]*\}\s*from\s*['"]\.\/src\/services\/geospatialProviders\/StacSentinelProvider(?:\.ts)?['"]/,
    'server.ts must import stacSentinelProvider from StacSentinelProvider',
  );

  const depsMatch = serverSource.match(/const\s+contextRouteDeps\s*:\s*ContextRouteDependencies\s*=\s*\{([\s\S]*?)\};/);
  assert.ok(depsMatch, 'server.ts must define contextRouteDeps');
  assert.match(
    depsMatch[1],
    /\bstacProvider\s*:\s*stacSentinelProvider\b/,
    'contextRouteDeps.stacProvider must bind stacSentinelProvider',
  );
  assert.doesNotMatch(
    depsMatch[1],
    /getParcelObservation\s*:/,
    'contextRouteDeps.stacProvider must not use an inline stub',
  );
});

// ---------------------------------------------------------------------------
// Upstream AbortSignal timeouts & error classification
// ---------------------------------------------------------------------------

test('weather and air-quality attach AbortSignal to Open-Meteo and OpenAQ fetches', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    const seenSignals: Array<{ url: string; hasSignal: boolean }> = [];
    let callIdx = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      seenSignals.push({ url, hasSignal: Boolean(init?.signal) });
      callIdx += 1;

      if (url.includes('api.open-meteo.com/v1/forecast')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ current: { temperature_2m: 20.5 } }),
        };
      }
      if (url.includes('air-quality-api.open-meteo.com')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current: { time: '2026-12-29T08:00', us_aqi: 32, pm2_5: 6.1, pm10: 10.2 },
          }),
        };
      }
      if (url.includes('/v3/locations?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              id: 'loc-signal',
              name: 'Table View Station',
              coordinates: { latitude: -33.92, longitude: 18.42 },
              sensors: [{ id: 5001, parameter: { name: 'pm25', units: 'µg/m³' } }],
              datetimeLast: { utc: STATION_ISO(30 * 60 * 1000) },
            }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [{
            sensorsId: 5001,
            value: 9.4,
            datetime: { utc: STATION_ISO(30 * 60 * 1000) },
          }],
        }),
      };
    }) as unknown as typeof fetch;

    const weatherRes = await client('/api/context/weather?lat=-33.92&lon=18.42');
    assert.equal(weatherRes.status, 200);

    const aqRes = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(aqRes.status, 200);

    assert.equal(callIdx, 4, 'expected 1 weather + 1 Open-Meteo AQ + 2 OpenAQ fetches');
    for (const entry of seenSignals) {
      assert.equal(entry.hasSignal, true, `expected AbortSignal on ${entry.url}`);
    }
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('weather maps TimeoutError and AbortError cleanly to HTTP 504 with reason timeout', async () => {
  await start(unusedProvider);
  globalThis.fetch = (async () => {
    const err = new Error('The operation was aborted due to timeout');
    err.name = 'TimeoutError';
    throw err;
  }) as unknown as typeof fetch;

  const res = await client('/api/context/weather?lat=-33.92&lon=18.42');
  assert.equal(res.status, 504);
  const body = (await res.json()) as { reason: string; code: string; error: string };
  assert.equal(body.reason, 'timeout');
  assert.equal(body.code, 'UPSTREAM_TIMEOUT');
  assert.match(body.error, /timed out/i);
});

test('air-quality classifies timeout errors as reason timeout and non-timeout throws as distinct upstream_error', async () => {
  delete process.env.OPENAQ_API_KEY;

  // Direct classifier assertions
  const timeoutErr = new Error('aborted due to timeout');
  timeoutErr.name = 'TimeoutError';
  const abortErr = new Error('signal aborted');
  abortErr.name = 'AbortError';
  assert.equal(classifyContextErrorReason(timeoutErr), 'timeout');
  assert.equal(classifyContextErrorReason(abortErr), 'timeout');
  assert.equal(classifyContextErrorReason(new Error('ECONNRESET')), 'upstream_error');

  // Timeout throw -> unavailable with reason: 'timeout'
  await start(unusedProvider);
  globalThis.fetch = (async () => {
    throw timeoutErr;
  }) as unknown as typeof fetch;

  const timedOutRes = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
  assert.equal(timedOutRes.status, 200);
  const timedOutBody = (await timedOutRes.json()) as { status: string; reason: string };
  assert.equal(timedOutBody.status, 'unavailable');
  assert.equal(timedOutBody.reason, 'timeout');

  // Non-timeout throw -> unavailable with distinct reason (not 'timeout')
  await start(unusedProvider);
  globalThis.fetch = (async () => {
    throw new Error('socket hang up');
  }) as unknown as typeof fetch;

  const netErrRes = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
  assert.equal(netErrRes.status, 200);
  const netErrBody = (await netErrRes.json()) as { status: string; reason: string };
  assert.equal(netErrBody.status, 'unavailable');
  assert.notEqual(netErrBody.reason, 'timeout');
  assert.equal(netErrBody.reason, 'upstream_error');
});

test('air-quality returns fresh OpenAQ measured station when Open-Meteo times out', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('air-quality-api.open-meteo.com')) {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      }
      if (url.includes('/v3/locations?')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              id: 'loc-partial',
              name: 'Goodwood AQ Station',
              coordinates: { latitude: -33.92, longitude: 18.42 },
              sensors: [{ id: 6001, parameter: { name: 'pm25', units: 'µg/m³' } }],
              datetimeLast: { utc: STATION_ISO(15 * 60 * 1000) },
            }],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [{
            sensorsId: 6001,
            value: 14.2,
            datetime: { utc: STATION_ISO(15 * 60 * 1000) },
          }],
        }),
      };
    }) as unknown as typeof fetch;

    const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      status: string;
      current: unknown;
      measured: { stationName: string; parameters: { pm25: number } };
      evidenceBadge: { tier: number; label: string; source: string };
      warnings: string[];
    };
    assert.equal(body.status, 'available');
    assert.equal(body.current, null);
    assert.equal(body.measured.stationName, 'Goodwood AQ Station');
    assert.equal(body.measured.parameters.pm25, 14.2);
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'measured', source: 'open-aq-measured' });
    assert.equal(body.warnings.length, 1);
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

// ---------------------------------------------------------------------------
// Spatial TTL LRU cache & in-flight coalescing
// ---------------------------------------------------------------------------

async function startWithCacheOptions(cacheOptions: ContextCacheOptions) {
  server?.close();
  const app = express();
  app.use(express.json());
  app.get('/api/context/weather', createWeatherHandler(cacheOptions));
  app.get('/api/context/air-quality', createAirQualityHandler(cacheOptions));
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

test('weather coalesces concurrent requests and caches sequential requests within the same 0.01-deg cell until 5-min TTL expiry', async () => {
  let fakeNow = 1_700_000_000_000;
  await startWithCacheOptions({ ttlMs: 5 * 60 * 1000, now: () => fakeNow });

  let upstreamCalls = 0;
  globalThis.fetch = (async () => {
    upstreamCalls += 1;
    await new Promise((r) => setTimeout(r, 20));
    return {
      ok: true,
      status: 200,
      json: async () => ({ current: { temperature_2m: 20 + upstreamCalls } }),
    };
  }) as unknown as typeof fetch;

  // Two concurrent requests in the same 0.01-degree grid cell -> 1 upstream call
  const [r1, r2] = await Promise.all([
    client('/api/context/weather?lat=-33.921&lon=18.421'),
    client('/api/context/weather?lat=-33.924&lon=18.424'),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(upstreamCalls, 1, 'concurrent requests in same 0.01-deg cell must coalesce');

  // Sequential request within 5-minute TTL -> still cached (no new upstream call)
  fakeNow += 4 * 60 * 1000;
  const r3 = await client('/api/context/weather?lat=-33.922&lon=18.422');
  assert.equal(r3.status, 200);
  assert.equal(upstreamCalls, 1, 'sequential request within 5-min TTL must hit cache');

  // Advance past 5-minute TTL -> bypasses cache and fetches fresh
  fakeNow += 2 * 60 * 1000;
  const r4 = await client('/api/context/weather?lat=-33.922&lon=18.422');
  assert.equal(r4.status, 200);
  const body4 = (await r4.json()) as { current: { temperature_2m: number } };
  assert.equal(upstreamCalls, 2, 'request after 5-min TTL expiry must fetch fresh data');
  assert.equal(body4.current.temperature_2m, 22);
});

test('air-quality coalesces concurrent requests, serves cached payload in same 0.01-deg cell, and does not cache unavailable responses', async () => {
  delete process.env.OPENAQ_API_KEY;
  let fakeNow = 1_700_000_000_000;
  await startWithCacheOptions({ ttlMs: 5 * 60 * 1000, now: () => fakeNow });

  let upstreamCalls = 0;
  let failFirst = true;
  globalThis.fetch = (async () => {
    upstreamCalls += 1;
    await new Promise((r) => setTimeout(r, 15));
    if (failFirst) {
      failFirst = false;
      return { ok: false, status: 503, json: async () => ({ error: 'down' }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        current: { time: '2026-12-29T08:00', us_aqi: 30 + upstreamCalls, pm2_5: 5.5 },
      }),
    };
  }) as unknown as typeof fetch;

  // First call fails -> unavailable payload must NOT be cached
  const failed = await client('/api/context/air-quality?lat=-33.921&lon=18.421');
  assert.equal(failed.status, 200);
  assert.equal(((await failed.json()) as { status: string }).status, 'unavailable');
  assert.equal(upstreamCalls, 1);

  // Concurrent requests immediately after failure must retry upstream and coalesce into 1 call
  const [c1, c2] = await Promise.all([
    client('/api/context/air-quality?lat=-33.921&lon=18.421'),
    client('/api/context/air-quality?lat=-33.923&lon=18.423'),
  ]);
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);
  const b1 = (await c1.json()) as { status: string; center: [number, number] };
  const b2 = (await c2.json()) as { status: string; center: [number, number] };
  assert.equal(b1.status, 'available');
  assert.equal(b2.status, 'available');
  assert.deepEqual(b1.center, [18.421, -33.921]);
  assert.deepEqual(b2.center, [18.423, -33.923]);
  assert.equal(upstreamCalls, 2, 'unavailable response was not cached and concurrent retries coalesced');

  // After 5-minute TTL expiry -> fetches fresh again
  fakeNow += 5 * 60 * 1000 + 1;
  const expired = await client('/api/context/air-quality?lat=-33.922&lon=18.422');
  assert.equal(expired.status, 200);
  assert.equal(upstreamCalls, 3, 'request after TTL expiry must bypass cache');
});

test('SpatialTtlCache enforces LRU maxEntries bound and normalizes grid keys', async () => {
  assert.equal(roundSpatialGridKey(18.421, -33.921), roundSpatialGridKey(18.424, -33.924));
  assert.equal(roundSpatialGridKey(-0.0001, -0.0001), '0.0000,0.0000');

  const cache = new SpatialTtlCache<string>({ maxEntries: 2, ttlMs: 60_000 });
  await cache.getOrFetch('k1', async () => 'v1', () => true);
  await cache.getOrFetch('k2', async () => 'v2', () => true);
  // Touch k1 so k2 becomes least-recently-used
  await cache.getOrFetch('k1', async () => 'v1-new', () => true);
  // Adding k3 should evict k2 and keep size <= 2
  await cache.getOrFetch('k3', async () => 'v3', () => true);

  assert.equal(cache.size, 2);
  let k1Fetched = false;
  let k2Fetched = false;
  await cache.getOrFetch('k1', async () => { k1Fetched = true; return 'v1-refetched'; }, () => true);
  await cache.getOrFetch('k2', async () => { k2Fetched = true; return 'v2-refetched'; }, () => true);
  assert.equal(k1Fetched, false, 'recently accessed k1 must remain cached');
  assert.equal(k2Fetched, true, 'least-recently-used k2 must be evicted');
});
