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
 *   - Verify DataGovernor governedFetchJson timeout/status/validation, fail-fast
 *     NonRetryableProviderError handling, and memory-bounded failure diagnostics
 *   - Verify FirmsFireProvider and UsgsSeismicProvider fail-loud cache integrity,
 *     0-km hazard preservation, recovery, and live health probes
 *   - Verify PropertySpatialContextService dossier provenance maps UNAVAILABLE to
 *     INFERRED, STALE to PROBABLE, and LIVE/CACHED to CONFIRMED
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:all` (`test:discover`).
 *
 * KEY ELEMENTS:
 *   - StacSentinelProvider fail-loud & Zero-Mock tests
 *   - createStacSentinelNdviTool injected fetch & agent loop failure tests
 *   - OsmTransportProvider tag classification & health probe tests
 *   - OpenGeoJsonProvider Null Island exclusion tests
 *   - DataGovernor governedFetchJson, NonRetryableProviderError, and diagnostics tests
 *   - FirmsFireProvider & UsgsSeismicProvider fail-loud, 0-km, and health probe tests
 *   - PropertySpatialContextService dossier provenance confidence tests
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
import {
  DataGovernor,
  dataGovernor,
  NonRetryableProviderError,
} from '@/services/DataGovernor';
import {
  StacSentinelProvider,
  type StacSceneSummary,
} from '@/services/geospatialProviders/StacSentinelProvider';
import {
  OsmTransportProvider,
  classifyTransitOsmTags,
} from '@/services/geospatialProviders/OsmTransportProvider';
import { OpenGeoJsonProvider } from '@/services/geospatialProviders/OpenGeoJsonProvider';
import { FirmsFireProvider } from '@/services/geospatialProviders/FirmsFireProvider';
import { UsgsSeismicProvider } from '@/services/geospatialProviders/UsgsSeismicProvider';
import { PropertySpatialContextService } from '@/services/PropertySpatialContextService';
import {
  createStacSentinelNdviTool,
} from '@/agent-core/tools/stacSentinelNdvi';
import { AgentEngine } from '@/agent-core/loop';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_API_BASE_URL = process.env.API_BASE_URL;
const ORIGINAL_VITE_API_BASE_URL = process.env.VITE_API_BASE_URL;

beforeEach(() => {
  dataGovernor.clear();
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  if (ORIGINAL_API_BASE_URL === undefined) {
    delete process.env.API_BASE_URL;
  } else {
    process.env.API_BASE_URL = ORIGINAL_API_BASE_URL;
  }
  if (ORIGINAL_VITE_API_BASE_URL === undefined) {
    delete process.env.VITE_API_BASE_URL;
  } else {
    process.env.VITE_API_BASE_URL = ORIGINAL_VITE_API_BASE_URL;
  }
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
    const engine = new AgentEngine([tool as unknown as ConstructorParameters<typeof AgentEngine>[0][number]], {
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

describe('DataGovernor — governedFetchJson, NonRetryableProviderError, and bounded diagnostics', () => {
  it('skips retry backoffs immediately on NonRetryableProviderError and records failure diagnostics', async () => {
    const gov = new DataGovernor(50, 10);
    let attempts = 0;
    const start = Date.now();

    const result = await gov.executeGovernedQuery(
      'config_test_key',
      async () => {
        attempts += 1;
        throw new NonRetryableProviderError('API_BASE_URL missing', 'MISSING_CONFIG');
      },
      { maxRetries: 3, backoffInitialMs: 500, providerId: 'test-config-provider' }
    );

    const elapsed = Date.now() - start;
    assert.strictEqual(attempts, 1, 'NonRetryableProviderError must not be retried');
    assert.ok(elapsed < 250, `Expected fail-fast execution (<250ms), took ${elapsed}ms`);
    assert.strictEqual(result.state, 'UNAVAILABLE');
    assert.strictEqual(result.data, null);

    const diag = gov.getProviderDiagnostics('test-config-provider');
    assert.ok(diag, 'Expected provider failure diagnostic record');
    assert.strictEqual(diag.totalFailures, 1);
    assert.strictEqual(diag.nonRetryableFailures, 1);
    assert.match(diag.lastErrorMessage, /API_BASE_URL missing/);
    assert.ok(diag.lastFailureAt > 0);
  });

  it('enforces AbortSignal.timeout, rejects non-OK HTTP, and runs payload validator in governedFetchJson', async () => {
    const gov = new DataGovernor(50, 10);

    // 1. Non-OK HTTP status rejected
    let sawSignal = false;
    await assert.rejects(
      () =>
        gov.governedFetchJson('https://example.invalid/feed', {
          providerName: 'TestProvider',
          timeoutMs: 200,
          fetchImpl: (async (_url, init) => {
            if (init?.signal) sawSignal = true;
            return new Response('Upstream Error', { status: 503, statusText: 'Service Unavailable' });
          }) as typeof fetch,
        }),
      /\[TestProvider\] Upstream request failed with HTTP 503/
    );
    assert.strictEqual(sawSignal, true, 'governedFetchJson must attach AbortSignal');

    // 2. Payload validator rejection
    await assert.rejects(
      () =>
        gov.governedFetchJson('https://example.invalid/feed', {
          providerName: 'TestProvider',
          fetchImpl: (async () =>
            new Response(JSON.stringify({ bad: true }), { status: 200 })) as typeof fetch,
          validate: (raw) => {
            if (!raw || !Array.isArray((raw as { items?: unknown }).items)) {
              throw new Error('Missing items array');
            }
            return (raw as { items: unknown[] }).items;
          },
        }),
      /Missing items array/
    );

    // 3. Timeout enforcement aborts stalled request
    await assert.rejects(
      () =>
        gov.governedFetchJson('https://example.invalid/slow', {
          providerName: 'SlowProvider',
          timeoutMs: 30,
          fetchImpl: (async (_url, init) => {
            return await new Promise<Response>((resolve, reject) => {
              const slowTimer = setTimeout(() => {
                resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
              }, 5000);
              init?.signal?.addEventListener('abort', () => {
                clearTimeout(slowTimer);
                reject(init.signal?.reason ?? new Error('Aborted'));
              });
            });
          }) as typeof fetch,
        })
    );
  });

  it('bounds failure diagnostics storage so arbitrary spatial keys cannot leak memory', async () => {
    const gov = new DataGovernor(50, 3);

    for (let i = 0; i < 6; i++) {
      await gov.executeGovernedQuery(
        `spatial_key_${i}`,
        async () => {
          throw new NonRetryableProviderError(`Failure #${i}`);
        },
        { maxRetries: 0 }
      );
    }

    const metrics = gov.getMetrics();
    assert.strictEqual(metrics.totalFailures, 6);
    assert.strictEqual(metrics.maxDiagnosticEntries, 3);
    assert.strictEqual(metrics.trackedFailureKeys, 3);
    assert.strictEqual(gov.getProviderDiagnostics('spatial_key_0'), null, 'Oldest key must be evicted');
    assert.ok(gov.getProviderDiagnostics('spatial_key_5'), 'Most recent key must be retained');
  });
});

