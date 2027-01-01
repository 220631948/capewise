/**
 * ============================================================
 * FILE: src/services/infrastructure/__tests__/hospitalityProximityService.unit.test.ts
 * PURPOSE:
 *   Unit tests for server-side 500m hospitality sensitive-use proximity
 *   and nearest fire-station service (screenHospitalityProximity):
 *   Null-Island rejection, EPSG:4326 queries, Haversine 500m filtering,
 *   and independent fail-closed outage provenance.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { screenHospitalityProximity } from '../hospitalityProximityService.ts';

const CAPE_TOWN_CBD: [number, number] = [18.4241, -33.9249];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('hospitalityProximityService', () => {
  it('rejects Null Island [0, 0] and out-of-bounds coordinates without calling upstream', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return jsonResponse({ features: [] });
    };

    const nullRes = await screenHospitalityProximity([0, 0], { fetchImpl, nowMs: 1_700_000_000_000 });
    assert.strictEqual(nullRes.coordinates, null);
    assert.strictEqual(nullRes.schools.status, 'unavailable');
    assert.strictEqual(nullRes.schools.unavailableReason, 'invalid_coordinates');
    assert.strictEqual(nullRes.healthFacilities.status, 'unavailable');
    assert.strictEqual(nullRes.healthFacilities.unavailableReason, 'invalid_coordinates');
    assert.strictEqual(nullRes.nearestFireStation.status, 'unavailable');
    assert.strictEqual(nullRes.nearestFireStation.unavailableReason, 'invalid_coordinates');

    const oobRes = await screenHospitalityProximity([200, -33.9], { fetchImpl });
    assert.strictEqual(oobRes.schools.status, 'unavailable');
    assert.strictEqual(oobRes.schools.unavailableReason, 'invalid_coordinates');
    assert.strictEqual(calls, 0);
  });

  it('filters schools and health facilities to 500m sorted by distance and returns nearest fire station', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);

      if (url.includes('Community_Services')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              geometry: { type: 'Point', coordinates: [18.4252, -33.9249] }, // ~102m
              properties: { SCHL_NAME: 'Cape Town Central Primary', PHASE: 'Primary' },
            },
            {
              geometry: { type: 'Point', coordinates: [18.4241, -33.9225] }, // ~267m
              properties: { SCHL_NAME: 'Gardens High School', PHASE: 'Secondary' },
            },
            {
              geometry: { type: 'Point', coordinates: [18.435, -33.9249] }, // ~1007m (> 500m, excluded)
              properties: { SCHL_NAME: 'Distant Academy', PHASE: 'Secondary' },
            },
          ],
        });
      }

      if (url.includes('ODP_SPLIT_2/FeatureServer/13')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              geometry: { type: 'Point', coordinates: [18.4265, -33.9255] }, // ~231m
              properties: { NAME: 'City Centre Clinic', CLASS: 'Clinic' },
            },
          ],
        });
      }

      if (url.includes('ODP_SPLIT_5/FeatureServer/7')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              geometry: { type: 'Point', coordinates: [18.4215, -33.9295] }, // ~565m
              properties: { FIRE_STN_NAME: 'Roeland Street Fire Station' },
            },
            {
              geometry: { type: 'Point', coordinates: [18.48, -33.95] },
              properties: { FIRE_STN_NAME: 'Epping Fire Station' },
            },
          ],
        });
      }

      return jsonResponse({ features: [] }, 404);
    };

    const result = await screenHospitalityProximity(CAPE_TOWN_CBD, {
      fetchImpl,
      nowMs: 1_700_000_000_000,
    });

    assert.deepStrictEqual(result.coordinates, CAPE_TOWN_CBD);
    assert.strictEqual(result.radiusMeters, 500);
    assert.strictEqual(result.attribution, 'City of Cape Town Open Data Portal');

    assert.strictEqual(result.schools.status, 'available');
    assert.strictEqual(result.schools.count, 2);
    assert.strictEqual(result.schools.items[0].name, 'Cape Town Central Primary');
    assert.strictEqual(result.schools.items[1].name, 'Gardens High School');
    assert.ok(result.schools.items[0].distanceMeters < result.schools.items[1].distanceMeters);
    assert.ok(result.schools.items.every((item) => item.distanceMeters <= 500));

    assert.strictEqual(result.healthFacilities.status, 'available');
    assert.strictEqual(result.healthFacilities.count, 1);
    assert.strictEqual(result.healthFacilities.items[0].name, 'City Centre Clinic');

    assert.strictEqual(result.nearestFireStation.status, 'available');
    assert.strictEqual(result.nearestFireStation.name, 'Roeland Street Fire Station');
    assert.ok(
      typeof result.nearestFireStation.distanceMeters === 'number' &&
        result.nearestFireStation.distanceMeters > 0 &&
        result.nearestFireStation.distanceMeters < 1000
    );

    assert.ok(requestedUrls.some((u) => u.includes('inSR=4326') && u.includes('outSR=4326')));
  });

  it('fails closed independently per layer on HTTP outage, ArcGIS error, or timeout', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes('Community_Services')) {
        const err = new Error('The operation was aborted');
        err.name = 'AbortError';
        throw err;
      }

      if (url.includes('ODP_SPLIT_2/FeatureServer/13')) {
        return jsonResponse({ features: [] }, 200);
      }

      if (url.includes('ODP_SPLIT_5/FeatureServer/7')) {
        return jsonResponse({ error: { code: 500, message: 'ArcGIS service error' } }, 200);
      }

      return jsonResponse({}, 503);
    };

    const result = await screenHospitalityProximity(CAPE_TOWN_CBD, {
      fetchImpl,
      nowMs: 1_700_000_000_000,
    });

    assert.strictEqual(result.schools.status, 'unavailable');
    assert.strictEqual(result.schools.count, null);
    assert.strictEqual(result.schools.unavailableReason, 'timeout');

    assert.strictEqual(result.healthFacilities.status, 'available');
    assert.strictEqual(result.healthFacilities.count, 0);

    assert.strictEqual(result.nearestFireStation.status, 'unavailable');
    assert.strictEqual(result.nearestFireStation.unavailableReason, 'arcgis_error_500');
  });
});
