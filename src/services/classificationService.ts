/**
 * ============================================================
 * FILE: src/services/classificationService.ts
 * PURPOSE:
 *   Data classification methods for thematic mapping. Implements
 *   standard classification algorithms used in GIS:
 *   - Natural Breaks (Jenks)
 *   - Quantile
 *   - Equal Interval
 *   - Geometric Interval
 *   - Standard Deviation
 *   - Manual / Custom Breaks
 *
 * RESPONSIBILITIES:
 *   - Calculate class breaks for numeric data arrays
 *   - Return breaks with metadata (method, count, min, max)
 *   - Validate input data and handle edge cases
 *   - Provide deterministic results (no random seeds)
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by GraduatedColoursRenderer,
 *   SymbologyPanel, and any quantitative choropleth workflow.
 *   Pure TypeScript, zero external dependencies.
 *
 * KEY ELEMENTS:
 *   - ClassificationMethod enum
 *   - ClassificationResult interface
 *   - calculateBreaks() — main entry point
 *   - Individual algorithm implementations
 *
 * DATA FLOW:
 *   Input: number[] (data values), method, classCount
 *   Output: ClassificationResult { breaks, method, count, min, max, metadata }
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Created for Phase 3 Cartography (Parts B.7-B.11)
 *   - 2026-12-26: Replaced quadratic Jenks DP with O(k * m log m) Divide-and-Conquer
 *     Fisher-Jenks over weighted unique value runs and eliminated O(n^2) low-cardinality
 *     stdDev and redundant Set/sort passes.
 *   - All algorithms deterministic (no Math.random)
 *   - 2026-12-26: Fixed jenksNaturalBreaks DP overwrite bug using flat typed
 *     arrays (Int32Array/Float64Array), replaced O(n^2) low-cardinality stdDev
 *     plus redundant Set/sort allocations with linear passes, and normalized
 *     classCount + base-row TypedArray.fill initialization for CodeQL safety.
 * ============================================================
 */

export enum ClassificationMethod {
  NATURAL_BREAKS = 'natural_breaks',      // Jenks
  QUANTILE = 'quantile',
  EQUAL_INTERVAL = 'equal_interval',
  GEOMETRIC_INTERVAL = 'geometric_interval',
  STANDARD_DEVIATION = 'standard_deviation',
  MANUAL = 'manual',
}

export interface ClassificationResult {
  method: ClassificationMethod;
  classCount: number;
  breaks: number[];           // Upper bounds of each class (length = classCount)
  min: number;
  max: number;
  mean?: number;
  stdDev?: number;
  metadata: {
    dataCount: number;
    uniqueValues: number;
    nullCount: number;
    warning?: string;
  };
}

export interface ManualBreaksOptions {
  breaks: number[];           // User-specified upper bounds (must be sorted)
}

// ------------------------------------------------------------
// Helper: normalize input data
// ------------------------------------------------------------
function prepareData(values: (number | null | undefined)[]): { clean: Float64Array; nullCount: number } {
  const len = values.length;
  const buf = new Float64Array(len);
  let count = 0;
  for (let i = 0; i < len; i++) {
    const v = values[i];
    if (typeof v === 'number' && Number.isFinite(v)) {
      buf[count++] = v;
    }
  }
  const clean = count === len ? buf : buf.subarray(0, count);
  clean.sort();
  const nullCount = len - count;
  return { clean, nullCount };
}

// ------------------------------------------------------------
// Helper: collapse sorted values into weighted unique runs
// ------------------------------------------------------------
function collapseSortedRuns(sortedData: Float64Array): {
  uniqueSorted: number[];
  runWeights: number[];
} {
  const n = sortedData.length;
  const uniqueSorted: number[] = [sortedData[0]];
  const runWeights: number[] = [1];
  let lastVal = sortedData[0];
  let lastIdx = 0;
  for (let i = 1; i < n; i++) {
    const v = sortedData[i];
    if (v === lastVal) {
      runWeights[lastIdx]++;
    } else {
      uniqueSorted.push(v);
      runWeights.push(1);
      lastVal = v;
      lastIdx++;
    }
  }
  return { uniqueSorted, runWeights };
}

