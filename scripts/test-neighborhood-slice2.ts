/**
 * ============================================================
 * FILE: scripts/test-neighborhood-slice2.ts
 * PURPOSE:
 *   Automated test suite verifying Slice 2: Spatial and Accessibility
 *   Computation for CapeWise Neighborhood Profile & Accessibility
 *   Intelligence.
 *
 * RESPONSIBILITIES:
 *   - Test representative point extraction from GeoJSON Polygon / MultiPolygon
 *   - Test Turf search buffer circle generation with WGS84 properties
 *   - Test Turf straight-line distance calculation against known distances
 *   - Test category summaries generation and sorting by proximity
 *   - Test nearest category indicators (zero composite scores, raw metrics)
 *   - Test route distance semantics (null with 'routes_api_unconfigured')
 *   - Test MapLibre Point FeatureCollection generation
 *   - Test structured EvidenceItem emission (Tier 0 and provider tier)
 *
 * ARCHITECTURE ROLE:
 *   Verification gate for Slice 2 before proceeding to Slice 3.
 *   Run via `npx tsx scripts/test-neighborhood-slice2.ts`.
 *
 * KEY ELEMENTS:
 *   - runSlice2Tests runner
 *   - testRepresentativePointExtraction
 *   - testBufferCircleGeneration
 *   - testDistanceCalculations
 *   - testCategorySummariesAndNearestIndicators
 *   - testRouteSemanticsEnforcement
 *   - testMapLibreGeoJsonGeneration
 *   - testEvidenceEmission
 *
 * DEPENDENCIES:
 *   - src/services/neighborhoodProfile
 *   - src/types/neighborhood
 *   - src/services/neighborhood/fixtures
 *
 * DATA FLOW:
 *   Input: Cape Town parcel geometries, CBD coordinates, fixture POIs
 *   Output: Terminal assertion reports, exits with code 0 on all pass
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Slice 2 verification gate.
 *
 * AI AGENT NOTES:
 *   - Verifies that no weighted composite score is computed in v1.
 * ============================================================
 */

import type { Feature, Polygon, MultiPolygon } from 'geojson';
import {
  extractRepresentativePoint,
  generateSearchBufferCircle,
  calculateStraightLineDistanceMeters,
  buildCategorySummaries,
  buildNearestCategoryIndicators,
  buildAmenityGeoJson,
  calculateNeighborhoodProfile,
} from '../src/services/neighborhoodProfile';
import { PlaceRecord } from '../src/types/neighborhood';
import { CAPE_TOWN_RECORDED_PLACES } from '../src/services/neighborhood/fixtures';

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

// 1. Representative Point Extraction from Geometry
function testRepresentativePointExtraction() {
  console.log('\n--- 1. Representative Point Extraction (Turf pointOnFeature) ---');

  // Direct coordinate pair [lon, lat]
  const ptCoord = extractRepresentativePoint([18.4241, -33.9249]);
  assert(
    ptCoord[0] === 18.4241 && ptCoord[1] === -33.9249,
    'Extracts coordinate from direct [lon, lat] array'
  );

  // GeoJSON Polygon (Cape Town City Hall parcel box)
  const polygonFeature: Feature<Polygon> = {
    type: 'Feature',
    properties: { erf: '1234' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.424, -33.925],
          [18.426, -33.925],
          [18.426, -33.926],
          [18.424, -33.926],
          [18.424, -33.925],
        ],
      ],
    },
  };

  const polyPoint = extractRepresentativePoint(polygonFeature);
  assert(
    polyPoint[0] >= 18.424 &&
      polyPoint[0] <= 18.426 &&
      polyPoint[1] >= -33.926 &&
      polyPoint[1] <= -33.925,
    'Representative point lies within Polygon boundary box'
  );

  // GeoJSON MultiPolygon
  const multiPolyFeature: Feature<MultiPolygon> = {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [18.424, -33.925],
            [18.426, -33.925],
            [18.426, -33.926],
            [18.424, -33.926],
            [18.424, -33.925],
          ],
        ],
      ],
    },
  };
  const multiPoint = extractRepresentativePoint(multiPolyFeature);
  assert(
    Number.isFinite(multiPoint[0]) && Number.isFinite(multiPoint[1]),
    'Extracts valid point from MultiPolygon'
  );
}

