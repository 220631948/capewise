/**
 * ============================================================
 * FILE: src/server/connectors/openAqV3Connector.test.ts
 * PURPOSE:
 *   Unit tests for the shared OpenAQ v3 connector covering Zod schema
 *   validation, shared v3 URL construction, pre-filtering/Haversine sorting,
 *   bounded per-grid-cell TTL caching, parallel candidate probing with second-batch
 *   fallback, `sensorsId`-to-parameter resolution, freshness gating, and the
 *   non-empty pollutant guard.
 * ============================================================
 */

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPENAQ_COMMERCIAL_LICENSE_ALLOWLIST,
  OPENAQ_DEFAULT_CACHE_TTL_MS,
  OPENAQ_DEFAULT_LOCATIONS_LIMIT,
  OPENAQ_LOCATION_CACHE_MAX_ENTRIES,
  OpenAqV3LatestResponseSchema,
  OpenAqV3LocationsResponseSchema,
  buildOpenAqV3LocationsUrl,
  clearOpenAqLocationCache,
  decodeOpenAqV3MeasuredStation,
  fetchMeasuredOpenAqStation,
  getOpenAqLocationCacheSize,
  resolveApprovedOpenAqLicense,
  selectEligibleOpenAqV3Locations,
  type OpenAqV3Location,
} from './openAqV3Connector.ts';

afterEach(() => {
  clearOpenAqLocationCache();
});

const NOW_MS = Date.parse('2026-12-29T12:00:00.000Z');
const FRESH_ISO = '2026-12-29T11:00:00.000Z';
const STALE_ISO = '2026-12-28T10:00:00.000Z';

const COMMERCIAL_LICENSE = {
  id: 1,
  name: 'CC BY 4.0',
  attribution: {
    name: 'City of Cape Town Air Quality',
    url: 'https://creativecommons.org/licenses/by/4.0/',
  },
  dateFrom: '2020-01-01T00:00:00.000Z',
  dateTo: null,
};

const BASE_LOCATION: OpenAqV3Location = {
  id: 2178,
  name: 'Table View Station',
  coordinates: { latitude: -33.9249, longitude: 18.4241 },
  datetimeLast: { utc: FRESH_ISO },
  provider: { id: 42, name: 'SAAQIS' },
  owner: { id: 7, name: 'City of Cape Town' },
  licenses: [COMMERCIAL_LICENSE],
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
  assert.equal(result.provider, 'SAAQIS');
  assert.equal(result.owner, 'City of Cape Town');
  assert.deepEqual(result.license, {
    id: 1,
    name: 'CC BY 4.0',
    attributionName: 'City of Cape Town Air Quality',
    attributionUrl: 'https://creativecommons.org/licenses/by/4.0/',
  });
  assert.equal(result.attribution, 'SAAQIS / City of Cape Town via OpenAQ (CC BY 4.0)');
  assert.notEqual(result.attribution, 'OpenAQ measured station');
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
  const locUrl = new URL(seenUrls[0]);
  assert.equal(locUrl.pathname, '/v3/locations');
  assert.equal(locUrl.searchParams.get('coordinates'), '-33.9249,18.4241');
  assert.equal(locUrl.searchParams.get('radius'), '10000');
  assert.equal(Number(locUrl.searchParams.get('limit')), OPENAQ_DEFAULT_LOCATIONS_LIMIT);
  assert.equal(locUrl.searchParams.has('sort'), false);
  assert.equal(locUrl.searchParams.has('order'), false);
  assert.match(seenUrls[1], /\/v3\/locations\/2178\/latest$/);
});

test('buildOpenAqV3LocationsUrl builds v3 query with multi-station limit and omits legacy sort/order', () => {
  const defaultUrl = new URL(buildOpenAqV3LocationsUrl({ lat: -33.9249, lon: 18.4241 }));
  assert.equal(defaultUrl.origin, 'https://api.openaq.org');
  assert.equal(defaultUrl.pathname, '/v3/locations');
  assert.equal(defaultUrl.searchParams.get('coordinates'), '-33.9249,18.4241');
  assert.equal(defaultUrl.searchParams.get('radius'), '10000');
  assert.equal(defaultUrl.searchParams.get('limit'), '25');
  assert.equal(defaultUrl.searchParams.has('sort'), false);
  assert.equal(defaultUrl.searchParams.has('order'), false);

  const customUrl = new URL(
    buildOpenAqV3LocationsUrl({ lat: -33.92, lon: 18.42, radiusMeters: 15_000, limit: 12 }),
  );
  assert.equal(customUrl.searchParams.get('radius'), '15000');
  assert.equal(customUrl.searchParams.get('limit'), '12');
  assert.equal(customUrl.searchParams.has('sort'), false);
  assert.equal(customUrl.searchParams.has('order'), false);
});

