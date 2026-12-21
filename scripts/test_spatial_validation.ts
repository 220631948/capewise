/**
 * ============================================================
 * FILE: scripts/test_spatial_validation.ts
 * PURPOSE:
 *   Unit test suite for EPSG:4326 coordinate validation, Null Island
 *   guardrails, and spatial type utilities defined in src/types/spatial.ts.
 *
 * RESPONSIBILITIES:
 *   - Test isValidLongitude for valid ranges, boundaries, NaNs, and Infinities
 *   - Test isValidLatitude for valid ranges, boundaries, NaNs, and Infinities
 *   - Test isValidWgs84Coord for valid [lng, lat] pairs and invalid boundary violations
 *   - Test nullIslandGuard exception throwing on [0,0] and non-throwing on valid coords
 *   - Test validateCoordinate type guard against non-arrays, wrong lengths, and invalid coords
 *   - Test isCommercialZoning helper for ZoningCode enum mappings
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test runner ensuring spatial validation invariants hold.
 *
 * KEY ELEMENTS:
 *   - runSpatialValidationTests runner
 *
 * DEPENDENCIES:
 *   - node:assert/strict
 *   - src/types/spatial
 *
 * DATA FLOW:
 *   Input: Coordinates and zoning codes
 *   Output: Console test assertion output
 *
 * CHANGE NOTES:
 *   - 2026-09-22: Integrated from PR #136 spatial validation suite.
 *
 * AI AGENT NOTES:
 *   - Invariant: WGS84 EPSG:4326 coordinate bounds and Null Island guard [0,0].
 * ============================================================
 */

import assert from 'node:assert/strict';
import {
  isValidLongitude,
  isValidLatitude,
  isValidWgs84Coord,
  nullIslandGuard,
  validateCoordinate,
  isCommercialZoning,
  ZoningCode,
} from '../src/types/spatial';

let passed = 0;
let failed = 0;

