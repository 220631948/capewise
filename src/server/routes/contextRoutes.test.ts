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
 *   - 2026-12-26: Added regression tests for ProxyLruCache, SingleFlightProxyCoordinator
 *     coalescing, concurrent Open-Meteo + OpenAQ execution, bounded AbortSignal
 *     timeouts, non-caching of errors/keyless/unavailable payloads, and cold vs
 *     warm benchmarks.
 *   - client() below deliberately uses realFetch, captured before any stubbing.
 *     Using the live global there would let the stub answer the test's own
 *     requests and every assertion would pass without reaching the server.
 *   - FIRMS_MAP_KEY and OPENAQ_API_KEY are forced unset unless a test needs
 *     them, because their presence changes which upstreams a handler contacts.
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
import express from 'express';
import http from 'node:http';
import { performance } from 'node:perf_hooks';
import { ProxyLruCache } from '../http/proxyCoordinator.ts';
import {
  createWeatherHandler,
  createAirQualityHandler,
  createFiresHandler,
  createSeismicHandler,
  createEarthObservationGetHandler,
  createEarthObservationPostHandler,
  WEATHER_CACHE_TTL_MS,
  FIRES_CACHE_TTL_MS,
  SEISMIC_CACHE_TTL_MS,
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

type FetchUrlInput = string | URL | Request;

interface AirQualityTestResponse {
  status: string;
  center: [number, number];
  current: {
    dominantPollutant: string | null;
    attribution: string;
    role: string;
    usAqi: number | null;
  } | null;
  measured: {
    stationId: string;
    stationName: string;
    distanceKm: number;
    coordinates: [number, number];
    parameters: Record<string, number | undefined>;
    unit: string;
    role: string;
    attribution: string;
  } | null;
  evidenceBadge: { tier: number; label: string; source: string };
  warnings: string[];
}

interface FiresTestResponse {
  type: string;
  features: Array<{
    geometry: { coordinates: [number, number] };
    properties: { brightness: number; confidence: string; satellite: string };
  }>;
  provenance?: { source: string; status: string; note?: string };
}

interface SeismicTestResponse {
  type: string;
  features: unknown[];
  metadata: { source: string; region: string; count: number };
}

interface ErrorTestResponse {
  error: string;
  features?: unknown[];
}

/**
 * Replace only what the handlers see. Records the URLs they request so the
 * upstream query contracts stay under test, and replays canned responses.
 */
function stubHandlerFetch(responses: Array<{ ok?: boolean; status?: number; json?: unknown; text?: string }>) {
  const calls: string[] = [];
  let i = 0;
  globalThis.fetch = (async (url: FetchUrlInput) => {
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

  const body = (await res.json()) as AirQualityTestResponse;
  assert.equal(body.status, 'available');
  assert.deepEqual(body.center, [18.42, -33.92], 'center must be EPSG:4326 [longitude, latitude]');
  assert.equal(body.measured, null, 'no OpenAQ key means no measured station');
  assert.equal(body.current?.dominantPollutant, 'carbon_monoxide', 'dominant is the highest finite value');
  assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });
  assert.deepEqual(body.warnings, []);
  assert.match(body.current?.attribution ?? '', /Not a CoCT station reading/);
});

test('air-quality warns when the modelled upstream fails and degrades to unavailable', async () => {
  delete process.env.OPENAQ_API_KEY;
  await start(unusedProvider);
  stubHandlerFetch([{ status: 500, json: { error: 'boom' } }]);

  const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
  assert.equal(res.status, 200);
  const body = (await res.json()) as AirQualityTestResponse;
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
  const body = (await res.json()) as AirQualityTestResponse;
  assert.equal(body.status, 'unavailable');
  assert.equal(body.current, null);
  assert.deepEqual(body.warnings, ['Open-Meteo: network blown']);
});

// ---------------------------------------------------------------------------
// OpenAQ measured-station merge (requires OPENAQ_API_KEY)
// ---------------------------------------------------------------------------

const STATION_ISO = (offsetMs: number) => new Date(Date.now() - offsetMs).toISOString();

