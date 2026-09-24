import { getZoningDetails } from '../src/utils/zoningLookup';

console.log('Running test_zoning_lookup_perf...');

const testInputs = [
  'SR1',
  'Single Residential 1',
  'GB1',
  'General Business 3',
  'MU1',
  'GR2-Flats',
  'Unknown Custom Zoning',
  'co1',
  'os1-park',
  'gi1-factory'
];

// Correctness check
for (const input of testInputs) {
  const details = getZoningDetails(input);
  if (!details || !details.code || !details.category) {
    throw new Error(`Invalid details returned for input ${input}`);
  }
}

console.time('100k Zoning Lookups');
for (let i = 0; i < 100000; i++) {
  getZoningDetails(testInputs[i % testInputs.length]);
}
console.timeEnd('100k Zoning Lookups');

console.log('All zoning lookup performance tests passed successfully!');
