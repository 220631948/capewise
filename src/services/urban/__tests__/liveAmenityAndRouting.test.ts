/**
 * ============================================================
 * FILE: src/services/urban/__tests__/liveAmenityAndRouting.test.ts
 * PURPOSE:
 *   Tests city-wide live amenity querying across non-Retreat Cape Town parcels,
 *   COCT_COMMERCIAL_CLEARANCE_APPROVED=false gating of ODP layers,
 *   FifteenMinuteCityService routed isochrone consumption, and
 *   neighborhoodProfile routed distance/duration enrichment.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatasetAdapterService } from '../../planning/DatasetAdapterService';
import { FifteenMinuteCityService } from '../../planning/FifteenMinuteCityService';
import {
  buildCategorySummaries,
  buildNearestCategoryIndicators,
  enrichPlacesWithRouting,
} from '../../neighborhoodProfile';
import { getClearedOdpAmenityUrls } from '../../../sources/OdpAmenitySources';
import type { PlaceRecord } from '../../../types/neighborhood';

const CLAREMONT: [number, number] = [18.4655, -33.9812];

describe('Live city-wide amenities, clearance gating, and routed neighborhood profile', () => {
  test('COCT_COMMERCIAL_CLEARANCE_APPROVED=false gates CoCT ODP amenity URLs', () => {
    const prev = process.env.COCT_COMMERCIAL_CLEARANCE_APPROVED;
    delete process.env.COCT_COMMERCIAL_CLEARANCE_APPROVED;
    try {
      const urls = getClearedOdpAmenityUrls();
      assert.deepEqual(urls, {});
    } finally {
      if (prev !== undefined) process.env.COCT_COMMERCIAL_CLEARANCE_APPROVED = prev;
    }
  });

  test('DatasetAdapterService queries live bounding-box amenities for non-Retreat Cape Town parcels (Claremont)', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          elements: [
            {
              id: 1001,
              type: 'node',
              lon: 18.4662,
              lat: -33.9805,
              tags: { name: 'Claremont Public Library', amenity: 'library' },
            },
            {
              id: 1002,
              type: 'node',
              lon: 18.4650,
              lat: -33.9818,
              tags: { name: 'Claremont Railway Station', railway: 'station' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const bbox = { minLng: 18.455, minLat: -33.990, maxLng: 18.475, maxLat: -33.972 };
    const social = await DatasetAdapterService.queryFeatures('coct_social_facilities', bbox, 10, {
      fetchImpl: mockFetch,
      commercialClearanceApproved: false,
    });
    const transit = await DatasetAdapterService.queryFeatures('coct_public_transit', bbox, 10, {
      fetchImpl: mockFetch,
      commercialClearanceApproved: false,
    });

    assert.equal(social.length, 1);
    assert.equal(social[0].properties.name, 'Claremont Public Library');
    assert.equal(social[0].properties.source, 'osm');

    assert.equal(transit.length, 1);
    assert.equal(transit[0].properties.name, 'Claremont Railway Station');
    // Confirm ODP URLs were not called when clearance is false
    assert.ok(requestedUrls.every((u) => u.includes('overpass')));
  });

  test('FifteenMinuteCityService.getRoutedIsochronesGeoJSON returns network-routed polygons and never synthesizes on failure', async () => {
    const polygon = {
      type: 'Feature',
      properties: { minutes: 15 },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [18.460, -33.986],
          [18.471, -33.986],
          [18.471, -33.976],
          [18.460, -33.976],
          [18.460, -33.986],
        ]],
      },
    };

    const okResult = await FifteenMinuteCityService.getRoutedIsochronesGeoJSON(CLAREMONT, 'walking', {
      fetcher: async () =>
        new Response(
          JSON.stringify({
            status: 'available',
            contours: {
              minutes5: polygon,
              minutes10: polygon,
              minutes15: polygon,
              networkVersion: 'valhalla-osm-live',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    });

    assert.equal(okResult.status, 'available');
    assert.ok(okResult.geojson);
    assert.equal(okResult.geojson.features.length, 3);
    assert.equal(
      (okResult.geojson.features[0].properties as Record<string, unknown>).geometryKind,
      'network-routed'
    );

    const unavailableResult = await FifteenMinuteCityService.getRoutedIsochronesGeoJSON(
      CLAREMONT,
      'transit',
      {
        fetcher: async () =>
          new Response(
            JSON.stringify({
              status: 'unavailable',
              contours: null,
              unavailableReason: 'Routing backend unconfigured',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          ),
      }
    );

    assert.equal(unavailableResult.status, 'unavailable');
    assert.equal(unavailableResult.geojson, null);
  });

  test('neighborhoodProfile populates routed distance & duration when routing succeeds and keeps routeUnavailableReason only when unavailable', async () => {
    const places: PlaceRecord[] = [
      {
        id: 'clinic-1',
        name: 'Claremont Clinic',
        category: 'healthcare',
        location: [18.467, -33.980],
        straightLineDistanceMeters: 190,
        routeDistanceMeters: null,
        routeDurationMinutes: null,
        routeUnavailableReason: 'routes_api_unconfigured',
        source: 'osm',
        tier: 1,
        fetchedAt: new Date().toISOString(),
      },
      {
        id: 'bus-1',
        name: 'Main Road Bus Stop',
        category: 'public_transport',
        location: [18.466, -33.982],
        straightLineDistanceMeters: 110,
        routeDistanceMeters: null,
        routeDurationMinutes: null,
        routeUnavailableReason: 'routes_api_unconfigured',
        source: 'osm',
        tier: 1,
        fetchedAt: new Date().toISOString(),
      },
    ];

    const routeMap = await enrichPlacesWithRouting(CLAREMONT, places, {
      async getRouteMetrics(_origin, destination) {
        if (destination[0] === 18.467) {
          return { routeDistanceMeters: 260, routeDurationMinutes: 4 };
        }
        return null; // Simulate partial routing failure for bus-1
      },
    });

    const summaries = buildCategorySummaries(CLAREMONT, places, {
      routeMetricsByPlaceId: routeMap,
    });
    const indicators = buildNearestCategoryIndicators(summaries);

    const healthSummary = summaries.find((s) => s.category === 'healthcare')!;
    assert.equal(healthSummary.routeDistanceMeters, 260);
    assert.equal(healthSummary.routeDurationMinutes, 4);
    assert.equal(healthSummary.routeUnavailableReason, undefined);

    const healthIndicator = indicators.find((i) => i.category === 'healthcare')!;
    assert.equal(healthIndicator.routeDistanceMeters, 260);
    assert.equal(healthIndicator.routeDurationMinutes, 4);
    assert.equal(healthIndicator.routeUnavailableReason, undefined);

    const transitSummary = summaries.find((s) => s.category === 'public_transport')!;
    assert.equal(transitSummary.routeDistanceMeters, null);
    assert.equal(transitSummary.routeUnavailableReason, 'routes_api_unconfigured');
  });
});