/** Canned triple: Open-Meteo modelled, OpenAQ location lookup, OpenAQ latest. */
function stubAirQualityUpstream(opts: {
  stationLat: number;
  stationLon: number;
  ageMs: number;
}) {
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
          id: 'loc-1',
          name: 'Cape Town Station',
          coordinates: { latitude: opts.stationLat, longitude: opts.stationLon },
          datetimeLast: { utc: STATION_ISO(opts.ageMs) },
        }],
      },
    },
    {
      json: {
        results: [{
          datetime: { utc: STATION_ISO(opts.ageMs) },
          measurements: [
            { parameter: 'pm25', value: 11.3 },
            { parameter: 'no2', value: 14.0 },
          ],
        }],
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
    const body = (await res.json()) as AirQualityTestResponse;

    assert.equal(body.status, 'available');
    assert.equal(body.measured?.stationId, 'loc-1');
    assert.equal(body.measured?.stationName, 'Cape Town Station');
    assert.equal(body.measured?.distanceKm, 0);
    assert.deepEqual(
      body.measured?.coordinates, [18.42, -33.92],
      'station coordinates must be emitted as EPSG:4326 [longitude, latitude]',
    );
    assert.deepEqual(body.measured?.parameters.pm25, 11.3);
    assert.deepEqual(body.measured?.parameters.no2, 14.0);
    assert.equal(body.measured?.parameters.o3, undefined, 'only returned parameters are mapped');
    assert.equal(body.measured?.unit, 'µg/m³');
    assert.equal(body.measured?.role, 'measured');
    assert.equal(body.measured?.attribution, 'OpenAQ measured station');
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'measured', source: 'open-aq-measured' });
    // Modelled base is still returned alongside the measured station.
    assert.equal(body.current?.role, 'current');
    assert.equal(body.current?.usAqi, 41);

    assert.equal(calls.length, 3, 'modelled + location + latest = three upstream calls');
    assert.match(calls[1], /^https:\/\/api\.openaq\.org\/v3\/locations\?coordinates=-33\.92,18\.42&radius=10000/);
    assert.match(calls[2], /^https:\/\/api\.openaq\.org\/v3\/locations\/loc-1\/latest\?parameters=pm25,pm10,no2,o3,so2,co,bc$/);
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
    const body = (await res.json()) as AirQualityTestResponse;
    assert.equal(body.measured, null, 'a station past 10km must not be merged');
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });
    assert.equal(body.current?.role, 'current', 'modelled data still answers');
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
    const body = (await res.json()) as AirQualityTestResponse;
    assert.equal(body.measured, null, 'a station older than 24h must not be merged');
    assert.deepEqual(body.evidenceBadge, { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' });
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('air-quality still answers modelled data when the OpenAQ lookup itself fails', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    let n = 0;
    globalThis.fetch = (async (_url: FetchUrlInput) => {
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
    const body = (await res.json()) as AirQualityTestResponse;
    assert.equal(body.status, 'available');
    assert.equal(body.measured, null);
    assert.equal(body.current?.usAqi, 41);
    assert.deepEqual(body.warnings, [], 'an OpenAQ failure is swallowed, not surfaced as a modelled warning');
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

// ---------------------------------------------------------------------------
// FIRMS
// ---------------------------------------------------------------------------

test('fires returns the keyless baseline FeatureCollection and contacts no upstream', async () => {
  delete process.env.FIRMS_MAP_KEY;
  await start(unusedProvider);
  const calls = stubHandlerFetch([{ json: {} }]);

  const res = await client('/api/context/fires');
  assert.equal(res.status, 200);
  const body = (await res.json()) as FiresTestResponse;
  assert.equal(body.type, 'FeatureCollection');
  assert.deepEqual(body.features, []);
  assert.equal(body.provenance?.source, 'NASA EOSDIS FIRMS');
  assert.equal(body.provenance?.status, 'keyless_baseline_monitoring');
  assert.equal(calls.length, 0, 'no FIRMS key must mean no upstream call');
});

test('fires parses VIIRS CSV into Point features with [lon, lat] order', async () => {
  process.env.FIRMS_MAP_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    const csv = [
      'latitude,longitude,bright_ti4,confidence',
      '-33.90,18.40,305.2,high',
      '-34.10,19.20,280.0,nominal',
      'bad,row,1,2',
    ].join('\n');
    const calls = stubHandlerFetch([{ text: csv }]);

    const res = await client('/api/context/fires');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=1800');
    assert.equal(
      calls[0],
      'https://firms.modaps.eosdis.nasa.gov/api/area/csv/TESTKEY/VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/1',
    );

    const body = (await res.json()) as FiresTestResponse;
    assert.equal(body.features.length, 2, 'the malformed row must be skipped');
    assert.deepEqual(body.features[0].geometry.coordinates, [18.40, -33.90], 'Point coordinates must be [lon, lat]');
    assert.equal(body.features[0].properties.brightness, 305.2);
    assert.equal(body.features[0].properties.confidence, 'high');
    assert.equal(body.features[0].properties.satellite, 'VIIRS_NOAA20');
  } finally {
    delete process.env.FIRMS_MAP_KEY;
  }
});

test('fires degrades to an empty FeatureCollection when FIRMS is unreachable', async () => {
  process.env.FIRMS_MAP_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);
    stubHandlerFetch([{ status: 403, text: 'forbidden' }]);
    const res = await client('/api/context/fires');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { type: 'FeatureCollection', features: [] });
  } finally {
    delete process.env.FIRMS_MAP_KEY;
  }
});

// ---------------------------------------------------------------------------
// USGS seismic
// ---------------------------------------------------------------------------

test('seismic clips the USGS feed to the Southern Africa envelope and reports the count', async () => {
  await start(unusedProvider);
  stubHandlerFetch([{
    json: {
      features: [
        { geometry: { coordinates: [18.42, -33.92, 5] } },  // Cape Town — inside
        { geometry: { coordinates: [28.0, -26.0, 10] } },    // Gauteng — inside
        { geometry: { coordinates: [-122.0, 37.0, 8] } },    // California — outside
        { geometry: { coordinates: [15.0, -36.0, 8] } },     // lon below 16 — outside
        { geometry: {} },                                    // malformed — dropped
      ],
    },
  }]);

  const res = await client('/api/context/seismic');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=900');
  const body = (await res.json()) as SeismicTestResponse;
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

// ---------------------------------------------------------------------------
// Parallelism, LRU caching, single-flight coalescing, timeouts & benchmarks
// ---------------------------------------------------------------------------

async function startCustomApp(app: express.Express) {
  server?.close();
  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  server = srv;
  baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
}

function hangUntilAborted(init?: RequestInit): Promise<never> {
  return new Promise((_resolve, reject) => {
    const signal = init?.signal;
    if (!signal) {
      reject(new Error('Expected AbortSignal to be passed to fetch'));
      return;
    }
    if (signal.aborted) {
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
      return;
    }
    signal.addEventListener(
      'abort',
      () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError')),
      { once: true }
    );
  });
}

test('air-quality starts Open-Meteo and OpenAQ requests in parallel (fails if serialized)', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);

    let openMeteoStarted = false;
    let openAqLocationsStarted = false;
    let resolveOpenMeteo!: () => void;
    const openMeteoGate = new Promise<void>((resolve) => {
      resolveOpenMeteo = resolve;
    });

    const callOrder: string[] = [];
    globalThis.fetch = (async (url: FetchUrlInput) => {
      const target = String(url);
      callOrder.push(target);

      if (target.startsWith('https://air-quality-api.open-meteo.com/')) {
        openMeteoStarted = true;
        // Wait until OpenAQ has started before resolving Open-Meteo.
        // If execution were serial, OpenAQ would never start and this would time out.
        await Promise.race([
          openMeteoGate,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('OpenAQ did not start concurrently with Open-Meteo')), 300)
          ),
        ]);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current: {
              time: '2026-12-26T06:00',
              us_aqi: 38,
              pm2_5: 7.5,
              pm10: 11.2,
              nitrogen_dioxide: 4.1,
              ozone: 52.0,
              sulphur_dioxide: 1.0,
              carbon_monoxide: 190,
            },
          }),
        };
      }

      if (target.includes('/v3/locations?')) {
        assert.equal(openMeteoStarted, true, 'Open-Meteo fetch must be initiated first in the same tick');
        openAqLocationsStarted = true;
        resolveOpenMeteo();
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              id: 'loc-parallel',
              name: 'Parallel Station',
              coordinates: { latitude: -33.92, longitude: 18.42 },
              datetimeLast: { utc: STATION_ISO(30 * 60 * 1000) },
            }],
          }),
        };
      }

      if (target.includes('/v3/locations/loc-parallel/latest')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              datetime: { utc: STATION_ISO(30 * 60 * 1000) },
              measurements: [{ parameter: 'pm25', value: 9.8 }],
            }],
          }),
        };
      }

      throw new Error(`Unexpected URL: ${target}`);
    }) as unknown as typeof fetch;

    const res = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
    assert.equal(res.status, 200);
    const body = (await res.json()) as AirQualityTestResponse;
    assert.equal(openAqLocationsStarted, true);
    assert.equal(body.status, 'available');
    assert.equal(body.current?.usAqi, 38);
    assert.equal(body.measured?.stationId, 'loc-parallel');
    assert.equal(callOrder.length, 3);
    assert.match(callOrder[0], /^https:\/\/air-quality-api\.open-meteo\.com\//);
    assert.match(callOrder[1], /^https:\/\/api\.openaq\.org\/v3\/locations\?/);
    assert.match(callOrder[2], /^https:\/\/api\.openaq\.org\/v3\/locations\/loc-parallel\/latest/);
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('weather coalesces concurrent misses, serves warm quantized hits, and expires after 300s TTL', async () => {
  let nowMs = 1_000_000;
  const cache = new ProxyLruCache({ ttlMs: WEATHER_CACHE_TTL_MS, now: () => nowMs });
  const app = express();
  app.get('/api/context/weather', createWeatherHandler({ cache }));
  await startCustomApp(app);

  let upstreamCalls = 0;
  globalThis.fetch = (async () => {
    upstreamCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return {
      ok: true,
      status: 200,
      json: async () => ({ current: { temperature_2m: 20 + upstreamCalls } }),
    };
  }) as unknown as typeof fetch;

  // Concurrent requests within the same 4-decimal quantized cell coalesce to 1 fetch.
  const [r1, r2, r3] = await Promise.all([
    client('/api/context/weather?lat=-33.92001&lon=18.42001'),
    client('/api/context/weather?lat=-33.92002&lon=18.42002'),
    client('/api/context/weather?lat=-33.92004&lon=18.42004'),
  ]);
  assert.equal(upstreamCalls, 1, 'concurrent misses on same quantized cell must coalesce to 1 upstream fetch');
  for (const r of [r1, r2, r3]) {
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=300');
    assert.deepEqual(await r.json(), { current: { temperature_2m: 21 } });
  }

  // Subsequent request within 300s TTL makes 0 upstream calls.
  nowMs += 299_000;
  const warm = await client('/api/context/weather?lat=-33.92003&lon=18.42003');
  assert.equal(warm.status, 200);
  assert.equal(upstreamCalls, 1, 'warm hit within 300s TTL must make 0 upstream calls');
  assert.deepEqual(await warm.json(), { current: { temperature_2m: 21 } });

  // After 300s TTL expires, next request refreshes from upstream.
  nowMs += 2_000;
  const refreshed = await client('/api/context/weather?lat=-33.92001&lon=18.42001');
  assert.equal(refreshed.status, 200);
  assert.equal(upstreamCalls, 2, 'expired entry must trigger a fresh upstream fetch');
  assert.deepEqual(await refreshed.json(), { current: { temperature_2m: 22 } });
});

test('air-quality coalesces concurrent misses, caches warm quantized hits, and preserves caller center [lon, lat]', async () => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);

    let openMeteoCalls = 0;
    let openAqLocCalls = 0;
    let openAqLatestCalls = 0;

    globalThis.fetch = (async (url: FetchUrlInput) => {
      const target = String(url);
      await new Promise((r) => setTimeout(r, 20));
      if (target.startsWith('https://air-quality-api.open-meteo.com/')) {
        openMeteoCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            current: { time: '2026-12-26T06:00', us_aqi: 44, pm2_5: 9.1 },
          }),
        };
      }
      if (target.includes('/v3/locations?')) {
        openAqLocCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              id: 'loc-aq-1',
              name: 'Table View',
              coordinates: { latitude: -33.92, longitude: 18.42 },
              datetimeLast: { utc: STATION_ISO(20 * 60 * 1000) },
            }],
          }),
        };
      }
      if (target.includes('/v3/locations/loc-aq-1/latest')) {
        openAqLatestCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              datetime: { utc: STATION_ISO(20 * 60 * 1000) },
              measurements: [{ parameter: 'pm25', value: 10.5 }],
            }],
          }),
        };
      }
      throw new Error(`Unexpected URL: ${target}`);
    }) as unknown as typeof fetch;

    const [r1, r2] = await Promise.all([
      client('/api/context/air-quality?lat=-33.92001&lon=18.42001'),
      client('/api/context/air-quality?lat=-33.92004&lon=18.42004'),
    ]);
    assert.equal(openMeteoCalls, 1);
    assert.equal(openAqLocCalls, 1);
    assert.equal(openAqLatestCalls, 1);

    const b1 = (await r1.json()) as AirQualityTestResponse;
    const b2 = (await r2.json()) as AirQualityTestResponse;
    assert.deepEqual(b1.center, [18.42001, -33.92001], 'leader must preserve its exact caller center');
    assert.deepEqual(b2.center, [18.42004, -33.92004], 'coalesced waiter must preserve its exact caller center');

    // Subsequent warm hit on a third coordinate in the same quantized cell makes 0 upstream calls
    // while returning that caller's exact [lon, lat].
    const r3 = await client('/api/context/air-quality?lat=-33.92003&lon=18.42002');
    assert.equal(r3.status, 200);
    assert.equal(openMeteoCalls, 1);
    assert.equal(openAqLocCalls, 1);
    assert.equal(openAqLatestCalls, 1);
    const b3 = (await r3.json()) as AirQualityTestResponse;
    assert.deepEqual(b3.center, [18.42002, -33.92003], 'warm cache hit must preserve caller exact center');
    assert.equal(b3.measured?.stationId, 'loc-aq-1');
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }
});

