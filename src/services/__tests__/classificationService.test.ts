/**
 * ============================================================
 * FILE: src/services/__tests__/classificationService.test.ts
 * PURPOSE:
 *   Unit tests for classificationService verifying exact Divide-and-Conquer
 *   Fisher-Jenks natural breaks against a brute-force reference, monotonic
 *   finite bounds across k=2..10, linear low-cardinality statistics, and
 *   preservation of all public classification methods and utilities.
 *
 * RESPONSIBILITIES:
 *   - Verify Fisher-Jenks exact optimality against brute-force SSE partitioning
 *   - Verify weighted duplicate runs preserve exact optimal breaks
 *   - Verify finite monotonic breaks for k=2 through k=10 without NaN/errors
 *   - Verify low-cardinality contract (breaks, mean, stdDev, metadata) in linear time
 *   - Verify quantile, equal interval, geometric interval, stdDev, manual,
 *     getClassIndex, and formatBreakLabel behavior
 *
 * ARCHITECTURE ROLE:
 *   Domain unit test suite guarding src/services/classificationService.ts
 *   shared by both the Web Worker and main thread.
 *
 * KEY ELEMENTS:
 *   - calculateBreaks, ClassificationMethod, getClassIndex, formatBreakLabel
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, @/services/classificationService
 *
 * DATA FLOW:
 *   Input: Synthetic and edge-case numeric arrays
 *   Output: Verified ClassificationResult objects and optimal SSE assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for O(k * n log n) Fisher-Jenks and linear stats optimization.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBreaks,
  ClassificationMethod,
  formatBreakLabel,
  getClassIndex,
} from '@/services/classificationService';

function segmentSse(sortedValues: number[], start: number, end: number): number {
  const count = end - start + 1;
  if (count <= 0) return 0;
  let sum = 0;
  for (let i = start; i <= end; i++) sum += sortedValues[i];
  const mean = sum / count;
  let sse = 0;
  for (let i = start; i <= end; i++) {
    const d = sortedValues[i] - mean;
    sse += d * d;
  }
  return sse;
}

/**
 * Exact brute-force reference for 1D k-means / Fisher-Jenks over sorted raw values.
 * Only splits between distinct values (guaranteed to contain an optimal partition).
 */
function bruteForceJenks(values: number[], k: number): { minSse: number; breaks: number[] } {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;

  // Candidate split indices: end index of each distinct value run (excluding last).
  const runEnds: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    if (sorted[i] !== sorted[i + 1]) {
      runEnds.push(i);
    }
  }

  let bestSse = Infinity;
  let bestSplits: number[] = [];

  const chosen: number[] = [];
  const search = (startPos: number, remaining: number) => {
    if (remaining === 0) {
      let total = 0;
      let prev = 0;
      for (const endIdx of chosen) {
        total += segmentSse(sorted, prev, endIdx);
        prev = endIdx + 1;
      }
      total += segmentSse(sorted, prev, n - 1);
      if (total < bestSse - 1e-12) {
        bestSse = total;
        bestSplits = [...chosen];
      }
      return;
    }

    for (let i = startPos; i <= runEnds.length - remaining; i++) {
      chosen.push(runEnds[i]);
      search(i + 1, remaining - 1);
      chosen.pop();
    }
  };

  search(0, k - 1);
  const breaks = [...bestSplits.map((idx) => sorted[idx]), sorted[n - 1]];
  return { minSse: bestSse, breaks };
}

function sseForBreaks(values: number[], breaks: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const groups: number[][] = Array.from({ length: breaks.length }, () => []);
  for (const v of sorted) {
    const cls = getClassIndex(v, breaks);
    groups[cls].push(v);
  }
  let total = 0;
  for (const g of groups) {
    if (g.length === 0) continue;
    const mean = g.reduce((a, b) => a + b, 0) / g.length;
    for (const v of g) {
      total += (v - mean) ** 2;
    }
  }
  return total;
}

