/**
 * ============================================================
 * FILE: src/utils/__tests__/cadastralQuery.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/cadastralQuery.ts covering Cape Town SG26,
 *   SG21, and Erf+Suburb regex parsing, ArcGIS WHERE clause sanitization
 *   and single-quote escaping, and EPSG:4326 centroid extraction with
 *   Null Island [0, 0] rejection.
 *
 * RESPONSIBILITIES:
 *   - Verify parseCadastralQuery extracts SG26, SG21, and Erf+Suburb.
 *   - Verify regular street addresses return null (no false positives).
 *   - Verify buildCadastralWhereClause escapes quotes and restricts chars.
 *   - Verify extractValidFeatureCentroid rejects [0, 0] and out-of-range pairs.
 *
 * ARCHITECTURE ROLE:
 *   Offline unit suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - parseCadastralQuery, buildCadastralWhereClause, extractValidFeatureCentroid
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../cadastralQuery
 *
 * DATA FLOW:
 *   Input: synthetic cadastral strings and GeoJSON features
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite for cadastralQuery.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCadastralWhereClause,
  extractValidFeatureCentroid,
  parseCadastralQuery,
  sanitizeSuburbForWhere,
} from '../cadastralQuery.ts';

describe('cadastralQuery parsing and WHERE sanitization', () => {
  it('parses 26-character SG26 keys', () => {
    const sg26 = 'C0160007000012340000000000';
    const parsed = parseCadastralQuery(sg26);
    assert.deepEqual(parsed, { kind: 'sg26', sg26Code: sg26 });
    assert.equal(
      buildCadastralWhereClause(parsed!),
      `SG26_CODE = '${sg26}'`,
    );
  });

  it('parses 21-character SG21 prefix keys', () => {
    const sg21 = 'C01600070000123400000';
    const parsed = parseCadastralQuery(`Locate ${sg21} please`);
    assert.deepEqual(parsed, { kind: 'sg21', sg21Code: sg21 });
    assert.equal(
      buildCadastralWhereClause(parsed!),
      `SG26_CODE LIKE '${sg21}%'`,
    );
  });

  it('parses Erf <N> with optional suburb variations', () => {
    assert.deepEqual(parseCadastralQuery('Erf 1234'), {
      kind: 'erf',
      erfNo: '1234',
    });
    assert.deepEqual(parseCadastralQuery('Erf 1234 Sea Point'), {
      kind: 'erf',
      erfNo: '1234',
      suburb: 'SEA POINT',
    });
    assert.deepEqual(parseCadastralQuery('Erf 1234 in Sea Point'), {
      kind: 'erf',
      erfNo: '1234',
      suburb: 'SEA POINT',
    });
    assert.deepEqual(parseCadastralQuery('Erf 1234-RE, Bo-Kaap, Cape Town'), {
      kind: 'erf',
      erfNo: '1234-RE',
      suburb: 'BO-KAAP',
    });
    assert.deepEqual(parseCadastralQuery('Erf 1234 Sea Point Cape Town'), {
      kind: 'erf',
      erfNo: '1234',
      suburb: 'SEA POINT',
    });
    assert.deepEqual(parseCadastralQuery('Erf 1234 Cape Town'), {
      kind: 'erf',
      erfNo: '1234',
    });
  });

  it('handles repeated whitespace in linear time without backtracking', () => {
    const start = performance.now();
    const res = parseCadastralQuery(`Erf 1234 ${' '.repeat(20000)}!`);
    const elapsedMs = performance.now() - start;
    assert.deepEqual(res, { kind: 'erf', erfNo: '1234' });
    assert.ok(elapsedMs < 250, `Expected linear-time parse, took ${elapsedMs.toFixed(1)}ms`);
  });

  it('returns null for regular street addresses and landmarks', () => {
    assert.equal(parseCadastralQuery('5 Retreat Road, Cape Town'), null);
    assert.equal(parseCadastralQuery('Table Mountain National Park'), null);
    assert.equal(parseCadastralQuery('8001'), null);
    assert.equal(parseCadastralQuery(''), null);
  });

  it('escapes single quotes and strips disallowed SQL characters in WHERE clauses', () => {
    assert.equal(sanitizeSuburbForWhere("D'Urbanvale"), "D''URBANVALE");
    const where = buildCadastralWhereClause({
      kind: 'erf',
      erfNo: '1234',
      suburb: "D'Urbanvale; DROP TABLE --",
    });
    assert.equal(
      where,
      "PRTY_NMBR = '1234' AND OFC_SBRB_NAME LIKE 'D''URBANVALE DROP TABLE --%'",
    );
    assert.ok(!where!.includes(';'));
  });

  it('extracts valid EPSG:4326 [lng, lat] centroids and rejects Null Island [0, 0]', () => {
    const valid = extractValidFeatureCentroid({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.38, -33.92],
            [18.39, -33.92],
            [18.39, -33.91],
            [18.38, -33.91],
            [18.38, -33.92],
          ],
        ],
      },
      properties: {},
    });
    assert.ok(valid);
    assert.ok(Math.abs(valid[0] - 18.385) < 1e-6);
    assert.ok(Math.abs(valid[1] - -33.915) < 1e-6);

    const nullIslandPoint = extractValidFeatureCentroid({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [0, 0] },
      properties: {},
    });
    assert.equal(nullIslandPoint, null);

    const outOfRange = extractValidFeatureCentroid({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [200, -33.9] },
      properties: {},
    });
    assert.equal(outOfRange, null);
  });
});
