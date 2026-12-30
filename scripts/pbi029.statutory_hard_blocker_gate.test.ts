/**
 * FILE: scripts/pbi029.statutory_hard_blocker_gate.test.ts
 * PURPOSE: Comprehensive unit and integration test suite for PBI-029: Statutory Hard Blocker Gate.
 *          Verifies StatutoryHardBlockerService deterministic evaluation, tri-tier advisory taxonomy (Pattern 2),
 *          sub-screener adapters, route handler fail-closed security, and DepartureDeltaService delegation.
 * LAST-VERIFIED: 2026-10-31
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StatutoryHardBlockerService,
  handleStatutoryBlockerRequest,
  isValidSg26,
  type SpatialBlockerContext,
  type ProposalContext,
  type BlockerRouteDeps,
} from '../src/services/permitwise/StatutoryHardBlockerService';
import { DepartureDeltaService } from '../src/services/permitwise/DepartureDeltaService';
import { CADASTRE_PARCELS_STORE } from '../src/source_connectors/cctOpenDataClient';
import { PermitWiseScreeningOrchestrator } from '../src/services/permitwise/PermitWiseScreeningOrchestrator';

test('PBI-029: Statutory Hard Blocker Gate Suite', async (t) => {

  await t.test('1. SG26 Validation', () => {
    assert.strictEqual(isValidSg26('C01600070000102900000'), true);
    assert.strictEqual(isValidSg26('c01600070000102900000'), true, 'Should accept lowercase and trim');
    assert.strictEqual(isValidSg26('C01600070000102900000   '), true, 'Should trim whitespace');
    assert.strictEqual(isValidSg26('SHORT'), false, 'Too short');
    assert.strictEqual(isValidSg26(''), false, 'Empty string');
    assert.strictEqual(isValidSg26('C016000700001029000001234567890'), false, 'Too long (>26 chars)');
    assert.strictEqual(isValidSg26('C0160007!@#$102900000'), false, 'Invalid characters');
  });

  await t.test('2. Missing Core Layers Evaluates to INSUFFICIENT_EVIDENCE (Fail-Closed)', () => {
    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', {});
    assert.strictEqual(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
    assert.strictEqual(assessment.scoreCap, null, 'Must not invent arbitrary numerical score caps');
    assert.strictEqual(assessment.hasFatalBlocker, false);
    assert.ok(assessment.approvalPathway.includes('Specialized Statutory Investigation Required') ||
              assessment.approvalPathway.includes('Conveyancing Search Required'));
    assert.ok(assessment.statutoryNotices.some((n) => n.includes('Core statutory layers unverified')));
    assert.ok(!JSON.stringify(assessment).includes('CLEAR_OF_IDENTIFIED_BLOCKERS'), 'Must never emit CLEAR badge');
  });

  await t.test('3. Explicit Clean Parcel Returns NO_IDENTIFIED_BLOCKERS_ADVISORY', () => {
    const cleanContext: SpatialBlockerContext = {
      isHeritageProtected: false,
      isHeritageGrade1Or2: false,
      isCoastalHazardZone: false,
      isCoastalSetbackZone: false,
      isFloodLineHazard: false,
      hasRoadReservation: false,
      hasCriticalInfrastructureMoratorium: false,
      isProtectedNatureReserve: false,
      slopePercentage: 5,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };

    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', cleanContext);
    assert.strictEqual(assessment.verdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
    assert.strictEqual(assessment.hasFatalBlocker, false);
    assert.strictEqual(assessment.scoreCap, null);
    assert.strictEqual(assessment.totalScoreDeductions, 0);
    assert.ok(assessment.advisoryDisclaimer.includes('Advisory intelligence only'));
    assert.ok(!JSON.stringify(assessment).includes('CLEAR_OF_IDENTIFIED_BLOCKERS'), 'Must never emit CLEAR badge');
  });

  await t.test('4. Fatal Blocker: Heritage Grade 1/2 Demolition Ban', () => {
    const authoritativeContext: SpatialBlockerContext = {
      isHeritageGrade1Or2: true,
      heritageGrade: 'Grade 1',
      isCoastalHazardZone: false,
      isFloodLineHazard: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };

    const authAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', authoritativeContext);
    assert.strictEqual(authAssessment.hasFatalBlocker, true);
    assert.strictEqual(authAssessment.scoreCap, 25, 'Score cap must strictly equal 25');
    assert.strictEqual(authAssessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    assert.ok(authAssessment.statutoryNotices.some((n) => n.includes('NHRA §27')));

    // Demo/User fixture yields PROVISIONAL_SCENARIO_CAP
    const demoContext: SpatialBlockerContext = {
      ...authoritativeContext,
      evidenceProvenance: 'DEMO_FIXTURE_SPATIAL',
    };
    const demoAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', demoContext);
    assert.strictEqual(demoAssessment.hasFatalBlocker, true);
    assert.strictEqual(demoAssessment.scoreCap, 25);
    assert.strictEqual(demoAssessment.verdict, 'PROVISIONAL_SCENARIO_CAP');
  });

  await t.test('5. Fatal Blocker: Coastal Hazard & Wave Run-Up Line', () => {
    const context: SpatialBlockerContext = {
      isCoastalHazardZone: true,
      isHeritageProtected: false,
      isFloodLineHazard: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };
    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', context);
    assert.strictEqual(assessment.hasFatalBlocker, true);
    assert.strictEqual(assessment.scoreCap, 25);
    assert.strictEqual(assessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    assert.ok(assessment.statutoryNotices.some((n) => n.includes('NEM:ICMA')));
  });

  await t.test('6. Fatal Blocker: 1:100 Year Stormwater Floodline Corridor', () => {
    const context: SpatialBlockerContext = {
      isFloodLineHazard: true,
      isHeritageProtected: false,
      isCoastalHazardZone: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };
    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', context);
    assert.strictEqual(assessment.hasFatalBlocker, true);
    assert.strictEqual(assessment.scoreCap, 25);
    assert.strictEqual(assessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    assert.ok(assessment.statutoryNotices.some((n) => n.includes('Stormwater By-Law')));
  });

  await t.test('7. Fatal Blocker: Statutory Road Reserve Widening', () => {
    const context: SpatialBlockerContext = {
      hasRoadReservation: true,
      isHeritageProtected: false,
      isFloodLineHazard: false,
      isCoastalHazardZone: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };
    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', context);
    assert.strictEqual(assessment.hasFatalBlocker, true);
    assert.strictEqual(assessment.scoreCap, 25);
    assert.ok(assessment.statutoryNotices.some((n) => n.includes('Roads Ordinance 19 of 1976')));
    assert.ok(assessment.statutoryNotices.some((n) => n.includes('Constitution Section 25(2)-(3)')));
    assert.ok(assessment.statutoryNotices.some((n) => n.includes('MPBL Sections 49, 50, and 66')));
    const roadFinding = assessment.findings.find((f) => f.key === 'STATUTORY_ROAD_RESERVATION');
    assert.ok(roadFinding?.statute.includes('Constitution Section 25(2)-(3)'));
    assert.ok(roadFinding?.statute.includes('MPBL Sections 49, 50, and 66'));
    assert.ok(!JSON.stringify(roadFinding).includes('CoCT Transport By-Law'));
    assert.ok(!JSON.stringify(roadFinding).toLowerCase().includes('uncompensated land surrender'));
  });

  await t.test('8. Sewer Moratorium: Density Dependent Behavior', () => {
    const baseContext: SpatialBlockerContext = {
      hasCriticalInfrastructureMoratorium: true,
      isHeritageProtected: false,
      isFloodLineHazard: false,
      isCoastalHazardZone: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };

    // Adding residential units -> FATAL BLOCKER
    const densityProposal: ProposalContext = { additionalUnits: 4 };
    const fatalAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', baseContext, densityProposal);
    assert.strictEqual(fatalAssessment.hasFatalBlocker, true);
    assert.strictEqual(fatalAssessment.scoreCap, 25);
    assert.strictEqual(fatalAssessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    const sewerFatal = fatalAssessment.findings.find((f) => f.key === 'INFRASTRUCTURE_SEWER_MORATORIUM_FATAL');
    assert.ok(sewerFatal?.statute.includes('City of Cape Town Water By-Law'));
    assert.ok(sewerFatal?.statute.includes('MPBL Section 66'));
    assert.ok(sewerFatal?.statute.includes('MPBL Section 99(2)(g)'));
    assert.ok(!JSON.stringify(sewerFatal).includes('42(e)'));

    // No density addition -> CONDITIONAL GATE (Score deduction -15)
    const zeroDensityProposal: ProposalContext = { additionalUnits: 0, additionalFar: 0 };
    const condAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', baseContext, zeroDensityProposal);
    assert.strictEqual(condAssessment.hasFatalBlocker, false);
    assert.strictEqual(condAssessment.scoreCap, null);
    assert.strictEqual(condAssessment.totalScoreDeductions, 15);
    assert.strictEqual(condAssessment.verdict, 'CONDITIONAL_CLEARANCE_REQUIRED');
    const sewerCond = condAssessment.findings.find((f) => f.key === 'INFRASTRUCTURE_SEWER_MORATORIUM_CONDITIONAL');
    assert.ok(sewerCond?.statutoryNotice.includes('MPBL Section 66'));
    assert.ok(sewerCond?.statutoryNotice.includes('Section 99(2)(g)'));
    assert.ok(!JSON.stringify(sewerCond).includes('42(e)'));
  });

  await t.test('9. Conditional Gate: NHRA §34 Structure Age Unknown vs Known', () => {
    // When age is unknown: active is false, no deduction, but advisory notice attached
    const unknownAgeContext: SpatialBlockerContext = {
      isHeritageProtected: false,
      isFloodLineHazard: false,
      isCoastalHazardZone: false,
    };
    const unknownAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', unknownAgeContext);
    assert.strictEqual(unknownAssessment.findings.find((f) => f.key === 'HERITAGE_STRUCTURE_60YR')?.active, false);
    assert.ok(unknownAssessment.statutoryNotices.some((n) => n.includes('NHRA §34')));

    // When age is verified >= 60: active is true, deduction 10
    const knownOldContext: SpatialBlockerContext = {
      ...unknownAgeContext,
      structureAgeYears: 75,
    };
    const knownAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', knownOldContext);
    const finding = knownAssessment.findings.find((f) => f.key === 'HERITAGE_STRUCTURE_60YR');
    assert.strictEqual(finding?.active, true);
    assert.strictEqual(finding?.scoreDeduction, 10);
    assert.strictEqual(knownAssessment.verdict, 'CONDITIONAL_CLEARANCE_REQUIRED');
  });

  await t.test('10. Defensive Clamping of Numeric Inputs', () => {
    const clampedContext: SpatialBlockerContext = {
      isHeritageProtected: false,
      isFloodLineHazard: false,
      isCoastalHazardZone: false,
      slopePercentage: -50, // Should be clamped to 0
    };
    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', clampedContext);
    const slopeFinding = assessment.findings.find((f) => f.key === 'SLOPE_GEOTECHNICAL_BURDEN');
    assert.strictEqual(slopeFinding?.active, false, 'Negative slope must not trigger >25% constraint');
  });

  await t.test('11. Sub-Screener Adapter Integration', () => {
    const adapterContext: SpatialBlockerContext = {
      subScreeners: {
        heritageScreener: {
          verdict: 'TRIGGERED',
          grade: 'Grade 1',
        },
        environmentalScreener: {
          verdict: 'HAZARD_INTERSECTS',
          hazardTypes: ['100YR_FLOOD'],
        },
      },
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };

    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', adapterContext);
    assert.strictEqual(assessment.hasFatalBlocker, true);
    assert.strictEqual(assessment.scoreCap, 25);
    assert.strictEqual(assessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    assert.strictEqual(assessment.fatalBlockersCount >= 2, true);
  });

  await t.test('11b. Sub-Screener Adapter: Canonical Tri-State Verdict (INSIDE_MAPPED_HPOZ) & Section 34 User-Entered Age', () => {
    // Case A: Inside HPOZ with canonical INSIDE_MAPPED_HPOZ verdict -> Fatal Blocker
    const canonicalFatalContext: SpatialBlockerContext = {
      subScreeners: {
        heritageScreener: {
          verdict: 'INSIDE_MAPPED_HPOZ',
          grade: 'Grade 1',
        },
      },
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };
    const assessmentA = StatutoryHardBlockerService.evaluate('C01600070000102900000', canonicalFatalContext);
    assert.strictEqual(assessmentA.hasFatalBlocker, true);
    assert.strictEqual(assessmentA.scoreCap, 25);
    assert.strictEqual(assessmentA.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');

    // Case B: Outside HPOZ (OUTSIDE_MAPPED_EXTENT) with Section 34 user-entered structure age >= 60 -> Conditional gate
    const canonicalConditionalContext: SpatialBlockerContext = {
      isHeritageProtected: false,
      isFloodLineHazard: false,
      isCoastalHazardZone: false,
      subScreeners: {
        heritageScreener: {
          verdict: 'OUTSIDE_MAPPED_EXTENT',
          isStructureAge60Plus: true,
          structureAgeYears: 72,
          source: 'user-entered',
        },
      },
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };
    const assessmentB = StatutoryHardBlockerService.evaluate('C01600070000102900000', canonicalConditionalContext);
    assert.strictEqual(assessmentB.hasFatalBlocker, false);
    assert.strictEqual(assessmentB.scoreCap, null);
    assert.strictEqual(assessmentB.totalScoreDeductions, 10);
    assert.strictEqual(assessmentB.verdict, 'CONDITIONAL_CLEARANCE_REQUIRED');
    const finding = assessmentB.findings.find((f) => f.key === 'HERITAGE_STRUCTURE_60YR');
    assert.strictEqual(finding?.active, true);
  });

  await t.test('12. Express Route Handler Security Guards (handleStatutoryBlockerRequest)', async () => {
    let statusCode = 200;
    let jsonPayload: any = null;
    const res = {
      status: (code: number) => {
        statusCode = code;
        return res;
      },
      json: (data: any) => {
        jsonPayload = data;
        return res;
      },
    };

    // Case A: Invalid SG26
    await handleStatutoryBlockerRequest({ params: { sg26: 'INVALID' } }, res as any);
    assert.strictEqual(statusCode, 400);
    assert.strictEqual(jsonPayload.code, 'INVALID_SG26_CODE');

    // Case B: Unauthenticated request
    await handleStatutoryBlockerRequest({ params: { sg26: 'C01600070000102900000' } }, res as any);
    assert.strictEqual(statusCode, 401);
    assert.strictEqual(jsonPayload.code, 'UNAUTHENTICATED');

    // Case C: Authenticated with mock verifyToken
    const validDeps: BlockerRouteDeps = {
      verifyToken: async (token) => {
        if (token === 'valid-user-token') return { uid: 'user_123' };
        throw new Error('Invalid token');
      },
      orchestrator: PermitWiseScreeningOrchestrator.fromParcelStore(
        [
          {
            sg26: 'C01600070000102900000',
            properties: {
              isHeritageGrade1Or2: true,
              heritageGrade: 'Grade 1',
              isFloodLineHazard: false,
              isCoastalHazardZone: false,
              isAuthoritative: false, // Synthetic demo fixture
            },
          },
        ],
        { defaultMatchMode: 'exactSpatial' }
      ),
    };

    const validReq = {
      params: { sg26: 'C01600070000102900000' },
      headers: { authorization: 'Bearer valid-user-token' },
    };

    await handleStatutoryBlockerRequest(validReq as any, res as any, validDeps);
    assert.strictEqual(statusCode, 200);
    assert.strictEqual(jsonPayload.success, true);
    assert.strictEqual(jsonPayload.assessment.hasFatalBlocker, true);
    assert.strictEqual(jsonPayload.assessment.scoreCap, 25);
    assert.strictEqual(jsonPayload.assessment.evidenceStatus, 'DEMO_FIXTURE_SPATIAL', 'Demo fixture must yield DEMO_FIXTURE_SPATIAL');
    assert.strictEqual(jsonPayload.assessment.verdict, 'PROVISIONAL_SCENARIO_CAP', 'Demo fixture must yield PROVISIONAL_SCENARIO_CAP');
  });

  await t.test('13. DepartureDeltaService Delegation and Risk Score Metric Separation', () => {
    // Proves that DepartureDeltaService delegates to StatutoryHardBlockerService,
    // maintains rawRiskScore as envelope variance, but pins effectiveRiskScore to 100 when fatal blocker is detected
    const cleanProposal = {
      maxHeightM: 10,
      floorFactor: 1.0,
      coveragePct: 50,
      streetSetbackM: 3.5,
      commonSetbackM: 1.5,
      parkingBays: 2,
    };

    const fatalSpatialContext = {
      isHeritageGrade1Or2: true,
      heritageGrade: 'Grade 1',
      isCoastalSetbackZone: false,
      isFloodline100Yr: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL' as const,
    };

    const result = DepartureDeltaService.evaluateDepartures(
      'C01600070000102900000',
      'SR1',
      cleanProposal,
      fatalSpatialContext
    );

    assert.strictEqual(result.fatalBlockerDetected, true);
    assert.strictEqual(result.feasibilityScore <= 25, true, 'Feasibility score must be capped at <= 25');
    assert.strictEqual(result.riskCategory, 'SEVERE_BLOCKER');
    assert.strictEqual(result.rawRiskScore, 0, 'Raw envelope departure variance must remain 0');
    assert.strictEqual((result as any).effectiveRiskScore, 100, 'Effective risk score must be pinned to 100 for fatal blocker');
  });

  await t.test('14. Verified Statutory Citations for Coastal 100m CPZ and Steep Slope (>25% Grade)', () => {
    const context: SpatialBlockerContext = {
      isHeritageProtected: false,
      isFloodLineHazard: false,
      isCoastalHazardZone: false,
      isCoastalSetbackZone: true,
      slopePercentage: 30,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };
    const assessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', context);
    assert.strictEqual(assessment.verdict, 'CONDITIONAL_CLEARANCE_REQUIRED');
    assert.strictEqual(assessment.totalScoreDeductions, 30);

    const cpzFinding = assessment.findings.find((f) => f.key === 'COASTAL_NEM_ICMA_CPZ');
    assert.strictEqual(cpzFinding?.active, true);
    assert.ok(cpzFinding?.statute.includes('NEM:ICMA (Act 24 of 2008) Section 17'));
    assert.ok(cpzFinding?.statute.includes('NEMA (Act 107 of 1998) Section 24(2)'));
    assert.ok(cpzFinding?.statute.includes('GN R983'));
    assert.ok(!JSON.stringify(cpzFinding).includes('NEMA §17'));

    const slopeFinding = assessment.findings.find((f) => f.key === 'SLOPE_GEOTECHNICAL_BURDEN');
    assert.strictEqual(slopeFinding?.active, true);
    assert.ok(slopeFinding?.statute.includes('CoCT MPBL Schedule 3 (DMS) Item 126'));
    assert.ok(slopeFinding?.statute.includes('National Building Regulations and Building Standards Act 103 of 1977'));
    assert.ok(slopeFinding?.statute.includes('SANS 10400-H'));
    assert.ok(!JSON.stringify(slopeFinding).includes('MPBL §161'));
    assert.ok(!JSON.stringify(slopeFinding).includes('DMS Section 161'));
  });

  await t.test('15. Fail-Closed Sub-Screener Evidence Guard Rejects Empty, Partial, and UNKNOWN_COVERAGE', () => {
    const sg26 = 'C01600070000102900000';

    // Empty subScreeners object must fail closed even with SERVER_VERIFIED_SPATIAL
    const emptySub = StatutoryHardBlockerService.evaluate(sg26, {
      subScreeners: {},
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    });
    assert.strictEqual(emptySub.verdict, 'INSUFFICIENT_EVIDENCE');

    // Partial sub-screener (heritage only) must fail closed
    const heritageOnly = StatutoryHardBlockerService.evaluate(sg26, {
      subScreeners: {
        heritageScreener: { verdict: 'OUTSIDE_MAPPED_HPOZ' },
      },
    });
    assert.strictEqual(heritageOnly.verdict, 'INSUFFICIENT_EVIDENCE');

    // Partial sub-screener (environmental only) must fail closed
    const envOnly = StatutoryHardBlockerService.evaluate(sg26, {
      subScreeners: {
        environmentalScreener: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
      },
    });
    assert.strictEqual(envOnly.verdict, 'INSUFFICIENT_EVIDENCE');

    // UNKNOWN_COVERAGE heritage verdict must fail closed even with environmental screener
    const unknownHeritage = StatutoryHardBlockerService.evaluate(sg26, {
      subScreeners: {
        heritageScreener: { verdict: 'UNKNOWN_COVERAGE' },
        environmentalScreener: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
      },
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    });
    assert.strictEqual(unknownHeritage.verdict, 'INSUFFICIENT_EVIDENCE');

    // Consent prerequisite engine alone does not attest heritage/coastal/flood layers
    const consentOnly = StatutoryHardBlockerService.evaluate(sg26, {
      subScreeners: {
        consentPrerequisiteEngine: { requiredApplicationType: 'PRIMARY_RIGHT' },
      },
    });
    assert.strictEqual(consentOnly.verdict, 'INSUFFICIENT_EVIDENCE');

    // Both concrete heritage + environmental verdicts attest all three core layers
    const fullSub = StatutoryHardBlockerService.evaluate(sg26, {
      subScreeners: {
        heritageScreener: { verdict: 'OUTSIDE_MAPPED_HPOZ' },
        environmentalScreener: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
      },
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    });
    assert.strictEqual(fullSub.verdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
  });

  await t.test('16. CADASTRE_PARCELS_STORE and handleStatutoryBlockerRequest Fail-Closed Provenance & Undefined Hazard Flags', async () => {
    // Every demo fixture record in CADASTRE_PARCELS_STORE must explicitly declare isAuthoritative: false
    assert.ok(CADASTRE_PARCELS_STORE.length > 0);
    for (const record of CADASTRE_PARCELS_STORE) {
      assert.strictEqual(record.isAuthoritative, false, `Fixture ${record.id} must be isAuthoritative: false`);
    }

    const createRes = () => {
      const state = { statusCode: 200, body: null as any };
      const res = {
        status(code: number) {
          state.statusCode = code;
          return res;
        },
        json(data: any) {
          state.body = data;
          return res;
        },
      };
      return { res, state };
    };

    const sg26 = 'C01600070000102900000';
    const demoFixtureWithSg26 = { ...CADASTRE_PARCELS_STORE[0], sg26 };

    // Case A: Matched CADASTRE_PARCELS_STORE fixture without hazard inputs -> DEMO_FIXTURE_SPATIAL + INSUFFICIENT_EVIDENCE
    const demoCapture = createRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26 },
        headers: { authorization: 'Bearer valid-user-token' },
        body: {},
      },
      demoCapture.res as any,
      {
        verifyToken: async () => ({ uid: 'user_demo' }),
        orchestrator: PermitWiseScreeningOrchestrator.fromParcelStore([demoFixtureWithSg26], {
          defaultMatchMode: 'exactSpatial',
        }),
      }
    );
    assert.strictEqual(demoCapture.state.statusCode, 200);
    assert.strictEqual(demoCapture.state.body.assessment.evidenceStatus, 'DEMO_FIXTURE_SPATIAL');
    assert.strictEqual(demoCapture.state.body.assessment.verdict, 'INSUFFICIENT_EVIDENCE');

    // Case B: Store record omitting isAuthoritative and hazard flags must NOT default to SERVER_VERIFIED_SPATIAL or NO_IDENTIFIED_BLOCKERS_ADVISORY
    const untaggedCapture = createRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26 },
        headers: { authorization: 'Bearer valid-user-token' },
        body: {},
      },
      untaggedCapture.res as any,
      {
        verifyToken: async () => ({ uid: 'user_untagged' }),
        orchestrator: PermitWiseScreeningOrchestrator.fromParcelStore(
          [{ sg26, properties: { suburb: 'Retreat' } }],
          { defaultMatchMode: 'exactSpatial' }
        ),
      }
    );
    assert.strictEqual(untaggedCapture.state.statusCode, 200);
    assert.strictEqual(untaggedCapture.state.body.assessment.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.strictEqual(untaggedCapture.state.body.assessment.verdict, 'INSUFFICIENT_EVIDENCE');

    // Case C: Authoritative store record with explicit false hazard flags -> SERVER_VERIFIED_SPATIAL + NO_IDENTIFIED_BLOCKERS_ADVISORY
    const authCleanCapture = createRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26 },
        headers: { authorization: 'Bearer valid-user-token' },
        body: {},
      },
      authCleanCapture.res as any,
      {
        verifyToken: async () => ({ uid: 'user_auth' }),
        orchestrator: PermitWiseScreeningOrchestrator.fromParcelStore(
          [
            {
              sg26,
              properties: {
                isAuthoritative: true,
                isHeritageGrade1Or2: false,
                isCoastalHazardZone: false,
                isFloodLineHazard: false,
              },
            },
          ],
          { defaultMatchMode: 'exactSpatial' }
        ),
      }
    );
    assert.strictEqual(authCleanCapture.state.statusCode, 200);
    assert.strictEqual(authCleanCapture.state.body.assessment.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.strictEqual(authCleanCapture.state.body.assessment.verdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
  });

});
