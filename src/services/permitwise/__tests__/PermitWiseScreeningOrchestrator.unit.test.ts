/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/PermitWiseScreeningOrchestrator.unit.test.ts
 * PURPOSE:
 *   Unit and integration tests for PermitWiseScreeningOrchestrator,
 *   StoreParcelEvidenceAdapter, StatutoryHardBlockerService per-layer
 *   attestation, and DepartureDeltaService AttestedSpatialEvidence
 *   delegation.
 *
 * RESPONSIBILITIES:
 *   - Verify CADASTRE_PARCELS_STORE fixtures map to DEMO_FIXTURE_SPATIAL
 *     with undefined hazard fields and INSUFFICIENT_EVIDENCE verdict
 *   - Verify SERVER_VERIFIED_SPATIAL parcels invoke heritage and
 *     environmental sub-screeners and emit immutable AttestedSpatialEvidence
 *   - Verify bounded sub-screener timeouts and UNKNOWN_COVERAGE verdicts
 *     degrade to unverified (undefined) and INSUFFICIENT_EVIDENCE
 *   - Verify provenance non-escalation (DEMO_FIXTURE_SPATIAL and
 *     USER_SUPPLIED_UNVERIFIED never upgraded to SERVER_VERIFIED_SPATIAL)
 *   - Verify coastal CPZ vs coastal hazard separation, moratorium and
 *     nature reserve fatal blockers, coverageRisk MCDA scoring, and
 *     omitted optional setback preservation
 *   - Verify both route handlers delegate context assembly to the orchestrator
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - PermitWiseScreeningOrchestrator
 *   - createStoreParcelEvidenceAdapter
 *   - StatutoryHardBlockerService & handleStatutoryBlockerRequest
 *   - DepartureDeltaService & handleDepartureEvaluationRequest
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../PermitWiseScreeningOrchestrator
 *   - ../StatutoryHardBlockerService
 *   - ../DepartureDeltaService
 *   - ../../../source_connectors/cctOpenDataClient
 *
 * DATA FLOW:
 *   Input:  Synthetic parcel fixtures, verified parcel records, and mocked
 *           sub-screener responses / timeouts
 *   Output: Assertions on AttestedSpatialEvidence, StatutoryBlockerAssessment,
 *           and DepartureEvaluationResult
 *
 * CHANGE NOTES:
 *   - Created alongside PermitWiseScreeningOrchestrator.
 *
 * AI AGENT NOTES:
 *   - Purely deterministic; never performs real network I/O.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PermitWiseScreeningOrchestrator,
  createStoreParcelEvidenceAdapter,
  isAttestedSpatialEvidence,
  type ParcelEvidenceAdapter,
} from '../PermitWiseScreeningOrchestrator';
import {
  StatutoryHardBlockerService,
  handleStatutoryBlockerRequest,
} from '../StatutoryHardBlockerService';
import {
  DepartureDeltaService,
  handleDepartureEvaluationRequest,
} from '../DepartureDeltaService';
import { CADASTRE_PARCELS_STORE } from '../../../fixtures/cadastreDemoFixtures';
import type { HeritageStatusResult } from '../../planning/HeritageService';
import type { EnvironmentalHazardResult } from '../../../types/environmentalHazard';

const VALID_SG26 = 'C01600070000102900000';
const DEMO_ERF_SG26 = 'C01600070000102900000'; // Contains erfNumber "1029" from CADASTRE_PARCELS_STORE

function makeRes() {
  return {
    statusCode: 200,
    body: undefined as Record<string, unknown> | undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: Record<string, unknown>) {
      this.body = body;
      return this;
    },
  };
}

function makeCleanHeritageResult(): HeritageStatusResult {
  return {
    verdict: 'OUTSIDE_MAPPED_EXTENT',
    status: 'clear',
    zoneId: null,
    zoneName: null,
    grade: null,
    protectionTier: null,
    permitRequired: false,
    advisoryReview: false,
    distanceMeters: 500,
    provenanceNote: 'Outside mapped HPOZ.',
    proclamationGazette: null,
    section34: {
      yearBuilt: null,
      ageYears: null,
      isStructureAge60Plus: null,
      source: 'unverified',
      section34Triggered: false,
      advisoryNotice: 'NHRA §34 applies.',
    },
    isStructureAge60Plus: null,
    structureAgeYears: null,
    datasetId: 'DATA-022',
    datasetVersionDate: '2025-06-30',
    retrievedAt: '2026-10-01T00:00:00.000Z',
    dataSource: 'cct-odp-split3-live',
  };
}

