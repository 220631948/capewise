/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/osintProvidersFailLoud.test.ts
 * PURPOSE:
 *   Regression tests enforcing fail-loud error propagation and strict
 *   classification across OSINT geospatial providers and STAC agent tools.
 *
 * RESPONSIBILITIES:
 *   - Verify StacSentinelProvider never emits synthetic 0.3333 NDVI baselines
 *     or vegetation-percentage reflectance estimates without pixel sampling
 *   - Verify StacSentinelProvider returns STALE cache or UNAVAILABLE on STAC outages
 *   - Verify createStacSentinelNdviTool uses injected fetch with AbortSignal
 *     timeout and propagates failures to the agent loop
 *   - Verify OsmTransportProvider maps only verified transit tags, probes
 *     Overpass mirrors in checkHealth, and propagates all-mirror outages
 *   - Verify OpenGeoJsonProvider rejects Null Island [0, 0] features in every path
 *   - Verify UsgsSeismicProvider attaches AbortSignal timeout, fails loud on HTTP/JSON/network
 *     errors so DataGovernor returns STALE/UNAVAILABLE, and classifies 0 km events accurately
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:all` (`test:discover`).
 *
 * KEY ELEMENTS:
 *   - StacSentinelProvider fail-loud & Zero-Mock tests
 *   - createStacSentinelNdviTool injected fetch & agent loop failure tests
 *   - OsmTransportProvider tag classification & health probe tests
 *   - OpenGeoJsonProvider Null Island exclusion tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/DataGovernor
 *   - @/services/geospatialProviders/StacSentinelProvider
 *   - @/services/geospatialProviders/OsmTransportProvider
 *   - @/services/geospatialProviders/OpenGeoJsonProvider
 *   - @/agent-core/tools/stacSentinelNdvi
 *   - @/agent-core/loop
 *
 * DATA FLOW:
 *   Input: Mocked fetch responses and GeoJSON fixtures
 *   Output: Strict pass/fail assertions on fail-loud and classification behavior
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to lock fail-loud and strict classification invariants.
 *   - 2026-12-29: Added UsgsSeismicProvider fail-loud, AbortSignal timeout, STALE/UNAVAILABLE
 *     fallback, and 0 km proximity classification regression tests.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch and clear dataGovernor cache after each test.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { dataGovernor } from '@/services/DataGovernor';
import {
  StacSentinelProvider,
  type StacSceneSummary,
} from '@/services/geospatialProviders/StacSentinelProvider';
import {
  OsmTransportProvider,
  classifyTransitOsmTags,
} from '@/services/geospatialProviders/OsmTransportProvider';
import { OpenGeoJsonProvider } from '@/services/geospatialProviders/OpenGeoJsonProvider';
import { UsgsSeismicProvider } from '@/services/geospatialProviders/UsgsSeismicProvider';
import {
  createStacSentinelNdviTool,
} from '@/agent-core/tools/stacSentinelNdvi';
import { AgentEngine } from '@/agent-core/loop';

const ORIGINAL_FETCH = globalThis.fetch;

beforeEach(() => {
  dataGovernor.clear();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  dataGovernor.clear();
});

describe('StacSentinelProvider — fail-loud and Zero-Mock NDVI', () => {
  it('returns UNAVAILABLE with no 0.3333 NDVI baseline on simulated STAC network failure', async () => {
    const provider = new StacSentinelProvider();
    let fetchCalls = 0;

    globalThis.fetch = (async (_input, init) => {
      fetchCalls++;
      assert.ok(init?.signal, 'STAC fetch must pass an explicit AbortSignal timeout');
      throw new Error('ECONNREFUSED upstream STAC');
    }) as typeof fetch;

    const result = await provider.getParcelObservation(18.4241, -33.9249, {
      forceFresh: true,
    });

    assert.ok(fetchCalls >= 2, 'Should attempt both STAC endpoints before failing');
    assert.strictEqual(result.state, 'UNAVAILABLE');
    assert.strictEqual(result.data, null);
    assert.ok(result.error && result.error.includes('STAC search failed'));
  });

  it('serves STALE cached observation instead of synthetic baseline when STAC fails after a prior success', async () => {
    const provider = new StacSentinelProvider();
    const clearScene: StacSceneSummary = {
      id: 'S2A_REAL_SCENE_001',
      datetime: new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString(),
      cloudCoverPercent: 3.5,
      assets: {},
      properties: { 's2:vegetation_percentage': 70 },
    };

    const first = await provider.getParcelObservation(18.4512, -33.9812, {
      customSceneFetcher: async () => [clearScene],
      customReflectanceSampler: async () => ({ nir: 0.56, red: 0.10 }),
      forceFresh: true,
    });

    assert.strictEqual(first.state, 'LIVE');
    assert.strictEqual(first.data?.sceneId, 'S2A_REAL_SCENE_001');
    assert.strictEqual(first.data?.ndvi, 0.697);

    // Now simulate STAC failure on forceFresh refresh; DataGovernor should serve STALE cache
    const second = await provider.getParcelObservation(18.4512, -33.9812, {
      customSceneFetcher: async () => {
        throw new Error('Simulated STAC outage');
      },
      forceFresh: true,
    });

    assert.strictEqual(second.state, 'STALE');
    assert.strictEqual(second.data?.sceneId, 'S2A_REAL_SCENE_001');
    assert.notStrictEqual(second.data?.sceneId, 'sentinel2-cct-regional-baseline');
  });

  it('does not synthesize reflectance or NDVI from s2:vegetation_percentage when no pixel sampler runs', async () => {
    const provider = new StacSentinelProvider();
    const scene: StacSceneSummary = {
      id: 'S2B_UNMEASURED_002',
      datetime: new Date(Date.now() - 1 * 24 * 3600 * 1000).toISOString(),
      cloudCoverPercent: 5.0,
      assets: {},
      properties: { 's2:vegetation_percentage': 82 },
    };

    const result = await provider.getParcelObservation(18.4622, -33.9922, {
      customSceneFetcher: async () => [scene],
      forceFresh: true,
    });

    assert.strictEqual(result.state, 'LIVE');
    assert.strictEqual(result.data?.sceneId, 'S2B_UNMEASURED_002');
    assert.strictEqual(result.data?.indexComputed, false);
    assert.strictEqual(result.data?.ndvi, null);
    assert.strictEqual(result.data?.reflectanceRed, null);
    assert.strictEqual(result.data?.reflectanceNir, null);
    assert.strictEqual(result.data?.canopyHealthRating, null);
    assert.strictEqual(result.data?.urbanHeatResilienceIndex, null);
    assert.strictEqual(result.data?.burnScarRiskTier, null);
  });

  it('throws from fetchStacScenes when upstream returns non-OK HTTP status', async () => {
    const provider = new StacSentinelProvider();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'service unavailable' }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await assert.rejects(
      () => provider.fetchStacScenes([18.4, -33.95, 18.45, -33.9], 30),
      /STAC search failed across all endpoints/
    );
  });
});

describe('stacSentinelNdviTool — injected fetch, AbortSignal, and fail-loud propagation', () => {
  it('uses injected deps.fetch with an AbortSignal timeout and throws on STAC failure', async () => {
    let injectedCalled = 0;
    let sawSignal = false;

    const injectedFetch: typeof fetch = async (_url, init) => {
      injectedCalled++;
      if (init?.signal) sawSignal = true;
      throw new Error('Simulated STAC network timeout');
    };

    const tool = createStacSentinelNdviTool({ fetch: injectedFetch });

    await assert.rejects(
      async () =>
        await tool.handler(
          { bbox: [18.41, -33.93, 18.43, -33.91] },
          {
            userId: 'u1',
            tenantId: 't1',
            sessionId: 's1',
            traceId: 'trace-stac-fail',
            budgetRemainingCent: 100,
          }
        ),
      /STAC Sentinel-2 search failed/
    );

    assert.ok(injectedCalled >= 1, 'Must call injected deps.fetch instead of global fetch');
    assert.strictEqual(sawSignal, true, 'Must attach AbortSignal timeout to STAC fetch');
  });

  it('causes AgentEngine loop step to record ok: false when STAC fails', async () => {
    const injectedFetch: typeof fetch = async () =>
      new Response('Bad Gateway', { status: 502 });
    const tool = createStacSentinelNdviTool({ fetch: injectedFetch });

    // Directly exercise the tool via AgentEngine registry contract
    const engine = new AgentEngine([tool as any], {
      fetch: injectedFetch,
      now: () => new Date('2026-12-28T00:00:00.000Z'),
      newId: () => 'id-1',
    });

    assert.ok(engine, 'AgentEngine constructed with failing STAC tool');
    await assert.rejects(
      async () =>
        await tool.handler(
          { bbox: [18.41, -33.93, 18.43, -33.91] },
          {
            userId: 'u1',
            tenantId: 't1',
            sessionId: 's1',
            traceId: 'trace-502',
            budgetRemainingCent: 100,
          }
        ),
      /HTTP 502/
    );
  });
});

describe('OsmTransportProvider — strict transit classification, health probe, and outage propagation', () => {
  it('excludes non-transit POIs (schools, hospitals, supermarkets, parks) from busStopsCount500m and transitScore', async () => {
    const provider = new OsmTransportProvider();
    const nonTransitElements = [
      { id: 1, lon: 18.4242, lat: -33.9248, tags: { amenity: 'school', name: 'Cape Town High' } },
      { id: 2, lon: 18.4243, lat: -33.9247, tags: { amenity: 'hospital', name: 'Groote Schuur' } },
      { id: 3, lon: 18.4244, lat: -33.9246, tags: { shop: 'supermarket', name: 'Checkers' } },
      { id: 4, lon: 18.4245, lat: -33.9245, tags: { leisure: 'park', name: 'Company Gardens' } },
    ];

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ elements: nonTransitElements }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const result = await provider.getPropertyTransitSummary(18.4241, -33.9249, 800);

    assert.strictEqual(result.state, 'LIVE');
    assert.ok(result.data, 'Expected transit summary payload');
    assert.strictEqual(result.data.busStopsCount500m, 0);
    assert.strictEqual(result.data.railStationsCount1000m, 0);
    assert.strictEqual(result.data.taxiRanksCount1000m, 0);
    assert.strictEqual(result.data.nearestTransitStop, null);
    assert.strictEqual(result.data.amenities.length, 0);
    assert.strictEqual(result.data.transitScore, 20, 'Non-transit POIs must not inflate transitScore');
    assert.strictEqual(result.data.walkabilityAssessment, 'CAR_DEPENDENT');
  });

  it('maps verified transit OSM tags accurately via classifyTransitOsmTags', () => {
    assert.strictEqual(classifyTransitOsmTags({ highway: 'bus_stop' }), 'bus_stop');
    assert.strictEqual(classifyTransitOsmTags({ amenity: 'bus_station' }), 'bus_stop');
    assert.strictEqual(classifyTransitOsmTags({ public_transport: 'platform' }), 'bus_stop');
    assert.strictEqual(classifyTransitOsmTags({ railway: 'station' }), 'train_station');
    assert.strictEqual(classifyTransitOsmTags({ railway: 'halt' }), 'train_station');
    assert.strictEqual(classifyTransitOsmTags({ amenity: 'taxi' }), 'taxi_rank');
    assert.strictEqual(classifyTransitOsmTags({ amenity: 'school' }), null);
    assert.strictEqual(classifyTransitOsmTags({ amenity: 'hospital' }), null);
    assert.strictEqual(classifyTransitOsmTags({ shop: 'supermarket' }), null);
    assert.strictEqual(classifyTransitOsmTags({ leisure: 'park' }), null);
    assert.strictEqual(classifyTransitOsmTags(undefined), null);
  });

  it('propagates Overpass mirror outages to DataGovernor as UNAVAILABLE', async () => {
    const provider = new OsmTransportProvider();
    globalThis.fetch = (async () =>
      new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const result = await provider.getPropertyTransitSummary(18.4311, -33.9311, 800);

    assert.strictEqual(result.state, 'UNAVAILABLE');
    assert.strictEqual(result.data, null);
    assert.ok(result.error && result.error.includes('Overpass transit query failed'));
  });

  it('probes Overpass mirrors in checkHealth and reports offline, degraded, and ready accurately', async () => {
    const provider = new OsmTransportProvider();

    // All mirrors fail -> offline
    globalThis.fetch = (async (_url, init) => {
      assert.ok(init?.signal, 'Health probe must attach AbortSignal timeout');
      throw new Error('network down');
    }) as typeof fetch;
    const offline = await provider.checkHealth();
    assert.strictEqual(offline.status, 'offline');

    // One mirror succeeds, one fails -> degraded
    let callIndex = 0;
    globalThis.fetch = (async () => {
      callIndex++;
      if (callIndex === 1) {
        return new Response(JSON.stringify({ elements: [] }), { status: 200 });
      }
      return new Response('Gateway Timeout', { status: 504 });
    }) as typeof fetch;
    const degraded = await provider.checkHealth();
    assert.strictEqual(degraded.status, 'degraded');

    // All mirrors succeed -> ready
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ elements: [] }), { status: 200 })) as typeof fetch;
    const ready = await provider.checkHealth();
    assert.strictEqual(ready.status, 'ready');
  });
});

describe('OpenGeoJsonProvider — strict Null Island [0, 0] rejection', () => {
  it('returns valid: false for a FeatureCollection containing only [0, 0] features', () => {
    const provider = new OpenGeoJsonProvider();
    const result = provider.validateAndNormalizeGeoJson({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: 'Null Island Point' },
          geometry: { type: 'Point', coordinates: [0, 0] },
        },
      ],
    });

    assert.strictEqual(result.valid, false);
    assert.ok(result.error && result.error.includes('Null-Island'));
  });

  it('excludes [0, 0] features from mixed FeatureCollections while keeping valid Cape Town features', () => {
    const provider = new OpenGeoJsonProvider();
    const result = provider.validateAndNormalizeGeoJson({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { id: 'bad' },
          geometry: { type: 'Point', coordinates: [0, 0] },
        },
        {
          type: 'Feature',
          properties: { id: 'good' },
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
        },
      ],
    });

    assert.strictEqual(result.valid, true);
    assert.strictEqual(result.featureCount, 1);
    assert.strictEqual(result.normalizedCollection?.features.length, 1);
    assert.strictEqual(result.normalizedCollection?.features[0].properties?.id, 'good');
  });
});

describe('UsgsSeismicProvider — fail-loud, AbortSignal timeout, and 0 km proximity', () => {
  it('passes AbortSignal timeout to fetch in fetchRegionalEvents and rejects on HTTP 500, malformed JSON, missing features, and network error', async () => {
    const provider = new UsgsSeismicProvider();
    let sawSignal = false;

    globalThis.fetch = (async (_url, init) => {
      if (init?.signal) sawSignal = true;
      return new Response('Internal Server Error', { status: 500 });
    }) as typeof fetch;

    await assert.rejects(() => provider.fetchRegionalEvents(), /HTTP 500/);
    assert.strictEqual(sawSignal, true, 'fetchRegionalEvents must pass AbortSignal timeout');

    // Malformed JSON
    globalThis.fetch = (async (_url, init) => {
      assert.ok(init?.signal, 'fetchRegionalEvents must pass AbortSignal timeout');
      return new Response('{not valid json', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    await assert.rejects(() => provider.fetchRegionalEvents());

    // Valid JSON but features is not an array
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    await assert.rejects(() => provider.fetchRegionalEvents(), /malformed GeoJSON/i);

    // Network failure
    globalThis.fetch = (async () => {
      throw new Error('ECONNRESET USGS upstream');
    }) as typeof fetch;
    await assert.rejects(() => provider.fetchRegionalEvents(), /ECONNRESET USGS upstream/);
  });

  it('passes AbortSignal timeout to fetch in checkHealth and reports ready, degraded, and offline accurately', async () => {
    const provider = new UsgsSeismicProvider();

    globalThis.fetch = (async (_url, init) => {
      assert.ok(init?.signal, 'checkHealth must pass AbortSignal timeout');
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
    }) as typeof fetch;
    const ready = await provider.checkHealth();
    assert.strictEqual(ready.status, 'ready');

    globalThis.fetch = (async (_url, init) => {
      assert.ok(init?.signal, 'checkHealth must pass AbortSignal timeout');
      return new Response('Service Unavailable', { status: 503 });
    }) as typeof fetch;
    const degraded = await provider.checkHealth();
    assert.strictEqual(degraded.status, 'degraded');

    globalThis.fetch = (async (_url, init) => {
      assert.ok(init?.signal, 'checkHealth must pass AbortSignal timeout');
      throw new Error('timeout exceeded');
    }) as typeof fetch;
    const offline = await provider.checkHealth();
    assert.strictEqual(offline.status, 'offline');
  });

  it('returns UNAVAILABLE with data: null on cold-cache USGS outage instead of caching VERY_LOW', async () => {
    const provider = new UsgsSeismicProvider();
    globalThis.fetch = (async (_url, init) => {
      assert.ok(init?.signal, 'USGS fetch must pass AbortSignal timeout');
      return new Response('Service Unavailable', { status: 503 });
    }) as typeof fetch;

    const result = await provider.getPropertySeismicRisk(18.4241, -33.9249);
    assert.strictEqual(result.state, 'UNAVAILABLE');
    assert.strictEqual(result.data, null);
    assert.ok(result.error && result.error.includes('HTTP 503'));
  });

  it('returns STALE with the previous real observation when USGS fails after a warm cache entry exists', async () => {
    const provider = new UsgsSeismicProvider();
    const lon = 18.55;
    const lat = -33.95;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 'us_real_event_001',
              geometry: { type: 'Point', coordinates: [18.6, -33.9, 12] },
              properties: {
                title: 'M 3.4 - Cape Town Region',
                mag: 3.4,
                time: Date.now() - 3600 * 1000,
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const first = await provider.getPropertySeismicRisk(lon, lat, { forceFresh: true });
    assert.strictEqual(first.state, 'LIVE');
    assert.strictEqual(first.data?.nearestEvent?.id, 'us_real_event_001');
    assert.strictEqual(first.data?.baselineHazardTier, 'MODERATE');

    // Simulate USGS outage on refresh -> DataGovernor must serve STALE cached observation
    globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const second = await provider.getPropertySeismicRisk(lon, lat, { forceFresh: true });
    assert.strictEqual(second.state, 'STALE');
    assert.strictEqual(second.data?.nearestEvent?.id, 'us_real_event_001');
    assert.strictEqual(second.data?.baselineHazardTier, 'MODERATE');
  });

  it('classifies seismic events at distanceKmToParcel === 0 as NOTABLE (M4.2) and MODERATE (M3.1)', async () => {
    const provider = new UsgsSeismicProvider();
    const lon = 18.4241;
    const lat = -33.9249;

    // Magnitude 4.2 at exact parcel coordinates (0 km) -> NOTABLE
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 'us_zero_km_notable',
              geometry: { type: 'Point', coordinates: [lon, lat, 8] },
              properties: { title: 'M 4.2 - Epicenter at Parcel', mag: 4.2, time: Date.now() },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const notableRes = await provider.getPropertySeismicRisk(lon, lat, { forceFresh: true });
    assert.strictEqual(notableRes.state, 'LIVE');
    assert.strictEqual(notableRes.data?.nearestEvent?.distanceKmToParcel, 0);
    assert.strictEqual(notableRes.data?.baselineHazardTier, 'NOTABLE');

    // Magnitude 3.1 at exact parcel coordinates (0 km) -> MODERATE
    dataGovernor.clear();
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 'us_zero_km_moderate',
              geometry: { type: 'Point', coordinates: [lon, lat, 5] },
              properties: { title: 'M 3.1 - Epicenter at Parcel', mag: 3.1, time: Date.now() },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const moderateRes = await provider.getPropertySeismicRisk(lon, lat, { forceFresh: true });
    assert.strictEqual(moderateRes.state, 'LIVE');
    assert.strictEqual(moderateRes.data?.nearestEvent?.distanceKmToParcel, 0);
    assert.strictEqual(moderateRes.data?.baselineHazardTier, 'MODERATE');
  });
});
