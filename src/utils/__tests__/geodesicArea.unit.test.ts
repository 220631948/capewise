/**
 * ============================================================
 * FILE: src/utils/__tests__/geodesicArea.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/geodesicArea.ts verifying accurate WGS84
 *   geodesic polygon area computation for GeoJSON and ArcGIS EsriJSON
 *   inputs, DMS 2015 SR1 band classification parity, and strict rejection
 *   of invalid, projected, zero-area, or Null-Island geometries.
 *
 * RESPONSIBILITIES:
 *   - Verify CBD Erf 4914-RE (~429.5 m²) and Kommetjie SR1 (~495.9 m²)
 *     WGS84 polygons match spherical-excess area within 0.5%
 *   - Verify DmsScheduleRepository.resolveEnvelope classifies the 495.9 m²
 *     Kommetjie SR1 parcel into the >350-500 m² band instead of >650-1000 m²
 *   - Verify GeoJSON Polygon, MultiPolygon, Feature, and EsriJSON { rings }
 *     (including unclosed rings, holes, and multi-part parcels)
 *   - Verify rejection of Null-Island, non-finite, Web Mercator (EPSG:3857),
 *     zero-area, and non-polygon inputs
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite executed by `npm run test:unit` and
 *   `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - computeGeodesicAreaSqm
 *   - DmsScheduleRepository.resolveEnvelope
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../geodesicArea
 *   - ../../services/permitwise/DmsScheduleRepository
 *
 * DATA FLOW:
 *   Input:  WGS84 Cape Town polygons and malformed/invalid geometries
 *   Output: Assertions on computed geodesic area (m²) and SR1 envelope band
 *
 * CHANGE NOTES:
 *   - Created alongside src/utils/geodesicArea.ts.
 *
 * AI AGENT NOTES:
 *   - Purely deterministic; never imports @turf/turf barrel.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeGeodesicAreaSqm } from '../geodesicArea';
import { dmsScheduleRepository } from '../../services/permitwise/DmsScheduleRepository';

const WGS84_RADIUS_M = 6_378_137;

/**
 * Independent WGS84 spherical-excess ring area oracle (m²) to cross-check
 * computeGeodesicAreaSqm without importing @turf/turf.
 */
function sphericalExcessRingAreaSqm(ring: [number, number][]): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  let total = 0;
  const len = ring.length;
  for (let i = 0; i < len - 1; i++) {
    const [lng1, lat1] = ring[i];
    const [lng2, lat2] = ring[i + 1];
    total += (rad(lng2) - rad(lng1)) * (2 + Math.sin(rad(lat1)) + Math.sin(rad(lat2)));
  }
  return Math.abs((total * WGS84_RADIUS_M * WGS84_RADIUS_M) / 2);
}

// Cape Town CBD Erf 4914-RE reference polygon (~429.5 m² at lat -33.9249)
const CBD_ERF_4914_RING: [number, number][] = [
  [18.4241, -33.9249],
  [18.4241 + 0.00023249, -33.9249],
  [18.4241 + 0.00023249, -33.9249 + 0.000179663],
  [18.4241, -33.9249 + 0.000179663],
  [18.4241, -33.9249],
];

// Kommetjie SR1 reference polygon (~495.9 m² at lat -34.1390; Web Mercator Shape__Area ~724.0 m²)
const KOMMETJIE_SR1_RING: [number, number][] = [
  [18.326, -34.139],
  [18.326 + 0.000269111, -34.139],
  [18.326 + 0.000269111, -34.139 + 0.000179663],
  [18.326, -34.139 + 0.000179663],
  [18.326, -34.139],
];

