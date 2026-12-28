/**
 * ============================================================
 * FILE: scripts/test_offline_cadastre_invariants.ts
 * PURPOSE:
 *   Deterministic invariant test suite verifying the offline-first client cadastre
 *   caching layer: EPSG:4326 coordinate ranges, Cape Town metropolitan bounding box
 *   validation, Null-Island rejection, street synonym normalization, exact Erf priority,
 *   sub-5ms search latency, incognito in-memory fallback, and geometry lazy-loading.
 *
 * RESPONSIBILITIES:
 *   - Validate Cape Town metropolitan bbox ([18.2, 19.1] lon, [-34.4, -33.5] lat).
 *   - Verify rejection of Null-Island [0, 0], out-of-bounds coordinates, and NaNs.
 *   - Test bidirectional street synonym tokenization ('rd' <-> 'road', 'st' <-> 'street', etc.).
 *   - Benchmark search execution speed ensuring <5ms latency.
 *   - Verify exact Erf matches rank higher than street address text matches.
 *   - Test in-memory fallback emulation for private browsing / incognito mode.
 *   - Verify lazy-loading of full polygon geometry on demand.
 *
 * ARCHITECTURE ROLE:
 *   Quality and invariant verification gate executed via `npx tsx` during CI and boost cycles.
 *
 * KEY ELEMENTS:
 *   - runAllOfflineCadastreTests(): Main test suite coordinator
 *   - Assertions for spatial invariants, performance, synonym resolution, and fallback
 *
 * DEPENDENCIES:
 *   - ../src/services/offlineCadastreService
 *
 * DATA FLOW:
 *   Input:
 *     Synthetic and seed cadastral records, queries, coordinate tuples
 *   Output:
 *     Console test results and exit code (0 for pass, 1 for fail)
 *
 * CHANGE NOTES:
 *   - Initial implementation of the offline cadastre invariant test runner.
 *   - Added test groups 9–13: multi-word Erf queries with suburb hints, dual ID/erf lookup,
 *     MultiPolygon depth auto-detection, Null-Island polygon vertex rejection, dynamic cache
 *     re-seeding post clear, and Web Worker spatial validation contracts.
 *
 * AI AGENT NOTES:
 *   - Strict zero-tolerance for coordinate flips: always [longitude, latitude].
 * ============================================================
 */

import {
  validateCapeTownLngLat,
  normalizeWord,
  normalizeStreetName,
  tokenizeAddress,
  searchOfflineCadastre,
  getOfflineGeometry,
  getOfflineRecordById,
  hydrateCadastreRecords,
  initializeOfflineCadastre,
  clearOfflineCadastre,
  isInMemoryFallbackActive,
  forceInMemoryFallback,
  getOfflineCadastreStats,
  CAPE_TOWN_BBOX,
  STREET_SYNONYMS,
  type CadastreSeedInput
} from '../src/services/offlineCadastreService.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${testName}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${testName}${detail ? ` - ${detail}` : ''}`);
    failed++;
  }
}

