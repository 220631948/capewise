/**
 * ============================================================
 * FILE: src/utils/__tests__/gpsToErfSnap.unit.test.ts
 * PURPOSE:
 *   Unit tests for GPS-to-Erf point-in-polygon snapping and Western Cape /
 *   Null Island coordinate validation in src/utils/gpsToErfSnap.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify Null Island and out-of-Western-Cape readings are rejected
 *   - Verify point-in-polygon match against loaded vector polygon features
 *   - Verify offline cadastre fallback when vector features do not match
 *   - Verify unmatched status when in-bounds but no containing polygon exists
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for MapPage Field Capture GPS-to-Erf snapping.
 *
 * KEY ELEMENTS:
 *   - snapGpsToErf tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../gpsToErfSnap
 *
 * DATA FLOW:
 *   Input: EPSG:4326 [lng, lat] coordinates + synthetic polygon features
 *   Output: Assertions over GpsToErfSnapResult discriminated union
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { snapGpsToErf, type GpsSnapCandidateFeature } from '../gpsToErfSnap.ts';

const CAPE_TOWN_ERF_POLYGON: GpsSnapCandidateFeature = {
  id: 42001,
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.420, -33.930],
        [18.430, -33.930],
        [18.430, -33.920],
        [18.420, -33.920],
        [18.420, -33.930],
      ],
    ],
  },
  properties: {
    OBJECTID: 42001,
    PRTY_NMBR: '1234',
    OFC_SBRB_NAME: 'Gardens',
    ADR_NO: '12',
    STR_NAME: 'Kloof Street',
    INT_ZONING: 'GR4',
  },
};

describe('gpsToErfSnap', () => {
  it('rejects Null Island [0, 0] before spatial lookup', async () => {
    const res = await snapGpsToErf([0, 0], {
      vectorFeatures: [CAPE_TOWN_ERF_POLYGON],
      offlineLookup: async () => null,
    });
    assert.equal(res.status, 'invalid');
    if (res.status === 'invalid') {
      assert.equal(res.code, 'NULL_ISLAND');
    }
  });

  it('rejects coordinates outside Western Cape bounds', async () => {
    const res = await snapGpsToErf([28.0473, -26.2041], {
      vectorFeatures: [CAPE_TOWN_ERF_POLYGON],
      offlineLookup: async () => null,
    });
    assert.equal(res.status, 'invalid');
    if (res.status === 'invalid') {
      assert.equal(res.code, 'OUT_OF_WESTERN_CAPE_BOUNDS');
    }
  });

  it('snaps valid Cape Town GPS reading to containing vector polygon feature', async () => {
    const res = await snapGpsToErf([18.425, -33.925], {
      vectorFeatures: [CAPE_TOWN_ERF_POLYGON],
      offlineLookup: async () => null,
    });
    assert.equal(res.status, 'matched');
    if (res.status === 'matched') {
      assert.equal(res.erf.parcelId, 'cct-42001');
      assert.equal(res.erf.erfNumber, '1234');
      assert.equal(res.erf.suburb, 'Gardens');
      assert.equal(res.erf.source, 'vector_layer');
    }
  });

  it('falls back to offline cadastre lookup when no vector feature contains the point', async () => {
    const res = await snapGpsToErf([18.4728, -34.0598], {
      vectorFeatures: [CAPE_TOWN_ERF_POLYGON],
      offlineLookup: async () => ({
        id: 'cct-99001',
        erfNumber: '9901',
        suburb: 'Retreat',
        allotmentArea: 'Cape Town',
        municipality: 'City of Cape Town',
        address: '45 Main Road',
        zoningCode: 'SR1',
        extentM2: 450,
        center: { lng: 18.4728, lat: -34.0598 },
        hasGeometry: true,
        shardKey: 'retreat',
        normalizedTokens: ['9901', 'retreat'],
        provenance: 'offline_cadastre',
        isOffline: true,
      }),
    });
    assert.equal(res.status, 'matched');
    if (res.status === 'matched') {
      assert.equal(res.erf.parcelId, 'cct-99001');
      assert.equal(res.erf.erfNumber, '9901');
      assert.equal(res.erf.source, 'offline_cadastre');
    }
  });

  it('returns unmatched for valid Western Cape point with no containing polygon', async () => {
    const res = await snapGpsToErf([18.4728, -34.0598], {
      vectorFeatures: [CAPE_TOWN_ERF_POLYGON],
      offlineLookup: async () => null,
    });
    assert.equal(res.status, 'unmatched');
  });
});