describe('classificationService — Fisher-Jenks Natural Breaks', () => {
  it('matches exact brute-force optimal partitions on small datasets', () => {
    const datasets: Array<{ name: string; data: number[]; ks: number[] }> = [
      {
        name: 'three clear clusters',
        data: [1, 2, 3, 10, 11, 12, 50, 51, 52],
        ks: [2, 3, 4],
      },
      {
        name: 'skewed exponential values',
        data: [1, 2, 4, 8, 16, 32, 64, 128, 256, 512],
        ks: [2, 3, 4, 5],
      },
      {
        name: 'negative and positive values',
        data: [-100, -95, -10, -8, 0, 5, 100, 105, 110],
        ks: [2, 3, 4],
      },
      {
        name: 'large constant offset (numerical stability)',
        data: [1, 2, 3, 20, 21, 22, 90, 91, 95].map((v) => 1e9 + v),
        ks: [2, 3, 4],
      },
      {
        name: 'weighted duplicate runs',
        data: [1, 1, 1, 1, 1, 2, 10, 10, 10, 11, 50, 50, 50, 50, 100],
        ks: [2, 3, 4],
      },
    ];

    for (const { name, data, ks } of datasets) {
      for (const k of ks) {
        const ref = bruteForceJenks(data, k);
        const result = calculateBreaks(data, ClassificationMethod.NATURAL_BREAKS, k);

        assert.strictEqual(result.breaks.length, k, `${name} k=${k}: expected ${k} breaks`);
        assert.strictEqual(result.classCount, k);

        const actualSse = sseForBreaks(data, result.breaks);
        assert.ok(
          Math.abs(actualSse - ref.minSse) <= 1e-6 * Math.max(1, ref.minSse),
          `${name} k=${k}: SSE ${actualSse} did not match brute-force optimal ${ref.minSse} (actual=${result.breaks}, ref=${ref.breaks})`
        );
        assert.deepStrictEqual(result.breaks, ref.breaks, `${name} k=${k}: breaks mismatch`);
      }
    }
  });

  it('produces finite, strictly monotonic upper bounds for k=2 through k=10 without errors', () => {
    const data: number[] = [];
    let x = 123456789;
    for (let i = 0; i < 500; i++) {
      x = (1103515245 * x + 12345) & 0x7fffffff;
      data.push((x / 0x7fffffff) * 10000);
    }

    for (let k = 2; k <= 10; k++) {
      const result = calculateBreaks(data, ClassificationMethod.NATURAL_BREAKS, k);
      assert.strictEqual(result.breaks.length, k, `k=${k}: expected ${k} breaks`);
      assert.strictEqual(result.classCount, k);
      assert.ok(
        result.breaks.every((b) => Number.isFinite(b)),
        `k=${k}: all breaks must be finite`
      );
      for (let i = 1; i < result.breaks.length; i++) {
        assert.ok(
          result.breaks[i] > result.breaks[i - 1],
          `k=${k}: breaks must be strictly increasing at index ${i}`
        );
      }
      assert.strictEqual(result.breaks[k - 1], result.max, `k=${k}: final break must equal max`);
      assert.ok(result.breaks[0] >= result.min, `k=${k}: first break must be >= min`);
    }
  });

  it('separates well-defined clusters accurately and handles k=1 and k >= data.length', () => {
    const clustered = [1, 2, 2, 3, 50, 51, 52, 53, 200, 202, 205, 210];
    const result = calculateBreaks(clustered, ClassificationMethod.NATURAL_BREAKS, 3);
    assert.deepStrictEqual(result.breaks, [3, 53, 210]);
    assert.strictEqual(getClassIndex(2, result.breaks), 0);
    assert.strictEqual(getClassIndex(52, result.breaks), 1);
    assert.strictEqual(getClassIndex(205, result.breaks), 2);

    const small = [10, 20, 30, 40];
    const k1 = calculateBreaks(small, ClassificationMethod.NATURAL_BREAKS, 1);
    assert.deepStrictEqual(k1.breaks, [40]);

    const k5 = calculateBreaks(small, ClassificationMethod.NATURAL_BREAKS, 5);
    assert.deepStrictEqual(k5.breaks, [10, 20, 30, 40]);
    assert.strictEqual(k5.classCount, 4);
  });

  it('is completely deterministic across repeated calls', () => {
    const data = [12, 4, 99, 100, 102, 5, 7, 45, 48, 50, 200, 205];
    const first = calculateBreaks(data, ClassificationMethod.NATURAL_BREAKS, 4);
    const second = calculateBreaks(data, ClassificationMethod.NATURAL_BREAKS, 4);
    assert.deepStrictEqual(first, second);
  });
});

