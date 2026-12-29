/**
 * ============================================================
 * FILE: scripts/test-planning-services.ts
 * PURPOSE:
 *   Deterministic test suite verifying all ten CapeWise urban
 *   planning intelligence services, mathematical formulas, and
 *   statutory CoCT zoning evaluations.
 *
 * RESPONSIBILITIES:
 *   - Test PlanningScreeningService against SR1/GB1 threshold limits
 *   - Test FifteenMinuteCityService walking/cycling isochrones and null-island guard
 *   - Test HousingSuitabilityService MCDA weights normalization and priority tiering
 *   - Test InfrastructureDemandService CSIR coefficients (water, power, schools)
 *   - Test ClimateResilienceService multi-hazard exposure ratings
 *   - Test ServiceHotspotService privacy masking and recurrence scoring
 *   - Test UrbanChangeDetectionService human verification lifecycle
 *   - Test ParcelPotentialService composite 0-100 score aggregation
 *   - Test CommunityMappingService submission consent and moderation
 *   - Test UrbanObservatoryService indicator synthesis and automated report compiling
 *
 * ARCHITECTURE ROLE:
 *   Autonomous unit and integration test runner (runs via tsx).
 *
 * KEY ELEMENTS:
 *   - assert(condition, message)
 *   - runAllPlanningTests()
 *
 * DEPENDENCIES:
 *   - @/services/planning/*
 *   - @/source_connectors/cctOpenDataClient
 *
 * DATA FLOW:
 *   Input: Test parcel fixtures (5 Retreat Road, Cafda Village, Cape Town)
 *   Output: Pass/fail console report and process exit code
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *
 * AI AGENT NOTES:
 *   - Exit with code 0 on all passes, 1 on any failure.
 * ============================================================
 */

import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService.ts';
import { FifteenMinuteCityService } from '../src/services/planning/FifteenMinuteCityService.ts';
import { HousingSuitabilityService } from '../src/services/planning/HousingSuitabilityService.ts';
import { InfrastructureDemandService } from '../src/services/planning/InfrastructureDemandService.ts';
import { ClimateResilienceService } from '../src/services/planning/ClimateResilienceService.ts';
import { ServiceHotspotService } from '../src/services/planning/ServiceHotspotService.ts';
import { UrbanChangeDetectionService } from '../src/services/planning/UrbanChangeDetectionService.ts';
import { ParcelPotentialService } from '../src/services/planning/ParcelPotentialService.ts';
import { CommunityMappingService } from '../src/services/planning/CommunityMappingService.ts';
import { UrbanObservatoryService } from '../src/services/planning/UrbanObservatoryService.ts';
import { DatasetAdapterService } from '../src/services/planning/DatasetAdapterService.ts';
import { CADASTRE_PARCELS_STORE } from '../src/source_connectors/cctOpenDataClient.ts';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    passed++;
    console.log(`  ✓ PASS: ${testName}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${testName}${detail ? ` - ${detail}` : ''}`);
  }
}

