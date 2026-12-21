/**
 * ============================================================
 * FILE: scripts/test_feasibility_dossier_service.ts
 * PURPOSE:
 *   Contract and invariant test suite for FeasibilityDossierService (FEAT-PERM-004 / PBI-029).
 *   Validates immutable dossier payload generation, DMS 2015 statutory rights
 *   integration, cryptographic SHA-256 seal integrity, and statutory legal disclaimers.
 *
 * RUN VIA:
 *   npx tsx scripts/test_feasibility_dossier_service.ts
 * ============================================================
 */

import { FeasibilityDossierService } from '../src/services/permitwise/FeasibilityDossierService';
import { ErfRecord } from '../src/types/spatial';

let passedTests = 0;
let failedTests = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passedTests++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failedTests++;
  }
}

async function runFeasibilityDossierTests() {
  console.log('\n======================================================');
  console.log('  CAPEWISE — FEASIBILITY DOSSIER SERVICE CONTRACT TESTS');
  console.log('======================================================\n');

  console.log('[1] Standard Residential Parcel Dossier Generation (SR1)');
  const sampleParcelSR1: ErfRecord = {
    id: 'ERF-1029',
    erfNumber: '1029',
    suburb: 'Claremont',
    areaSqm: 540,
    zoning: 'SR1',
    address: '5 Retreat Road, Claremont',
    lastValuation: 4500000,
    sg26Code: 'C01600070000102900000',
    center: { lng: 18.468, lat: -33.985 },
  };

  const dossierSR1 = await FeasibilityDossierService.generateDossier(sampleParcelSR1, {
    opportunityScore: 82,
    zoningCapacityScore: 85,
    accessibilityScore: 78,
    climateResilienceScore: 90,
    departuresCount: 0,
    hardBlockers: [],
  });

  assert(Boolean(dossierSR1.dossierId), 'Dossier ID is generated');
  assert(dossierSR1.dossierId.startsWith('DOS-1029-'), 'Dossier ID incorporates erf number');
  assert(dossierSR1.property.erfNumber === '1029', 'Property erf number is preserved');
  assert(dossierSR1.property.suburb === 'Claremont', 'Property suburb is Claremont');
  assert(dossierSR1.property.extentM2 === 540, 'Property extent is 540m²');
  assert(
    dossierSR1.property.municipality === 'City of Cape Town',
    'Municipality is City of Cape Town'
  );
  assert(dossierSR1.zoning.code === 'SR1', 'Zoning code is SR1');
  assert(
    dossierSR1.zoning.primaryRights.includes('Dwelling house'),
    'SR1 primary rights include Dwelling house'
  );
  assert(
    dossierSR1.statutoryEnvelope.permissibleHeightM === 10.0,
    'SR1 permissible height is 10.0m'
  );
  assert(dossierSR1.statutoryEnvelope.permissibleGfaM2 === 540, 'SR1 permissible GFA is 540m²');
  assert(
    dossierSR1.statutoryEnvelope.isFloorSpaceCapped === false,
    'SR1 540m² is not floor-space capped'
  );
  assert(dossierSR1.opportunityScoring.score === 82, 'Opportunity score is 82');
  assert(dossierSR1.opportunityScoring.tier.includes('Tier 1'), 'Score 82 qualifies as Tier 1');
  assert(dossierSR1.departures.hasDepartures === false, 'No departures required');
  assert(dossierSR1.departures.hardBlockersDetected === false, 'No hard blockers detected');

  console.log('\n[2] Cryptographic SHA-256 Seal Invariant');
  assert(
    typeof dossierSR1.legalAndProvenance.cryptographicSealSha256 === 'string',
    'Cryptographic seal is string'
  );
  assert(
    dossierSR1.legalAndProvenance.cryptographicSealSha256.length === 64 ||
      dossierSR1.legalAndProvenance.cryptographicSealSha256.startsWith('sim-sha256-'),
    'Cryptographic seal is a valid 64-char hex string or simulation seal'
  );

  console.log('\n[3] Statutory Legal & Provenance Citations (RES-027 & RES-028)');
  const disclaimer = dossierSR1.legalAndProvenance.statutoryDisclaimer;
  const attribution = dossierSR1.legalAndProvenance.dataLicenseAttribution;

  assert(
    disclaimer.includes('Planning Profession Act 36 of 2002'),
    'Statutory disclaimer cites Planning Profession Act 36 of 2002'
  );
  assert(disclaimer.includes('City of Cape Town'), 'Statutory disclaimer cites City of Cape Town');
  assert(
    attribution.includes('Policy 27781'),
    'License attribution cites CoCT Open Data Policy 27781'
  );
  assert(
    attribution.includes('Spatial Data Infrastructure Act 54 of 2003'),
    'License attribution cites SDI Act 54 of 2003'
  );

  console.log('\n[4] General Business & Floor-Space Capping Invariants (GB1 & Mega-SR1)');
  const sampleMegaSR1: ErfRecord = {
    id: 'ERF-9999',
    erfNumber: '9999',
    suburb: 'Constantia',
    areaSqm: 2400,
    zoning: 'SR1',
  };

  const dossierMegaSR1 = await FeasibilityDossierService.generateDossier(sampleMegaSR1);
  assert(
    dossierMegaSR1.statutoryEnvelope.isFloorSpaceCapped === true,
    'SR1 2400m² triggers statutory 1500m² capping'
  );
  assert(
    dossierMegaSR1.statutoryEnvelope.permissibleGfaM2 === 1500,
    'SR1 2400m² GFA is clamped to 1500m²'
  );

  const sampleGB1: ErfRecord = {
    id: 'ERF-5000',
    erfNumber: '5000',
    suburb: 'Foreshore',
    areaSqm: 1200,
    zoning: 'GB1',
  };

  const dossierGB1 = await FeasibilityDossierService.generateDossier(sampleGB1, {
    opportunityScore: 92,
    departuresCount: 2,
    hardBlockers: ['Floor space factor departure requires Section 42(b) application'],
  });

  assert(dossierGB1.zoning.code === 'GB1', 'Zoning code is GB1');
  assert(dossierGB1.statutoryEnvelope.floorFactor === 1.5, 'GB1 floor factor is 1.5');
  assert(
    dossierGB1.statutoryEnvelope.permissibleGfaM2 === 1800,
    'GB1 1200m² * 1.5 = 1800m² permissible GFA'
  );
  assert(dossierGB1.statutoryEnvelope.maxCoveragePercent === 100, 'GB1 coverage is 100%');
  assert(dossierGB1.departures.hasDepartures === true, 'Departures flag is true');
  assert(dossierGB1.departures.requiredDeparturesCount === 2, '2 departures counted');
  assert(dossierGB1.departures.hardBlockersDetected === true, 'Hard blocker detected');
  assert(dossierGB1.departures.blockersSummary.length === 1, 'Blocker summary has 1 entry');

  console.log('\n======================================================');
  console.log(`  TEST RESULTS: ${passedTests} PASSED, ${failedTests} FAILED`);
  console.log('======================================================\n');

  if (failedTests > 0) {
    process.exit(1);
  }
}

runFeasibilityDossierTests().catch((err) => {
  console.error('Unhandled test execution error:', err);
  process.exit(1);
});
