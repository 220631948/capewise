/**
 * ============================================================
 * FILE: src/lib/__tests__/spatialQueryFilterMapper.unit.test.ts
 * PURPOSE:
 *   Unit tests for the pure SpatialQueryFilters -> UnifiedMapFilters mapper
 *   used by OmniSearchPalette AI spatial queries.
 *
 * RESPONSIBILITIES:
 *   - Verify municipality and suburb normalization against known Western Cape
 *     locations (including Cape Town / CoCT aliases and unknown-location guard)
 *   - Verify DMS zoning code and category normalization into zoning + zonings
 *   - Verify site area and valuation bound mapping and invalid-number rejection
 *   - Verify keyword parcel type inference without leaking free text or PII
 *
 * ARCHITECTURE ROLE:
 *   Pure Node unit test suite for src/lib/spatialQueryFilterMapper.ts.
 *
 * KEY ELEMENTS:
 *   - mapSpatialQueryFiltersToMapFilters, hasMappedSpatialFilters
 *   - normalizeSpatialMunicipality, normalizeSpatialZonings
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../spatialQueryFilterMapper
 *
 * DATA FLOW:
 *   Input:  Sample SpatialQueryFilters objects
 *   Output: Assertions on mapped UnifiedMapFilters
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Expanded tests to cover short codes (COM, RES, IND, MIX, AGRI),
 *     strict Community Use regex anchoring (CO1/CO2/Community vs COM/CO/CORP),
 *     and canonical Mixed Use normalization.
 *   - 2026-12-31: Created to cover SpatialQueryFilters mapping contract.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasMappedSpatialFilters,
  mapSpatialQueryFiltersToMapFilters,
  normalizeSpatialMunicipality,
  normalizeSpatialZonings,
} from '../spatialQueryFilterMapper';

describe('spatialQueryFilterMapper', () => {
  it('maps municipality, zoning codes, area bounds, and valuation bounds into UnifiedMapFilters', () => {
    const mapped = mapSpatialQueryFiltersToMapFilters({
      municipality: 'CoCT',
      zoning: ['GB1', 'MU2', 'Residential'],
      propertyExtentsMin: 500,
      propertyExtentsMax: 5000,
      priceMin: 2_000_000,
      priceMax: 10_000_000,
    });

    assert.deepEqual(mapped.locations, ['City of Cape Town']);
    assert.deepEqual(mapped.zoning, ['Commercial', 'Residential']);
    assert.deepEqual(mapped.zonings, ['Commercial', 'Residential']);
    assert.equal(mapped.areaMin, 500);
    assert.equal(mapped.areaMax, 5000);
    assert.equal(mapped.priceMin, 2_000_000);
    assert.equal(mapped.priceMax, 10_000_000);
    assert.equal(hasMappedSpatialFilters(mapped), true);
  });

  it('preserves known Western Cape suburbs and rejects unrecognized free-text locations', () => {
    const suburbMapped = mapSpatialQueryFiltersToMapFilters({
      municipality: 'Camps Bay',
      zoning: ['SR1'],
    });
    assert.deepEqual(suburbMapped.locations, ['Camps Bay']);
    assert.deepEqual(suburbMapped.zoning, ['Residential']);

    const unknownMapped = mapSpatialQueryFiltersToMapFilters({
      municipality: 'Atlantis-Unknown-City-XYZ',
      keyword: 'Owner: Jane Doe 0821234567',
    });
    assert.deepEqual(unknownMapped.locations, []);
    assert.deepEqual(unknownMapped.propertyTypes, []);
    assert.equal(hasMappedSpatialFilters(unknownMapped), false);
    assert.equal(JSON.stringify(unknownMapped).includes('Jane Doe'), false);
  });

  it('infers canonical parcel types and fallback municipality from keyword', () => {
    const mapped = mapSpatialQueryFiltersToMapFilters({
      keyword: 'agricultural farm in Stellenbosch',
    });
    assert.deepEqual(mapped.locations, ['Stellenbosch']);
    assert.deepEqual(mapped.propertyTypes, ['Farm', 'Agricultural']);
    assert.equal(hasMappedSpatialFilters(mapped), true);
  });

  it('normalizes municipality aliases and DMS zoning prefixes deterministically', () => {
    assert.equal(normalizeSpatialMunicipality('cape town'), 'City of Cape Town');
    assert.equal(normalizeSpatialMunicipality('stellenbosch'), 'Stellenbosch');
    assert.deepEqual(
      normalizeSpatialZonings(['GB1', 'SR1', 'GR2', 'GI1', 'RI1', 'MU2', 'OS2', 'TR1', 'LB2', 'CO1', 'AG', 'RU']),
      [
        'Commercial',
        'Residential',
        'Industrial',
        'Open Space',
        'Transport',
        'Local Business',
        'Community Use',
        'Agricultural',
      ],
    );
  });

  it('maps short zoning codes COM, RES, IND, MIX, AGRI to canonical labels with zero Community Use collisions', () => {
    const normalized = normalizeSpatialZonings(['COM', 'RES', 'IND', 'MIX', 'AGRI']);
    assert.deepEqual(normalized, [
      'Commercial',
      'Residential',
      'Industrial',
      'Mixed Use',
      'Agricultural',
    ]);
    assert.equal(normalized.includes('Community Use'), false);

    // Case-insensitive and Mixed Use canonical label
    assert.deepEqual(
      normalizeSpatialZonings(['com', 'res', 'ind', 'mix', 'Mixed Use', 'mixed-use', 'agri']),
      ['Commercial', 'Residential', 'Industrial', 'Mixed Use', 'Agricultural'],
    );
  });

  it('anchors Community Use regex strictly to CO<digits> and Community without matching other co* prefixes', () => {
    assert.deepEqual(
      normalizeSpatialZonings(['CO1', 'CO2', 'Community', 'Community Use']),
      ['Community Use'],
    );
    assert.equal(normalizeSpatialZonings(['COM']).includes('Community Use'), false);
    assert.equal(normalizeSpatialZonings(['CO']).includes('Community Use'), false);
    assert.equal(normalizeSpatialZonings(['CORP']).includes('Community Use'), false);
  });

  it('ignores negative or non-finite numeric bounds', () => {
    const mapped = mapSpatialQueryFiltersToMapFilters({
      propertyExtentsMin: -100,
      propertyExtentsMax: Number.NaN,
      priceMin: Number.POSITIVE_INFINITY,
      priceMax: 3_000_000,
    });
    assert.equal(mapped.areaMin, null);
    assert.equal(mapped.areaMax, null);
    assert.equal(mapped.priceMin, null);
    assert.equal(mapped.priceMax, 3_000_000);
  });
});
