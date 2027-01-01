/**
 * ============================================================
 * FILE: src/services/logistics/__tests__/constructionLogisticsService.unit.test.ts
 * PURPOSE:
 *   Unit test suite verifying construction logistics and tower crane oversail
 *   screening: EPSG:4326 & Null Island guardrails, modular Turf geometry
 *   calculations, deduplicated SpatialNeighborCoordinator caching, fail-closed
 *   UNKNOWN_COVERAGE semantics on HTTP errors / timeouts / truncated ArcGIS
 *   pages, verified statutory citation mappings, and 2D logistics DXF export.
 *
 * RESPONSIBILITIES:
 *   - Test coordinate validation and Null Island rejection for mast & parcel.
 *   - Test jib circle area, hoarding buffer area, and neighbor overlap area (m²).
 *   - Test SpatialNeighborCoordinator cache reuse on narrower jib radius.
 *   - Test fail-closed UNKNOWN_COVERAGE on HTTP 500, timeout, and pagination truncation.
 *   - Test verified StatutoryCitationKey mappings and 2D logistics DXF export.
 *
 * ARCHITECTURE ROLE:
 *   Offline deterministic unit test suite auto-discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../constructionLogisticsService
 *   - ../../spatialNeighborCoordinator
 *   - ../../permitwise/statutoryCitationRegistry
 *   - ../../cad/dxfEnvelopeExporter
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial unit test suite for construction logistics & crane oversail screener.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import type { Feature, FeatureCollection, Geometry, Polygon } from 'geojson';
import {
  COCT_AGOL_LAYERS,
  COCT_ODP_LAYERS,
} from '../../../registry/gisEndpoints';
import {
  createSpatialNeighborCoordinator,
} from '../../spatialNeighborCoordinator';
import {
  getStatutoryCitation,
} from '../../permitwise/statutoryCitationRegistry';
import {
  CadDxfInputError,
  DXF_LAYER_CRANE_SWEEP,
  DXF_LAYER_DISCLAIMER,
  DXF_LAYER_HOARDING_FOOTPRINT,
  DXF_LAYER_LOGISTICS_CONFLICTS,
  exportLogisticsDxfOverlay,
} from '../../cad/dxfEnvelopeExporter';
import {
  CONSTRUCTION_LOGISTICS_DISCLAIMER,
  computeConstructionLogisticsGeometry,
  screenConstructionLogistics,
  validateCraneMastCoordinate,
} from '../constructionLogisticsService';

// Cape Town CBD test anchor (EPSG:4326 [lng, lat])
const CAPE_TOWN_MAST: [number, number] = [18.4241, -33.9249];

// ~20m x 20m host parcel centered around CAPE_TOWN_MAST
const HOST_PARCEL: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.4240, -33.9250],
      [18.4242, -33.9250],
      [18.4242, -33.9248],
      [18.4240, -33.9248],
      [18.4240, -33.9250],
    ],
  ],
};

// Adjacent east neighbor parcel (~10m to ~35m east of mast — intersected by 30m & 50m jib)
const NEAR_NEIGHBOR_FEATURE: Feature<Polygon> = {
  type: 'Feature',
  properties: {
    PRTY_NMBR: '1042',
    SG26_CODE: 'C01600070000104200000',
    OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
  },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.42422, -33.9250],
        [18.42448, -33.9250],
        [18.42448, -33.9248],
        [18.42422, -33.9248],
        [18.42422, -33.9250],
      ],
    ],
  },
};

// Farther east neighbor parcel (~38m to ~58m east of mast — intersected by 50m jib, NOT 30m jib)
const FAR_NEIGHBOR_FEATURE: Feature<Polygon> = {
  type: 'Feature',
  properties: {
    PRTY_NMBR: '1043',
    SG26_CODE: 'C01600070000104300000',
    OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
  },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.42452, -33.9250],
        [18.42474, -33.9250],
        [18.42474, -33.9248],
        [18.42452, -33.9248],
        [18.42452, -33.9250],
      ],
    ],
  },
};

const HOST_PARCEL_FEATURE: Feature<Polygon> = {
  type: 'Feature',
  properties: {
    PRTY_NMBR: '1041',
    SG26_CODE: 'C01600070000104100000',
    OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
  },
  geometry: HOST_PARCEL,
};

function makeJsonResponse(
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function emptyFc(): FeatureCollection<Geometry> {
  return { type: 'FeatureCollection', features: [] };
}

test('rejects Null Island [0, 0], non-finite, and out-of-bounds crane mast & parcel coordinates', () => {
  assert.throws(() => validateCraneMastCoordinate([0, 0]), /\[0, 0\]/);
  assert.throws(() => validateCraneMastCoordinate([0.00001, -0.00001]), /\[0, 0\]/);
  assert.throws(() => validateCraneMastCoordinate([Number.NaN, -33.92]), /finite/i);
  assert.throws(() => validateCraneMastCoordinate([18.42, Number.POSITIVE_INFINITY]), /finite/i);
  assert.throws(() => validateCraneMastCoordinate([181, -33.92]), /EPSG:4326/);
  assert.throws(() => validateCraneMastCoordinate([18.42, -95]), /EPSG:4326/);

  const nullIslandParcel: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [18.4242, -33.9250],
        [18.4242, -33.9248],
        [0, 0],
      ],
    ],
  };
  assert.throws(
    () =>
      computeConstructionLogisticsGeometry({
        craneMast: CAPE_TOWN_MAST,
        jibRadiusMeters: 40,
        hoardingOffsetMeters: 2,
        parcelPolygon: nullIslandParcel,
      }),
    /\[0, 0\]/,
  );
});

test('computes modular Turf jib circle area and hoarding perimeter buffer area accurately', () => {
  const geom = computeConstructionLogisticsGeometry({
    craneMast: CAPE_TOWN_MAST,
    jibRadiusMeters: 40,
    hoardingOffsetMeters: 3,
    parcelPolygon: HOST_PARCEL,
  });

  // Area of 40m radius circle ~= pi * 40^2 ~= 5026.5 m² (64-step polygon within ~2%)
  assert.ok(geom.jibSweepAreaSqm > 4850 && geom.jibSweepAreaSqm < 5150, `Unexpected jib area: ${geom.jibSweepAreaSqm}`);
  // Buffered parcel (+3m around ~18.5m x 22.2m parcel) should be larger than unbuffered parcel (~410 m²)
  const unbuffered = computeConstructionLogisticsGeometry({
    craneMast: CAPE_TOWN_MAST,
    jibRadiusMeters: 40,
    hoardingOffsetMeters: 0,
    parcelPolygon: HOST_PARCEL,
  });
  assert.ok(
    geom.hoardingAreaSqm > unbuffered.hoardingAreaSqm + 150,
    `Expected hoarding buffer (${geom.hoardingAreaSqm}) > unbuffered (${unbuffered.hoardingAreaSqm})`,
  );
  assert.equal(geom.jibSweepFeature.geometry.type, 'Polygon');
  assert.equal(geom.combinedBbox.length, 4);
});

test('deduplicates neighbor parcel radius lookups via SpatialNeighborCoordinator and computes overlap m²', async () => {
  const coordinator = createSpatialNeighborCoordinator({ ttlMs: 60_000 });
  let propertyFetchCount = 0;

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(COCT_AGOL_LAYERS.property.url)) {
      propertyFetchCount += 1;
      return makeJsonResponse({
        type: 'FeatureCollection',
        features: [HOST_PARCEL_FEATURE, NEAR_NEIGHBOR_FEATURE, FAR_NEIGHBOR_FEATURE],
      });
    }
    return makeJsonResponse(emptyFc());
  };

  // First screen at 50m jib radius -> fetches property layer once, intersects BOTH neighbors (excludes host)
  const wideResult = await screenConstructionLogistics(
    {
      craneMast: CAPE_TOWN_MAST,
      jibRadiusMeters: 50,
      hoardingOffsetMeters: 2.5,
      parcelPolygon: HOST_PARCEL,
      hostErfNumber: '1041',
    },
    { fetchImpl: mockFetch, useProxy: false, neighborCoordinator: coordinator, nowMs: 1_700_000_000_000 },
  );

  assert.equal(propertyFetchCount, 1);
  assert.equal(wideResult.neighborOversail.fromCache, false);
  assert.equal(wideResult.neighborOversail.status, 'CONFLICT');
  assert.equal(wideResult.neighborOversail.parcels.length, 2);
  assert.ok(wideResult.neighborOversail.parcels.every((p) => p.erfNumber !== '1041'));
  assert.ok(wideResult.neighborOversail.parcels.every((p) => p.overlapAreaSqm > 0));

  // Second screen at narrower 30m jib radius -> MUST reuse cached property lookup (0 extra fetches)
  const narrowResult = await screenConstructionLogistics(
    {
      craneMast: CAPE_TOWN_MAST,
      jibRadiusMeters: 30,
      hoardingOffsetMeters: 2.5,
      parcelPolygon: HOST_PARCEL,
      hostErfNumber: '1041',
    },
    { fetchImpl: mockFetch, useProxy: false, neighborCoordinator: coordinator, nowMs: 1_700_000_001_000 },
  );

  assert.equal(propertyFetchCount, 1, 'Narrower jib radius should reuse cached neighbor query');
  assert.equal(narrowResult.neighborOversail.fromCache, true);
  assert.equal(narrowResult.neighborOversail.parcels.length, 1);
  assert.equal(narrowResult.neighborOversail.parcels[0].erfNumber, '1042');
  assert.ok(narrowResult.neighborOversail.parcels[0].overlapAreaSqm > 0);
});

test('screens all 6 conflict layers and maps triggered conflicts to verified StatutoryCitationKey entries', async () => {
  const coordinator = createSpatialNeighborCoordinator({ ttlMs: 60_000 });

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(COCT_AGOL_LAYERS.property.url)) {
      return makeJsonResponse({
        type: 'FeatureCollection',
        features: [NEAR_NEIGHBOR_FEATURE],
      });
    }
    if (url.startsWith(COCT_ODP_LAYERS.mycitiStops.url)) {
      return makeJsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { STOP_NAME: 'Civic Centre Station' },
            geometry: { type: 'Point', coordinates: [18.42415, -33.92492] },
          },
        ],
      });
    }
    if (url.startsWith(COCT_ODP_LAYERS.electricitySubstations.url)) {
      return makeJsonResponse({
        type: 'Feature',
        features: [
          {
            type: 'Feature',
            properties: { SUB_NAME: 'Strand Street Mini-Sub' },
            geometry: { type: 'Point', coordinates: [18.42412, -33.92488] },
          },
        ],
      });
    }
    return makeJsonResponse(emptyFc());
  };

  const result = await screenConstructionLogistics(
    {
      craneMast: CAPE_TOWN_MAST,
      jibRadiusMeters: 40,
      hoardingOffsetMeters: 3,
      parcelPolygon: HOST_PARCEL,
    },
    { fetchImpl: mockFetch, useProxy: false, neighborCoordinator: coordinator },
  );

  assert.equal(result.overallStatus, 'CONFLICTS_FOUND');
  assert.equal(result.hasUnknownCoverage, false);
  assert.equal(result.canClaimClear, false);
  assert.equal(result.conflicts.length, 6);

  const myciti = result.conflicts.find((c) => c.key === 'mycitiStops');
  assert.equal(myciti?.status, 'CONFLICT');
  assert.equal(myciti?.overlapCount, 1);

  const keys = new Set(result.triggeredPermits.map((p) => p.citationKey));
  assert.ok(keys.has('CRANE_OVERSAIL_NEIGHBOR_CONSENT'));
  assert.ok(keys.has('COCT_SIDEWALK_HOARDING_PERMIT'));
  assert.ok(keys.has('COCT_TEMP_ROAD_CLOSURE_TMP'));
  assert.ok(keys.has('OHS_ELECTRICAL_COC'));

  for (const permit of result.triggeredPermits) {
    const verified = getStatutoryCitation(permit.citationKey);
    assert.equal(verified.key, permit.citationKey);
    assert.ok(verified.sectionRef.length > 0);
  }
  assert.equal(result.disclaimer, CONSTRUCTION_LOGISTICS_DISCLAIMER);
});

test('fails closed to UNKNOWN_COVERAGE on upstream HTTP 500 error and blocks CLEAR summary', async () => {
  const coordinator = createSpatialNeighborCoordinator({ ttlMs: 60_000 });

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    // Match across both primary and failover CoCT hosts (ODP_SPLIT_6/FeatureServer/11 = taxiRoutes)
    if (url.includes('/ODP_SPLIT_6/FeatureServer/11')) {
      return new Response('Internal Server Error', { status: 500 });
    }
    return makeJsonResponse(emptyFc());
  };

  const result = await screenConstructionLogistics(
    {
      craneMast: CAPE_TOWN_MAST,
      jibRadiusMeters: 30,
      hoardingOffsetMeters: 0,
      parcelPolygon: HOST_PARCEL,
    },
    { fetchImpl: mockFetch, useProxy: false, neighborCoordinator: coordinator },
  );

  const taxiLayer = result.conflicts.find((c) => c.key === 'taxiRoutes');
  assert.equal(taxiLayer?.status, 'UNKNOWN_COVERAGE');
  assert.match(taxiLayer?.errorReason ?? '', /500/);
  assert.equal(result.overallStatus, 'UNKNOWN_COVERAGE');
  assert.equal(result.hasUnknownCoverage, true);
  assert.equal(result.canClaimClear, false);
});

test('fails closed to UNKNOWN_COVERAGE on truncated ArcGIS pagination pages', async () => {
  const coordinator = createSpatialNeighborCoordinator({ ttlMs: 60_000 });

  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    // Match across both primary and failover CoCT hosts (ODP_SPLIT_6/FeatureServer/8 = roadCenterline)
    if (url.includes('/ODP_SPLIT_6/FeatureServer/8')) {
      // Every page claims exceededTransferLimit: true -> hits MAX_ARCGIS_PAGES_PER_LAYER and fails closed
      return makeJsonResponse({
        type: 'FeatureCollection',
        exceededTransferLimit: true,
        features: [
          {
            type: 'Feature',
            properties: { STR_NAME: 'Adderley St' },
            geometry: {
              type: 'LineString',
              coordinates: [
                [18.4200, -33.9200],
                [18.4205, -33.9205],
              ],
            },
          },
        ],
      });
    }
    return makeJsonResponse(emptyFc());
  };

  const result = await screenConstructionLogistics(
    {
      craneMast: CAPE_TOWN_MAST,
      jibRadiusMeters: 30,
      hoardingOffsetMeters: 0,
      parcelPolygon: HOST_PARCEL,
    },
    { fetchImpl: mockFetch, useProxy: false, neighborCoordinator: coordinator },
  );

  const roadLayer = result.conflicts.find((c) => c.key === 'roadCenterline');
  assert.equal(roadLayer?.status, 'UNKNOWN_COVERAGE');
  assert.equal(roadLayer?.truncated, true);
  assert.equal(result.overallStatus, 'UNKNOWN_COVERAGE');
  assert.equal(result.canClaimClear, false);
});

test('fails closed to UNKNOWN_COVERAGE on upstream timeout and truncated neighbor property feed', async () => {
  const coordinator = createSpatialNeighborCoordinator({ ttlMs: 60_000 });

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith(COCT_AGOL_LAYERS.property.url)) {
      return makeJsonResponse({
        type: 'FeatureCollection',
        exceededTransferLimit: true,
        features: [NEAR_NEIGHBOR_FEATURE],
      });
    }
    if (url.includes('/ODP_SPLIT_6/FeatureServer/6')) {
      // parkingPt1 hangs until aborted by timeoutMs
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }
    return makeJsonResponse(emptyFc());
  };

  const result = await screenConstructionLogistics(
    {
      craneMast: CAPE_TOWN_MAST,
      jibRadiusMeters: 40,
      hoardingOffsetMeters: 2,
      parcelPolygon: HOST_PARCEL,
    },
    { fetchImpl: mockFetch, useProxy: false, neighborCoordinator: coordinator, timeoutMs: 40 },
  );

  assert.equal(result.neighborOversail.status, 'UNKNOWN_COVERAGE');
  assert.equal(result.neighborOversail.truncated, true);
  const parkingLayer = result.conflicts.find((c) => c.key === 'parkingPt1');
  assert.equal(parkingLayer?.status, 'UNKNOWN_COVERAGE');
  assert.match(parkingLayer?.errorReason ?? '', /timed out/i);
  assert.equal(result.overallStatus, 'UNKNOWN_COVERAGE');
  assert.equal(result.canClaimClear, false);
});

test('exports projected 2D logistics overlay DXF with non-PLS disclaimer and rejects Null Island', () => {
  const dxfResult = exportLogisticsDxfOverlay({
    craneMast: CAPE_TOWN_MAST,
    jibRadiusMeters: 45,
    hoardingOffsetMeters: 3,
    parcelRing: HOST_PARCEL.coordinates[0].map((c) => [c[0], c[1]]),
    siteName: 'ERF 1041 CBD Tower',
    coordinateMode: 'georeferenced_lo19',
    oversailingNeighborCount: 2,
    conflicts: [
      {
        layer: 'MyCiTi Bus Stops',
        label: 'Civic Centre Station',
        coordinates: [18.42415, -33.92492],
        distanceMeters: 6,
      },
    ],
  });

  assert.equal(dxfResult.summary.dxfVersion, 'AC1015');
  assert.equal(dxfResult.summary.epsg, 2048);
  assert.deepEqual(dxfResult.summary.layers, [
    DXF_LAYER_CRANE_SWEEP,
    DXF_LAYER_HOARDING_FOOTPRINT,
    DXF_LAYER_LOGISTICS_CONFLICTS,
    DXF_LAYER_DISCLAIMER,
  ]);
  assert.match(dxfResult.dxf, /01_CRANE_JIB_SWEEP/);
  assert.match(dxfResult.dxf, /02_HOARDING_FOOTPRINT/);
  assert.match(dxfResult.dxf, /Professional Land Surveyor \(PLS\)/);
  assert.ok(dxfResult.previewSvgPaths.jibSweep.length > 0);
  assert.ok(dxfResult.previewSvgPaths.hoardingFootprint.length > 0);

  assert.throws(
    () =>
      exportLogisticsDxfOverlay({
        craneMast: [0, 0],
        jibRadiusMeters: 40,
        hoardingOffsetMeters: 2,
      }),
    CadDxfInputError,
  );
});