function check(testName: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✅ PASS: ${testName}`);
    passed++;
  } catch (err: any) {
    console.error(`  ❌ FAIL: ${testName} - ${err.message}`);
    failed++;
  }
}

function runSpatialValidationTests() {
  console.log('\n======================================================');
  console.log('  CAPEWISE — SPATIAL VALIDATION UNIT TEST SUITE');
  console.log('======================================================\n');

  // --- 1. isValidLongitude ---
  console.log('[1] isValidLongitude');
  check('Valid standard longitudes (-180, 0, 180, Cape Town 18.4241)', () => {
    assert.equal(isValidLongitude(0), true);
    assert.equal(isValidLongitude(-180), true);
    assert.equal(isValidLongitude(180), true);
    assert.equal(isValidLongitude(18.4241), true);
    assert.equal(isValidLongitude(-33.9249), true);
  });

  check('Out-of-range longitudes (< -180 or > 180)', () => {
    assert.equal(isValidLongitude(-180.0001), false);
    assert.equal(isValidLongitude(180.0001), false);
    assert.equal(isValidLongitude(-200), false);
    assert.equal(isValidLongitude(200), false);
  });

  check('Non-finite longitude values (NaN, Infinity, -Infinity)', () => {
    assert.equal(isValidLongitude(NaN), false);
    assert.equal(isValidLongitude(Infinity), false);
    assert.equal(isValidLongitude(-Infinity), false);
  });

  // --- 2. isValidLatitude ---
  console.log('\n[2] isValidLatitude');
  check('Valid standard latitudes (-90, 0, 90, Cape Town -33.9249)', () => {
    assert.equal(isValidLatitude(0), true);
    assert.equal(isValidLatitude(-90), true);
    assert.equal(isValidLatitude(90), true);
    assert.equal(isValidLatitude(-33.9249), true);
    assert.equal(isValidLatitude(18.4241), true);
  });

  check('Out-of-range latitudes (< -90 or > 90)', () => {
    assert.equal(isValidLatitude(-90.0001), false);
    assert.equal(isValidLatitude(90.0001), false);
    assert.equal(isValidLatitude(-100), false);
    assert.equal(isValidLatitude(100), false);
  });

  check('Non-finite latitude values (NaN, Infinity, -Infinity)', () => {
    assert.equal(isValidLatitude(NaN), false);
    assert.equal(isValidLatitude(Infinity), false);
    assert.equal(isValidLatitude(-Infinity), false);
  });

  // --- 3. isValidWgs84Coord ---
  console.log('\n[3] isValidWgs84Coord');
  check('Valid WGS84 coordinate pairs [lng, lat]', () => {
    assert.equal(isValidWgs84Coord([18.4241, -33.9249]), true);
    assert.equal(isValidWgs84Coord([0, 0]), true); // Valid range (Null Island check is separate)
    assert.equal(isValidWgs84Coord([-180, -90]), true);
    assert.equal(isValidWgs84Coord([180, 90]), true);
  });

  check('Invalid WGS84 coordinate pairs', () => {
    assert.equal(isValidWgs84Coord([181, -33.9249]), false);
    assert.equal(isValidWgs84Coord([18.4241, -91]), false);
    assert.equal(isValidWgs84Coord([NaN, -33.9249]), false);
    assert.equal(isValidWgs84Coord([18.4241, Infinity]), false);
  });

  // --- 4. nullIslandGuard ---
  console.log('\n[4] nullIslandGuard');
  check('Throws geographic threshold error for Null Island [0, 0]', () => {
    assert.throws(
      () => nullIslandGuard([0, 0]),
      /Geographic threshold failure: spatial calculation centred on Null Island \[0,0\], which is not a valid location\./
    );
  });

  check('Does NOT throw for valid non-zero coordinates', () => {
    assert.doesNotThrow(() => nullIslandGuard([18.4241, -33.9249]));
    assert.doesNotThrow(() => nullIslandGuard([0.0001, 0]));
    assert.doesNotThrow(() => nullIslandGuard([0, -0.0001]));
    assert.doesNotThrow(() => nullIslandGuard([-180, 90]));
  });

  // --- 5. validateCoordinate ---
  console.log('\n[5] validateCoordinate');
  check('Validates correct Wgs84Coord arrays', () => {
    assert.equal(validateCoordinate([18.4241, -33.9249]), true);
    assert.equal(validateCoordinate([0, 0]), true);
    assert.equal(validateCoordinate([-180, 90]), true);
  });

  check('Rejects non-array values or invalid structural types', () => {
    assert.equal(validateCoordinate(null), false);
    assert.equal(validateCoordinate(undefined), false);
    assert.equal(validateCoordinate('18.4241, -33.9249'), false);
    assert.equal(validateCoordinate(12345), false);
    assert.equal(validateCoordinate({ lng: 18.4241, lat: -33.9249 }), false);
  });

  check('Rejects array with invalid lengths (length !== 2)', () => {
    assert.equal(validateCoordinate([]), false);
    assert.equal(validateCoordinate([18.4241]), false);
    assert.equal(validateCoordinate([18.4241, -33.9249, 100]), false);
  });

  check('Rejects arrays containing out-of-range coordinates', () => {
    assert.equal(validateCoordinate([200, -33.9249]), false);
    assert.equal(validateCoordinate([18.4241, -100]), false);
    assert.equal(validateCoordinate([NaN, -33.9249]), false);
  });

  // --- 6. isCommercialZoning & ZoningCode ---
  console.log('\n[6] isCommercialZoning & ZoningCode Enum');
  check(
    'Correctly classifies commercial, mixed-use, industrial, and government zoning codes',
    () => {
      assert.equal(isCommercialZoning(ZoningCode.Commercial), true);
      assert.equal(isCommercialZoning(ZoningCode.MixedUse), true);
      assert.equal(isCommercialZoning(ZoningCode.Industrial), true);
      assert.equal(isCommercialZoning(ZoningCode.Government), true);
      assert.equal(isCommercialZoning(ZoningCode.ServiceCommercial), true);
    }
  );

  check('Correctly identifies non-commercial zoning codes', () => {
    assert.equal(isCommercialZoning(ZoningCode.Residential), false);
  });

  console.log('\n------------------------------------------------------');
  console.log(`  RESULTS: ${passed} Passed, ${failed} Failed`);
  console.log('------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runSpatialValidationTests();
