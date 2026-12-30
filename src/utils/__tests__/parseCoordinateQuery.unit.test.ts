/**
 * ============================================================
 * FILE: src/utils/__tests__/parseCoordinateQuery.unit.test.ts
 * PURPOSE:
 *   Unit tests for parseCoordinateQuery in src/utils/capeTownMunicipalSearch.ts
 *   covering WGS84 decimal-degree parsing, DMS/DDM parsing, hemisphere ordering,
 *   Null-Island rejection (NULL_ISLAND_EPSILON_1E4), and out-of-bounds rejection.
 *
 * RESPONSIBILITIES:
 *   - Verify decimal-degree formats (comma, space, semicolon, parentheses, hemispheres)
 *   - Verify DMS and DDM formats (ASCII quotes, Unicode primes, spaces, decimal seconds)
 *   - Verify Null-Island [0, 0] and near-zero epsilon rejection
 *   - Verify out-of-range latitude/longitude and malformed DMS component rejection
 *   - Verify non-coordinate erf/suburb/postal queries return null
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/utils/capeTownMunicipalSearch.ts.
 *
 * KEY ELEMENTS:
 *   - parseCoordinateQuery
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../capeTownMunicipalSearch
 *
 * DATA FLOW:
 *   Input: coordinate and non-coordinate query strings
 *   Output: assertions on parsed { lat, lng } or null
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit tests for parseCoordinateQuery.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/utils/__tests__/parseCoordinateQuery.unit.test.ts`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseCoordinateQuery } from '../capeTownMunicipalSearch';

function assertClose(actual: number, expected: number, epsilon = 1e-5) {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `Expected ${actual} to be within ${epsilon} of ${expected}`,
  );
}

describe('parseCoordinateQuery', () => {
  describe('decimal-degree parsing', () => {
    it('parses standard comma-separated signed decimal degrees', () => {
      const result = parseCoordinateQuery('-33.9249, 18.4241');
      assert.ok(result);
      assertClose(result.lat, -33.9249);
      assertClose(result.lng, 18.4241);
    });

    it('parses comma-separated without space, semicolon-separated, and parenthesized pairs', () => {
      const compact = parseCoordinateQuery('-33.9249,18.4241');
      assert.ok(compact);
      assertClose(compact.lat, -33.9249);
      assertClose(compact.lng, 18.4241);

      const semi = parseCoordinateQuery('-33.9249; 18.4241');
      assert.ok(semi);
      assertClose(semi.lat, -33.9249);
      assertClose(semi.lng, 18.4241);

      const parens = parseCoordinateQuery('(-33.9249, 18.4241)');
      assert.ok(parens);
      assertClose(parens.lat, -33.9249);
      assertClose(parens.lng, 18.4241);
    });

    it('parses whitespace-separated signed or fractional decimal degrees', () => {
      const result = parseCoordinateQuery('-33.9249 18.4241');
      assert.ok(result);
      assertClose(result.lat, -33.9249);
      assertClose(result.lng, 18.4241);
    });

    it('parses decimal degrees with hemisphere suffixes and reversed E/W, N/S order', () => {
      const latFirst = parseCoordinateQuery('33.9249°S 18.4241°E');
      assert.ok(latFirst);
      assertClose(latFirst.lat, -33.9249);
      assertClose(latFirst.lng, 18.4241);

      const lngFirst = parseCoordinateQuery('18.4241 E, 33.9249 S');
      assert.ok(lngFirst);
      assertClose(lngFirst.lat, -33.9249);
      assertClose(lngFirst.lng, 18.4241);
    });

    it('accepts valid coordinates on the Equator or Prime Meridian outside Null Island', () => {
      const equator = parseCoordinateQuery('0, 18.4241');
      assert.ok(equator);
      assertClose(equator.lat, 0);
      assertClose(equator.lng, 18.4241);

      const primeMeridian = parseCoordinateQuery('-33.9249, 0');
      assert.ok(primeMeridian);
      assertClose(primeMeridian.lat, -33.9249);
      assertClose(primeMeridian.lng, 0);
    });
  });

  describe('DMS and DDM parsing', () => {
    it('parses standard DMS coordinates with ASCII quotes', () => {
      const result = parseCoordinateQuery(`33°55'29"S 18°25'27"E`);
      assert.ok(result);
      assertClose(result.lat, -(33 + 55 / 60 + 29 / 3600));
      assertClose(result.lng, 18 + 25 / 60 + 27 / 3600);
    });

    it('parses DMS with Unicode primes, fractional seconds, commas, and internal spaces', () => {
      const unicode = parseCoordinateQuery('33°55′29.6″S, 18°25′26.8″E');
      assert.ok(unicode);
      assertClose(unicode.lat, -(33 + 55 / 60 + 29.6 / 3600));
      assertClose(unicode.lng, 18 + 25 / 60 + 26.8 / 3600);

      const spaced = parseCoordinateQuery(`33° 55' 29" S 18° 25' 27" E`);
      assert.ok(spaced);
      assertClose(spaced.lat, -(33 + 55 / 60 + 29 / 3600));
      assertClose(spaced.lng, 18 + 25 / 60 + 27 / 3600);
    });

    it('parses leading hemisphere DMS and DDM (degrees + decimal minutes)', () => {
      const leading = parseCoordinateQuery(`S 33°55'29" E 18°25'27"`);
      assert.ok(leading);
      assertClose(leading.lat, -(33 + 55 / 60 + 29 / 3600));
      assertClose(leading.lng, 18 + 25 / 60 + 27 / 3600);

      const ddm = parseCoordinateQuery(`33°55.49'S 18°25.45'E`);
      assert.ok(ddm);
      assertClose(ddm.lat, -(33 + 55.49 / 60));
      assertClose(ddm.lng, 18 + 25.45 / 60);
    });
  });

  describe('Null-Island, bounds, and malformed input rejection', () => {
    it('rejects Null Island [0, 0] and coordinates within NULL_ISLAND_EPSILON_1E4', () => {
      assert.equal(parseCoordinateQuery('0, 0'), null);
      assert.equal(parseCoordinateQuery('0.0000, 0.0000'), null);
      assert.equal(parseCoordinateQuery('0.00005, 0.00005'), null);
      assert.equal(parseCoordinateQuery(`0°0'0"N 0°0'0"E`), null);
    });

    it('rejects out-of-bounds WGS84 latitudes and longitudes', () => {
      assert.equal(parseCoordinateQuery('-120, 18.4'), null);
      assert.equal(parseCoordinateQuery('91, 18.4241'), null);
      assert.equal(parseCoordinateQuery('-33.9249, 181'), null);
      assert.equal(parseCoordinateQuery('-33.9249, -185.5'), null);
      assert.equal(parseCoordinateQuery(`90°00'01"N 18°25'27"E`), null);
    });

    it('rejects invalid DMS minutes/seconds and conflicting hemispheres', () => {
      assert.equal(parseCoordinateQuery(`33°60'00"S 18°25'27"E`), null);
      assert.equal(parseCoordinateQuery(`33°55'60"S 18°25'27"E`), null);
      assert.equal(parseCoordinateQuery(`33°55'29"S 18°25'27"N`), null);
      assert.equal(parseCoordinateQuery(`-33°55'29"S 18°25'27"E`), null);
    });

    it('returns null for normal erf, postal code, suburb, address, and bare integer pair queries', () => {
      assert.equal(parseCoordinateQuery(''), null);
      assert.equal(parseCoordinateQuery('Erf 1234'), null);
      assert.equal(parseCoordinateQuery('8001'), null);
      assert.equal(parseCoordinateQuery('12345'), null);
      assert.equal(parseCoordinateQuery('Sea Point'), null);
      assert.equal(parseCoordinateQuery('10 Main Road, Rondebosch'), null);
      assert.equal(parseCoordinateQuery('12 34'), null);
      assert.equal(parseCoordinateQuery('-33.9249, 18.4241, 100'), null);
    });
  });
});