test('fires coalesces concurrent misses, serves warm hits for 1800s, and never caches keyless baseline', async () => {
  let nowMs = 5_000_000;
  const cache = new ProxyLruCache({ ttlMs: FIRES_CACHE_TTL_MS, now: () => nowMs });
  const app = express();
  app.get('/api/context/fires', createFiresHandler({ cache }));
  await startCustomApp(app);

  // First call without FIRMS_MAP_KEY returns keyless baseline and must not populate cache.
  delete process.env.FIRMS_MAP_KEY;
  const keylessRes = await client('/api/context/fires');
  assert.equal(keylessRes.status, 200);
  const keylessBody = (await keylessRes.json()) as FiresTestResponse;
  assert.equal(keylessBody.provenance?.status, 'keyless_baseline_monitoring');
  assert.equal(cache.size, 0, 'keyless FIRMS baseline must never be cached');

  // Now set FIRMS_MAP_KEY on the same handler instance: concurrent requests must hit upstream once.
  process.env.FIRMS_MAP_KEY = 'TESTKEY';
  try {
    let upstreamCalls = 0;
    const csv = 'latitude,longitude,bright_ti4,confidence\n-33.90,18.40,312.5,high';
    globalThis.fetch = (async () => {
      upstreamCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return { ok: true, status: 200, text: async () => csv };
    }) as unknown as typeof fetch;

    const [r1, r2, r3] = await Promise.all([
      client('/api/context/fires'),
      client('/api/context/fires'),
      client('/api/context/fires'),
    ]);
    assert.equal(upstreamCalls, 1, 'concurrent FIRMS misses must coalesce to 1 upstream fetch');
    for (const r of [r1, r2, r3]) {
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('cache-control'), 'public, max-age=1800');
      const body = (await r.json()) as FiresTestResponse;
      assert.equal(body.features.length, 1);
    }

    // Warm hit within 1800s makes 0 upstream calls.
    nowMs += 1_799_000;
    const warm = await client('/api/context/fires');
    assert.equal(warm.status, 200);
    assert.equal(upstreamCalls, 1, 'warm FIRMS hit within 1800s must make 0 upstream calls');

    // After 1800s TTL expires, next request refreshes.
    nowMs += 2_000;
    const refreshed = await client('/api/context/fires');
    assert.equal(refreshed.status, 200);
    assert.equal(upstreamCalls, 2);
  } finally {
    delete process.env.FIRMS_MAP_KEY;
  }
});

