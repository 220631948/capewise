/**
 * ============================================================
 * FILE: src/utils/__tests__/coordinateGuards.test.ts
 * PURPOSE:
 *   Unit test suite for src/utils/coordinateGuards.ts verifying EPSG:4326
 *   bounds, finite-number checks, exact/1e-4/1e-3 Null-Island thresholds,
 *   tuple/object extraction, and configurable assertion error formatting.
 *
 * RESPONSIBILITIES:
 *   - Verify isValidLongitude, isValidLatitude, isWithinWgs84Bounds.
 *   - Verify isNullIsland and isValidLngLat across 0, 1e-4, and 1e-3 tolerances.
 *   - Verify extractValidLngLat for tuples, { lng, lat } objects, and bad inputs.
 *   - Verify assertValidLngLat check orders, tuple enforcement, and custom messages.
 *   - Verify validateLngLat and parseLngLatTuple non-throwing results across valid,
 *     malformed, non-finite, out-of-bounds, and Null-Island boundary inputs.
 *
 * ARCHITECTURE ROLE:
 *   Standalone node:test unit suite runnable via `npx tsx --test`.
 *
 * KEY ELEMENTS:
 *   - Named test cases for every exported constant and function in coordinateGuards.ts
 *
 * DEPENDENCIES:
 *   - node:test (describe, it)
 *   - node:assert/strict
 *   - ../coordinateGuards
 *
 * DATA FLOW:
 *   Input: Synthetic coordinate pairs, edge-case values, and assertion options.
 *   Output: Pass/fail test assertions.
 *
 * CHANGE NOTES:
 *   - Tests pin exact boundary behavior for 1e-4 vs 1e-3 epsilon thresholds.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network, no filesystem).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NULL_ISLAND_EPSILON_EXACT,
  NULL_ISLAND_EPSILON_1E4,
  NULL_ISLAND_EPSILON_1E3,
  isValidLongitude,
  isValidLatitude,
  isWithinWgs84Bounds,
  isNullIsland,
  isValidLngLat,
  extractValidLngLat,
  assertValidLngLat,
  validateLngLat,
  parseLngLatTuple,
} from '../coordinateGuards';

describe('coordinateGuards', () => {
  it('exports the expected named Null-Island tolerance constants', () => {
    assert.equal(NULL_ISLAND_EPSILON_EXACT, 0);
    assert.equal(NULL_ISLAND_EPSILON_1E4, 1e-4);
    assert.equal(NULL_ISLAND_EPSILON_1E3, 1e-3);
  });

  describe('bounds and finite-number predicates', () => {
    it('validates longitude within [-180, 180] and rejects non-finite or non-numeric values', () => {
      assert.equal(isValidLongitude(18.4241), true);
      assert.equal(isValidLongitude(-180), true);
      assert.equal(isValidLongitude(180), true);
      assert.equal(isValidLongitude(0), true);
      assert.equal(isValidLongitude(-180.0001), false);
      assert.equal(isValidLongitude(180.0001), false);
      assert.equal(isValidLongitude(NaN), false);
      assert.equal(isValidLongitude(Infinity), false);
      assert.equal(isValidLongitude(-Infinity), false);
      assert.equal(isValidLongitude('18.4241'), false);
      assert.equal(isValidLongitude(null), false);
    });

    it('validates latitude within [-90, 90] and rejects non-finite or non-numeric values', () => {
      assert.equal(isValidLatitude(-33.9249), true);
      assert.equal(isValidLatitude(-90), true);
      assert.equal(isValidLatitude(90), true);
      assert.equal(isValidLatitude(0), true);
      assert.equal(isValidLatitude(-90.0001), false);
      assert.equal(isValidLatitude(90.0001), false);
      assert.equal(isValidLatitude(NaN), false);
      assert.equal(isValidLatitude(Infinity), false);
      assert.equal(isValidLatitude(undefined), false);
    });

    it('checks WGS84 bounds without rejecting [0, 0]', () => {
      assert.equal(isWithinWgs84Bounds(18.4241, -33.9249), true);
      assert.equal(isWithinWgs84Bounds(0, 0), true);
      assert.equal(isWithinWgs84Bounds(181, -33.9249), false);
      assert.equal(isWithinWgs84Bounds(18.4241, -91), false);
      assert.equal(isWithinWgs84Bounds(NaN, -33.9249), false);
    });
  });

  describe('isNullIsland and isValidLngLat across explicit tolerances', () => {
    it('handles exact-zero tolerance (0)', () => {
      assert.equal(isNullIsland(0, 0, NULL_ISLAND_EPSILON_EXACT), true);
      assert.equal(isNullIsland(-0, 0, NULL_ISLAND_EPSILON_EXACT), true);
      assert.equal(isNullIsland(0.00001, 0.00001, NULL_ISLAND_EPSILON_EXACT), false);
      assert.equal(isNullIsland(0, -33.9249, NULL_ISLAND_EPSILON_EXACT), false);

      assert.equal(isValidLngLat(0, 0, NULL_ISLAND_EPSILON_EXACT), false);
      assert.equal(isValidLngLat(0.00001, 0.00001, NULL_ISLAND_EPSILON_EXACT), true);
      assert.equal(isValidLngLat(18.4241, -33.9249, NULL_ISLAND_EPSILON_EXACT), true);
      assert.equal(isValidLngLat(181, -33.9249, NULL_ISLAND_EPSILON_EXACT), false);
      assert.equal(isValidLngLat(NaN, -33.9249, NULL_ISLAND_EPSILON_EXACT), false);
    });

    it('handles 1e-4 tolerance', () => {
      assert.equal(isNullIsland(0, 0, NULL_ISLAND_EPSILON_1E4), true);
      assert.equal(isNullIsland(0.00009, -0.00009, NULL_ISLAND_EPSILON_1E4), true);
      assert.equal(isNullIsland(0.0001, 0.0001, NULL_ISLAND_EPSILON_1E4), false);
      assert.equal(isNullIsland(0, 0.0001, NULL_ISLAND_EPSILON_1E4), false);

      assert.equal(isValidLngLat(0.00005, 0.00005, NULL_ISLAND_EPSILON_1E4), false);
      assert.equal(isValidLngLat(0.0001, 0.0001, NULL_ISLAND_EPSILON_1E4), true);
    });

    it('handles 1e-3 tolerance', () => {
      assert.equal(isNullIsland(0, 0, NULL_ISLAND_EPSILON_1E3), true);
      assert.equal(isNullIsland(0.0001, 0.0001, NULL_ISLAND_EPSILON_1E3), true);
      assert.equal(isNullIsland(-0.0009, 0.0009, NULL_ISLAND_EPSILON_1E3), true);
      assert.equal(isNullIsland(0.001, 0.001, NULL_ISLAND_EPSILON_1E3), false);

      assert.equal(isValidLngLat(0.0001, 0.0001, NULL_ISLAND_EPSILON_1E3), false);
      assert.equal(isValidLngLat(0.001, 0.001, NULL_ISLAND_EPSILON_1E3), true);
    });
  });

  describe('extractValidLngLat', () => {
    it('extracts valid [lng, lat] tuples and { lng, lat } objects', () => {
      assert.deepEqual(
        extractValidLngLat([18.4241, -33.9249], NULL_ISLAND_EPSILON_1E4),
        [18.4241, -33.9249],
      );
      assert.deepEqual(
        extractValidLngLat({ lng: 18.4241, lat: -33.9249 }, NULL_ISLAND_EPSILON_1E4),
        [18.4241, -33.9249],
      );
      // Supports 3-element GeoJSON positions [lng, lat, elevation]
      assert.deepEqual(
        extractValidLngLat([18.4241, -33.9249, 25], NULL_ISLAND_EPSILON_1E4),
        [18.4241, -33.9249],
      );
    });

    it('returns null for Null Island, out-of-bounds, non-finite, or malformed inputs', () => {
      assert.equal(extractValidLngLat([0, 0], NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat([0.00005, 0.00005], NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat({ lng: 0, lat: 0 }, NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat([200, -33.9], NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat([18.4, -95], NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat([NaN, -33.9], NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat([18.4], NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat(null, NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat(undefined, NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat('18.4,-33.9', NULL_ISLAND_EPSILON_1E4), null);
      assert.equal(extractValidLngLat({ lon: 18.4, lat: -33.9 }, NULL_ISLAND_EPSILON_1E4), null);
    });
  });

  describe('assertValidLngLat', () => {
    it('passes for valid Cape Town coordinates', () => {
      assert.doesNotThrow(() =>
        assertValidLngLat([18.4241, -33.9249], { tolerance: NULL_ISLAND_EPSILON_1E3 }),
      );
    });

    it('supports custom error formatters and default finite-bounds-null order', () => {
      const opts = {
        tolerance: NULL_ISLAND_EPSILON_1E4,
        messages: {
          nonFinite: () => 'CUSTOM_NON_FINITE',
          outOfBounds: (lng: number, lat: number) => `CUSTOM_OOB:${lng},${lat}`,
          nullIsland: () => 'CUSTOM_NULL_ISLAND',
        },
      };

      assert.throws(() => assertValidLngLat([NaN, -33.9], opts), /CUSTOM_NON_FINITE/);
      assert.throws(() => assertValidLngLat([181, -33.9], opts), /CUSTOM_OOB:181,-33\.9/);
      assert.throws(() => assertValidLngLat([0.00001, 0.00001], opts), /CUSTOM_NULL_ISLAND/);
    });

    it('supports null-first order and requireTuple enforcement', () => {
      const opts = {
        tolerance: NULL_ISLAND_EPSILON_EXACT,
        order: 'null-first' as const,
        requireTuple: true,
        messages: {
          invalidTuple: () => 'CUSTOM_TUPLE',
          nullIsland: () => 'CUSTOM_NULL_FIRST',
          nonFinite: () => 'CUSTOM_NON_FINITE',
          outOfBounds: () => 'CUSTOM_OOB',
        },
      };

      assert.throws(
        () => assertValidLngLat('bad' as unknown as [number, number], opts),
        /CUSTOM_TUPLE/,
      );
      assert.throws(
        () => assertValidLngLat([18.4] as unknown as [number, number], opts),
        /CUSTOM_TUPLE/,
      );
      assert.throws(() => assertValidLngLat([0, 0], opts), /CUSTOM_NULL_FIRST/);
      assert.throws(() => assertValidLngLat([Infinity, 0], opts), /CUSTOM_NON_FINITE/);
      assert.throws(() => assertValidLngLat([0, 91], opts), /CUSTOM_OOB/);
    });
  });

  describe('validateLngLat', () => {
    it('returns ok with [lng, lat] for valid coordinates including WGS84 extremes', () => {
      assert.deepEqual(
        validateLngLat(18.4241, -33.9249, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        { ok: true, coords: [18.4241, -33.9249] },
      );
      assert.deepEqual(
        validateLngLat(-180, -90, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        { ok: true, coords: [-180, -90] },
      );
      assert.deepEqual(
        validateLngLat(180, 90, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        { ok: true, coords: [180, 90] },
      );
    });

    it('rejects non-finite, out-of-bounds, and Null-Island coordinates with default messages', () => {
      assert.deepEqual(
        validateLngLat(NaN, -33.9249, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        {
          ok: false,
          reason: 'non-finite',
          error: 'Coordinates must be finite numeric values.',
        },
      );
      assert.deepEqual(
        validateLngLat(18.4241, Infinity, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        {
          ok: false,
          reason: 'non-finite',
          error: 'Coordinates must be finite numeric values.',
        },
      );
      assert.deepEqual(
        validateLngLat(181, -33.9249, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        {
          ok: false,
          reason: 'out-of-bounds',
          error: 'Coordinates [181, -33.9249] out of EPSG:4326 bounds.',
        },
      );
      assert.deepEqual(
        validateLngLat(18.4241, -91, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        {
          ok: false,
          reason: 'out-of-bounds',
          error: 'Coordinates [18.4241, -91] out of EPSG:4326 bounds.',
        },
      );
      assert.deepEqual(
        validateLngLat(0, 0, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        {
          ok: false,
          reason: 'null-island',
          error: 'SpatialThresholdFailure: Null-Island [0,0] rejected.',
        },
      );
    });

    it('enforces exact Null-Island tolerance boundaries across 0, 1e-4, and 1e-3', () => {
      // Exact 0: only [0, 0] is rejected
      assert.equal(validateLngLat(0, 0, { tolerance: NULL_ISLAND_EPSILON_EXACT }).ok, false);
      assert.equal(validateLngLat(0.00001, 0.00001, { tolerance: NULL_ISLAND_EPSILON_EXACT }).ok, true);

      // 1e-4: strictly less than 0.0001 on both axes rejected; boundary 0.0001 accepted
      assert.equal(validateLngLat(0.00009, -0.00009, { tolerance: NULL_ISLAND_EPSILON_1E4 }).ok, false);
      assert.equal(validateLngLat(0.0001, 0.0001, { tolerance: NULL_ISLAND_EPSILON_1E4 }).ok, true);

      // 1e-3: strictly less than 0.001 on both axes rejected; boundary 0.001 accepted
      const inside1e3 = validateLngLat(-0.0009, 0.0009, { tolerance: NULL_ISLAND_EPSILON_1E3 });
      assert.equal(inside1e3.ok, false);
      if (inside1e3.ok === false) {
        assert.equal(inside1e3.reason, 'null-island');
      }
      assert.deepEqual(
        validateLngLat(0.001, 0.001, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        { ok: true, coords: [0.001, 0.001] },
      );
      assert.deepEqual(
        validateLngLat(0, 0.001, { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        { ok: true, coords: [0, 0.001] },
      );
    });

    it('supports custom message callbacks and null-first check order', () => {
      const opts = {
        tolerance: NULL_ISLAND_EPSILON_1E3,
        order: 'null-first' as const,
        messages: {
          nonFinite: (lng: number, lat: number) => `NF:${lng},${lat}`,
          outOfBounds: (lng: number, lat: number) => `OOB:${lng},${lat}`,
          nullIsland: (lng: number, lat: number) => `NI:${lng},${lat}`,
        },
      };

      assert.deepEqual(validateLngLat(0.0005, -0.0005, opts), {
        ok: false,
        reason: 'null-island',
        error: 'NI:0.0005,-0.0005',
      });
      assert.deepEqual(validateLngLat(-Infinity, 0, opts), {
        ok: false,
        reason: 'non-finite',
        error: 'NF:-Infinity,0',
      });
      assert.deepEqual(validateLngLat(0, 95, opts), {
        ok: false,
        reason: 'out-of-bounds',
        error: 'OOB:0,95',
      });
    });
  });

  describe('parseLngLatTuple', () => {
    it('parses valid numeric and numeric-string 2-element tuples', () => {
      assert.deepEqual(
        parseLngLatTuple([18.4241, -33.9249], { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        { ok: true, coords: [18.4241, -33.9249] },
      );
      assert.deepEqual(
        parseLngLatTuple(['18.4241', '-33.9249'], { tolerance: NULL_ISLAND_EPSILON_1E3 }),
        { ok: true, coords: [18.4241, -33.9249] },
      );
    });

    it('rejects malformed non-array or non-2-length inputs with invalid-tuple reason', () => {
      const opts = {
        tolerance: NULL_ISLAND_EPSILON_1E3,
        messages: {
          invalidTuple: () => 'BAD_TUPLE',
        },
      };

      for (const bad of [null, undefined, '18.42,-33.92', 42, { lng: 18.42, lat: -33.92 }, [], [18.42], [18.42, -33.92, 10]]) {
        assert.deepEqual(parseLngLatTuple(bad, opts), {
          ok: false,
          reason: 'invalid-tuple',
          error: 'BAD_TUPLE',
        });
      }

      // Default invalidTuple message
      assert.deepEqual(parseLngLatTuple('bad', { tolerance: NULL_ISLAND_EPSILON_1E3 }), {
        ok: false,
        reason: 'invalid-tuple',
        error: 'Coordinates must be a [longitude, latitude] tuple.',
      });
    });

    it('coerces elements with Number(...) and rejects non-finite, out-of-bounds, and Null-Island tuples', () => {
      const opts = {
        tolerance: NULL_ISLAND_EPSILON_1E3,
        messages: {
          nonFinite: () => 'NON_FINITE',
          outOfBounds: (lng: number, lat: number) => `OOB:${lng},${lat}`,
          nullIsland: () => 'NULL_ISLAND',
        },
      };

      assert.deepEqual(parseLngLatTuple(['abc', 'def'], opts), {
        ok: false,
        reason: 'non-finite',
        error: 'NON_FINITE',
      });
      assert.deepEqual(parseLngLatTuple([Infinity, -33.92], opts), {
        ok: false,
        reason: 'non-finite',
        error: 'NON_FINITE',
      });
      assert.deepEqual(parseLngLatTuple([200, -33.92], opts), {
        ok: false,
        reason: 'out-of-bounds',
        error: 'OOB:200,-33.92',
      });
      assert.deepEqual(parseLngLatTuple([18.42, -95], opts), {
        ok: false,
        reason: 'out-of-bounds',
        error: 'OOB:18.42,-95',
      });
      assert.deepEqual(parseLngLatTuple([0.0001, 0.0001], opts), {
        ok: false,
        reason: 'null-island',
        error: 'NULL_ISLAND',
      });
      assert.deepEqual(parseLngLatTuple([0, 0], opts), {
        ok: false,
        reason: 'null-island',
        error: 'NULL_ISLAND',
      });
      // Boundary at 0.001 passes
      assert.deepEqual(parseLngLatTuple([0.001, 0.001], opts), {
        ok: true,
        coords: [0.001, 0.001],
      });
    });
  });
});
