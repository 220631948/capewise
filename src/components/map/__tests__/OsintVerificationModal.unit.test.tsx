/**
 * ============================================================
 * FILE: src/components/map/__tests__/OsintVerificationModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests for OsintVerificationModal coordinate validation, empty defaults,
 *   EPSG:4326 bounds enforcement, Null Island [0, 0] rejection, stable feature
 *   ID guarding, and non-point geometry rejection.
 *
 * RESPONSIBILITIES:
 *   - Verify getInitialCoordinateStrings returns empty strings for missing/invalid/non-point coords
 *   - Verify validateOsintVerificationInput rejects NaN, out-of-range, Null Island,
 *     missing feature IDs, non-point geometries, and empty reasons
 *   - Verify valid Point overrides return normalized [lng, lat] tuples and stable IDs
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via tsx --test.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getInitialCoordinateStrings,
  validateOsintVerificationInput,
} from '../OsintVerificationModal';

describe('OsintVerificationModal validation & defaults', () => {
  it('returns empty coordinate defaults when coordinates are missing, Null Island, or non-point', () => {
    assert.deepStrictEqual(getInitialCoordinateStrings(null), { lat: '', lng: '' });
    assert.deepStrictEqual(
      getInitialCoordinateStrings({
        layerId: 'layer-clinics',
        feature: { geometry: null, properties: { OBJECTID: 1 } },
      }),
      { lat: '', lng: '' },
    );
    assert.deepStrictEqual(
      getInitialCoordinateStrings({
        layerId: 'layer-clinics',
        feature: { geometry: { type: 'Point', coordinates: [0, 0] }, properties: { OBJECTID: 1 } },
      }),
      { lat: '', lng: '' },
    );
    assert.deepStrictEqual(
      getInitialCoordinateStrings({
        layerId: 'layer-parcels',
        feature: {
          geometry: {
            type: 'Polygon',
            coordinates: [[[18.42, -33.92], [18.43, -33.92], [18.43, -33.93], [18.42, -33.92]]],
          },
          properties: { OBJECTID: 1 },
        },
      }),
      { lat: '', lng: '' },
    );
    assert.deepStrictEqual(
      getInitialCoordinateStrings({
        layerId: 'layer-clinics',
        feature: {
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: { OBJECTID: 1 },
        },
      }),
      { lat: '-33.9249', lng: '18.4241' },
    );
  });

  it('rejects NaN, empty inputs, out-of-range EPSG:4326 coordinates, and Null Island [0, 0]', () => {
    const validPointInfo = {
      layerId: 'layer-clinics',
      feature: {
        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
        properties: { OBJECTID: 42 },
      },
    };

    // Empty / NaN
    const emptyRes = validateOsintVerificationInput(validPointInfo, '', '18.4241', 'Checked');
    assert.strictEqual(emptyRes.ok, false);

    const nanRes = validateOsintVerificationInput(validPointInfo, 'abc', '18.4241', 'Checked');
    assert.strictEqual(nanRes.ok, false);

    // Out of bounds
    const latOob = validateOsintVerificationInput(validPointInfo, '-95', '18.4241', 'Checked');
    assert.strictEqual(latOob.ok, false);
    if (!latOob.ok) assert.strictEqual(latOob.title, 'Coordinates Out of Range');

    const lngOob = validateOsintVerificationInput(validPointInfo, '-33.9249', '181', 'Checked');
    assert.strictEqual(lngOob.ok, false);
    if (!lngOob.ok) assert.strictEqual(lngOob.title, 'Coordinates Out of Range');

    // Null Island exact and within 1e-4 epsilon
    const nullIslandExact = validateOsintVerificationInput(validPointInfo, '0', '0', 'Checked');
    assert.strictEqual(nullIslandExact.ok, false);
    if (!nullIslandExact.ok) assert.strictEqual(nullIslandExact.title, 'Null Island Rejected');

    const nullIslandEps = validateOsintVerificationInput(validPointInfo, '0.00001', '-0.00001', 'Checked');
    assert.strictEqual(nullIslandEps.ok, false);
    if (!nullIslandEps.ok) assert.strictEqual(nullIslandEps.title, 'Null Island Rejected');
  });

  it('rejects missing feature IDs and non-point geometries without throwing', () => {
    const missingIdRes = validateOsintVerificationInput(
      {
        layerId: 'layer-clinics',
        feature: {
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: {},
        },
      },
      '-33.925',
      '18.425',
      'Confirmed via aerial imagery',
    );
    assert.strictEqual(missingIdRes.ok, false);
    if (!missingIdRes.ok) assert.strictEqual(missingIdRes.title, 'Missing Feature Identifier');

    const polygonRes = validateOsintVerificationInput(
      {
        layerId: 'layer-parcels',
        feature: {
          geometry: {
            type: 'Polygon',
            coordinates: [[[18.42, -33.92], [18.43, -33.92], [18.43, -33.93], [18.42, -33.92]]],
          },
          properties: { OBJECTID: 99 },
        },
      },
      '-33.925',
      '18.425',
      'Confirmed via aerial imagery',
    );
    assert.strictEqual(polygonRes.ok, false);
    if (!polygonRes.ok) assert.strictEqual(polygonRes.title, 'Unsupported Geometry');
  });

  it('accepts valid EPSG:4326 Point override and resolves feature ID fallback order', () => {
    const res = validateOsintVerificationInput(
      {
        layerId: 'layer-coct_clinics',
        feature: {
          id: 'fallback-id-7',
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: {},
        },
      },
      '-33.9255',
      '18.4260',
      '  Entrance is 20m north  ',
    );

    assert.strictEqual(res.ok, true);
    if (res.ok) {
      assert.strictEqual(res.strippedLayerId, 'coct_clinics');
      assert.strictEqual(res.featureId, 'fallback-id-7');
      assert.deepStrictEqual(res.originalCoords, [18.4241, -33.9249]);
      assert.deepStrictEqual(res.newCoords, [18.426, -33.9255]);
      assert.strictEqual(res.reason, 'Entrance is 20m north');
    }
  });
});
