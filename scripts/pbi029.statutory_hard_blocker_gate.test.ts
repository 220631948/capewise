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

    // No density addition -> CONDITIONAL GATE (Score deduction -15)
    const zeroDensityProposal: ProposalContext = { additionalUnits: 0, additionalFar: 0 };
    const condAssessment = StatutoryHardBlockerService.evaluate('C01600070000102900000', baseContext, zeroDensityProposal);
    assert.strictEqual(condAssessment.hasFatalBlocker, false);
    assert.strictEqual(condAssessment.scoreCap, null);
    assert.strictEqual(condAssessment.totalScoreDeductions, 15);
    assert.strictEqual(condAssessment.verdict, 'CONDITIONAL_CLEARANCE_REQUIRED');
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

  await t.test('11c. Roman-numeral Grade I/II, HPOZ Grade 3A-3C, NHRA s38(1) triggers, and slope citation', () => {
    // Roman numeral Grade I and Grade II trigger HERITAGE_GRADE_1_OR_2 FATAL_BLOCKER
    for (const grade of ['Grade I', 'Grade II', 'I', 'II']) {
      const res = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
        isHeritageProtected: true,
        heritageGrade: grade,
        isCoastalHazardZone: false,
        isFloodLineHazard: false,
        evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      });
      const fatalFinding = res.findings.find((f) => f.key === 'HERITAGE_GRADE_1_OR_2');
      assert.strictEqual(fatalFinding?.active, true, `${grade} must activate HERITAGE_GRADE_1_OR_2`);
      assert.strictEqual(res.hasFatalBlocker, true);
      assert.strictEqual(res.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    }

    // HPOZ and Grade 3A, 3B, 3C activate HERITAGE_HPOZ_OR_GRADE_3 CONDITIONAL_GATE
    for (const grade of ['Grade 3A', 'Grade 3B', 'Grade 3C']) {
      const res = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
        isHeritageProtected: true,
        heritageGrade: grade,
        isCoastalHazardZone: false,
        isFloodLineHazard: false,
        evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      });
      const grade3Finding = res.findings.find((f) => f.key === 'HERITAGE_HPOZ_OR_GRADE_3');
      assert.strictEqual(grade3Finding?.active, true, `${grade} must activate HERITAGE_HPOZ_OR_GRADE_3`);
      assert.strictEqual(grade3Finding?.severity, 'CONDITIONAL_GATE');
      assert.strictEqual(res.hasFatalBlocker, false);
      assert.strictEqual(res.verdict, 'CONDITIONAL_CLEARANCE_REQUIRED');
    }

    // All four NHRA Section 38(1) triggers activate HERITAGE_NHRA_SECTION_38_NID
    const baseClean: SpatialBlockerContext = {
      isHeritageProtected: false,
      isCoastalHazardZone: false,
      isFloodLineHazard: false,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    };
    const s38Cases: Array<{ label: string; proposal: ProposalContext; expectedSub: string }> = [
      { label: 'site > 5,000 m²', proposal: { siteAreaSqm: 5500 }, expectedSub: 's38(1)(c)(i)' },
      { label: '3+ erven consolidation', proposal: { affectedErvenCount: 3 }, expectedSub: 's38(1)(c)(ii)' },
      { label: 'rezoning > 10,000 m²', proposal: { isRezoning: true, rezoningAreaSqm: 12000 }, expectedSub: 's38(1)(d)' },
      { label: 'linear works > 300 m', proposal: { linearDevelopmentLengthM: 450 }, expectedSub: 's38(1)(a)' },
    ];
    for (const c of s38Cases) {
      const res = StatutoryHardBlockerService.evaluate('C01600070000102900000', baseClean, c.proposal);
      const nidFinding = res.findings.find((f) => f.key === 'HERITAGE_NHRA_SECTION_38_NID');
      assert.strictEqual(nidFinding?.active, true, `NHRA s38(1) must trigger for ${c.label}`);
      assert.strictEqual(nidFinding?.severity, 'CONDITIONAL_GATE');
      assert.ok(
        nidFinding?.statutoryNotice.includes(c.expectedSub),
        `NHRA s38(1) notice must cite ${c.expectedSub}`
      );
      assert.strictEqual(res.verdict, 'CONDITIONAL_CLEARANCE_REQUIRED');
    }

    // Slope finding omits MPBL §161 and DMS Section 161
    const slopeRes = StatutoryHardBlockerService.evaluate('C01600070000102900000', {
      ...baseClean,
      slopePercentage: 30,
    });
    const slopeFinding = slopeRes.findings.find((f) => f.key === 'SLOPE_GEOTECHNICAL_BURDEN');
    assert.strictEqual(slopeFinding?.active, true);
    assert.ok(!slopeFinding?.statute.includes('161'), 'Slope statute must not cite MPBL §161');
    assert.ok(!slopeFinding?.statutoryNotice.includes('161'), 'Slope notice must not cite DMS Section 161');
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
      parcelsStore: [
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

});
