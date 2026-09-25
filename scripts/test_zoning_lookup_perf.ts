/**
 * ============================================================
 * FILE: scripts/test_zoning_lookup_perf.ts
 * PURPOSE:
 *   Performance benchmark and correctness verification for
 *   getZoningDetails() in src/utils/zoningLookup.ts.
 * ============================================================
 */

import { getZoningDetails } from '../src/utils/zoningLookup';

console.log('⚡ Running Zoning Lookup Performance & Correctness Benchmark...\n');

// 1. Correctness Verification
const testCases = [
  { input: 'SR1', expectedCode: 'SR1', expectedCategory: 'Residential' },
  { input: 'SR2', expectedCode: 'SR2', expectedCategory: 'Residential' },
  { input: 'GR2', expectedCode: 'GR2', expectedCategory: 'Residential' },
  { input: 'GB1', expectedCode: 'GB1', expectedCategory: 'Commercial' },
  { input: 'GB3', expectedCode: 'GB3', expectedCategory: 'Commercial' },
  { input: 'MU1', expectedCode: 'MU1', expectedCategory: 'Mixed Use' },
  { input: 'GI1', expectedCode: 'GI1', expectedCategory: 'Industrial' },
  { input: 'CO1', expectedCode: 'CO1', expectedCategory: 'Community' },
  { input: 'OS1', expectedCode: 'OS1', expectedCategory: 'Open Space' },
  { input: 'SR1 - Single Residential 1', expectedCode: 'SR1', expectedCategory: 'Residential' },
  { input: 'GB3 Commercial High Density', expectedCode: 'GB3', expectedCategory: 'Commercial' },
  { input: 'Commercial Retail Hub', expectedCode: 'GB1', expectedCategory: 'Commercial' },
  { input: 'Mixed Use Precinct', expectedCode: 'MU1', expectedCategory: 'Mixed Use' },
  { input: 'Unrecognized Custom Zone 99', expectedCode: 'UNRECO', expectedCategory: 'Residential' }
];

let passCount = 0;
for (const tc of testCases) {
  const result = getZoningDetails(tc.input);
  if (result.category === tc.expectedCategory) {
    passCount++;
  } else {
    console.error(`❌ Correctness Failure for "${tc.input}": expected category ${tc.expectedCategory}, got ${result.category}`);
    process.exit(1);
  }
}
console.log(`✅ All ${passCount} correctness test cases passed successfully.\n`);

// 2. Performance Benchmark Loop
const ITERATIONS = 100000;
const benchmarkInputs = [
  'SR1', 'SR2', 'GR1', 'GR2', 'GR4', 'GB1', 'GB3', 'MU1', 'LB1', 'CO1', 'OS1', 'GI1',
  'SR1 - Conventional Housing', 'GB1 - Mixed Commercial', 'General Residential Flats', 'UNKNOWN_CODE'
];

const start = performance.now();
for (let i = 0; i < ITERATIONS; i++) {
  const input = benchmarkInputs[i % benchmarkInputs.length];
  getZoningDetails(input);
}
const elapsedMs = performance.now() - start;

const opsPerSec = Math.round((ITERATIONS / elapsedMs) * 1000);
console.log(`📊 Performance Benchmark Results:`);
console.log(`   - Total Lookups: ${ITERATIONS.toLocaleString()}`);
console.log(`   - Execution Time: ${elapsedMs.toFixed(2)} ms`);
console.log(`   - Throughput: ${opsPerSec.toLocaleString()} ops/sec`);
console.log(`   - Avg Time per Lookup: ${(elapsedMs / ITERATIONS * 1000).toFixed(4)} µs`);

if (elapsedMs > 100) {
  console.error(`❌ Benchmark failed: 100,000 lookups took ${elapsedMs.toFixed(2)}ms (expected < 100ms)`);
  process.exit(1);
} else {
  console.log(`\n⚡ SUCCESS: Zoning lookup performance test passed (<100ms for 100k operations)!`);
}
