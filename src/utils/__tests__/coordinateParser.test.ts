/**
 * ============================================================
 * FILE: src/utils/__tests__/coordinateParser.test.ts
 * PURPOSE:
 *   Unit test suite for src/utils/coordinateParser.ts verifying WGS84 decimal
 *   degrees, DMS/DDM parsing, Hartebeesthoek94 Lo19 Y/X conversion via
 *   reprojectLoToWgs84, EPSG:4326 bounds, Null-Island rejection, and
 *   non-coordinate passthrough.
 *
 * RESPONSIBILITIES:
 *   - Verify decimal-degree formats (comma/space, signed, hemispheres, swapped order)
 *   - Verify DMS and DDM formats (Unicode and ASCII delimiters, invalid minutes/seconds)
 *   - Verify Lo19 Y/X formats (labeled, prefixed, reversed X/Y, unlabeled SA metres)
 *   - Verify Null-Island [0, 0] and near-zero (< 1e-4) rejection
 *   - Verify out-of-bounds latitude/longitude rejection
 *   - Verify ERF numbers, postal codes, and street/suburb queries return kind: 'none'
 *
 * ARCHITECTURE ROLE:
 *   Standalone node:test unit suite runnable via `npx tsx --test`.
 *
 * KEY ELEMENTS:
 *   - parseCoordinateQuery, isCoordinateLikeQuery
 *   - reprojectLoToWgs84 cross-check
 *
 * DEPENDENCIES:
 *   - node:test (describe, it)
 *   - node:assert/strict
 *   - ../coordinateParser
 *   - ../lo19Projection
 *
 * DATA FLOW:
 *   Input: Coordinate and non-coordinate query strings
 *   Output: Assertions on CoordinateParseResult discriminated union
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for client coordinate parser.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network, no filesystem).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCoordinateQuery,
  isCoordinateLikeQuery,
} from '../coordinateParser';
import { reprojectLoToWgs84 } from '../lo19Projection';

describe('coordinateParser', () => {
  describe('WGS84 decimal degrees', () => {
    it('parses comma-separated signed decimal degrees in [lat, lng] order and emits EPSG:4326 [lng, lat]', () => {
      const res = parseCoordinateQuery('-33.9249, 18.4241');
      assert.equal(res.kind, 'valid');
      assert.equal(res.format, 'dd');
      assert.ok(Math.abs(res.lat - -33.9249) < 1e-6);
      assert.ok(Math.abs(res.lng - 18.4241) < 1e-6);
      assert.deepEqual(res.coords, [18.4241, -33.9249]);
      assert.equal(res.formattedWgs84, '-33.92490, 18.42410');
      assert.ok(res.lo19 !== null, 'expected Lo19 metadata for Cape Town coordinate');
      assert.equal(res.lo19.crs, 'EPSG:2048');
      assert.ok(res.lo19.formatted.includes('(Lo19)'));
    });

    it('parses space-separated signed decimal degrees', () => {
      const res = parseCoordinateQuery('-33.9249 18.4241');
      assert.equal(res.kind, 'valid');
      assert.equal(res.format, 'dd');
      assert.deepEqual(res.coords, [18.4241, -33.9249]);
    });

    it('parses hemisphere-annotated decimal degrees in standard and swapped E/W + N/S order', () => {
      const standard = parseCoordinateQuery('33.9249°S, 18.4241°E');
      assert.equal(standard.kind, 'valid');
      assert.deepEqual(standard.coords, [18.4241, -33.9249]);

      const prefixed = parseCoordinateQuery('S 33.9249 E 18.4241');
      assert.equal(prefixed.kind, 'valid');
      assert.deepEqual(prefixed.coords, [18.4241, -33.9249]);

      const swapped = parseCoordinateQuery('18.4241°E 33.9249°S');
      assert.equal(swapped.kind, 'valid');
      assert.deepEqual(swapped.coords, [18.4241, -33.9249]);
    });

    it('rejects ambiguous duplicate hemispheres', () => {
      const res = parseCoordinateQuery('33.9249°S, 18.4241°N');
      assert.equal(res.kind, 'invalid');
      assert.equal(res.reason, 'ambiguous_hemisphere');
    });
  });

  describe('DMS and DDM strings', () => {
    it('parses standard Unicode DMS coordinates', () => {
      const res = parseCoordinateQuery(`33°55'29"S 18°25'27"E`);
      assert.equal(res.kind, 'valid');
      assert.equal(res.format, 'dms');
      // 33 + 55/60 + 29/3600 = 33.924722...
      assert.ok(Math.abs(res.lat - -33.9247222) < 1e-5);
      // 18 + 25/60 + 27/3600 = 18.424166...
      assert.ok(Math.abs(res.lng - 18.4241667) < 1e-5);
    });

    it('parses ASCII DMS equivalents and fractional seconds', () => {
      const ascii = parseCoordinateQuery('33d 55m 29.6s S, 18d 25m 26.8s E');
      assert.equal(ascii.kind, 'valid');
      assert.equal(ascii.format, 'dms');
      assert.ok(Math.abs(ascii.lat - -(33 + 55 / 60 + 29.6 / 3600)) < 1e-5);
      assert.ok(Math.abs(ascii.lng - (18 + 25 / 60 + 26.8 / 3600)) < 1e-5);

      const spaced = parseCoordinateQuery('33 55 29 S 18 25 27 E');
      assert.equal(spaced.kind, 'valid');
      assert.equal(spaced.format, 'dms');
      assert.ok(Math.abs(spaced.lat - -33.9247222) < 1e-5);
    });

    it('parses degrees and decimal minutes (DDM)', () => {
      const ddm = parseCoordinateQuery(`33°55.494'S 18°25.446'E`);
      assert.equal(ddm.kind, 'valid');
      assert.equal(ddm.format, 'dms');
      assert.ok(Math.abs(ddm.lat - -(33 + 55.494 / 60)) < 1e-5);
      assert.ok(Math.abs(ddm.lng - (18 + 25.446 / 60)) < 1e-5);
    });

    it('rejects out-of-range DMS minutes or seconds (>= 60)', () => {
      const badMin = parseCoordinateQuery(`33°65'10"S 18°25'27"E`);
      assert.equal(badMin.kind, 'invalid');
      assert.equal(badMin.reason, 'invalid_dms');

      const badSec = parseCoordinateQuery(`33°55'72"S 18°25'27"E`);
      assert.equal(badSec.kind, 'invalid');
      assert.equal(badSec.reason, 'invalid_dms');
    });
  });

  describe('Hartebeesthoek94 Lo19 Y/X coordinates', () => {
    it('converts labeled Lo19 Y/X pairs via reprojectLoToWgs84 and preserves Lo19 metadata', () => {
      const expected = reprojectLoToWgs84(45803.28, 3742119.36, 19);
      assert.ok(expected !== null);

      const res = parseCoordinateQuery('Lo19 Y +45803.28 X +3742119.36');
      assert.equal(res.kind, 'valid');
      assert.equal(res.format, 'lo19');
      assert.deepEqual(res.coords, expected);
      assert.ok(res.lo19 !== null);
      assert.equal(res.lo19.y, 45803.28);
      assert.equal(res.lo19.x, 3742119.36);
    });

    it('parses reversed X/Y order, colons/equals, unit suffixes, and unlabeled SA metre pairs', () => {
      const expected = reprojectLoToWgs84(45803.28, 3742119.36, 19);
      assert.ok(expected !== null);

      const reversed = parseCoordinateQuery('X: 3742119.36m, Y: 45803.28m');
      assert.equal(reversed.kind, 'valid');
      assert.equal(reversed.format, 'lo19');
      assert.deepEqual(reversed.coords, expected);

      const prefixed = parseCoordinateQuery('Lo19 45803.28, 3742119.36');
      assert.equal(prefixed.kind, 'valid');
      assert.equal(prefixed.format, 'lo19');
      assert.deepEqual(prefixed.coords, expected);

      const unlabeled = parseCoordinateQuery('45803.28, 3742119.36');
      assert.equal(unlabeled.kind, 'valid');
      assert.equal(unlabeled.format, 'lo19');
      assert.deepEqual(unlabeled.coords, expected);
    });

    it('rejects Lo19 origin (0, 0) and out-of-range Lo19 pairs', () => {
      const origin = parseCoordinateQuery('Lo19 Y 0 X 0');
      assert.equal(origin.kind, 'invalid');
      assert.equal(origin.reason, 'null_island');

      const outOfBounds = parseCoordinateQuery('Lo19 Y 9999999 X 9999999');
      assert.equal(outOfBounds.kind, 'invalid');
      assert.equal(outOfBounds.reason, 'invalid_lo19');
    });
  });

  describe('Null-Island and EPSG:4326 bounds guards', () => {
    it('rejects exact Null Island [0, 0] and near-zero within 1e-4 epsilon', () => {
      const exact = parseCoordinateQuery('0, 0');
      assert.equal(exact.kind, 'invalid');
      assert.equal(exact.reason, 'null_island');
      assert.equal(isCoordinateLikeQuery('0, 0'), true);

      const nearZero = parseCoordinateQuery('0.00005, -0.00005');
      assert.equal(nearZero.kind, 'invalid');
      assert.equal(nearZero.reason, 'null_island');
    });

    it('rejects out-of-range latitude and longitude', () => {
      const badLat = parseCoordinateQuery('-95.0, 18.4');
      assert.equal(badLat.kind, 'invalid');
      assert.equal(badLat.reason, 'out_of_bounds');
      assert.equal(isCoordinateLikeQuery('-95.0, 18.4'), true);

      const badLng = parseCoordinateQuery('-33.9249, 185.0');
      assert.equal(badLng.kind, 'invalid');
      assert.equal(badLng.reason, 'out_of_bounds');
    });
  });

  describe('Non-coordinate queries return kind: none', () => {
    it('does not misclassify ERF numbers, postal codes, suburbs, or street addresses', () => {
      for (const q of [
        '',
        '8001',
        '12345',
        'Erf 1234',
        'ERF 5432 Sea Point',
        'Sea Point',
        '5 Retreat Road, Cafda Village',
        '5 10',
        'Kloof Street',
      ]) {
        assert.deepEqual(
          parseCoordinateQuery(q),
          { kind: 'none' },
          `expected "${q}" to return kind: none`,
        );
        assert.equal(isCoordinateLikeQuery(q), false);
      }
    });
  });
});
