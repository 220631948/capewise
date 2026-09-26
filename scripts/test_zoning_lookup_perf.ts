import { getZoningDetails } from '../src/utils/zoningLookup.js';

console.log('Testing getZoningDetails performance and correctness...');

const testInputs = [
  'SR1',
  'sr1',
  'Single Residential 1',
  'GB1',
  'General Business 1',
  'MU1',
  'Mixed Use',
  'GR2',
  'Flats / Apartments',
  'GI1',
  'Factory',
  'CO1',
  'School',
  'OS1',
  'Park',
  'Unknown Zone XYZ'
];

// Correctness check
for (const input of testInputs) {
  const result = getZoningDetails(input);
  console.log(`Input: "${input}" -> Code: ${result.code}, Name: "${result.name}"`);
}

// Benchmark
const iterations = 500000;
const start = performance.now();
for (let i = 0; i < iterations; i++) {
  const input = testInputs[i % testInputs.length];
  getZoningDetails(input);
}
const elapsed = performance.now() - start;

console.log(`\nExecuted ${iterations.toLocaleString()} lookups in ${elapsed.toFixed(2)}ms (${((iterations / elapsed) * 1000).toLocaleString(undefined, { maximumFractionDigits: 0 })} ops/sec)`);
