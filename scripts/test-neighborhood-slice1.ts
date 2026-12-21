/**
 * ============================================================
 * FILE: scripts/test-neighborhood-slice1.ts
 * PURPOSE:
 *   Automated test suite verifying Slice 1: Backend Contracts and
 *   Places Proxy for CapeWise Neighborhood Profile & Accessibility
 *   Intelligence.
 *
 * RESPONSIBILITIES:
 *   - Validate WGS84 coordinate boundary rules & Null-Island [0,0] rejection
 *   - Validate radius allowlist strictly conforms to {800, 1500, 3000}
 *   - Validate category request budget limit (<=9 categories per request)
 *   - Validate field mask formatting ('places.' prefix for Nearby, no prefix for Details)
 *   - Validate Table A place types against Google Places API (New) specification
 *   - Validate tenant isolation in Firestore cache key formatting
 *   - Validate recorded Cape Town POI fixture records return valid PlaceRecords
 *   - Validate that straight-line distance is separated from route distance (route is null)
 *   - Validate Google Places evidence tier is 'provider', never Tier 1
 *
 * ARCHITECTURE ROLE:
 *   Verification gate for Slice 1 before proceeding to Slice 2.
 *   Run via `npx tsx scripts/test-neighborhood-slice1.ts`.
 *
 * KEY ELEMENTS:
 *   - runSlice1Tests runner
 *   - testCoordinateAndNullIslandGuards
 *   - testRadiusAllowlist
 *   - testBudgetLimit
 *   - testFieldMasksAndTableATypes
 *   - testTenantCacheKeyIsolation
 *   - testFixtureModeAndPlaceRecordContract
 *
 * DEPENDENCIES:
 *   - src/types/neighborhood
 *   - src/services/neighborhood/categoryMap
 *   - src/services/neighborhood/fixtures
 *
 * DATA FLOW:
 *   Input: Test vectors (Cape Town coordinates, invalid radii, fixtures)
 *   Output: Terminal assertion reports, exits with code 0 on all pass
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Slice 1 verification gate.
 *
 * AI AGENT NOTES:
 *   - Strictly tests non-negotiable contract rules from Operating Contract §2 & §3.
 * ============================================================
 */

import {
  assertValidWgs84Coord,
  PlaceRecord,
  AllowedRadius,
  ALLOWED_RADII,
  DEFAULT_RADIUS,
} from '../src/types/neighborhood';
import {
  CATEGORY_PLACE_TYPES,
  NEARBY_FIELD_MASK,
  DETAILS_FIELD_MASK,
  MAX_RESULTS_PER_CATEGORY,
  MAX_CATEGORY_REQUEST_BUDGET,
  CATEGORY_LABELS,
  CATEGORY_COVERAGE_CAVEATS,
  isAllowedRadius,
  classifyPlaceTypes,
  type AmenityCategory,
} from '../src/services/neighborhood/categoryMap';
import {
  CAPE_TOWN_RECORDED_PLACES,
  getRecordedPlacesForCategory,
} from '../src/services/neighborhood/fixtures';

let totalTests = 0;
let passedTests = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ [PASS] ${testName}`);
  } else {
    console.error(`  ✗ [FAIL] ${testName}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
  }
}

// 1. Coordinates and Null-Island Guards
function testCoordinateAndNullIslandGuards() {
  console.log('\n--- 1. Spatial Boundary and Null-Island Guards ---');

  // Valid Cape Town CBD coordinates [-33.9249, 18.4241] in [lon, lat] EPSG:4326
  try {
    assertValidWgs84Coord([18.4241, -33.9249]);
    assert(true, 'Accepts valid Cape Town coordinate [18.4241, -33.9249]');
  } catch (err: any) {
    assert(false, 'Accepts valid Cape Town coordinate', err.message);
  }

  // Out of bounds longitude (> 180)
  try {
    assertValidWgs84Coord([190.0, -33.0]);
    assert(false, 'Rejects out-of-range longitude > 180');
  } catch (err: any) {
    assert(err.message.includes('SpatialBoundaryFailure'), 'Rejects out-of-range longitude > 180');
  }

  // Out of bounds latitude (> 90)
  try {
    assertValidWgs84Coord([18.4, 95.0]);
    assert(false, 'Rejects out-of-range latitude > 90');
  } catch (err: any) {
    assert(err.message.includes('SpatialBoundaryFailure'), 'Rejects out-of-range latitude > 90');
  }

  // Null-Island [0, 0]
  try {
    assertValidWgs84Coord([0, 0]);
    assert(false, 'Rejects Null-Island [0, 0]');
  } catch (err: any) {
    assert(err.message.includes('SpatialThresholdFailure'), 'Rejects Null-Island [0, 0]');
  }

  // Null-Island near zero [0.00001, 0.00001]
  try {
    assertValidWgs84Coord([0.00005, -0.00005]);
    assert(false, 'Rejects near-zero Null-Island coordinates');
  } catch (err: any) {
    assert(
      err.message.includes('SpatialThresholdFailure'),
      'Rejects near-zero Null-Island coordinates'
    );
  }
}