// ------------------------------------------------------------
// Helper: linear O(n) mean and population standard deviation
// ------------------------------------------------------------
function computeMeanAndStdDev(data: ArrayLike<number>): { mean: number; stdDev: number } {
  const n = data.length;
  if (n === 0) return { mean: NaN, stdDev: NaN };
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += data[i];
  }
  const mean = sum / n;
  let sqDiffSum = 0;
  for (let i = 0; i < n; i++) {
    const diff = data[i] - mean;
    sqDiffSum += diff * diff;
  }
  return { mean, stdDev: Math.sqrt(sqDiffSum / n) };
}

// ------------------------------------------------------------
// Equal Interval
// ------------------------------------------------------------
function equalInterval(data: ArrayLike<number>, classCount: number): number[] {
  if (data.length === 0 || classCount <= 0) return [];
  const min = data[0];
  const max = data[data.length - 1];
  if (min === max) return Array(classCount).fill(max);
  const interval = (max - min) / classCount;
  return Array.from({ length: classCount }, (_, i) => min + interval * (i + 1));
}

// ------------------------------------------------------------
// Quantile
// ------------------------------------------------------------
function quantile(data: ArrayLike<number>, classCount: number): number[] {
  if (data.length === 0 || classCount <= 0) return [];
  if (classCount >= data.length) return Array.from(data);
  const breaks: number[] = [];
  for (let i = 1; i <= classCount; i++) {
    const idx = Math.min(Math.floor((i / classCount) * data.length), data.length - 1);
    breaks.push(data[idx]);
  }
  // Ensure monotonic (handle duplicates)
  for (let i = 1; i < breaks.length; i++) {
    if (breaks[i] < breaks[i - 1]) breaks[i] = breaks[i - 1];
  }
  return breaks;
}

// ------------------------------------------------------------
// Standard Deviation
// ------------------------------------------------------------
function standardDeviation(
  data: ArrayLike<number>,
  classCount: number,
  precomputed?: { mean: number; stdDev: number }
): number[] {
  if (data.length === 0 || classCount <= 0) return [];
  const { mean, stdDev } = precomputed ?? computeMeanAndStdDev(data);

  if (stdDev === 0) return Array(classCount).fill(data[0]);

  const half = Math.floor(classCount / 2);
  const isOdd = classCount % 2 === 1;
  const breaks: number[] = [];

  if (isOdd) {
    // Center class at mean ± 0.5σ
    for (let i = -half; i <= half; i++) {
      const bound = mean + (i + 0.5) * stdDev;
      breaks.push(bound);
    }
  } else {
    // Even: symmetric around mean
    for (let i = -half; i < half; i++) {
      const bound = mean + (i + 0.5) * stdDev;
      breaks.push(bound);
    }
  }
  return breaks;
}

// ------------------------------------------------------------
// Geometric Interval
// ------------------------------------------------------------
function geometricInterval(data: ArrayLike<number>, classCount: number): number[] {
  if (data.length === 0 || classCount <= 0) return [];
  const min = data[0];
  const max = data[data.length - 1];
  if (min <= 0 || max <= 0) {
    // Fall back to equal interval for non-positive data
    return equalInterval(data, classCount);
  }
  if (min === max) return Array(classCount).fill(max);

  const ratio = Math.pow(max / min, 1 / classCount);
  const breaks: number[] = [];
  let current = min;
  for (let i = 0; i < classCount; i++) {
    current *= ratio;
    breaks.push(Math.min(current, max));
  }
  return breaks;
}