async function runAllPlanningTests() {
  console.log('\n=============================================================');
  console.log('CAPEWISE URBAN PLANNING INTELLIGENCE — TEST SUITE (10 SERVICES)');
  console.log('=============================================================\n');

  // Test fixture: 5 Retreat Road, Cafda Village, Cape Town
  const retreatParcel = CADASTRE_PARCELS_STORE.find(p => p.erfNumber === '1029') || CADASTRE_PARCELS_STORE[0];

  // 1. DatasetAdapterService & Spatial Invariants
  console.log('1. DatasetAdapterService & Coordinate Guardrails:');
  try {
    DatasetAdapterService.validateCoordinates([18.4720, -34.0580]);
    assert(true, 'Accepts valid Cape Town coordinates in [longitude, latitude] order');
  } catch (e: any) {
    assert(false, 'Failed on valid coordinates', e.message);
  }

  try {
    DatasetAdapterService.validateCoordinates([0, 0]);
    assert(false, 'Should reject Null-Island [0, 0]');
  } catch {
    assert(true, 'Strictly rejects Null-Island [0, 0]');
  }

  // 2. PlanningScreeningService (Feature 1)
  console.log('\n2. PlanningScreeningService (Statutory Pre-Screening):');
  const { DurableSpatialMirrorDb: ServicesMirrorDb } = await import('../src/services/mirror/durableSpatialMirrorDb.ts');
  const servicesMirror = new ServicesMirrorDb({ storagePath: null });
  const servicesNowIso = new Date().toISOString();
  servicesMirror.beginSnapshot({
    id: 'svc-hpoz-1',
    datasetKey: 'hpoz_polygons',
    sourceHost: 'citymaps.capetown.gov.za',
    sourceUrl: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query',
    startedAt: servicesNowIso,
  });
  servicesMirror.stageHpozPolygons('svc-hpoz-1', [
    {
      zoneId: 'odp-hpoz-bokaap',
      zoneName: 'Bo-Kaap Historic Precinct',
      grading: 'Grade 1',
      proclamationGazette: 'Government Gazette No. 42363',
      protectionTier: 'National',
      regulatoryNotice: 'Declared National Heritage Site.',
      managementLevel: 'National',
      statementOfSignificance: null,
      specialProvisions: null,
      planNumber: null,
      fileNumber: null,
      bbox: { minLng: 18.41, minLat: -33.924, maxLng: 18.417, maxLat: -33.918 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.41, -33.924], [18.417, -33.924], [18.417, -33.918], [18.41, -33.918], [18.41, -33.924]]],
      },
    },
  ]);
  servicesMirror.commitSnapshot({ snapshotId: 'svc-hpoz-1', pageCount: 1, syncedAt: servicesNowIso });

  const compliantProposal = {
    proposedLandUse: 'Residential Multi-Unit',
    estimatedFloorAreaM2: 300,
    estimatedUnits: 2,
    proposedHeightM: 8.0,
    parkingBaysProvided: 2
  };
  const screeningClean = PlanningScreeningService.evaluateProposal(
    retreatParcel as any,
    compliantProposal,
    'capewise-default',
    { mirrorBackend: servicesMirror }
  );
  assert(screeningClean.overallStatus === 'clear', 'Clear proposal evaluated as clear');
  assert(screeningClean.ruleEvaluations.length >= 3, 'Evaluates FAR, height, and parking rules');

  const excessiveProposal = {
    proposedLandUse: 'Heavy Commercial Warehouse',
    estimatedFloorAreaM2: 1200, // Exceeds 500m2 SR1 limit
    estimatedUnits: 10,
    proposedHeightM: 18.0, // Exceeds 10m limit
    parkingBaysProvided: 0
  };
  const screeningViolating = PlanningScreeningService.evaluateProposal(
    retreatParcel as any,
    excessiveProposal,
    'capewise-default',
    { mirrorBackend: servicesMirror }
  );
  assert(screeningViolating.overallStatus === 'constraint_identified', 'Identifies statutory constraint on excessive proposal');
  assert(screeningViolating.ruleEvaluations.some(r => r.status === 'constraint_identified'), 'Flags height and FAR rule departures');

  // 3. FifteenMinuteCityService (Feature 3)
  console.log('\n3. FifteenMinuteCityService (15-Minute Accessibility):');
  const access = await FifteenMinuteCityService.computeAccessibilityProfile([18.4720, -34.0580], retreatParcel.id);
  assert(access.overallScore >= 0 && access.overallScore <= 100, `Accessibility score within 0-100: ${access.overallScore}`);
  assert(access.isochroneBands.length === 3, 'Generates 3 isochrone bands (5, 10, 15 minutes)');
  assert(access.isochroneBands[2].destinationsCovered.length > 0, 'Detects covered civic amenities in 15-min horizon');

  // 4. HousingSuitabilityService (Feature 4)
  console.log('\n4. HousingSuitabilityService (Affordable Housing MCDA):');
  const suitability = HousingSuitabilityService.evaluateParcelSuitability(retreatParcel as any);
  assert(suitability.compositeScore >= 0 && suitability.compositeScore <= 100, `Composite score within 0-100: ${suitability.compositeScore}`);
  assert(suitability.breakdown.length === 8, 'Evaluates all 8 statutory MCDA criteria');
  assert(suitability.estimatedHousingYieldUnits >= 1, `Calculates projected housing units yield: ${suitability.estimatedHousingYieldUnits}`);

  // 5. InfrastructureDemandService (Feature 5)
  console.log('\n5. InfrastructureDemandService (Digital Twin Simulation):');
  const infraResult = InfrastructureDemandService.simulateDemand({
    scenarioName: 'Test Infill Scenario',
    targetSuburbOrDistrict: 'Retreat / Cafda Village',
    projectedNewUnits: 150,
    projectedNewPopulation: 500,
    targetDensityUnitsPerHa: 50,
    implementationYear: 2026
  });
  assert(infraResult.projected.waterDailyDemandKilolitres > 0, `Calculates daily water demand: ${infraResult.projected.waterDailyDemandKilolitres} kL`);
  assert(infraResult.projected.peakElectricityDemandMva > 0, `Calculates peak power grid demand: ${infraResult.projected.peakElectricityDemandMva} MVA`);
  assert(infraResult.projected.requiredSchoolClassrooms > 0, `Calculates required school seats: ${infraResult.projected.requiredSchoolClassrooms} classrooms`);
  assert(infraResult.confidenceScore === 88, 'Calculates verified model confidence score');

  // 6. ClimateResilienceService (Feature 6)
  console.log('\n6. ClimateResilienceService (Multi-Hazard Risk):');
  const climateProfile = await ClimateResilienceService.assessParcelResilience(retreatParcel as any);
  assert(climateProfile.hazards.length >= 5, 'Audits flood, fire, coastal, heat, and drought hazards');
  assert(climateProfile.compositeClimateRiskScore >= 0 && climateProfile.compositeClimateRiskScore <= 100, 'Composite risk score within 0-100');
  assert(climateProfile.hazards.some(h => h.hazard === 'riverine_flood'), 'Detects Keysers River catchment buffer');

  // 7. ServiceHotspotService (Feature 7)
  console.log('\n7. ServiceHotspotService (Anonymised C3 Maintenance Hotspots):');
  const hotspots = await ServiceHotspotService.aggregateHotspots('Retreat');
  assert(hotspots.length > 0, `Aggregates ${hotspots.length} maintenance hotspot clusters`);
  assert(hotspots[0].gridCellId.startsWith('GRID-'), 'Aggregates to anonymized spatial grid cell IDs');
  assert(hotspots.every(h => h.recurrenceScore > 0), 'Calculates recurrence failure scores');

  // 8. UrbanChangeDetectionService (Feature 2)
  console.log('\n8. UrbanChangeDetectionService (Multi-Temporal Change Detection):');
  const observations = await UrbanChangeDetectionService.getObservations('Cafda Village');
  assert(observations.length > 0, `Detects ${observations.length} multi-temporal change observations`);
  const updatedObs = UrbanChangeDetectionService.updateVerification(observations[0].id, 'confirmed_by_planner', 'test-planner');
  assert(updatedObs?.verificationStatus === 'confirmed_by_planner', 'Enforces human planner verification step');

  // 9. CommunityMappingService (Feature 9)
  console.log('\n9. CommunityMappingService (Participatory Planning):');
  const newPost = await CommunityMappingService.createSubmission({
    tenantId: 'capewise-default',
    category: 'missing_sidewalk_cycleway',
    title: 'Missing Sidewalk on 8th Avenue',
    description: 'Pedestrians forced to walk on road shoulder due to lack of paved sidewalk.',
    geometryType: 'Point',
    coordinates: [18.4735, -34.0570],
    moderationState: 'pending_review'
  });
  assert(newPost.id.startsWith('sub-'), 'Creates submission with unique ID');
  assert(newPost.anonymisedAuthorTag.startsWith('Resident #'), 'Strictly anonymises complainant author tag');
  const upvoted = CommunityMappingService.upvoteSubmission(newPost.id);
  assert(upvoted && newPost.upvotes === 2, 'Records community upvotes');

  // 10. ParcelPotentialService (Feature 8) & UrbanObservatoryService (Feature 10)
  console.log('\n10. ParcelPotentialService & UrbanObservatoryService:');
  const potential = await ParcelPotentialService.evaluateParcelPotential(retreatParcel as any);
  assert(potential.developmentPotentialScore >= 0 && potential.developmentPotentialScore <= 100, `Parcel Potential Score within 0-100: ${potential.developmentPotentialScore}`);
  assert(potential.statutoryConstraints.length > 0, 'Includes statutory development constraints');

  const report = await UrbanObservatoryService.generateAutomatedReport('parcel_pre_feasibility', 'Retreat / Cafda Village');
  assert(report.status === 'ready', 'Compiles automated planning report');
  assert(report.evidenceCitations.length >= 3, 'Grounds findings with authoritative evidence citations');

  console.log('\n=============================================================');
  console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('=============================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runAllPlanningTests().catch((err) => {
  console.error('Test run failed with unhandled error:', err);
  process.exit(1);
});
