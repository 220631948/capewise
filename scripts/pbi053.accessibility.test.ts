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
import type { AccessibilityAmenity, AccessibilityNetworkProvider, NetworkContourSet } from '../src/types/accessibilityScorecard.ts';
import {
  AccessibilityScorecardService,
  countAmenitiesWithinContour
} from '../src/services/urban/AccessibilityScorecardService.ts';
import { FifteenMinuteCityService } from '../src/services/planning/FifteenMinuteCityService.ts';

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

  test('counts universityCampuses and ignores untrusted or prototype-polluting category keys', () => {
    const counts = countAmenitiesWithinContour([
      amenity('campus-1', 'universityCampuses', [18.4245, -33.9245]),
      amenity('proto-1', '__proto__' as unknown as AccessibilityAmenity['category'], [18.4245, -33.9245]),
      amenity('ctor-1', 'constructor' as unknown as AccessibilityAmenity['category'], [18.4245, -33.9245]),
      amenity('unknown-1', 'arbitraryKey' as unknown as AccessibilityAmenity['category'], [18.4245, -33.9245])
    ], contours.minutes15);
    assert.deepEqual(counts, {
      schools: 0,
      healthcare: 0,
      groceryRetail: 0,
      publicParks: 0,
      mycitiBusStops: 0,
      railStations: 0,
      universityCampuses: 1
    });
    assert.equal(Object.prototype.hasOwnProperty.call(counts, 'arbitraryKey'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(counts, 'constructor'), false);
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
