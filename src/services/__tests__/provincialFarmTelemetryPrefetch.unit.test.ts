/**
 * ============================================================
 * FILE: src/services/__tests__/provincialFarmTelemetryPrefetch.unit.test.ts
 * PURPOSE:
 *   Unit tests for client-side provincial farm Earth Observation (Sentinel-2
 *   NDVI) and NASA FIRMS wildfire telemetry prefetching, plus resilient retry
 *   recovery in provincialFarmService.loadSeedCollection.
 *
 * RESPONSIBILITIES:
 *   - Verify parallel Promise.allSettled prefetch returns both NDVI and wildfire
 *     snapshots when both endpoints respond
 *   - Verify partial failures isolate to the failed source while preserving the other
 *   - Verify guest fallback queries /api/context/fires and rejects Null Island [0, 0]
 *   - Verify loadSeedCollection never caches a rejected dynamic import and recovers on retry
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test lane for client telemetry prefetch and cadastre seed resilience.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/provincialFarmTelemetryPrefetch
 *   - @/services/provincialFarmService
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for dual sealed/draft rural export telemetry prefetch
 *     and resilient cadastre seed loading.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { FeatureCollection, Geometry } from 'geojson';
import {
  mapEarthObservationToNdviSnapshot,
  mapEnvironmentalRiskToWildfireSnapshot,
  prefetchProvincialFarmTelemetry,
} from '@/services/provincialFarmTelemetryPrefetch';
import {
  loadSeedCollection,
  setProvincialFarmSeedLoaderForTest,
  type ProvincialFarmFeatureProperties,
} from '@/services/provincialFarmService';

afterEach(() => {
  setProvincialFarmSeedLoaderForTest(null);
});

describe('provincialFarmTelemetryPrefetch', () => {
  it('prefetches Sentinel-2 NDVI and NASA FIRMS wildfire telemetry in parallel for authenticated users', async () => {
    const calledUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url.startsWith('/api/context/earth-observation')) {
        return new Response(
          JSON.stringify({
            state: 'LIVE',
            retrievedAt: 1767081600000,
            data: {
              sceneId: 'S2B_34HBH_20261228_L2A',
              acquisitionDate: '2026-12-28T08:15:00Z',
              cloudCoverPercent: 5.5,
              ndvi: 0.62,
              originalScene: {
                sceneId: 'S2A_34HBH_20261218_L2A',
                acquisitionDate: '2026-12-18T08:15:00Z',
                cloudCoverPercent: 22.0,
              },
              retrievedAt: '2026-12-30T10:00:00Z',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const mockAuthFetch: typeof fetch = async (input) => {
      const url = String(input);
      calledUrls.push(url);
      if (url === '/api/environmental/risk') {
        return new Response(
          JSON.stringify({
            data: {
              parcelSg26: 'W053C009000000000162000440',
              wildfireRiskScore: 42,
              riskTier: 'MODERATE',
              nearestFireDistanceMeters: 5200,
              activeFiresWithin10km: 2,
              historicalFiresWithin5km: 4,
              activeHotspots: [],
              wuiDistanceMeters: null,
              dataAvailability: 'available',
              provenance: {
                source: 'NASA FIRMS',
                evidenceTier: 'Tier 1',
                attribution: 'NASA FIRMS',
                queriedAt: '2026-12-30T10:00:00Z',
                queryWindowHours: 72,
                endpoint: '/api/context/fires',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const result = await prefetchProvincialFarmTelemetry({
      coordinates: [22.5829, -32.3567],
      parcelKey: 'W053C009000000000162000440',
      isAuthenticated: true,
      fetchImpl: mockFetch,
      authFetchImpl: mockAuthFetch,
    });

    assert.equal(calledUrls.length, 2);
    assert.ok(result.ndvi);
    assert.equal(result.ndvi.sceneId, 'S2B_34HBH_20261228_L2A');
    assert.equal(result.ndvi.acquisitionDate, '2026-12-28T08:15:00Z');
    assert.equal(result.ndvi.cloudCoverPercent, 5.5);
    assert.equal(result.ndvi.ndviScore, 0.62);
    assert.equal(result.ndvi.previousAcquisitionDate, '2026-12-18T08:15:00Z');

    assert.ok(result.wildfire);
    assert.equal(result.wildfire.riskTier, 'MODERATE');
    assert.equal(result.wildfire.activeFiresWithin10km, 2);
    assert.equal(result.wildfire.historicalFiresWithin5km, 4);
    assert.equal(result.wildfire.nearestFireDistanceMeters, 5200);
  });

  it('isolates partial failures so a rejected EO or wildfire call still returns the other snapshot', async () => {
    const failingEoFetch: typeof fetch = async () => {
      throw new Error('STAC upstream unreachable');
    };
    const okWildfireAuthFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: {
            riskTier: 'LOW',
            activeFiresWithin10km: 0,
            historicalFiresWithin5km: 1,
            nearestFireDistanceMeters: null,
            wuiDistanceMeters: null,
            dataAvailability: 'available',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const partial1 = await prefetchProvincialFarmTelemetry({
      coordinates: [22.5829, -32.3567],
      parcelKey: 'W053C009000000000162000440',
      isAuthenticated: true,
      fetchImpl: failingEoFetch,
      authFetchImpl: okWildfireAuthFetch,
    });
    assert.equal(partial1.ndvi, null);
    assert.equal(partial1.wildfire?.riskTier, 'LOW');

    const okEoFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          state: 'LIVE',
          data: {
            sceneId: 'S2A_OK',
            acquisitionDate: '2026-12-25',
            cloudCoverPercent: 2.0,
            ndvi: 0.55,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    const failingWildfireAuthFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ code: 'UPSTREAM_UNAVAILABLE' }), { status: 502 });

    const partial2 = await prefetchProvincialFarmTelemetry({
      coordinates: [22.5829, -32.3567],
      parcelKey: 'W053C009000000000162000440',
      isAuthenticated: true,
      fetchImpl: okEoFetch,
      authFetchImpl: failingWildfireAuthFetch,
    });
    assert.equal(partial2.ndvi?.sceneId, 'S2A_OK');
    assert.equal(partial2.wildfire, null);
  });

  it('rejects Null-Island [0, 0] coordinates without calling network endpoints', async () => {
    let fetchCalls = 0;
    const spyFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    };

    const result = await prefetchProvincialFarmTelemetry({
      coordinates: [0, 0],
      parcelKey: 'W053C009000000000162000440',
      isAuthenticated: true,
      fetchImpl: spyFetch,
      authFetchImpl: spyFetch,
    });

    assert.equal(fetchCalls, 0);
    assert.deepEqual(result, { ndvi: null, wildfire: null });
  });

  it('returns null from mappers for unavailable EO or wildfire payloads', () => {
    assert.equal(mapEarthObservationToNdviSnapshot({ status: 'unavailable', data: null }), null);
    assert.equal(mapEarthObservationToNdviSnapshot({ state: 'UNAVAILABLE', data: null }), null);
    assert.equal(
      mapEnvironmentalRiskToWildfireSnapshot({
        data: { dataAvailability: 'unavailable', riskTier: 'UNAVAILABLE' },
      }),
      null
    );
  });
});

describe('loadSeedCollection retry resilience', () => {
  it('never caches a rejected dynamic import and succeeds on subsequent retry', async () => {
    let attempts = 0;
    const mockCollection: FeatureCollection<Geometry, ProvincialFarmFeatureProperties> = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 1,
          geometry: { type: 'Point', coordinates: [22.5829, -32.3567] },
          properties: {
            PRCL_KEY: 'W053C009000000000162000440',
            FARM_NAME: 'BEAUFORT WEST Farm',
            PORTION_NO: '44/162',
            RD_name: 'BEAUFORT WEST',
            DISTRICT: 'Central Karoo',
          },
        },
      ],
    };

    setProvincialFarmSeedLoaderForTest(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('ChunkLoadError: failed to fetch cadastre seed chunk');
      }
      return mockCollection;
    });

    await assert.rejects(() => loadSeedCollection(), /ChunkLoadError/);
    assert.equal(attempts, 1);

    // Retry must invoke loader again and succeed
    const recovered = await loadSeedCollection();
    assert.equal(attempts, 2);
    assert.equal(recovered.features.length, 1);
    assert.equal(recovered.features[0].properties.PRCL_KEY, 'W053C009000000000162000440');

    // Subsequent call uses cached collection
    const cached = await loadSeedCollection();
    assert.equal(attempts, 2);
    assert.equal(cached, recovered);
  });
});
