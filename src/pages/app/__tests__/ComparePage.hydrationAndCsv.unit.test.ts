/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ComparePage.hydrationAndCsv.unit.test.ts
 * PURPOSE:
 *   Unit tests for centralized compare parcel normalization.
 *
 * RESPONSIBILITIES:
 *   - Verify normalizeCompareParcelRecord maps ODP fields, strips large
 *     geometry payloads, and rejects Null Island coordinates.
 *
 * HARNESS: node:test + assert/strict.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCompareParcelRecord } from '@/utils/compareParcelData';

describe('Compare parcel normalization', () => {
  it('maps ODP extentM2 and marketValuation to areaSqm and valuationZar and strips bulky geometry', () => {
    const rawOdpRecord = {
      id: 'wcgp-12345',
      objectId: 12345,
      erfNumber: '12345',
      address: '14 Kloof Street, Gardens',
      suburb: 'Gardens',
      allotmentArea: 'Cape Town',
      municipality: 'City of Cape Town',
      zoning: 'SR1',
      zoningCategory: 'Single Residential',
      extentM2: 650,
      marketValuation: 4200000,
      center: { lat: -33.9301, lng: 18.4123 },
      geometry: { type: 'Polygon', coordinates: [[[18.41, -33.93]]] },
      parcelFeature: { type: 'Feature' },
      zoningFeature: { type: 'Feature' },
      provenance: {
        sourceId: 'cct-cadastre',
        sourceName: 'City of Cape Town Open Data',
        verificationStatus: 'verified-source-record',
      },
    };

    const normalized = normalizeCompareParcelRecord(rawOdpRecord);
    assert.ok(normalized, 'must normalize valid ODP record');
    assert.strictEqual(normalized.areaSqm, 650);
    assert.strictEqual(normalized.extentM2, 650);
    assert.strictEqual(normalized.valuationZar, 4200000);
    assert.strictEqual(normalized.marketValuation, 4200000);
    assert.strictEqual(normalized.erfNumber, '12345');
    assert.strictEqual(normalized.address, '14 Kloof Street, Gardens');
    assert.strictEqual(normalized.suburb, 'Gardens');
    assert.strictEqual(normalized.municipality, 'City of Cape Town');
    assert.strictEqual(normalized.zoning, 'SR1');
    assert.strictEqual(normalized.zoningCategory, 'Single Residential');
    assert.deepStrictEqual(normalized.center, { lat: -33.9301, lng: 18.4123 });
    assert.strictEqual(normalized.provenance?.sourceName, 'City of Cape Town Open Data');
    assert.strictEqual((normalized as unknown as Record<string, unknown>).geometry, undefined);
    assert.strictEqual((normalized as unknown as Record<string, unknown>).parcelFeature, undefined);
    assert.strictEqual((normalized as unknown as Record<string, unknown>).zoningFeature, undefined);
    assert.strictEqual(normalized.hydrated, true);
  });

  it('rejects Null Island [0, 0] center coordinates', () => {
    const normalized = normalizeCompareParcelRecord({
      erfNumber: '99',
      center: { lat: 0, lng: 0 },
      extentM2: 400,
    });
    assert.ok(normalized);
    assert.strictEqual(normalized.center, null);
  });
});
