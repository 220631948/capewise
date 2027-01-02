/**
 * ============================================================
 * FILE: src/agent-core/__tests__/cctGeometryRetention.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying that cct_comparables and cct_zoning retain valid
 *   parcel/zoning geometry fields for map scratchpad plotting without
 *   breaking existing summary fields (distanceMeters, featureCount, bbox,
 *   zoneCode).
 *
 * RESPONSIBILITIES:
 *   - Verify normalizeComparable retains geometry and centroid coordinates
 *     for Point and Polygon parcels and computes distanceMeters accurately
 *   - Verify createCctComparablesTool preserves center, radiusMeters,
 *     comparables, count, and note alongside retained geometry fields
 *   - Verify cct_zoning retains bounded features alongside featureCount,
 *     bbox, and zoneCode
 *
 * ARCHITECTURE ROLE:
 *   Discovered agent-core unit test suite under src/agent-core/__tests__/.
 *
 * KEY ELEMENTS:
 *   - normalizeComparable tests
 *   - createCctComparablesTool integration test with mocked ArcGIS fetch
 *   - createCctFeatureTools (cct_zoning) integration test with mocked ArcGIS fetch
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../tools/cctComparables
 *   - ../tools/cctFeatureTools
 *   - ../types
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for CoCT geometry retention tests.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCctComparablesTool,
  normalizeComparable,
} from '../tools/cctComparables';
import { createCctFeatureTools } from '../tools/cctFeatureTools';
import type { AgentToolContext } from '../types';

const TEST_CTX: AgentToolContext = {
  userId: 'analyst-1',
  tenantId: 'tenant-1',
  sessionId: 'session-1',
  traceId: 'trace-geom-1',
  budgetRemainingCent: 100,
};

const PARCEL_POLYGON = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [18.42, -33.92],
      [18.422, -33.92],
      [18.422, -33.922],
      [18.42, -33.922],
      [18.42, -33.92],
    ],
  ],
};

describe('cctComparables geometry retention', () => {
  it('retains geometry and computes centroid coordinates and distanceMeters for Point and Polygon parcels', () => {
    const center: [number, number] = [18.4241, -33.9249];

    const pointComparable = normalizeComparable(
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [18.4251, -33.9249] },
        properties: {
          PRTY_NMBR: '1001',
          SG26_CODE: 'C01600070000100100000',
          ZONING: 'GR4',
          STR_NAME: 'KLOOF STREET',
          ADR_NO: '42',
          OFC_SBRB_NAME: 'GARDENS',
          WARD_NAME: 'Ward 77',
        },
      },
      center
    );

    assert.equal(pointComparable.erfNumber, '1001');
    assert.equal(pointComparable.zoningCode, 'GR4');
    assert.equal(pointComparable.address, 'KLOOF STREET 42');
    assert.ok(
      typeof pointComparable.distanceMeters === 'number' &&
        pointComparable.distanceMeters > 50 &&
        pointComparable.distanceMeters < 200
    );
    assert.deepEqual(pointComparable.coordinates, [18.4251, -33.9249]);
    assert.deepEqual(pointComparable.geometry, {
      type: 'Point',
      coordinates: [18.4251, -33.9249],
    });

    const polygonComparable = normalizeComparable(
      {
        type: 'Feature',
        geometry: PARCEL_POLYGON,
        properties: {
          PRTY_NMBR: '2002',
          ZONING: 'SR1',
          OFC_SBRB_NAME: 'ORANJEZICHT',
        },
      },
      center
    );

    assert.equal(polygonComparable.erfNumber, '2002');
    assert.equal(polygonComparable.zoningCode, 'SR1');
    assert.ok(
      typeof polygonComparable.distanceMeters === 'number' &&
        polygonComparable.distanceMeters > 0
    );
    assert.ok(Array.isArray(polygonComparable.coordinates));
    assert.ok(Math.abs(polygonComparable.coordinates![0] - 18.421) < 1e-6);
    assert.ok(Math.abs(polygonComparable.coordinates![1] - -33.921) < 1e-6);
    assert.deepEqual(polygonComparable.geometry, PARCEL_POLYGON);
  });

  it('preserves existing cct_comparables payload keys while exposing retained geometry', async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: PARCEL_POLYGON,
              properties: {
                PRTY_NMBR: '3003',
                SG26_CODE: 'C01600070000300300000',
                ZONING: 'MU2',
                OFC_SBRB_NAME: 'GARDENS',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const tool = createCctComparablesTool(mockFetch);
    const result = await tool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 500, maxFeatures: 5 },
      TEST_CTX
    );

    const jsonBlock = result.content.find((b) => b.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as Record<string, unknown>;
    assert.deepEqual(data.center, [18.4241, -33.9249]);
    assert.equal(data.radiusMeters, 500);
    assert.equal(data.count, 1);
    assert.equal(typeof data.note, 'string');
    const comparables = data.comparables as Array<Record<string, unknown>>;
    assert.equal(comparables.length, 1);
    assert.equal(comparables[0].erfNumber, '3003');
    assert.equal(typeof comparables[0].distanceMeters, 'number');
    assert.deepEqual(comparables[0].geometry, PARCEL_POLYGON);
  });
});

describe('cct_zoning geometry retention', () => {
  it('retains bounded features alongside featureCount, bbox, and zoneCode', async () => {
    const features = Array.from({ length: 7 }, (_, idx) => ({
      type: 'Feature',
      geometry: PARCEL_POLYGON,
      properties: { CODE: idx === 0 ? 'GR4' : `GR${idx}` },
    }));

    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const zoningTool = createCctFeatureTools(mockFetch).find(
      (t) => t.name === 'cct_zoning'
    );
    assert.ok(zoningTool, 'Expected cct_zoning tool');

    const result = await zoningTool.handler({ lngLat: [18.421, -33.921] }, TEST_CTX);
    const jsonBlock = result.content.find((b) => b.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as Record<string, unknown>;

    assert.equal(data.zoneCode, 'GR4');
    assert.equal(data.featureCount, 7);
    assert.ok(Array.isArray(data.bbox) && data.bbox.length === 4);
    assert.ok(Array.isArray(data.features));
    assert.equal((data.features as unknown[]).length, 5, 'features must be bounded to 5');
  });
});
