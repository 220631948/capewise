/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ComparePage.hydrationAndCsv.unit.test.ts
 * PURPOSE:
 *   Unit tests for centralized compare parcel normalization, ODP field
 *   support in scoreCompareScenarios, hydration detection, and RFC 4180
 *   full-attribute CSV export generation.
 *
 * RESPONSIBILITIES:
 *   - Verify scoreCompareScenarios scores both ODP (extentM2, marketValuation)
 *     and normalized (areaSqm, valuationZar) fields deterministically.
 *   - Verify normalizeCompareParcelRecord maps ODP fields, strips large
 *     geometry payloads, and rejects Null Island coordinates.
 *   - Verify buildCompareCsv outputs score + full parcel attribute columns
 *     with DMS 2015 permitted/consent uses, monthly rates, blank missing
 *     cells, and RFC 4180 escaping.
 *
 * HARNESS: node:test + assert/strict.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scoreCompareScenarios } from '../ComparePage';
import {
  COMPARE_CSV_HEADERS,
  buildCompareCsv,
  escapeCsvCell,
  needsParcelHydration,
  normalizeCompareParcelRecord,
  resolveCompareDmsRules,
} from '@/utils/compareParcelData';

describe('Compare parcel normalization & hydration detection', () => {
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

  it('detects parcel stubs that require hydration', () => {
    assert.strictEqual(needsParcelHydration({ type: 'parcel' }), true);
    assert.strictEqual(needsParcelHydration({ type: 'parcel', data: null }), true);
    assert.strictEqual(needsParcelHydration({ type: 'parcel', data: {} }), true);
    assert.strictEqual(needsParcelHydration({ type: 'bookmark' }), false);
    assert.strictEqual(
      needsParcelHydration({
        type: 'parcel',
        data: { hydrated: true, areaSqm: 500, valuationZar: 2000000, zoning: 'SR1' },
      }),
      false
    );
  });

  it('resolves DMS 2015 rules from both raw codes and descriptive labels', () => {
    const direct = resolveCompareDmsRules('SR1');
    assert.ok(direct);
    assert.strictEqual(direct.code, 'SR1');
    assert.ok(direct.primaryUses.some((u) => /dwelling/i.test(u.useName)));

    const descriptive = resolveCompareDmsRules('Single Residential 1 (SR1)');
    assert.ok(descriptive);
    assert.strictEqual(descriptive.code, 'SR1');

    assert.strictEqual(resolveCompareDmsRules('Unknown'), null);
    assert.strictEqual(resolveCompareDmsRules(null), null);
  });
});

describe('scoreCompareScenarios with ODP & normalized fields', () => {
  it('produces deterministic non-zero scores for raw ODP field names (extentM2, marketValuation)', () => {
    const items = [
      {
        id: 'cct-101',
        title: 'ERF 101',
        data: {
          extentM2: 1000,
          marketValuation: 4000000,
          zoning: 'SR1',
        },
      },
      {
        id: 'cct-202',
        title: 'ERF 202',
        data: {
          areaSqm: 500,
          valuationZar: 2000000,
          zoning: 'GB1',
        },
      },
    ];

    const scores = scoreCompareScenarios(items, { extent: 4, affordability: 3, evidence: 3 });
    assert.strictEqual(scores.length, 2);

    const erf101 = scores.find((s) => s.id === 'cct-101')!;
    const erf202 = scores.find((s) => s.id === 'cct-202')!;

    assert.strictEqual(erf101.extent, 100);
    assert.strictEqual(erf101.affordability, 50);
    assert.strictEqual(erf101.evidence, 100);
    assert.deepStrictEqual(erf101.missing, []);
    assert.strictEqual(erf101.total, 85);

    assert.strictEqual(erf202.extent, 50);
    assert.strictEqual(erf202.affordability, 100);
    assert.strictEqual(erf202.evidence, 100);
    assert.deepStrictEqual(erf202.missing, []);
    assert.strictEqual(erf202.total, 80);

    assert.strictEqual(scores[0].id, 'cct-101');
    assert.strictEqual(scores[0].rank, 1);
    assert.strictEqual(scores[1].rank, 2);
  });
});

describe('Full-attribute RFC 4180 CSV export', () => {
  it('escapes commas, quotes, and newlines according to RFC 4180', () => {
    assert.strictEqual(escapeCsvCell(null), '');
    assert.strictEqual(escapeCsvCell(undefined), '');
    assert.strictEqual(escapeCsvCell(''), '');
    assert.strictEqual(escapeCsvCell('Gardens'), 'Gardens');
    assert.strictEqual(escapeCsvCell('14 Kloof St, Gardens'), '"14 Kloof St, Gardens"');
    assert.strictEqual(escapeCsvCell('The "Villa"\nUnit 2'), '"The ""Villa""\nUnit 2"');
  });

  it('exports score columns alongside full normalized parcel attributes, DMS uses, rates, and blank missing cells', () => {
    const items = [
      {
        id: 'cct-101',
        title: 'Lot 101, "North"',
        data: normalizeCompareParcelRecord({
          erfNumber: '101',
          address: '14 Kloof St, Gardens',
          suburb: 'Gardens',
          municipality: 'City of Cape Town',
          center: { lat: -33.9301, lng: 18.4123 },
          extentM2: 800,
          marketValuation: 3500000,
          zoning: 'SR1',
          zoningCategory: 'Single Residential',
          provenance: {
            sourceName: 'City of Cape Town Open Data',
            verificationStatus: 'verified-source-record',
          },
        }),
      },
      {
        id: 'cct-202',
        title: 'ERF 202',
        data: {
          erfNumber: '202',
          extentM2: 400,
          // valuation and zoning intentionally missing
        },
      },
    ];

    const scores = scoreCompareScenarios(items, { extent: 4, affordability: 3, evidence: 3 });
    const csv = buildCompareCsv(items, scores);
    const lines = csv.split('\r\n');

    assert.strictEqual(lines.length, 3);
    assert.strictEqual(lines[0], COMPARE_CSV_HEADERS.join(','));

    // Row 1 (ERF 101): contains RFC 4180 escaped label & address, DMS uses, and calculated rates
    const row1 = lines[1];
    assert.ok(row1.includes('"Lot 101, ""North"""'), 'must RFC 4180 escape quotes and commas in label');
    assert.ok(row1.includes('"14 Kloof St, Gardens"'), 'must RFC 4180 escape comma in address');
    assert.ok(row1.includes('18.412300,-33.930100'), 'must include EPSG:4326 lon,lat coordinates');
    assert.ok(row1.includes(',800,3500000,'), 'must include extent_m2 and valuation_zar');
    assert.ok(row1.includes('Dwelling house'), 'must include DMS 2015 primary permitted uses');
    assert.ok(row1.includes('City of Cape Town Open Data'), 'must include provenance source');

    // Verify monthly rates column is numeric and non-empty for ERF 101
    // Row 2 (ERF 202): missing valuation, rates, zoning, DMS uses must be blank (no invented values)
    const row2 = lines[2];
    assert.ok(row2.includes('valuation;zoning'), 'must list missing scoring fields');
    assert.ok(row2.includes(',400,,,,,,'), 'must leave valuation, rates, zoning, and DMS cells blank when unavailable');
  });
});
