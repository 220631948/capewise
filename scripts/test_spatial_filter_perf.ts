/**
 * ============================================================
 * FILE: scripts/test_spatial_filter_perf.ts
 * PURPOSE:
 *   Verification and benchmark suite for client-side spatial viewport filtering
 *   (`src/utils/spatialFilter.ts`).
 * ============================================================
 */

import { isFeatureInBBox, filterCollectionByBBox } from '../src/utils/spatialFilter';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ FAIL: ${message}`);
    process.exit(1);
  }
  console.log(`  ✅ PASS: ${message}`);
}

console.log('======================================================');
console.log('  CAPEWISE — SPATIAL FILTER CORRECTNESS & BENCHMARK');
console.log('======================================================\n');

// Sample Cape Town Viewport BBox: [minLng, minLat, maxLng, maxLat]
const capeTownBBox: [number, number, number, number] = [18.40, -33.95, 18.50, -33.90];

console.log('[1] Correctness Assertions');

// 1. Point inside bbox
const insidePoint = { type: 'Point', coordinates: [18.45, -33.92] };
assert(isFeatureInBBox(insidePoint, capeTownBBox) === true, 'Point inside viewport bounding box evaluates to true');

// 2. Point outside bbox
const outsidePoint = { type: 'Point', coordinates: [18.60, -33.92] };
assert(isFeatureInBBox(outsidePoint, capeTownBBox) === false, 'Point outside viewport bounding box evaluates to false');

// 3. Stringified geometry
const stringifiedPoint = JSON.stringify(insidePoint);
assert(isFeatureInBBox(stringifiedPoint, capeTownBBox) === true, 'Stringified GeoJSON Point inside viewport evaluates to true');

// 4. Feature object unwrap
const featurePoint = { type: 'Feature', geometry: insidePoint, properties: {} };
assert(isFeatureInBBox(featurePoint, capeTownBBox) === true, 'GeoJSON Feature wrapper inside viewport evaluates to true');

// 5. Polygon overlapping bbox
const overlappingPolygon = {
  type: 'Polygon',
  coordinates: [[
    [18.38, -33.93],
    [18.42, -33.93],
    [18.42, -33.91],
    [18.38, -33.91],
    [18.38, -33.93]
  ]]
};
assert(isFeatureInBBox(overlappingPolygon, capeTownBBox) === true, 'Polygon overlapping viewport boundary evaluates to true');

// 6. Polygon strictly outside bbox
const disjointPolygon = {
  type: 'Polygon',
  coordinates: [[
    [18.55, -33.93],
    [18.60, -33.93],
    [18.60, -33.91],
    [18.55, -33.91],
    [18.55, -33.93]
  ]]
};
assert(isFeatureInBBox(disjointPolygon, capeTownBBox) === false, 'Disjoint Polygon strictly outside viewport evaluates to false');

// 7. Null Island guardrail
const nullIslandBBox: [number, number, number, number] = [0, 0, 0, 0];
assert(isFeatureInBBox(insidePoint, nullIslandBBox) === false, 'Null Island [0,0,0,0] bbox strictly rejected');

// 8. Invalid bbox range
const invalidBBox: [number, number, number, number] = [18.50, -33.90, 18.40, -33.95]; // min > max
assert(isFeatureInBBox(insidePoint, invalidBBox) === false, 'Invalid bbox range (min > max) strictly rejected');

// 9. Null bbox short-circuit
assert(isFeatureInBBox(insidePoint, null) === true, 'Null bbox short-circuits to true');

// 10. Precomputed bbox fast-path
const featureWithBBox = {
  type: 'Polygon',
  bbox: [18.41, -33.94, 18.43, -33.92],
  coordinates: [[]]
};
assert(isFeatureInBBox(featureWithBBox, capeTownBBox) === true, 'Precomputed feature.bbox fast-path evaluates to true');

console.log('\n[2] Feature Collection Filtering');
const collection = [
  { id: '1', geometry: insidePoint },
  { id: '2', geometry: outsidePoint },
  { id: '3', geometry: overlappingPolygon },
  { id: '4', geometry: disjointPolygon }
];
const filtered = filterCollectionByBBox(collection, capeTownBBox);
assert(filtered.length === 2, `filterCollectionByBBox retains exactly 2 visible features (got ${filtered.length})`);
assert(filtered[0].id === '1' && filtered[1].id === '3', 'Filtered collection contains expected item IDs');

console.log('\n[3] Performance Benchmark (10,000 Spatial Features)');
const testDataset: Array<{ id: number; geometry: any }> = [];
for (let i = 0; i < 10000; i++) {
  // Generate half inside, half outside Cape Town bbox
  const lng = 18.35 + (i % 20) * 0.01;
  const lat = -33.98 + (Math.floor(i / 20) % 20) * 0.01;
  if (i % 2 === 0) {
    testDataset.push({
      id: i,
      geometry: { type: 'Point', coordinates: [lng, lat] }
    });
  } else {
    testDataset.push({
      id: i,
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [lng, lat],
          [lng + 0.005, lat],
          [lng + 0.005, lat + 0.005],
          [lng, lat + 0.005],
          [lng, lat]
        ]]
      }
    });
  }
}

const ITERATIONS = 10;
const start = performance.now();
let totalMatches = 0;

for (let iter = 0; iter < ITERATIONS; iter++) {
  const result = filterCollectionByBBox(testDataset, capeTownBBox);
  totalMatches += result.length;
}

const elapsedMs = performance.now() - start;
const avgMsPerRun = elapsedMs / ITERATIONS;
const opsPerSec = Math.round((testDataset.length * ITERATIONS) / (elapsedMs / 1000));

console.log(`  ⏱️ Total benchmark time (${ITERATIONS} runs x 10,000 features): ${elapsedMs.toFixed(2)} ms`);
console.log(`  ⚡ Average filtering time per 10,000 features: ${avgMsPerRun.toFixed(3)} ms`);
console.log(`  🚀 Throughput: ${opsPerSec.toLocaleString()} feature checks / second`);
assert(avgMsPerRun < 20, `Filtering 10,000 features executes in under 20ms (actual: ${avgMsPerRun.toFixed(3)} ms)`);

console.log('\n======================================================');
console.log('  ALL SPATIAL FILTER TESTS AND BENCHMARKS PASSED');
console.log('======================================================');