describe('classificationService — low-cardinality and linear statistics', () => {
  it('returns identical low-cardinality breaks, mean, stdDev, and metadata in linear time', () => {
    const vals = [10, 20, 30, 40];
    const data: (number | null | undefined)[] = Array.from({ length: 10000 }, (_, i) => vals[i % 4]);
    data.push(null, undefined, NaN, Infinity);

    const result = calculateBreaks(data, ClassificationMethod.NATURAL_BREAKS, 5);

    assert.strictEqual(result.method, ClassificationMethod.NATURAL_BREAKS);
    assert.strictEqual(result.classCount, 4);
    assert.deepStrictEqual(result.breaks, [10, 20, 30, 40]);
    assert.strictEqual(result.min, 10);
    assert.strictEqual(result.max, 40);
    assert.strictEqual(result.mean, 25);
    assert.ok(Math.abs((result.stdDev ?? 0) - Math.sqrt(125)) < 1e-12);
    assert.deepStrictEqual(result.metadata, {
      dataCount: 10000,
      uniqueValues: 4,
      nullCount: 4,
      warning: 'Only 4 unique values; fewer than requested 5 classes',
    });
  });

  it('computes accurate stats and runs in linear time for n=10000 with 3 unique values', () => {
    const n = 10000;
    const values = Array.from({ length: n }, (_, i) => [10, 20, 30][i % 3]);

    // Warm up JIT once before measuring
    calculateBreaks(values.slice(0, 100), ClassificationMethod.STANDARD_DEVIATION, 5);

    const t0 = performance.now();
    const result = calculateBreaks(values, ClassificationMethod.STANDARD_DEVIATION, 5);
    const elapsedMs = performance.now() - t0;

    assert.deepStrictEqual(result.breaks, [10, 20, 30]);
    assert.strictEqual(result.classCount, 3);
    assert.strictEqual(result.min, 10);
    assert.strictEqual(result.max, 30);
    assert.strictEqual(result.metadata.uniqueValues, 3);
    assert.strictEqual(result.metadata.dataCount, n);
    assert.strictEqual(result.metadata.nullCount, 0);

    const expectedMean = (3334 * 10 + 3333 * 20 + 3333 * 30) / n;
    const expectedVar =
      (3334 * (10 - expectedMean) ** 2 +
        3333 * (20 - expectedMean) ** 2 +
        3333 * (30 - expectedMean) ** 2) /
      n;
    assert.ok(Math.abs((result.mean ?? 0) - expectedMean) < 1e-9);
    assert.ok(Math.abs((result.stdDev ?? 0) - Math.sqrt(expectedVar)) < 1e-9);
    assert.ok(
      elapsedMs < 50,
      `low-cardinality stdDev at n=10000 took ${elapsedMs.toFixed(2)}ms (expected linear time)`
    );
  });

  it('handles empty or all-null data cleanly', () => {
    const result = calculateBreaks([null, undefined, NaN, Infinity], ClassificationMethod.NATURAL_BREAKS, 5);
    assert.deepStrictEqual(result.breaks, []);
    assert.ok(Number.isNaN(result.min));
    assert.ok(Number.isNaN(result.max));
    assert.strictEqual(result.metadata.dataCount, 4);
    assert.strictEqual(result.metadata.uniqueValues, 0);
    assert.strictEqual(result.metadata.nullCount, 4);
    assert.strictEqual(result.metadata.warning, 'No valid numeric data provided');
  });
});

describe('classificationService — other methods and utilities', () => {
  const sample = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

  it('supports equal interval, quantile, geometric interval, standard deviation, and manual', () => {
    const eq = calculateBreaks(sample, ClassificationMethod.EQUAL_INTERVAL, 3);
    assert.strictEqual(eq.breaks.length, 3);
    assert.deepStrictEqual(eq.breaks, [40, 70, 100]);

    const q = calculateBreaks(sample, ClassificationMethod.QUANTILE, 4);
    assert.strictEqual(q.breaks.length, 4);
    assert.strictEqual(q.breaks[3], 100);

    const geo = calculateBreaks(sample, ClassificationMethod.GEOMETRIC_INTERVAL, 3);
    assert.strictEqual(geo.breaks.length, 3);
    assert.ok(geo.breaks[0] < geo.breaks[1] && geo.breaks[1] < geo.breaks[2]);

    const sd = calculateBreaks(sample, ClassificationMethod.STANDARD_DEVIATION, 4);
    assert.strictEqual(sd.breaks.length, 4);
    assert.strictEqual(sd.mean, 55);
    assert.ok((sd.stdDev ?? 0) > 0);

    const man = calculateBreaks(sample, ClassificationMethod.MANUAL, 3, { breaks: [80, 25, 100] });
    assert.deepStrictEqual(man.breaks, [25, 80, 100]);
  });

  it('computes getClassIndex and formatBreakLabel accurately', () => {
    const breaks = [10, 25, 50];
    assert.strictEqual(getClassIndex(5, breaks), 0);
    assert.strictEqual(getClassIndex(10, breaks), 0);
    assert.strictEqual(getClassIndex(11, breaks), 1);
    assert.strictEqual(getClassIndex(50, breaks), 2);
    assert.strictEqual(getClassIndex(99, breaks), 2);

    assert.strictEqual(formatBreakLabel(breaks, 0, 1), '≤ 10.0');
    assert.strictEqual(formatBreakLabel(breaks, 1, 1), '10.0 – 25.0');
    assert.strictEqual(formatBreakLabel(breaks, 2, 1), '25.0 – 50.0');
    assert.strictEqual(formatBreakLabel(breaks, -1, 1), '');
  });
});
