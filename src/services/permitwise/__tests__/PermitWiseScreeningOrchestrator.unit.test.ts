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
  LiveCoctParcelEvidenceAdapter,
  createLiveCoctParcelEvidenceAdapter,
} from '../LiveCoctParcelEvidenceAdapter';
import {
  StatutoryHardBlockerService,
  handleStatutoryBlockerRequest,
} from '../StatutoryHardBlockerService';
import {
  DepartureDeltaService,
  handleDepartureEvaluationRequest,
} from '../DepartureDeltaService';
import { CADASTRE_PARCELS_STORE } from '../../../source_connectors/cctOpenDataClient';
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
      res,
      {
        orchestrator: PermitWiseScreeningOrchestrator.fromParcelStore([]),
      }
    );

    assert.equal(res.statusCode, 200);
    const body = res.body as {
      success: boolean;
      data: {
        deltas: Array<{ dimension: string; departureRequired: boolean }>;
        departuresRequiredCount: number;
        feasibilityScore: number;
        riskCategory: string;
        evidenceStatus: string;
        blockerVerdict: string;
        approvalPathway: string;
      };
    };
    assert.equal(body.success, true);
    const streetDelta = body.data.deltas.find((d) => d.dimension === 'STREET_SETBACK');
    const commonDelta = body.data.deltas.find((d) => d.dimension === 'COMMON_SETBACK');
    assert.equal(streetDelta?.departureRequired, false);
    assert.equal(commonDelta?.departureRequired, false);
    assert.equal(body.data.departuresRequiredCount, 0);
    assert.equal(body.data.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(body.data.blockerVerdict, 'INSUFFICIENT_EVIDENCE');
    assert.equal(body.data.riskCategory, 'UNVERIFIED');
    assert.ok(body.data.feasibilityScore < 100);
    assert.ok(!body.data.approvalPathway.toLowerCase().includes('administrative clearance'));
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
});

