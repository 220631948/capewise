/**
 * ============================================================
 * FILE: src/services/__tests__/attributeTableService.test.ts
 * PURPOSE:
 *   Regression tests for the generic attribute table helpers: column
 *   derivation, search + geographic-scope filtering, typed sorting with
 *   nulls last, and RFC 4180 CSV escaping.
 *
 * RUN:
 *   npx tsx --test src/services/__tests__/attributeTableService.test.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAttributeColumns,
  featuresToCsv,
  filterFeatures,
  getFeatureSuburb,
  sortFeatures,
} from '../attributeTableService.ts';

type Props = Record<string, unknown>;

function feature(properties: Props, id?: string | number): GeoJSON.Feature {
  return {
    type: 'Feature',
    ...(id === undefined ? {} : { id }),
    geometry: { type: 'Point', coordinates: [18.42, -33.92] },
    properties,
  };
}

const FEATURES: GeoJSON.Feature[] = [
  feature({ SUBURB: 'Sea Point', ERF_NO: '101', VALUE: 10, ZONING: 'GR2' }, 'a'),
  feature({ SUBURB: 'Woodstock', ERF_NO: '102', VALUE: 2, ZONING: 'MU1' }, 'b'),
  feature({ suburb: 'sea point', ERF_NO: '103', VALUE: 300, ZONING: 'SR1' }, 'c'),
  feature({ SUBURB: 'Athlone', ERF_NO: '104', VALUE: null, ZONING: 'GR1' }, 'd'),
];

describe('getFeatureSuburb', () => {
  it('reads SUBURB and lowercase suburb variants', () => {
    assert.equal(getFeatureSuburb(FEATURES[0]), 'Sea Point');
    assert.equal(getFeatureSuburb(FEATURES[2]), 'sea point');
  });

  it('returns null when no suburb property exists', () => {
    assert.equal(getFeatureSuburb(feature({ ZONING: 'GR2' })), null);
  });
});

describe('buildAttributeColumns', () => {
  it('unions property keys across features and infers numeric types', () => {
    const columns = buildAttributeColumns(FEATURES);
    const names = columns.map((column) => column.name);
    assert.deepEqual(names.sort(), ['ERF_NO', 'SUBURB', 'VALUE', 'ZONING', 'suburb']);
    assert.equal(columns.find((column) => column.name === 'VALUE')?.type, 'number');
  });

  it('caps the column count for very wide layers', () => {
    const wide = feature(
      Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`P${index}`, index]))
    );
    assert.equal(buildAttributeColumns([wide], 40).length, 40);
  });
});

describe('filterFeatures', () => {
  it('matches search across any property, case-insensitively', () => {
    assert.equal(filterFeatures(FEATURES, { search: 'woodstock' }).length, 1);
    assert.equal(filterFeatures(FEATURES, { search: 'GR' }).length, 2);
  });

  it('treats an empty scope as citywide', () => {
    assert.equal(filterFeatures(FEATURES, { scopeSuburbs: new Set() }).length, 4);
  });

  it('filters by suburb case-insensitively and drops features without a suburb', () => {
    const scoped = filterFeatures(FEATURES, { scopeSuburbs: new Set(['SEA POINT']) });
    assert.equal(scoped.length, 2);
    assert.deepEqual(
      scoped.map((entry) => (entry.properties as Props).ERF_NO),
      ['101', '103']
    );
  });

  it('ANDs search with scope', () => {
    const scoped = filterFeatures(FEATURES, {
      search: 'SR1',
      scopeSuburbs: new Set(['Sea Point']),
    });
    assert.equal(scoped.length, 1);
    assert.equal((scoped[0].properties as Props).ERF_NO, '103');
  });
});

describe('sortFeatures', () => {
  it('sorts numerically when the column is numeric', () => {
    const sorted = sortFeatures(FEATURES, 'VALUE', 'asc', 'number');
    assert.deepEqual(
      sorted.map((entry) => (entry.properties as Props).ERF_NO),
      ['102', '101', '103', '104']
    );
  });

  it('places null/empty values last in both directions', () => {
    const asc = sortFeatures(FEATURES, 'VALUE', 'asc', 'number');
    const desc = sortFeatures(FEATURES, 'VALUE', 'desc', 'number');
    assert.equal((asc.at(-1)?.properties as Props).ERF_NO, '104');
    assert.equal((desc.at(-1)?.properties as Props).ERF_NO, '104');
  });

  it('sorts strings with numeric awareness', () => {
    const rows = [
      feature({ ERF_NO: 'ERF 10' }),
      feature({ ERF_NO: 'ERF 2' }),
      feature({ ERF_NO: 'ERF 1' }),
    ];
    const sorted = sortFeatures(rows, 'ERF_NO', 'asc', 'string');
    assert.deepEqual(
      sorted.map((entry) => (entry.properties as Props).ERF_NO),
      ['ERF 1', 'ERF 2', 'ERF 10']
    );
  });

  it('does not mutate the input array', () => {
    const before = FEATURES.map((entry) => (entry.properties as Props).ERF_NO);
    sortFeatures(FEATURES, 'VALUE', 'desc', 'number');
    assert.deepEqual(
      FEATURES.map((entry) => (entry.properties as Props).ERF_NO),
      before
    );
  });
});

describe('featuresToCsv', () => {
  it('writes a header plus one row per feature', () => {
    const columns = [
      { name: 'ERF_NO', type: 'string' as const },
      { name: 'VALUE', type: 'number' as const },
    ];
    const csv = featuresToCsv(FEATURES.slice(0, 2), columns);
    assert.deepEqual(csv.split('\n'), ['ERF_NO,VALUE', '101,10', '102,2']);
  });

  it('escapes quotes, commas, and newlines; renders null as empty', () => {
    const tricky = feature({ NAME: 'A, "B"', NOTE: 'line1\nline2', EMPTY: null });
    const columns = [
      { name: 'NAME', type: 'string' as const },
      { name: 'NOTE', type: 'string' as const },
      { name: 'EMPTY', type: 'string' as const },
    ];
    const csv = featuresToCsv([tricky], columns);
    assert.equal(csv, 'NAME,NOTE,EMPTY\n"A, ""B""","line1\nline2",');
  });
});
