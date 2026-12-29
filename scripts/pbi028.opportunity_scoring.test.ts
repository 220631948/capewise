/**
 * ============================================================
 * FILE: scripts/pbi028.opportunity_scoring.test.ts
 * PURPOSE:
 *   Comprehensive test suite for PBI-028 / FEAT-PERM-003 (Development
 *   Potential & Opportunity Scoring Engine under DMS 2015, PT1/PT2 parking
 *   relief, and ADR-0025 explainable MCDA scoring).
 *
 * RESPONSIBILITIES:
 *   - Verify statutory envelope calculations across base zoning schemes
 *   - Verify DMS 2015 Chapter 15 PT1/PT2 parking relief math and bay minimums
 *   - Verify unutilized zoning headroom math (greenfield, partial, overbuilt)
 *   - Verify discrete topography/slope decay curves (<5% to >25%)
 *   - Verify infrastructure capacity tiering and CRITICAL_MORATORIUM handling
 *   - Verify surrounding land use synergy tiering
 *   - Verify ADR-0025 composite MCDA weighted scoring (30/25/20/15/10)
 *   - Verify Tier 1 statutory hard blocker pre-flight gate (capping score <= 25)
 *   - Verify Express endpoint handler authentication, syntax guards, and error codes
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite registered in package.json (test:quality) and CI.
 *
 * KEY ELEMENTS:
 *   - Statutory envelope assertions
 *   - Parking relief tests
 *   - MCDA weight verification
 *   - Hard blocker capping tests
 *   - Route handler authentication tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/services/permitwise/OpportunityScoringService.ts
 *   - src/services/permitwise/DepartureDeltaService.ts (isValidSg26)
 *
 * CHANGE NOTES:
 *   - 2026-10-28: Exercise mixed-source scenarios, demo provenance and card fallbacks.
 *   - 2026-10-27: Adds evidence-provenance badge controls — an undeclared store resolves facts
 *     but must report DEMO_FIXTURE_CADASTRE / DEMO_FIXTURE dimensions, an explicitly declared
 *     store still reports AUTHORITATIVE_CADASTRE, and a demo-backed fatal blocker yields
 *     POTENTIAL_BLOCKER_REQUIRES_REVIEW rather than a statutory prohibition. Corrected the
 *     2026-10-25 store-resolution test, which asserted the synthetic fixture was authoritative:
 *     its numeric resolution assertions (siteAreaSqm 495, SR1 envelope) are retained unchanged.
 *
 * AI AGENT NOTES:
 *   - No live external services or databases are contacted.
 *   - Handler tests inject their own parcelsStore; they cannot observe what server.ts mounts.
 *     That gap is covered by scripts/qa/verify-permitwise-mount-parity.mjs, not by this suite.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  OpportunityScoringService,
  handleOpportunityEvaluationRequest,
  type OpportunityEvaluationInput,
  type OpportunityEvaluationResult,
  type ParkingZone,
  type InfrastructureTier,
  type SynergyTier,
} from '../src/services/permitwise/OpportunityScoringService';
import {
  DepartureDeltaService,
  isValidSg26,
} from '../src/services/permitwise/DepartureDeltaService';
import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService';
import { CADASTRE_PARCELS_STORE } from '../src/source_connectors/cctOpenDataClient';

const VALID_SG26 = 'C0160001000004920000100000';
const INVALID_SG26 = 'BAD_SG26_CODE';

function responseCapture() {
  return {
    statusCode: 200,
    body: undefined as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: any) {
      this.body = body;
      return this;
    },
  };
}

// ------------------------------------------------------------
// 1. STATUTORY ENVELOPE CALCULATION TESTS
// ------------------------------------------------------------
test('OpportunityScoringService - calculates statutory building envelopes correctly', () => {
  // Test SR1 (Single Residential 1): site area 500 sqm
  // Max coverage 50%, FAR 1.0, Max height 10.0m, Storeys 3
  const sr1Envelope = OpportunityScoringService.calculateEnvelope(500, 'SR1');
  assert.equal(sr1Envelope.maxCoveragePct, 50);
  assert.equal(sr1Envelope.maxCoverageAreaSqm, 250);
  assert.equal(sr1Envelope.floorFactor, 1.0);
  assert.equal(sr1Envelope.maxPermissibleGfaSqm, 500);
  assert.equal(sr1Envelope.maxHeightM, 10.0);
  assert.equal(sr1Envelope.maxStoreys, 3);

  // Test GB1 (General Business 1): site area 1000 sqm
  // Max coverage 100%, FAR 1.5, Max height 15.0m, Storeys 4
  const gb1Envelope = OpportunityScoringService.calculateEnvelope(1000, 'GB1');
  assert.equal(gb1Envelope.maxCoveragePct, 100);
  assert.equal(gb1Envelope.maxCoverageAreaSqm, 1000);
  assert.equal(gb1Envelope.floorFactor, 1.5);
  assert.equal(gb1Envelope.maxPermissibleGfaSqm, 1500);
  assert.equal(gb1Envelope.maxHeightM, 15.0);
  assert.equal(gb1Envelope.maxStoreys, 4);

  // Test GI1 (General Industrial 1): site area 2000 sqm
  // Max coverage 75%, FAR 1.5, Max height 18.0m, Storeys 5
  const gi1Envelope = OpportunityScoringService.calculateEnvelope(2000, 'GI1');
  assert.equal(gi1Envelope.maxCoveragePct, 75);
  assert.equal(gi1Envelope.maxCoverageAreaSqm, 1500);
  assert.equal(gi1Envelope.floorFactor, 1.5);
  assert.equal(gi1Envelope.maxPermissibleGfaSqm, 3000);
  assert.equal(gi1Envelope.maxHeightM, 18.0);
  assert.equal(gi1Envelope.maxStoreys, 5);

  // Unknown zones must not inherit SR1 values.
  assert.throws(
    () => OpportunityScoringService.calculateEnvelope(400, 'UNKNOWN_ZONE'),
    /No complete DMS zoning envelope/
  );
  assert.throws(
    () => OpportunityScoringService.calculateEnvelope(0, 'SR1'),
    /finite positive number/
  );
});

// ------------------------------------------------------------
// 2. PARKING RELIEF UNDER DMS 2015 CHAPTER 15
// ------------------------------------------------------------
test('OpportunityScoringService - calculates DMS 2015 Chapter 15 parking relief', () => {
  const gfaSqm = 1000;
  // Bay counts are intentionally unavailable without a use-specific, verified Table 13 row.

  // PT2 Zone: 0 minimum off-street bays required, score = 100
  const pt2 = OpportunityScoringService.calculateParkingRelief(gfaSqm, 'PT2');
  assert.equal(pt2.parkingZone, 'PT2');
  assert.equal(pt2.standardBayRequirement, null);
  assert.equal(pt2.reliefFactor, null);
  assert.equal(pt2.effectiveBayRequirement, null);
  assert.equal(pt2.subScore, 100);
  assert.match(pt2.citation, /MPBL item 137.*DMS Table 13/);

  // PT1 rubric score = 75; no use-specific bay reduction is asserted.
  const pt1 = OpportunityScoringService.calculateParkingRelief(gfaSqm, 'PT1');
  assert.equal(pt1.parkingZone, 'PT1');
  assert.equal(pt1.standardBayRequirement, null);
  assert.equal(pt1.reliefFactor, null);
  assert.equal(pt1.effectiveBayRequirement, null);
  assert.equal(pt1.subScore, 75);

  // STANDARD Zone near transit (<= 500m): 100% bays required, score = 50
  const stdNear = OpportunityScoringService.calculateParkingRelief(gfaSqm, 'STANDARD', 350);
  assert.equal(stdNear.parkingZone, 'STANDARD');
  assert.equal(stdNear.standardBayRequirement, null);
  assert.equal(stdNear.reliefFactor, null);
  assert.equal(stdNear.effectiveBayRequirement, null);
  assert.equal(stdNear.subScore, 50);

  // STANDARD Zone remote (> 500m): 100% bays required, score = 25
  const stdRemote = OpportunityScoringService.calculateParkingRelief(gfaSqm, 'STANDARD', 850);
  assert.equal(stdRemote.parkingZone, 'STANDARD');
  assert.equal(stdRemote.standardBayRequirement, null);
  assert.equal(stdRemote.reliefFactor, null);
  assert.equal(stdRemote.effectiveBayRequirement, null);
  assert.equal(stdRemote.subScore, 25);
});

// ------------------------------------------------------------
// 3. ZONING HEADROOM & BULK ALLOWANCE (30% WEIGHT)
// ------------------------------------------------------------
test('OpportunityScoringService - computes zoning headroom with edge cases', () => {
  const maxGfa = 500;

  // Greenfield / omitted existing GFA -> 100% headroom, subScore = 100
  const greenfield = OpportunityScoringService.calculateZoningHeadroom(maxGfa, undefined);
  assert.equal(greenfield.existingBuiltGfaSqm, 0);
  assert.equal(greenfield.zoningHeadroomSqm, 500);
  assert.equal(greenfield.headroomRatio, 1.0);
  assert.equal(greenfield.subScore, 100);

  // Partial built area: 200 sqm built out of 500 sqm max -> 300 sqm headroom (60%), subScore = 60
  const partial = OpportunityScoringService.calculateZoningHeadroom(maxGfa, 200);
  assert.equal(partial.existingBuiltGfaSqm, 200);
  assert.equal(partial.zoningHeadroomSqm, 300);
  assert.equal(partial.headroomRatio, 0.6);
  assert.equal(partial.subScore, 60);

  // Overbuilt non-conforming property: 600 sqm built out of 500 sqm max -> 0 sqm headroom, subScore = 0
  const overbuilt = OpportunityScoringService.calculateZoningHeadroom(maxGfa, 600);
  assert.equal(overbuilt.existingBuiltGfaSqm, 600);
  assert.equal(overbuilt.zoningHeadroomSqm, 0);
  assert.equal(overbuilt.headroomRatio, 0);
  assert.equal(overbuilt.subScore, 0);
});

// ------------------------------------------------------------
// 4. TOPOGRAPHY & SLOPE BUILDABILITY (15% WEIGHT)
// ------------------------------------------------------------
test('OpportunityScoringService - computes discrete slope buildability curve', () => {
  assert.equal(OpportunityScoringService.calculateSlopeScore(2.5), 100); // <5%
  assert.equal(OpportunityScoringService.calculateSlopeScore(7.0), 85);  // 5-10%
  assert.equal(OpportunityScoringService.calculateSlopeScore(12.5), 60); // 10-15%
  assert.equal(OpportunityScoringService.calculateSlopeScore(18.0), 30); // 15-25%
  assert.equal(OpportunityScoringService.calculateSlopeScore(32.0), 10); // >25%
  assert.equal(OpportunityScoringService.calculateSlopeScore(undefined), 100); // missing defaults to flat
});

// ------------------------------------------------------------
// 5. INFRASTRUCTURE & SERVICING CAPACITY (25% WEIGHT)
// ------------------------------------------------------------
test('OpportunityScoringService - computes infrastructure servicing tiers', () => {
  assert.equal(OpportunityScoringService.calculateInfrastructureScore('OPTIMAL'), 100);
  assert.equal(OpportunityScoringService.calculateInfrastructureScore('ADEQUATE'), 75);
  assert.equal(OpportunityScoringService.calculateInfrastructureScore('CONSTRAINED'), 40);
  assert.equal(OpportunityScoringService.calculateInfrastructureScore('CRITICAL_MORATORIUM'), 0);
  assert.equal(OpportunityScoringService.calculateInfrastructureScore(undefined), 75);
});

// ------------------------------------------------------------
// 6. SURROUNDING LAND USE SYNERGIES (10% WEIGHT)
// ------------------------------------------------------------
test('OpportunityScoringService - computes surrounding land use synergy tiers', () => {
  assert.equal(OpportunityScoringService.calculateSynergyScore('HIGH'), 100);
  assert.equal(OpportunityScoringService.calculateSynergyScore('MODERATE'), 70);
  assert.equal(OpportunityScoringService.calculateSynergyScore('LOW'), 40);
  assert.equal(OpportunityScoringService.calculateSynergyScore(undefined), 70);
});

// ------------------------------------------------------------
// 7. COMPOSITE MCDA WEIGHTING & VERDICT TIERS (ADR-0025)
// ------------------------------------------------------------
test('OpportunityScoringService - computes exact ADR-0025 composite score and verdicts', () => {
  // Prime greenfield development parcel:
  // Headroom: 100 (30% -> 30.0)
  // Infrastructure: OPTIMAL = 100 (25% -> 25.0)
  // Transit: PT2 = 100 (20% -> 20.0)
  // Slope: 3% (<5%) = 100 (15% -> 15.0)
  // Synergy: HIGH = 100 (10% -> 10.0)
  // Sum = 100 -> HIGH_OPPORTUNITY
  const primeInput: OpportunityEvaluationInput = {
    sg26: VALID_SG26,
    siteAreaSqm: 1000,
    baseZoningCode: 'GB1',
    existingBuiltGfaSqm: 0,
    parkingZone: 'PT2',
    infrastructureTier: 'OPTIMAL',
    slopePct: 2.0,
    synergyTier: 'HIGH',
  };
  const primeResult = OpportunityScoringService.evaluateOpportunity(primeInput);
  assert.equal(primeResult.subScores.zoningHeadroom, 100);
  assert.equal(primeResult.subScores.infrastructureCapacity, 100);
  assert.equal(primeResult.subScores.transitAccessibility, 100);
  assert.equal(primeResult.subScores.slopeBuildability, 100);
  assert.equal(primeResult.subScores.neighborhoodSynergy, 100);
  assert.equal(primeResult.rawCompositeScore, 100);
  assert.equal(primeResult.opportunityScore, 100);
  assert.equal(primeResult.hasPotentialBlocker, false);
  assert.equal(primeResult.verdict, 'HIGH_OPPORTUNITY');

  // Moderate development parcel:
  // Headroom: 50% (30% -> 15.0)
  // Infrastructure: ADEQUATE = 75 (25% -> 18.75)
  // Transit: STANDARD near = 50 (20% -> 10.0)
  // Slope: 8% = 85 (15% -> 12.75)
  // Synergy: MODERATE = 70 (10% -> 7.0)
  // Sum = 15.0 + 18.75 + 10.0 + 12.75 + 7.0 = 63.5 -> MODERATE_OPPORTUNITY
  const modInput: OpportunityEvaluationInput = {
    sg26: VALID_SG26,
    siteAreaSqm: 1000,
    baseZoningCode: 'SR1',
    existingBuiltGfaSqm: 500, // 500 out of 1000 max GFA = 50% headroom
    parkingZone: 'STANDARD',
    transitDistanceM: 300, // <=500m
    infrastructureTier: 'ADEQUATE',
    slopePct: 8.0,
    synergyTier: 'MODERATE',
  };
  const modResult = OpportunityScoringService.evaluateOpportunity(modInput);
  assert.equal(modResult.rawCompositeScore, 63.5);
  assert.equal(modResult.opportunityScore, 64); // Rounded integer
  assert.equal(modResult.verdict, 'MODERATE_OPPORTUNITY');
});

// ------------------------------------------------------------
// 8. TIER 1 STATUTORY HARD BLOCKER CAPPING (ADR-0025)
// ------------------------------------------------------------
test('OpportunityScoringService - reported potential blockers cap a scenario and require review', () => {
  // Otherwise high-scoring parcel located in Grade 1 Heritage Protection Overlay
  const heritageBlockInput: OpportunityEvaluationInput = {
    sg26: VALID_SG26,
    siteAreaSqm: 1000,
    baseZoningCode: 'GB1',
    parkingZone: 'PT2',
    infrastructureTier: 'OPTIMAL',
    spatialContext: {
      isHeritageProtected: true, // Fatal Blocker
    },
  };
  const heritageResult = OpportunityScoringService.evaluateOpportunity(heritageBlockInput);
  assert.equal(heritageResult.hasPotentialBlocker, true);
  assert.equal(heritageResult.verdict, 'POTENTIAL_BLOCKER_REQUIRES_REVIEW');
  assert.equal(heritageResult.opportunityScore, 25);
  // Verify transparent raw sub-scores are preserved
  assert.equal(heritageResult.subScores.transitAccessibility, 100);
  assert.equal(heritageResult.subScores.infrastructureCapacity, 100);
  assert.ok(heritageResult.reportedPotentialBlockers.some((b) => b.includes('HERITAGE')));
  assert.ok(heritageResult.statutoryCitations.some((c) => c.includes('Potential heritage')));

  // Critical wastewater moratorium acts as fatal blocker
  const sewerMoratoriumInput: OpportunityEvaluationInput = {
    sg26: VALID_SG26,
    siteAreaSqm: 1000,
    baseZoningCode: 'GB1',
    infrastructureTier: 'CRITICAL_MORATORIUM', // Fatal Blocker
  };
  const moratoriumResult = OpportunityScoringService.evaluateOpportunity(sewerMoratoriumInput);
  assert.equal(moratoriumResult.hasPotentialBlocker, true);
  assert.equal(moratoriumResult.verdict, 'POTENTIAL_BLOCKER_REQUIRES_REVIEW');
  assert.equal(moratoriumResult.opportunityScore, 25);
  assert.ok(moratoriumResult.reportedPotentialBlockers.some((b) => b.includes('INFRASTRUCTURE_REQUIRES_REVIEW')));
});

// ------------------------------------------------------------
// 9. EXPRESS ROUTE HANDLER & AUTHENTICATION PARITY
// ------------------------------------------------------------
test('handleOpportunityEvaluationRequest - rejects malformed SG26 code with 400', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: INVALID_SG26 },
      headers: { authorization: 'Bearer test-token' },
      body: {},
    },
    res,
    { verifyToken: async () => ({ uid: 'valid-user' }) }
  );

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, 'INVALID_SG26');
});

test('handleOpportunityEvaluationRequest - rejects unauthenticated requests with 401', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: {},
      body: {},
    },
    res,
    { verifyToken: async () => ({ uid: 'valid-user' }) }
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, 'UNAUTHENTICATED');
});

test('handleOpportunityEvaluationRequest - rejects invalid Bearer token with 401', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: { authorization: 'Bearer invalid-token' },
      body: {},
    },
    res,
    {
      verifyToken: async () => {
        throw new Error('Token verification failed');
      },
    }
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, 'UNAUTHENTICATED');
});

test('handleOpportunityEvaluationRequest - fails closed when auth provider unconfigured with 500', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: { authorization: 'Bearer some-token' },
      body: {},
    },
    res,
    undefined // Omitted deps
  );

  assert.equal(res.statusCode, 500);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, 'AUTH_PROVIDER_UNAVAILABLE');
});

test('handleOpportunityEvaluationRequest - evaluates valid request for authenticated user', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: { authorization: 'Bearer valid-token' },
      body: {
        siteAreaSqm: 800,
        baseZoningCode: 'GB1',
        parkingZone: 'PT1',
        existingBuiltGfaSqm: 200,
      },
    },
    res,
    { verifyToken: async () => ({ uid: 'user_12345' }) }
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.ok(res.body.data);
  assert.equal(res.body.data.sg26, VALID_SG26);
  assert.equal(res.body.data.baseZoningCode, 'GB1');
  assert.equal(res.body.data.siteAreaSqm, 800);
  assert.equal(res.body.data.envelope.maxPermissibleGfaSqm, 1200); // 800 * 1.5
  assert.equal(res.body.data.headroom.zoningHeadroomSqm, 1000);   // 1200 - 200
  assert.ok(res.body.data.opportunityScore > 0);
  assert.ok(res.body.data.statutoryCitations.length > 0);
  assert.equal(res.body.data.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
  assert.ok(res.body.data.limitations.length > 0);
});

test('handleOpportunityEvaluationRequest - rejects missing parcel inputs with 400 MISSING_PARCEL_FACTS', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: { authorization: 'Bearer valid-token' },
      body: {},
    },
    res,
    { verifyToken: async () => ({ uid: 'user_12345' }), parcelsStore: CADASTRE_PARCELS_STORE }
  );

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, 'MISSING_PARCEL_FACTS');
});

test('handleOpportunityEvaluationRequest - rejects invalid scenario input with 400 INVALID_SCENARIO_INPUT', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: VALID_SG26 },
      headers: { authorization: 'Bearer valid-token' },
      body: { siteAreaSqm: -50, baseZoningCode: 'SR1' },
    },
    res,
    { verifyToken: async () => ({ uid: 'user_12345' }), parcelsStore: CADASTRE_PARCELS_STORE }
  );

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, 'INVALID_SCENARIO_INPUT');
});

// ------------------------------------------------------------
// 10. DMS TABLE 13 USE-SPECIFIC PARKING BAY TESTS
// ------------------------------------------------------------
test('OpportunityScoringService - computes DMS Table 13 parking bay quotas across land use classes', () => {
  // Dwelling house: <= 350m² -> 1 bay, > 350m² -> 2 bays
  const smallErf = OpportunityScoringService.calculateDmsParkingRequirement('dwelling_house', 300, 300, 'STANDARD');
  assert.equal(smallErf.standardBayRequirement, 1);
  assert.equal(smallErf.effectiveBayRequirement, 1);
  assert.equal(smallErf.reliefFactor, 1.0);

  const largeErf = OpportunityScoringService.calculateDmsParkingRequirement('dwelling_house', 500, 500, 'STANDARD');
  assert.equal(largeErf.standardBayRequirement, 2);
  assert.equal(largeErf.effectiveBayRequirement, 2);
  assert.equal(largeErf.reliefFactor, 1.0);

  // Dwelling house in PT1 (50% reduction, min 1 bay)
  const pt1House = OpportunityScoringService.calculateDmsParkingRequirement('dwelling_house', 500, 500, 'PT1');
  assert.equal(pt1House.standardBayRequirement, 2);
  assert.equal(pt1House.effectiveBayRequirement, 1);
  assert.equal(pt1House.reliefFactor, 0.5);

  // Dwelling house in PT2 (0 bays)
  const pt2House = OpportunityScoringService.calculateDmsParkingRequirement('dwelling_house', 500, 500, 'PT2');
  assert.equal(pt2House.standardBayRequirement, 2);
  assert.equal(pt2House.effectiveBayRequirement, 0);
  assert.equal(pt2House.reliefFactor, 0.0);

  // Office: 4 bays / 100m² GFA in STANDARD, 2 bays / 100m² in PT1 (50% relief), 0 in PT2
  const officeStd = OpportunityScoringService.calculateDmsParkingRequirement('office', 1000, 1000, 'STANDARD');
  assert.equal(officeStd.standardBayRequirement, 40); // (1000/100) * 4
  assert.equal(officeStd.effectiveBayRequirement, 40);

  const officePt1 = OpportunityScoringService.calculateDmsParkingRequirement('office', 1000, 1000, 'PT1');
  assert.equal(officePt1.standardBayRequirement, 40);
  assert.equal(officePt1.effectiveBayRequirement, 20); // (1000/100) * 2
  assert.equal(officePt1.reliefFactor, 0.5);

  const officePt2 = OpportunityScoringService.calculateDmsParkingRequirement('office', 1000, 1000, 'PT2');
  assert.equal(officePt2.effectiveBayRequirement, 0);
  assert.equal(officePt2.reliefFactor, 0.0);

  // Flats: 2.0 bays per unit Standard (1.75 + 0.25 visitor), 1.25 bays per unit PT1, 0 PT2
  // 400 m² GFA -> 5 units -> ceil(5 * 2.0) = 10 standard bays, ceil(5 * 1.25) = 7 PT1 bays
  const flatsStd = OpportunityScoringService.calculateDmsParkingRequirement('flats', 600, 400, 'STANDARD');
  assert.equal(flatsStd.standardBayRequirement, 10);
  assert.equal(flatsStd.effectiveBayRequirement, 10);
  assert.match(flatsStd.citation, /CoCT MPBL Schedule 3 \(DMS\) Chapter 15, Item 137/);

  const flatsPt1 = OpportunityScoringService.calculateDmsParkingRequirement('flats', 600, 400, 'PT1');
  assert.equal(flatsPt1.standardBayRequirement, 10);
  assert.equal(flatsPt1.effectiveBayRequirement, 7);

  const flatsPt2 = OpportunityScoringService.calculateDmsParkingRequirement('flats', 600, 400, 'PT2');
  assert.equal(flatsPt2.effectiveBayRequirement, 0);

  // 10-unit GR2 flats (800 m² GFA -> 10 units): 20 Standard, 13 PT1, 0 PT2
  const tenFlatsStd = OpportunityScoringService.calculateDmsParkingRequirement('flats', 800, 800, 'STANDARD');
  assert.equal(tenFlatsStd.standardBayRequirement, 20);
  assert.equal(tenFlatsStd.effectiveBayRequirement, 20);

  const tenFlatsPt1 = OpportunityScoringService.calculateDmsParkingRequirement('flats', 800, 800, 'PT1');
  assert.equal(tenFlatsPt1.standardBayRequirement, 20);
  assert.equal(tenFlatsPt1.effectiveBayRequirement, 13);

  // 250 m² restaurant: 2 bays/25m² Standard = 20 bays, 1 bay/25m² PT1 = 10 bays, 0 PT2
  const restStd = OpportunityScoringService.calculateDmsParkingRequirement('restaurant', 500, 250, 'STANDARD');
  assert.equal(restStd.standardBayRequirement, 20);
  assert.equal(restStd.effectiveBayRequirement, 20);

  const restPt1 = OpportunityScoringService.calculateDmsParkingRequirement('restaurant', 500, 250, 'PT1');
  assert.equal(restPt1.standardBayRequirement, 20);
  assert.equal(restPt1.effectiveBayRequirement, 10);

  const restPt2 = OpportunityScoringService.calculateDmsParkingRequirement('restaurant', 500, 250, 'PT2');
  assert.equal(restPt2.effectiveBayRequirement, 0);

  // Cross-service parity: OpportunityScoringService, DepartureDeltaService, and PlanningScreeningService
  for (const parkingZone of ['STANDARD', 'PT1', 'PT2'] as ParkingZone[]) {
    const oppFlats = OpportunityScoringService.calculateDmsParkingRequirement('flats', 800, 800, parkingZone);
    const depFlats = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'GR2', {
      proposedHeightM: 15,
      proposedFloorFactor: 1.0,
      proposedCoveragePct: 60,
      proposedStreetSetbackM: 3.5,
      proposedCommonSetbackM: 3.0,
      expectedUnits: 10,
      proposedLandUseClass: 'flats',
      parkingZone,
    });
    const screenFlats = PlanningScreeningService.evaluateProposal(
      { id: 'test-gr2', erfNumber: '100', zoning: 'GR2', areaSqm: 800 } as any,
      {
        proposedLandUse: 'Flats',
        proposedLandUseClass: 'flats',
        parkingZone,
        estimatedFloorAreaM2: 800,
        estimatedUnits: 10,
        proposedHeightM: 15,
        parkingBaysProvided: 0,
      }
    );
    const depBays = depFlats.deltas.find((d) => d.dimension === 'PARKING')?.statutoryLimit;
    const screenParkRule = screenFlats.ruleEvaluations.find((r) => r.ruleId === 'MPBL-PARK-03');
    assert.ok(screenParkRule);
    const screenBays = Number(String(screenParkRule.thresholdValue).split(' ')[0]);
    assert.equal(oppFlats.effectiveBayRequirement, depBays);
    assert.equal(oppFlats.effectiveBayRequirement, screenBays);
    assert.equal(screenParkRule.policyReference, 'CoCT MPBL Schedule 3 (DMS) Chapter 15, Item 137');
    assert.ok(!screenParkRule.policyReference.includes('CoCT Parking Minimum Standards By-Law'));
  }

  // calculateParkingRelief integration with proposedLandUseClass
  const parkingWithClass = OpportunityScoringService.calculateParkingRelief(1000, 'PT1', 300, 'office', 1000);
  assert.equal(parkingWithClass.proposedLandUseClass, 'office');
  assert.equal(parkingWithClass.standardBayRequirement, 40);
  assert.equal(parkingWithClass.effectiveBayRequirement, 20);
  assert.equal(parkingWithClass.reliefFactor, 0.5);
  assert.equal(parkingWithClass.subScore, 75); // PT1 transit score
  assert.match(parkingWithClass.citation, /DMS Table 13 \(office\)/);

  // calculateParkingRelief without proposedLandUseClass retains null bay requirements
  const parkingWithoutClass = OpportunityScoringService.calculateParkingRelief(1000, 'PT1', 300);
  assert.equal(parkingWithoutClass.proposedLandUseClass, undefined);
  assert.equal(parkingWithoutClass.standardBayRequirement, null);
  assert.equal(parkingWithoutClass.effectiveBayRequirement, null);
  assert.equal(parkingWithoutClass.reliefFactor, null);
  assert.equal(parkingWithoutClass.subScore, 75);
});

// ------------------------------------------------------------
// 11. TIERED BLOCKER VERDICTS & DIMENSION PROVENANCE
// ------------------------------------------------------------
test('OpportunityScoringService - badged DEMO_FIXTURE evidence scores identically but is never authoritative', () => {
  const sharedInput = {
    sg26: 'C0160007000010290000000000',
    siteAreaSqm: 495,
    baseZoningCode: 'SR1',
    // Supplied so zoningHeadroom is genuinely derived from the parcel facts rather
    // than falling back to DEFAULT_ASSUMPTION, which would make the label assertion
    // below vacuous.
    existingBuiltGfaSqm: 200,
    spatialContext: { isHeritageProtected: true, heritageGrade: 'Grade 1' },
  };
  const authoritative = OpportunityScoringService.evaluateOpportunity({
    ...sharedInput,
    evidenceProvenance: 'AUTHORITATIVE_CADASTRE',
  });
  const demoFixture = OpportunityScoringService.evaluateOpportunity({
    ...sharedInput,
    evidenceProvenance: 'DEMO_FIXTURE_CADASTRE',
  });

  // Scores are unchanged by the badge — only the claim about provenance differs.
  assert.equal(demoFixture.opportunityScore, authoritative.opportunityScore);
  assert.equal(demoFixture.hasPotentialBlocker, true);

  // The claim must differ: a synthetic fixture may not report an authoritative statutory block.
  assert.equal(demoFixture.evidenceStatus, 'DEMO_FIXTURE_CADASTRE');
  assert.equal(demoFixture.verdict, 'POTENTIAL_BLOCKER_REQUIRES_REVIEW');
  assert.notEqual(demoFixture.verdict, 'STATUTORILY_BLOCKED');
  assert.equal(demoFixture.dimensionProvenance.zoningHeadroom, 'DEMO_FIXTURE');
  assert.equal(demoFixture.dimensionProvenance.slopeBuildability, 'DEFAULT_ASSUMPTION');
});

test('handler - an undeclared parcelsStore cannot mint an authoritative verdict', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: 'wcgp-1029' },
      headers: { authorization: 'Bearer valid-token' },
      body: {},
    },
    res,
    { verifyToken: async () => ({ uid: 'user_12345' }), parcelsStore: CADASTRE_PARCELS_STORE }
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(
    res.body.data.evidenceStatus,
    'DEMO_FIXTURE_CADASTRE',
    'a store that does not declare its provenance is synthetic by default'
  );
  // Nothing may read as authoritative when the facts came from a fixture.
  assert.equal(res.body.data.dimensionProvenance.zoningHeadroom !== 'AUTHORITATIVE', true);
});

test('handler - a store explicitly declared authoritative still reports authoritative', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: 'wcgp-1029' },
      headers: { authorization: 'Bearer valid-token' },
      body: {},
    },
    res,
    {
      verifyToken: async () => ({ uid: 'user_12345' }),
      parcelsStore: CADASTRE_PARCELS_STORE,
      parcelsStoreProvenance: 'AUTHORITATIVE_CADASTRE',
    }
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.evidenceStatus, 'AUTHORITATIVE_CADASTRE');
});

test('evaluateOpportunity - an AUTHORITATIVE tier cannot be self-declared by a caller', () => {
  // The browser card imports this service directly, so a caller-asserted
  // AUTHORITATIVE_CADASTRE must not survive without the server-trust marker.
  const claimed = OpportunityScoringService.evaluateOpportunity({
    sg26: 'C0160007000010290000000000',
    siteAreaSqm: 495,
    baseZoningCode: 'SR1',
    existingBuiltGfaSqm: 200,
    evidenceProvenance: 'AUTHORITATIVE_CADASTRE',
  });
  assert.equal(claimed.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
  assert.equal(claimed.dimensionProvenance.zoningHeadroom, 'USER_SUPPLIED');

  const serverMarked = OpportunityScoringService.evaluateOpportunity({
    sg26: 'C0160007000010290000000000',
    siteAreaSqm: 495,
    baseZoningCode: 'SR1',
    existingBuiltGfaSqm: 200,
    evidenceProvenance: 'AUTHORITATIVE_CADASTRE',
    provenanceSetByServer: true,
  });
  assert.equal(serverMarked.evidenceStatus, 'AUTHORITATIVE_CADASTRE');
});

// ------------------------------------------------------------
// 12. ORIGINAL TIERED VERDICT CONTROLS (unchanged behaviour)
// ------------------------------------------------------------
test('OpportunityScoringService - enforces tiered blocker verdicts and dimension provenance', () => {
  // A provenance label alone cannot verify a caller-reported blocker.
  const authFatalResult = OpportunityScoringService.evaluateOpportunity({
    sg26: 'C0160007000010290000000000',
    siteAreaSqm: 495,
    baseZoningCode: 'SR1',
    evidenceProvenance: 'AUTHORITATIVE_CADASTRE',
    spatialContext: {
      isHeritageProtected: true,
      heritageGrade: 'Grade 1',
    },
  });
  assert.equal(authFatalResult.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
  assert.equal(authFatalResult.hasPotentialBlocker, true);
  assert.equal(authFatalResult.verdict, 'POTENTIAL_BLOCKER_REQUIRES_REVIEW');
  assert.ok(authFatalResult.opportunityScore <= 25);
  assert.equal(authFatalResult.dimensionProvenance.zoningHeadroom, 'DEFAULT_ASSUMPTION');
  assert.ok(authFatalResult.reportedPotentialBlockers.every((b) => !/strictly prohibited/i.test(b)));
  assert.equal(authFatalResult.dimensionProvenance.infrastructureCapacity, 'DEFAULT_ASSUMPTION');
  assert.equal(authFatalResult.dimensionProvenance.transitAccessibility, 'DEFAULT_ASSUMPTION');
  assert.equal(authFatalResult.dimensionProvenance.slopeBuildability, 'DEFAULT_ASSUMPTION');
  assert.equal(authFatalResult.dimensionProvenance.neighborhoodSynergy, 'DEFAULT_ASSUMPTION');

  // Caller-supplied scenario with fatal blocker -> POTENTIAL_BLOCKER_REQUIRES_REVIEW, capped at <= 25
  const userFatalResult = OpportunityScoringService.evaluateOpportunity({
    sg26: 'C0160007000010290000000000',
    siteAreaSqm: 500,
    baseZoningCode: 'SR1',
    evidenceProvenance: 'USER_SUPPLIED_UNVERIFIED',
    infrastructureTier: 'CRITICAL_MORATORIUM',
    slopePct: 3.0,
    synergyTier: 'HIGH',
    parkingZone: 'PT1',
  });
  assert.equal(userFatalResult.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
  assert.equal(userFatalResult.hasPotentialBlocker, true);
  assert.equal(userFatalResult.verdict, 'POTENTIAL_BLOCKER_REQUIRES_REVIEW');
  assert.ok(userFatalResult.opportunityScore <= 25);
  assert.equal(userFatalResult.dimensionProvenance.zoningHeadroom, 'DEFAULT_ASSUMPTION');
  assert.equal(userFatalResult.dimensionProvenance.infrastructureCapacity, 'USER_SUPPLIED');
  assert.equal(userFatalResult.dimensionProvenance.transitAccessibility, 'USER_SUPPLIED');
  assert.equal(userFatalResult.dimensionProvenance.slopeBuildability, 'USER_SUPPLIED');
  assert.equal(userFatalResult.dimensionProvenance.neighborhoodSynergy, 'USER_SUPPLIED');

  // Authoritative parcel with conditional gate (steep slope > 25%) applies deduction without fatal cap
  const steepSlopeResult = OpportunityScoringService.evaluateOpportunity({
    sg26: 'C0160007000010290000000000',
    siteAreaSqm: 495,
    baseZoningCode: 'SR1',
    evidenceProvenance: 'AUTHORITATIVE_CADASTRE',
    slopePct: 28.0, // > 25% triggers CONDITIONAL_GATE deduction (-20 pts)
    infrastructureTier: 'OPTIMAL',
    parkingZone: 'PT2',
    synergyTier: 'HIGH',
  });
  assert.equal(steepSlopeResult.hasPotentialBlocker, false);
  assert.notEqual(steepSlopeResult.verdict, 'STATUTORILY_BLOCKED');
  assert.ok(steepSlopeResult.opportunityScore > 25); // Not capped at 25
  assert.ok(steepSlopeResult.statutoryCitations.some((c) => c.includes('MPBL §161') || c.includes('DMS Section 161')));
});

// ------------------------------------------------------------
// 12. ROUTE HANDLER DUAL-MODE RESOLUTION
// ------------------------------------------------------------
test('handleOpportunityEvaluationRequest - resolves store facts and badges them DEMO unless provenance is declared', async () => {
  const res = responseCapture();
  // Call with empty body on fixture parcel wcgp-1029
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: 'wcgp-1029' },
      headers: { authorization: 'Bearer valid-token' },
      body: {},
    },
    res,
    {
      verifyToken: async () => ({ uid: 'user_12345' }),
      parcelsStore: CADASTRE_PARCELS_STORE,
    }
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  // Resolution behaviour is identical to trunk's; only the PROVENANCE label differs.
  // CADASTRE_PARCELS_STORE declares itself synthetic, so it must badge DEMO — and must
  // not be reported as USER_SUPPLIED, which would credit the caller for fixture data.
  assert.equal(res.body.data.evidenceStatus, 'DEMO_FIXTURE_CADASTRE');
  assert.equal(res.body.data.baseZoningCode, 'SR1');
  assert.equal(res.body.data.siteAreaSqm, 495);
  assert.equal(res.body.data.envelope.maxPermissibleGfaSqm, 495); // 495 * 1.0 (SR1 floor factor)
  // No existingBuiltGfaSqm was supplied, so this dimension stays an assumption even
  // though the parcel facts came from the store; the store tier is asserted via
  // evidenceStatus above.

  // Caller override on same parcel triggers scenario simulation
  const overrideRes = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: 'wcgp-1029' },
      headers: { authorization: 'Bearer valid-token' },
      body: {
        siteAreaSqm: 1200,
        baseZoningCode: 'GB1',
        proposedLandUseClass: 'office',
        parkingZone: 'PT1',
      },
    },
    overrideRes,
    {
      verifyToken: async () => ({ uid: 'user_12345' }),
      parcelsStore: CADASTRE_PARCELS_STORE,
    }
  );

  assert.equal(overrideRes.statusCode, 200);
  assert.equal(overrideRes.body.success, true);
  assert.equal(overrideRes.body.data.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
  assert.equal(overrideRes.body.data.baseZoningCode, 'GB1');
  assert.equal(overrideRes.body.data.siteAreaSqm, 1200);
  assert.equal(overrideRes.body.data.parking.proposedLandUseClass, 'office');
  assert.equal(overrideRes.body.data.parking.effectiveBayRequirement, 36); // (1800 GFA / 100) * 2
  assert.equal(overrideRes.body.data.dimensionProvenance.zoningHeadroom, 'DEFAULT_ASSUMPTION');
});

test('handleOpportunityEvaluationRequest - mixed inputs cannot erase stored flags or gain authority', async () => {
  const res = responseCapture();
  await handleOpportunityEvaluationRequest(
    {
      params: { sg26: 'wcgp-1029' },
      headers: { authorization: 'Bearer valid-token' },
      body: {
        siteAreaSqm: 1200,
        existingBuiltGfaSqm: 100,
        infrastructureTier: 'OPTIMAL',
        parkingZone: 'PT1',
        slopePct: 8,
        synergyTier: 'HIGH',
        spatialContext: { isFloodLineHazard: false },
      },
    },
    res,
    {
      verifyToken: async () => ({ uid: 'user_12345' }),
      parcelsStore: [{ id: 'wcgp-1029', zoningCode: 'SR1', isFloodLineHazard: true }],
    }
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.data.siteAreaSqm, 1200);
  assert.equal(res.body.data.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
  assert.equal(res.body.data.verdict, 'POTENTIAL_BLOCKER_REQUIRES_REVIEW');
  assert.ok(res.body.data.opportunityScore <= 25);
  assert.ok(res.body.data.reportedPotentialBlockers.some((b: string) => b.includes('FLOOD')));
  assert.deepEqual(Object.values(res.body.data.dimensionProvenance), [
    'USER_SUPPLIED', 'USER_SUPPLIED', 'USER_SUPPLIED', 'USER_SUPPLIED', 'USER_SUPPLIED',
  ]);
});

test('handleOpportunityEvaluationRequest - rejects malformed spatial context and partial identifier matches', async () => {
  const deps = {
    verifyToken: async () => ({ uid: 'user_12345' }),
    parcelsStore: [{ id: 'wcgp-1029', erfNumber: '1029', extentM2: 495, zoningCode: 'SR1' }],
  };
  const malformed = responseCapture();
  await handleOpportunityEvaluationRequest(
    { params: { sg26: 'wcgp-1029' }, headers: { authorization: 'Bearer token' }, body: { spatialContext: 'bad' } },
    malformed,
    deps
  );
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.body.code, 'INVALID_SCENARIO_INPUT');

  const collision = responseCapture();
  await handleOpportunityEvaluationRequest(
    { params: { sg26: 'C0160007000010290000000000' }, headers: { authorization: 'Bearer token' }, body: {} },
    collision,
    deps
  );
  assert.equal(collision.statusCode, 400);
  assert.equal(collision.body.code, 'MISSING_PARCEL_FACTS');
});

test('OpportunityScoreCard - exports valid React component for planning drawer integration', async () => {
  const { OpportunityScoreCard } = await import('../src/components/planning/permitwise/OpportunityScoreCard');
  assert.strictEqual(typeof OpportunityScoreCard, 'function', 'OpportunityScoreCard must export a valid component function');
});

test('OpportunityScoreCard - does not fabricate missing parcel area or zoning', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { OpportunityScoreCard } = await import('../src/components/planning/permitwise/OpportunityScoreCard');
  const missing = renderToStaticMarkup(React.createElement(OpportunityScoreCard, { parcel: { id: 'demo' } as any }));
  assert.match(missing, /unavailable/i);
  assert.doesNotMatch(missing, /Site Extent: 500|• SR1/);
  const valid = renderToStaticMarkup(React.createElement(OpportunityScoreCard, {
    parcel: { id: 'demo', areaSqm: 495, zoning: 'SR1' } as any,
  }));
  assert.match(valid, /495/);
  assert.match(valid, /Unverified Scenario Analysis/);
});
