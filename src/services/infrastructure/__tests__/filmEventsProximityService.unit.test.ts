/**
 * ============================================================
 * FILE: src/services/infrastructure/__tests__/filmEventsProximityService.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/services/infrastructure/filmEventsProximityService.ts.
 *   Verifies live layer parsing across CoCT ODP and WCG layers, fail-closed
 *   UNKNOWN_COVERAGE semantics on HTTP 500, timeouts, Esri errors, and
 *   ArcGIS exceededTransferLimit, Open-Meteo attribution & outage handling,
 *   and strict EPSG:4326 Null-Island rejection.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  OPEN_METEO_ATTRIBUTION,
  screenFilmEventsLocation,
} from '../filmEventsProximityService';
import { resetFireStationCache } from '../nearestFireStationService';
import { resetCoctFailoverState } from '../../../registry/gisEndpoints';

const BO_KAAP_COORDS: [number, number] = [18.4145, -33.9212];

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('filmEventsProximityService', () => {
  beforeEach(() => {
    resetFireStationCache();
    resetCoctFailoverState();
  });

  it('rejects Null Island [0, 0] and fails closed across all layers as UNKNOWN_COVERAGE', async () => {
    const result = await screenFilmEventsLocation([0, 0], {
      nowMs: Date.parse('2026-12-01T10:00:00Z'),
    });

    assert.equal(result.coordinates, null);
    assert.equal(result.nearestFireStation.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.weather.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.weather.attribution, OPEN_METEO_ATTRIBUTION);
    for (const layer of Object.values(result.layers)) {
      assert.equal(layer.status, 'UNKNOWN_COVERAGE');
      assert.equal(layer.unavailableReason, 'invalid_coordinates');
    }
    assert.equal(result.overlays.unknownCoverageCount, 14);
  });

  it('aggregates available CoCT, WCG, fire station, and Open-Meteo weather layers cleanly', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

      if (url.includes('ODP_SPLIT_5/FeatureServer/7')) {
        return makeJsonResponse({
          features: [
            {
              geometry: { type: 'Point', coordinates: [18.416, -33.923] },
              properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
            },
          ],
        });
      }

      if (url.includes('ODP_SPLIT_3/FeatureServer/3')) {
        return makeJsonResponse({
          features: [
            {
              geometry: { type: 'Point', coordinates: [18.4146, -33.9213] },
              properties: { SITE_NAME: 'Bo-Kaap Heritage Precinct', GRADE: 'Grade II' },
            },
          ],
        });
      }

      if (url.includes('ODP_SPLIT_2/FeatureServer/3')) {
        return makeJsonResponse({
          features: [
            {
              geometry: { type: 'Point', coordinates: [18.4135, -33.9208] },
              properties: { PARK_NAME: 'Bo-Kaap Civic Park' },
            },
          ],
        });
      }

      if (url.includes('ODP_SPLIT_6/FeatureServer/5')) {
        return makeJsonResponse({
          features: [
            {
              geometry: {
                type: 'LineString',
                coordinates: [
                  [18.414, -33.921],
                  [18.415, -33.922],
                ],
              },
              properties: { ROUTE_NAME: 'Signal Hill Scenic Route' },
            },
          ],
        });
      }

      return makeJsonResponse({ features: [] });
    };

    const result = await screenFilmEventsLocation(BO_KAAP_COORDS, {
      fetchImpl: mockFetch,
      nowMs: Date.parse('2026-12-01T10:00:00Z'),
      getWeatherObservation: async () => ({
        data: {
          temperatureC: 22.5,
          apparentTemperatureC: 21.8,
          relativeHumidityPercent: 58,
          precipitationMm: 0,
          windSpeedKmh: 18.4,
          windDirectionDegrees: 165,
          windGustsKmh: 29.2,
          weatherCode: 1,
          conditionDescription: 'Mainly clear',
          isDay: true,
          timestamp: '2026-12-01T10:00:00Z',
          stationCoordinates: BO_KAAP_COORDS,
        },
      }),
    });

    assert.deepEqual(result.coordinates, BO_KAAP_COORDS);
    assert.equal(result.overlays.unknownCoverageCount, 0);
    assert.equal(result.overlays.inHeritageOverlay, true);
    assert.equal(result.overlays.onScenicRouteOrDrive, true);
    assert.equal(result.layers.parks.status, 'AVAILABLE');
    assert.equal(result.layers.parks.count, 1);
    assert.equal(result.layers.parks.items[0].name, 'Bo-Kaap Civic Park');
    assert.equal(result.nearestFireStation.status, 'AVAILABLE');
    assert.equal(result.nearestFireStation.name, 'Roeland Street Fire Station');
    assert.equal(result.weather.status, 'AVAILABLE');
    assert.equal(result.weather.windSpeedKmh, 18.4);
    assert.equal(result.weather.windGustsKmh, 29.2);
    assert.equal(result.weather.attribution, OPEN_METEO_ATTRIBUTION);
  });

  it('marks HTTP 500, timeout, exceededTransferLimit, and weather failures as UNKNOWN_COVERAGE', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

      // Simulate HTTP 500 on CoCT Heritage
      if (url.includes('ODP_SPLIT_3/FeatureServer/3')) {
        return makeJsonResponse({ error: 'Internal Server Error' }, 500);
      }

      // Simulate timeout (AbortError) on WCG Coastal Management Line
      if (url.includes('CoCT_Management_Boundaries/MapServer/0')) {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      }

      // Simulate ArcGIS exceededTransferLimit on WCG Biodiversity Network
      if (url.includes('Conservation/MapServer/8')) {
        return makeJsonResponse({
          features: [],
          exceededTransferLimit: true,
        });
      }

      // Simulate ArcGIS exceededTransferLimit on CoCT Parks (all pages truncated)
      if (url.includes('ODP_SPLIT_2/FeatureServer/3')) {
        return makeJsonResponse({
          features: [
            {
              geometry: { type: 'Point', coordinates: [18.414, -33.921] },
              properties: { PARK_NAME: 'Truncated Park' },
            },
          ],
          exceededTransferLimit: true,
        });
      }

      return makeJsonResponse({ features: [] });
    };

    const result = await screenFilmEventsLocation(BO_KAAP_COORDS, {
      fetchImpl: mockFetch,
      nowMs: Date.parse('2026-12-01T10:00:00Z'),
      getWeatherObservation: async () => {
        throw new Error('Open-Meteo HTTP 503: Service Unavailable');
      },
    });

    assert.equal(result.layers.heritage.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.layers.heritage.count, null);
    assert.equal(result.layers.coastalManagementLine.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.layers.coastalManagementLine.unavailableReason, 'timeout');
    assert.equal(result.layers.biodiversityNetwork.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.layers.biodiversityNetwork.unavailableReason, 'exceeded_transfer_limit');
    assert.equal(result.layers.parks.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.layers.parks.unavailableReason, 'exceeded_transfer_limit');
    assert.equal(result.weather.status, 'UNKNOWN_COVERAGE');
    assert.equal(result.weather.attribution, OPEN_METEO_ATTRIBUTION);
    assert.ok(result.overlays.unknownCoverageCount >= 5);
    assert.ok(result.overlays.unknownCoverageLayers.includes('CoCT Heritage Inventory'));
    assert.ok(result.overlays.unknownCoverageLayers.includes('Coastal Management Line'));
    assert.ok(result.overlays.unknownCoverageLayers.includes('Biodiversity Network'));
    assert.ok(result.overlays.unknownCoverageLayers.includes('Live Weather'));
  });
});
