/**
 * ============================================================
 * FILE: scripts/test_gis_valuation_invariants.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's scripts layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: scripts/test_gis_valuation_invariants.ts
 * PURPOSE:
 *   Deterministic test runner verifying core GIS and Statutory Valuation
 *   invariants for the GeoVerity / CapeWise spatial engine.
 *
 * RESPONSIBILITIES:
 *   - Test EPSG:4326 <-> EPSG:3857 coordinate transformations
 *   - Test Null-Island [0,0] spatial buffer guardrails
 *   - Test Turf.js geometry validity and self-intersection detection
 *   - Test City of Cape Town statutory rates calculation across FY2024-2026
 *   - Test multi-factor comparable property ranking algorithm
 *
 * ARCHITECTURE ROLE:
 *   Automated quality gate for spatial and mathematical correctness.
 *
 * KEY ELEMENTS:
 *   - runAllGisTests(): Main test runner and assertion report
 *
 * DEPENDENCIES:
 *   - ../src/services/SpatialComputationService
 *   - ../src/types/spatial
 *
 * DATA FLOW:
 *   Input: Known coordinate fixtures and property valuation records
 *   Output: Structured console pass/fail assertions with non-zero exit on failure
 *
 * CHANGE NOTES:
 *   - Validated exact Spherical Mercator metric coordinates and SpatialValidationResult interface
 *
 * AI AGENT NOTES:
 *   - Conforms to EPSG Spatial Invariants in AGENTS.md
 * ============================================================
 */

import { SpatialComputationService } from '../src/services/SpatialComputationService.ts';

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

