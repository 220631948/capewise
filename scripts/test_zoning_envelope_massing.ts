/**
 * ============================================================
 * FILE: scripts/test_zoning_envelope_massing.ts
 * PURPOSE:
 *   Comprehensive automated test suite validating the City of Cape Town
 *   Development Management Scheme (DMS) Statutory Zoning Parameters Engine,
 *   3D Massing Building Envelope generator, GFA calculations with statutory
 *   capping, EPSG:4326 spatial safety invariants, Null-Island [0,0] rejection,
 *   and deterministic 5 Retreat Rd (Erf 1029, Cafda Village) massing.
 *
 * RESPONSIBILITIES:
 *   - Validate DMS statutory parameters lookup across SR1, SR2, GR2, GB1, GB7, MU2, GI1
 *   - Validate mathematical accuracy of GFA = parcelArea * floorFactor and statutory caps
 *   - Validate site coverage footprint and storeys estimation logic
 *   - Enforce strict rejection of Null-Island [0,0], NaN, infinite, and out-of-bounds coords
 *   - Enforce strict topology rejection for degenerate or unclosed polygon rings
 *   - Verify deterministic 3D massing feature generation for 5 Retreat Rd (Erf 1029)
 *   - Verify dynamic camera tilt and perspective coordination contracts (45° / 0°)
 *
 * ARCHITECTURE ROLE:
 *   Continuous integration quality gate for 3D massing and zoning invariants,
 *   runnable via: npx tsx scripts/test_zoning_envelope_massing.ts
 *
 * KEY ELEMENTS:
 *   - runAllTests() test runner
 *   - Statutory zoning parameters lookup assertions
 *   - GFA calculation & statutory clamping assertions
 *   - Geometry topology & spatial exception assertions
 *   - 5 Retreat Rd (Erf 1029) regression fixture assertions
 *   - Camera perspective coordination assertions
 *
 * DEPENDENCIES:
 *   - @/services/ZoningEnvelopeMassingService
 *
 * DATA FLOW:
 *   Input:
 *     CoCT zoning codes, parcel dimensions, geometry fixtures, corrupted geometries
 *   Output:
 *     Pass/Fail assertions with exit code 0 on complete victory
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Created for 3D Massing & Statutory Zoning Envelope milestone
 *
 * AI AGENT NOTES:
 *   - WGS84 EPSG:4326 coordinate order is strictly [longitude, latitude]
 *   - All assertions must be deterministic and run without remote network reliance
 * ============================================================
 */

import {
  getDmsZoningParams,
  calculateStatutoryBulk,
  createZoningEnvelopeFeature,
  assertValidGeometry,
  validateCoordinateTuple,
  get3DMassingCameraConfig,
  get2DOverviewCameraConfig,
  SpatialThresholdFailure,
  SpatialBoundaryFailure,
  ZoningEnvelopeGeometryError,
  DMS_STATUTORY_DISCLAIMER,
} from '../src/services/ZoningEnvelopeMassingService.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${testName}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${testName}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