describe('computeGeodesicAreaSqm', () => {
  it('computes 429.5 m² (within 0.5%) for CBD Erf 4914-RE matching WGS84 spherical-excess area', () => {
    const poly = { type: 'Polygon' as const, coordinates: [CBD_ERF_4914_RING] };
    const area = computeGeodesicAreaSqm(poly);
    const oracle = sphericalExcessRingAreaSqm(CBD_ERF_4914_RING);

    assert.ok(area !== undefined, 'Expected finite geodesic area');
    assert.ok(
      Math.abs(area - 429.5) / 429.5 < 0.005,
      `Expected ~429.5 m² (within 0.5%), got ${area}`
    );
    assert.ok(
      Math.abs(area - oracle) / oracle < 0.005,
      `Expected area ${area} to match spherical-excess oracle ${oracle} within 0.5%`
    );
  });

  it('computes 495.9 m² (within 0.5%) for Kommetjie SR1 and classifies in DMS 2015 >350-500 m² band', () => {
    const poly = { type: 'Polygon' as const, coordinates: [KOMMETJIE_SR1_RING] };
    const area = computeGeodesicAreaSqm(poly);
    const oracle = sphericalExcessRingAreaSqm(KOMMETJIE_SR1_RING);

    assert.ok(area !== undefined, 'Expected finite geodesic area');
    assert.ok(
      Math.abs(area - 495.9) / 495.9 < 0.005,
      `Expected ~495.9 m² (within 0.5%), got ${area}`
    );
    assert.ok(
      Math.abs(area - oracle) / oracle < 0.005,
      `Expected area ${area} to match spherical-excess oracle ${oracle} within 0.5%`
    );

    // Verify DMS 2015 SR1 band classification uses >350-500m² (Item 22: 65% coverage, 1.5m common setback, 350 m² GFA)
    // instead of the inflated >650-1000m² band (Shape__Area ~724 m²: 50% coverage, 3m common setback, 500 m² GFA).
    const geodesicEnvelope = dmsScheduleRepository.resolveEnvelope('SR1', area);
    const inflatedEnvelope = dmsScheduleRepository.resolveEnvelope('SR1', 724.0);

    assert.ok(geodesicEnvelope);
    assert.ok(inflatedEnvelope);
    assert.ok(
      geodesicEnvelope.bylawSection.includes('>350-500m²'),
      `Expected >350-500m² band, got ${geodesicEnvelope.bylawSection}`
    );
    assert.equal(geodesicEnvelope.coveragePct, 65);
    assert.equal(geodesicEnvelope.commonSetbackM, 1.5);
    assert.equal(geodesicEnvelope.permissibleGfaSqm, 350);
    assert.ok(
      inflatedEnvelope.bylawSection.includes('>650-1000m²'),
      `Expected inflated 724 m² to fall in >650-1000m² band, got ${inflatedEnvelope.bylawSection}`
    );
    assert.equal(inflatedEnvelope.coveragePct, 50);
    assert.equal(inflatedEnvelope.commonSetbackM, 3);
  });

  it('supports GeoJSON Feature, MultiPolygon, and unclosed rings', () => {
    const feature = {
      type: 'Feature' as const,
      properties: { Shape__Area: 99999 },
      geometry: { type: 'Polygon' as const, coordinates: [CBD_ERF_4914_RING] },
    };
    const featureArea = computeGeodesicAreaSqm(feature);
    assert.ok(featureArea !== undefined);
    assert.ok(Math.abs(featureArea - 429.5) / 429.5 < 0.005);

    const multiPoly = {
      type: 'MultiPolygon' as const,
      coordinates: [[CBD_ERF_4914_RING], [KOMMETJIE_SR1_RING]],
    };
    const multiArea = computeGeodesicAreaSqm(multiPoly);
    assert.ok(multiArea !== undefined);
    assert.ok(Math.abs(multiArea - (429.5 + 495.9)) / (429.5 + 495.9) < 0.005);

    // Unclosed 4-vertex ring (first != last) should auto-close cleanly
    const unclosedRing = CBD_ERF_4914_RING.slice(0, 4);
    const unclosedArea = computeGeodesicAreaSqm({
      type: 'Polygon',
      coordinates: [unclosedRing],
    });
    assert.ok(unclosedArea !== undefined);
    assert.ok(Math.abs(unclosedArea - featureArea) < 0.01);
  });

  it('supports ArcGIS EsriJSON { rings } for single-ring, hole, and multi-part geometries', () => {
    const singleEsri = {
      rings: [KOMMETJIE_SR1_RING],
      spatialReference: { wkid: 4326 },
    };
    const singleArea = computeGeodesicAreaSqm(singleEsri);
    assert.ok(singleArea !== undefined);
    assert.ok(Math.abs(singleArea - 495.9) / 495.9 < 0.005);

    // Clockwise exterior ring + counter-clockwise inner hole (quarter of area)
    const outerCw: [number, number][] = [
      [18.4241, -33.9249],
      [18.4241, -33.9249 + 0.000179663],
      [18.4241 + 0.00023249, -33.9249 + 0.000179663],
      [18.4241 + 0.00023249, -33.9249],
      [18.4241, -33.9249],
    ];
    const holeCcw: [number, number][] = [
      [18.4241 + 0.0000581225, -33.9249 + 0.0000449158],
      [18.4241 + 0.0001743675, -33.9249 + 0.0000449158],
      [18.4241 + 0.0001743675, -33.9249 + 0.0001347472],
      [18.4241 + 0.0000581225, -33.9249 + 0.0001347472],
      [18.4241 + 0.0000581225, -33.9249 + 0.0000449158],
    ];
    const withHoleArea = computeGeodesicAreaSqm({ rings: [outerCw, holeCcw] });
    assert.ok(withHoleArea !== undefined);
    assert.ok(
      Math.abs(withHoleArea - 429.5 * 0.75) / (429.5 * 0.75) < 0.01,
      `Expected ~322.1 m² with hole, got ${withHoleArea}`
    );

    // Two clockwise exterior rings (EsriJSON multi-part polygon)
    const secondOuterCw: [number, number][] = [
      [18.326, -34.139],
      [18.326, -34.139 + 0.000179663],
      [18.326 + 0.000269111, -34.139 + 0.000179663],
      [18.326 + 0.000269111, -34.139],
      [18.326, -34.139],
    ];
    const multiEsriArea = computeGeodesicAreaSqm({ rings: [outerCw, secondOuterCw] });
    assert.ok(multiEsriArea !== undefined);
    assert.ok(Math.abs(multiEsriArea - (429.5 + 495.9)) / (429.5 + 495.9) < 0.005);
  });

  it('rejects Null-Island, non-finite, projected EPSG:3857, zero-area, and non-polygon inputs', () => {
    assert.equal(computeGeodesicAreaSqm(null), undefined);
    assert.equal(computeGeodesicAreaSqm(undefined), undefined);
    assert.equal(computeGeodesicAreaSqm({ type: 'Point', coordinates: [18.4241, -33.9249] }), undefined);

    // Null Island polygon
    assert.equal(
      computeGeodesicAreaSqm({
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [0.00001, 0],
            [0.00001, 0.00001],
            [0, 0.00001],
            [0, 0],
          ],
        ],
      }),
      undefined
    );

    // Non-finite coordinates
    assert.equal(
      computeGeodesicAreaSqm({
        type: 'Polygon',
        coordinates: [
          [
            [18.4241, NaN],
            [18.425, -33.9249],
            [18.425, -33.925],
            [18.4241, NaN],
          ],
        ],
      }),
      undefined
    );

    // Projected Web Mercator (EPSG:3857) coordinates out of WGS84 bounds
    assert.equal(
      computeGeodesicAreaSqm({
        rings: [
          [
            [2050960, -4018720],
            [2050985, -4018720],
            [2050985, -4018745],
            [2050960, -4018745],
            [2050960, -4018720],
          ],
        ],
      }),
      undefined
    );

    // EsriJSON explicitly declaring non-4326 spatialReference
    assert.equal(
      computeGeodesicAreaSqm({
        rings: [CBD_ERF_4914_RING],
        spatialReference: { wkid: 102100, latestWkid: 3857 },
      }),
      undefined
    );

    // Degenerate zero-area collinear polygon
    assert.equal(
      computeGeodesicAreaSqm({
        type: 'Polygon',
        coordinates: [
          [
            [18.4241, -33.9249],
            [18.4242, -33.9249],
            [18.4243, -33.9249],
            [18.4241, -33.9249],
          ],
        ],
      }),
      undefined
    );
  });
});
