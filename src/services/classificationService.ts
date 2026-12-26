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
 *   - Jenks implementation adapted from https://github.com/simogeo/geostats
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
  const buf = new Float64Array(values.length);
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (typeof v === 'number' && Number.isFinite(v)) {
      buf[count++] = v;
    }
  }
  const clean = buf.subarray(0, count);
  clean.sort();
  const nullCount = values.length - count;
  return { clean, nullCount };
}

// ------------------------------------------------------------
// Equal Interval
// ------------------------------------------------------------
function equalInterval(data: Float64Array, classCount: number): number[] {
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
function quantile(data: Float64Array, classCount: number): number[] {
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
// Helper: linear mean and population standard deviation
// ------------------------------------------------------------
function computeMeanAndStdDev(data: Float64Array): { mean: number; stdDev: number } {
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
// Standard Deviation
// ------------------------------------------------------------
function standardDeviation(
  data: Float64Array,
  classCount: number,
  stats?: { mean: number; stdDev: number }
): number[] {
  if (data.length === 0 || classCount <= 0) return [];
  const { mean, stdDev } = stats ?? computeMeanAndStdDev(data);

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
function geometricInterval(data: Float64Array, classCount: number): number[] {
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
// Jenks Natural Breaks
// ------------------------------------------------------------
function jenksNaturalBreaks(data: Float64Array, classCount: number): number[] {
  const k = Math.trunc(Number(classCount));
  if (data.length === 0 || !Number.isFinite(k) || k <= 0) return [];
  if (k >= data.length) return Array.from(data);
  if (k === 1) return [data[data.length - 1]];

  const n = data.length;
  const stride = k + 1;

  // Flat typed-array DP tables (1-based indexing: rows 1..n, cols 1..k)
  const lowerClassLimits = new Int32Array((n + 1) * stride);
  const varianceCombinations = new Float64Array((n + 1) * stride);

  // Initialize base row (l = 1) and fill rows l = 2..n with Infinity
  lowerClassLimits.fill(1, stride + 1, stride + k + 1);
  varianceCombinations.fill(0, stride + 1, stride + k + 1);
  for (let l = 2; l <= n; l++) {
    const rowOffset = l * stride;
    for (let j = 1; j <= k; j++) {
      varianceCombinations[rowOffset + j] = Infinity;
    }
  }

  for (let l = 2; l <= n; l++) {
    let sum = 0.0;
    let sumSquares = 0.0;
    let w = 0.0;
    let variance = 0.0;
    const rowOffset = l * stride;

    for (let m = 1; m <= l; m++) {
      const lowerClassLimit = l - m + 1;
      const val = data[lowerClassLimit - 1];

      w += 1;
      sum += val;
      sumSquares += val * val;
      variance = sumSquares - (sum * sum) / w;
      if (variance < 0) variance = 0;

      const i4 = lowerClassLimit - 1;
      if (i4 !== 0) {
        const prevRowOffset = i4 * stride;
        const maxJ = Math.min(k, i4 + 1);
        for (let j = 2; j <= maxJ; j++) {
          const candidate = variance + varianceCombinations[prevRowOffset + (j - 1)];
          const cellIdx = rowOffset + j;
          if (lowerClassLimits[cellIdx] === 0 || candidate < varianceCombinations[cellIdx]) {
            lowerClassLimits[cellIdx] = lowerClassLimit;
            varianceCombinations[cellIdx] = candidate;
          }
        }
      }
    }

    // Single-class (j = 1) base case for prefix 1..l
    lowerClassLimits[rowOffset + 1] = 1;
    varianceCombinations[rowOffset + 1] = variance;
  }

  // Backtrack to find class upper bounds
  const breaks = new Array<number>(k);
  breaks[k - 1] = data[n - 1];
  let kIdx = n;
  for (let countNum = k; countNum >= 2; countNum--) {
    const id = lowerClassLimits[kIdx * stride + countNum];
    const breakIdx = Math.max(0, Math.min(id - 2, n - 1));
    breaks[countNum - 2] = data[breakIdx];
    kIdx = Math.max(1, id - 1);
  }

  return breaks;
}

// ------------------------------------------------------------
// Manual Breaks
// ------------------------------------------------------------
function manualBreaks(_data: Float64Array, options: ManualBreaksOptions): number[] {
  const { breaks } = options;
  if (!breaks || breaks.length === 0) return [];
  // Validate: must be sorted, within data range
  const sorted = [...breaks].sort((a, b) => a - b);
  if (sorted.some((v, i) => i > 0 && sorted[i] < sorted[i - 1])) {
    // Not sorted — we'll sort it
  }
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

  // Count unique values in a single linear pass over already-sorted `clean`.
  let uniqueValues = 1;
  for (let i = 1; i < clean.length; i++) {
    if (clean[i] !== clean[i - 1]) {
      uniqueValues++;
    }
  }

  if (uniqueValues <= classCount) {
    // Fewer unique values than classes — return unique values as breaks
    const uniqueSorted: number[] = [clean[0]];
    for (let i = 1; i < clean.length; i++) {
      if (clean[i] !== clean[i - 1]) {
        uniqueSorted.push(clean[i]);
      }
    }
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
      breaks = jenksNaturalBreaks(clean, classCount);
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