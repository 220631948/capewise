/**
 * ============================================================
 * FILE: src/server/http/parseContextCoordinates.test.ts
 * PURPOSE:
 *   Unit test suite for src/server/http/parseContextCoordinates.ts covering
 *   parseQueryLngLat and parseBodyCoordinateTuple across valid coordinates,
 *   malformed shapes, non-finite inputs, empty strings, WGS84 boundaries,
 *   and Null-Island 1e-3 tolerance edges.
 *
 * RESPONSIBILITIES:
 *   - Verify parseQueryLngLat preserves parseFloat coercion and custom messages.
 *   - Verify parseBodyCoordinateTuple preserves Number(...) coercion, tuple
 *     validation, finite/Null-Island/bounds ordering, and default/custom messages.
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test unit suite runnable via `npx tsx --test`.
 *
 * KEY ELEMENTS:
 *   - parseQueryLngLat test group
 *   - parseBodyCoordinateTuple test group
 *
 * DEPENDENCIES:
 *   - node:test (describe, test)
 *   - node:assert/strict
 *   - ./parseContextCoordinates.ts
 *
 * DATA FLOW:
 *   Input: Synthetic query objects and body coordinate payloads.
 *   Output: Discriminated union assertions.
 *
 * CHANGE NOTES:
 *   - Pins empty-string coercion difference between parseFloat (GET) and
 *     Number(...) (POST) to prevent HTTP 400 contract drift.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network, no filesystem).
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBodyCoordinateTuple,
  parseQueryLngLat,
  type ParseQueryLngLatMessages,
} from './parseContextCoordinates.ts';

const QUERY_MESSAGES: ParseQueryLngLatMessages = {
  invalidBounds: 'Missing or invalid geographic lat/lon parameters',
  nullIsland: 'SpatialThresholdFailure: Null-Island coordinates rejected',
};

describe('parseQueryLngLat', () => {
  test('accepts valid Cape Town coordinates and WGS84 boundary extremes', () => {
    assert.deepEqual(parseQueryLngLat({ lat: '-33.9249', lon: '18.4241' }, QUERY_MESSAGES), {
      ok: true,
      lon: 18.4241,
      lat: -33.9249,
    });
    assert.deepEqual(parseQueryLngLat({ lat: '-90', lon: '-180' }, QUERY_MESSAGES), {
      ok: true,
      lon: -180,
      lat: -90,
    });
    assert.deepEqual(parseQueryLngLat({ lat: '90', lon: '180' }, QUERY_MESSAGES), {
      ok: true,
      lon: 180,
      lat: 90,
    });
  });

  test('rejects missing, empty-string, and non-finite inputs via parseFloat', () => {
    const invalidInputs = [
      undefined,
      null,
      {},
      { lat: '', lon: '' },
      { lat: '', lon: '18.42' },
      { lat: '-33.92', lon: '' },
      { lat: 'abc', lon: '18.42' },
      { lat: '-33.92', lon: 'def' },
      { lat: 'NaN', lon: '18.42' },
      { lat: 'Infinity', lon: '18.42' },
      { lat: '-33.92', lon: '-Infinity' },
    ];

    for (const input of invalidInputs) {
      assert.deepEqual(parseQueryLngLat(input, QUERY_MESSAGES), {
        ok: false,
        error: QUERY_MESSAGES.invalidBounds,
      });
    }
  });

  test('rejects out-of-bounds WGS84 coordinates', () => {
    const outOfBounds = [
      { lat: '90.0001', lon: '18.42' },
      { lat: '-90.0001', lon: '18.42' },
      { lat: '-33.92', lon: '180.0001' },
      { lat: '-33.92', lon: '-180.0001' },
    ];

    for (const input of outOfBounds) {
      assert.deepEqual(parseQueryLngLat(input, QUERY_MESSAGES), {
        ok: false,
        error: QUERY_MESSAGES.invalidBounds,
      });
    }
  });

  test('enforces the 0.001 Null-Island boundary strictly', () => {
    // Inside |lon| < 0.001 && |lat| < 0.001 -> rejected
    assert.deepEqual(parseQueryLngLat({ lat: '0', lon: '0' }, QUERY_MESSAGES), {
      ok: false,
      error: QUERY_MESSAGES.nullIsland,
    });
    assert.deepEqual(parseQueryLngLat({ lat: '0.0009', lon: '-0.0009' }, QUERY_MESSAGES), {
      ok: false,
      error: QUERY_MESSAGES.nullIsland,
    });

    // At or outside 0.001 -> accepted
    assert.deepEqual(parseQueryLngLat({ lat: '0.001', lon: '0.001' }, QUERY_MESSAGES), {
      ok: true,
      lon: 0.001,
      lat: 0.001,
    });
    assert.deepEqual(parseQueryLngLat({ lat: '-33.92', lon: '0' }, QUERY_MESSAGES), {
      ok: true,
      lon: 0,
      lat: -33.92,
    });
    assert.deepEqual(parseQueryLngLat({ lat: '0', lon: '0.001' }, QUERY_MESSAGES), {
      ok: true,
      lon: 0.001,
      lat: 0,
    });
  });

  test('returns caller-configured custom error messages verbatim', () => {
    const customMessages: ParseQueryLngLatMessages = {
      invalidBounds: 'SpatialBoundaryFailure: custom bounds error',
      nullIsland: 'SpatialThresholdFailure: custom null island error',
    };

    assert.deepEqual(parseQueryLngLat({ lat: '95', lon: '18' }, customMessages), {
      ok: false,
      error: customMessages.invalidBounds,
    });
    assert.deepEqual(parseQueryLngLat({ lat: '0', lon: '0' }, customMessages), {
      ok: false,
      error: customMessages.nullIsland,
    });
  });
});

describe('parseBodyCoordinateTuple', () => {
  test('accepts valid numeric and numeric-string [lon, lat] tuples', () => {
    assert.deepEqual(parseBodyCoordinateTuple([18.4241, -33.9249]), {
      ok: true,
      lon: 18.4241,
      lat: -33.9249,
    });
    assert.deepEqual(parseBodyCoordinateTuple(['18.4241', '-33.9249']), {
      ok: true,
      lon: 18.4241,
      lat: -33.9249,
    });
    assert.deepEqual(parseBodyCoordinateTuple([-180, -90]), {
      ok: true,
      lon: -180,
      lat: -90,
    });
    assert.deepEqual(parseBodyCoordinateTuple([180, 90]), {
      ok: true,
      lon: 180,
      lat: 90,
    });
  });

  test('rejects non-array bodies and wrong-length arrays', () => {
    const malformed = [
      undefined,
      null,
      '18.42,-33.92',
      123,
      { lon: 18.42, lat: -33.92 },
      [],
      [18.42],
      [18.42, -33.92, 0],
    ];

    for (const input of malformed) {
      assert.deepEqual(parseBodyCoordinateTuple(input), {
        ok: false,
        error: 'Invalid coordinates. Expected [longitude, latitude] array in EPSG:4326 format.',
      });
    }
  });

  test('rejects non-finite inputs', () => {
    const nonFinite = [
      ['abc', 'def'],
      [NaN, -33.92],
      [18.42, NaN],
      [Infinity, -33.92],
      [18.42, -Infinity],
      [undefined, -33.92],
    ];

    for (const input of nonFinite) {
      assert.deepEqual(parseBodyCoordinateTuple(input), {
        ok: false,
        error: 'SpatialBoundaryFailure: Coordinates must be valid finite numbers.',
      });
    }
  });

  test('preserves Number(...) coercion for empty strings', () => {
    // Number('') === 0, so ['', ''] coerces to [0, 0] and triggers Null-Island rejection
    assert.deepEqual(parseBodyCoordinateTuple(['', '']), {
      ok: false,
      error: 'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
    });
    // ['', '-33.92'] coerces to [0, -33.92], which is outside Null Island and valid
    assert.deepEqual(parseBodyCoordinateTuple(['', '-33.92']), {
      ok: true,
      lon: 0,
      lat: -33.92,
    });
  });

  test('rejects out-of-bounds WGS84 coordinates with interpolated values', () => {
    assert.deepEqual(parseBodyCoordinateTuple([200, -33.92]), {
      ok: false,
      error: 'SpatialBoundaryFailure: Coordinates [200, -33.92] exceed valid geographic bounds.',
    });
    assert.deepEqual(parseBodyCoordinateTuple([-180.1, -33.92]), {
      ok: false,
      error: 'SpatialBoundaryFailure: Coordinates [-180.1, -33.92] exceed valid geographic bounds.',
    });
    assert.deepEqual(parseBodyCoordinateTuple([18.42, 91]), {
      ok: false,
      error: 'SpatialBoundaryFailure: Coordinates [18.42, 91] exceed valid geographic bounds.',
    });
    assert.deepEqual(parseBodyCoordinateTuple([18.42, -91]), {
      ok: false,
      error: 'SpatialBoundaryFailure: Coordinates [18.42, -91] exceed valid geographic bounds.',
    });
  });

  test('enforces the 0.001 Null-Island boundary strictly', () => {
    assert.deepEqual(parseBodyCoordinateTuple([0, 0]), {
      ok: false,
      error: 'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
    });
    assert.deepEqual(parseBodyCoordinateTuple([0.0001, 0.0001]), {
      ok: false,
      error: 'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
    });
    assert.deepEqual(parseBodyCoordinateTuple([-0.0009, 0.0009]), {
      ok: false,
      error: 'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
    });

    assert.deepEqual(parseBodyCoordinateTuple([0.001, 0.001]), {
      ok: true,
      lon: 0.001,
      lat: 0.001,
    });
    assert.deepEqual(parseBodyCoordinateTuple([0, 0.001]), {
      ok: true,
      lon: 0,
      lat: 0.001,
    });
  });

  test('supports optional custom message overrides', () => {
    const custom = {
      invalidTuple: 'CUSTOM_TUPLE',
      nonFinite: 'CUSTOM_NON_FINITE',
      nullIsland: 'CUSTOM_NULL_ISLAND',
      outOfBounds: (lon: number, lat: number) => `CUSTOM_OOB:${lon},${lat}`,
    };

    assert.deepEqual(parseBodyCoordinateTuple('bad', custom), {
      ok: false,
      error: 'CUSTOM_TUPLE',
    });
    assert.deepEqual(parseBodyCoordinateTuple([NaN, 0], custom), {
      ok: false,
      error: 'CUSTOM_NON_FINITE',
    });
    assert.deepEqual(parseBodyCoordinateTuple([0, 0], custom), {
      ok: false,
      error: 'CUSTOM_NULL_ISLAND',
    });
    assert.deepEqual(parseBodyCoordinateTuple([181, 0], custom), {
      ok: false,
      error: 'CUSTOM_OOB:181,0',
    });
  });
});
