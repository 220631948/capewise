/**
 * ============================================================
 * FILE: scripts/test_evidence_finding_preflight.ts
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
 * FILE: scripts/test_evidence_finding_preflight.ts
 * PURPOSE:
 *   Comprehensive test suite validating the complete GeoVerity
 *   Evidence Workbench, Finding Compilation, Publication Preflight,
 *   and Immutable Report Sealing workflow (Slice 04 through Slice 09).
 *
 * RESPONSIBILITIES:
 *   - Test evidence creation with EPSG:4326 and provenance tracking
 *   - Test Null-Island rejection on spatial evidence
 *   - Test deterministic finding compilation from CoCT valuation math
 *   - Test research brief evaluation and question resolution
 *   - Test preflight rejection on missing evidence or orphan findings
 *   - Test preflight approval on valid complete datasets
 *   - Test immutable snapshot creation with SHA-256 cryptographic hashing
 *   - Test snapshot tamper-detection and integrity verification
 *
 * ARCHITECTURE ROLE:
 *   Automated quality gate for evidence management and publication preflight.
 *
 * KEY ELEMENTS:
 *   - runAllEvidencePipelineTests(): Main runner and test assertions
 *
 * DEPENDENCIES:
 *   - ../src/services/EvidenceFindingService
 *   - ../src/services/ReportPreflightService
 *   - ../src/services/SpatialComputationService
 *   - ../src/types/evidence
 *
 * DATA FLOW:
 *   Input: 5 Retreat Road test fixture, research questions, valuation records
 *   Output: Structured console pass/fail assertions with non-zero exit on failure
 *
 * CHANGE NOTES:
 *   - Initial creation for Slices 04-09 verification
 *
 * AI AGENT NOTES:
 *   - Conforms to ARIS v4.1 and AGENTS.md prime directives
 * ============================================================
 */

import { EvidenceFindingService } from '../src/services/EvidenceFindingService.ts';
import { ReportPreflightService } from '../src/services/ReportPreflightService.ts';
import { SpatialComputationService } from '../src/services/SpatialComputationService.ts';
import { ResearchBrief, VerifiedEvidenceItem } from '../src/types/evidence.ts';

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

