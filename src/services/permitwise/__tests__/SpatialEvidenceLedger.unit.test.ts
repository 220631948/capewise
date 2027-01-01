/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/SpatialEvidenceLedger.unit.test.ts
 * PURPOSE:
 *   End-to-end unit and integration tests for SpatialEvidenceLedger,
 *   PersistedParcelEvidenceAdapter, PermitWiseScreeningOrchestrator
 *   hardening, StatutoryHardBlockerService fail-closed provenance gate,
 *   DepartureDeltaService fail-closed evidence gate, and
 *   PermitwiseJobService background refresh integration.
 *
 * RESPONSIBILITIES:
 *   - Verify cold ledger SG26 hydration queries live CoCT FeatureServer,
 *     runs live heritage and environmental sub-screeners, persists the
 *     snapshot with TTL, and returns SERVER_VERIFIED_SPATIAL
 *   - Verify second request within TTL serves persisted snapshot without
 *     repeating upstream ArcGIS or sub-screener queries, and emits identical
 *     statutory verdicts across /blockers and /departure-eval
 *   - Verify expired snapshots that fail live refresh degrade to
 *     INSUFFICIENT_EVIDENCE, queue background refresh via PermitwiseJobService,
 *     and never emit LOW departure risk, feasibilityScore 100, or
 *     administrative clearance
 *   - Verify expiring-soon snapshots serve cached SERVER_VERIFIED_SPATIAL
 *     immediately while scheduling de-duplicated background refresh
 *   - Verify untrusted caller-supplied false hazard flags and forged
 *     subScreeners under USER_SUPPLIED_UNVERIFIED fail closed to
 *     INSUFFICIENT_EVIDENCE
 *   - Verify live heritage verdict TRIGGERED with Grade 2 sets
 *     isHeritageProtected: true and activates HERITAGE_GRADE_1_OR_2
 *   - Verify SG26 validation/SQL-escaping and zero user PII persistence
 *   - Verify FirestoreSpatialEvidenceLedgerStore serializes polygon
 *     geometry safely and deserializes cleanly
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - MemorySpatialEvidenceLedgerStore, FirestoreSpatialEvidenceLedgerStore
 *   - PersistedParcelEvidenceAdapter, createPersistedParcelEvidenceAdapter
 *   - PermitWiseScreeningOrchestrator
 *   - StatutoryHardBlockerService, handleStatutoryBlockerRequest
 *   - DepartureDeltaService, handleDepartureEvaluationRequest
 *   - PermitwiseJobService, MemoryPermitwiseJobStore
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../SpatialEvidenceLedger
 *   - ../PersistedParcelEvidenceAdapter
 *   - ../PermitWiseScreeningOrchestrator
 *   - ../StatutoryHardBlockerService
 *   - ../DepartureDeltaService
 *   - ../PermitwiseJobService
 *
 * DATA FLOW:
 *   Input:  Mocked CoCT ArcGIS responses, mocked heritage/environmental
 *           sub-screeners, and deterministic clock
 *   Output: Assertions on ledger records, AttestedSpatialEvidence,
 *           StatutoryBlockerAssessment, and DepartureEvaluationResult
 *
 * CHANGE NOTES:
 *   - Created to verify all acceptance criteria for persisted spatial
 *     evidence ledger with fail-closed gates.
 *
 * AI AGENT NOTES:
 *   - Purely deterministic; never performs real network I/O.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  FirestoreSpatialEvidenceLedgerStore,
  MemorySpatialEvidenceLedgerStore,
  isLedgerRecordExpiringSoon,
  isLedgerRecordFresh,
  type FirestoreLikeDb,
  type SpatialEvidenceLedgerRecord,
} from '../SpatialEvidenceLedger';
import {
  createPersistedParcelEvidenceAdapter,
  escapeArcGisSqlLiteral,
} from '../PersistedParcelEvidenceAdapter';
import { computeGeodesicAreaSqm } from '../../../utils/geodesicArea';
import { PermitWiseScreeningOrchestrator } from '../PermitWiseScreeningOrchestrator';
import {
  StatutoryHardBlockerService,
  handleStatutoryBlockerRequest,
} from '../StatutoryHardBlockerService';
import { handleDepartureEvaluationRequest } from '../DepartureDeltaService';
import {
  MemoryPermitwiseJobStore,
  PermitwiseJobService,
  SYSTEM_LEDGER_TENANT_ID,
} from '../PermitwiseJobService';
import type { HeritageStatusResult } from '../../planning/HeritageService';
import type { EnvironmentalHazardResult } from '../../../types/environmentalHazard';

const REAL_COCT_SG26 = 'C01600070000102900000';

const SAMPLE_POLYGON = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [18.4105, -33.9085],
      [18.4115, -33.9085],
      [18.4115, -33.9075],
      [18.4105, -33.9075],
      [18.4105, -33.9085],
    ],
  ],
};

