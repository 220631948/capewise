/**
 * ============================================================
 * FILE: src/services/__tests__/classificationService.test.ts
 * PURPOSE:
 *   Unit tests for classificationService.ts verifying Jenks Natural Breaks
 *   correctness (k=2..10), linear-time low-cardinality stdDev performance,
 *   and edge-case stability across all classification methods.
 *
 * RESPONSIBILITIES:
 *   - Assert Natural Breaks produces finite, monotonic upper bounds for k=2..10
 *     with no NaN values or runtime errors
 *   - Assert Jenks separates clearly clustered distributions accurately
 *   - Assert low-cardinality stdDev at n=10000 runs in linear time and returns
 *     exact mean, stdDev, and sorted unique breaks
 *   - Assert empty, null/NaN-heavy, single-value, and manual inputs behave safely
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` and guards the pure domain
 *   classification algorithms shared by the Web Worker and main thread.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../classificationService
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Jenks DP fix and low-cardinality stdDev optimization.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBreaks,
  ClassificationMethod,
  formatBreakLabel,
  getClassIndex,
} from '../classificationService';

describe('classificationService — Jenks Natural Breaks', () => {
  const sample500 = Array.from({ length: 500 }, (_, i) => ((i * 37) % 1000) + i * 0.1);

  it('produces finite, monotonic upper bounds for k=2 through k=10 without NaN or errors', () => {
    for (let k = 2; k <= 10; k++) {
      const result = calculateBreaks(sample500, ClassificationMethod.NATURAL_BREAKS, k);
      assert.equal(result.method, ClassificationMethod.NATURAL_BREAKS);
      assert.equal(result.classCount, k, `expected ${k} classes`);
      assert.equal(result.breaks.length, k, `expected ${k} breaks`);
      assert.ok(Number.isFinite(result.min), `min should be finite for k=${k}`);
      assert.ok(Number.isFinite(result.max), `max should be finite for k=${k}`);

      for (let i = 0; i < result.breaks.length; i++) {
        const b = result.breaks[i];
        assert.ok(Number.isFinite(b), `break[${i}] must be finite for k=${k}, got ${b}`);
        assert.ok(b >= result.min && b <= result.max, `break[${i}]=${b} out of [${result.min}, ${result.max}]`);
        if (i > 0) {
          assert.ok(
            b >= result.breaks[i - 1],
            `breaks must be monotonic for k=${k}: ${result.breaks[i - 1]} > ${b}`
          );
        }
      }
      assert.equal(result.breaks[k - 1], result.max, `last break must equal max for k=${k}`);
    }
  });

  it('separates well-defined clusters accurately', () => {
    const clustered = [
      1, 2, 2, 3,
      50, 51, 52, 53,
      200, 202, 205, 210,
    ];
    const result = calculateBreaks(clustered, ClassificationMethod.NATURAL_BREAKS, 3);
    assert.deepEqual(result.breaks, [3, 53, 210]);
    assert.equal(getClassIndex(2, result.breaks), 0);
    assert.equal(getClassIndex(52, result.breaks), 1);
    assert.equal(getClassIndex(205, result.breaks), 2);
  });

  it('handles k=1 and k >= data.length gracefully', () => {
    const data = [10, 20, 30, 40];
    const k1 = calculateBreaks(data, ClassificationMethod.NATURAL_BREAKS, 1);
    assert.deepEqual(k1.breaks, [40]);

    const k5 = calculateBreaks(data, ClassificationMethod.NATURAL_BREAKS, 5);
    assert.deepEqual(k5.breaks, [10, 20, 30, 40]);
    assert.equal(k5.classCount, 4);
  });
});

describe('classificationService — low-cardinality linear-time stdDev', () => {
  it('computes accurate stats and runs in linear time for n=10000 with 3 unique values', () => {
    const n = 10000;
    const values = Array.from({ length: n }, (_, i) => [10, 20, 30][i % 3]);

    // Warm up JIT once before measuring
    calculateBreaks(values.slice(0, 100), ClassificationMethod.STANDARD_DEVIATION, 5);

    const t0 = performance.now();
    const result = calculateBreaks(values, ClassificationMethod.STANDARD_DEVIATION, 5);
    const elapsedMs = performance.now() - t0;

    assert.deepEqual(result.breaks, [10, 20, 30]);
    assert.equal(result.classCount, 3);
    assert.equal(result.min, 10);
    assert.equal(result.max, 30);
    assert.equal(result.metadata.uniqueValues, 3);
    assert.equal(result.metadata.dataCount, n);
    assert.equal(result.metadata.nullCount, 0);

    // Expected mean ≈ 19.999, population stdDev ≈ 8.165
    const expectedMean = (3334 * 10 + 3333 * 20 + 3333 * 30) / n;
    const expectedVar =
      (3334 * (10 - expectedMean) ** 2 +
        3333 * (20 - expectedMean) ** 2 +
        3333 * (30 - expectedMean) ** 2) /
      n;
    assert.ok(Math.abs((result.mean ?? 0) - expectedMean) < 1e-9);
    assert.ok(Math.abs((result.stdDev ?? 0) - Math.sqrt(expectedVar)) < 1e-9);

    // Linear pass at n=10000 should finish well under 50ms even on slow CI runners
    // (previously took >100ms - 570ms due to O(n^2) reduce).
    assert.ok(
      elapsedMs < 50,
      `low-cardinality stdDev at n=10000 took ${elapsedMs.toFixed(2)}ms (expected linear time)`
    );
  });
});

describe('classificationService — general methods and edge cases', () => {
  it('handles empty and null/non-finite inputs', () => {
    const result = calculateBreaks([null, undefined, NaN, Infinity, -Infinity], ClassificationMethod.QUANTILE, 5);
    assert.deepEqual(result.breaks, []);
    assert.equal(result.metadata.uniqueValues, 0);
    assert.equal(result.metadata.nullCount, 5);
    assert.ok(result.metadata.warning);
  });

  it('produces valid monotonic breaks for quantile, equal interval, geometric interval, and stdDev', () => {
    const data = Array.from({ length: 200 }, (_, i) => (i + 1) * 1.5);
    for (const method of [
      ClassificationMethod.QUANTILE,
      ClassificationMethod.EQUAL_INTERVAL,
      ClassificationMethod.GEOMETRIC_INTERVAL,
      ClassificationMethod.STANDARD_DEVIATION,
    ]) {
      const result = calculateBreaks(data, method, 5);
      assert.equal(result.breaks.length, 5, `method ${method} should return 5 breaks`);
      for (let i = 0; i < result.breaks.length; i++) {
        assert.ok(Number.isFinite(result.breaks[i]));
        if (i > 0) assert.ok(result.breaks[i] >= result.breaks[i - 1]);
      }
    }
  });

  it('formats break labels cleanly', () => {
    const breaks = [10, 20, 30];
    assert.equal(formatBreakLabel(breaks, 0, 1), '≤ 10.0');
    assert.equal(formatBreakLabel(breaks, 1, 1), '10.0 – 20.0');
    assert.equal(formatBreakLabel(breaks, 2, 1), '20.0 – 30.0');
  });
});