// ------------------------------------------------------------
// Jenks Natural Breaks — Exact Divide-and-Conquer Fisher-Jenks
// O(k * m log m) over m unique sorted value runs
// ------------------------------------------------------------
function jenksNaturalBreaksFromRuns(
  uniqueSorted: number[],
  runWeights: number[],
  classCount: number
): number[] {
  const m = uniqueSorted.length;
  const k = Math.trunc(Number(classCount));
  if (m === 0 || !Number.isFinite(k) || k <= 0) return [];
  if (k >= m) return [...uniqueSorted];
  if (k === 1) return [uniqueSorted[m - 1]];

  // Shift values by the minimum for numerical stability in squared-sum prefix arrays.
  const offset = uniqueSorted[0];
  const prefixW = new Float64Array(m + 1);
  const prefixS1 = new Float64Array(m + 1);
  const prefixS2 = new Float64Array(m + 1);

  for (let i = 0; i < m; i++) {
    const w = runWeights[i];
    const x = uniqueSorted[i] - offset;
    const wx = w * x;
    prefixW[i + 1] = prefixW[i] + w;
    prefixS1[i + 1] = prefixS1[i] + wx;
    prefixS2[i + 1] = prefixS2[i] + wx * x;
  }

  let dpPrev = new Float64Array(m);
  let dpCurr = new Float64Array(m);
  // backtrack[(c - 1) * m + j] stores the ending run index p of class (c - 1)
  // when partitioning runs 0..j into c classes (for c in 2..k).
  const backtrack = new Int32Array(k * m);

  for (let j = 0; j < m; j++) {
    const w = prefixW[j + 1];
    const s1 = prefixS1[j + 1];
    const cost = prefixS2[j + 1] - (s1 * s1) / w;
    dpPrev[j] = cost > 0 ? cost : 0;
  }

  let rowOffset = 0;
  const solve = (jLow: number, jHigh: number, pLow: number, pHigh: number): void => {
    if (jLow > jHigh) return;
    const jMid = (jLow + jHigh) >> 1;
    const pEnd = pHigh < jMid - 1 ? pHigh : jMid - 1;
    const rW = prefixW[jMid + 1];
    const rS1 = prefixS1[jMid + 1];
    const rS2 = prefixS2[jMid + 1];

    let bestCost = Infinity;
    let bestP = pLow;

    for (let p = pLow; p <= pEnd; p++) {
      const idx = p + 1;
      const w = rW - prefixW[idx];
      const s1 = rS1 - prefixS1[idx];
      const segCost = rS2 - prefixS2[idx] - (s1 * s1) / w;
      const candidate = dpPrev[p] + (segCost > 0 ? segCost : 0);
      if (candidate < bestCost) {
        bestCost = candidate;
        bestP = p;
      }
    }

    dpCurr[jMid] = bestCost;
    backtrack[rowOffset + jMid] = bestP;

    if (jLow < jMid) {
      solve(jLow, jMid - 1, pLow, bestP);
    }
    if (jMid < jHigh) {
      solve(jMid + 1, jHigh, bestP, pHigh);
    }
  };

  for (let c = 2; c <= k; c++) {
    rowOffset = (c - 1) * m;
    solve(c - 1, m - 1, c - 2, m - 2);
    const tmp = dpPrev;
    dpPrev = dpCurr;
    dpCurr = tmp;
  }

  // Backtrack to obtain upper bounds of each class in ascending order.
  const breaks = new Array<number>(k);
  breaks[k - 1] = uniqueSorted[m - 1];
  let currEnd = m - 1;
  for (let c = k; c >= 2; c--) {
    const prevEnd = backtrack[(c - 1) * m + currEnd];
    breaks[c - 2] = uniqueSorted[prevEnd];
    currEnd = prevEnd;
  }

  return breaks;
}

// ------------------------------------------------------------
// Manual Breaks
// ------------------------------------------------------------
function manualBreaks(_data: ArrayLike<number>, options: ManualBreaksOptions): number[] {
  const { breaks } = options;
  if (!breaks || breaks.length === 0) return [];
  // Validate: must be sorted, within data range
  const sorted = [...breaks].sort((a, b) => a - b);
  return sorted;
}

// ------------------------------------------------------------
// Main Entry Point
// ------------------------------------------------------------