function makeCoctParcelResponse(sg26: string, zoning = 'SR1', area = 650) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: SAMPLE_POLYGON,
          properties: {
            OBJECTID: 42,
            SG26_CODE: sg26,
            SL_LAND_PRCL_KEY: 'LPK-42',
            ZONING: zoning,
            Shape__Area: area,
          },
        },
      ],
    }),
  } as unknown as Response;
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
    distanceMeters: 420,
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
    retrievedAt: '2026-12-30T10:00:00.000Z',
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
    nearestDistanceMeters: 900,
    statutoryNotice: 'No mapped intersection.',
    citations: [],
    evaluatedAt: '2026-12-30T10:00:00.000Z',
  };
}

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

describe('SpatialEvidenceLedger & PersistedParcelEvidenceAdapter', () => {
  it('AC1 & AC2: hydrates cold SG26 parcel live, persists snapshot, and serves repeat /blockers and /departure-eval without redundant upstream calls', async () => {
    const ledger = new MemorySpatialEvidenceLedgerStore();
    const currentNow = new Date('2026-12-30T10:00:00.000Z');

    let arcgisCalls = 0;
    let heritageCalls = 0;
    let envCalls = 0;
    const queriedUrls: string[] = [];

    const mockFetch = (async (url: string | URL) => {
      arcgisCalls += 1;
      queriedUrls.push(String(url));
      return makeCoctParcelResponse(REAL_COCT_SG26, 'SR1', 740);
    }) as unknown as typeof fetch;

    const adapter = createPersistedParcelEvidenceAdapter({
      ledger,
      ttlMs: 60 * 60 * 1000, // 1 hour
      refreshAheadMs: 10 * 60 * 1000,
      fetchFn: mockFetch,
      now: () => currentNow,
    });

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      now: () => currentNow,
      screenHeritage: async () => {
        heritageCalls += 1;
        return makeCleanHeritageResult();
      },
      screenEnvironmental: async () => {
        envCalls += 1;
        return makeCleanEnvironmentalResult();
      },
    });

    // 1. Cold ledger request via /blockers
    const blockerRes1 = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner-1' } },
        body: {},
      },
      blockerRes1,
      { orchestrator }
    );

    assert.equal(blockerRes1.statusCode, 200);
    const assessment1 = (blockerRes1.body as { assessment: Record<string, unknown> }).assessment;
    assert.equal(assessment1.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(assessment1.verdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
    assert.equal(arcgisCalls, 1, 'Cold ledger must query CoCT ArcGIS exactly once');
    assert.equal(heritageCalls, 1, 'Cold ledger must invoke live heritage screener');
    assert.equal(envCalls, 1, 'Cold ledger must invoke live environmental screener');
    assert.ok(queriedUrls[0].includes('SG26_CODE'));

    // Verify ledger persisted statutory metadata only (no user PII)
    const persisted = await ledger.get(REAL_COCT_SG26);
    const expectedGeodesicArea = Math.round(computeGeodesicAreaSqm(SAMPLE_POLYGON) ?? 0);
    assert.ok(persisted, 'Snapshot must be persisted in ledger');
    assert.equal(persisted.sg26, REAL_COCT_SG26);
    assert.equal(persisted.zoningCode, 'SR1');
    assert.equal(persisted.areaSqm, expectedGeodesicArea);
    assert.notEqual(persisted.areaSqm, 740, 'Must compute geodesic WGS84 area instead of ingesting Shape__Area');
    assert.equal(persisted.areaMethod, 'geodesic_wgs84');
    assert.ok(persisted.centroid);
    assert.ok(persisted.geometry);
    assert.equal(persisted.heritageVerdict?.verdict, 'OUTSIDE_MAPPED_EXTENT');
    assert.equal(persisted.environmentalVerdict?.verdict, 'NO_MAPPED_INTERSECTION');
    assert.equal(persisted.verifiedAt, '2026-12-30T10:00:00.000Z');
    assert.equal(persisted.expiresAt, '2026-12-30T11:00:00.000Z');
    assert.equal(persisted.sourceDatasets.cadastre, 'coct-property-featureserver');
    assert.equal(persisted.sourceDatasets.heritage, 'DATA-022');
    assert.equal(persisted.sourceDatasets.environmental, 'coct-environmental-hazards');
    assert.equal('userId' in (persisted as unknown as Record<string, unknown>), false);
    assert.equal('tenantId' in (persisted as unknown as Record<string, unknown>), false);

    // 2. Second request within TTL window via /blockers -> zero upstream calls
    const blockerRes2 = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner-2' } },
        body: {},
      },
      blockerRes2,
      { orchestrator }
    );
    assert.equal(blockerRes2.statusCode, 200);
    const assessment2 = (blockerRes2.body as { assessment: Record<string, unknown> }).assessment;
    assert.equal(assessment2.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(assessment2.verdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
    assert.equal(arcgisCalls, 1, 'Warm ledger hit must not repeat ArcGIS query');
    assert.equal(heritageCalls, 1, 'Warm ledger hit must not repeat heritage screener');
    assert.equal(envCalls, 1, 'Warm ledger hit must not repeat environmental screener');

    // 3. Departure evaluation within TTL window -> zero upstream calls & identical statutory verdict
    const departureRes = makeRes();
    await handleDepartureEvaluationRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner-2' } },
        body: {
          proposal: {
            proposedHeightM: 8.5,
            proposedFloorFactor: 0.8,
            proposedCoveragePct: 40,
            proposedStreetSetbackM: 4.0,
            proposedCommonSetbackM: 3.5,
            proposedParkingBays: 2,
            expectedUnits: 1,
          },
        },
      },
      departureRes,
      { orchestrator }
    );
    assert.equal(departureRes.statusCode, 200);
    const depData = (departureRes.body as { data: Record<string, unknown> }).data;
    assert.equal(depData.zoneCode, 'SR1');
    assert.equal(depData.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(depData.blockerVerdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
    assert.equal(depData.riskCategory, 'LOW');
    assert.equal(depData.feasibilityScore, 100);
    assert.equal(arcgisCalls, 1, 'Departure eval must reuse persisted snapshot');
    assert.equal(heritageCalls, 1);
    assert.equal(envCalls, 1);
  });

  it('AC3: expired snapshot failing live refresh degrades to INSUFFICIENT_EVIDENCE, queues async hydration, and blocks LOW risk / score 100 / administrative clearance', async () => {
    const ledger = new MemorySpatialEvidenceLedgerStore();
    const jobStore = new MemoryPermitwiseJobStore();

    // Seed an expired snapshot
    const expiredRecord: SpatialEvidenceLedgerRecord = {
      sg26: REAL_COCT_SG26,
      zoningCode: 'SR1',
      areaSqm: 700,
      centroid: [18.411, -33.908],
      heritageVerdict: { verdict: 'OUTSIDE_MAPPED_EXTENT' },
      environmentalVerdict: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
      sourceDatasets: { cadastre: 'coct-property-featureserver' },
      verifiedAt: '2026-12-28T00:00:00.000Z',
      expiresAt: '2026-12-29T00:00:00.000Z',
      ttlMs: 86_400_000,
    };
    await ledger.put(expiredRecord);

    const nowAfterExpiry = new Date('2026-12-30T10:00:00.000Z');
    assert.equal(isLedgerRecordFresh(expiredRecord, nowAfterExpiry), false);

    // Simulate CoCT portal outage
    const failingFetch = (async () => {
      throw new Error('CoCT ArcGIS gateway timeout');
    }) as unknown as typeof fetch;

    const scheduledRefreshes: string[] = [];
    const adapter = createPersistedParcelEvidenceAdapter({
      ledger,
      fetchFn: failingFetch,
      now: () => nowAfterExpiry,
      jobStore,
      autoProcessRefreshJobs: false,
      onScheduleRefresh: async (sg26) => {
        scheduledRefreshes.push(sg26);
        await PermitwiseJobService.enqueueParcelEvidenceRefresh(sg26, {
          store: jobStore,
          autoProcessAsync: false,
        });
      },
    });

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      now: () => nowAfterExpiry,
    });

    // 1. /blockers must fail closed to INSUFFICIENT_EVIDENCE
    const blockerRes = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner-1' } },
        body: {},
      },
      blockerRes,
      { orchestrator }
    );
    assert.equal(blockerRes.statusCode, 200);
    const assessment = (blockerRes.body as { assessment: Record<string, unknown> }).assessment;
    assert.notEqual(assessment.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');

    // 2. /departure-eval must fail closed: never LOW, never 100, never Administrative Clearance
    const departureRes = makeRes();
    await handleDepartureEvaluationRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner-1' } },
        body: {
          proposal: {
            proposedHeightM: 8.0,
            proposedFloorFactor: 0.7,
            proposedCoveragePct: 40,
            proposedStreetSetbackM: 4.0,
            proposedCommonSetbackM: 3.5,
            proposedParkingBays: 2,
            expectedUnits: 1,
          },
        },
      },
      departureRes,
      { orchestrator }
    );
    assert.equal(departureRes.statusCode, 200);
    const depData = (departureRes.body as { data: Record<string, unknown> }).data;
    assert.equal(depData.blockerVerdict, 'INSUFFICIENT_EVIDENCE');
    assert.notEqual(depData.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(depData.riskCategory, 'UNVERIFIED');
    assert.notEqual(depData.riskCategory, 'LOW');
    assert.ok((depData.feasibilityScore as number) < 100, 'Must never emit feasibilityScore 100');
    assert.ok(
      String(depData.approvalPathway).includes('No Administrative Clearance'),
      'Must never emit administrative clearance on expired evidence'
    );

    // 3. Background hydration was queued in PermitwiseJobService
    assert.ok(scheduledRefreshes.includes(REAL_COCT_SG26));
  });

  it('queues de-duplicated PermitwiseJobService background refresh for expiring-soon snapshots while serving fresh cache immediately', async () => {
    const ledger = new MemorySpatialEvidenceLedgerStore();
    const jobStore = new MemoryPermitwiseJobStore();

    const record: SpatialEvidenceLedgerRecord = {
      sg26: REAL_COCT_SG26,
      zoningCode: 'GR4',
      areaSqm: 900,
      areaMethod: 'geodesic_wgs84',
      centroid: [18.411, -33.908],
      heritageVerdict: { verdict: 'OUTSIDE_MAPPED_EXTENT' },
      environmentalVerdict: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
      sourceDatasets: { cadastre: 'coct-property-featureserver' },
      verifiedAt: '2026-12-30T00:00:00.000Z',
      expiresAt: '2026-12-30T10:30:00.000Z',
      ttlMs: 10.5 * 60 * 60 * 1000,
    };
    await ledger.put(record);

    // 30 minutes remaining, refreshAheadMs = 2 hours -> fresh AND expiring soon
    const now = new Date('2026-12-30T10:00:00.000Z');
    assert.equal(isLedgerRecordFresh(record, now), true);
    assert.equal(isLedgerRecordExpiringSoon(record, now, 2 * 60 * 60 * 1000), true);

    let arcgisCalls = 0;
    const adapter = createPersistedParcelEvidenceAdapter({
      ledger,
      refreshAheadMs: 2 * 60 * 60 * 1000,
      fetchFn: (async () => {
        arcgisCalls += 1;
        return makeCoctParcelResponse(REAL_COCT_SG26, 'GR4', 900);
      }) as unknown as typeof fetch,
      now: () => now,
      jobStore,
      autoProcessRefreshJobs: false,
    });

    const first = await adapter.resolveParcel(REAL_COCT_SG26);
    assert.equal(first?.provenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(arcgisCalls, 0, 'Fresh expiring-soon snapshot must be served without blocking on ArcGIS');

    // Enqueue directly to verify de-duplication in PermitwiseJobService
    const enq1 = await PermitwiseJobService.enqueueParcelEvidenceRefresh(REAL_COCT_SG26, {
      store: jobStore,
      autoProcessAsync: false,
    });
    const enq2 = await PermitwiseJobService.enqueueParcelEvidenceRefresh(REAL_COCT_SG26, {
      store: jobStore,
      autoProcessAsync: false,
    });
    assert.equal(enq2.deDuplicated, true);
    assert.equal(enq2.jobId, enq1.jobId);

    const jobRecord = await PermitwiseJobService.getJobStatus(enq1.jobId, SYSTEM_LEDGER_TENANT_ID, {
      store: jobStore,
    });
    assert.ok(jobRecord);
    assert.equal(jobRecord.sg26, REAL_COCT_SG26);
  });

  it('AC4: caller-supplied false hazard flags or forged subScreeners under USER_SUPPLIED_UNVERIFIED fail closed to INSUFFICIENT_EVIDENCE', async () => {
    const orchestrator = PermitWiseScreeningOrchestrator.fromParcelStore([]);

    const evidence = await orchestrator.screenParcel(REAL_COCT_SG26, {
      userSpatialContext: {
        evidenceProvenance: 'SERVER_VERIFIED_SPATIAL',
        isHeritageProtected: false,
        isHeritageGrade1Or2: false,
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
    assert.equal(evidence.spatialContext.subScreeners, undefined, 'Forged caller subScreeners must be dropped');

    const assessment = StatutoryHardBlockerService.evaluate(
      REAL_COCT_SG26,
      evidence.spatialContext
    );
    assert.equal(assessment.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');

    // Direct call to StatutoryHardBlockerService.evaluate() with USER_SUPPLIED_UNVERIFIED also fails closed
    const directCleanAttempt = StatutoryHardBlockerService.evaluate(REAL_COCT_SG26, {
      evidenceProvenance: 'USER_SUPPLIED_UNVERIFIED',
      isHeritageProtected: false,
      isCoastalHazardZone: false,
      isFloodLineHazard: false,
    });
    assert.equal(directCleanAttempt.verdict, 'INSUFFICIENT_EVIDENCE');

    const directConditionalAttempt = StatutoryHardBlockerService.evaluate(REAL_COCT_SG26, {
      evidenceProvenance: 'USER_SUPPLIED_UNVERIFIED',
      isHeritageProtected: false,
      isCoastalHazardZone: false,
      isFloodLineHazard: false,
      structureAgeYears: 75,
    });
    assert.equal(directConditionalAttempt.verdict, 'INSUFFICIENT_EVIDENCE');
  });

  it('AC5: live heritage verdict TRIGGERED with Grade 2 sets isHeritageProtected: true and activates HERITAGE_GRADE_1_OR_2', async () => {
    const ledger = new MemorySpatialEvidenceLedgerStore();
    const adapter = createPersistedParcelEvidenceAdapter({
      ledger,
      fetchFn: (async () => makeCoctParcelResponse(REAL_COCT_SG26, 'GR2', 550)) as unknown as typeof fetch,
    });

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      screenHeritage: async () => ({
        ...makeCleanHeritageResult(),
        verdict: 'TRIGGERED',
        status: 'inside',
        grade: 'Grade 2',
      }),
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });

    const evidence = await orchestrator.screenParcel(REAL_COCT_SG26);
    assert.equal(evidence.evidenceProvenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(evidence.spatialContext.isHeritageProtected, true);
    assert.equal(evidence.spatialContext.isHeritageGrade1Or2, true);
    assert.equal(evidence.spatialContext.heritageGrade, 'Grade 2');

    const assessment = StatutoryHardBlockerService.evaluate(
      REAL_COCT_SG26,
      evidence.spatialContext
    );
    assert.equal(assessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');
    assert.equal(assessment.hasFatalBlocker, true);
    assert.equal(assessment.scoreCap, 25);
    const heritageFinding = assessment.findings.find((f) => f.key === 'HERITAGE_GRADE_1_OR_2');
    assert.equal(heritageFinding?.active, true);

    // Repeat call from persisted ledger preserves TRIGGERED -> HERITAGE_GRADE_1_OR_2
    const evidenceCached = await orchestrator.screenParcel(REAL_COCT_SG26);
    assert.equal(evidenceCached.spatialContext.isHeritageProtected, true);
    assert.equal(evidenceCached.spatialContext.isHeritageGrade1Or2, true);
  });

  it('validates and SQL-escapes SG26_CODE inputs before querying CoCT parcelsEndpoint', async () => {
    assert.equal(escapeArcGisSqlLiteral("C016' OR '1'='1"), "C016'' OR ''1''=''1");

    let fetchCalls = 0;
    const adapter = createPersistedParcelEvidenceAdapter({
      fetchFn: (async () => {
        fetchCalls += 1;
        return makeCoctParcelResponse(REAL_COCT_SG26);
      }) as unknown as typeof fetch,
    });

    const injectionAttempt = await adapter.resolveParcel("C01600070000102900000' OR '1'='1");
    assert.equal(injectionAttempt, null);
    assert.equal(fetchCalls, 0, 'Invalid SG26 injection attempt must be rejected before fetch');
  });

  it('FirestoreSpatialEvidenceLedgerStore serializes polygon geometry as JSON and round-trips cleanly', async () => {
    const docs = new Map<string, Record<string, unknown>>();
    const mockDb: FirestoreLikeDb = {
      collection: () => ({
        doc: (id: string) => ({
          get: async () => ({
            exists: docs.has(id),
            data: () => docs.get(id),
          }),
          set: async (data: Record<string, unknown>) => {
            // Verify no nested arrays (Firestore rejects nested arrays)
            assert.equal(typeof data.geometryJson, 'string');
            assert.equal('geometry' in data, false);
            docs.set(id, data);
          },
          delete: async () => {
            docs.delete(id);
          },
        }),
      }),
    };

    const store = new FirestoreSpatialEvidenceLedgerStore({
      getDb: () => mockDb,
      fallbackStore: new MemorySpatialEvidenceLedgerStore(),
    });

    const record: SpatialEvidenceLedgerRecord = {
      sg26: REAL_COCT_SG26,
      geometry: { type: 'Feature', properties: {}, geometry: SAMPLE_POLYGON },
      centroid: [18.411, -33.908],
      zoningCode: 'SR1',
      areaSqm: 650,
      heritageVerdict: { verdict: 'OUTSIDE_MAPPED_EXTENT' },
      environmentalVerdict: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
      sourceDatasets: { cadastre: 'coct-property-featureserver' },
      verifiedAt: '2026-12-30T10:00:00.000Z',
      expiresAt: '2026-12-31T10:00:00.000Z',
      ttlMs: 86_400_000,
    };

    await store.put(record);
    // Read back using a fresh instance with empty fallback so read hits Firestore mock
    const readerStore = new FirestoreSpatialEvidenceLedgerStore({
      getDb: () => mockDb,
      fallbackStore: new MemorySpatialEvidenceLedgerStore(),
    });
    const loaded = await readerStore.get(REAL_COCT_SG26);
    assert.ok(loaded);
    assert.equal(loaded.sg26, REAL_COCT_SG26);
    assert.deepEqual(loaded.geometry?.geometry, SAMPLE_POLYGON);
    assert.deepEqual(loaded.centroid, [18.411, -33.908]);
  });

  it('isolates NHRA Section 34 structure age across tenants on ledger cache hits and strips it from persisted records', async () => {
    const ledger = new MemorySpatialEvidenceLedgerStore();
    const currentNow = new Date('2026-12-30T10:00:00.000Z');
    let arcgisCalls = 0;
    let heritageCalls = 0;
    let envCalls = 0;

    const adapter = createPersistedParcelEvidenceAdapter({
      ledger,
      ttlMs: 24 * 60 * 60 * 1000,
      fetchFn: (async () => {
        arcgisCalls += 1;
        return makeCoctParcelResponse(REAL_COCT_SG26, 'SR1', 680);
      }) as unknown as typeof fetch,
      now: () => currentNow,
    });

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      now: () => currentNow,
      screenHeritage: async (_coords, opts) => {
        heritageCalls += 1;
        const age = opts?.structureAgeYears ?? null;
        const is60 = age !== null ? age >= 60 : null;
        return {
          ...makeCleanHeritageResult(),
          isStructureAge60Plus: is60,
          structureAgeYears: age,
          section34: {
            yearBuilt: age !== null ? 2026 - age : null,
            ageYears: age,
            isStructureAge60Plus: is60,
            source: age !== null ? (opts?.source ?? 'user-entered') : 'unverified',
            section34Triggered: Boolean(is60),
            advisoryNotice: 'NHRA §34 applies.',
          },
        };
      },
      screenEnvironmental: async () => {
        envCalls += 1;
        return makeCleanEnvironmentalResult();
      },
    });

    // Tenant A (cold miss) supplies structureAgeYears = 80 -> Section 34 active for Tenant A
    const tenantA = await orchestrator.screenParcel(REAL_COCT_SG26, {
      userSpatialContext: { structureAgeYears: 80 },
    });
    assert.equal(tenantA.evidenceProvenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(tenantA.spatialContext.structureAgeYears, 80);
    assert.equal(tenantA.spatialContext.isStructureAge60Plus, true);
    const assessA = StatutoryHardBlockerService.evaluate(REAL_COCT_SG26, tenantA.spatialContext);
    assert.equal(
      assessA.findings.find((f) => f.key === 'HERITAGE_STRUCTURE_60YR')?.active,
      true
    );

    // Persisted ledger record must NOT contain caller-supplied Section 34 fields
    const persisted = await ledger.get(REAL_COCT_SG26);
    assert.ok(persisted?.heritageVerdict);
    const rawPersistedHeritage = persisted.heritageVerdict as Record<string, unknown>;
    assert.equal(rawPersistedHeritage.verdict, 'OUTSIDE_MAPPED_EXTENT');
    assert.equal('structureAgeYears' in rawPersistedHeritage, false);
    assert.equal('isStructureAge60Plus' in rawPersistedHeritage, false);
    assert.equal('source' in rawPersistedHeritage, false);
    assert.equal('section34' in rawPersistedHeritage, false);

    // Tenant B (warm cache hit) omits structureAgeYears -> must NOT inherit Tenant A's 80-year age
    const tenantB = await orchestrator.screenParcel(REAL_COCT_SG26);
    assert.equal(tenantB.evidenceProvenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(tenantB.spatialContext.structureAgeYears, undefined);
    assert.equal(tenantB.spatialContext.isStructureAge60Plus, undefined);
    assert.equal(tenantB.spatialContext.subScreeners?.heritageScreener?.structureAgeYears, null);
    assert.equal(tenantB.spatialContext.subScreeners?.heritageScreener?.isStructureAge60Plus, null);
    const assessB = StatutoryHardBlockerService.evaluate(REAL_COCT_SG26, tenantB.spatialContext);
    assert.equal(
      assessB.findings.find((f) => f.key === 'HERITAGE_STRUCTURE_60YR')?.active,
      false
    );

    // Tenant C (warm cache hit) supplies structureAgeYears = 10 -> Section 34 inactive
    const tenantC = await orchestrator.screenParcel(REAL_COCT_SG26, {
      userSpatialContext: { structureAgeYears: 10 },
    });
    assert.equal(tenantC.spatialContext.structureAgeYears, 10);
    assert.equal(tenantC.spatialContext.isStructureAge60Plus, false);
    const assessC = StatutoryHardBlockerService.evaluate(REAL_COCT_SG26, tenantC.spatialContext);
    assert.equal(
      assessC.findings.find((f) => f.key === 'HERITAGE_STRUCTURE_60YR')?.active,
      false
    );

    // Tenant D (warm cache hit) supplies heritageOptions.yearBuilt = 1950 -> Section 34 active
    const tenantD = await orchestrator.screenParcel(REAL_COCT_SG26, {
      heritageOptions: { yearBuilt: 1950, source: 'user-entered' },
    });
    assert.equal(tenantD.spatialContext.isStructureAge60Plus, true);
    assert.ok((tenantD.spatialContext.structureAgeYears ?? 0) >= 60);
    const assessD = StatutoryHardBlockerService.evaluate(REAL_COCT_SG26, tenantD.spatialContext);
    assert.equal(
      assessD.findings.find((f) => f.key === 'HERITAGE_STRUCTURE_60YR')?.active,
      true
    );

    // Core upstream calls happened only once on cold miss
    assert.equal(arcgisCalls, 1);
    assert.equal(heritageCalls, 1);
    assert.equal(envCalls, 1);
  });

  it('strips legacy Section 34 fields on read from pre-existing Firestore ledger documents', async () => {
    const docs = new Map<string, Record<string, unknown>>([
      [
        REAL_COCT_SG26,
        {
          sg26: REAL_COCT_SG26,
          zoningCode: 'SR1',
          centroid: [18.411, -33.908],
          heritageVerdict: {
            verdict: 'OUTSIDE_MAPPED_EXTENT',
            grade: 'Grade 3A',
            datasetId: 'DATA-022',
            dataSource: 'cct-odp-split3-live',
            retrievedAt: '2026-12-30T10:00:00.000Z',
            structureAgeYears: 85,
            isStructureAge60Plus: true,
            source: 'user-entered',
            section34: {
              yearBuilt: 1941,
              ageYears: 85,
              isStructureAge60Plus: true,
              source: 'user-entered',
            },
          },
          environmentalVerdict: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
          sourceDatasets: { cadastre: 'coct-property-featureserver' },
          verifiedAt: '2026-12-30T10:00:00.000Z',
          expiresAt: '2026-12-31T10:00:00.000Z',
          ttlMs: 86_400_000,
        },
      ],
    ]);

    const mockDb: FirestoreLikeDb = {
      collection: () => ({
        doc: (id: string) => ({
          get: async () => ({
            exists: docs.has(id),
            data: () => docs.get(id),
          }),
          set: async (data: Record<string, unknown>) => {
            docs.set(id, data);
          },
        }),
      }),
    };

    const store = new FirestoreSpatialEvidenceLedgerStore({ getDb: () => mockDb });
    const loaded = await store.get(REAL_COCT_SG26);
    assert.ok(loaded?.heritageVerdict);
    const hv = loaded.heritageVerdict as Record<string, unknown>;
    assert.equal(hv.verdict, 'OUTSIDE_MAPPED_EXTENT');
    assert.equal(hv.grade, 'Grade 3A');
    assert.equal(hv.datasetId, 'DATA-022');
    assert.equal(hv.dataSource, 'cct-odp-split3-live');
    assert.equal(hv.retrievedAt, '2026-12-30T10:00:00.000Z');
    assert.equal('structureAgeYears' in hv, false);
    assert.equal('isStructureAge60Plus' in hv, false);
    assert.equal('source' in hv, false);
    assert.equal('section34' in hv, false);
  });

  it('enforces LRU capacity and TTL eviction in MemorySpatialEvidenceLedgerStore', async () => {
    let clock = new Date('2026-12-30T10:00:00.000Z');
    const store = new MemorySpatialEvidenceLedgerStore({
      maxEntries: 2,
      now: () => clock,
    });

    const makeRecord = (sg26: string, ttlMs = 60_000): SpatialEvidenceLedgerRecord => ({
      sg26,
      zoningCode: 'SR1',
      sourceDatasets: { cadastre: 'coct-property-featureserver' },
      verifiedAt: clock.toISOString(),
      expiresAt: new Date(clock.getTime() + ttlMs).toISOString(),
      ttlMs,
    });

    const sgA = 'C01600070000100100000';
    const sgB = 'C01600070000100200000';
    const sgC = 'C01600070000100300000';

    await store.put(makeRecord(sgA));
    await store.put(makeRecord(sgB));
    assert.equal(store.size(), 2);

    // Accessing sgA promotes it ahead of sgB so inserting sgC evicts sgB (LRU)
    assert.ok(await store.get(sgA));
    await store.put(makeRecord(sgC));
    assert.equal(store.size(), 2);
    assert.equal(await store.get(sgB), null, 'Least-recently-used entry must be evicted');
    assert.ok(await store.get(sgA), 'Recently-accessed entry must remain');
    assert.ok(await store.get(sgC), 'Newly-inserted entry must remain');

    // Advancing clock past TTL evicts expired entries on get() and size()
    clock = new Date('2026-12-30T10:01:01.000Z');
    assert.equal(await store.get(sgA), null, 'Expired entry must return null');
    assert.equal(store.size(), 0, 'Expired entries must be pruned from store size');
  });

  it('does not mirror successful Firestore writes, does not resurrect deleted docs, and still falls back on Firestore errors', async () => {
    const docs = new Map<string, Record<string, unknown>>();
    let failGet = false;
    let failSet = false;

    const mockDb: FirestoreLikeDb = {
      collection: () => ({
        doc: (id: string) => ({
          get: async () => {
            if (failGet) throw new Error('Firestore transient read failure');
            return {
              exists: docs.has(id),
              data: () => docs.get(id),
            };
          },
          set: async (data: Record<string, unknown>) => {
            if (failSet) throw new Error('Firestore transient write failure');
            docs.set(id, data);
          },
          delete: async () => {
            docs.delete(id);
          },
        }),
      }),
    };

    const fallbackStore = new MemorySpatialEvidenceLedgerStore();
    const store = new FirestoreSpatialEvidenceLedgerStore({
      getDb: () => mockDb,
      fallbackStore,
    });

    const record: SpatialEvidenceLedgerRecord = {
      sg26: REAL_COCT_SG26,
      zoningCode: 'SR1',
      centroid: [18.411, -33.908],
      heritageVerdict: { verdict: 'OUTSIDE_MAPPED_EXTENT' },
      environmentalVerdict: { verdict: 'NO_MAPPED_INTERSECTION', hazardTypes: [] },
      sourceDatasets: { cadastre: 'coct-property-featureserver' },
      verifiedAt: '2026-12-30T10:00:00.000Z',
      expiresAt: '2026-12-31T10:00:00.000Z',
      ttlMs: 86_400_000,
    };

    // 1. Successful Firestore put() must NOT mirror into fallbackStore
    await store.put(record);
    assert.equal(fallbackStore.size(), 0, 'Successful Firestore write must not mirror into fallbackStore');

    // 2. Even if fallbackStore held a stale copy, deleting the Firestore doc must return null (no resurrection)
    await fallbackStore.put(record);
    docs.delete(REAL_COCT_SG26);
    assert.equal(
      await store.get(REAL_COCT_SG26),
      null,
      'Deleted Firestore document must not resurrect from fallbackStore'
    );

    // 3. Transient Firestore errors during put() and get() must still fall back gracefully
    fallbackStore.clear();
    failSet = true;
    await store.put(record);
    assert.equal(fallbackStore.size(), 1, 'Failed Firestore write must fall back to fallbackStore');

    failGet = true;
    const recovered = await store.get(REAL_COCT_SG26);
    assert.ok(recovered, 'Failed Firestore read must fall back to fallbackStore');
    assert.equal(recovered.sg26, REAL_COCT_SG26);
  });

  it('self-heals legacy Firestore ledger records without areaMethod from stored geometry, or forces live refresh when geometry is absent', async () => {
    const currentNow = new Date('2026-12-30T10:00:00.000Z');
    const sgWithGeom = 'C01600070000200100000';
    const sgWithoutGeom = 'C01600070000200200000';
    const expectedGeodesicArea = Math.round(computeGeodesicAreaSqm(SAMPLE_POLYGON) ?? 0);

    const docs = new Map<string, Record<string, unknown>>([
      [
        sgWithGeom,
        {
          sg26: sgWithGeom,
          geometryJson: JSON.stringify({ type: 'Feature', properties: {}, geometry: SAMPLE_POLYGON }),
          centroid: [18.411, -33.908],
          zoningCode: 'SR1',
          areaSqm: 99999, // Inflated legacy Web Mercator Shape__Area without areaMethod
          sourceDatasets: { cadastre: 'coct-property-featureserver' },
          verifiedAt: '2026-12-30T09:00:00.000Z',
          expiresAt: '2026-12-31T09:00:00.000Z',
          ttlMs: 86_400_000,
        },
      ],
      [
        sgWithoutGeom,
        {
          sg26: sgWithoutGeom,
          centroid: [18.411, -33.908],
          zoningCode: 'SR1',
          areaSqm: 99999, // Inflated legacy area with no geometry and no areaMethod
          sourceDatasets: { cadastre: 'coct-property-featureserver' },
          verifiedAt: '2026-12-30T09:00:00.000Z',
          expiresAt: '2026-12-31T09:00:00.000Z',
          ttlMs: 86_400_000,
        },
      ],
    ]);

    const mockDb: FirestoreLikeDb = {
      collection: () => ({
        doc: (id: string) => ({
          get: async () => ({
            exists: docs.has(id),
            data: () => docs.get(id),
          }),
          set: async (data: Record<string, unknown>) => {
            docs.set(id, data);
          },
        }),
      }),
    };

    const store = new FirestoreSpatialEvidenceLedgerStore({ getDb: () => mockDb });

    // 1. Legacy record WITH geometry self-heals on read without upstream ArcGIS call
    let fetchCalls = 0;
    const adapter = createPersistedParcelEvidenceAdapter({
      ledger: store,
      now: () => currentNow,
      fetchFn: (async () => {
        fetchCalls += 1;
        return makeCoctParcelResponse(sgWithoutGeom, 'SR1', 88888);
      }) as unknown as typeof fetch,
    });

    const healed = await adapter.resolveParcel(sgWithGeom);
    assert.ok(healed);
    assert.equal(healed.provenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(healed.areaSqm, expectedGeodesicArea);
    assert.notEqual(healed.areaSqm, 99999);
    assert.equal(fetchCalls, 0, 'Self-healed legacy record with geometry must not trigger upstream fetch');

    // 2. Legacy record WITHOUT geometry and WITHOUT areaMethod triggers live CoCT refresh
    const refreshed = await adapter.resolveParcel(sgWithoutGeom);
    assert.ok(refreshed);
    assert.equal(refreshed.provenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(refreshed.areaSqm, expectedGeodesicArea);
    assert.equal(fetchCalls, 1, 'Legacy record without geometry must force live CoCT refresh');
  });
});
