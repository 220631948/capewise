/**
 * ============================================================
 * FILE: src/services/__tests__/spatialAnalysisBus.buffer.test.ts
 * PURPOSE:
 *   Unit and regression tests for spatial buffer step bounds in
 *   `validateBufferSteps` and `getBufferPolygon` (CWE-400 defense-in-depth).
 *
 * RESPONSIBILITIES:
 *   - Verify `validateBufferSteps` defaults `undefined` to 64, accepts
 *     integers in [4, 256], and rejects non-integers, non-numbers, `< 4`,
 *     and `> 256` with structured error codes (`INVALID_STEPS`, `STEPS_TOO_LARGE`).
 *   - Verify `getBufferPolygon` succeeds for default (64), minimum (4),
 *     and maximum (256) steps and throws descriptive errors for invalid
 *     or oversized step counts (`0`, `-1`, `1.5`, `NaN`, `Infinity`, `null`,
 *     `true`, `"64"`, `257`, `5000`).
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite auto-discovered by `npm run test:discover` (`tsx --test`).
 *
 * KEY ELEMENTS:
 *   - `validateBufferSteps` boundary & type-rejection tests
 *   - `getBufferPolygon` valid boundary & invalid throw tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../spatialAnalysisBus
 *
 * DATA FLOW:
 *   Input: Fixed Cape Town EPSG:4326 [lng, lat] center and step edge cases.
 *   Output: Node test runner pass/fail assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to prevent CWE-400 unbounded vertex generation in getBufferPolygon.
 *
 * AI AGENT NOTES:
 *   - Keep modular imports only; never import @turf/turf barrel.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_BUFFER_STEPS,
  MAX_BUFFER_STEPS,
  MIN_BUFFER_STEPS,
  getBufferPolygon,
  validateBufferSteps,
} from '../spatialAnalysisBus';

const CAPE_TOWN_CENTER: [number, number] = [18.4241, -33.9249];

describe('validateBufferSteps', () => {
  it('defaults undefined to DEFAULT_BUFFER_STEPS (64)', () => {
    assert.deepEqual(validateBufferSteps(undefined), {
      valid: true,
      steps: DEFAULT_BUFFER_STEPS,
    });
    assert.equal(DEFAULT_BUFFER_STEPS, 64);
    assert.equal(MIN_BUFFER_STEPS, 4);
    assert.equal(MAX_BUFFER_STEPS, 256);
  });

  it('accepts minimum (4), default (64), and maximum (256) integers', () => {
    for (const steps of [MIN_BUFFER_STEPS, DEFAULT_BUFFER_STEPS, MAX_BUFFER_STEPS]) {
      assert.deepEqual(validateBufferSteps(steps), { valid: true, steps });
    }
  });

  it('rejects values below MIN_BUFFER_STEPS with INVALID_STEPS', () => {
    for (const steps of [0, -1, -100, 1, 2, 3]) {
      const result = validateBufferSteps(steps);
      assert.equal(result.valid, false, `expected steps=${steps} to fail`);
      if (!result.valid) {
        assert.equal(result.code, 'INVALID_STEPS');
      }
    }
  });

  it('rejects non-integers, non-finite numbers, and non-number types with INVALID_STEPS', () => {
    const invalidInputs: unknown[] = [
      null,
      true,
      false,
      '64',
      '',
      {},
      [],
      NaN,
      Infinity,
      -Infinity,
      1.5,
      64.25,
    ];
    for (const input of invalidInputs) {
      const result = validateBufferSteps(input);
      assert.equal(result.valid, false, `expected steps=${String(input)} to fail`);
      if (!result.valid) {
        assert.equal(result.code, 'INVALID_STEPS');
      }
    }
  });

  it('rejects values above MAX_BUFFER_STEPS with STEPS_TOO_LARGE', () => {
    for (const steps of [257, 500, 5000, 1_000_000]) {
      const result = validateBufferSteps(steps);
      assert.equal(result.valid, false, `expected steps=${steps} to fail`);
      if (!result.valid) {
        assert.equal(result.code, 'STEPS_TOO_LARGE');
      }
    }
  });
});

describe('getBufferPolygon step bounds', () => {
  it('succeeds with omitted opts (default 64 steps) and produces 257 ring vertices', () => {
    const poly = getBufferPolygon(CAPE_TOWN_CENTER, 500);
    assert.ok(poly, 'expected polygon feature');
    assert.equal(poly.geometry.type, 'Polygon');
    assert.equal(poly.geometry.coordinates[0].length, 64 * 4 + 1);
  });

  it('succeeds at minimum (4) and maximum (256) step boundaries', () => {
    const minPoly = getBufferPolygon(CAPE_TOWN_CENTER, 500, { steps: MIN_BUFFER_STEPS });
    assert.ok(minPoly, 'expected polygon at minimum steps');
    assert.equal(minPoly.geometry.coordinates[0].length, MIN_BUFFER_STEPS * 4 + 1);

    const maxPoly = getBufferPolygon(CAPE_TOWN_CENTER, 500, { steps: MAX_BUFFER_STEPS });
    assert.ok(maxPoly, 'expected polygon at maximum steps');
    assert.equal(maxPoly.geometry.coordinates[0].length, MAX_BUFFER_STEPS * 4 + 1);
  });

  it('throws on invalid or oversized step values', () => {
    const badSteps: unknown[] = [
      0,
      -1,
      3,
      1.5,
      NaN,
      Infinity,
      -Infinity,
      null,
      true,
      '64',
      257,
      5000,
    ];
    for (const steps of badSteps) {
      assert.throws(
        () => getBufferPolygon(CAPE_TOWN_CENTER, 500, { steps: steps as number }),
        /\[Buffer\] steps .* invalid/,
        `expected getBufferPolygon to throw for steps=${String(steps)}`
      );
    }
  });
});
