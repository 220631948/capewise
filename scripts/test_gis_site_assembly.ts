/**
 * ============================================================
 * FILE: scripts/test_gis_site_assembly.ts
 * PURPOSE:
 *   Deterministic test runner verifying multi-parcel site assembly,
 *   cadastral geometric union, CoCT DMS 2015 bulk calculations,
 *   and AI statutory feasibility offline fallback.
 *
 * RESPONSIBILITIES:
 *   - Test mergeParcelGeometries across adjacent parcel polygons
 *   - Test calculateScenarioBulk for CoCT statutory DMS 2015 zoning
 *   - Test computeScenarioComparison lift metrics
 *   - Test generateStatutoryFeasibility offline fallback model
 * ============================================================
 */

import {
  mergeParcelGeometries,
  calculateScenarioBulk,
  computeScenarioComparison,
  generateStatutoryFeasibility
} from '../src/services/siteAssemblyService';
import { SpatialComputationService } from '../src/services/SpatialComputationService';
import type { AssembledParcel } from '../src/types/siteAssembly';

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

async function runSiteAssemblyTests() {
  console.log('\n======================================================');
  console.log('  GEOVERITY / CAPEWISE — MULTI-PARCEL SITE ASSEMBLY AUDIT');
  console.log('======================================================\n');

  // Parcel Fixtures (Two adjacent 500m² residential erven in Cape Town CBD)
  const parcel1: AssembledParcel = {
    id: 'p1-erf1001',
    erfNumber: '1001',
    suburb: 'Cape Town City Centre',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'SR1',
    currentValuationZar: 2500000,
    geometry: {
      type: 'Feature',
      properties: { ERF_NO: '1001' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4200, -33.9200],
            [18.4210, -33.9200],
            [18.4210, -33.9210],
            [18.4200, -33.9210],
            [18.4200, -33.9200]
          ]
        ]
      }
    }
  };

  const parcel2: AssembledParcel = {
    id: 'p2-erf1002',
    erfNumber: '1002',
    suburb: 'Cape Town City Centre',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'SR1',
    currentValuationZar: 2500000,
    geometry: {
      type: 'Feature',
      properties: { ERF_NO: '1002' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4210, -33.9200],
            [18.4220, -33.9200],
            [18.4220, -33.9210],
            [18.4210, -33.9210],
            [18.4210, -33.9200]
          ]
        ]
      }
    }
  };

  // --- Test 1: Geometric Union ---
  console.log('[1] Multi-Parcel Boundary Union (@turf/union)');
  const mergedResult = mergeParcelGeometries([parcel1, parcel2]);
  assert(
    mergedResult.mergedGeometry !== null,
    'Merged outer boundary feature generated for 2 adjacent parcels'
  );
  assert(
    mergedResult.combinedAreaSqm > 0,
    `Combined land area computed (${mergedResult.combinedAreaSqm} m²)`
  );

  // Validate geometry topology
  if (mergedResult.mergedGeometry) {
    const topologyCheck = SpatialComputationService.validateGeometry(mergedResult.mergedGeometry.geometry);
    assert(
      topologyCheck.isValid && !topologyCheck.hasSelfIntersection,
      'Merged parcel boundary passes topology validation with zero self-intersection kinks'
    );
  }

  // --- Test 2: Statutory DMS 2015 Bulk Calculation ---
  console.log('\n[2] CoCT DMS 2015 Statutory Bulk & Financial Aggregation');
  const asIsBulk = calculateScenarioBulk(1000, 'SR1');
  assert(
    asIsBulk.permissibleGlaSqm === 1000,
    'As-Is SR1 baseline FAR 1.0 yields 1,000 m² GLA'
  );

  const proposedBulk = calculateScenarioBulk(1000, 'MU2');
  assert(
    proposedBulk.far === 2.5 && proposedBulk.permissibleGlaSqm === 2500,
    'Proposed MU2 rezoning FAR 2.5 yields 2,500 m² GLA'
  );
  assert(
    proposedBulk.maxCoveragePercent === 75 && proposedBulk.groundFloorFootprintSqm === 750,
    'Proposed MU2 coverage 75% yields 750 m² ground footprint'
  );
  assert(
    proposedBulk.monthlyRatesZar > 0,
    `Consolidated property rates calculated (R${proposedBulk.monthlyRatesZar.toLocaleString()}/mo)`
  );

  // --- Test 3: Delta Lift Comparison ---
  console.log('\n[3] Scenario Comparison & Bulk Lift Calculation');
  const delta = computeScenarioComparison(asIsBulk, proposedBulk);
  assert(
    delta.glaDeltaSqm === 1500 && delta.glaPercentageLift === 150,
    'Rezoning from SR1 to MU2 achieves +1,500 m² GLA (+150% lift)'
  );
  assert(
    delta.gdvDeltaZar > 0,
    `Gross Development Value (GDV) lift computed (+R${(delta.gdvDeltaZar / 1000000).toFixed(1)}M)`
  );

  // --- Test 4: AI Statutory Planning Feasibility Offline Fallback ---
  console.log('\n[4] AI Planning Feasibility Audit & Offline Fallback Model');
  const feasibilityReport = await generateStatutoryFeasibility([parcel1, parcel2], asIsBulk, proposedBulk, delta);
  assert(
    feasibilityReport.overallFeasibilityScore >= 0 && feasibilityReport.overallFeasibilityScore <= 100,
    `Overall feasibility score evaluated (${feasibilityReport.overallFeasibilityScore}/100)`
  );
  assert(
    feasibilityReport.statutoryHurdles.length >= 2,
    `Identified statutory By-Law hurdles (${feasibilityReport.statutoryHurdles.length} items)`
  );
  assert(
    feasibilityReport.isOfflineFallback === true,
    'Graceful local CoCT statutory fallback utilized when cloud API is unavailable'
  );

  console.log('\n------------------------------------------------------');
  console.log(`  TEST RESULTS: ${passed} Passed, ${failed} Failed`);
  console.log('------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runSiteAssemblyTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