async function runAllOfflineCadastreTests() {
  console.log('\n======================================================');
  console.log('  CAPEWISE OFFLINE CADASTRE LAYER — INVARIANT AUDIT');
  console.log('======================================================\n');

  // --- Group 1: Spatial Bounding Box & Null Island Guardrails ---
  console.log('[1] Spatial Bounding Box & Null-Island Invariants (EPSG:4326)');

  // Cape Town CBD coordinates (valid)
  const validCbd = validateCapeTownLngLat(18.4241, -33.9249);
  assert(validCbd.valid === true, 'Cape Town CBD [18.4241, -33.9249] accepted within bbox');

  // Retreat fixture coordinates (valid)
  const validRetreat = validateCapeTownLngLat(18.4720, -34.0580);
  assert(validRetreat.valid === true, 'Cafda Village Retreat [18.4720, -34.0580] accepted within bbox');

  // Camps Bay coordinates (valid)
  const validCampsBay = validateCapeTownLngLat(18.3780, -33.9510);
  assert(validCampsBay.valid === true, 'Camps Bay [18.3780, -33.9510] accepted within bbox');

  // Null-Island rejection
  const nullIsland = validateCapeTownLngLat(0, 0);
  assert(nullIsland.valid === false, 'Exact Null Island [0, 0] rejected');
  assert(nullIsland.error?.includes('Null Island') === true, 'Null Island error message returned');

  // Near Null-Island rejection
  const nearNullIsland = validateCapeTownLngLat(0.00005, -0.00005);
  assert(nearNullIsland.valid === false, 'Near Null Island [0.00005, -0.00005] rejected');

  // Out of bounds: Johannesburg
  const jhb = validateCapeTownLngLat(28.0473, -26.2041);
  assert(jhb.valid === false, 'Johannesburg [28.0473, -26.2041] rejected outside Cape Town bbox');

  // Out of bounds: London
  const london = validateCapeTownLngLat(-0.1276, 51.5074);
  assert(london.valid === false, 'London [-0.1276, 51.5074] rejected outside Cape Town bbox');

  // Coordinate flip rejection (lat as lon, lon as lat: [-33.9249, 18.4241])
  const flipped = validateCapeTownLngLat(-33.9249, 18.4241);
  assert(flipped.valid === false, 'Flipped coordinates [-33.9249, 18.4241] rejected');

  // NaN coordinates rejection
  const nanCheck = validateCapeTownLngLat(NaN, -33.9249);
  assert(nanCheck.valid === false, 'NaN longitude rejected');


  // --- Group 2: Street Synonym Normalization & Tokenization ---
  console.log('\n[2] Street Synonym Normalization & Token Intersection');

  assert(normalizeWord('rd') === 'road', "Synonym 'rd' maps to 'road'");
  assert(normalizeWord('Road') === 'road', "Word 'Road' normalizes to 'road'");
  assert(normalizeWord('st') === 'street', "Synonym 'st' maps to 'street'");
  assert(normalizeWord('ave') === 'avenue', "Synonym 'ave' maps to 'avenue'");
  assert(normalizeWord('dr') === 'drive', "Synonym 'dr' maps to 'drive'");
  assert(normalizeWord('blvd') === 'boulevard', "Synonym 'blvd' maps to 'boulevard'");
  assert(normalizeWord('cres') === 'crescent', "Synonym 'cres' maps to 'crescent'");

  const normAddress1 = normalizeStreetName('5 Retreat Rd');
  assert(normAddress1 === '5 retreat road', "normalizeStreetName('5 Retreat Rd') equals '5 retreat road'");

  const normAddress2 = normalizeStreetName('42 Somerset Road, Green Point');
  assert(normAddress2 === '42 somerset road green point', "normalizeStreetName strips punctuation and normalizes");

  const tokens = tokenizeAddress('5 Retreat Rd, Cafda Village');
  assert(tokens.includes('5'), "Tokens include '5'");
  assert(tokens.includes('retreat'), "Tokens include 'retreat'");
  assert(tokens.includes('road'), "Tokens include normalized 'road'");
  assert(tokens.includes('cafda'), "Tokens include 'cafda'");
  assert(tokens.includes('village'), "Tokens include 'village'");


  // --- Group 3: Hydration & Initialization ---
  console.log('\n[3] Hydration & Suburb Sharding');

  await initializeOfflineCadastre();
  const prodStats = await getOfflineCadastreStats();
  assert(prodStats.recordCount === 0, `Production init hydrates 0 synthetic seeds (count: ${prodStats.recordCount})`);

  await initializeOfflineCadastre({ allowSyntheticSeeds: true });
  const stats = await getOfflineCadastreStats();
  assert(stats.recordCount >= 6, `Explicit demo/test seed records hydrated (count: ${stats.recordCount})`);
  assert(stats.geometryCount >= 6, `Seed geometries indexed (count: ${stats.geometryCount})`);
  assert(stats.shardCount >= 4, `Suburb shards created (count: ${stats.shardCount})`);


  // --- Group 4: Search Speed & Latency Benchmark (<5ms) ---
  console.log('\n[4] Search Latency Benchmark (<5ms)');

  const t0 = performance.now();
  const searchResults1 = await searchOfflineCadastre('1029', { includeSyntheticSeeds: true });
  const duration1 = performance.now() - t0;
  assert(searchResults1.length > 0, 'Found results for Erf 1029');
  assert(duration1 < 5.0, `Erf lookup latency ${duration1.toFixed(3)}ms is under 5ms`);

  const t1 = performance.now();
  const searchResults2 = await searchOfflineCadastre('Retreat Rd', { includeSyntheticSeeds: true });
  const duration2 = performance.now() - t1;
  assert(searchResults2.length > 0, "Found results for 'Retreat Rd'");
  assert(duration2 < 5.0, `Address lookup latency ${duration2.toFixed(3)}ms is under 5ms`);


  // --- Group 5: Exact Erf Priority Ranking ---
  console.log('\n[5] Exact Erf Priority Ranking');

  const erfHits = await searchOfflineCadastre('1029', { includeSyntheticSeeds: true });
  assert(erfHits.length > 0, 'Returned hits for 1029');
  assert(erfHits[0].erfNumber === '1029', `First hit is exact Erf 1029 (got Erf ${erfHits[0].erfNumber})`);
  assert(erfHits[0].address.includes('5 Retreat Road'), "Hit contains '5 Retreat Road'");

  const erfHits2045 = await searchOfflineCadastre('2045', { includeSyntheticSeeds: true });
  assert(erfHits2045.length > 0, 'Returned hits for 2045');
  assert(erfHits2045[0].erfNumber === '2045', `First hit is exact Erf 2045 (got Erf ${erfHits2045[0].erfNumber})`);


  // --- Group 6: Street Synonym Search Matching ---
  console.log('\n[6] Street Synonym Query Matching');

  // Query with 'rd' should match record with 'Road'
  const rdHits = await searchOfflineCadastre('5 Retreat Rd', { includeSyntheticSeeds: true });
  assert(rdHits.length > 0, "Query '5 Retreat Rd' found matching record");
  assert(rdHits[0].id === 'wcgp-1029', `Top result for '5 Retreat Rd' is wcgp-1029 (got ${rdHits[0]?.id})`);

  // Query with 'st' should match 'Street'
  const stHits = await searchOfflineCadastre('80 Buitengracht St', { includeSyntheticSeeds: true });
  assert(stHits.length > 0, "Query '80 Buitengracht St' found matching record");
  assert(stHits[0].id === 'wcgp-6721', `Top result for '80 Buitengracht St' is wcgp-6721 (got ${stHits[0]?.id})`);

  // Query with 'blvd' should match 'Boulevard'
  const blvdHits = await searchOfflineCadastre('15 Century Blvd', { includeSyntheticSeeds: true });
  assert(blvdHits.length > 0, "Query '15 Century Blvd' found matching record");
  assert(blvdHits[0].id === 'wcgp-9510', `Top result for '15 Century Blvd' is wcgp-9510 (got ${blvdHits[0]?.id})`);


  // --- Group 7: Geometry Lazy-Loading ---
  console.log('\n[7] Geometry Lazy-Loading');

  const retreatRecord = await getOfflineRecordById('wcgp-1029', { includeSyntheticSeeds: true });
  assert(retreatRecord !== null, 'Found retreat metadata record');
  assert(retreatRecord?.hasGeometry === true, 'Metadata flags that geometry is available');

  const retreatGeom = await getOfflineGeometry('wcgp-1029');
  assert(retreatGeom !== null, 'Loaded geometry on demand');
  assert(retreatGeom?.type === 'Polygon', 'Geometry type is Polygon');
  assert(Array.isArray(retreatGeom?.coordinates), 'Coordinates array is present');
  assert(retreatGeom?.coordinates[0].length === 5, 'Polygon ring has 5 points (closed loop)');


  // --- Group 8: Incognito / In-Memory Fallback Mode ---
  console.log('\n[8] Incognito / Private Browsing In-Memory Fallback');

  forceInMemoryFallback(true);
  assert(isInMemoryFallbackActive() === true, 'In-memory fallback mode successfully forced');

  // Test custom seed ingestion into fallback mode
  const testFallbackSeed: CadastreSeedInput = {
    id: 'wcgp-test-incognito-1',
    erfNumber: '9988',
    suburb: 'Sea Point',
    address: '100 Beach Road, Sea Point',
    zoningCode: 'GR4',
    valuationZar: 7500000,
    center: { lng: 18.3910, lat: -33.9180 },
    coordinates: [[
      [18.3905, -33.9178],
      [18.3915, -33.9178],
      [18.3915, -33.9182],
      [18.3905, -33.9182],
      [18.3905, -33.9178]
    ]]
  };

  const hydratedFallback = await hydrateCadastreRecords([testFallbackSeed]);
  assert(hydratedFallback === 1, 'Hydrated 1 record into in-memory fallback store');

  const incognitoSearch = await searchOfflineCadastre('Beach Rd Sea Point');
  assert(incognitoSearch.length > 0, "Found 'Beach Rd Sea Point' in in-memory fallback");
  assert(incognitoSearch[0].id === 'wcgp-test-incognito-1', 'Correct record retrieved from fallback');

  const incognitoGeom = await getOfflineGeometry('wcgp-test-incognito-1');
  assert(incognitoGeom !== null, 'Geometry retrieved from in-memory fallback');

  // Revert forced fallback
  forceInMemoryFallback(false);


  // --- Group 9: Multi-Word Erf Queries & Suburb Hints ---
  console.log('\n[9] Multi-Word Erf Queries & Suburb Hints');

  const erfRetreatHits = await searchOfflineCadastre('Erf 1029 Retreat', { includeSyntheticSeeds: true });
  assert(erfRetreatHits.length > 0, "Query 'Erf 1029 Retreat' found results");
  assert(erfRetreatHits[0].erfNumber === '1029', "Top result for 'Erf 1029 Retreat' is exact Erf 1029");

  const numSuburbHits = await searchOfflineCadastre('1029 Retreat', { includeSyntheticSeeds: true });
  assert(numSuburbHits.length > 0, "Query '1029 Retreat' found results");
  assert(numSuburbHits[0].erfNumber === '1029', "Top result for '1029 Retreat' is exact Erf 1029");

  const hashErfHits = await searchOfflineCadastre('Erf #2045 Green Point', { includeSyntheticSeeds: true });
  assert(hashErfHits.length > 0, "Query 'Erf #2045 Green Point' found results");
  assert(hashErfHits[0].erfNumber === '2045', "Top result for 'Erf #2045 Green Point' is exact Erf 2045");


  // --- Group 10: Dual ID and Erf Lookup in getOfflineRecordById ---
  console.log('\n[10] Dual ID and Erf Lookup in getOfflineRecordById');

  const byId = await getOfflineRecordById('wcgp-1029', { includeSyntheticSeeds: true });
  assert(byId?.id === 'wcgp-1029', "Resolved by canonical ID 'wcgp-1029'");

  const byErfNum = await getOfflineRecordById('1029', { includeSyntheticSeeds: true });
  assert(byErfNum?.id === 'wcgp-1029', "Resolved by raw Erf number '1029'");

  const byErfPrefix = await getOfflineRecordById('erf 1029', { includeSyntheticSeeds: true });
  assert(byErfPrefix?.id === 'wcgp-1029', "Resolved by prefixed Erf string 'erf 1029'");


  // --- Group 11: MultiPolygon Auto-Detection & Coordinate Array Validation ---
  console.log('\n[11] MultiPolygon Auto-Detection & Polygon Coordinate Validation');

  const multiPolyCoords = [[
    [[18.4200, -33.9200], [18.4210, -33.9200], [18.4210, -33.9210], [18.4200, -33.9210], [18.4200, -33.9200]]
  ]];

  await hydrateCadastreRecords([{
    id: 'wcgp-multipoly-fixture',
    erfNumber: '7777',
    suburb: 'Foreshore',
    address: '10 Dock Road, Foreshore',
    zoningCode: 'MU3',
    center: { lng: 18.4205, lat: -33.9205 },
    coordinates: multiPolyCoords as any
  }]);

  const multiGeom = await getOfflineGeometry('wcgp-multipoly-fixture');
  assert(multiGeom?.type === 'MultiPolygon', "Coordinates with 4-level nesting auto-typed as 'MultiPolygon'");

  // Rejection of polygon containing Null Island vertex
  const corruptPolygon = [[
    [18.4200, -33.9200], [0, 0], [18.4210, -33.9210], [18.4200, -33.9200]
  ]];

  const corruptHydrateCount = await hydrateCadastreRecords([{
    id: 'wcgp-corrupt-polygon',
    erfNumber: '6666',
    suburb: 'Foreshore',
    address: '20 Dock Road, Foreshore',
    zoningCode: 'MU3',
    center: { lng: 18.4205, lat: -33.9205 },
    coordinates: corruptPolygon as any
  }]);
  assert(corruptHydrateCount === 0, 'Seed with Null-Island polygon vertex rejected from ingestion');
  const corruptLookup = await getOfflineRecordById('wcgp-corrupt-polygon');
  assert(corruptLookup === null, 'Corrupt polygon record not present in cache');


  // --- Group 12: Cache Reset & Production Zero-Seed Guard ---
  console.log('\n[12] Cache Reset & Production Zero-Seed Guard');

  await clearOfflineCadastre();
  const clearedStats = await getOfflineCadastreStats();
  assert(clearedStats.recordCount === 0, 'Cache completely cleared');

  // Search on empty cache in production must NOT auto-seed synthetic fixtures
  const emptyProdHits = await searchOfflineCadastre('1029');
  assert(emptyProdHits.length === 0, 'Production search after clear does not auto-seed synthetic fixtures');

  // Explicit opt-in re-seeding works for tests/demo mode
  await initializeOfflineCadastre({ allowSyntheticSeeds: true });
  const reseededHits = await searchOfflineCadastre('1029', { includeSyntheticSeeds: true });
  assert(reseededHits.length > 0, 'Explicit test/demo re-seeding works after clearOfflineCadastre');
  assert(reseededHits[0].erfNumber === '1029', 'Correct record retrieved after explicit re-seed');
  assert(reseededHits[0].recordOrigin === 'synthetic_seed', 'Re-seeded fixture tagged with recordOrigin synthetic_seed');


  // --- Group 13: Background Web Worker Spatial Validation Contract ---
  console.log('\n[13] Web Worker Spatial Validation Contract');

  const { arePolygonCoordinatesValid, isValidLngLat } = await import('../src/workers/cadastreHydrationWorker.ts');
  assert(isValidLngLat(18.4241, -33.9249) === true, 'Worker accepts Cape Town coordinates');
  assert(isValidLngLat(0, 0) === false, 'Worker rejects Null Island [0, 0]');
  assert(isValidLngLat(28.04, -26.20) === false, 'Worker rejects Johannesburg out-of-bounds');

  const validRing = [[18.4200, -33.9200], [18.4210, -33.9200], [18.4210, -33.9210], [18.4200, -33.9200]];
  assert(arePolygonCoordinatesValid([validRing]) === true, 'Worker validates proper polygon ring coordinates');

  const invalidRing = [[18.4200, -33.9200], [0, 0], [18.4210, -33.9210], [18.4200, -33.9200]];
  assert(arePolygonCoordinatesValid([invalidRing]) === false, 'Worker detects and rejects Null Island in polygon coordinates');

  // Test worker batch processing message execution
  const { handleWorkerMessage } = await import('../src/workers/cadastreHydrationWorker.ts');
  const workerMessages: any[] = [];
  handleWorkerMessage({
    type: 'HYDRATE_BATCH',
    payload: {
      shardKey: 'test-shard',
      suburb: 'Test Suburb',
      records: [
        { id: 'good', erfNumber: '1', center: { lng: 18.42, lat: -33.92 } },
        { id: 'bad-null-island', erfNumber: '2', center: { lng: 0, lat: 0 } },
        { id: 'bad-jhb', erfNumber: '3', center: { lng: 28.04, lat: -26.20 } },
      ]
    }
  }, (msg) => workerMessages.push(msg));

  const completeMsg = workerMessages.find(m => m.type === 'HYDRATION_COMPLETE');
  assert(completeMsg !== undefined, 'Worker emitted HYDRATION_COMPLETE event');
  assert(completeMsg?.validCount === 1, 'Worker batch accurately filtered to exactly 1 valid record');
  assert(completeMsg?.records[0]?.id === 'good', 'Worker preserved valid record and dropped corrupt ones');


  console.log('\n======================================================');
  console.log(`  SUMMARY: ${passed} passed, ${failed} failed`);
  console.log('======================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runAllOfflineCadastreTests().catch((err) => {
  console.error('Unhandled exception in offline cadastre test suite:', err);
  process.exit(1);
});