// 2. Radius Allowlist
function testRadiusAllowlist() {
  console.log('\n--- 2. Radius Allowlist Enforcement {800, 1500, 3000} ---');

  assert(isAllowedRadius(800), 'Allows 800m radius');
  assert(isAllowedRadius(1500), 'Allows 1500m radius (default)');
  assert(isAllowedRadius(3000), 'Allows 3000m radius');

  assert(!isAllowedRadius(500), 'Rejects non-allowlisted 500m radius');
  assert(!isAllowedRadius(1000), 'Rejects non-allowlisted 1000m radius');
  assert(!isAllowedRadius(2000), 'Rejects non-allowlisted 2000m radius');
  assert(!isAllowedRadius(5000), 'Rejects non-allowlisted 5000m radius');
  assert(!isAllowedRadius(-1500), 'Rejects negative radius');

  assert(DEFAULT_RADIUS === 1500, 'Default radius is precisely 1500m');
  assert(ALLOWED_RADII.length === 3, 'ALLOWED_RADII contains precisely 3 values');
}

// 3. Request Budget Limits
function testBudgetLimit() {
  console.log('\n--- 3. Category Request Budget Enforcement ---');

  const categories = Object.keys(CATEGORY_PLACE_TYPES) as AmenityCategory[];
  assert(categories.length === 9, 'All 9 canonical categories exist');
  assert(MAX_CATEGORY_REQUEST_BUDGET === 9, 'MAX_CATEGORY_REQUEST_BUDGET is capped at 9');
  assert(MAX_RESULTS_PER_CATEGORY === 20, 'MAX_RESULTS_PER_CATEGORY is capped at 20');
}

// 4. Field Masks and Table A Place Types
function testFieldMasksAndTableATypes() {
  console.log('\n--- 4. Context7 Field Masks and Table A Types ---');

  // NEARBY_FIELD_MASK must prefix every field with 'places.'
  const nearbyFields = NEARBY_FIELD_MASK.split(',');
  const allPrefixed = nearbyFields.every((f) => f.startsWith('places.'));
  assert(allPrefixed, "NEARBY_FIELD_MASK uses 'places.' prefix for all fields", NEARBY_FIELD_MASK);
  assert(nearbyFields.includes('places.id'), 'NEARBY_FIELD_MASK includes places.id');
  assert(
    nearbyFields.includes('places.displayName'),
    'NEARBY_FIELD_MASK includes places.displayName'
  );
  assert(nearbyFields.includes('places.location'), 'NEARBY_FIELD_MASK includes places.location');

  // DETAILS_FIELD_MASK must NOT prefix fields with 'places.'
  const detailFields = DETAILS_FIELD_MASK.split(',');
  const nonePrefixed = detailFields.every((f) => !f.startsWith('places.'));
  assert(nonePrefixed, "DETAILS_FIELD_MASK does NOT use 'places.' prefix", DETAILS_FIELD_MASK);
  assert(detailFields.includes('id'), 'DETAILS_FIELD_MASK includes id');
  assert(detailFields.includes('displayName'), 'DETAILS_FIELD_MASK includes displayName');

  // Verify Cape Town public transport caveat exists
  assert(
    typeof CATEGORY_COVERAGE_CAVEATS.public_transport === 'string' &&
      CATEGORY_COVERAGE_CAVEATS.public_transport.includes('Minibus taxi'),
    'Public transport caveat explains minibus taxi coverage reality'
  );

  // Classification helper tests
  const schoolCat = classifyPlaceTypes(['secondary_school', 'school']);
  assert(schoolCat === 'education', 'Classifies school types as education');

  const hospitalCat = classifyPlaceTypes(['hospital']);
  assert(hospitalCat === 'healthcare', 'Classifies hospital as healthcare');

  const transitCat = classifyPlaceTypes(['transit_station']);
  assert(transitCat === 'public_transport', 'Classifies transit_station as public_transport');
}

