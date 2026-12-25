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

  it('skips internal __ properties and resolves sparse column types in a single pass', () => {
    const sparse: GeoJSON.Feature[] = [
      feature({ __internal: 'skip', A: null, B: 'text', C: null }),
      feature({ __hidden: 1, A: 42, B: 'more', C: true, D: 'extra' }),
    ];
    let accessCount = 0;
    const tracked = sparse.map(
      (item) =>
        new Proxy(item, {
          get(target, prop, receiver) {
            if (prop === 'properties') accessCount += 1;
            return Reflect.get(target, prop, receiver);
          },
        })
    );
    const columns = buildAttributeColumns(tracked, 3);
    assert.deepEqual(columns, [
      { name: 'A', type: 'number' },
      { name: 'B', type: 'string' },
      { name: 'C', type: 'boolean' },
    ]);
    assert.ok(
      accessCount <= sparse.length,
      `expected at most ${sparse.length} feature visits, got ${accessCount}`
    );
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

  it('trims whitespace-only search to match all and handles trimmed mixed-case terms', () => {
    assert.equal(filterFeatures(FEATURES, { search: '   ' }).length, FEATURES.length);
    const matched = filterFeatures(FEATURES, { search: '  WoOdStOcK  ' });
    assert.equal(matched.length, 1);
    assert.equal((matched[0].properties as Props).ERF_NO, '102');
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

  it('preserves input order on ties and multiple null/empty values in both directions', () => {
    const rows = [
      feature({ ID: 'n1', GROUP: null }),
      feature({ ID: 'a1', GROUP: 'Alpha' }),
      feature({ ID: 'b1', GROUP: 'Beta' }),
      feature({ ID: 'a2', GROUP: 'alpha' }),
      feature({ ID: 'n2', GROUP: '' }),
      feature({ ID: 'n3' }),
    ];
    const asc = sortFeatures(rows, 'GROUP', 'asc', 'string');
    assert.deepEqual(
      asc.map((entry) => (entry.properties as Props).ID),
      ['a1', 'a2', 'b1', 'n1', 'n2', 'n3']
    );
    const desc = sortFeatures(rows, 'GROUP', 'desc', 'string');
    assert.deepEqual(
      desc.map((entry) => (entry.properties as Props).ID),
      ['b1', 'a1', 'a2', 'n1', 'n2', 'n3']
    );
  });

  it('sorts booleans with false before true in asc and nulls last', () => {
    const rows = [
      feature({ ID: '1', ACTIVE: true }),
      feature({ ID: '2', ACTIVE: null }),
      feature({ ID: '3', ACTIVE: false }),
      feature({ ID: '4', ACTIVE: true }),
    ];
    const asc = sortFeatures(rows, 'ACTIVE', 'asc', 'boolean');
    assert.deepEqual(
      asc.map((entry) => (entry.properties as Props).ID),
      ['3', '1', '4', '2']
    );
    const desc = sortFeatures(rows, 'ACTIVE', 'desc', 'boolean');
    assert.deepEqual(
      desc.map((entry) => (entry.properties as Props).ID),
      ['1', '4', '3', '2']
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
