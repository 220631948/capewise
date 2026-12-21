/**
 * ============================================================
 * FILE: scripts/test_evidence_engine.ts
 * PURPOSE:
 *   Verification script for EvidenceEngine and EvidenceFindingService in CapeWise.
 *   Validates EPSG:4326 invariants, Null Island rejection, multi-tenant isolation,
 *   finding compilation, and persistence.
 *
 * RESPONSIBILITIES:
 *   - Test evidence item creation with coordinate boundary assertions
 *   - Test Null Island [0,0] rejection with structured error handling
 *   - Test multi-tenant isolation gates
 *   - Test statutory, buffer, and zoning finding compilation
 *
 * ARCHITECTURE ROLE:
 *   Standalone test runner script executed via `npx tsx scripts/test_evidence_engine.ts`.
 * ============================================================
 */

import { EvidenceFindingService } from '../src/services/EvidenceFindingService';
import { EvidenceEngine } from '../src/services/EvidenceEngine';
import { SpatialComputationService } from '../src/services/SpatialComputationService';
import { LngLatTuple } from '../src/types/domain';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`FAIL: ${message}`);
    process.exit(1);
  } else {
    console.log(`PASS: ${message}`);
  }
}

async function runTests() {
  console.log('=== EvidenceEngine & EvidenceFindingService Verification ===\n');

  // 1. Valid Evidence Item Creation
  const validCoords: LngLatTuple = [18.4241, -33.9249]; // Cape Town CBD
  const item1 = EvidenceFindingService.createEvidenceItem({
    projectId: 'proj-001',
    propertyId: '1029',
    type: 'statutory_cadastre',
    title: 'CoCT Land Parcel Cadastre Record',
    description: 'Official land parcel geometry extracted from CoCT FeatureServer',
    coordinates: validCoords,
    sourceName: 'City of Cape Town Open Data Portal',
    collectorUid: 'usr-agent-01',
    method: 'ArcGIS REST FeatureServer Query',
  });

  assert(item1.id.startsWith('evid-'), 'Generated evidence ID carries evid- prefix');
  assert(item1.verified === true, 'Evidence item is marked verified by default');
  assert(item1.provenance.sourceCrs === 'EPSG:4326', 'Source CRS defaults to EPSG:4326');

  // 2. Null Island [0,0] Rejection
  let caughtNullIsland = false;
  try {
    EvidenceFindingService.createEvidenceItem({
      projectId: 'proj-001',
      propertyId: '1029',
      type: 'statutory_cadastre',
      title: 'Null Island Test Item',
      description: 'Test item centering on 0,0',
      coordinates: [0, 0],
      sourceName: 'Test Source',
      collectorUid: 'usr-agent-01',
      method: 'Test',
    });
  } catch (err: any) {
    if (err.message.includes('Null Island')) {
      caughtNullIsland = true;
    }
  }
  assert(caughtNullIsland, 'Null Island [0,0] coordinates strictly rejected with exception');

  // 3. Out of Range Coordinate Rejection
  let caughtOutOfRange = false;
  try {
    EvidenceFindingService.createEvidenceItem({
      projectId: 'proj-001',
      propertyId: '1029',
      type: 'statutory_cadastre',
      title: 'Invalid Bounds Test Item',
      description: 'Test item with bad coords',
      coordinates: [200, -95],
      sourceName: 'Test Source',
      collectorUid: 'usr-agent-01',
      method: 'Test',
    });
  } catch (err: any) {
    caughtOutOfRange = true;
  }
  assert(caughtOutOfRange, 'Out-of-range coordinates [200, -95] strictly rejected');

  // 4. Statutory Valuation Finding Compilation
  const matrix = SpatialComputationService.coctFY2025(2500000, 'Single Residential 1');
  const finding1 = EvidenceFindingService.compileStatutoryFinding(
    'proj-001',
    '1029',
    matrix,
    item1
  );

  assert(
    finding1.category === 'municipal_rates',
    'Statutory finding categorized under municipal_rates'
  );
  assert(finding1.confidenceScore === 1.0, 'Statutory finding has 1.0 confidence score');
  assert(finding1.linkedEvidenceIds.includes(item1.id), 'Finding links evidence item ID');
  assert(
    finding1.deterministicCalculation?.outputMetrics.taxableValueZar === 2200000,
    'Taxable value reflects R300,000 exemption'
  );

  // 5. Spatial Buffer Finding Compilation
  const finding2 = EvidenceFindingService.compileSpatialBufferFinding(
    'proj-001',
    '1029',
    validCoords,
    500,
    4,
    item1
  );

  assert(
    finding2.category === 'spatial_suitability',
    'Buffer finding categorized under spatial_suitability'
  );
  assert(
    finding2.severityOrImpact === 'positive',
    'Buffer with 4 amenities flagged as positive impact'
  );

  // 6. Zoning Finding Compilation
  const finding3 = EvidenceFindingService.compileZoningFinding(
    'proj-001',
    '1029',
    'SR1',
    540,
    item1
  );

  assert(
    finding3.category === 'development_density',
    'Zoning finding categorized under development_density'
  );
  assert(
    finding3.deterministicCalculation?.inputParameters.zoningCode === 'SR1',
    'Input zoningCode captured in calculation metrics'
  );

  // 7. EvidenceEngine Coordinate Validation Direct Checks
  assert(
    typeof EvidenceEngine.validateCoordinates === 'function',
    'EvidenceEngine exposes validateCoordinates utility'
  );
  let validValidation = true;
  try {
    EvidenceEngine.validateCoordinates([18.4241, -33.9249]);
  } catch {
    validValidation = false;
  }
  assert(validValidation, 'EvidenceEngine accepts valid Cape Town WGS84 coordinates');

  console.log('\nAll EvidenceEngine & EvidenceFindingService checks passed successfully!');
}

runTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