async function runAllGisTests() {
  console.log('\n======================================================');
  console.log('  GEOVERITY / CAPEWISE — GIS & VALUATION INVARIANT AUDIT');
  console.log('======================================================\n');

  // --- Test Group 1: Coordinate Transformations ---
  console.log('[1] Coordinate Projections (EPSG:4326 <-> EPSG:3857)');
  const cctLngLat: [number, number] = [18.4241, -33.9249];
  const projected = SpatialComputationService.toEPSG3857(cctLngLat[0], cctLngLat[1]);
  assert(
    Math.round(projected[0]) === 2050961 && Math.round(projected[1]) === -4018722,
    'EPSG:3857 forward projection matches Cape Town standard metric coordinates',
    `Got x=${projected[0]}, y=${projected[1]}`
  );

  const unprojected = SpatialComputationService.toEPSG4326(projected[0], projected[1]);
  assert(
    Math.abs(unprojected[0] - cctLngLat[0]) < 0.0001 && Math.abs(unprojected[1] - cctLngLat[1]) < 0.0001,
    'EPSG:4326 inverse projection round-trip accuracy < 0.0001 degrees',
    `Got [${unprojected[0]}, ${unprojected[1]}]`
  );

  // --- Test Group 2: Null-Island & Buffer Guardrails ---
  console.log('\n[2] Spatial Buffer & Null-Island Guardrails');
  let nullIslandBlocked = false;
  try {
    SpatialComputationService.calculateBuffer([0, 0], 500);
  } catch (err: any) {
    nullIslandBlocked = true;
    assert(true, 'Null-Island [0,0] spatial buffer strictly rejected with error');
  }
  if (!nullIslandBlocked) {
    assert(false, 'Null-Island [0,0] was NOT rejected!');
  }

  const validBuffer = SpatialComputationService.calculateBuffer(cctLngLat, 0.25);
  assert(
    validBuffer !== null && validBuffer.geometry && validBuffer.geometry.type === 'Polygon',
    'Valid 250m (0.25km) buffer generated around Cape Town parcel center'
  );

  // --- Test Group 3: Geometry Topology & Kinks Validation ---
  console.log('\n[3] Geometry Topology & Kinks Validation');
  const validSquareGeoJson = {
    type: 'Polygon',
    coordinates: [[[18.42, -33.92], [18.43, -33.92], [18.43, -33.93], [18.42, -33.93], [18.42, -33.92]]]
  };
  const validCheck = SpatialComputationService.validateGeometry(validSquareGeoJson);
  assert(validCheck.isValid && !validCheck.hasSelfIntersection, 'Clean square polygon passes topology validation');

  const bowtieGeoJson = {
    type: 'Polygon',
    coordinates: [[[18.42, -33.92], [18.43, -33.93], [18.43, -33.92], [18.42, -33.93], [18.42, -33.92]]]
  };
  const bowtieCheck = SpatialComputationService.validateGeometry(bowtieGeoJson);
  assert(!bowtieCheck.isValid && bowtieCheck.hasSelfIntersection, 'Self-intersecting bowtie polygon correctly flagged as invalid');

  // --- Test Group 4: CoCT Statutory Valuation Rates Calculation ---
  console.log('\n[4] City of Cape Town Statutory Valuation & Rates Engine');
  const residentialValuation = 2500000; // R2,500,000
  const fy2025Rates = SpatialComputationService.computeValuationMatrix(
    residentialValuation,
    'Single Residential 1',
    '2025'
  );

  assert(
    fy2025Rates.taxableValueZar === 2200000,
    'Residential R300,000 statutory rebate correctly deducted (R2.5M -> R2.2M taxable)',
    `Taxable: ${fy2025Rates.taxableValueZar}`
  );
  assert(
    fy2025Rates.monthlyPropertyRatesZar > 0 &&
      fy2025Rates.monthlyWaterBaseZar === 0 &&
      fy2025Rates.monthlyElectricityBaseZar === 0 &&
      fy2025Rates.monthlyRefuseBaseZar === 0 &&
      fy2025Rates.totalMonthlyUtilityEstimateZar === fy2025Rates.monthlyPropertyRatesZar,
    'Monthly property rates calculated with positive value and unverified fixed utilities gated to 0',
    `Monthly rates: ${fy2025Rates.monthlyPropertyRatesZar}, Total utility: ${fy2025Rates.totalMonthlyUtilityEstimateZar}`
  );

  const commercialValuation = 10000000; // R10,000,000
  const commercialRates = SpatialComputationService.computeValuationMatrix(
    commercialValuation,
    'General Business 1',
    '2025'
  );
  assert(
    commercialRates.taxableValueZar === 10000000,
    'Commercial properties receive 0 residential rebate (R10M stays R10M taxable)',
    `Taxable: ${commercialRates.taxableValueZar}`
  );
  assert(
    commercialRates.monthlyPropertyRatesZar > fy2025Rates.monthlyPropertyRatesZar,
    'Commercial rate factor generates higher monthly rates than residential',
    `Commercial rates: ${commercialRates.monthlyPropertyRatesZar} vs Residential: ${fy2025Rates.monthlyPropertyRatesZar}`
  );

  // --- Test Group 5: Multi-factor Comparable Property Ranking ---
  console.log('\n[5] Comparable Property 100-Point Ranking Model');
  const anchorParcel = {
    lng: 18.4241,
    lat: -33.9249,
    zoning: 'SR1 Single Residential',
    areaSqm: 500,
    valuationZar: 3000000
  };

  const comps = [
    {
      id: 'comp-exact',
      erfNumber: 'ERF-101',
      address: '10 Main Road, Cape Town',
      zoning: 'SR1 Single Residential',
      areaSqm: 510,
      valuationZar: 3100000,
      lng: 18.4245,
      lat: -33.9251
    },
    {
      id: 'comp-diff',
      erfNumber: 'ERF-102',
      address: '99 Industrial Way, Cape Town',
      zoning: 'GB1 General Business',
      areaSqm: 2000,
      valuationZar: 8000000,
      lng: 18.4500,
      lat: -33.9500
    }
  ];

  const ranked = SpatialComputationService.computeComparableRanking(anchorParcel, comps);
  assert(ranked.length === 2, 'All candidates ranked');
  assert(
    ranked[0].id === 'comp-exact' && (ranked[0].score || 0) > (ranked[1].score || 0),
    'Close comparable achieves significantly higher similarity score than divergent property',
    `Exact Score: ${ranked[0].score}, Divergent Score: ${ranked[1].score}`
  );

  console.log('\n------------------------------------------------------');
  console.log(`  TEST RESULTS: ${passed} Passed, ${failed} Failed`);
  console.log('------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runAllGisTests().catch((err) => {
  console.error('Test execution exception:', err);
  process.exit(1);
});