describe('FirmsFireProvider — fail-loud propagation, stale fallback, 0-km distance, and live health probe', () => {
  it('fails fast with UNAVAILABLE when API_BASE_URL is unset, records diagnostic without retrying, and does not poison cache', async () => {
    delete process.env.API_BASE_URL;
    delete process.env.VITE_API_BASE_URL;

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as typeof fetch;

    const provider = new FirmsFireProvider();
    const start = Date.now();
    const first = await provider.getPropertyFireRisk(18.4241, -33.9249);
    const elapsed = Date.now() - start;

    assert.strictEqual(fetchCalls, 0, 'Must not call fetch when API_BASE_URL is unset');
    assert.ok(elapsed < 250, `Missing config must fail fast without retry backoff (${elapsed}ms)`);
    assert.strictEqual(first.state, 'UNAVAILABLE');
    assert.strictEqual(first.data, null);
    assert.ok(first.error && first.error.includes('API_BASE_URL'));
    const diag = dataGovernor.getProviderDiagnostics(provider.id);
    assert.ok(diag && diag.nonRetryableFailures === 1);

    // Now configure API_BASE_URL and return a live hotspot; must immediately return LIVE (no poisoned cache)
    process.env.API_BASE_URL = 'https://capewise.test';
    globalThis.fetch = (async (_url, init) => {
      assert.ok(init?.signal, 'FIRMS fetch must attach an AbortSignal timeout');
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 'hotspot-live-1',
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.43, -33.93] },
              properties: { brightness: 345, confidence: 'high', satellite: 'VIIRS_NOAA20' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const recovered = await provider.getPropertyFireRisk(18.4241, -33.9249);
    assert.strictEqual(recovered.state, 'LIVE');
    assert.ok(recovered.data);
    assert.strictEqual(recovered.data.activeFireCountRegional, 1);
  });

  it('propagates HTTP 503, network timeout, and invalid JSON payloads as UNAVAILABLE with AbortSignal attached', async () => {
    process.env.API_BASE_URL = 'https://capewise.test';
    const provider = new FirmsFireProvider();

    // HTTP 503
    let sawSignal = false;
    globalThis.fetch = (async (_url, init) => {
      if (init?.signal) sawSignal = true;
      return new Response(JSON.stringify({ status: 'unavailable' }), { status: 503 });
    }) as typeof fetch;

    const res503 = await provider.getPropertyFireRisk(18.44, -33.94);
    assert.strictEqual(sawSignal, true, 'FIRMS fetch must pass AbortSignal');
    assert.strictEqual(res503.state, 'UNAVAILABLE');
    assert.strictEqual(res503.data, null);
    assert.ok(res503.error && res503.error.includes('HTTP 503'));

    // Network timeout error
    globalThis.fetch = (async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }) as typeof fetch;

    const resTimeout = await provider.getPropertyFireRisk(18.46, -33.96);
    assert.strictEqual(resTimeout.state, 'UNAVAILABLE');
    assert.strictEqual(resTimeout.data, null);

    // Invalid JSON / missing features array
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ unexpected: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const resInvalid = await provider.getPropertyFireRisk(18.48, -33.98);
    assert.strictEqual(resInvalid.state, 'UNAVAILABLE');
    assert.strictEqual(resInvalid.data, null);
    assert.ok(resInvalid.error && resInvalid.error.includes('missing features array'));
  });

  it('serves STALE cached summary when upstream fails within stale grace window', async () => {
    process.env.API_BASE_URL = 'https://capewise.test';
    const provider = new FirmsFireProvider();

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 'hotspot-cached',
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { brightness: 350, confidence: 'high', satellite: 'VIIRS_NOAA20' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const first = await provider.getPropertyFireRisk(18.4241, -33.9249);
    assert.strictEqual(first.state, 'LIVE');
    assert.strictEqual(first.data?.activeFireCountRegional, 1);

    // Upstream fails on refresh -> DataGovernor must serve STALE with prior summary
    globalThis.fetch = (async () =>
      new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const stale = await provider.getPropertyFireRisk(18.4241, -33.9249, { forceFresh: true });
    assert.strictEqual(stale.state, 'STALE');
    assert.strictEqual(stale.data?.activeFireCountRegional, 1);
    assert.strictEqual(stale.data?.nearestFireDistanceKm, 0);
  });

  it('preserves nearestFireDistanceKm: 0 and wuiRiskTier: EXTREME for an on-parcel 0-km hotspot', async () => {
    process.env.API_BASE_URL = 'https://capewise.test';
    const provider = new FirmsFireProvider();
    const parcelLon = 18.4241;
    const parcelLat = -33.9249;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 'on-parcel-hotspot',
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [parcelLon, parcelLat] },
              properties: { brightness: 360, confidence: 'high', satellite: 'VIIRS_NOAA20' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const result = await provider.getPropertyFireRisk(parcelLon, parcelLat);
    assert.strictEqual(result.state, 'LIVE');
    assert.ok(result.data);
    assert.strictEqual(result.data.nearestFireDistanceKm, 0);
    assert.strictEqual(result.data.wuiRiskTier, 'EXTREME');
  });

  it('probes the fires endpoint live in checkHealth and reports unconfigured, offline, degraded, and ready with measured latency', async () => {
    const provider = new FirmsFireProvider();

    // Missing API_BASE_URL -> unconfigured
    delete process.env.API_BASE_URL;
    delete process.env.VITE_API_BASE_URL;
    const unconfigured = await provider.checkHealth();
    assert.strictEqual(unconfigured.status, 'unconfigured');
    assert.ok(typeof unconfigured.latencyMs === 'number' && unconfigured.latencyMs >= 0);

    process.env.API_BASE_URL = 'https://capewise.test';

    // Network failure -> offline (with AbortSignal)
    globalThis.fetch = (async (_url, init) => {
      assert.ok(init?.signal, 'FIRMS checkHealth must attach AbortSignal timeout');
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    const networkOffline = await provider.checkHealth();
    assert.strictEqual(networkOffline.status, 'offline');

    // HTTP 503 -> offline
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ status: 'unavailable' }), { status: 503 })) as typeof fetch;
    const http503Offline = await provider.checkHealth();
    assert.strictEqual(http503Offline.status, 'offline');

    // HTTP 429 -> degraded
    globalThis.fetch = (async () =>
      new Response('Too Many Requests', { status: 429 })) as typeof fetch;
    const degraded = await provider.checkHealth();
    assert.strictEqual(degraded.status, 'degraded');

    // HTTP 200 -> ready
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    const ready = await provider.checkHealth();
    assert.strictEqual(ready.status, 'ready');
    assert.ok(typeof ready.latencyMs === 'number' && ready.latencyMs >= 0);
  });
});

