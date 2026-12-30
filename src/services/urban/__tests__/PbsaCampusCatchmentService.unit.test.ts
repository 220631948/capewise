/**
 * ============================================================
 * FILE: src/services/urban/__tests__/PbsaCampusCatchmentService.unit.test.ts
 * PURPOSE:
 *   Unit tests for PbsaCampusCatchmentService and LocalAmenityCatalog campus
 *   anchor seeding. Verifies Null Island [0, 0] rejection, fail-closed
 *   propagation of ValhallaNetworkProvider 'unavailable' and 'timeout' states,
 *   and 5/10/15-minute pedestrian campus classification across UCT, CPUT, UWC,
 *   and Stellenbosch University.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PbsaCampusCatchmentService,
  PBSA_GIS_SOURCE_ENDPOINTS,
} from '../PbsaCampusCatchmentService';
import { ValhallaNetworkProvider } from '../ValhallaNetworkProvider';
import {
  getWesternCapeCampusAmenities,
  mapMunicipalFacilityCategory,
  mapOsmElementToAmenity,
  WESTERN_CAPE_UNIVERSITY_CAMPUSES,
} from '../LocalAmenityCatalog';
import type { AccessibilityAmenity, AccessibilityNetworkProvider } from '../../../types/accessibilityScorecard';

function makeBoxPolygon(
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
  minutes: 5 | 10 | 15
): GeoJSON.Feature<GeoJSON.Polygon> {
  return {
    type: 'Feature',
    properties: { contour: minutes, minutes },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat],
        ],
      ],
    },
  };
}

describe('LocalAmenityCatalog — Western Cape university campus anchors', () => {
  it('exposes verified EPSG:4326 campus anchors for UCT, CPUT, UWC, and Stellenbosch University', () => {
    const institutions = new Set(WESTERN_CAPE_UNIVERSITY_CAMPUSES.map((c) => c.institution));
    assert.ok(institutions.has('UCT'));
    assert.ok(institutions.has('CPUT'));
    assert.ok(institutions.has('UWC'));
    assert.ok(institutions.has('Stellenbosch University'));

    const amenities = getWesternCapeCampusAmenities();
    assert.equal(amenities.length, WESTERN_CAPE_UNIVERSITY_CAMPUSES.length);
    for (const a of amenities) {
      assert.equal(a.category, 'universityCampuses');
      const [lng, lat] = a.geometry.geometry.coordinates;
      assert.ok(lng > 18 && lng < 19.5, `Expected Western Cape longitude, got ${lng}`);
      assert.ok(lat < -33 && lat > -34.5, `Expected Western Cape latitude, got ${lat}`);
    }
  });

  it('maps municipal and OSM university tags to universityCampuses', () => {
    assert.equal(mapMunicipalFacilityCategory('university', 'coct_social_facilities'), 'universityCampuses');
    const osmCampus = mapOsmElementToAmenity({
      id: 9001,
      lon: 18.4612,
      lat: -33.9577,
      tags: { amenity: 'university', name: 'UCT Upper Campus' },
    });
    assert.ok(osmCampus);
    assert.equal(osmCampus.category, 'universityCampuses');
  });
});

describe('PbsaCampusCatchmentService — coordinate guards & Valhalla fail-closed contracts', () => {
  it('rejects Null Island [0, 0] and out-of-range coordinates before calling Valhalla', async () => {
    let fetchCalled = false;
    const provider = new ValhallaNetworkProvider({
      baseUrl: 'http://valhalla.internal:8002',
      fetchImpl: (async () => {
        fetchCalled = true;
        throw new Error('Should not be called');
      }) as typeof fetch,
    });
    const service = new PbsaCampusCatchmentService({ networkProvider: provider });

    await assert.rejects(
      () => service.evaluateCatchment('C01600000000045600000', [0, 0]),
      /Null-Island/i
    );
    await assert.rejects(
      () => service.evaluateCatchment('C01600000000045600000', [220, -33.95]),
      /EPSG:4326/i
    );
    assert.equal(fetchCalled, false, 'Valhalla must not be queried for invalid coordinates');
  });

  it('propagates explicit unavailable status when Valhalla container is unreachable', async () => {
    const provider = new ValhallaNetworkProvider({
      baseUrl: 'http://valhalla.internal:8002',
      fetchImpl: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    });
    const service = new PbsaCampusCatchmentService({
      networkProvider: provider,
      timeoutMs: 250,
    });

    const result = await service.evaluateCatchment('C01600000000045600000', [18.4612, -33.9577]);
    assert.equal(result.status, 'unavailable');
    assert.deepEqual(result.campuses, []);
    assert.equal(result.nearestWalkableCampus, null);
    assert.equal(result.transitWithin15Min, null);
    assert.equal(result.provenance.evidenceTier, 'unavailable');
    assert.ok(result.unavailableReason && result.unavailableReason.length > 0);
  });

  it('propagates explicit timeout status when Valhalla exceeds timeout bound', async () => {
    const slowProvider: AccessibilityNetworkProvider = {
      getContours: () =>
        new Promise(() => {
          // Never resolves — triggers DeterministicNetworkProviderAdapter timeout
        }),
    };
    const service = new PbsaCampusCatchmentService({
      networkProvider: slowProvider,
      timeoutMs: 20,
    });

    const result = await service.evaluateCatchment('C01600000000045600000', [18.4612, -33.9577]);
    assert.equal(result.status, 'timeout');
    assert.deepEqual(result.campusesWithin15Min, []);
    assert.equal(result.nearestWalkableCampus, null);
    assert.equal(result.provenance.evidenceTier, 'unavailable');
  });

  it('classifies campuses into 5, 10, and 15-minute contours and includes transit & GIS provenance', async () => {
    // Origin near UCT Upper Campus [18.4612, -33.9577]
    const provider = new ValhallaNetworkProvider({
      baseUrl: 'http://valhalla.internal:8002',
      networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              // 5-min box covers UCT Upper [18.4612, -33.9577]
              makeBoxPolygon(18.458, -33.961, 18.464, -33.955, 5),
              // 10-min box covers UCT Middle [18.4675, -33.9585]
              makeBoxPolygon(18.455, -33.962, 18.470, -33.952, 10),
              // 15-min box covers UCT Health Sciences [18.4651, -33.9416] and CPUT Mowbray [18.4728, -33.9453]
              makeBoxPolygon(18.452, -33.964, 18.475, -33.940, 15),
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
    });

    const transitAmenities: AccessibilityAmenity[] = [
      {
        id: 'bus_1',
        category: 'mycitiBusStops',
        geometry: {
          type: 'Feature',
          properties: { name: 'Rondebosch MyCiTi' },
          geometry: { type: 'Point', coordinates: [18.463, -33.957] },
        },
      },
      {
        id: 'rail_1',
        category: 'railStations',
        geometry: {
          type: 'Feature',
          properties: { name: 'Rondebosch Station' },
          geometry: { type: 'Point', coordinates: [18.471, -33.960] },
        },
      },
    ];

    const service = new PbsaCampusCatchmentService({
      networkProvider: provider,
      timeoutMs: 500,
    });

    const result = await service.evaluateCatchment(
      'C01600000000045600000',
      [18.4612, -33.9577],
      transitAmenities
    );

    assert.equal(result.status, 'available');
    assert.equal(result.provenance.evidenceTier, 'Tier 0');
    assert.ok(result.nearestWalkableCampus);
    assert.equal(result.nearestWalkableCampus.id, 'campus_uct_upper');
    assert.equal(result.nearestWalkableCampus.walkBandMinutes, 5);

    const middle = result.campuses.find((c) => c.id === 'campus_uct_middle');
    assert.equal(middle?.walkBandMinutes, 10);

    const health = result.campuses.find((c) => c.id === 'campus_uct_health_sciences');
    assert.equal(health?.walkBandMinutes, 15);

    const stellenbosch = result.campuses.find((c) => c.id === 'campus_su_main');
    assert.equal(stellenbosch?.walkBandMinutes, null);

    assert.equal(result.transitWithin15Min?.mycitiBusStops15Min, 1);
    assert.equal(result.transitWithin15Min?.railStations15Min, 1);
    assert.equal(result.gisSources.mycitiStops, PBSA_GIS_SOURCE_ENDPOINTS.mycitiStops);
    assert.equal(result.gisSources.planningCadastre, PBSA_GIS_SOURCE_ENDPOINTS.planningCadastre);
  });
});
