/**
 * ============================================================
 * FILE: src/server/connectors/openAqV3Connector.test.ts
 * PURPOSE:
 *   Unit tests for the shared OpenAQ v3 connector covering Zod schema
 *   validation, `sensorsId`-to-parameter resolution, canonical Haversine
 *   distance calculation, freshness gating, and the non-empty pollutant guard.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPENAQ_DEFAULT_LOCATIONS_LIMIT,
  OPENAQ_DEFAULT_MAX_CANDIDATE_LOOKUPS,
  OpenAqV3LatestResponseSchema,
  OpenAqV3LocationsResponseSchema,
  buildOpenAqV3LocationsUrl,
  decodeOpenAqV3MeasuredStation,
  fetchMeasuredOpenAqStation,
  rankEligibleOpenAqV3Locations,
  type OpenAqV3Location,
} from './openAqV3Connector.ts';

const NOW_MS = Date.parse('2026-12-29T12:00:00.000Z');
const FRESH_ISO = '2026-12-29T11:00:00.000Z';
const STALE_ISO = '2026-12-28T10:00:00.000Z';

const BASE_LOCATION: OpenAqV3Location = {
  id: 2178,
  name: 'Table View Station',
  coordinates: { latitude: -33.9249, longitude: 18.4241 },
  datetimeLast: { utc: FRESH_ISO },
  sensors: [
    { id: 3917, name: 'pm25 µg/m³', parameter: { id: 2, name: 'pm25', units: 'µg/m³' } },
    { id: 3918, name: 'pm10 µg/m³', parameter: { id: 1, name: 'pm10', units: 'µg/m³' } },
    { id: 3919, name: 'no2 µg/m³', parameter: { id: 5, name: 'no2', units: 'µg/m³' } },
    { id: 3920, name: 'temperature °C', parameter: { id: 99, name: 'temperature', units: 'c' } },
  ],
};

test('decodes authentic OpenAQ v3 sensorsId readings accurately and ignores non-pollutant sensors', () => {
  const result = decodeOpenAqV3MeasuredStation({
    queryLat: -33.9249,
    queryLon: 18.4241,
    location: BASE_LOCATION,
    latest: {
      results: [
        { datetime: { utc: FRESH_ISO }, value: 9.4, sensorsId: 3917, locationsId: 2178 },
        { datetime: { utc: FRESH_ISO }, value: 21.8, sensorsId: 3918, locationsId: 2178 },
        { datetime: { utc: FRESH_ISO }, value: 24.5, sensorsId: 3920, locationsId: 2178 },
      ],
    },
    nowMs: NOW_MS,
  });

  assert.ok(result !== null);
  assert.equal(result.stationId, 2178);
  assert.equal(result.stationName, 'Table View Station');
  assert.equal(result.distanceKm, 0);
  assert.deepEqual(result.coordinates, [18.4241, -33.9249]);
  assert.equal(result.measuredAt, FRESH_ISO);
  assert.deepEqual(result.parameters, { pm25: 9.4, pm10: 21.8 });
  assert.equal(result.role, 'measured');
  assert.equal(result.attribution, 'OpenAQ measured station');
});

test('computes canonical Haversine distance and drops stations beyond 10 km', () => {
  // ~5.56 km north of query point (0.05 deg lat)
  const nearby = decodeOpenAqV3MeasuredStation({
    queryLat: -33.9249,
    queryLon: 18.4241,
    location: {
      ...BASE_LOCATION,
      coordinates: { latitude: -33.8749, longitude: 18.4241 },
    },
    latest: {
      results: [{ datetime: { utc: FRESH_ISO }, value: 12.1, sensorsId: 3917 }],
    },
    nowMs: NOW_MS,
  });
  assert.ok(nearby !== null);
  assert.ok(nearby.distanceKm > 5.4 && nearby.distanceKm < 5.7, `expected ~5.56km, got ${nearby.distanceKm}`);

  // ~13.9 km south of query point (0.125 deg lat)
  const distant = decodeOpenAqV3MeasuredStation({
    queryLat: -33.9249,
    queryLon: 18.4241,
    location: {
      ...BASE_LOCATION,
      coordinates: { latitude: -34.0499, longitude: 18.4241 },
    },
    latest: {
      results: [{ datetime: { utc: FRESH_ISO }, value: 12.1, sensorsId: 3917 }],
    },
    nowMs: NOW_MS,
  });
  assert.equal(distant, null);
});

test('returns null when zero finite pollutant readings exist (non-empty pollutant guard)', () => {
  const onlyNonPollutant = decodeOpenAqV3MeasuredStation({
    queryLat: -33.9249,
    queryLon: 18.4241,
    location: BASE_LOCATION,
    latest: {
      results: [{ datetime: { utc: FRESH_ISO }, value: 22.0, sensorsId: 3920 }],
    },
    nowMs: NOW_MS,
  });
  assert.equal(onlyNonPollutant, null);

  const emptyLatest = decodeOpenAqV3MeasuredStation({
    queryLat: -33.9249,
    queryLon: 18.4241,
    location: BASE_LOCATION,
    latest: { results: [] },
    nowMs: NOW_MS,
  });
  assert.equal(emptyLatest, null);

  const staleReading = decodeOpenAqV3MeasuredStation({
    queryLat: -33.9249,
    queryLon: 18.4241,
    location: BASE_LOCATION,
    latest: {
      results: [{ datetime: { utc: STALE_ISO }, value: 10.5, sensorsId: 3917 }],
    },
    nowMs: NOW_MS,
  });
  assert.equal(staleReading, null);
});

test('Zod schemas reject removed OpenAQ v2 nested measurements[] payloads', () => {
  const v2Payload = {
    results: [
      {
        datetime: { utc: FRESH_ISO },
        measurements: [{ parameter: 'pm25', value: 11.3 }],
      },
    ],
  };
  const parsedLatest = OpenAqV3LatestResponseSchema.safeParse(v2Payload);
  assert.equal(parsedLatest.success, false);

  const invalidLocations = OpenAqV3LocationsResponseSchema.safeParse({
    results: [{ id: 1, name: 'Missing Coords' }],
  });
  assert.equal(invalidLocations.success, false);
});

test('fetchMeasuredOpenAqStation calls v3 endpoints with X-API-Key and returns null on schema drift', async () => {
  const seenUrls: string[] = [];
  const seenKeys: Array<string | null> = [];

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    seenUrls.push(url);
    const hdrs = new Headers(init?.headers);
    seenKeys.push(hdrs.get('X-API-Key'));

    if (seenUrls.length === 1) {
      return new Response(JSON.stringify({ results: [BASE_LOCATION] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        results: [
          { datetime: { utc: FRESH_ISO }, value: 15.2, sensorsId: 3919, locationsId: 2178 },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const station = await fetchMeasuredOpenAqStation({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    nowMs: NOW_MS,
    fetchImpl: mockFetch,
  });

  assert.ok(station !== null);
  assert.equal(station.parameters.no2, 15.2);
  assert.equal(seenUrls.length, 2);
  assert.deepEqual(seenKeys, ['demo-key', 'demo-key']);
  assert.equal(
    seenUrls[0],
    `https://api.openaq.org/v3/locations?coordinates=-33.9249,18.4241&radius=10000&limit=${OPENAQ_DEFAULT_LOCATIONS_LIMIT}`,
  );
  assert.doesNotMatch(seenUrls[0], /[?&](sort|order)=/);
  assert.match(seenUrls[1], /\/v3\/locations\/2178\/latest$/);
});

test('buildOpenAqV3LocationsUrl formats v3 query parameters without legacy sort or order', () => {
  const defaultUrl = buildOpenAqV3LocationsUrl({ lat: -33.9249, lon: 18.4241 });
  assert.equal(
    defaultUrl,
    'https://api.openaq.org/v3/locations?coordinates=-33.9249,18.4241&radius=10000&limit=15',
  );
  assert.doesNotMatch(defaultUrl, /[?&](sort|order)=/);

  const customUrl = buildOpenAqV3LocationsUrl({
    lat: -33.92,
    lon: 18.42,
    radiusMeters: 25_000,
    limit: 20,
  });
  assert.equal(
    customUrl,
    'https://api.openaq.org/v3/locations?coordinates=-33.92,18.42&radius=25000&limit=20',
  );
});

test('rankEligibleOpenAqV3Locations filters distant, stale, and sensor-poor stations and sorts by Haversine distance', () => {
  const locations: OpenAqV3Location[] = [
    {
      ...BASE_LOCATION,
      id: 1,
      name: 'Far Valid Station (~6.7km)',
      coordinates: { latitude: -33.8649, longitude: 18.4241 },
    },
    {
      ...BASE_LOCATION,
      id: 2,
      name: 'Stale Nearest Station (0km)',
      coordinates: { latitude: -33.9249, longitude: 18.4241 },
      datetimeLast: { utc: STALE_ISO },
    },
    {
      ...BASE_LOCATION,
      id: 3,
      name: 'Weather-Only Nearest Station (0.5km)',
      coordinates: { latitude: -33.9204, longitude: 18.4241 },
      sensors: [
        { id: 9001, name: 'temperature °C', parameter: { id: 99, name: 'temperature', units: 'c' } },
      ],
    },
    {
      ...BASE_LOCATION,
      id: 4,
      name: 'Beyond 10km Station (~13.9km)',
      coordinates: { latitude: -34.0499, longitude: 18.4241 },
    },
    {
      ...BASE_LOCATION,
      id: 5,
      name: 'Closer Valid Station (~2.2km)',
      coordinates: { latitude: -33.9049, longitude: 18.4241 },
    },
  ];

  const ranked = rankEligibleOpenAqV3Locations({
    queryLat: -33.9249,
    queryLon: 18.4241,
    locations,
    nowMs: NOW_MS,
  });

  assert.deepEqual(
    ranked.map((loc) => loc.id),
    [5, 1],
  );
});

test('fetchMeasuredOpenAqStation falls back across stale, sensor-poor, HTTP error, and v2-drift candidates', async () => {
  const seenUrls: string[] = [];

  const locations: OpenAqV3Location[] = [
    {
      ...BASE_LOCATION,
      id: 101,
      name: 'Nearest Stale Station',
      coordinates: { latitude: -33.9249, longitude: 18.4241 },
      datetimeLast: { utc: STALE_ISO },
    },
    {
      ...BASE_LOCATION,
      id: 102,
      name: 'Weather-Only Station',
      coordinates: { latitude: -33.9255, longitude: 18.4241 },
      sensors: [{ id: 1020, parameter: { name: 'humidity' } }],
    },
    {
      ...BASE_LOCATION,
      id: 103,
      name: 'HTTP 500 Candidate (~1.1km)',
      coordinates: { latitude: -33.9149, longitude: 18.4241 },
      sensors: [{ id: 1030, parameter: { name: 'pm25' } }],
    },
    {
      ...BASE_LOCATION,
      id: 104,
      name: 'Schema Drift Candidate (~2.2km)',
      coordinates: { latitude: -33.9049, longitude: 18.4241 },
      sensors: [{ id: 1040, parameter: { name: 'pm25' } }],
    },
    {
      ...BASE_LOCATION,
      id: 105,
      name: 'Valid Fallback Station (~3.3km)',
      coordinates: { latitude: -33.8949, longitude: 18.4241 },
      sensors: [{ id: 1050, parameter: { name: 'pm10' } }],
    },
  ];

  const mockFetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString();
    seenUrls.push(url);

    if (url.includes('/v3/locations?')) {
      return new Response(JSON.stringify({ results: locations }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/v3/locations/103/latest')) {
      return new Response('upstream error', { status: 500 });
    }
    if (url.endsWith('/v3/locations/104/latest')) {
      return new Response(
        JSON.stringify({
          results: [{ datetime: { utc: FRESH_ISO }, measurements: [{ parameter: 'pm25', value: 10 }] }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/v3/locations/105/latest')) {
      return new Response(
        JSON.stringify({
          results: [{ datetime: { utc: FRESH_ISO }, value: 19.6, sensorsId: 1050, locationsId: 105 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as unknown as typeof fetch;

  const station = await fetchMeasuredOpenAqStation({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    nowMs: NOW_MS,
    fetchImpl: mockFetch,
  });

  assert.ok(station !== null);
  assert.equal(station.stationId, 105);
  assert.equal(station.stationName, 'Valid Fallback Station (~3.3km)');
  assert.deepEqual(station.parameters, { pm10: 19.6 });
  assert.deepEqual(seenUrls.slice(1), [
    'https://api.openaq.org/v3/locations/103/latest',
    'https://api.openaq.org/v3/locations/104/latest',
    'https://api.openaq.org/v3/locations/105/latest',
  ]);
});

test('fetchMeasuredOpenAqStation enforces bounded /latest candidate lookups (default 5)', async () => {
  const seenUrls: string[] = [];
  const locations: OpenAqV3Location[] = Array.from({ length: 8 }, (_, idx) => ({
    ...BASE_LOCATION,
    id: 300 + idx,
    name: `Candidate ${idx}`,
    coordinates: { latitude: -33.9249 + idx * 0.005, longitude: 18.4241 },
    sensors: [{ id: 3000 + idx, parameter: { name: 'pm25' } }],
  }));

  const mockFetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString();
    seenUrls.push(url);
    if (url.includes('/v3/locations?')) {
      return new Response(JSON.stringify({ results: locations }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    // Every /latest response returns empty results so fallback keeps advancing until bound
    return new Response(JSON.stringify({ results: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;

  const station = await fetchMeasuredOpenAqStation({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    nowMs: NOW_MS,
    fetchImpl: mockFetch,
  });

  assert.equal(station, null);
  assert.equal(seenUrls.length, 1 + OPENAQ_DEFAULT_MAX_CANDIDATE_LOOKUPS);
  assert.equal(OPENAQ_DEFAULT_MAX_CANDIDATE_LOOKUPS, 5);
});