export function calculateBreaks(
  values: (number | null | undefined)[],
  method: ClassificationMethod,
  classCount: number = 5,
  options?: ManualBreaksOptions
): ClassificationResult {
  const { clean, nullCount } = prepareData(values);

  if (clean.length === 0) {
    return {
      method,
      classCount,
      breaks: [],
      min: NaN,
      max: NaN,
      metadata: {
        dataCount: values.length,
        uniqueValues: 0,
        nullCount,
        warning: 'No valid numeric data provided',
      },
    };
  }

  const { uniqueSorted, runWeights } = collapseSortedRuns(clean);
  const uniqueValues = uniqueSorted.length;

  if (uniqueValues <= classCount) {
    // Fewer unique values than classes — return unique values as breaks
    const { mean, stdDev } = computeMeanAndStdDev(clean);
    return {
      method,
      classCount: uniqueSorted.length,
      breaks: uniqueSorted,
      min: clean[0],
      max: clean[clean.length - 1],
      mean,
      stdDev,
      metadata: {
        dataCount: clean.length,
        uniqueValues,
        nullCount,
        warning: `Only ${uniqueSorted.length} unique values; fewer than requested ${classCount} classes`,
      },
    };
  }

  let breaks: number[];
  let mean: number | undefined;
  let stdDev: number | undefined;

  switch (method) {
    case ClassificationMethod.NATURAL_BREAKS:
      breaks = jenksNaturalBreaksFromRuns(uniqueSorted, runWeights, classCount);
      break;
    case ClassificationMethod.QUANTILE:
      breaks = quantile(clean, classCount);
      break;
    case ClassificationMethod.EQUAL_INTERVAL:
      breaks = equalInterval(clean, classCount);
      break;
    case ClassificationMethod.GEOMETRIC_INTERVAL:
      breaks = geometricInterval(clean, classCount);
      break;
    case ClassificationMethod.STANDARD_DEVIATION:
      {
        const stats = computeMeanAndStdDev(clean);
        mean = stats.mean;
        stdDev = stats.stdDev;
        breaks = standardDeviation(clean, classCount, stats);
      }
      break;
    case ClassificationMethod.MANUAL:
      if (!options?.breaks || options.breaks.length === 0) {
        return {
          method,
          classCount,
          breaks: [],
          min: clean[0],
          max: clean[clean.length - 1],
          mean,
          stdDev,
          metadata: {
            dataCount: clean.length,
            uniqueValues,
            nullCount,
            warning: 'Manual method requires breaks option',
          },
        };
      }
      breaks = manualBreaks(clean, options);
      break;
    default:
      breaks = equalInterval(clean, classCount);
  }

  // Ensure breaks are within data bounds and monotonic
  const min = clean[0];
  const max = clean[clean.length - 1];
  breaks = breaks.map(b => Math.min(Math.max(b, min), max));
  for (let i = 1; i < breaks.length; i++) {
    if (breaks[i] < breaks[i - 1]) breaks[i] = breaks[i - 1];
  }

  return {
    method,
    classCount: breaks.length,
    breaks,
    min,
    max,
    mean,
    stdDev,
    metadata: {
      dataCount: clean.length,
      uniqueValues,
      nullCount,
    },
  };
}

// ------------------------------------------------------------
// Utility: Get class index for a value
// ------------------------------------------------------------
export function getClassIndex(value: number, breaks: number[]): number {
  if (breaks.length === 0) return 0;
  for (let i = 0; i < breaks.length; i++) {
    if (value <= breaks[i]) return i;
  }
  return breaks.length - 1;
}

// ------------------------------------------------------------
// Utility: Format break label
// ------------------------------------------------------------
export function formatBreakLabel(breaks: number[], index: number, decimals = 2): string {
  if (index < 0 || index >= breaks.length) return '';
  const upper = breaks[index];
  const lower = index === 0 ? -Infinity : breaks[index - 1];
  if (!isFinite(lower)) return `≤ ${upper.toFixed(decimals)}`;
  return `${lower.toFixed(decimals)} – ${upper.toFixed(decimals)}`;
}

export default {
  calculateBreaks,
  getClassIndex,
  formatBreakLabel,
  ClassificationMethod,
};