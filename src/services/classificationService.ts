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
 * ============================================================
 */

export enum ClassificationMethod {
  NATURAL_BREAKS = 'natural_breaks', // Jenks
  QUANTILE = 'quantile',
  EQUAL_INTERVAL = 'equal_interval',
  GEOMETRIC_INTERVAL = 'geometric_interval',
  STANDARD_DEVIATION = 'standard_deviation',
  MANUAL = 'manual',
}

export interface ClassificationResult {
  method: ClassificationMethod;
  classCount: number;
  breaks: number[]; // Upper bounds of each class (length = classCount)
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
  breaks: number[]; // User-specified upper bounds (must be sorted)
}

// ------------------------------------------------------------
// Helper: normalize input data
// ------------------------------------------------------------
function prepareData(values: (number | null | undefined)[]): {
  clean: number[];
  nullCount: number;
} {
  const clean = values
    .filter((v): v is number => typeof v === 'number' && isFinite(v))
    .sort((a, b) => a - b);
  const nullCount = values.length - clean.length;
  return { clean, nullCount };
}

// ------------------------------------------------------------
// Equal Interval
// ------------------------------------------------------------
function equalInterval(data: number[], classCount: number): number[] {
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
function quantile(data: number[], classCount: number): number[] {
  if (data.length === 0 || classCount <= 0) return [];
  if (classCount >= data.length) return [...data];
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
function standardDeviation(data: number[], classCount: number): number[] {
  if (data.length === 0 || classCount <= 0) return [];
  const n = data.length;
  const mean = data.reduce((a, b) => a + b, 0) / n;
  const variance = data.reduce((sum, v) => sum + (v - mean) ** 2, 0) / n;
  const stdDev = Math.sqrt(variance);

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
function geometricInterval(data: number[], classCount: number): number[] {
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
function jenksNaturalBreaks(data: number[], classCount: number): number[] {
  if (data.length === 0 || classCount <= 0) return [];
  if (classCount >= data.length) return [...data].sort((a, b) => a - b);
  if (classCount === 1) return [data[data.length - 1]];

  const n = data.length;
  const k = classCount;

  // Initialize matrices
  const mat1 = Array.from({ length: n + 1 }, () => Array(k + 1).fill(0));
  const mat2 = Array.from({ length: n + 1 }, () => Array(k + 1).fill(0));

  // Initialize first column
  for (let i = 1; i <= n; i++) {
    mat1[i][1] = 1;
    mat2[i][1] = 0;
  }

  for (let j = 2; j <= k; j++) {
    mat1[1][j] = 0;
    mat2[1][j] = Infinity;
    let v = 0.0;
    for (let l = 2; l <= n; l++) {
      const val = data[l - 1];
      let s1 = 0.0;
      let s2 = 0.0;
      let w = 0.0;
      let i4: number;

      for (let m = 1; m <= l; m++) {
        i4 = l - m + 1;
        const val = data[i4 - 1];
        w++;
        s2 += val * val;
        s1 += val;
        const w2 = w * w;
        const v2 = s2 - (s1 * s1) / w;

        const i3 = i4 - 1;
        if (i4 !== 1) {
          const v3 = mat2[i3][1] + v2;
          if (v3 < mat2[l][j]) {
            mat1[l][j] = i4;
            mat2[l][j] = v3;
          }
        }
        v = v2;
      }
      mat1[l][j] = 1;
      mat2[l][j] = v;
    }
  }

  // Backtrack to find class breaks
  const breaks: number[] = [];
  let kIdx = n;
  const classLimits = Array(k + 1).fill(0);
  classLimits[k] = data[n - 1];
  let countNum = k;

  while (countNum >= 2) {
    const id = mat1[kIdx][countNum];
    classLimits[countNum - 1] = data[id - 2];
    kIdx = id - 1;
    countNum--;
  }

  // Return upper bounds of each class
  for (let i = 1; i <= k; i++) {
    breaks.push(classLimits[i]);
  }

  return breaks;
}

// ------------------------------------------------------------
// Manual Breaks
// ------------------------------------------------------------
function manualBreaks(data: number[], options: ManualBreaksOptions): number[] {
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

  const uniqueValues = new Set(clean).size;
  if (uniqueValues <= classCount) {
    // Fewer unique values than classes — return unique values as breaks
    const uniqueSorted = Array.from(new Set(clean)).sort((a, b) => a - b);
    return {
      method,
      classCount: uniqueSorted.length,
      breaks: uniqueSorted,
      min: clean[0],
      max: clean[clean.length - 1],
      mean: clean.reduce((a, b) => a + b, 0) / clean.length,
      stdDev: Math.sqrt(
        clean.reduce(
          (sum, v) => sum + (v - clean.reduce((a, b) => a + b, 0) / clean.length) ** 2,
          0
        ) / clean.length
      ),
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
        mean = clean.reduce((a, b) => a + b, 0) / clean.length;
        const variance = clean.reduce((sum, v) => sum + (v - mean) ** 2, 0) / clean.length;
        stdDev = Math.sqrt(variance);
        breaks = standardDeviation(clean, classCount);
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
            uniqueValues: new Set(clean).size,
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
  breaks = breaks.map((b) => Math.min(Math.max(b, min), max));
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
      uniqueValues: new Set(clean).size,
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