// 2. Search Buffer Circle Generation
function testBufferCircleGeneration() {
  console.log('\n--- 2. Turf Search Buffer Circle Generation ---');

  const center: [number, number] = [18.4241, -33.9249];
  const circle800 = generateSearchBufferCircle(center, 800);
  assert(circle800.type === 'Feature', 'Returns a GeoJSON Feature');
  assert(circle800.geometry.type === 'Polygon', 'Geometry is a Polygon');
  assert(
    circle800.geometry.coordinates[0].length > 20,
    'Polygon has smooth circle coordinates ring'
  );
  assert(circle800.properties?.radiusMeters === 800, 'Carries radiusMeters property');

  const circle1500 = generateSearchBufferCircle(center, 1500);
  assert(circle1500.properties?.radiusMeters === 1500, 'Generates 1500m circle');

  const circle3000 = generateSearchBufferCircle(center, 3000);
  assert(circle3000.properties?.radiusMeters === 3000, 'Generates 3000m circle');

  // Invalid radius rejected
  try {
    generateSearchBufferCircle(center, 500 as any);
    assert(false, 'Rejects invalid radius 500m');
  } catch (err: any) {
    assert(err.message.includes('Invalid radius'), 'Rejects non-allowlisted radius');
  }
}

// 3. Distance Calculations
function testDistanceCalculations() {
  console.log('\n--- 3. Straight-Line Geodesic Distance Calculations ---');

  // Cape Town City Hall to Cape Town Railway Station (~370m)
  const cityHall: [number, number] = [18.4247, -33.9255];
  const station: [number, number] = [18.4262, -33.9224];

  const distMeters = calculateStraightLineDistanceMeters(cityHall, station);
  assert(
    distMeters >= 300 && distMeters <= 450,
    `Calculates accurate distance (~370m, got ${distMeters}m)`
  );

  // Same point distance is 0
  const zeroDist = calculateStraightLineDistanceMeters(cityHall, cityHall);
  assert(zeroDist === 0, 'Distance from point to itself is 0 meters');
}

// 4. Category Summaries & Nearest Category Indicators
function testCategorySummariesAndNearestIndicators() {
  console.log('\n--- 4. Category Summaries & Nearest Category Indicators ---');

  const center: [number, number] = [18.4241, -33.9249];

  // Convert raw fixtures to PlaceRecord array
  const samplePlaces: PlaceRecord[] = CAPE_TOWN_RECORDED_PLACES.map((p) => {
    const dist = calculateStraightLineDistanceMeters(center, [
      p.location.longitude,
      p.location.latitude,
    ]);
    const cat =
      p.primaryType === 'secondary_school' || p.primaryType === 'school'
        ? 'education'
        : p.primaryType === 'hospital' || p.primaryType === 'pharmacy'
          ? 'healthcare'
          : p.primaryType === 'train_station' || p.primaryType === 'bus_station'
            ? 'public_transport'
            : p.primaryType === 'park'
              ? 'parks'
              : p.primaryType === 'supermarket' || p.primaryType === 'shopping_mall'
                ? 'shopping'
                : p.primaryType === 'cafe'
                  ? 'food'
                  : p.primaryType === 'city_hall'
                    ? 'government'
                    : p.primaryType === 'gym'
                      ? 'recreation'
                      : 'emergency_services';

    return {
      id: p.id,
      name: p.displayName.text,
      category: cat,
      primaryType: p.primaryType,
      types: p.types,
      formattedAddress: p.formattedAddress,
      location: [p.location.longitude, p.location.latitude],
      straightLineDistanceMeters: dist,
      routeDistanceMeters: null,
      routeDurationMinutes: null,
      routeUnavailableReason: 'routes_api_unconfigured',
      source: 'fixture',
      tier: 'provider',
      fetchedAt: new Date().toISOString(),
    };
  });

  const summaries = buildCategorySummaries(center, samplePlaces);
  assert(summaries.length === 9, 'Builds summaries for all 9 canonical categories');

  const eduSummary = summaries.find((s) => s.category === 'education');
  assert(Boolean(eduSummary && eduSummary.count > 0), 'Education category has places');
  assert(Boolean(eduSummary?.nearestPlace), 'Identifies nearest education place');
  assert(
    eduSummary?.nearestStraightLineDistanceMeters !== null,
    'Calculates nearest straight-line distance'
  );

  // Nearest Category Indicators (v1 has no composite score)
  const indicators = buildNearestCategoryIndicators(summaries);
  assert(indicators.length === 9, 'Returns indicators for all 9 categories');
  assert(
    (indicators[0] as any).compositeScore === undefined,
    'Does NOT contain compositeScore property'
  );
  assert(
    (indicators[0] as any).walkabilityScore === undefined,
    'Does NOT contain walkabilityScore property'
  );
  assert(
    indicators.every((i) => i.routeDistanceMeters === null),
    'Every indicator has routeDistanceMeters: null'
  );
  assert(
    indicators.every((i) => i.routeUnavailableReason === 'routes_api_unconfigured'),
    'Every indicator has routeUnavailableReason'
  );
}