test('seismic coalesces concurrent misses, caches only filtered Southern Africa GeoJSON, and expires after 900s', async () => {
  let nowMs = 9_000_000;
  const cache = new ProxyLruCache({ ttlMs: SEISMIC_CACHE_TTL_MS, now: () => nowMs });
  const app = express();
  app.get('/api/context/seismic', createSeismicHandler({ cache }));
  await startCustomApp(app);

  // Simulate a large global feed where only 1 quake is inside Southern Africa.
  const globalFeatures = [
    { geometry: { coordinates: [18.42, -33.92, 5] }, properties: { place: 'Cape Town' } },
    ...Array.from({ length: 500 }, (_, idx) => ({
      geometry: { coordinates: [-122.0 + idx * 0.001, 37.0, 8] },
      properties: { place: `Outside region event ${idx} ${'x'.repeat(80)}` },
    })),
  ];
  const rawGlobalByteLength = Buffer.byteLength(JSON.stringify({ features: globalFeatures }), 'utf8');

  let upstreamCalls = 0;
  globalThis.fetch = (async () => {
    upstreamCalls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return {
      ok: true,
      status: 200,
      json: async () => ({ features: globalFeatures }),
    };
  }) as unknown as typeof fetch;

  const [r1, r2, r3] = await Promise.all([
    client('/api/context/seismic'),
    client('/api/context/seismic'),
    client('/api/context/seismic'),
  ]);
  assert.equal(upstreamCalls, 1, 'concurrent seismic misses must coalesce to 1 upstream fetch');
  for (const r of [r1, r2, r3]) {
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=900');
    const body = (await r.json()) as SeismicTestResponse;
    assert.equal(body.features.length, 1);
    assert.equal(body.metadata.count, 1);
  }

  assert.ok(
    cache.bytes > 0 && cache.bytes < rawGlobalByteLength / 10,
    `seismic cache must store filtered GeoJSON (${cache.bytes} B), not raw global feed (${rawGlobalByteLength} B)`
  );

  // Warm hit within 900s makes 0 upstream calls.
  nowMs += 899_000;
  const warm = await client('/api/context/seismic');
  assert.equal(warm.status, 200);
  assert.equal(upstreamCalls, 1);

  // After 900s TTL expires, next request refreshes.
  nowMs += 2_000;
  const refreshed = await client('/api/context/seismic');
  assert.equal(refreshed.status, 200);
  assert.equal(upstreamCalls, 2);
});

