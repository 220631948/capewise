/**
 * ============================================================
 * FILE: scripts/pbi053.accessibility.test.ts
 * PURPOSE:   Focused contract tests for PBI-053 accessibility scoring.
 * RESPONSIBILITIES:   - Exercise coordinate and GeoJSON validation
 *   - Verify provider-unavailable and timeout behavior
 *   - Verify contour output and batched amenity counting
 * ARCHITECTURE ROLE:  Node test runner coverage for the urban service and
 *   injectable Express route contract.
 * KEY ELEMENTS:       - PBI-053 test suite
 * DEPENDENCIES:       - node:test, Turf, accessibility service contracts
 * DATA FLOW:  Input: deterministic mock providers and point amenities.
 *   Output: assertions over scorecard status and counts.
 * CHANGE NOTES:  - No live network calls are made.
 * AI AGENT NOTES:  - Tests must not turn unavailable routing into fake results.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { AccessibilityAmenity, AccessibilityNetworkProvider, NetworkContourSet } from '../src/types/accessibilityScorecard.ts';
import {
  AccessibilityScorecardService,
  countAmenitiesWithinContour
} from '../src/services/urban/AccessibilityScorecardService.ts';
import {
  HostedRoutingNetworkProvider,
  createConfiguredNetworkProviderFromEnv,
  quantizeOriginForCache
} from '../src/services/urban/HostedRoutingNetworkProvider.ts';
import { createAccessibilityRouter } from '../src/server/routes/accessibilityRoutes.ts';
import { FifteenMinuteCityService } from '../src/services/planning/FifteenMinuteCityService.ts';
import { ParcelPotentialService } from '../src/services/planning/ParcelPotentialService.ts';
import { scorecardContoursToFeatureCollection } from '../src/pages/app/map/usePlanningOverlays.ts';

const origin: [number, number] = [18.4241, -33.9249];

function polygonFeature(radius: number, minutes: number): GeoJSON.Feature<GeoJSON.Polygon> {
  return {
    type: 'Feature',
    properties: { minutes },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [origin[0] - radius, origin[1] - radius],
        [origin[0] + radius, origin[1] - radius],
        [origin[0] + radius, origin[1] + radius],
        [origin[0] - radius, origin[1] + radius],
        [origin[0] - radius, origin[1] - radius]
      ]]
    }
  };
}

const contours: NetworkContourSet = {
  minutes5: polygonFeature(0.001, 5),
  minutes10: polygonFeature(0.002, 10),
  minutes15: polygonFeature(0.003, 15),
  networkVersion: 'test-network'
};

const availableProvider: AccessibilityNetworkProvider = {
  async getContours() {
    return { status: 'available', contours };
  }
};

function amenity(
  id: string,
  category: AccessibilityAmenity['category'],
  coordinates: [number, number]
): AccessibilityAmenity {
  return {
    id,
    category,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates }
    }
  };
}

describe('PBI-053 accessibility scorecard', () => {
  test('rejects invalid and Null-Island coordinates', async () => {
    const service = new AccessibilityScorecardService({ networkProvider: availableProvider });
    await assert.rejects(() => service.computeScorecard('SG26-1', [0, 0]), /Null-Island/);
    await assert.rejects(() => service.computeScorecard('SG26-1', [181, -33]), /EPSG:4326/);
  });

  test('returns explicit unavailable status without fake contours', async () => {
    const scorecard = await new AccessibilityScorecardService().computeScorecard('SG26-1', origin);
    assert.equal(scorecard.status, 'unavailable');
    assert.equal(scorecard.isochroneContours, null);
    assert.equal(scorecard.provenance.evidenceTier, 'unavailable');
    assert.equal(scorecard.walkScore15Min, null);
  });

  test('returns validated 5, 10, and 15 minute contours', async () => {
    const scorecard = await new AccessibilityScorecardService({
      networkProvider: availableProvider
    }).computeScorecard('SG26-1', origin);
    assert.equal(scorecard.status, 'available');
    assert.deepEqual(Object.keys(scorecard.isochroneContours ?? {}).sort(), [
      'minutes10',
      'minutes15',
      'minutes5',
      'networkVersion'
    ]);
  });

  test('counts amenity categories in one contour pass', () => {
    const counts = countAmenitiesWithinContour([
      amenity('school-1', 'schools', [18.4245, -33.9245]),
      amenity('clinic-1', 'healthcare', [18.423, -33.923]),
      amenity('bus-1', 'mycitiBusStops', [18.426, -33.927])
    ], contours.minutes15);
    assert.deepEqual(counts, {
      schools: 1,
      healthcare: 1,
      groceryRetail: 0,
      publicParks: 0,
      mycitiBusStops: 1,
      railStations: 0
    });
  });

  test('bounds slow providers with an explicit timeout', async () => {
    const slowProvider: AccessibilityNetworkProvider = {
      async getContours() {
        await new Promise(resolve => setTimeout(resolve, 40));
        return { status: 'available', contours };
      }
    };
    const scorecard = await new AccessibilityScorecardService({
      networkProvider: slowProvider,
      timeoutMs: 5
    }).computeScorecard('SG26-1', origin);
    assert.equal(scorecard.status, 'timeout');
    assert.match(scorecard.unavailableReason ?? '', /bound/);
  });

  test('labels radial accessibility geometry as a straight-line estimate', () => {
    const geojson = FifteenMinuteCityService.getIsochronesGeoJSON([18.4735, -34.0583]);
    assert.equal(geojson.type, 'FeatureCollection');
    assert.equal(geojson.features.length, 3);
    for (const feature of geojson.features) {
      const properties = feature.properties as Record<string, unknown>;
      assert.equal(properties.geometryKind, 'straight-line-estimate');
      assert.equal(properties.type, 'straight_line_estimate_band');
    }
  });
});

function buildIsochronePolygon(center: [number, number], radius: number): GeoJSON.Polygon {
  return {
    type: 'Polygon',
    coordinates: [[
      [center[0] - radius, center[1] - radius],
      [center[0] + radius, center[1] - radius],
      [center[0] + radius, center[1] + radius],
      [center[0] - radius, center[1] + radius],
      [center[0] - radius, center[1] - radius]
    ]]
  };
}

describe('HostedRoutingNetworkProvider', () => {
  test('fetches and validates 5, 10, 15 minute walking contours from OpenRouteService', async () => {
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> | null = null;
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', properties: { value: 300 }, geometry: buildIsochronePolygon(origin, 0.002) },
            { type: 'Feature', properties: { value: 600 }, geometry: buildIsochronePolygon(origin, 0.004) },
            { type: 'Feature', properties: { value: 900 }, geometry: buildIsochronePolygon(origin, 0.006) }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const provider = new HostedRoutingNetworkProvider({
      backend: 'openrouteservice',
      baseUrl: 'https://routing.example.test',
      apiKey: 'test-ors-credential',
      fetchImpl: mockFetch
    });

    const result = await provider.getContours({
      origin,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 2000
    });

    assert.equal(capturedUrl, 'https://routing.example.test/v2/isochrones/foot-walking');
    assert.deepEqual(capturedBody?.locations, [origin]);
    assert.deepEqual(capturedBody?.range, [300, 600, 900]);
    assert.equal(result.status, 'available');
    if (result.status === 'available') {
      assert.equal(result.contours.minutes5.properties?.geometryKind, 'routed-network');
      assert.equal(result.contours.minutes10.properties?.minutes, 10);
      assert.equal(result.contours.minutes15.properties?.minutes, 15);
    }
  });

  test('fetches and validates 5, 10, 15 minute walking contours from Valhalla', async () => {
    let capturedUrl = '';
    let capturedBody: Record<string, unknown> | null = null;
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', properties: { contour: 5 }, geometry: buildIsochronePolygon(origin, 0.002) },
            { type: 'Feature', properties: { contour: 10 }, geometry: buildIsochronePolygon(origin, 0.004) },
            { type: 'Feature', properties: { contour: 15 }, geometry: buildIsochronePolygon(origin, 0.006) }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const provider = new HostedRoutingNetworkProvider({
      backend: 'valhalla',
      baseUrl: 'https://valhalla.example.test',
      fetchImpl: mockFetch
    });

    const result = await provider.getContours({
      origin,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 2000
    });

    assert.equal(capturedUrl, 'https://valhalla.example.test/isochrone');
    assert.equal(capturedBody?.costing, 'pedestrian');
    assert.deepEqual(capturedBody?.locations, [{ lon: origin[0], lat: origin[1] }]);
    assert.equal(result.status, 'available');
  });

  test('rejects Null Island and out-of-range coordinates before calling upstream API', async () => {
    let fetchCalls = 0;
    const provider = new HostedRoutingNetworkProvider({
      backend: 'openrouteservice',
      apiKey: 'test-ors-credential',
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error('should not be called');
      }
    });

    await assert.rejects(
      () => provider.getContours({ origin: [0, 0], minutes: [5, 10, 15], mode: 'walking', timeoutMs: 1000 }),
      /Null Island/
    );
    await assert.rejects(
      () => provider.getContours({ origin: [190, -33], minutes: [5, 10, 15], mode: 'walking', timeoutMs: 1000 }),
      /EPSG:4326/
    );
    assert.equal(fetchCalls, 0);
  });

  test('caches available contours by quantized origin and travel mode without caching failures', async () => {
    let fetchCalls = 0;
    let shouldFail = false;
    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      if (shouldFail) {
        return new Response('upstream error', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', properties: { value: 300 }, geometry: buildIsochronePolygon(origin, 0.002) },
            { type: 'Feature', properties: { value: 600 }, geometry: buildIsochronePolygon(origin, 0.004) },
            { type: 'Feature', properties: { value: 900 }, geometry: buildIsochronePolygon(origin, 0.006) }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const provider = new HostedRoutingNetworkProvider({
      backend: 'openrouteservice',
      apiKey: 'test-ors-credential',
      cachePrecisionDegrees: 0.0005,
      fetchImpl: mockFetch
    });

    assert.equal(
      quantizeOriginForCache([18.42411, -33.92491], 0.0005),
      quantizeOriginForCache([18.42414, -33.92494], 0.0005)
    );

    shouldFail = true;
    const failed = await provider.getContours({
      origin: [18.42411, -33.92491],
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 1000
    });
    assert.equal(failed.status, 'unavailable');
    assert.equal(provider.getCacheSize(), 0);

    shouldFail = false;
    const first = await provider.getContours({
      origin: [18.42411, -33.92491],
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 1000
    });
    assert.equal(first.status, 'available');
    assert.equal(provider.getCacheSize(), 1);
    assert.equal(fetchCalls, 2);

    // Nearby coordinate in same quantized grid cell hits cache
    const second = await provider.getContours({
      origin: [18.42414, -33.92494],
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 1000
    });
    assert.equal(second.status, 'available');
    assert.equal(fetchCalls, 2);
  });

  test('returns explicit timeout when upstream routing exceeds timeout budget', async () => {
    const slowFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        const onAbort = () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        };
        if (init?.signal?.aborted) {
          onAbort();
        } else {
          init?.signal?.addEventListener('abort', onAbort, { once: true });
        }
      });

    const provider = new HostedRoutingNetworkProvider({
      backend: 'openrouteservice',
      apiKey: 'test-ors-credential',
      fetchImpl: slowFetch
    });

    const result = await provider.getContours({
      origin,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 15
    });
    assert.equal(result.status, 'timeout');
    assert.match(result.reason, /timeout/i);
  });

  test('createConfiguredNetworkProviderFromEnv fails closed when unconfigured and wires ORS/Valhalla from env', () => {
    assert.equal(createConfiguredNetworkProviderFromEnv({}), undefined);
    assert.ok(
      createConfiguredNetworkProviderFromEnv({
        OPENROUTESERVICE_API_KEY: 'test-ors-credential'
      }) instanceof HostedRoutingNetworkProvider
    );
    assert.ok(
      createConfiguredNetworkProviderFromEnv({
        ROUTING_PROVIDER: 'valhalla',
        VALHALLA_BASE_URL: 'https://valhalla.example.test'
      }) instanceof HostedRoutingNetworkProvider
    );
  });
});

describe('Server-side amenity lookup and Express route integration', () => {
  const retreatOrigin: [number, number] = [18.4730, -34.0580];
  const retreatContours: NetworkContourSet = {
    minutes5: {
      type: 'Feature',
      properties: { minutes: 5, geometryKind: 'routed-network' },
      geometry: buildIsochronePolygon(retreatOrigin, 0.003)
    },
    minutes10: {
      type: 'Feature',
      properties: { minutes: 10, geometryKind: 'routed-network' },
      geometry: buildIsochronePolygon(retreatOrigin, 0.006)
    },
    minutes15: {
      type: 'Feature',
      properties: { minutes: 15, geometryKind: 'routed-network' },
      geometry: buildIsochronePolygon(retreatOrigin, 0.01)
    },
    networkVersion: 'OSM_ORS_FOOT_WALKING_LIVE'
  };

  const mockTransportProvider = {
    defaultAttribution: '© OpenStreetMap contributors (ODbL 1.0)',
    async getPropertyTransitSummary() {
      return {
        data: {
          transitScore: 80,
          nearestTransitStop: null,
          busStopsCount500m: 1,
          railStationsCount1000m: 1,
          taxiRanksCount1000m: 0,
          walkabilityAssessment: 'GOOD' as const,
          amenities: [
            {
              id: 'osm_bus_1',
              name: 'MyCiTi Retreat Stop',
              type: 'bus_stop' as const,
              coordinates: [18.4732, -34.0582] as [number, number],
              distanceMeters: 45
            },
            {
              id: 'osm_rail_1',
              name: 'Retreat Metrorail',
              type: 'train_station' as const,
              coordinates: [18.4748, -34.0552] as [number, number],
              distanceMeters: 350
            }
          ],
          retrievedAt: new Date().toISOString(),
          attribution: '© OpenStreetMap contributors (ODbL 1.0)'
        },
        state: 'LIVE' as const,
        retrievedAt: Date.now(),
        expiresAt: Date.now() + 60_000,
        latencyMs: 5,
        fromCache: false,
        sourceAttribution: '© OpenStreetMap contributors (ODbL 1.0)'
      };
    }
  };

  test('resolves OSM transit and CoCT civic amenities server-side when amenities are omitted and preserves ODbL 1.0 attribution', async () => {
    const service = new AccessibilityScorecardService({
      networkProvider: {
        async getContours() {
          return { status: 'available', contours: retreatContours };
        }
      },
      transportProvider: mockTransportProvider
    });

    const scorecard = await service.computeScorecard('C01600000000102900000', retreatOrigin);
    assert.equal(scorecard.status, 'available');
    assert.ok(scorecard.amenitiesWithin15MinWalk.schools >= 1);
    assert.ok(scorecard.amenitiesWithin15MinWalk.healthcare >= 1);
    assert.ok(scorecard.amenitiesWithin15MinWalk.publicParks >= 1);
    assert.ok(scorecard.amenitiesWithin15MinWalk.mycitiBusStops >= 1);
    assert.ok(scorecard.amenitiesWithin15MinWalk.railStations >= 1);
    assert.ok(
      scorecard.provenance.attributions?.includes('© OpenStreetMap contributors (ODbL 1.0)'),
      'ODbL 1.0 attribution must be preserved for OSM-derived transit amenities'
    );
  });

  test('POST /api/accessibility/scorecard resolves amenities server-side when omitted and preserves unavailable/timeout responses', async () => {
    const app = express();
    app.use(express.json());
    const service = new AccessibilityScorecardService({
      networkProvider: {
        async getContours() {
          return { status: 'available', contours: retreatContours };
        }
      },
      transportProvider: mockTransportProvider
    });
    app.use(createAccessibilityRouter(service));

    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600000000102900000',
          origin: retreatOrigin
        })
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.status, 'available');
      assert.ok(body.amenitiesWithin15MinWalk.mycitiBusStops >= 1);
      assert.ok(body.amenitiesWithin15MinWalk.schools >= 1);
      assert.ok(body.provenance.attributions.includes('© OpenStreetMap contributors (ODbL 1.0)'));

      const badRes = await fetch(`http://127.0.0.1:${port}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600000000102900000',
          origin: [0, 0]
        })
      });
      assert.equal(badRes.status, 400);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('FifteenMinuteCityService, ParcelPotentialService, and usePlanningOverlays', () => {
  test('scores 0 with no hardcoded floors when parcel has zero nearby amenities', async () => {
    // Coordinate far from Retreat civic fixtures (no nearby amenities)
    const remoteProfile = await FifteenMinuteCityService.computeAccessibilityProfile(
      [18.1000, -33.5000],
      'remote-erf-1'
    );
    assert.equal(remoteProfile.walkingScore, 0);
    assert.equal(remoteProfile.transitScore, 0);
    assert.equal(remoteProfile.overallScore, 0);
  });

  test('consumes network-backed scorecard and never downgrades unavailable routing to synthetic contours', async () => {
    const unavailableService = new AccessibilityScorecardService();
    const unavailableProfile = await FifteenMinuteCityService.computeAccessibilityProfile(
      [18.4720, -34.0580],
      'cct-1029',
      { scorecardService: unavailableService }
    );
    assert.equal(unavailableProfile.routingStatus, 'unavailable');
    assert.equal(unavailableProfile.isochroneBands.length, 0);
    assert.equal(unavailableProfile.overallScore, 0);
    assert.equal(unavailableProfile.provenance?.evidenceTier, 'unavailable');

    const potential = await ParcelPotentialService.evaluateParcelPotential(
      {
        id: 'cct-1029',
        erfNumber: '1029',
        suburb: 'Retreat',
        areaSqm: 500,
        zoning: 'SR1',
        center: { lng: 18.4720, lat: -34.0580 }
      } as any,
      'tenant-test',
      { scorecardService: unavailableService }
    );
    assert.equal(potential.scoreBreakdown.accessibilityScore, 0);
    assert.match(potential.fifteenMinuteAccessSummary, /unavailable/i);

    const availableService = new AccessibilityScorecardService({
      networkProvider: {
        async getContours() {
          return { status: 'available', contours };
        }
      }
    });
    const availableProfile = await FifteenMinuteCityService.computeAccessibilityProfile(
      origin,
      'cct-cbd-1',
      { scorecardService: availableService }
    );
    assert.equal(availableProfile.routingStatus, 'available');
    assert.equal(availableProfile.isochroneBands.length, 3);
    for (const band of availableProfile.isochroneBands) {
      assert.equal(band.geometryKind, 'routed-network');
    }
    assert.equal(availableProfile.provenance?.evidenceTier, 'Tier 0');
  });

  test('usePlanningOverlays converts available contours to routed GeoJSON and returns null when unavailable', async () => {
    const availableScorecard = await new AccessibilityScorecardService({
      networkProvider: availableProvider
    }).computeScorecard('SG26-1', origin, []);

    const fc = scorecardContoursToFeatureCollection(availableScorecard);
    assert.ok(fc);
    assert.equal(fc.type, 'FeatureCollection');
    assert.equal(fc.features.length, 3);
    for (const feature of fc.features) {
      assert.equal(feature.properties?.geometryKind, 'routed-network');
      assert.equal(feature.properties?.type, 'routed_network_isochrone_band');
    }

    const unavailableScorecard = await new AccessibilityScorecardService().computeScorecard('SG26-1', origin);
    assert.equal(scorecardContoursToFeatureCollection(unavailableScorecard), null);
  });
});