describe('LiveCoctParcelEvidenceAdapter & fail-closed provenance security', () => {
  const REAL_SG26 = 'C01600070000123400000';
  const SAMPLE_POLYGON_GEOJSON = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          OBJECTID: 42,
          SG26_CODE: REAL_SG26,
          SL_LAND_PRCL_KEY: '123456',
          PRTY_NMBR: '1234',
          ZONING: 'GR4',
          Shape__Area: 845.5,
        },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.410, -33.908],
              [18.412, -33.908],
              [18.412, -33.910],
              [18.410, -33.910],
              [18.410, -33.908],
            ],
          ],
        },
      },
    ],
  };

  it('resolves live CoCT SG26 parcel with SERVER_VERIFIED_SPATIAL, WGS84 coords, polygon geometry, zoning, area, and short-TTL caching', async () => {
    let fetchCalls = 0;
    let capturedUrl = '';
    let clockMs = 1_000_000;

    const adapter = createLiveCoctParcelEvidenceAdapter({
      cacheTtlMs: 30_000,
      now: () => clockMs,
      fetchFn: async (input) => {
        fetchCalls++;
        capturedUrl = String(input);
        return new Response(JSON.stringify(SAMPLE_POLYGON_GEOJSON), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    const record = await adapter.resolveParcel(` ${REAL_SG26.toLowerCase()} `);
    assert.ok(record);
    assert.equal(fetchCalls, 1);
    assert.ok(capturedUrl.includes('returnGeometry=true'));
    assert.ok(capturedUrl.includes('outSR=4326'));
    assert.ok(capturedUrl.includes(`SG26_CODE+%3D+%27${REAL_SG26}%27`));
    assert.equal(record.provenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(record.sg26, REAL_SG26);
    assert.equal(record.zoningCode, 'GR4');
    assert.equal(record.areaSqm, 845.5);
    assert.ok(record.coordinates);
    assert.equal(record.coordinates[0], 18.411);
    assert.equal(record.coordinates[1], -33.909);
    assert.equal(record.geometry?.geometry.type, 'Polygon');
    assert.deepEqual(record.spatialFlags, {});

    // Second call within TTL hits cache
    const cached = await adapter.resolveParcel(REAL_SG26);
    assert.equal(fetchCalls, 1);
    assert.equal(cached, record);

    // After TTL expires, fetches again
    clockMs += 31_000;
    const refreshed = await adapter.resolveParcel(REAL_SG26);
    assert.equal(fetchCalls, 2);
    assert.ok(refreshed);
  });

  it('rejects invalid or SQL-injection SG26 strings without network I/O and returns null on misses, errors, timeouts, and Null Island geometry', async () => {
    let fetchCalls = 0;
    const injectionAdapter = new LiveCoctParcelEvidenceAdapter({
      fetchFn: async () => {
        fetchCalls++;
        return new Response(JSON.stringify(SAMPLE_POLYGON_GEOJSON), { status: 200 });
      },
    });

    assert.equal(await injectionAdapter.resolveParcel("C0160007' OR '1'='1"), null);
    assert.equal(await injectionAdapter.resolveParcel('WCGP-1234'), null);
    assert.equal(fetchCalls, 0, 'Invalid SG26 must never trigger upstream network calls');

    // Empty features -> null
    const missAdapter = createLiveCoctParcelEvidenceAdapter({
      fetchFn: async () =>
        new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 }),
    });
    assert.equal(await missAdapter.resolveParcel(REAL_SG26), null);

    // HTTP 503 -> null
    const errorAdapter = createLiveCoctParcelEvidenceAdapter({
      fetchFn: async () => new Response('Service Unavailable', { status: 503 }),
    });
    assert.equal(await errorAdapter.resolveParcel(REAL_SG26), null);

    // Timeout -> null
    const timeoutAdapter = createLiveCoctParcelEvidenceAdapter({
      timeoutMs: 25,
      fetchFn: () => new Promise<Response>(() => {}),
    });
    assert.equal(await timeoutAdapter.resolveParcel(REAL_SG26), null);

    // Null Island [0, 0] geometry -> null
    const nullIslandAdapter = createLiveCoctParcelEvidenceAdapter({
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { SG26_CODE: REAL_SG26, ZONING: 'SR1' },
                geometry: { type: 'Point', coordinates: [0, 0] },
              },
            ],
          }),
          { status: 200 }
        ),
    });
    assert.equal(await nullIslandAdapter.resolveParcel(REAL_SG26), null);
  });

  it('POST /api/permitwise/parcels/:sg26/blockers resolves live SG26 geometry, runs sub-screeners, and returns SERVER_VERIFIED_SPATIAL', async () => {
    let heritageCoords: [number, number] | undefined;
    let envCalled = false;

    const adapter = createLiveCoctParcelEvidenceAdapter({
      fetchFn: async () =>
        new Response(JSON.stringify(SAMPLE_POLYGON_GEOJSON), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      screenHeritage: async (coords) => {
        heritageCoords = coords;
        return makeCleanHeritageResult();
      },
      screenEnvironmental: async () => {
        envCalled = true;
        return makeCleanEnvironmentalResult();
      },
    });

    const res = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: REAL_SG26 },
        auth: { decodedToken: { uid: 'planner_1' } },
        body: {},
      },
      res,
      { orchestrator }
    );

    assert.equal(res.statusCode, 200);
    assert.deepEqual(heritageCoords, [18.411, -33.909]);
    assert.equal(envCalled, true);
    const body = res.body as {
      success: boolean;
      assessment: { evidenceStatus: string; verdict: string };
    };
    assert.equal(body.success, true);
    assert.equal(body.assessment.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(body.assessment.verdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
  });

  it('rejects caller-supplied clean hazard flags and forged subScreeners under USER_SUPPLIED_UNVERIFIED with INSUFFICIENT_EVIDENCE', async () => {
    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: createLiveCoctParcelEvidenceAdapter({
        fetchFn: async () =>
          new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 }),
      }),
    });

    const forgedPayload = {
      evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
      isHeritageProtected: false,
      isHeritageGrade1Or2: false,
      isCoastalHazardZone: false,
      isFloodLineHazard: false,
      subScreeners: {
        heritageScreener: { verdict: 'OUTSIDE_MAPPED_EXTENT' },
        environmentalScreener: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
      },
    };

    const evidence = await orchestrator.screenParcel(REAL_SG26, {
      userSpatialContext: forgedPayload,
    });

    assert.equal(evidence.evidenceProvenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(evidence.layers.heritage.attested, false);
    assert.equal(evidence.layers.heritage.status, 'UNVERIFIED');
    assert.equal(evidence.layers.coastal.attested, false);
    assert.equal(evidence.layers.coastal.status, 'UNVERIFIED');
    assert.equal(evidence.layers.flood.attested, false);
    assert.equal(evidence.layers.flood.status, 'UNVERIFIED');
    assert.equal(evidence.spatialContext.subScreeners, undefined);

    const res = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: REAL_SG26 },
        auth: { decodedToken: { uid: 'planner_1' } },
        body: { spatialContext: forgedPayload },
      },
      res,
      { orchestrator }
    );

    assert.equal(res.statusCode, 200);
    const body = res.body as { assessment: { verdict: string; evidenceStatus: string } };
    assert.equal(body.assessment.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(body.assessment.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  it('treats live heritage verdict TRIGGERED with Grade 2 as heritage-protected and activates HERITAGE_GRADE_1_OR_2', async () => {
    const adapter = createLiveCoctParcelEvidenceAdapter({
      fetchFn: async () =>
        new Response(JSON.stringify(SAMPLE_POLYGON_GEOJSON), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      screenHeritage: async () => ({
        ...makeCleanHeritageResult(),
        verdict: 'TRIGGERED' as unknown as HeritageStatusResult['verdict'],
        status: 'inside',
        grade: 'Grade 2',
      }),
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });

    const evidence = await orchestrator.screenParcel(REAL_SG26);
    assert.equal(evidence.evidenceProvenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(evidence.spatialContext.isHeritageProtected, true);
    assert.equal(evidence.spatialContext.isHeritageGrade1Or2, true);
    assert.equal(evidence.spatialContext.heritageGrade, 'Grade 2');

    const assessment = StatutoryHardBlockerService.evaluate(REAL_SG26, evidence.spatialContext);
    assert.equal(assessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    assert.equal(assessment.hasFatalBlocker, true);
    assert.equal(assessment.scoreCap, 25);
    assert.equal(
      assessment.findings.find((f) => f.key === 'HERITAGE_GRADE_1_OR_2')?.active,
      true
    );
  });

  it('POST /api/permitwise/parcels/:sg26/departure-eval fails closed for unreachable or unscreened parcels', async () => {
    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter: createLiveCoctParcelEvidenceAdapter({
        timeoutMs: 25,
        fetchFn: () => new Promise<Response>(() => {}),
      }),
    });

    const res = makeRes();
    await handleDepartureEvaluationRequest(
      {
        params: { sg26: REAL_SG26 },
        auth: { decodedToken: { uid: 'planner_1' } },
        body: {
          zoneCode: 'SR1',
          proposal: {
            proposedHeightM: 8,
            proposedFloorFactor: 0.8,
            proposedCoveragePct: 40,
            proposedStreetSetbackM: 4,
            proposedCommonSetbackM: 3.5,
            proposedParkingBays: 2,
            expectedUnits: 1,
          },
        },
      },
      res,
      { orchestrator }
    );

    assert.equal(res.statusCode, 200);
    const body = res.body as {
      success: boolean;
      data: {
        riskCategory: string;
        feasibilityScore: number;
        evidenceStatus: string;
        blockerVerdict: string;
        approvalPathway: string;
      };
    };
    assert.equal(body.success, true);
    assert.equal(body.data.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(body.data.blockerVerdict, 'INSUFFICIENT_EVIDENCE');
    assert.notEqual(body.data.riskCategory, 'LOW');
    assert.equal(body.data.riskCategory, 'UNVERIFIED');
    assert.notEqual(body.data.feasibilityScore, 100);
    assert.ok(!body.data.approvalPathway.toLowerCase().includes('administrative clearance'));
  });
});