test('hung upstream fetches abort at configured timeout and preserve existing error/fail-soft shapes', async () => {
  const timeoutMs = 40;
  const app = express();
  app.get('/api/context/weather', createWeatherHandler({ timeoutMs }));
  app.get('/api/context/air-quality', createAirQualityHandler({ timeoutMs }));
  app.get('/api/context/fires', createFiresHandler({ timeoutMs }));
  app.get('/api/context/seismic', createSeismicHandler({ timeoutMs }));
  await startCustomApp(app);

  // 1. Weather timeout -> 500 error shape
  globalThis.fetch = (async (_url: FetchUrlInput, init?: RequestInit) => hangUntilAborted(init)) as unknown as typeof fetch;
  const wRes = await client('/api/context/weather?lat=-33.92&lon=18.42');
  assert.equal(wRes.status, 500);
  const wBody = (await wRes.json()) as ErrorTestResponse;
  assert.equal(typeof wBody.error, 'string');

  // 2. Air-quality Open-Meteo timeout (no OpenAQ key) -> 200 unavailable fail-soft shape
  delete process.env.OPENAQ_API_KEY;
  const aqUnavailRes = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
  assert.equal(aqUnavailRes.status, 200);
  const aqUnavailBody = (await aqUnavailRes.json()) as AirQualityTestResponse;
  assert.equal(aqUnavailBody.status, 'unavailable');
  assert.equal(aqUnavailBody.current, null);
  assert.equal(aqUnavailBody.warnings.length, 1);
  assert.match(aqUnavailBody.warnings[0], /^Open-Meteo:/);

  // 3. Air-quality OpenAQ location timeout while Open-Meteo succeeds -> 200 modelled-only fail-soft
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  try {
    globalThis.fetch = (async (url: FetchUrlInput, init?: RequestInit) => {
      if (String(url).startsWith('https://air-quality-api.open-meteo.com/')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ current: { time: '2026-12-26T06:00', us_aqi: 35, pm2_5: 6.0 } }),
        };
      }
      return hangUntilAborted(init);
    }) as unknown as typeof fetch;

    const aqPartialRes = await client('/api/context/air-quality?lat=-33.93&lon=18.43');
    assert.equal(aqPartialRes.status, 200);
    const aqPartialBody = (await aqPartialRes.json()) as AirQualityTestResponse;
    assert.equal(aqPartialBody.status, 'available');
    assert.equal(aqPartialBody.current?.usAqi, 35);
    assert.equal(aqPartialBody.measured, null);
    assert.deepEqual(aqPartialBody.warnings, []);
  } finally {
    delete process.env.OPENAQ_API_KEY;
  }

  // 4. Fires timeout -> 500 with features: []
  process.env.FIRMS_MAP_KEY = 'TESTKEY';
  try {
    globalThis.fetch = (async (_url: FetchUrlInput, init?: RequestInit) => hangUntilAborted(init)) as unknown as typeof fetch;
    const fRes = await client('/api/context/fires');
    assert.equal(fRes.status, 500);
    const fBody = (await fRes.json()) as ErrorTestResponse;
    assert.equal(typeof fBody.error, 'string');
    assert.deepEqual(fBody.features, []);
  } finally {
    delete process.env.FIRMS_MAP_KEY;
  }

  // 5. Seismic timeout -> 500 with features: []
  globalThis.fetch = (async (_url: FetchUrlInput, init?: RequestInit) => hangUntilAborted(init)) as unknown as typeof fetch;
  const sRes = await client('/api/context/seismic');
  assert.equal(sRes.status, 500);
  const sBody = (await sRes.json()) as ErrorTestResponse;
  assert.equal(typeof sBody.error, 'string');
  assert.deepEqual(sBody.features, []);
});

