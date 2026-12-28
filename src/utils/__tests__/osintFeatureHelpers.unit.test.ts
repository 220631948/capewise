/**
 * ============================================================
 * FILE: src/utils/__tests__/osintFeatureHelpers.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/osintFeatureHelpers.ts verifying EPSG:4326
 *   anchor extraction across geometry types, Null Island rejection, stable
 *   feature ID resolution, `_osint` provenance parsing, and metadata filtering.
 *
 * RESPONSIBILITIES:
 *   - Verify Point, LineString, Polygon, MultiPolygon, and null geometry anchor extraction
 *   - Verify Null Island [0, 0] and out-of-range coordinates are rejected
 *   - Verify feature ID resolution across OBJECTID, properties.id, and feature.id
 *   - Verify safe `_osint` JSON parsing and raw metadata filtering
 *
 * ARCHITECTURE ROLE:
 *   Node unit test suite executed via tsx --test.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractOsintAnchorLngLat,
  filterOsintRawMetadata,
  isSafeHttpUrl,
  isVerifiablePointFeature,
  parseOsintProvenance,
  resolveOsintFeatureId,
} from '../osintFeatureHelpers';

describe('osintFeatureHelpers', () => {
  it('resolves stable feature ID across OBJECTID, properties.id, and feature.id', () => {
    assert.strictEqual(
      resolveOsintFeatureId({ properties: { OBJECTID: 42, id: 'p-1' }, id: 'f-1' }),
      '42',
    );
    assert.strictEqual(
      resolveOsintFeatureId({ properties: { id: 'parcel-99' }, id: 'f-2' }),
      'parcel-99',
    );
    assert.strictEqual(
      resolveOsintFeatureId({ properties: {}, id: 'top-level-id' }),
      'top-level-id',
    );
    assert.strictEqual(
      resolveOsintFeatureId({ properties: { OBJECTID: '', id: '   ' }, id: null }),
      null,
    );
    assert.strictEqual(resolveOsintFeatureId(null), null);
  });

  it('extracts valid EPSG:4326 [lng, lat] anchor for Point, LineString, Polygon, MultiPolygon, and null geometries', () => {
    const pointAnchor = extractOsintAnchorLngLat({
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
    });
    assert.deepStrictEqual(pointAnchor, [18.4241, -33.9249]);

    const lineAnchor = extractOsintAnchorLngLat({
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.41, -33.92],
          [18.43, -33.93],
        ],
      },
    });
    assert.ok(lineAnchor);
    assert.ok(lineAnchor[0] >= 18.41 && lineAnchor[0] <= 18.43);
    assert.ok(lineAnchor[1] <= -33.92 && lineAnchor[1] >= -33.93);

    const polygonAnchor = extractOsintAnchorLngLat({
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.42, -33.92],
            [18.43, -33.92],
            [18.43, -33.93],
            [18.42, -33.93],
            [18.42, -33.92],
          ],
        ],
      },
    });
    assert.ok(polygonAnchor);
    assert.ok(polygonAnchor[0] >= 18.42 && polygonAnchor[0] <= 18.43);
    assert.ok(polygonAnchor[1] <= -33.92 && polygonAnchor[1] >= -33.93);

    const multiPolygonAnchor = extractOsintAnchorLngLat({
      geometry: {
        type: 'MultiPolygon',
        coordinates: [
          [
            [
              [18.45, -33.95],
              [18.46, -33.95],
              [18.46, -33.96],
              [18.45, -33.96],
              [18.45, -33.95],
            ],
          ],
        ],
      },
    });
    assert.ok(multiPolygonAnchor);
    assert.ok(multiPolygonAnchor[0] >= 18.45 && multiPolygonAnchor[0] <= 18.46);

    assert.strictEqual(extractOsintAnchorLngLat({ geometry: null }), null);
    assert.deepStrictEqual(
      extractOsintAnchorLngLat({ geometry: null }, [18.4241, -33.9249]),
      [18.4241, -33.9249],
    );
  });

  it('rejects Null Island [0, 0] and out-of-range coordinates', () => {
    assert.strictEqual(
      extractOsintAnchorLngLat({ geometry: { type: 'Point', coordinates: [0, 0] } }),
      null,
    );
    assert.strictEqual(
      extractOsintAnchorLngLat({ geometry: { type: 'Point', coordinates: [0.00001, -0.00001] } }),
      null,
    );
    assert.strictEqual(
      extractOsintAnchorLngLat({ geometry: { type: 'Point', coordinates: [200, -33.9] } }),
      null,
    );
    assert.strictEqual(
      extractOsintAnchorLngLat({ geometry: { type: 'Point', coordinates: [18.4, -95] } }),
      null,
    );
  });

  it('checks verifiable point geometry accurately', () => {
    assert.strictEqual(
      isVerifiablePointFeature({ geometry: { type: 'Point', coordinates: [18.42, -33.92] } }),
      true,
    );
    assert.strictEqual(
      isVerifiablePointFeature({ geometry: { type: 'Point', coordinates: [0, 0] } }),
      false,
    );
    assert.strictEqual(
      isVerifiablePointFeature({
        geometry: {
          type: 'Polygon',
          coordinates: [[[18.42, -33.92], [18.43, -33.92], [18.43, -33.93], [18.42, -33.92]]],
        },
      }),
      false,
    );
  });

  it('parses _osint provenance safely and rejects malformed JSON', () => {
    const json = JSON.stringify({
      sourceId: 'coct_clinics',
      sourceName: 'CoCT Health Facilities',
      verificationStatus: 'verified-source-record',
      recordId: '101',
    });
    const parsed = parseOsintProvenance(json);
    assert.ok(parsed);
    assert.strictEqual(parsed.sourceId, 'coct_clinics');
    assert.strictEqual(parsed.sourceName, 'CoCT Health Facilities');

    assert.strictEqual(parseOsintProvenance('{bad json'), null);
    assert.strictEqual(parseOsintProvenance('[]'), null);
    assert.strictEqual(parseOsintProvenance(''), null);
    assert.strictEqual(parseOsintProvenance(null), null);
  });

  it('filters _osint, OBJECTID, SHAPE*, verification fields, and empty values from raw metadata', () => {
    const filtered = filterOsintRawMetadata({
      _osint: '{"sourceId":"x"}',
      OBJECTID: 12,
      SHAPE_Area: 450,
      Shape__Length: 90,
      isVerified: true,
      verifiedBy: 'analyst-1',
      verifiedReason: 'confirmed',
      NAME: 'Sea Point Clinic',
      SUBURB: 'Sea Point',
      EMPTY: '',
      NULLABLE: null,
    });
    assert.deepStrictEqual(filtered, [
      ['NAME', 'Sea Point Clinic'],
      ['SUBURB', 'Sea Point'],
    ]);
  });

  it('validates safe HTTP/HTTPS provenance URLs', () => {
    assert.strictEqual(isSafeHttpUrl('https://odp-cctegis.opendata.arcgis.com/datasets/1'), true);
    assert.strictEqual(isSafeHttpUrl('javascript:alert(1)'), false);
    assert.strictEqual(isSafeHttpUrl('not-a-url'), false);
  });
});
