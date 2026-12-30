/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/SpatialEvidenceLedger.unit.test.ts
 * PURPOSE:
 *   Unit and integration tests for SpatialEvidenceLedger,
 *   PersistedParcelEvidenceAdapter, live CoCT SG26_CODE hydration,
 *   TTL expiry and fail-closed degradation, and PermitwiseJobService
 *   background refresh integration.
 *
 * RESPONSIBILITIES:
 *   - Verify cold ledger hydration fetches live CoCT SG26 geometry, runs
 *     live heritage and environmental sub-screeners, persists the snapshot,
 *     and returns SERVER_VERIFIED_SPATIAL
 *   - Verify warm ledger requests within TTL reuse the persisted snapshot
 *     with zero upstream ArcGIS or sub-screener calls and emit identical
 *     verdicts across /blockers and /departure-eval
 *   - Verify expiring-soon snapshots serve fresh data while enqueuing a
 *     deduplicated background refresh job via PermitwiseJobService with
 *     no user PII
 *   - Verify expired snapshots whose live refresh fails degrade fail-closed
 *     to INSUFFICIENT_EVIDENCE and never emit LOW risk, administrative
 *     clearance, or feasibilityScore 100
 *   - Verify SG26 input validation and SQL literal escaping before querying
 *     CCT_OPEN_DATA_CONFIG.parcelsEndpoint
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - InMemorySpatialEvidenceLedgerStore, FirestoreSpatialEvidenceLedgerStore
 *   - PersistedParcelEvidenceAdapter, hydrateLiveCoctParcelBySg26
 *   - PermitWiseScreeningOrchestrator, PermitwiseJobService
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../SpatialEvidenceLedger
 *   - ../PermitWiseScreeningOrchestrator
 *   - ../PermitwiseJobService
 *   - ../StatutoryHardBlockerService
 *   - ../DepartureDeltaService
 *
 * DATA FLOW:
 *   Input:  Mocked CoCT ArcGIS GeoJSON responses, mocked sub-screeners,
 *           and deterministic clocks
 *   Output: Assertions on ledger persistence, upstream call counts,
 *           background job enqueueing, and route handler verdicts
 *
 * CHANGE NOTES:
 *   - Created alongside SpatialEvidenceLedger.ts.
 *
 * AI AGENT NOTES:
 *   - Purely deterministic; never performs real network I/O.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  InMemorySpatialEvidenceLedgerStore,
  FirestoreSpatialEvidenceLedgerStore,
  createPersistedParcelEvidenceAdapter,
  hydrateLiveCoctParcelBySg26,
  isLedgerRecordFresh,
  isLedgerRecordExpiringSoon,
  type FirestoreLikeDb,
} from '../SpatialEvidenceLedger';
import { PermitWiseScreeningOrchestrator } from '../PermitWiseScreeningOrchestrator';
import {
  MemoryPermitwiseJobStore,
  PermitwiseJobService,
  SPATIAL_LEDGER_SYSTEM_TENANT,
  SPATIAL_LEDGER_SYSTEM_USER,
} from '../PermitwiseJobService';
import { handleStatutoryBlockerRequest } from '../StatutoryHardBlockerService';
import { handleDepartureEvaluationRequest } from '../DepartureDeltaService';
import type { HeritageStatusResult } from '../../planning/HeritageService';
import type { EnvironmentalHazardResult } from '../../../types/environmentalHazard';

const REAL_COCT_SG26 = 'C01600070000102900000';