test('upstream 5xx responses and unavailable air-quality responses are never cached', async () => {
  await start(unusedProvider);
  delete process.env.OPENAQ_API_KEY;

  // Weather 503 then 200
  let weatherAttempts = 0;
  globalThis.fetch = (async () => {
    weatherAttempts += 1;
    if (weatherAttempts === 1) {
      return { ok: false, status: 503, json: async () => ({ error: 'down' }) };
    }
    return { ok: true, status: 200, json: async () => ({ current: { temperature_2m: 23 } }) };
  }) as unknown as typeof fetch;

  const w1 = await client('/api/context/weather?lat=-33.92&lon=18.42');
  assert.equal(w1.status, 503);
  const w2 = await client('/api/context/weather?lat=-33.92&lon=18.42');
  assert.equal(w2.status, 200);
  assert.equal(weatherAttempts, 2, 'weather 503 must not be cached');

  // Air-quality 500 -> unavailable, then 200 -> available
  let aqAttempts = 0;
  globalThis.fetch = (async () => {
    aqAttempts += 1;
    if (aqAttempts === 1) {
      return { ok: false, status: 500, json: async () => ({ error: 'boom' }) };
    }
    return { ok: true, status: 200, json: async () => ({ current: { us_aqi: 29, pm2_5: 5.2 } }) };
  }) as unknown as typeof fetch;

  const a1 = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
  assert.equal(((await a1.json()) as AirQualityTestResponse).status, 'unavailable');
  const a2 = await client('/api/context/air-quality?lat=-33.92&lon=18.42');
  assert.equal(((await a2.json()) as AirQualityTestResponse).status, 'available');
  assert.equal(aqAttempts, 2, 'unavailable air-quality response must not be cached');

  // Fires 503 -> empty FeatureCollection, then 200 -> live hotspot
  process.env.FIRMS_MAP_KEY = 'TESTKEY';
  try {
    let firesAttempts = 0;
    globalThis.fetch = (async () => {
      firesAttempts += 1;
      if (firesAttempts === 1) {
        return { ok: false, status: 503, text: async () => 'service unavailable' };
      }
      return {
        ok: true,
        status: 200,
        text: async () => 'latitude,longitude,bright_ti4,confidence\n-33.90,18.40,310,high',
      };
    }) as unknown as typeof fetch;

    const f1 = await client('/api/context/fires');
    assert.deepEqual(await f1.json(), { type: 'FeatureCollection', features: [] });
    const f2 = await client('/api/context/fires');
    assert.equal(((await f2.json()) as FiresTestResponse).features.length, 1);
    assert.equal(firesAttempts, 2, 'fires 503 degradation must not be cached');
  } finally {
    delete process.env.FIRMS_MAP_KEY;
  }

  // Seismic 502 then 200
  let seismicAttempts = 0;
  globalThis.fetch = (async () => {
    seismicAttempts += 1;
    if (seismicAttempts === 1) {
      return { ok: false, status: 502, json: async () => ({}) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        features: [{ geometry: { coordinates: [18.42, -33.92, 5] } }],
      }),
    };
  }) as unknown as typeof fetch;

  const s1 = await client('/api/context/seismic');
  assert.equal(s1.status, 502);
  const s2 = await client('/api/context/seismic');
  assert.equal(s2.status, 200);
  assert.equal(seismicAttempts, 2, 'seismic 502 must not be cached');
});