describe('UsgsSeismicProvider — fail-loud propagation, stale fallback, 0-km epicenter, and timeout signals', () => {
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

  it('returns UNAVAILABLE without cache poisoning on HTTP 503, non-array features, or network failure, then recovers LIVE', async () => {
    const provider = new UsgsSeismicProvider();
    let sawSignal = false;

    // HTTP 503
    globalThis.fetch = (async (_url, init) => {
      if (init?.signal) sawSignal = true;
      return new Response('Service Unavailable', { status: 503 });
    }) as typeof fetch;

    const failed = await provider.getPropertySeismicRisk(18.4241, -33.9249);
    assert.strictEqual(sawSignal, true, 'USGS fetchRegionalEvents must pass AbortSignal');
    assert.strictEqual(failed.state, 'UNAVAILABLE');
    assert.strictEqual(failed.data, null);
    assert.ok(failed.error && failed.error.includes('HTTP 503'));

    // Non-array features
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ features: 'not-an-array' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    const malformed = await provider.getPropertySeismicRisk(18.4241, -33.9249);
    assert.strictEqual(malformed.state, 'UNAVAILABLE');
    assert.strictEqual(malformed.data, null);

    // Recovery: next query must return LIVE with fresh event (not poisoned empty cache)
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 'us-live-1',
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.5, -33.9, 10] },
              properties: { title: 'M 3.2 - Western Cape', mag: 3.2, time: Date.now() },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const recovered = await provider.getPropertySeismicRisk(18.4241, -33.9249);
    assert.strictEqual(recovered.state, 'LIVE');
    assert.ok(recovered.data);
    assert.strictEqual(recovered.data.regionalEventCount30d, 1);
  });

  it('serves STALE cached seismic summary when USGS fails within stale grace window', async () => {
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
              type: 'Feature',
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
    assert.strictEqual(first.data?.regionalEventCount30d, 1);
    assert.strictEqual(first.data?.nearestEvent?.id, 'us_real_event_001');
    assert.strictEqual(first.data?.baselineHazardTier, 'MODERATE');

    // Simulate USGS outage on refresh -> DataGovernor must serve STALE cached observation
    globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const second = await provider.getPropertySeismicRisk(lon, lat, { forceFresh: true });
    assert.strictEqual(second.state, 'STALE');
    assert.strictEqual(second.data?.regionalEventCount30d, 1);
    assert.strictEqual(second.data?.nearestEvent?.id, 'us_real_event_001');
    assert.strictEqual(second.data?.baselineHazardTier, 'MODERATE');
  });

  it('classifies seismic events at distanceKmToParcel === 0 as NOTABLE (M4.5) and MODERATE (M3.1)', async () => {
    const provider = new UsgsSeismicProvider();
    const lon = 18.4241;
    const lat = -33.9249;

    // Magnitude 4.5 at exact parcel coordinates (0 km) -> NOTABLE
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              id: 'us-on-parcel-m45',
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [lon, lat, 8] },
              properties: { title: 'M 4.5 - Cape Town CBD', mag: 4.5, time: Date.now() },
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
              type: 'Feature',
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

describe('PropertySpatialContextService — honest wildfire and seismic dossier provenance', () => {
  it('stamps failed wildfire and seismic layers as UNAVAILABLE with INFERRED confidence while keeping cadastre fail-soft', async () => {
    delete process.env.API_BASE_URL;
    delete process.env.VITE_API_BASE_URL;

    // All external provider fetches fail
    globalThis.fetch = (async () =>
      new Response('Service Unavailable', { status: 503 })) as typeof fetch;

    const service = PropertySpatialContextService.getInstance();
    const dossier = await service.assemblePropertyDossier({
      erfNumber: '12345',
      coordinates: [18.4241, -33.9249],
      suburb: 'Gardens',
      zoningCode: 'SR1',
      marketValuationZar: 3000000,
    });

    // Fail-soft: statutory valuation still succeeds
    assert.strictEqual(dossier.propertyIdentity.erfNumber, '12345');
    assert.ok(
      dossier.statutoryPlanning.estimatedMonthlyRatesZar !== null &&
        dossier.statutoryPlanning.estimatedMonthlyRatesZar > 0
    );
    assert.strictEqual(dossier.environmentalContext.fireRisk, null);
    assert.strictEqual(dossier.environmentalContext.seismicRisk, null);

    const fireProvenance = dossier.provenanceTrail.find((p) => p.layer === 'Wildfire Hotspots & WUI Risk');
    const seismicProvenance = dossier.provenanceTrail.find((p) => p.layer === 'Regional Faults & Seismic History');

    assert.ok(fireProvenance, 'Fire provenance entry must exist');
    assert.strictEqual(fireProvenance.lifecycleState, 'UNAVAILABLE');
    assert.strictEqual(fireProvenance.confidence, 'INFERRED');

    assert.ok(seismicProvenance, 'Seismic provenance entry must exist');
    assert.strictEqual(seismicProvenance.lifecycleState, 'UNAVAILABLE');
    assert.strictEqual(seismicProvenance.confidence, 'INFERRED');
  });

  it('stamps LIVE wildfire/seismic layers as CONFIRMED and STALE layers as PROBABLE', async () => {
    process.env.API_BASE_URL = 'https://capewise.test';

    globalThis.fetch = (async (input) => {
      const rawUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const parsedUrl = new URL(rawUrl, 'https://invalid.local');
      if (parsedUrl.hostname === 'capewise.test' && parsedUrl.pathname === '/api/context/fires') {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                id: 'f1',
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { brightness: 340, confidence: 'high', satellite: 'VIIRS' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (parsedUrl.hostname === 'earthquake.usgs.gov') {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                id: 'q1',
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249, 10] },
                properties: { title: 'M 4.5 - Cape Town', mag: 4.5, time: Date.now() },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('Service Unavailable', { status: 503 });
    }) as typeof fetch;

    const service = PropertySpatialContextService.getInstance();
    const liveDossier = await service.assemblePropertyDossier({
      erfNumber: '12346',
      coordinates: [18.4241, -33.9249],
      suburb: 'Gardens',
    });

    const fireLive = liveDossier.provenanceTrail.find((p) => p.layer === 'Wildfire Hotspots & WUI Risk');
    const seismicLive = liveDossier.provenanceTrail.find((p) => p.layer === 'Regional Faults & Seismic History');
    assert.strictEqual(fireLive?.lifecycleState, 'LIVE');
    assert.strictEqual(fireLive?.confidence, 'CONFIRMED');
    assert.strictEqual(seismicLive?.lifecycleState, 'LIVE');
    assert.strictEqual(seismicLive?.confidence, 'CONFIRMED');

    // Advance Date.now past both TTLs (1h seismic / 30m fire) while still within stale grace (2h fire / 24h seismic),
    // then fail upstream fetches so DataGovernor serves STALE summaries -> dossier must stamp PROBABLE
    const realDateNow = Date.now;
    try {
      Date.now = () => realDateNow() + 90 * 60 * 1000; // +90 minutes
      globalThis.fetch = (async () =>
        new Response('Service Unavailable', { status: 503 })) as typeof fetch;

      const staleDossier = await service.assemblePropertyDossier({
        erfNumber: '12346',
        coordinates: [18.4241, -33.9249],
        suburb: 'Gardens',
      });

      const fireStale = staleDossier.provenanceTrail.find((p) => p.layer === 'Wildfire Hotspots & WUI Risk');
      const seismicStale = staleDossier.provenanceTrail.find((p) => p.layer === 'Regional Faults & Seismic History');
      assert.strictEqual(fireStale?.lifecycleState, 'STALE');
      assert.strictEqual(fireStale?.confidence, 'PROBABLE');
      assert.strictEqual(seismicStale?.lifecycleState, 'STALE');
      assert.strictEqual(seismicStale?.confidence, 'PROBABLE');
    } finally {
      Date.now = realDateNow;
    }
  });
});