async function runTests() {
  console.log('\n======================================================');
  console.log('  CAPEWISE — 3D MASSING & STATUTORY ZONING ENVELOPE TESTS');
  console.log('======================================================\n');

  // -------------------------------------------------------------------------
  // 1. DMS Statutory Zoning Parameters Lookup & Scheme Verification
  // -------------------------------------------------------------------------
  console.log('[1] DMS Statutory Zoning Parameters Lookup across Base Zones');

  // Single Residential 1 (SR1)
  const sr1 = getDmsZoningParams('SR1');
  assert(sr1.code === 'SR1', 'SR1 zone code resolved');
  assert(sr1.maxPermissibleHeightMeters === 10.0, 'SR1 max height to wall plate is 10.0m');
  assert(sr1.maxPermissibleHeightRoofMeters === 11.0, 'SR1 max height to roof pitch is 11.0m');
  assert(sr1.floorFactor === 1.0, 'SR1 floor factor is 1.0');
  assert(sr1.maxFloorSpaceCapM2 === 1500, 'SR1 statutory max floor space capped at 1500m²');
  assert(sr1.maxCoveragePercent === 50, 'SR1 max site coverage is 50%');
  assert(sr1.setbacks.streetMeters === 3.5, 'SR1 street setback is 3.5m');
  assert(sr1.setbacks.commonBoundaryMeters === 1.5, 'SR1 common boundary setback is 1.5m');
  assert(sr1.setbacks.rearMeters === 3.0, 'SR1 rear setback is 3.0m');

  // Single Residential 2 (SR2)
  const sr2 = getDmsZoningParams('SR2');
  assert(sr2.code === 'SR2', 'SR2 zone code resolved');
  assert(sr2.maxPermissibleHeightMeters === 8.0, 'SR2 max height to wall plate is 8.0m');
  assert(sr2.maxPermissibleHeightRoofMeters === 9.0, 'SR2 max height overall is 9.0m');
  assert(sr2.maxCoveragePercent === 75, 'SR2 max site coverage is 75%');
  assert(sr2.setbacks.streetMeters === 1.0, 'SR2 street setback is 1.0m');
  assert(sr2.setbacks.commonBoundaryMeters === 1.0, 'SR2 common boundary setback is 1.0m');

  // General Residential 2 (GR2)
  const gr2 = getDmsZoningParams('GR2');
  assert(gr2.code === 'GR2', 'GR2 zone code resolved');
  assert(gr2.maxPermissibleHeightMeters === 15.0, 'GR2 max permissible height is 15.0m');
  assert(gr2.floorFactor === 1.0, 'GR2 floor factor is 1.0');
  assert(gr2.maxCoveragePercent === 60, 'GR2 max site coverage is 60%');
  assert(gr2.setbacks.streetMeters === 4.5, 'GR2 street setback is 4.5m');
  assert(gr2.setbacks.commonBoundaryMeters === 4.5, 'GR2 common boundary setback is 4.5m');

  // General Business 1 (GB1)
  const gb1 = getDmsZoningParams('GB1');
  assert(gb1.code === 'GB1', 'GB1 zone code resolved');
  assert(gb1.maxPermissibleHeightMeters === 15.0, 'GB1 max height is 15.0m');
  assert(gb1.floorFactor === 1.5, 'GB1 floor factor is 1.5');
  assert(gb1.maxCoveragePercent === 100, 'GB1 max site coverage is 100%');
  assert(gb1.setbacks.streetMeters === 0.0, 'GB1 zero-line street setback (active retail edge)');
  assert(gb1.setbacks.commonBoundaryMeters === 0.0, 'GB1 zero-line common boundary up to 10m');

  // General Business 7 (GB7)
  const gb7 = getDmsZoningParams('GB7');
  assert(gb7.code === 'GB7', 'GB7 zone code resolved');
  assert(gb7.maxPermissibleHeightMeters === 60.0, 'GB7 max permissible height is 60.0m+');
  assert(gb7.floorFactor === 12.0, 'GB7 floor factor is 12.0');
  assert(gb7.maxCoveragePercent === 100, 'GB7 max site coverage is 100%');
  assert(gb7.setbacks.streetMeters === 0.0, 'GB7 zero-line street setback');

  // Mixed Use 2 (MU2)
  const mu2 = getDmsZoningParams('MU2');
  assert(mu2.code === 'MU2', 'MU2 zone code resolved');
  assert(mu2.maxPermissibleHeightMeters === 25.0, 'MU2 max permissible height is 25.0m');
  assert(mu2.floorFactor === 2.5, 'MU2 floor factor is 2.5');
  assert(mu2.maxCoveragePercent === 75, 'MU2 max site coverage is 75%');
  assert(mu2.setbacks.streetMeters === 0.0, 'MU2 street setback is 0.0m');
  assert(mu2.setbacks.commonBoundaryMeters === 0.0, 'MU2 common boundary zero-line up to 12m');

  // General Industrial 1 (GI1)
  const gi1 = getDmsZoningParams('GI1');
  assert(gi1.code === 'GI1', 'GI1 zone code resolved');
  assert(gi1.maxPermissibleHeightMeters === 18.0, 'GI1 max permissible height is 18.0m');
  assert(gi1.floorFactor === 1.5, 'GI1 floor factor is 1.5');
  assert(gi1.maxCoveragePercent === 75, 'GI1 max site coverage is 75%');
  assert(gi1.setbacks.streetMeters === 5.0, 'GI1 street setback is 5.0m');
  assert(gi1.setbacks.commonBoundaryMeters === 3.0, 'GI1 common boundary setback is 3.0m');

  // Additional base zones coverage
  const gr1 = getDmsZoningParams('GR1');
  assert(
    gr1.floorFactor === 0.7 && gr1.maxPermissibleHeightMeters === 10.0,
    'GR1 floor factor 0.7 and 10.0m height'
  );

  const gi2 = getDmsZoningParams('GI2');
  assert(
    gi2.floorFactor === 2.0 && gi2.maxPermissibleHeightMeters === 25.0,
    'GI2 floor factor 2.0 and 25.0m height'
  );

  // Fallback resilience
  const unknownZone = getDmsZoningParams('XYZ_UNKNOWN_CODE');
  assert(unknownZone.code === 'SR1', 'Unknown zoning string safely defaults to SR1');

  // -------------------------------------------------------------------------
  // 2. Statutory GFA Calculation & Absolute Capping Invariants
  // -------------------------------------------------------------------------
  console.log('\n[2] GFA Mathematical Accuracy & Statutory Capping Invariants');

  // Uncapped calculations: GFA = parcelAreaM2 * floorFactor
  const gr2Bulk = calculateStatutoryBulk({ parcelAreaM2: 1200, zoningCode: 'GR2' });
  assert(gr2Bulk.gfaM2 === 1200, `GR2 1200m² * 1.0 = ${gr2Bulk.gfaM2} m² GFA`);
  assert(gr2Bulk.isFloorSpaceCapped === false, 'GR2 is not floor-space capped');
  assert(gr2Bulk.maxCoverageFootprintM2 === 720, 'GR2 1200m² @ 60% coverage = 720m² footprint');

  const gb1Bulk = calculateStatutoryBulk({ parcelAreaM2: 2000, zoningCode: 'GB1' });
  assert(gb1Bulk.gfaM2 === 3000, `GB1 2000m² * 1.5 = ${gb1Bulk.gfaM2} m² GFA`);
  assert(gb1Bulk.maxCoverageFootprintM2 === 2000, 'GB1 2000m² @ 100% coverage = 2000m² footprint');

  const gb7Bulk = calculateStatutoryBulk({ parcelAreaM2: 1500, zoningCode: 'GB7' });
  assert(gb7Bulk.gfaM2 === 18000, `GB7 1500m² * 12.0 = ${gb7Bulk.gfaM2} m² GFA`);

  const mu2Bulk = calculateStatutoryBulk({ parcelAreaM2: 800, zoningCode: 'MU2' });
  assert(mu2Bulk.gfaM2 === 2000, `MU2 800m² * 2.5 = ${mu2Bulk.gfaM2} m² GFA`);
  assert(mu2Bulk.maxCoverageFootprintM2 === 600, 'MU2 800m² @ 75% coverage = 600m² footprint');

  const gi1Bulk = calculateStatutoryBulk({ parcelAreaM2: 3000, zoningCode: 'GI1' });
  assert(gi1Bulk.gfaM2 === 4500, `GI1 3000m² * 1.5 = ${gi1Bulk.gfaM2} m² GFA`);

  // SR1 Statutory Cap Verification:
  // SR1 has DMS statutory maximum floor space of 1500 m²
  const sr1UnderCap = calculateStatutoryBulk({ parcelAreaM2: 600, zoningCode: 'SR1' });
  assert(sr1UnderCap.gfaM2 === 600, 'SR1 600m² parcel has 600m² GFA (below cap)');
  assert(sr1UnderCap.isFloorSpaceCapped === false, 'SR1 600m² isFloorSpaceCapped is false');

  const sr1ExactCap = calculateStatutoryBulk({ parcelAreaM2: 1500, zoningCode: 'SR1' });
  assert(sr1ExactCap.gfaM2 === 1500, 'SR1 1500m² parcel has 1500m² GFA (exact cap)');
  assert(sr1ExactCap.isFloorSpaceCapped === false, 'SR1 1500m² isFloorSpaceCapped is false');

  const sr1ExceedCap = calculateStatutoryBulk({ parcelAreaM2: 2400, zoningCode: 'SR1' });
  assert(sr1ExceedCap.uncappedGfaM2 === 2400, 'SR1 uncapped GFA correctly registers 2400m²');
  assert(sr1ExceedCap.gfaM2 === 1500, 'SR1 2400m² parcel GFA is clamped to statutory 1500m² cap');
  assert(sr1ExceedCap.isFloorSpaceCapped === true, 'SR1 2400m² isFloorSpaceCapped is true');

  const sr1LargeErf = calculateStatutoryBulk({ parcelAreaM2: 5000, zoningCode: 'SR1' });
  assert(
    sr1LargeErf.gfaM2 === 1500,
    'SR1 5000m² mega-parcel GFA is clamped to statutory 1500m² cap'
  );
  assert(sr1LargeErf.isFloorSpaceCapped === true, 'SR1 5000m² isFloorSpaceCapped is true');

  // Roof vs wall plate height options
  const sr1Roof = calculateStatutoryBulk({
    parcelAreaM2: 500,
    zoningCode: 'SR1',
    heightOption: 'roof',
  });
  assert(sr1Roof.maxPermissibleHeightRoofMeters === 11.0, 'SR1 roof option resolves 11.0m limit');

  // Invalid area rejection
  let invalidAreaBlocked = false;
  try {
    calculateStatutoryBulk({ parcelAreaM2: -100, zoningCode: 'SR1' });
  } catch (err) {
    if (err instanceof SpatialBoundaryFailure) {
      invalidAreaBlocked = true;
    }
  }
  assert(invalidAreaBlocked, 'Negative parcel area throws SpatialBoundaryFailure');

  // -------------------------------------------------------------------------
  // 3. Strict Spatial Safety & Geometry Invariants
  // -------------------------------------------------------------------------
  console.log('\n[3] Spatial Coordinate & Ring Topology Invariant Audits');

  // Test 3.1: Null-Island [0,0] strict rejection
  let nullIslandTupleBlocked = false;
  try {
    validateCoordinateTuple([0, 0]);
  } catch (err: any) {
    if (err instanceof SpatialThresholdFailure && err.code === 'null-island-rejected') {
      nullIslandTupleBlocked = true;
    }
  }
  assert(
    nullIslandTupleBlocked,
    'Null-Island [0,0] coordinate tuple strictly rejected with SpatialThresholdFailure'
  );

  // Near Null-Island rejection
  let epsilonNullBlocked = false;
  try {
    validateCoordinateTuple([1e-9, 1e-9]);
  } catch (err) {
    if (err instanceof SpatialThresholdFailure) {
      epsilonNullBlocked = true;
    }
  }
  assert(
    epsilonNullBlocked,
    'Epsilon Null-Island coordinates strictly rejected with SpatialThresholdFailure'
  );

  // Test 3.2: NaN, Infinite, and Out-of-bounds coordinate rejection
  let nanLngBlocked = false;
  try {
    validateCoordinateTuple([NaN, -34.05]);
  } catch (err) {
    if (err instanceof SpatialBoundaryFailure) {
      nanLngBlocked = true;
    }
  }
  assert(nanLngBlocked, 'NaN longitude throws SpatialBoundaryFailure');

  let nanLatBlocked = false;
  try {
    validateCoordinateTuple([18.42, NaN]);
  } catch (err) {
    if (err instanceof SpatialBoundaryFailure) {
      nanLatBlocked = true;
    }
  }
  assert(nanLatBlocked, 'NaN latitude throws SpatialBoundaryFailure');

  let oobLngBlocked = false;
  try {
    validateCoordinateTuple([195.0, -34.05]);
  } catch (err) {
    if (err instanceof SpatialBoundaryFailure) {
      oobLngBlocked = true;
    }
  }
  assert(oobLngBlocked, 'Out-of-bounds longitude (> 180) throws SpatialBoundaryFailure');

  let oobLatBlocked = false;
  try {
    validateCoordinateTuple([18.42, -95.0]);
  } catch (err) {
    if (err instanceof SpatialBoundaryFailure) {
      oobLatBlocked = true;
    }
  }
  assert(oobLatBlocked, 'Out-of-bounds latitude (< -90) throws SpatialBoundaryFailure');

  // Test 3.3: Geometry Topology Validation
  // Valid polygon
  const cleanPoly = {
    type: 'Polygon',
    coordinates: [
      [
        [18.4875, -34.0545],
        [18.4879, -34.0545],
        [18.4879, -34.0549],
        [18.4875, -34.0549],
        [18.4875, -34.0545],
      ],
    ],
  };
  const verifiedPoly = assertValidGeometry(cleanPoly);
  assert(verifiedPoly.type === 'Polygon', 'Clean polygon passes geometry topology validation');

  // Degenerate ring (< 4 points)
  let degenerateRingBlocked = false;
  try {
    assertValidGeometry({
      type: 'Polygon',
      coordinates: [
        [
          [18.4875, -34.0545],
          [18.4879, -34.0545],
          [18.4875, -34.0545],
        ],
      ],
    });
  } catch (err) {
    if (err instanceof ZoningEnvelopeGeometryError) {
      degenerateRingBlocked = true;
    }
  }
  assert(
    degenerateRingBlocked,
    'Degenerate ring (< 4 points) strictly rejected with ZoningEnvelopeGeometryError'
  );

  // Unclosed ring (first != last)
  let unclosedRingBlocked = false;
  try {
    assertValidGeometry({
      type: 'Polygon',
      coordinates: [
        [
          [18.4875, -34.0545],
          [18.4879, -34.0545],
          [18.4879, -34.0549],
          [18.4875, -34.0549], // Missing closing vertex identical to first
        ],
      ],
    });
  } catch (err) {
    if (err instanceof ZoningEnvelopeGeometryError) {
      unclosedRingBlocked = true;
    }
  }
  assert(
    unclosedRingBlocked,
    'Unclosed ring (first != last) strictly rejected with ZoningEnvelopeGeometryError'
  );

  // Null Island inside geometry
  let nullIslandGeomBlocked = false;
  try {
    assertValidGeometry({
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [18.4879, -34.0545],
          [18.4879, -34.0549],
          [18.4875, -34.0549],
          [0, 0],
        ],
      ],
    });
  } catch (err) {
    if (err instanceof SpatialThresholdFailure) {
      nullIslandGeomBlocked = true;
    }
  }
  assert(
    nullIslandGeomBlocked,
    'Null-Island [0,0] within geometry coordinates throws SpatialThresholdFailure'
  );

  // -------------------------------------------------------------------------
  // 4. Deterministic Bulk Calculations for 5 Retreat Rd (Erf 1029, Cafda Village)
  // -------------------------------------------------------------------------
  console.log('\n[4] Deterministic Regression Property Audit — 5 Retreat Rd (Erf 1029)');

  const retreatRdParcel = {
    id: 'cct-1029',
    erfNumber: '1029',
    address: '5 Retreat Road, Cafda Village, Cape Town',
    areaSqm: 540,
    zoning: 'SR1',
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [18.4875, -34.0545],
          [18.4879, -34.0545],
          [18.4879, -34.0549],
          [18.4875, -34.0549],
          [18.4875, -34.0545],
        ],
      ],
    },
  };

  const retreatEnvelopeFeature = createZoningEnvelopeFeature(retreatRdParcel);

  assert(
    retreatEnvelopeFeature.type === 'Feature',
    '5 Retreat Rd 3D envelope is a GeoJSON Feature'
  );
  assert(retreatEnvelopeFeature.properties.erfNumber === '1029', '5 Retreat Rd erfNumber is 1029');
  assert(retreatEnvelopeFeature.properties.zoningCode === 'SR1', '5 Retreat Rd zoning is SR1');
  assert(
    retreatEnvelopeFeature.properties.height === 10.0,
    '5 Retreat Rd statutory massing height is 10.0m'
  );
  assert(
    retreatEnvelopeFeature.properties.baseHeight === 0,
    '5 Retreat Rd massing baseHeight is 0'
  );
  assert(retreatEnvelopeFeature.properties.floorFactor === 1.0, '5 Retreat Rd floor factor is 1.0');
  assert(
    retreatEnvelopeFeature.properties.gfaM2 === 540,
    '5 Retreat Rd statutory GFA is exactly 540m²'
  );
  assert(
    retreatEnvelopeFeature.properties.isFloorSpaceCapped === false,
    '5 Retreat Rd is under 1500m² floor space cap'
  );
  assert(
    retreatEnvelopeFeature.properties.maxCoveragePercent === 50,
    '5 Retreat Rd max site coverage is 50%'
  );
  assert(
    retreatEnvelopeFeature.properties.maxCoverageFootprintM2 === 270,
    '5 Retreat Rd max site coverage footprint is 270m²'
  );
  assert(
    retreatEnvelopeFeature.properties.estimatedStoreys === 3,
    '5 Retreat Rd estimated storeys is 3'
  );
  assert(
    retreatEnvelopeFeature.properties.setbacks.streetMeters === 3.5,
    '5 Retreat Rd street building line is 3.5m'
  );
  assert(
    retreatEnvelopeFeature.properties.setbacks.commonBoundaryMeters === 1.5,
    '5 Retreat Rd common setback is 1.5m'
  );
  assert(
    retreatEnvelopeFeature.properties.setbacks.rearMeters === 3.0,
    '5 Retreat Rd rear setback is 3.0m'
  );

  // Brand styling verification
  assert(
    retreatEnvelopeFeature.properties.color === '#0e98d9',
    '3D envelope color uses brand cyan (#0e98d9)'
  );
  assert(
    retreatEnvelopeFeature.properties.opacity === 0.45,
    '3D envelope opacity is calibrated to 0.45'
  );
  assert(
    retreatEnvelopeFeature.properties.edgeColor === '#0284c7',
    '3D envelope edge highlight uses #0284c7'
  );
  assert(retreatEnvelopeFeature.properties.edgeWidth === 2.5, '3D envelope edge width is 2.5px');

  // Statutory disclaimer verification
  assert(
    retreatEnvelopeFeature.properties.statutoryDisclaimer.includes(
      'City of Cape Town Development Management Scheme (DMS)'
    ),
    'Statutory disclaimer cites City of Cape Town Development Management Scheme'
  );

  // -------------------------------------------------------------------------
  // 5. Dynamic Camera Tilt & Perspective Coordination Contracts
  // -------------------------------------------------------------------------
  console.log('\n[5] Dynamic Camera Coordination (3D Massing 45° vs 2D Overview 0°)');

  const retreatCenter: [number, number] = [18.4877, -34.0547];
  const massingCamera = get3DMassingCameraConfig(retreatCenter);
  assert(massingCamera.pitch === 45, '3D Massing camera config specifies 45° pitch');
  assert(massingCamera.bearing === -15, '3D Massing camera config specifies -15° bearing tilt');
  assert(
    massingCamera.center?.[0] === 18.4877 && massingCamera.center?.[1] === -34.0547,
    '3D Massing camera config is centered on selected parcel coordinates'
  );

  const overviewCamera = get2DOverviewCameraConfig();
  assert(overviewCamera.pitch === 0, '2D Overview camera resets pitch to 0° (top-down view)');
  assert(overviewCamera.bearing === 0, '2D Overview camera resets bearing to 0°');

  // Camera coordinate validation rejects Null Island
  let nullIslandCameraBlocked = false;
  try {
    get3DMassingCameraConfig([0, 0]);
  } catch (err) {
    if (err instanceof SpatialThresholdFailure) {
      nullIslandCameraBlocked = true;
    }
  }
  assert(
    nullIslandCameraBlocked,
    'Camera coordination rejects Null-Island coordinates with SpatialThresholdFailure'
  );

  // -------------------------------------------------------------------------
  // 6. Statutory Setback Offsets & Buildable Footprint Massing
  // -------------------------------------------------------------------------
  console.log('\n[6] Statutory Setback Offsets & Buildable Footprint Massing');

  const setbackEnvelope = createZoningEnvelopeFeature({
    ...retreatRdParcel,
    applySetbacks: true,
  });

  assert(setbackEnvelope.type === 'Feature', 'Setback envelope is a GeoJSON Feature');
  assert(setbackEnvelope.properties.appliedSetbacks === true, 'appliedSetbacks flag is true');
  assert(
    typeof setbackEnvelope.properties.buildableAreaSqm === 'number',
    'buildableAreaSqm is calculated'
  );
  assert(
    (setbackEnvelope.properties.buildableAreaSqm as number) > 0,
    'buildableAreaSqm is positive'
  );
  assert(
    (setbackEnvelope.properties.buildableAreaSqm as number) < 1640,
    'buildableAreaSqm is less than total polygon geometry extent'
  );
  assert(
    typeof setbackEnvelope.properties.coveragePermittedSqm === 'number',
    'coveragePermittedSqm is calculated'
  );
  assert(
    typeof setbackEnvelope.properties.sterilizedAreaSqm === 'number',
    'sterilizedAreaSqm is calculated'
  );
  assert(
    typeof setbackEnvelope.properties.sterilizedPct === 'number',
    'sterilizedPct is calculated'
  );
  assert(
    setbackEnvelope.geometry.type === 'Polygon' || setbackEnvelope.geometry.type === 'MultiPolygon',
    'Setback geometry is valid Polygon or MultiPolygon'
  );

  console.log('\n======================================================');
  console.log(`  TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log('======================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test runner exception:', err);
  process.exit(1);
});