test('benchmark: records upstream call counts and cold vs warm latency across all four context endpoints', async (t) => {
  process.env.OPENAQ_API_KEY = 'TESTKEY';
  process.env.FIRMS_MAP_KEY = 'TESTKEY';
  try {
    await start(unusedProvider);

    const SIMULATED_UPSTREAM_MS = 40;
    const counts = {
      weather: 0,
      airQualityOpenMeteo: 0,
      airQualityOpenAq: 0,
      fires: 0,
      seismic: 0,
    };

    globalThis.fetch = (async (url: FetchUrlInput) => {
      const target = String(url);
      await new Promise((r) => setTimeout(r, SIMULATED_UPSTREAM_MS));

      if (target.startsWith('https://api.open-meteo.com/')) {
        counts.weather += 1;
        return { ok: true, status: 200, json: async () => ({ current: { temperature_2m: 22.1 } }) };
      }
      if (target.startsWith('https://air-quality-api.open-meteo.com/')) {
        counts.airQualityOpenMeteo += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ current: { time: '2026-12-26T06:00', us_aqi: 40, pm2_5: 8.0 } }),
        };
      }
      if (target.includes('/v3/locations?')) {
        counts.airQualityOpenAq += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              id: 'loc-bench',
              name: 'Bench Station',
              coordinates: { latitude: -33.92, longitude: 18.42 },
              datetimeLast: { utc: STATION_ISO(15 * 60 * 1000) },
            }],
          }),
        };
      }
      if (target.includes('/v3/locations/loc-bench/latest')) {
        counts.airQualityOpenAq += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            results: [{
              datetime: { utc: STATION_ISO(15 * 60 * 1000) },
              measurements: [{ parameter: 'pm25', value: 9.0 }],
            }],
          }),
        };
      }
      if (target.startsWith('https://firms.modaps.eosdis.nasa.gov/')) {
        counts.fires += 1;
        return {
          ok: true,
          status: 200,
          text: async () => 'latitude,longitude,bright_ti4,confidence\n-33.90,18.40,305,high',
        };
      }
      if (target.startsWith('https://earthquake.usgs.gov/')) {
        counts.seismic += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            features: [{ geometry: { coordinates: [18.42, -33.92, 5] } }],
          }),
        };
      }
      throw new Error(`Unexpected URL: ${target}`);
    }) as unknown as typeof fetch;

    const endpoints: Array<{ name: string; path: string }> = [
      { name: 'weather', path: '/api/context/weather?lat=-33.92&lon=18.42' },
      { name: 'air-quality', path: '/api/context/air-quality?lat=-33.92&lon=18.42' },
      { name: 'fires', path: '/api/context/fires' },
      { name: 'seismic', path: '/api/context/seismic' },
    ];

    for (const ep of endpoints) {
      // Cold burst: 5 concurrent requests coalesce into 1 upstream fetch set
      const coldStart = performance.now();
      const coldResponses = await Promise.all(Array.from({ length: 5 }, () => client(ep.path)));
      const coldMs = performance.now() - coldStart;
      for (const r of coldResponses) {
        assert.equal(r.status, 200);
        await r.json();
      }

      // Warm wave: 5 sequential requests hit cache with 0 upstream fetches
      const warmStart = performance.now();
      for (let i = 0; i < 5; i += 1) {
        const r = await client(ep.path);
        assert.equal(r.status, 200);
        await r.json();
      }
      const warmAvgMs = (performance.now() - warmStart) / 5;

      t.diagnostic(
        `[benchmark] ${ep.name}: cold_burst_5=${coldMs.toFixed(1)}ms, warm_avg=${warmAvgMs.toFixed(2)}ms`
      );
      assert.ok(
        warmAvgMs < coldMs,
        `${ep.name} warm average (${warmAvgMs.toFixed(2)}ms) must be faster than cold (${coldMs.toFixed(1)}ms)`
      );
    }

    assert.equal(counts.weather, 1, '10 weather requests must trigger only 1 upstream fetch');
    assert.equal(counts.airQualityOpenMeteo, 1, '10 air-quality requests must trigger only 1 Open-Meteo fetch');
    assert.equal(counts.airQualityOpenAq, 2, '10 air-quality requests must trigger only 1 OpenAQ location+latest pair');
    assert.equal(counts.fires, 1, '10 fires requests must trigger only 1 FIRMS fetch');
    assert.equal(counts.seismic, 1, '10 seismic requests must trigger only 1 USGS fetch');
    t.diagnostic(
      `[benchmark] upstream_calls_for_40_requests: weather=${counts.weather}, aq_openmeteo=${counts.airQualityOpenMeteo}, aq_openaq=${counts.airQualityOpenAq}, fires=${counts.fires}, seismic=${counts.seismic} (vs 60 uncached)`
    );
  } finally {
    delete process.env.OPENAQ_API_KEY;
    delete process.env.FIRMS_MAP_KEY;
  }
});