function makeCleanEnvironmentalResult(): EnvironmentalHazardResult {
  return {
    verdict: 'NO_MAPPED_INTERSECTION',
    hazardIntersects: false,
    bufferProximity: false,
    primaryHazard: null,
    allHazards: [],
    nearestDistanceMeters: 800,
    statutoryNotice: 'No mapped intersection.',
    citations: [],
    evaluatedAt: '2026-10-01T00:00:00.000Z',
  };
}

describe('PermitWiseScreeningOrchestrator', () => {
  it('tags CADASTRE_PARCELS_STORE fixtures as DEMO_FIXTURE_SPATIAL with undefined hazard fields and INSUFFICIENT_EVIDENCE', async () => {
    let heritageCalls = 0;
    let envCalls = 0;

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: createStoreParcelEvidenceAdapter(CADASTRE_PARCELS_STORE, {
        defaultMatchMode: 'legacyErfFallback',
      }),
      screenHeritage: async () => {
        heritageCalls++;
        return makeCleanHeritageResult();
      },
      screenEnvironmental: async () => {
        envCalls++;
        return makeCleanEnvironmentalResult();
      },
    });

    const evidence = await orchestrator.screenParcel(DEMO_ERF_SG26, {
      matchMode: 'legacyErfFallback',
    });

    assert.equal(isAttestedSpatialEvidence(evidence), true);
    assert.equal(Object.isFrozen(evidence), true, 'AttestedSpatialEvidence must be immutable');
    assert.equal(Object.isFrozen(evidence.layers), true);
    assert.equal(Object.isFrozen(evidence.spatialContext), true);

    assert.equal(evidence.evidenceProvenance, 'DEMO_FIXTURE_SPATIAL');
    assert.equal(evidence.zoningCode, 'SR1');
    assert.equal(evidence.spatialContext.isHeritageGrade1Or2, undefined);
    assert.equal(evidence.spatialContext.isHeritageProtected, undefined);
    assert.equal(evidence.spatialContext.isCoastalHazardZone, undefined);
    assert.equal(evidence.spatialContext.isCoastalSetbackZone, undefined);
    assert.equal(evidence.spatialContext.isFloodLineHazard, undefined);
    assert.equal(evidence.layers.heritage.attested, false);
    assert.equal(evidence.layers.coastal.attested, false);
    assert.equal(evidence.layers.flood.attested, false);
    assert.equal(heritageCalls, 0, 'Demo fixture geometry must not trigger live verified screening');
    assert.equal(envCalls, 0);

    const assessment = StatutoryHardBlockerService.evaluate(
      DEMO_ERF_SG26,
      evidence.spatialContext
    );
    assert.equal(assessment.evidenceStatus, 'DEMO_FIXTURE_SPATIAL');
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  it('never upgrades DEMO_FIXTURE_SPATIAL or USER_SUPPLIED_UNVERIFIED even when caller attempts provenance spoofing', async () => {
    const orchestrator = PermitWiseScreeningOrchestrator.fromParcelStore([]);

    const unverifiedEvidence = await orchestrator.screenParcel(VALID_SG26, {
      userSpatialContext: {
        evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
        isHeritageProtected: false,
        isCoastalHazardZone: false,
        isFloodLineHazard: false,
      },
    });
    assert.equal(unverifiedEvidence.evidenceProvenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(unverifiedEvidence.spatialContext.evidenceProvenance, 'USER_SUPPLIED_UNVERIFIED');

    const demoOrchestrator = PermitWiseScreeningOrchestrator.fromParcelStore(
      CADASTRE_PARCELS_STORE,
      { defaultMatchMode: 'legacyErfFallback' }
    );
    const demoEvidence = await demoOrchestrator.screenParcel(DEMO_ERF_SG26, {
      userSpatialContext: {
        evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      },
      matchMode: 'legacyErfFallback',
    });
    assert.equal(demoEvidence.evidenceProvenance, 'DEMO_FIXTURE_SPATIAL');
    assert.equal(demoEvidence.spatialContext.evidenceProvenance, 'DEMO_FIXTURE_SPATIAL');
  });

  it('invokes heritage and environmental sub-screeners for SERVER_VERIFIED_SPATIAL parcels with coordinates', async () => {
    const verifiedAdapter: ParcelEvidenceAdapter = {
      resolveParcel: async (sg26) => ({
        sg26,
        zoningCode: 'GR4',
        areaSqm: 720,
        coordinates: [18.411, -33.908],
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: {},
      }),
    };

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: verifiedAdapter,
      screenHeritage: async () => makeCleanHeritageResult(),
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });

    const evidence = await orchestrator.screenParcel(VALID_SG26);

    assert.equal(evidence.evidenceProvenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(evidence.layers.heritage.attested, true);
    assert.equal(evidence.layers.heritage.status, 'ATTESTED');
    assert.equal(evidence.layers.coastal.attested, true);
    assert.equal(evidence.layers.coastal.status, 'ATTESTED');
    assert.equal(evidence.layers.flood.attested, true);
    assert.equal(evidence.layers.flood.status, 'ATTESTED');
    assert.equal(evidence.spatialContext.isHeritageProtected, false);
    assert.equal(evidence.spatialContext.isCoastalHazardZone, false);
    assert.equal(evidence.spatialContext.isFloodLineHazard, false);

    const assessment = StatutoryHardBlockerService.evaluate(VALID_SG26, evidence.spatialContext);
    assert.equal(assessment.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(assessment.verdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
  });

  it('degrades timed-out sub-screeners to undefined and INSUFFICIENT_EVIDENCE instead of false', async () => {
    const verifiedAdapter: ParcelEvidenceAdapter = {
      resolveParcel: async (sg26) => ({
        sg26,
        zoningCode: 'SR1',
        coordinates: [18.411, -33.908],
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: {},
      }),
    };

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: verifiedAdapter,
      subScreenerTimeoutMs: 25,
      screenHeritage: () => new Promise(() => {}), // Never resolves -> timeout
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });

    const evidence = await orchestrator.screenParcel(VALID_SG26);

    assert.equal(evidence.layers.heritage.attested, false);
    assert.equal(evidence.layers.heritage.status, 'TIMED_OUT');
    assert.equal(evidence.spatialContext.isHeritageProtected, undefined);
    assert.equal(evidence.spatialContext.isHeritageGrade1Or2, undefined);
    assert.equal(evidence.layers.coastal.attested, true);
    assert.equal(evidence.layers.flood.attested, true);

    const assessment = StatutoryHardBlockerService.evaluate(VALID_SG26, evidence.spatialContext);
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  it('degrades UNKNOWN_COVERAGE sub-screener verdicts to INSUFFICIENT_EVIDENCE', async () => {
    const verifiedAdapter: ParcelEvidenceAdapter = {
      resolveParcel: async (sg26) => ({
        sg26,
        zoningCode: 'SR1',
        coordinates: [18.411, -33.908],
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: {},
      }),
    };

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: verifiedAdapter,
      screenHeritage: async () => ({
        ...makeCleanHeritageResult(),
        verdict: 'UNKNOWN_COVERAGE',
        status: 'unknown',
      }),
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });

    const evidence = await orchestrator.screenParcel(VALID_SG26);
    assert.equal(evidence.layers.heritage.attested, false);
    assert.equal(evidence.layers.heritage.status, 'UNKNOWN_COVERAGE');
    assert.equal(evidence.spatialContext.isHeritageProtected, undefined);

    const assessment = StatutoryHardBlockerService.evaluate(VALID_SG26, evidence.spatialContext);
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  it('ignores caller-supplied subScreeners and false hazard flags under USER_SUPPLIED_UNVERIFIED', async () => {
    const orchestrator = PermitWiseScreeningOrchestrator.fromParcelStore([]);

    const evidence = await orchestrator.screenParcel(VALID_SG26, {
      userSpatialContext: {
        evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
        isHeritageProtected: false,
        isCoastalHazardZone: false,
        isFloodLineHazard: false,
        subScreeners: {
          heritageScreener: { verdict: 'OUTSIDE_MAPPED_EXTENT' },
          environmentalScreener: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
        },
      },
    });

    assert.equal(evidence.evidenceProvenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(evidence.layers.heritage.attested, false);
    assert.equal(evidence.layers.heritage.status, 'UNVERIFIED');
    assert.equal(evidence.layers.coastal.attested, false);
    assert.equal(evidence.layers.coastal.status, 'UNVERIFIED');
    assert.equal(evidence.layers.flood.attested, false);
    assert.equal(evidence.layers.flood.status, 'UNVERIFIED');
    assert.equal(evidence.spatialContext.subScreeners, undefined);

    const assessment = StatutoryHardBlockerService.evaluate(VALID_SG26, evidence.spatialContext);
    assert.equal(assessment.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  it('treats live heritage verdict TRIGGERED with Grade 2 as heritage-protected and activates HERITAGE_GRADE_1_OR_2', async () => {
    const verifiedAdapter: ParcelEvidenceAdapter = {
      resolveParcel: async (sg26) => ({
        sg26,
        zoningCode: 'SR1',
        areaSqm: 500,
        coordinates: [18.411, -33.908],
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: {},
      }),
    };

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: verifiedAdapter,
      screenHeritage: async () => ({
        ...makeCleanHeritageResult(),
        verdict: 'TRIGGERED',
        status: 'inside',
        grade: 'Grade 2',
      }),
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });

    const evidence = await orchestrator.screenParcel(VALID_SG26);
    assert.equal(evidence.evidenceProvenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(evidence.layers.heritage.attested, true);
    assert.equal(evidence.spatialContext.isHeritageProtected, true);
    assert.equal(evidence.spatialContext.isHeritageGrade1Or2, true);
    assert.equal(evidence.spatialContext.heritageGrade, 'Grade 2');

    const assessment = StatutoryHardBlockerService.evaluate(VALID_SG26, evidence.spatialContext);
    assert.equal(assessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    assert.equal(assessment.hasFatalBlocker, true);
    assert.equal(assessment.scoreCap, 25);
    assert.equal(
      assessment.findings.find((f) => f.key === 'HERITAGE_GRADE_1_OR_2')?.active,
      true
    );
  });

  it('runs local heritage and environmental sub-screeners on validated coordinates under USER_SUPPLIED_UNVERIFIED without upgrading provenance or emitting AUTHORITATIVE_FATAL_BLOCKER', async () => {
    let heritageCalls = 0;
    let envCalls = 0;
    let persistCalls = 0;

    const unbackedAdapter: ParcelEvidenceAdapter = {
      resolveParcel: async () => null,
      persistSnapshot: async () => {
        persistCalls++;
      },
    };

    const cleanOrchestrator = new PermitWiseScreeningOrchestrator({
      adapter: unbackedAdapter,
      screenHeritage: async () => {
        heritageCalls++;
        return makeCleanHeritageResult();
      },
      screenEnvironmental: async () => {
        envCalls++;
        return makeCleanEnvironmentalResult();
      },
    });

    const cleanEvidence = await cleanOrchestrator.screenParcel(VALID_SG26, {
      coordinates: [18.465, -33.98],
    });

    assert.equal(heritageCalls, 1);
    assert.equal(envCalls, 1);
    assert.equal(persistCalls, 0, 'Unverified coordinate runs must never persist to the authoritative ledger');
    assert.equal(cleanEvidence.evidenceProvenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(cleanEvidence.layers.heritage.status, 'ATTESTED');
    assert.equal(cleanEvidence.layers.heritage.provenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(cleanEvidence.layers.coastal.status, 'ATTESTED');
    assert.equal(cleanEvidence.layers.coastal.provenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(cleanEvidence.layers.flood.status, 'ATTESTED');
    assert.equal(cleanEvidence.layers.flood.provenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(
      cleanEvidence.spatialContext.subScreeners?.heritageScreener?.verdict,
      'OUTSIDE_MAPPED_EXTENT'
    );
    assert.equal(
      cleanEvidence.spatialContext.subScreeners?.environmentalScreener?.verdict,
      'NO_MAPPED_INTERSECTION'
    );

    const cleanAssessment = StatutoryHardBlockerService.evaluate(
      VALID_SG26,
      cleanEvidence.spatialContext
    );
    assert.equal(cleanAssessment.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(
      cleanAssessment.verdict,
      'INSUFFICIENT_EVIDENCE',
      'Coordinate-only runs must never self-attest clean layers as NO_IDENTIFIED_BLOCKERS_ADVISORY'
    );

    // Fatal hazard detected on coordinate-only run must yield PROVISIONAL_SCENARIO_CAP, never AUTHORITATIVE_FATAL_BLOCKER
    const hazardOrchestrator = new PermitWiseScreeningOrchestrator({
      adapter: unbackedAdapter,
      screenHeritage: async () => ({
        ...makeCleanHeritageResult(),
        verdict: 'TRIGGERED',
        status: 'inside',
        grade: 'Grade 2',
      }),
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });

    const hazardEvidence = await hazardOrchestrator.screenParcel(VALID_SG26, {
      coordinates: [18.42, -33.92],
    });
    assert.equal(hazardEvidence.evidenceProvenance, 'USER_SUPPLIED_UNVERIFIED');
    const hazardAssessment = StatutoryHardBlockerService.evaluate(
      VALID_SG26,
      hazardEvidence.spatialContext
    );
    assert.equal(hazardAssessment.hasFatalBlocker, true);
    assert.equal(hazardAssessment.verdict, 'PROVISIONAL_SCENARIO_CAP');
    assert.notEqual(hazardAssessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
  });

  it('rejects Null Island [0, 0] coordinates in screenParcel options and skips sub-screeners', async () => {
    let heritageCalls = 0;
    let envCalls = 0;

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: createStoreParcelEvidenceAdapter([]),
      screenHeritage: async () => {
        heritageCalls++;
        return makeCleanHeritageResult();
      },
      screenEnvironmental: async () => {
        envCalls++;
        return makeCleanEnvironmentalResult();
      },
    });

    const evidence = await orchestrator.screenParcel(VALID_SG26, {
      coordinates: [0, 0],
    });

    assert.equal(heritageCalls, 0);
    assert.equal(envCalls, 0);
    assert.equal(evidence.layers.heritage.status, 'UNVERIFIED');
    assert.equal(evidence.layers.coastal.status, 'UNVERIFIED');
    assert.equal(evidence.layers.flood.status, 'UNVERIFIED');
  });
});

describe('StatutoryHardBlockerService per-layer attestation guard', () => {
  it('rejects empty subScreeners object with INSUFFICIENT_EVIDENCE', () => {
    const assessment = StatutoryHardBlockerService.evaluate(VALID_SG26, {
      subScreeners: {},
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    });
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  it('rejects partial subScreeners (heritage only, missing environmental) with INSUFFICIENT_EVIDENCE', () => {
    const assessment = StatutoryHardBlockerService.evaluate(VALID_SG26, {
      subScreeners: {
        heritageScreener: { verdict: 'OUTSIDE_MAPPED_EXTENT' },
      },
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    });
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  it('rejects UNKNOWN_COVERAGE verdicts in subScreeners with INSUFFICIENT_EVIDENCE', () => {
    const heritageUnknown = StatutoryHardBlockerService.evaluate(VALID_SG26, {
      subScreeners: {
        heritageScreener: { verdict: 'UNKNOWN_COVERAGE' },
        environmentalScreener: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
      },
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    });
    assert.equal(heritageUnknown.verdict, 'INSUFFICIENT_EVIDENCE');

    const envUnknown = StatutoryHardBlockerService.evaluate(VALID_SG26, {
      subScreeners: {
        heritageScreener: { verdict: 'OUTSIDE_MAPPED_EXTENT' },
        environmentalScreener: { verdict: 'UNKNOWN_COVERAGE', hazardTypes: [] },
      },
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    });
    assert.equal(envUnknown.verdict, 'INSUFFICIENT_EVIDENCE');
  });
});

describe('DepartureDeltaService fixes & AttestedSpatialEvidence integration', () => {
  it('keeps Coastal Protection Zone (isCoastalSetbackZone) conditional and triggers fatal blockers for moratorium & nature reserve', async () => {
    const baseProposal = {
      proposedHeightM: 8,
      proposedFloorFactor: 0.8,
      proposedCoveragePct: 40,
      proposedStreetSetbackM: 4,
      proposedCommonSetbackM: 3.5,
      proposedParkingBays: 2,
      expectedUnits: 2,
    };

    // 1. Coastal Protection Zone (100m CPZ) must NOT trigger a fatal blocker
    const cpzResult = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'SR1', baseProposal, {
      isHeritage: false,
      isCoastalHazardZone: false,
      isFloodLineHazard: false,
      isCoastalSetbackZone: true,
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
    });
    assert.equal(cpzResult.fatalBlockerDetected, false);
    assert.equal(cpzResult.feasibilityScore, 100);
    assert.equal(cpzResult.blockerVerdict, 'CONDITIONAL_CLEARANCE_REQUIRED');
    assert.equal(cpzResult.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(
      cpzResult.hardBlockers.find((b) => b.key === 'COASTAL_HAZARD_BUFFER')?.active,
      false
    );

    // 2. Sewer moratorium with density addition triggers INFRASTRUCTURE_SEWER_MORATORIUM_FATAL
    const moratoriumResult = DepartureDeltaService.evaluateDepartures(
      VALID_SG26,
      'SR1',
      baseProposal,
      { hasCriticalInfrastructureMoratorium: true }
    );
    assert.equal(moratoriumResult.fatalBlockerDetected, true);
    assert.ok(moratoriumResult.feasibilityScore <= 25);
    assert.equal(
      moratoriumResult.hardBlockers.find((b) => b.key === 'INFRASTRUCTURE_SEWER_MORATORIUM_FATAL')
        ?.active,
      true
    );

    // 3. Protected Nature Reserve triggers PROTECTED_NATURE_RESERVE
    const reserveResult = DepartureDeltaService.evaluateDepartures(
      VALID_SG26,
      'SR1',
      baseProposal,
      { isProtectedNatureReserve: true }
    );
    assert.equal(reserveResult.fatalBlockerDetected, true);
    assert.ok(reserveResult.feasibilityScore <= 25);
    assert.equal(
      reserveResult.hardBlockers.find((b) => b.key === 'PROTECTED_NATURE_RESERVE')?.active,
      true
    );

    // 4. Accepts immutable AttestedSpatialEvidence directly from orchestrator
    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: {
        resolveParcel: () => ({
          sg26: VALID_SG26,
          zoningCode: 'SR1',
          provenance: 'SERVER_VERIFIED_SPATIAL',
          spatialFlags: {
            isCoastalSetbackZone: true,
            isProtectedNatureReserve: true,
          },
        }),
      },
    });
    const evidence = await orchestrator.screenParcel(VALID_SG26);
    const blockers = DepartureDeltaService.evaluateHardBlockers(evidence);
    assert.equal(
      blockers.find((b) => b.key === 'COASTAL_HAZARD_BUFFER')?.active,
      false
    );
    assert.equal(
      blockers.find((b) => b.key === 'PROTECTED_NATURE_RESERVE')?.active,
      true
    );
  });

  it('scores pure coverage departures in MCDA rawRiskScore and lowers feasibilityScore', () => {
    const result = DepartureDeltaService.evaluateDepartures(VALID_SG26, 'SR1', {
      proposedHeightM: 8,
      proposedFloorFactor: 0.8,
      proposedCoveragePct: 75, // SR1 limit is 50% -> +25% (+50% delta)
      proposedStreetSetbackM: 4,
      proposedCommonSetbackM: 3.5,
      proposedParkingBays: 2,
      expectedUnits: 1,
    });

    assert.equal(result.departuresRequiredCount, 1);
    assert.ok(result.rawRiskScore > 0, 'Coverage-only departure must produce non-zero rawRiskScore');
    assert.ok(
      result.feasibilityScore < 100,
      'Coverage-only departure must lower feasibilityScore below 100'
    );
  });

  it('preserves omitted optional setbacks as statutory defaults in handleDepartureEvaluationRequest', async () => {
    const res = makeRes();
    await handleDepartureEvaluationRequest(
      {
        params: { sg26: VALID_SG26 },
        auth: { decodedToken: { uid: 'user_1' } },
        body: {
          zoneCode: 'SR1',
          proposal: {
            proposedHeightM: 8,
            proposedFloorFactor: 0.8,
            proposedCoveragePct: 40,
            // proposedStreetSetbackM and proposedCommonSetbackM intentionally omitted
          },
        },
      },
      res
    );

    assert.equal(res.statusCode, 200);
    const body = res.body as {
      success: boolean;
      data: {
        deltas: Array<{ dimension: string; departureRequired: boolean }>;
        departuresRequiredCount: number;
        rawRiskScore: number;
        feasibilityScore: number;
        riskCategory: string;
        blockerVerdict: string;
        evidenceStatus: string;
      };
    };
    assert.equal(body.success, true);
    const streetDelta = body.data.deltas.find((d) => d.dimension === 'STREET_SETBACK');
    const commonDelta = body.data.deltas.find((d) => d.dimension === 'COMMON_SETBACK');
    assert.equal(streetDelta?.departureRequired, false);
    assert.equal(commonDelta?.departureRequired, false);
    assert.equal(body.data.departuresRequiredCount, 0);
    assert.equal(body.data.rawRiskScore, 0);
    assert.equal(body.data.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(body.data.blockerVerdict, 'INSUFFICIENT_EVIDENCE');
    assert.equal(body.data.riskCategory, 'UNVERIFIED');
    assert.ok(body.data.feasibilityScore < 100, 'Unverified parcel must not emit feasibilityScore 100');
  });

  it('delegates both route handlers to a shared PermitWiseScreeningOrchestrator', async () => {
    let screenCalls = 0;
    const baseAdapter = createStoreParcelEvidenceAdapter(CADASTRE_PARCELS_STORE, {
      defaultMatchMode: 'legacyErfFallback',
    });
    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: {
        resolveParcel: (sg26, opts) => {
          screenCalls++;
          return baseAdapter.resolveParcel(sg26, opts);
        },
      },
    });

    const blockerRes = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: DEMO_ERF_SG26 },
        auth: { decodedToken: { uid: 'user_1' } },
        body: {},
      },
      blockerRes,
      { orchestrator }
    );
    assert.equal(blockerRes.statusCode, 200);
    const blockerBody = blockerRes.body as { assessment: { verdict: string } };
    assert.equal(blockerBody.assessment.verdict, 'INSUFFICIENT_EVIDENCE');

    const departureRes = makeRes();
    await handleDepartureEvaluationRequest(
      {
        params: { sg26: DEMO_ERF_SG26 },
        auth: { decodedToken: { uid: 'user_1' } },
        body: {
          proposal: {
            proposedHeightM: 8,
            proposedFloorFactor: 0.8,
            proposedCoveragePct: 40,
          },
        },
      },
      departureRes,
      { orchestrator }
    );
    assert.equal(departureRes.statusCode, 200);
    const departureBody = departureRes.body as {
      data: { zoneCode: string; departuresRequiredCount: number };
    };
    assert.equal(departureBody.data.zoneCode, 'SR1');
    assert.equal(departureBody.data.departuresRequiredCount, 0);
    assert.equal(screenCalls, 2);
  });

  it('runs WCLA Section 34(e) liquor sensitive-site screening on warm persisted ledger cache hits without re-running core sub-screeners', async () => {
    let heritageCalls = 0;
    let envCalls = 0;
    let liquorCalls = 0;

    const warmSnapshotAdapter: ParcelEvidenceAdapter = {
      resolveParcel: async (sg26) => ({
        sg26,
        zoningCode: 'GB1',
        areaSqm: 540,
        coordinates: [18.411, -33.908],
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: {},
        persistedSnapshot: {
          heritageVerdict: {
            verdict: 'OUTSIDE_MAPPED_EXTENT',
            datasetId: 'DATA-022',
            dataSource: 'cct-odp-split3-live',
            retrievedAt: '2026-12-30T10:00:00.000Z',
          },
          environmentalVerdict: {
            verdict: 'NO_MAPPED_INTERSECTION',
            hazardTypes: [],
            datasetId: 'coct-environmental-hazards',
            dataSource: 'coct-environmental-hazards',
            evaluatedAt: '2026-12-30T10:00:00.000Z',
          },
          sourceDatasets: {
            cadastre: 'coct-property-featureserver',
            heritage: 'DATA-022',
            environmental: 'coct-environmental-hazards',
          },
          verifiedAt: '2026-12-30T10:00:00.000Z',
          expiresAt: '2026-12-31T10:00:00.000Z',
        },
      }),
    };

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: warmSnapshotAdapter,
      screenHeritage: async () => {
        heritageCalls += 1;
        return makeCleanHeritageResult();
      },
      screenEnvironmental: async () => {
        envCalls += 1;
        return makeCleanEnvironmentalResult();
      },
      screenLiquorSensitiveSites: async (coords) => {
        liquorCalls += 1;
        assert.deepEqual(coords, [18.411, -33.908]);
        return {
          layers: {
            schools: {
              layer: 'schools',
              attested: true,
              status: 'ATTESTED',
              provenance: 'SERVER_VERIFIED_SPATIAL',
              source: 'coct-schools-live',
            },
            health: {
              layer: 'health',
              attested: true,
              status: 'ATTESTED',
              provenance: 'SERVER_VERIFIED_SPATIAL',
              source: 'coct-health-live',
            },
            suburbWards: {
              layer: 'suburbWards',
              attested: true,
              status: 'ATTESTED',
              provenance: 'SERVER_VERIFIED_SPATIAL',
              source: 'coct-wards-live',
            },
            overpassSensitiveSites: {
              layer: 'overpassSensitiveSites',
              attested: true,
              status: 'ATTESTED',
              provenance: 'SERVER_VERIFIED_SPATIAL',
              source: 'osm-overpass-live',
            },
          },
        };
      },
    });

    const evidence = await orchestrator.screenParcel(VALID_SG26, {
      includeLiquorSensitiveLayers: true,
      userSpatialContext: { isStructureAge60Plus: true },
    });

    assert.equal(evidence.evidenceProvenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(heritageCalls, 0, 'Warm ledger hit must not re-run live heritage screener');
    assert.equal(envCalls, 0, 'Warm ledger hit must not re-run live environmental screener');
    assert.equal(liquorCalls, 1, 'Warm ledger hit must still run liquor sensitive-site screening');

    assert.equal(evidence.layers.heritage.status, 'ATTESTED');
    assert.equal(evidence.layers.coastal.status, 'ATTESTED');
    assert.equal(evidence.layers.flood.status, 'ATTESTED');
    assert.equal(evidence.layers.schools?.attested, true);
    assert.equal(evidence.layers.schools?.status, 'ATTESTED');
    assert.equal(evidence.layers.health?.attested, true);
    assert.equal(evidence.layers.health?.status, 'ATTESTED');
    assert.equal(evidence.layers.suburbWards?.attested, true);
    assert.equal(evidence.layers.suburbWards?.status, 'ATTESTED');
    assert.equal(evidence.layers.overpassSensitiveSites?.attested, true);
    assert.equal(evidence.layers.overpassSensitiveSites?.status, 'ATTESTED');

    // Request-local isStructureAge60Plus flag is preserved on warm ledger hit
    assert.equal(evidence.spatialContext.isStructureAge60Plus, true);
    assert.equal(evidence.spatialContext.subScreeners?.heritageScreener?.isStructureAge60Plus, true);
    const assessment = StatutoryHardBlockerService.evaluate(VALID_SG26, evidence.spatialContext);
    assert.equal(
      assessment.findings.find((f) => f.key === 'HERITAGE_STRUCTURE_60YR')?.active,
      true
    );
  });
});
