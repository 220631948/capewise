/**
 * ============================================================
 * FILE: src/server/routes/suburbRoutes.test.ts
 * PURPOSE:
 *   Characterization tests for the EXP-01 suburb query surface.
 *
 * RESPONSIBILITIES:
 *   - Pin query parsing defaults and clamps (page/pageSize/sort/dir)
 *   - Pin search behaviour and pagination arithmetic
 *   - Pin the "nulls sort last regardless of direction" invariant
 *
 * ARCHITECTURE ROLE:
 *   The handlers call the City's FeatureServer and read a build artifact,
 *   so these tests cover the deterministic core instead of I/O.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./suburbRoutes
 *   - ../../types/suburb
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Initial creation alongside the route module.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applySuburbQuery, parseSuburbQuery } from './suburbRoutes.ts';
import type { SuburbListItem } from '../../types/suburb.ts';

function suburb(overrides: Partial<SuburbListItem> = {}): SuburbListItem {
  return {
    suburb: 'TEST',
    medianValueZar: 1_000_000,
    zarPerSqm: 10_000,
    propertyCount: 100,
    valueChangePct: 5,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
    ...overrides,
  };
}

test('parseSuburbQuery applies documented defaults', () => {
  const query = parseSuburbQuery({});
  assert.deepEqual(query, {
    search: '',
    sort: 'medianValueZar',
    dir: 'desc',
    page: 1,
    pageSize: 20,
  });
});

test('parseSuburbQuery rejects unknown sort fields and clamps paging', () => {
  const query = parseSuburbQuery({
    sort: 'drop table',
    dir: 'sideways',
    page: '-4',
    pageSize: '5000',
    search: '  camps  ',
  });
  assert.equal(query.sort, 'medianValueZar');
  assert.equal(query.dir, 'desc');
  assert.equal(query.page, 1);
  assert.equal(query.pageSize, 100);
  assert.equal(query.search, 'camps');
});

test('parseSuburbQuery honours a valid sort, direction and page size', () => {
  const query = parseSuburbQuery({
    sort: 'valueChangePct',
    dir: 'asc',
    page: '3',
    pageSize: '25',
  });
  assert.equal(query.sort, 'valueChangePct');
  assert.equal(query.dir, 'asc');
  assert.equal(query.page, 3);
  assert.equal(query.pageSize, 25);
});

test('applySuburbQuery filters by name, case-insensitively', () => {
  const rows = [
    suburb({ suburb: 'CAMPS BAY' }),
    suburb({ suburb: 'GREEN POINT' }),
    suburb({ suburb: 'Sea Point' }),
  ];
  const result = applySuburbQuery(rows, parseSuburbQuery({ search: 'point' }));
  assert.equal(result.total, 2);
  assert.deepEqual(
    result.suburbs.map((s) => s.suburb).sort(),
    ['GREEN POINT', 'Sea Point']
  );
});

test('applySuburbQuery paginates and reports the unclipped total', () => {
  const rows = Array.from({ length: 45 }, (_, i) =>
    suburb({ suburb: `SUBURB ${i}`, medianValueZar: i })
  );
  const result = applySuburbQuery(rows, parseSuburbQuery({ page: '3', pageSize: '20' }));
  assert.equal(result.total, 45);
  assert.equal(result.totalPages, 3);
  assert.equal(result.suburbs.length, 5);
});

test('applySuburbQuery sorts nulls last in both directions', () => {
  const rows = [
    suburb({ suburb: 'MID', medianValueZar: 500 }),
    suburb({ suburb: 'MISSING', medianValueZar: null }),
    suburb({ suburb: 'HIGH', medianValueZar: 900 }),
    suburb({ suburb: 'LOW', medianValueZar: 100 }),
  ];

  const descending = applySuburbQuery(rows, parseSuburbQuery({ sort: 'medianValueZar', dir: 'desc' }));
  assert.deepEqual(
    descending.suburbs.map((s) => s.suburb),
    ['HIGH', 'MID', 'LOW', 'MISSING']
  );

  const ascending = applySuburbQuery(rows, parseSuburbQuery({ sort: 'medianValueZar', dir: 'asc' }));
  assert.deepEqual(
    ascending.suburbs.map((s) => s.suburb),
    ['LOW', 'MID', 'HIGH', 'MISSING']
  );
});

test('applySuburbQuery sorts suburb names with a stable locale compare', () => {
  const rows = [
    suburb({ suburb: 'zoo' }),
    suburb({ suburb: 'Aan de Wijnlanden Estate' }),
    suburb({ suburb: 'Bellville' }),
  ];
  const result = applySuburbQuery(rows, parseSuburbQuery({ sort: 'suburb', dir: 'asc' }));
  assert.deepEqual(
    result.suburbs.map((s) => s.suburb),
    ['Aan de Wijnlanden Estate', 'Bellville', 'zoo']
  );
});

test('applySuburbQuery keeps an empty result at page 1 of 1', () => {
  const result = applySuburbQuery([], parseSuburbQuery({ search: 'nowhere', page: '9' }));
  assert.equal(result.total, 0);
  assert.equal(result.totalPages, 1);
  assert.deepEqual(result.suburbs, []);
});
