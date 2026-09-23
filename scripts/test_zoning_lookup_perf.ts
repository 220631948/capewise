import assert from 'node:assert';
import { getZoningDetails } from '../src/utils/zoningLookup';

console.log('======================================================');
console.log('  CAPEWISE — ZONING LOOKUP PERFORMANCE & AUDIT BENCHMARK');
console.log('======================================================\n');

// 1. Correctness Invariants
console.log('[1] Functional Correctness & Fallback Invariants');

const sr1 = getZoningDetails('SR1');
assert.strictEqual(sr1.code, 'SR1');
assert.strictEqual(sr1.category, 'Residential');
console.log('  ✅ PASS: SR1 exact code lookup');

const sr2Code = getZoningDetails('SR2-Residential');
assert.strictEqual(sr2Code.code, 'SR2');
console.log('  ✅ PASS: Substring zoning code lookup');

const gb1 = getZoningDetails('Commercial Retail Space');
assert.strictEqual(gb1.code, 'GB1');
console.log('  ✅ PASS: Keyword commercial fallback');

const mu1 = getZoningDetails('Mixed Use Node');
assert.strictEqual(mu1.code, 'MU1');
console.log('  ✅ PASS: Keyword mixed-use fallback');

const unknown = getZoningDetails('Special Zone 99');
assert.strictEqual(unknown.category, 'Residential');
assert.strictEqual(unknown.name, 'Special Zone 99');
console.log('  ✅ PASS: Preserves custom raw zoning name on fallback');

const undefinedCode = getZoningDetails();
assert.strictEqual(undefinedCode.code, 'SR1');
console.log('  ✅ PASS: Undefined input returns default SR1\n');

// 2. High-Throughput Performance Benchmark
console.log('[2] High-Throughput Performance Benchmark');

const testCodes = [
  'SR1', 'SR2', 'GR1', 'GR2', 'GR4', 'GB1', 'GB3', 'MU1', 'LB1', 'CO1', 'OS1', 'GI1',
  'Single Residential 1', 'General Business 3', 'Mixed Use', 'Commercial', 'Unknown Code 123'
];

const ITERATIONS = 2_000_000;

const start = performance.now();
for (let i = 0; i < ITERATIONS; i++) {
  const code = testCodes[i % testCodes.length];
  getZoningDetails(code);
}
const end = performance.now();
const elapsedMs = end - start;
const opsPerSec = Math.round((ITERATIONS / elapsedMs) * 1000);

console.log(`  ⚡ Executed ${ITERATIONS.toLocaleString()} lookups in ${elapsedMs.toFixed(2)} ms (${opsPerSec.toLocaleString()} ops/sec)`);
assert.ok(opsPerSec > 10_000_000, `Expected throughput > 10,000,000 ops/sec, got ${opsPerSec}`);
console.log('  ✅ PASS: High-throughput benchmark threshold satisfied (>10M ops/sec)\n');

console.log('======================================================');
console.log('  BENCHMARK RESULTS: ALL INVARIANTS PASSED');
console.log('======================================================');