const SAMPLE_COCT_PARCEL_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        OBJECTID: 42,
        SG26_CODE: REAL_COCT_SG26,
        SL_LAND_PRCL_KEY: 'LP-1029',
        ZONING: 'SR1',
        Shape__Area: 612.4,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4105, -33.9085],
            [18.4115, -33.9085],
            [18.4115, -33.9075],
            [18.4105, -33.9075],
            [18.4105, -33.9085],
          ],
        ],
      },
    },
  ],
};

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
    distanceMeters: 450,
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
    nearestDistanceMeters: 900,
    statutoryNotice: 'No mapped intersection.',
    citations: [],
    evaluatedAt: '2026-10-01T00:00:00.000Z',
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
  it('hydrates live CoCT SG26 parcel on cold ledger, persists snapshot, and reuses it across /blockers and /departure-eval without repeat upstream calls', async () => {
    const ledger = new InMemorySpatialEvidenceLedgerStore();
    let currentTime = new Date('2026-10-01T10:00:00.000Z');
    let arcgisFetchCalls = 0;
    let heritageCalls = 0;
    let envCalls = 0;

    const mockFetch = (async (url: string) => {
      arcgisFetchCalls++;
      assert.ok(url.includes('SG26_CODE'));
      assert.ok(url.includes(REAL_COCT_SG26));
      return {
        ok: true,
        status: 200,
        json: async () => SAMPLE_COCT_PARCEL_GEOJSON,
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const adapter = createPersistedParcelEvidenceAdapter({
      ledger,
      fetchFn: mockFetch,
      ttlMs: 24 * 60 * 60 * 1000,
      refreshWindowMs: 2 * 60 * 60 * 1000,
      now: () => currentTime,
      enqueueRefresh: () => {},
    });

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      now: () => currentTime,
      screenHeritage: async () => {
        heritageCalls++;
        return makeCleanHeritageResult();
      },
      screenEnvironmental: async () => {
        envCalls++;
        return makeCleanEnvironmentalResult();
      },
    });

    // 1. Cold ledger request to /blockers -> fetches CoCT ArcGIS + runs live sub-screeners + persists
    const blockerRes1 = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner_1' } },
        body: {},
      },
      blockerRes1,
      { orchestrator }
    );

    assert.equal(blockerRes1.statusCode, 200);
    const assessment1 = (blockerRes1.body as { assessment: Record<string, unknown> }).assessment;
    assert.equal(assessment1.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(assessment1.verdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
    assert.equal(arcgisFetchCalls, 1);
    assert.equal(heritageCalls, 1);
    assert.equal(envCalls, 1);

    const persisted = await ledger.get(REAL_COCT_SG26);
    assert.ok(persisted, 'Snapshot must be persisted in the ledger');
    assert.equal(persisted.provenance, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(persisted.zoningCode, 'SR1');
    assert.equal(persisted.areaSqm, 612);
    assert.ok(persisted.coordinates && persisted.coordinates.length === 2);
    assert.ok(persisted.geometry);
    assert.equal(persisted.verifiedAt, '2026-10-01T10:00:00.000Z');
    assert.equal(isLedgerRecordFresh(persisted, currentTime), true);
    assert.ok(persisted.sourceDatasets.includes('coct-property-featureserver'));
    // Ensure zero user PII is stored in the ledger record
    assert.equal('userId' in persisted, false);
    assert.equal('tenantId' in persisted, false);
    assert.equal('uid' in persisted, false);

    // 2. Second request within TTL to /departure-eval -> serves persisted snapshot with ZERO repeat upstream calls
    currentTime = new Date('2026-10-01T12:00:00.000Z');
    const departureRes = makeRes();
    await handleDepartureEvaluationRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner_1' } },
        body: {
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
      departureRes,
      { orchestrator }
    );

    assert.equal(departureRes.statusCode, 200);
    const depData = (departureRes.body as { data: Record<string, unknown> }).data;
    assert.equal(depData.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');
    assert.equal(depData.blockerVerdict, 'NO_IDENTIFIED_BLOCKERS_ADVISORY');
    assert.equal(depData.riskCategory, 'LOW');
    assert.equal(depData.feasibilityScore, 100);
    assert.equal(arcgisFetchCalls, 1, 'Warm ledger must not repeat ArcGIS parcel query');
    assert.equal(heritageCalls, 1, 'Warm ledger must not repeat heritage sub-screener');
    assert.equal(envCalls, 1, 'Warm ledger must not repeat environmental sub-screener');

    // 3. Repeat /blockers request within TTL -> identical verdict, zero repeat upstream calls
    const blockerRes2 = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner_2' } },
        body: {},
      },
      blockerRes2,
      { orchestrator }
    );
    assert.equal(blockerRes2.statusCode, 200);
    const assessment2 = (blockerRes2.body as { assessment: Record<string, unknown> }).assessment;
    assert.equal(assessment2.verdict, assessment1.verdict);
    assert.equal(assessment2.evidenceStatus, assessment1.evidenceStatus);
    assert.equal(arcgisFetchCalls, 1);
    assert.equal(heritageCalls, 1);
    assert.equal(envCalls, 1);
  });

  it('degrades expired snapshots to INSUFFICIENT_EVIDENCE when live refresh fails and never emits LOW risk or administrative clearance', async () => {
    const ledger = new InMemorySpatialEvidenceLedgerStore();
    let currentTime = new Date('2026-10-01T10:00:00.000Z');
    let portalDown = false;
    const queuedRefreshes: string[] = [];

    const mockFetch = (async () => {
      if (portalDown) {
        throw new Error('CoCT ArcGIS portal 503');
      }
      return {
        ok: true,
        status: 200,
        json: async () => SAMPLE_COCT_PARCEL_GEOJSON,
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const adapter = createPersistedParcelEvidenceAdapter({
      ledger,
      fetchFn: mockFetch,
      ttlMs: 60 * 60 * 1000, // 1 hour TTL
      refreshWindowMs: 10 * 60 * 1000,
      now: () => currentTime,
      enqueueRefresh: (sg26) => {
        queuedRefreshes.push(sg26);
      },
    });

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      now: () => currentTime,
      screenHeritage: async () => makeCleanHeritageResult(),
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });

    // Populate ledger while portal is up
    const initial = await orchestrator.screenParcel(REAL_COCT_SG26);
    assert.equal(initial.evidenceProvenance, 'SERVER_VERIFIED_SPATIAL');

    // Advance past TTL and simulate CoCT portal outage
    currentTime = new Date('2026-10-01T12:00:00.000Z');
    portalDown = true;

    const blockerRes = makeRes();
    await handleStatutoryBlockerRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner_1' } },
        body: {},
      },
      blockerRes,
      { orchestrator }
    );
    assert.equal(blockerRes.statusCode, 200);
    const assessment = (blockerRes.body as { assessment: Record<string, unknown> }).assessment;
    assert.equal(assessment.verdict, 'INSUFFICIENT_EVIDENCE');
    assert.notEqual(assessment.evidenceStatus, 'SERVER_VERIFIED_SPATIAL');

    const departureRes = makeRes();
    await handleDepartureEvaluationRequest(
      {
        params: { sg26: REAL_COCT_SG26 },
        auth: { decodedToken: { uid: 'planner_1' } },
        body: {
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
      departureRes,
      { orchestrator }
    );
    assert.equal(departureRes.statusCode, 200);
    const depData = (departureRes.body as { data: Record<string, unknown> }).data;
    assert.equal(depData.blockerVerdict, 'INSUFFICIENT_EVIDENCE');
    assert.equal(depData.riskCategory, 'INSUFFICIENT_EVIDENCE');
    assert.notEqual(depData.riskCategory, 'LOW');
    assert.ok(Number(depData.feasibilityScore) < 100);
    assert.ok(!String(depData.approvalPathway).includes('Administrative Clearance'));
    assert.ok(queuedRefreshes.includes(REAL_COCT_SG26), 'Expired refresh failure must queue background hydration');
  });

  it('queues deduplicated PermitwiseJobService background refresh for expiring-soon snapshots without user PII', async () => {
    const ledger = new InMemorySpatialEvidenceLedgerStore();
    const jobStore = new MemoryPermitwiseJobStore();
    let currentTime = new Date('2026-10-01T10:00:00.000Z');
    let refreshedCount = 0;

    let refreshOrchestrator: PermitWiseScreeningOrchestrator | null = null;
    const adapter = createPersistedParcelEvidenceAdapter({
      ledger,
      fetchFn: (async () => ({
        ok: true,
        status: 200,
        json: async () => SAMPLE_COCT_PARCEL_GEOJSON,
      })) as unknown as typeof fetch,
      ttlMs: 60 * 60 * 1000, // 1 hour
      refreshWindowMs: 15 * 60 * 1000, // refresh when <= 15m left
      now: () => currentTime,
      enqueueRefresh: (sg26) =>
        PermitwiseJobService.enqueueSpatialEvidenceRefresh(sg26, {
          store: jobStore,
          autoProcessAsync: false,
          refreshSpatialEvidence: async (refreshSg26) => {
            refreshedCount++;
            if (refreshOrchestrator) {
              await refreshOrchestrator.screenParcel(refreshSg26, { forceRefresh: true });
            }
          },
        }),
    });

    const orchestrator = new PermitWiseScreeningOrchestrator({
      adapter,
      now: () => currentTime,
      screenHeritage: async () => makeCleanHeritageResult(),
      screenEnvironmental: async () => makeCleanEnvironmentalResult(),
    });
    refreshOrchestrator = orchestrator;

    await orchestrator.screenParcel(REAL_COCT_SG26);
    const initialRecord = await ledger.get(REAL_COCT_SG26);
    assert.ok(initialRecord);
    assert.equal(isLedgerRecordExpiringSoon(initialRecord, currentTime, 15 * 60 * 1000), false);

    // Move to 50 minutes elapsed (10 minutes remaining -> within 15m refresh window)
    currentTime = new Date('2026-10-01T10:50:00.000Z');
    assert.equal(isLedgerRecordExpiringSoon(initialRecord, currentTime, 15 * 60 * 1000), true);

    const warmEvidence = await orchestrator.screenParcel(REAL_COCT_SG26);
    assert.equal(warmEvidence.evidenceProvenance, 'SERVER_VERIFIED_SPATIAL');

    // Enqueue directly again to verify deduplication against the in-flight refresh job
    const dedupeCheck = await PermitwiseJobService.enqueueSpatialEvidenceRefresh(REAL_COCT_SG26, {
      store: jobStore,
      autoProcessAsync: false,
    });
    assert.equal(dedupeCheck.deDuplicated, true);

    const jobRecord = await PermitwiseJobService.getJobStatus(
      dedupeCheck.jobId,
      SPATIAL_LEDGER_SYSTEM_TENANT,
      { store: jobStore }
    );
    assert.ok(jobRecord);
    assert.equal(jobRecord.tenantId, SPATIAL_LEDGER_SYSTEM_TENANT);
    assert.equal(jobRecord.userId, SPATIAL_LEDGER_SYSTEM_USER);

    // Execute the queued refresh job and verify verifiedAt advances
    const completed = await PermitwiseJobService.executeJobRunner(dedupeCheck.jobId, {
      store: jobStore,
      refreshSpatialEvidence: async (refreshSg26) => {
        refreshedCount++;
        await orchestrator.screenParcel(refreshSg26, { forceRefresh: true });
      },
    });
    assert.equal(completed.status, 'COMPLETED');
    assert.equal(refreshedCount, 1);

    const refreshedRecord = await ledger.get(REAL_COCT_SG26);
    assert.equal(refreshedRecord?.verifiedAt, '2026-10-01T10:50:00.000Z');
  });

  it('rejects invalid or SQL-injection SG26 inputs before querying CoCT ArcGIS', async () => {
    let fetchCalled = false;
    const mockFetch = (async () => {
      fetchCalled = true;
      return { ok: true, status: 200, json: async () => SAMPLE_COCT_PARCEL_GEOJSON } as unknown as Response;
    }) as unknown as typeof fetch;

    const badInputs = ["C0160007' OR '1'='1", 'SHORT', 'C016-0007-00001029-00000', ''];
    for (const input of badInputs) {
      const res = await hydrateLiveCoctParcelBySg26(input, { fetchFn: mockFetch });
      assert.equal(res, null);
    }
    assert.equal(fetchCalled, false, 'Invalid SG26 inputs must never reach CoCT parcelsEndpoint');
  });

  it('persists sanitized records without undefined fields in FirestoreSpatialEvidenceLedgerStore', async () => {
    const docs = new Map<string, Record<string, unknown>>();
    const mockDb: FirestoreLikeDb = {
      collection: () => ({
        doc: (key: string) => ({
          get: async () => ({
            exists: docs.has(key),
            data: () => docs.get(key),
          }),
          set: async (payload: Record<string, unknown>) => {
            // Assert zero undefined values exist anywhere in payload
            const assertNoUndefined = (val: unknown) => {
              assert.notEqual(val, undefined);
              if (Array.isArray(val)) {
                val.forEach(assertNoUndefined);
              } else if (val && typeof val === 'object') {
                Object.values(val as Record<string, unknown>).forEach(assertNoUndefined);
              }
            };
            assertNoUndefined(payload);
            docs.set(key, payload);
          },
        }),
      }),
    };

    const store = new FirestoreSpatialEvidenceLedgerStore(() => mockDb);
    const missingNumber: number | undefined = void 0;
    const missingBool: boolean | undefined = void 0;
    const missingString: string | undefined = void 0;
    await store.put({
      sg26: REAL_COCT_SG26,
      zoningCode: 'SR1',
      areaSqm: missingNumber,
      provenance: 'SERVER_VERIFIED_SPATIAL',
      spatialFlags: { isHeritageProtected: false, hasRoadReservation: missingBool },
      subScreeners: {
        heritageScreener: { verdict: 'OUTSIDE_MAPPED_EXTENT', grade: missingString },
      },
      layers: {
        heritage: { layer: 'heritage', attested: true, status: 'ATTESTED', provenance: 'SERVER_VERIFIED_SPATIAL' },
        coastal: { layer: 'coastal', attested: true, status: 'ATTESTED', provenance: 'SERVER_VERIFIED_SPATIAL' },
        flood: { layer: 'flood', attested: true, status: 'ATTESTED', provenance: 'SERVER_VERIFIED_SPATIAL' },
      },
      sourceDatasets: ['coct-property-featureserver'],
      verifiedAt: '2026-10-01T10:00:00.000Z',
      expiresAt: '2026-10-02T10:00:00.000Z',
      ttlMs: 86_400_000,
    });

    assert.equal(docs.has(REAL_COCT_SG26), true);

    // Cold L1 read from Firestore
    const freshStoreInstance = new FirestoreSpatialEvidenceLedgerStore(() => mockDb);
    const loaded = await freshStoreInstance.get(REAL_COCT_SG26);
    assert.ok(loaded);
    assert.equal(loaded.sg26, REAL_COCT_SG26);
    assert.equal(loaded.zoningCode, 'SR1');
  });
});