test('selectEligibleOpenAqV3Locations pre-filters by distance, supported sensors, and datetimeLast freshness, then sorts by Haversine distance', () => {
  const locations: OpenAqV3Location[] = [
    // Farther eligible (~4.45 km)
    {
      ...BASE_LOCATION,
      id: 301,
      name: 'Farther Valid',
      coordinates: { latitude: -33.9649, longitude: 18.4241 },
    },
    // Closest (0 km) but non-pollutant sensor only -> dropped
    {
      ...BASE_LOCATION,
      id: 302,
      name: 'Temp Only',
      sensors: [{ id: 1, parameter: { name: 'temperature' } }],
    },
    // Very close (~1.11 km) but stale datetimeLast -> dropped
    {
      ...BASE_LOCATION,
      id: 303,
      name: 'Stale Station',
      coordinates: { latitude: -33.9349, longitude: 18.4241 },
      datetimeLast: { utc: STALE_ISO },
    },
    // Beyond 10 km (~13.9 km) -> dropped
    {
      ...BASE_LOCATION,
      id: 304,
      name: 'Too Far',
      coordinates: { latitude: -34.0499, longitude: 18.4241 },
    },
    // Closer eligible (~2.22 km)
    {
      ...BASE_LOCATION,
      id: 305,
      name: 'Closer Valid',
      coordinates: { latitude: -33.9449, longitude: 18.4241 },
    },
    // Missing datetimeLast -> dropped
    {
      ...BASE_LOCATION,
      id: 306,
      name: 'Never Reported',
      datetimeLast: null,
    },
  ];

  const ranked = selectEligibleOpenAqV3Locations({
    queryLat: -33.9249,
    queryLon: 18.4241,
    locations,
    nowMs: NOW_MS,
  });

  assert.deepEqual(
    ranked.map((r) => r.location.id),
    [305, 301],
  );
  assert.ok(ranked[0].distanceKm < ranked[1].distanceKm);
});