// 5. Route Semantics Enforcement
function testRouteSemanticsEnforcement() {
  console.log('\n--- 5. Route Semantics Enforcement (No Fabricated Routes) ---');

  const center: [number, number] = [18.4241, -33.9249];
  const profile = calculateNeighborhoodProfile('ERF_9999', center, 1500, [], 'fixture');

  assert(profile.parcelId === 'ERF_9999', 'Carries correct parcelId');
  assert(profile.radiusMeters === 1500, 'Carries radiusMeters 1500');
  assert(
    profile.nearestIndicators.every((ind) => ind.routeDistanceMeters === null),
    'Strictly null route distance across all indicators'
  );
  assert(
    profile.categories.every((cat) => cat.routeDistanceMeters === null),
    'Strictly null route distance across all category summaries'
  );
}

// 6. MapLibre GeoJSON Point FeatureCollection Generation
function testMapLibreGeoJsonGeneration() {
  console.log('\n--- 6. MapLibre GeoJSON FeatureCollection Generation ---');

  const samplePlace: PlaceRecord = {
    id: 'places/1234',
    name: 'Sample Clinic',
    category: 'healthcare',
    primaryType: 'hospital',
    location: [18.4284, -33.9182],
    straightLineDistanceMeters: 550,
    routeDistanceMeters: null,
    routeDurationMinutes: null,
    routeUnavailableReason: 'routes_api_unconfigured',
    source: 'google-places',
    tier: 'provider',
    fetchedAt: new Date().toISOString(),
  };

  const geoJson = buildAmenityGeoJson([samplePlace]);
  assert(geoJson.type === 'FeatureCollection', 'Returns a GeoJSON FeatureCollection');
  assert(geoJson.features.length === 1, 'Contains 1 feature');
  assert(geoJson.features[0].geometry.type === 'Point', 'Geometry is a Point');
  assert(geoJson.features[0].geometry.coordinates[0] === 18.4284, 'Coordinates are [lon, lat]');
  assert(geoJson.features[0].properties.category === 'healthcare', 'Properties include category');
  assert(
    geoJson.features[0].properties.routeDistanceMeters === null,
    'Properties maintain routeDistanceMeters: null'
  );
}

// 7. Structured Evidence Emission
function testEvidenceEmission() {
  console.log('\n--- 7. Structured Evidence Records Emission ---');

  const center: [number, number] = [18.4241, -33.9249];
  const samplePlace: PlaceRecord = {
    id: 'places/test-school',
    name: 'Test Academy',
    category: 'education',
    primaryType: 'school',
    location: [18.4245, -33.925],
    straightLineDistanceMeters: 80,
    routeDistanceMeters: null,
    routeDurationMinutes: null,
    source: 'google-places',
    tier: 'provider',
    fetchedAt: new Date().toISOString(),
  };

  const profile = calculateNeighborhoodProfile(
    'ERF_TEST',
    center,
    1500,
    [samplePlace],
    'google-places'
  );

  assert(
    profile.evidence.length >= 2,
    'Emits at least Tier-0 distance and provider amenity evidence'
  );

  const straightLineEvidence = profile.evidence.find((e) => e.id.includes('ev-straightline'));
  assert(straightLineEvidence?.tier === 0, 'Straight-line calculation is Tier-0 evidence');
  assert(straightLineEvidence?.source === 'computed-turf', 'Straight-line source is computed-turf');

  const amenityEvidence = profile.evidence.find((e) => e.id.includes('ev-amenity-education'));
  assert(amenityEvidence?.tier === 'provider', "Google Places amenity is tier: 'provider'");
  assert(amenityEvidence?.source === 'google-places', 'Amenity source is google-places');
  assert(Boolean(amenityEvidence?.claim.includes('Test Academy')), 'Claim mentions Test Academy');
}

function runSlice2Tests() {
  console.log('============================================================');
  console.log('CAPEWISE NEIGHBORHOOD INTELLIGENCE — SLICE 2 TEST SUITE');
  console.log('============================================================');

  testRepresentativePointExtraction();
  testBufferCircleGeneration();
  testDistanceCalculations();
  testCategorySummariesAndNearestIndicators();
  testRouteSemanticsEnforcement();
  testMapLibreGeoJsonGeneration();
  testEvidenceEmission();

  console.log('\n============================================================');
  console.log(`RESULTS: ${passedTests} / ${totalTests} assertions passed.`);
  console.log('============================================================\n');

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runSlice2Tests();
