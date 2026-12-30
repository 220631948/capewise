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
  OpenAqV3LatestResponseSchema,
  OpenAqV3LocationsResponseSchema,
  decodeOpenAqV3MeasuredStation,
  fetchMeasuredOpenAqStation,
  fetchOpenAqStationResult,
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
  assert.deepEqual(result.units, { pm25: 'µg/m³', pm10: 'µg/m³' });
  assert.equal(result.unit, 'µg/m³');
  assert.equal(result.role, 'measured');
  assert.equal(result.attribution, 'OpenAQ measured station');
});

test('preserves mixed sensor-reported pollutant units (ppm/ppb/µg/m³) instead of hardcoding µg/m³', () => {
  const mixedLocation: OpenAqV3Location = {
    ...BASE_LOCATION,
    sensors: [
      { id: 3917, name: 'pm25 µg/m³', parameter: { id: 2, name: 'pm25', units: 'µg/m³' } },
      { id: 3919, name: 'no2 ppb', parameter: { id: 5, name: 'no2', units: 'ppb' } },
      { id: 3921, name: 'co ppm', parameter: { id: 8, name: 'co', units: 'ppm' } },
      { id: 3922, name: 'o3', parameter: { id: 3, name: 'o3' } },
    ],
  };

  const result = decodeOpenAqV3MeasuredStation({
    queryLat: -33.9249,
    queryLon: 18.4241,
    location: mixedLocation,
    latest: {
      results: [
        { datetime: { utc: FRESH_ISO }, value: 9.4, sensorsId: 3917, locationsId: 2178 },
        { datetime: { utc: FRESH_ISO }, value: 18.0, sensorsId: 3919, locationsId: 2178 },
        { datetime: { utc: FRESH_ISO }, value: 0.4, sensorsId: 3921, locationsId: 2178 },
        { datetime: { utc: FRESH_ISO }, value: 42.0, sensorsId: 3922, locationsId: 2178 },
      ],
    },
    nowMs: NOW_MS,
  });

  assert.ok(result !== null);
  assert.deepEqual(result.parameters, { pm25: 9.4, no2: 18.0, co: 0.4, o3: 42.0 });
  assert.deepEqual(result.units, { pm25: 'µg/m³', no2: 'ppb', co: 'ppm' });
  assert.equal(result.unit, null, 'mixed sensor units must not collapse to hardcoded µg/m³');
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
  assert.match(seenUrls[1], /\/v3\/locations\/2178\/latest$/);
});

test('fetchOpenAqStationResult surfaces warnings for non-OK responses, Zod failures, and fetch timeouts', async () => {
  // 1. Non-OK /locations
  const nonOkRes = await fetchOpenAqStationResult({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    fetchImpl: (async () => new globalThis.Response('rate limited', { status: 429 })) as unknown as typeof fetch,
  });
  assert.equal(nonOkRes.station, null);
  assert.equal(nonOkRes.reason, 'upstream_error');
  assert.match(nonOkRes.warning ?? '', /OpenAQ: locations returned HTTP 429/);

  // 2. Zod parse failure on /latest
  let callCount = 0;
  const schemaFailRes = await fetchOpenAqStationResult({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    fetchImpl: (async () => {
      callCount += 1;
      if (callCount === 1) {
        return new globalThis.Response(JSON.stringify({ results: [BASE_LOCATION] }), { status: 200 });
      }
      return new globalThis.Response(JSON.stringify({ results: [{ measurements: [] }] }), { status: 200 });
    }) as unknown as typeof fetch,
  });
  assert.equal(schemaFailRes.station, null);
  assert.equal(schemaFailRes.reason, 'upstream_error');
  assert.match(schemaFailRes.warning ?? '', /OpenAQ: latest payload failed schema validation/);

  // 3. TimeoutError throw
  const timeoutRes = await fetchOpenAqStationResult({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    fetchImpl: (async () => {
      throw new DOMException('timed out', 'TimeoutError');
    }) as unknown as typeof fetch,
  });
  assert.equal(timeoutRes.station, null);
  assert.equal(timeoutRes.reason, 'timeout');
  assert.match(timeoutRes.warning ?? '', /OpenAQ: locations request failed/);
});