async function runAllEvidencePipelineTests() {
  console.log('\n======================================================');
  console.log('  GEOVERITY — EVIDENCE, FINDINGS & PREFLIGHT AUDIT');
  console.log('======================================================\n');

  const projectId = 'proj-retreat-001';
  const propertyId = 'wcgp-1029'; // 5 Retreat Road fixture
  const retreatCoords: [number, number] = [18.4721, -34.0531];

  // ── [1] Evidence Creation & Spatial Guardrails ──────────────────────────
  console.log('[1] Evidence Creation & Provenance Integrity');

  // Negative test: Null island evidence rejected
  let nullIslandBlocked = false;
  try {
    EvidenceFindingService.createEvidenceItem({
      projectId,
      propertyId,
      type: 'field_observation',
      title: 'Invalid observation',
      description: 'Test null island',
      coordinates: [0, 0],
      sourceName: 'Field Surveyor Mobile',
      collectorUid: 'user-surveyor-01',
      method: 'GPS Ping',
    });
  } catch (err: any) {
    nullIslandBlocked = true;
    assert(true, 'Null-Island [0,0] coordinate evidence strictly rejected with error');
  }
  if (!nullIslandBlocked) {
    assert(false, 'Null-Island coordinate evidence was NOT rejected!');
  }

  // Positive test: Valid statutory valuation evidence
  const valuationEvidence = EvidenceFindingService.createEvidenceItem({
    projectId,
    propertyId,
    type: 'statutory_cadastre',
    title: 'City of Cape Town General Valuation Roll (GV2023/2025)',
    description: 'Statutory valuation entry for 5 Retreat Road, Cafda Village',
    coordinates: retreatCoords,
    sourceName: 'City of Cape Town Open Data Portal',
    sourceUri: 'https://odp-cctegis.opendata.arcgis.com/',
    sourceCrs: 'EPSG:4326',
    collectorUid: 'system-cadastre-sync',
    method: 'Cadastre API Sync',
    rawPayload: {
      erf: '1029',
      allotment: 'Cafda Village',
      officialValuationZar: 1450000,
      zoning: 'SR1 Single Residential',
    },
    verified: true,
  });

  assert(
    valuationEvidence.id.startsWith('evid-') &&
      valuationEvidence.provenance.sourceCrs === 'EPSG:4326',
    'Valid cadastre evidence item created with EPSG:4326 provenance and timestamp'
  );

  // Positive test: Spatial buffer observation evidence
  const bufferEvidence = EvidenceFindingService.createEvidenceItem({
    projectId,
    propertyId,
    type: 'spatial_buffer',
    title: '500m Infrastructure Catchment Analysis',
    description: 'Walkability and public transit buffer around Retreat Road',
    coordinates: retreatCoords,
    sourceName: 'GeoVerity Spatial Engine (Turf.js)',
    sourceCrs: 'EPSG:4326',
    collectorUid: 'analyst-gis-01',
    method: 'Geodesic Point Buffer',
    verified: true,
  });

  assert(
    bufferEvidence.verified && bufferEvidence.coordinates?.[0] === retreatCoords[0],
    'Spatial buffer evidence created with verified status'
  );

  // ── [2] Deterministic Finding Compilation ───────────────────────────────
  console.log('\n[2] Deterministic Finding Compilation');

  // Compute CoCT valuation matrix
  const valMatrix = SpatialComputationService.computeValuationMatrix(1450000, 'SR1', '2025');
  const statutoryFinding = EvidenceFindingService.compileStatutoryFinding(
    projectId,
    propertyId,
    valMatrix,
    valuationEvidence
  );

  assert(
    statutoryFinding.category === 'municipal_rates' &&
      statutoryFinding.linkedEvidenceIds.includes(valuationEvidence.id),
    'Statutory municipal rates finding compiled with valid evidence link',
    `Linked IDs: ${statutoryFinding.linkedEvidenceIds.join(', ')}`
  );
  assert(
    statutoryFinding.deterministicCalculation?.outputMetrics?.taxableValueZar === 1150000,
    'Finding records deterministic R1,150,000 taxable value (after R300k statutory rebate)'
  );

  // Compile spatial buffer finding
  const bufferFinding = EvidenceFindingService.compileSpatialBufferFinding(
    projectId,
    propertyId,
    retreatCoords,
    500,
    4,
    bufferEvidence
  );

  assert(
    bufferFinding.category === 'spatial_suitability' &&
      bufferFinding.deterministicCalculation?.outputMetrics?.amenityCount === 4,
    'Spatial buffer finding records 4 amenities within 500m catchment'
  );

  // ── [3] Research Brief Evaluation ───────────────────────────────────────
  console.log('\n[3] Research Brief Tracking & Resolution');

  const researchBrief: ResearchBrief = {
    id: 'brief-001',
    projectId,
    propertyId,
    title: '5 Retreat Road Acquisition & Feasibility Study',
    objectives: ['Validate statutory rates liability', 'Assess urban transit catchment'],
    questions: [
      {
        id: 'Q1',
        question: 'What is the estimated monthly municipal rates liability for the property?',
        category: 'municipal_rates',
        requiredEvidenceTypes: ['statutory_cadastre'],
        isResolved: false,
      },
      {
        id: 'Q2',
        question: 'Does the site have adequate amenity and transit access within 500m?',
        category: 'spatial_suitability',
        requiredEvidenceTypes: ['spatial_buffer'],
        isResolved: false,
      },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const evaluatedBrief = EvidenceFindingService.evaluateResearchBrief(researchBrief, [
    statutoryFinding,
    bufferFinding,
  ]);
  assert(
    evaluatedBrief.questions.every((q) => q.isResolved),
    'All research questions in brief successfully resolved by compiled findings'
  );

  // ── [4] Publication Preflight Gate (Negative & Positive) ─────────────────
  console.log('\n[4] Publication Preflight Quality Gate');

  // Negative Case: Missing evidence linkage (Orphan finding)
  const orphanFinding = {
    ...statutoryFinding,
    id: 'find-orphan-01',
    linkedEvidenceIds: [], // No evidence linked!
  };

  const failedPreflight = ReportPreflightService.runPreflight({
    propertyId,
    erfNumber: '1029',
    suburb: 'Cafda Village',
    coordinates: retreatCoords,
    findings: [orphanFinding],
    evidence: [valuationEvidence],
    researchBrief: evaluatedBrief,
  });

  assert(
    failedPreflight.overallStatus === 'FAILED' &&
      !failedPreflight.canPublish &&
      failedPreflight.fatalErrorsCount > 0,
    'Preflight correctly BLOCKS publication on orphan finding without verified evidence'
  );

  // Positive Case: Complete verified dataset
  const passedPreflight = ReportPreflightService.runPreflight({
    propertyId,
    erfNumber: '1029',
    suburb: 'Cafda Village',
    municipality: 'City of Cape Town',
    coordinates: retreatCoords,
    findings: [statutoryFinding, bufferFinding],
    evidence: [valuationEvidence, bufferEvidence],
    researchBrief: evaluatedBrief,
    evaluatorUid: 'lead-analyst-01',
  });

  assert(
    passedPreflight.overallStatus === 'PASSED' &&
      passedPreflight.canPublish &&
      passedPreflight.fatalErrorsCount === 0,
    'Preflight PASSES on verified findings, valid coordinates, and linked evidence'
  );

  // ── [5] Immutable Snapshot & Cryptographic Sealing ──────────────────────
  console.log('\n[5] Immutable Report Snapshot & Cryptographic Sealing');

  const snapshot = ReportPreflightService.generateSnapshot({
    projectId,
    propertyId,
    title: '5 Retreat Road Statutory Due Diligence Report',
    siteSummary: {
      erfNumber: '1029',
      suburb: 'Cafda Village',
      municipality: 'City of Cape Town',
      zoning: 'SR1 Single Residential',
      valuationZar: 1450000,
      coordinates: retreatCoords,
    },
    findings: [statutoryFinding, bufferFinding],
    evidence: [valuationEvidence, bufferEvidence],
    preflight: passedPreflight,
    approval: {
      approverUid: 'lead-director-01',
      approverEmail: 'director@capewise.co.za',
      approverRole: 'tenant_admin',
      approvedAt: new Date().toISOString(),
      signatureSha256: 'a6c8e3f982b1d740c4e129f8a3d5b7c2e1f40928374a5b6c7d8e9f0123456789',
      decisionNotes: 'Statutory valuation and spatial buffer confirmed against CoCT GV2025.',
    },
  });

  assert(
    snapshot.snapshotId.startsWith('rep-snap-') && snapshot.contentHashSha256.length === 64,
    'Immutable report snapshot generated with 64-character SHA-256 content hash'
  );

  // Verify integrity
  const isIntegrityValid = ReportPreflightService.verifySnapshotIntegrity(snapshot);
  assert(isIntegrityValid, 'Snapshot cryptographic hash matches canonical content payload');

  // Verify tamper detection
  const tamperedSnapshot = {
    ...snapshot,
    siteSummary: {
      ...snapshot.siteSummary,
      valuationZar: 99999999, // Tampered value!
    },
  };
  const isTamperDetected = !ReportPreflightService.verifySnapshotIntegrity(tamperedSnapshot);
  assert(isTamperDetected, 'Tamper detection immediately flags modified snapshot content');

  console.log('\n------------------------------------------------------');
  console.log(`  TEST RESULTS: ${passed} Passed, ${failed} Failed`);
  console.log('------------------------------------------------------\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runAllEvidencePipelineTests().catch((err) => {
  console.error('Test execution exception:', err);
  process.exit(1);
});