test('fetchMeasuredOpenAqStation probes top 3 candidates in parallel and selects the closest valid station even if a farther one resolves first', async () => {
  const mkStation = (id: number, latOffset: number): OpenAqV3Location => ({
    id,
    name: `Station ${id}`,
    coordinates: { latitude: -33.9249 + latOffset, longitude: 18.4241 },
    datetimeLast: { utc: FRESH_ISO },
    provider: { id: 42, name: 'SAAQIS' },
    owner: { id: 7, name: 'City of Cape Town' },
    licenses: [COMMERCIAL_LICENSE],
    sensors: [{ id: id * 10, parameter: { name: 'pm25', units: 'µg/m³' } }],
  });

  // Deliberately unsorted in /v3/locations response
  const stations = [
    mkStation(3, 0.03), // ~3.3 km -> resolves fast & valid
    mkStation(1, 0.01), // ~1.1 km -> HTTP 500
    mkStation(2, 0.02), // ~2.2 km -> resolves slower & valid (should win over 3!)
  ];

  let inFlightLatest = 0;
  let maxConcurrentLatest = 0;
  const seenSignals = new Set<AbortSignal | null | undefined>();

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seenSignals.add(init?.signal);

    if (url.includes('/v3/locations?')) {
      return new Response(JSON.stringify({ results: stations }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    inFlightLatest += 1;
    maxConcurrentLatest = Math.max(maxConcurrentLatest, inFlightLatest);
    try {
      if (url.endsWith('/v3/locations/1/latest')) {
        await new Promise((r) => setTimeout(r, 15));
        return new Response('upstream error', { status: 500 });
      }
      if (url.endsWith('/v3/locations/2/latest')) {
        await new Promise((r) => setTimeout(r, 40));
        return new Response(
          JSON.stringify({
            results: [{ datetime: { utc: FRESH_ISO }, value: 11.1, sensorsId: 20, locationsId: 2 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/v3/locations/3/latest')) {
        await new Promise((r) => setTimeout(r, 5));
        return new Response(
          JSON.stringify({
            results: [{ datetime: { utc: FRESH_ISO }, value: 9.9, sensorsId: 30, locationsId: 3 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    } finally {
      inFlightLatest -= 1;
    }
  }) as unknown as typeof fetch;

  const result = await fetchMeasuredOpenAqStation({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    nowMs: NOW_MS,
    fetchImpl: mockFetch,
  });

  assert.ok(result !== null);
  assert.equal(result.stationId, 2, 'must pick closest valid station (2), not faster farther station (3)');
  assert.equal(result.parameters.pm25, 11.1);
  assert.equal(maxConcurrentLatest, 3, 'top 3 eligible candidates must be probed in parallel');
  assert.equal(seenSignals.size, 1, 'all requests must share a single AbortSignal timeout');
});

test('fetchMeasuredOpenAqStation runs one bounded second batch of up to 3 candidates when batch 1 fails and caps fan-out at 3', async () => {
  const mkStation = (id: number): OpenAqV3Location => ({
    id,
    name: `Station ${id}`,
    coordinates: { latitude: -33.9249 + id * 0.005, longitude: 18.4241 },
    datetimeLast: { utc: FRESH_ISO },
    provider: { id: 42, name: 'SAAQIS' },
    owner: { id: 7, name: 'City of Cape Town' },
    licenses: [COMMERCIAL_LICENSE],
    sensors: [{ id: id * 10, parameter: { name: 'pm25', units: 'µg/m³' } }],
  });

  const stations = [1, 2, 3, 4, 5, 6, 7].map(mkStation);
  const probedIds: number[] = [];
  let inFlightLatest = 0;
  let maxConcurrentLatest = 0;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/v3/locations?')) {
      return new Response(JSON.stringify({ results: stations }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const match = url.match(/\/v3\/locations\/(\d+)\/latest$/);
    assert.ok(match, `unexpected URL: ${url}`);
    const id = Number(match[1]);
    probedIds.push(id);

    inFlightLatest += 1;
    maxConcurrentLatest = Math.max(maxConcurrentLatest, inFlightLatest);
    try {
      await new Promise((r) => setTimeout(r, 10));
      // Batch 1 (1, 2, 3) all fail: 1 rejects, 2 returns stale, 3 returns HTTP 502
      if (id === 1) throw new Error('network error');
      if (id === 2) {
        return new Response(
          JSON.stringify({ results: [{ datetime: { utc: STALE_ISO }, value: 8.0, sensorsId: 20 }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (id === 3) return new Response('bad gateway', { status: 502 });
      // Batch 2 (4, 5, 6): 4 fails (empty), 5 succeeds, 6 succeeds
      if (id === 4) {
        return new Response(JSON.stringify({ results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          results: [{ datetime: { utc: FRESH_ISO }, value: id * 2.5, sensorsId: id * 10 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    } finally {
      inFlightLatest -= 1;
    }
  }) as unknown as typeof fetch;

  const result = await fetchMeasuredOpenAqStation({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    nowMs: NOW_MS,
    // Even if caller asks for >3, connector must enforce max 3 concurrent calls
    parallelCandidates: 10,
    fetchImpl: mockFetch,
  });

  assert.ok(result !== null);
  assert.equal(result.stationId, 5, 'closest valid station in batch 2 must win');
  assert.equal(result.parameters.pm25, 12.5);
  assert.ok(maxConcurrentLatest <= 3, `max concurrent /latest calls must be <= 3, got ${maxConcurrentLatest}`);
  assert.deepEqual(probedIds.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
  assert.equal(probedIds.includes(7), false, 'must stop after at most 2 bounded batches (6 stations)');
});

test('fetchMeasuredOpenAqStation caches sorted eligible locations per 0.01° grid cell with TTL expiry, bypassCache, and 256-entry LRU cap', async () => {
  let locationsCalls = 0;
  let latestCalls = 0;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/v3/locations?')) {
      locationsCalls += 1;
      return new Response(JSON.stringify({ results: [BASE_LOCATION] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    latestCalls += 1;
    return new Response(
      JSON.stringify({
        results: [{ datetime: { utc: FRESH_ISO }, value: 13.4, sensorsId: 3917, locationsId: 2178 }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  // 1. Cold miss -> calls /v3/locations + /latest
  const first = await fetchMeasuredOpenAqStation({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    nowMs: NOW_MS,
    fetchImpl: mockFetch,
  });
  assert.ok(first !== null);
  assert.equal(locationsCalls, 1);
  assert.equal(latestCalls, 1);
  assert.equal(getOpenAqLocationCacheSize(), 1);

  // 2. Repeat within same 0.01° grid cell (-33.92, 18.42) and within 15-min TTL -> skips /v3/locations
  const cached = await fetchMeasuredOpenAqStation({
    lat: -33.921,
    lon: 18.422,
    apiKey: 'demo-key',
    nowMs: NOW_MS + OPENAQ_DEFAULT_CACHE_TTL_MS - 1_000,
    fetchImpl: mockFetch,
  });
  assert.ok(cached !== null);
  assert.equal(locationsCalls, 1, 'cache hit must skip /v3/locations');
  assert.equal(latestCalls, 2, 'cache hit still fetches fresh /latest readings');

  // 3. bypassCache: true forces fresh /v3/locations lookup even within TTL
  const bypassed = await fetchMeasuredOpenAqStation({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    nowMs: NOW_MS + 1_000,
    bypassCache: true,
    fetchImpl: mockFetch,
  });
  assert.ok(bypassed !== null);
  assert.equal(locationsCalls, 2, 'bypassCache must force fresh /v3/locations call');
  assert.equal(latestCalls, 3);

  // 4. Past 15-minute TTL -> cache expires and /v3/locations is called again
  const afterExpiry = await fetchMeasuredOpenAqStation({
    lat: -33.9249,
    lon: 18.4241,
    apiKey: 'demo-key',
    nowMs: NOW_MS + OPENAQ_DEFAULT_CACHE_TTL_MS + 1,
    fetchImpl: mockFetch,
  });
  assert.ok(afterExpiry !== null);
  assert.equal(locationsCalls, 3, 'expired cache entry must trigger fresh /v3/locations call');

  // 5. Bounded cache cap (256 grid cells) prevents unbounded memory growth
  clearOpenAqLocationCache();
  const emptyFetch = (async () =>
    new Response(JSON.stringify({ results: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;

  for (let i = 0; i < OPENAQ_LOCATION_CACHE_MAX_ENTRIES + 20; i += 1) {
    const lat = -33.0 - i * 0.02;
    await fetchMeasuredOpenAqStation({
      lat,
      lon: 18.42,
      apiKey: 'demo-key',
      nowMs: NOW_MS,
      fetchImpl: emptyFetch,
    });
  }
  assert.equal(
    getOpenAqLocationCacheSize(),
    OPENAQ_LOCATION_CACHE_MAX_ENTRIES,
    'cache size must stay capped at OPENAQ_LOCATION_CACHE_MAX_ENTRIES',
  );
});

test('fail-closed commercial license allowlist rejects CC-BY-NC, restricted, expired, unknown, and missing licenses in both ranking and decoding', () => {
  assert.ok(OPENAQ_COMMERCIAL_LICENSE_ALLOWLIST.includes('CC BY 4.0'));
  assert.ok(OPENAQ_COMMERCIAL_LICENSE_ALLOWLIST.includes('CC0 1.0'));
  assert.ok(OPENAQ_COMMERCIAL_LICENSE_ALLOWLIST.includes('ODbL 1.0'));
  assert.ok(OPENAQ_COMMERCIAL_LICENSE_ALLOWLIST.includes('US Public Domain'));

  const validLatest = {
    results: [{ datetime: { utc: FRESH_ISO }, value: 10.4, sensorsId: 3917, locationsId: 2178 }],
  };

  const nonCompliantCases: Array<[string, OpenAqV3Location]> = [
    [
      'CC-BY-NC non-commercial',
      {
        ...BASE_LOCATION,
        id: 701,
        licenses: [{ id: 10, name: 'CC-BY-NC 4.0', dateTo: null }],
      },
    ],
    [
      'RESTRICTED license',
      {
        ...BASE_LOCATION,
        id: 702,
        licenses: [{ id: 11, name: 'RESTRICTED', dateTo: null }],
      },
    ],
    [
      'expired CC BY 4.0',
      {
        ...BASE_LOCATION,
        id: 703,
        licenses: [
          {
            id: 12,
            name: 'CC BY 4.0',
            dateFrom: '2020-01-01T00:00:00.000Z',
            dateTo: '2026-12-29T11:59:59.000Z',
          },
        ],
      },
    ],
    [
      'not-yet-active CC BY 4.0',
      {
        ...BASE_LOCATION,
        id: 704,
        licenses: [
          {
            id: 13,
            name: 'CC BY 4.0',
            dateFrom: '2026-12-30T00:00:00.000Z',
            dateTo: null,
          },
        ],
      },
    ],
    [
      'unknown custom license',
      {
        ...BASE_LOCATION,
        id: 705,
        licenses: [{ id: 14, name: 'Custom Municipal Academic Terms', dateTo: null }],
      },
    ],
    [
      'missing licenses property',
      (() => {
        const { licenses: _omitted, ...withoutLicenses } = BASE_LOCATION;
        void _omitted;
        return {
          ...withoutLicenses,
          id: 706,
        };
      })(),
    ],
    [
      'null licenses array',
      {
        ...BASE_LOCATION,
        id: 709,
        licenses: null,
      },
    ],
    [
      'empty licenses array',
      {
        ...BASE_LOCATION,
        id: 707,
        licenses: [],
      },
    ],
    [
      'active NC alongside active CC BY 4.0',
      {
        ...BASE_LOCATION,
        id: 708,
        licenses: [
          { id: 1, name: 'CC BY 4.0', dateTo: null },
          { id: 2, name: 'CC BY-NC-SA 4.0', dateTo: null },
        ],
      },
    ],
  ];

  for (const [label, loc] of nonCompliantCases) {
    assert.equal(
      resolveApprovedOpenAqLicense(loc, NOW_MS),
      null,
      `resolveApprovedOpenAqLicense must reject: ${label}`,
    );
    assert.equal(
      decodeOpenAqV3MeasuredStation({
        queryLat: -33.9249,
        queryLon: 18.4241,
        location: loc,
        latest: validLatest,
        nowMs: NOW_MS,
      }),
      null,
      `decodeOpenAqV3MeasuredStation must fail closed for: ${label}`,
    );
  }

  // Compliant candidate slightly farther (~2.2 km) must be selected over closer non-compliant stations
  const compliantFallback: OpenAqV3Location = {
    ...BASE_LOCATION,
    id: 799,
    name: 'Compliant Fallback Station',
    coordinates: { latitude: -33.9449, longitude: 18.4241 },
    provider: { id: 9, name: 'AirNow' },
    owner: { id: 9, name: 'AirNow' },
    licenses: [{ id: 5, name: 'US Public Domain', dateTo: null }],
  };

  const ranked = selectEligibleOpenAqV3Locations({
    queryLat: -33.9249,
    queryLon: 18.4241,
    locations: [...nonCompliantCases.map(([, loc]) => loc), compliantFallback],
    nowMs: NOW_MS,
  });

  assert.deepEqual(
    ranked.map((r) => r.location.id),
    [799],
    'only the compliant commercial-licensed station should survive ranking',
  );

  const decodedFallback = decodeOpenAqV3MeasuredStation({
    queryLat: -33.9249,
    queryLon: 18.4241,
    location: compliantFallback,
    latest: validLatest,
    nowMs: NOW_MS,
  });
  assert.ok(decodedFallback !== null);
  assert.equal(decodedFallback.provider, 'AirNow');
  assert.equal(decodedFallback.owner, 'AirNow');
  assert.equal(decodedFallback.license.name, 'US Public Domain');
  assert.equal(decodedFallback.attribution, 'AirNow via OpenAQ (US Public Domain)');
});

test('OpenAqV3LocationsResponseSchema preserves licenses, provider, and owner fields without stripping them', () => {
  const parsed = OpenAqV3LocationsResponseSchema.safeParse({
    results: [BASE_LOCATION],
  });
  assert.equal(parsed.success, true);
  if (!parsed.success) return;
  const loc = parsed.data.results[0];
  assert.equal(loc.provider?.name, 'SAAQIS');
  assert.equal(loc.owner?.name, 'City of Cape Town');
  assert.equal(loc.licenses?.[0]?.name, 'CC BY 4.0');
  assert.equal(
    typeof loc.licenses?.[0]?.attribution === 'object' ? loc.licenses[0].attribution?.name : null,
    'City of Cape Town Air Quality',
  );
});

test('docs/planning/08-licence-registry.json registers OpenAQ v3 as DATA-045 with commercial allowlist and mandatory attribution', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const raw = readFileSync(
    resolve(process.cwd(), 'docs/planning/08-licence-registry.json'),
    'utf8',
  );
  const registry = JSON.parse(raw) as {
    datasets?: Record<string, {
      id?: string;
      status?: string;
      licence?: string;
      reviewRequired?: boolean;
      commercialRights?: string;
      attribution?: string;
    }>;
  };
  const entry = registry.datasets?.['DATA-045'];
  assert.ok(entry, 'DATA-045 must be registered in docs/planning/08-licence-registry.json');
  assert.equal(entry.id, 'DATA-045');
  assert.equal(entry.status, 'open');
  assert.equal(entry.licence, 'open');
  assert.equal(entry.reviewRequired, false);
  assert.match(entry.commercialRights ?? '', /allowlist/i);
  assert.match(entry.attribution ?? '', /Required/i);
});