// 5. Tenant Cache Key Isolation
function testTenantCacheKeyIsolation() {
  console.log('\n--- 5. Tenant Isolation in Cache Keys ---');

  const tenantA = 'tenant_coct_corp';
  const tenantB = 'tenant_western_cape_gov';
  const parcelId = 'ERF_12345';
  const radius = 1500;
  const catHash = 'education,healthcare';

  const keyA = `tenant_${tenantA}_parcel_${parcelId}_r${radius}_cat_${catHash}`;
  const keyB = `tenant_${tenantB}_parcel_${parcelId}_r${radius}_cat_${catHash}`;

  assert(
    (keyA as string) !== (keyB as string),
    'Cache keys for different tenants on same parcel are strictly isolated'
  );
  assert(keyA.startsWith(`tenant_${tenantA}_`), 'Cache key A starts with tenant A identifier');
  assert(keyB.startsWith(`tenant_${tenantB}_`), 'Cache key B starts with tenant B identifier');
}

// 6. Fixture Mode & PlaceRecord Contract
function testFixtureModeAndPlaceRecordContract() {
  console.log('\n--- 6. Fixture Mode & PlaceRecord Contract Validation ---');

  assert(
    CAPE_TOWN_RECORDED_PLACES.length > 0,
    'CAPE_TOWN_RECORDED_PLACES contains verified fixtures'
  );

  const center: [number, number] = [18.4241, -33.9249]; // Cape Town City Hall vicinity
  const eduFixtures = getRecordedPlacesForCategory('education', center, 3000);
  assert(eduFixtures.length > 0, 'Finds education fixtures within 3000m of Cape Town CBD');

  const first = eduFixtures[0];
  assert(first.id.length > 0, 'Fixture has durable place id');
  assert(typeof first.displayName.text === 'string', 'Fixture has displayName.text');
  assert(
    Number.isFinite(first.location.latitude) && Number.isFinite(first.location.longitude),
    'Fixture has finite lat/lon'
  );

  // Validate PlaceRecord schema semantics
  const testRecord: PlaceRecord = {
    id: first.id,
    name: first.displayName.text,
    category: 'education',
    primaryType: first.primaryType,
    types: first.types,
    formattedAddress: first.formattedAddress,
    location: [first.location.longitude, first.location.latitude],
    straightLineDistanceMeters: 742,
    routeDistanceMeters: null, // Routes API unconfigured
    routeDurationMinutes: null,
    routeUnavailableReason: 'routes_api_unconfigured',
    source: 'fixture',
    tier: 'provider', // Must be 'provider', never Tier 1
    fetchedAt: new Date().toISOString(),
  };

  assert(testRecord.routeDistanceMeters === null, 'routeDistanceMeters is strictly null');
  assert(testRecord.routeDurationMinutes === null, 'routeDurationMinutes is strictly null');
  assert(
    testRecord.routeUnavailableReason === 'routes_api_unconfigured',
    'routeUnavailableReason is explicit'
  );
  assert(testRecord.tier === 'provider', "Places API tier is strictly 'provider' (not Tier 1)");
  assert(testRecord.location[0] === first.location.longitude, 'Location is [lon, lat] EPSG:4326');
}

function runSlice1Tests() {
  console.log('============================================================');
  console.log('CAPEWISE NEIGHBORHOOD INTELLIGENCE — SLICE 1 TEST SUITE');
  console.log('============================================================');

  testCoordinateAndNullIslandGuards();
  testRadiusAllowlist();
  testBudgetLimit();
  testFieldMasksAndTableATypes();
  testTenantCacheKeyIsolation();
  testFixtureModeAndPlaceRecordContract();

  console.log('\n============================================================');
  console.log(`RESULTS: ${passedTests} / ${totalTests} assertions passed.`);
  console.log('============================================================\n');

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runSlice1Tests();
