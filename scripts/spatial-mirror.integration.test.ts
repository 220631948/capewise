/**
 * ============================================================
 * FILE: scripts/spatial-mirror.integration.test.ts
 * PURPOSE:
 *   End-to-end integration tests for the CapeWise scheduled
 *   municipal spatial mirror:
 *     1. Paginated Building Plan Approvals & production HPOZ ingestion
 *        using `resultOffset` until `exceededTransferLimit` is false
 *     2. Atomic snapshot swaps & fail-closed preservation of active
 *        snapshots when a sync run fails mid-pagination or returns 0 rows
 *     3. `developmentPrecedentService.ts` querying the local mirror
 *        with >200 records (no 200-row cap) and explicit snapshot provenance
 *     4. `hpozLiveAdapter.ts` & `PlanningScreeningService.ts`:
 *        - Retiring QA host `esapqa.capetown.gov.za` and 5-box static fallback
 *        - Marking `UNKNOWN_COVERAGE` and stale snapshots as `review_required`
 *          on `NHRA-HERITAGE-04`
 *     5. Durable tenant-scoped sectional scheme persistence across
 *        store restarts and `GET /api/schemes/by-coordinate` cadastre
 *        polygon joins with strict tenant isolation
 *
 * RESPONSIBILITIES:
 *   - Verify every acceptance criterion for the scheduled spatial mirror
 *
 * ARCHITECTURE ROLE:
 *   CI-safe integration test suite auto-discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path
 *   - ../src/services/mirror/durableSpatialMirrorDb
 *   - ../src/services/mirror/spatialMirrorSyncWorker
 *   - ../src/services/mirror/spatialMirrorStore
 *   - ../src/services/planning/developmentPrecedentService
 *   - ../src/services/planning/hpozLiveAdapter
 *   - ../src/services/planning/PlanningScreeningService
 *   - ../src/server/routes/schemeCoordinateRoute
 *
 * DATA FLOW:
 *   Input:  Synthetic paginated ArcGIS responses + temp durable DB files
 *   Output: Pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for scheduled municipal spatial mirror.
 *   - 2026-12-29: Replace unanchored hostname regex with strict URL hostname
 *     and error-prefix assertions; add property-injection regression test.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DurableSpatialMirrorDb } from '../src/services/mirror/durableSpatialMirrorDb.ts';
import { setSpatialMirrorBackend } from '../src/services/mirror/spatialMirrorStore.ts';
import {
  PRODUCTION_HPOZ_URL,
  syncBuildingPlanApprovals,
  syncCadastreParcels,
  syncHpozPolygons,
  type MirrorSyncAuditLog,
} from '../src/services/mirror/spatialMirrorSyncWorker.ts';
import { queryDevelopmentPrecedent } from '../src/services/planning/developmentPrecedentService.ts';
import {
  ODP_SPLIT_3_HPOZ_URL,
  assertNotRetiredQaHost,
  clearLiveHpozCache,
  evaluateHeritageLive,
} from '../src/services/planning/hpozLiveAdapter.ts';
import { PlanningScreeningService } from '../src/services/planning/PlanningScreeningService.ts';
import { handleSchemeByCoordinateRequest } from '../src/server/routes/schemeCoordinateRoute.ts';

const SEA_POINT_DEMO_ERF = 'PRCL-SEA-POINT-930';
const SEA_POINT_SG26_ERF = 'C01600070000093000000000';

function makeBuildingPlanRow(index: number, erfNumber = 20488, suburb = 'HUNTERS CREEK') {
  return {
    attributes: {
      Case_ID: 70000000 + index,
      ERF_Number: erfNumber,
      Suburb: suburb,
      Case_Type: 'Building Plan > 500m2',
      Type_of_Work_Description: `Residential Addition #${index}`,
      Submission_Date: 1551429720000 + index * 86_400_000,
      Approval_Date: 1554021720000 + index * 86_400_000,
      Commencement_Date: null,
      Completion_Date: null,
      Area_of_New_Work: 120,
      Number_of_Units: 1,
      Building_Work_Value: 500_000,
      Financial_Year: '19-20',
      District_Office__: 'CENTRAL',
    },
  };
}

function makeHpozFeature(
  objectId: number,
  name: string,
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
) {
  return {
    type: 'Feature',
    properties: {
      OBJECTID: objectId,
      CNSR_AREA: name,
      GZT_NMBR: `GZT-${objectId}`,
      GZT_DATE: 779328000000,
      STTS: 'Declared',
      GRD: 'Grade 2',
      ML: 'Local',
      PLAN_NMBR: `TPZ-${objectId}`,
      FILE_NMBR: `TP-${objectId}`,
      STMT_SGNF: `Historic precinct ${name}`,
      SPCL_PRVS: 'Consent required for external alterations.',
    },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat],
        ],
      ],
    },
  };
}

function makeCadastreFeature(
  objectId: number,
  prclKey: string,
  sg26: string,
  erfNumber: string,
  suburb: string,
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
) {
  return {
    type: 'Feature',
    properties: {
      OBJECTID: objectId,
      SL_LAND_PRCL_KEY: prclKey,
      SG26_CODE: sg26,
      PRTY_NMBR: erfNumber,
      OFC_SBRB_NAME: suburb,
    },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [minLng, minLat],
          [maxLng, minLat],
          [maxLng, maxLat],
          [minLng, maxLat],
          [minLng, minLat],
        ],
      ],
    },
  };
}

describe('Scheduled Municipal Spatial Mirror — Integration Suite', () => {
  let tmpDir: string;
  let dbPath: string;
  let db: DurableSpatialMirrorDb;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'capewise-mirror-'));
    dbPath = join(tmpDir, 'spatial-mirror.db.json');
    db = new DurableSpatialMirrorDb({ storagePath: dbPath });
    setSpatialMirrorBackend(db);
    clearLiveHpozCache();
  });

  afterEach(() => {
    setSpatialMirrorBackend(null);
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Paginates Building Plan Approvals across resultOffset pages (>200 rows) and queries mirror with zero live calls', async () => {
    const requestedOffsets: string[] = [];
    const totalMatchingRows = 245; // Exceeds the old 200-row cap
    const pageSize = 100;
    const allRows = [
      ...Array.from({ length: totalMatchingRows }, (_, i) =>
        makeBuildingPlanRow(i + 1, 20488, i % 3 === 0 ? 'HUNTERS CREEK (CAPE)' : 'HUNTERS CREEK'),
      ),
      makeBuildingPlanRow(999, 20488, 'WOODLANDS'), // Same erf, different suburb — must NOT bleed
    ];

    const paginatedFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const offset = Number(url.searchParams.get('resultOffset') ?? '0');
      const count = Number(url.searchParams.get('resultRecordCount') ?? String(pageSize));
      requestedOffsets.push(String(offset));
      const slice = allRows.slice(offset, offset + count);
      const exceededTransferLimit = offset + slice.length < allRows.length;
      return new Response(
        JSON.stringify({ features: slice, exceededTransferLimit }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const auditLogs: MirrorSyncAuditLog[] = [];
    const syncTime = new Date('2026-12-29T08:00:00.000Z');
    const syncRes = await syncBuildingPlanApprovals(db, {
      fetchImpl: paginatedFetch,
      pageSize,
      now: () => syncTime,
      logger: (entry) => auditLogs.push(entry),
    });

    assert.equal(syncRes.success, true);
    assert.deepEqual(requestedOffsets, ['0', '100', '200']);
    assert.equal(syncRes.snapshot.pageCount, 3);
    assert.equal(syncRes.snapshot.rowCount, 246);
    assert.equal(syncRes.snapshot.status, 'active');
    assert.equal(auditLogs.length, 1);
    assert.equal(auditLogs[0].sourceHost, 'services6.arcgis.com');

    // Query developmentPrecedentService from local mirror without any fetchImpl (zero live calls)
    const result = await queryDevelopmentPrecedent(
      { parcelSg26: 'C0670013000204880000000000', erfNumber: '20488-RE', suburb: 'HUNTERS CREEK' },
      { now: () => new Date('2026-12-29T09:00:00.000Z') },
    );

    assert.equal(result.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
    assert.equal(result.records.length, 245, 'Must return all 245 suburb-matched rows with no 200-row cap');
    assert.equal(result.provenance.source, 'spatial_mirror');
    assert.equal(result.provenance.snapshotId, syncRes.snapshot.id);
    assert.equal(result.provenance.syncedAt, '2026-12-29T08:00:00.000Z');
    assert.equal(result.provenance.freshnessStatus, 'fresh');
    assert.equal(result.provenance.sourceHost, 'services6.arcgis.com');
  });

  it('2. Paginates production HPOZ polygons without hitting 3 MB cap and rejects retired QA host esapqa.capetown.gov.za', async () => {
    assert.notEqual(
      new URL(ODP_SPLIT_3_HPOZ_URL).hostname,
      'esapqa.capetown.gov.za',
      'Default HPOZ URL must not point to retired QA host',
    );
    assert.equal(
      new URL(PRODUCTION_HPOZ_URL).hostname,
      'citymaps.capetown.gov.za',
      'Production HPOZ URL must target citymaps.capetown.gov.za',
    );
    assert.throws(
      () =>
        assertNotRetiredQaHost(
          'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query',
        ),
      (err: unknown) =>
        err instanceof Error &&
        err.message.startsWith('Retired QA host "esapqa.capetown.gov.za" is disallowed'),
    );

    const hpozPages = [
      {
        type: 'FeatureCollection',
        properties: { exceededTransferLimit: true },
        features: [makeHpozFeature(1, 'Bo-Kaap Production HPOZ', 18.41, -33.924, 18.417, -33.918)],
      },
      {
        type: 'FeatureCollection',
        properties: { exceededTransferLimit: false },
        features: [makeHpozFeature(2, 'Green Point Production HPOZ', 18.405, -33.913, 18.412, -33.908)],
      },
    ];

    let callIdx = 0;
    const hpozFetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      assert.equal(url.hostname, 'citymaps.capetown.gov.za');
      const page = hpozPages[callIdx++];
      return new Response(JSON.stringify(page), {
        status: 200,
        headers: { 'content-type': 'application/geo+json' },
      });
    }) as unknown as typeof fetch;

    const syncRes = await syncHpozPolygons(db, {
      fetchImpl: hpozFetch,
      pageSize: 1,
      now: () => new Date('2026-12-29T08:00:00.000Z'),
      logger: () => undefined,
    });

    assert.equal(syncRes.success, true);
    assert.equal(syncRes.snapshot.pageCount, 2);
    assert.equal(syncRes.snapshot.rowCount, 2);
    assert.equal(syncRes.snapshot.sourceHost, 'citymaps.capetown.gov.za');

    // Screen directly from mirror (zero live fetch calls)
    const liveRes = await evaluateHeritageLive([18.408, -33.91], undefined, {
      now: () => new Date('2026-12-29T08:30:00.000Z'),
    });
    assert.equal(liveRes.verdict, 'INSIDE_MAPPED_HPOZ');
    assert.equal(liveRes.zoneName, 'Green Point Production HPOZ');
    assert.equal(liveRes.dataSource, 'spatial-mirror');
    assert.equal(liveRes.snapshotId, syncRes.snapshot.id);
    assert.equal(liveRes.syncedAt, '2026-12-29T08:00:00.000Z');
    assert.equal(liveRes.snapshotFreshness, 'fresh');
  });

  it('3. Preserves active snapshot atomically when a subsequent sync fails mid-pagination or returns 0 features', async () => {
    // Seed initial active snapshot
    const initialFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [makeHpozFeature(10, 'Initial Bo-Kaap HPOZ', 18.41, -33.924, 18.417, -33.918)],
          exceededTransferLimit: false,
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const firstRun = await syncHpozPolygons(db, {
      fetchImpl: initialFetch,
      now: () => new Date('2026-12-29T08:00:00.000Z'),
      logger: () => undefined,
    });
    assert.equal(firstRun.success, true);

    // Mid-pagination failure: page 1 succeeds with exceededTransferLimit=true, page 2 fails 503
    let pageCalls = 0;
    const midFailFetch = (async () => {
      pageCalls++;
      if (pageCalls === 1) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [makeHpozFeature(11, 'Partial Page Only', 18.42, -33.92, 18.43, -33.91)],
            exceededTransferLimit: true,
          }),
          { status: 200 },
        );
      }
      return new Response('Service Unavailable', { status: 503 });
    }) as unknown as typeof fetch;

    const failedRun = await syncHpozPolygons(db, {
      fetchImpl: midFailFetch,
      now: () => new Date('2026-12-29T09:00:00.000Z'),
      logger: () => undefined,
    });
    assert.equal(failedRun.success, false);
    assert.equal(failedRun.snapshot.status, 'failed');

    // Active snapshot MUST still be firstRun
    const activeAfterMidFail = db.getActiveSnapshot('hpoz_polygons');
    assert.equal(activeAfterMidFail?.id, firstRun.snapshot.id);
    assert.equal(activeAfterMidFail?.rowCount, 1);

    // Zero-feature sync must also fail and preserve firstRun
    const emptyFetch = (async () =>
      new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [], exceededTransferLimit: false }),
        { status: 200 },
      )) as unknown as typeof fetch;

    const emptyRun = await syncHpozPolygons(db, {
      fetchImpl: emptyFetch,
      now: () => new Date('2026-12-29T10:00:00.000Z'),
      logger: () => undefined,
    });
    assert.equal(emptyRun.success, false);
    assert.equal(db.getActiveSnapshot('hpoz_polygons')?.id, firstRun.snapshot.id);
  });

  it('4. PlanningScreeningService fails closed to review_required on NHRA-HERITAGE-04 for missing coverage, invalid coords, or stale snapshots', async () => {
    const parcel = {
      id: 'wcgp-durbanville',
      erfNumber: '5001',
      center: { lng: 18.648, lat: -33.834 },
      zoning: 'SR1',
      areaSqm: 800,
    } as any;
    const proposal = {
      proposedLandUse: 'Residential Multi-Unit',
      estimatedFloorAreaM2: 300,
      estimatedUnits: 2,
      proposedHeightM: 8,
      parkingBaysProvided: 2,
    };

    // Case A: Empty mirror (UNKNOWN_COVERAGE) -> MUST be review_required, never clear
    const missingAssessment = PlanningScreeningService.evaluateProposal(
      parcel,
      proposal,
      'tenant-a',
      { mirrorBackend: db, now: () => new Date('2026-12-29T10:00:00.000Z') },
    );
    const missingRule = missingAssessment.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
    assert.equal(missingRule?.status, 'review_required');
    assert.equal(missingAssessment.overallStatus, 'review_required');
    assert.equal(missingAssessment.datasetFreshness?.heritage?.freshnessStatus, 'missing');

    // Sync a valid HPOZ snapshot at 2026-12-28T00:00:00Z
    await syncHpozPolygons(db, {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [makeHpozFeature(1, 'Bo-Kaap HPOZ', 18.41, -33.924, 18.417, -33.918)],
            exceededTransferLimit: false,
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
      now: () => new Date('2026-12-28T00:00:00.000Z'),
      logger: () => undefined,
    });

    // Case B: Fresh snapshot (2h old < 24h threshold) -> Durbanville outside mapped extent is clear
    const freshAssessment = PlanningScreeningService.evaluateProposal(
      parcel,
      proposal,
      'tenant-a',
      { mirrorBackend: db, now: () => new Date('2026-12-28T02:00:00.000Z') },
    );
    const freshRule = freshAssessment.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
    assert.equal(freshRule?.status, 'clear');
    assert.equal(freshAssessment.overallStatus, 'clear');
    assert.equal(freshAssessment.datasetFreshness?.heritage?.freshnessStatus, 'fresh');
    assert.equal(freshAssessment.datasetFreshness?.heritage?.syncedAt, '2026-12-28T00:00:00.000Z');

    // Case C: Stale snapshot (48h old > 24h threshold) -> MUST fail closed to review_required
    const staleAssessment = PlanningScreeningService.evaluateProposal(
      parcel,
      proposal,
      'tenant-a',
      { mirrorBackend: db, now: () => new Date('2026-12-30T00:00:01.000Z') },
    );
    const staleRule = staleAssessment.ruleEvaluations.find((r) => r.ruleId === 'NHRA-HERITAGE-04');
    assert.equal(staleRule?.status, 'review_required');
    assert.equal(staleAssessment.overallStatus, 'review_required');
    assert.equal(staleAssessment.datasetFreshness?.heritage?.freshnessStatus, 'stale');

    // Case D: Null Island coordinates -> UNKNOWN_COVERAGE -> review_required
    const nullIslandAssessment = PlanningScreeningService.evaluateProposal(
      { ...parcel, center: { lng: 0, lat: 0 } },
      proposal,
      'tenant-a',
      { mirrorBackend: db, now: () => new Date('2026-12-28T02:00:00.000Z') },
    );
    const nullIslandRule = nullIslandAssessment.ruleEvaluations.find(
      (r) => r.ruleId === 'NHRA-HERITAGE-04',
    );
    assert.equal(nullIslandRule?.status, 'review_required');
  });

  it('5. Persists tenant sectional schemes durably across restarts and resolves GET /api/schemes/by-coordinate via cadastre polygon join with tenant isolation', async () => {
    // Sync cadastre parcel polygon covering Sea Point [18.385..18.388, -33.919..-33.917]
    const cadastreSync = await syncCadastreParcels(db, {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              makeCadastreFeature(
                101,
                SEA_POINT_DEMO_ERF,
                SEA_POINT_SG26_ERF,
                '930',
                'SEA POINT',
                18.385,
                -33.919,
                18.388,
                -33.917,
              ),
            ],
            exceededTransferLimit: false,
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
      now: () => new Date('2026-12-29T08:00:00.000Z'),
      logger: () => undefined,
    });
    assert.equal(cadastreSync.success, true);

    // Persist a Tenant A scheme in the durable database
    db.saveScheme({
      id: 'scheme-tenant-a-1',
      schemeNumber: 'SS 404/2024',
      name: 'ATLANTIC TERRACE',
      parentErfId: SEA_POINT_DEMO_ERF,
      totalSections: 12,
      totalFloorAreaSqm: 1200,
      registrationDate: '2024-03-01',
      status: 'REGISTERED',
      tenantId: 'tenant-alpha',
      createdAt: '2026-12-29T08:00:00.000Z',
      updatedAt: '2026-12-29T08:00:00.000Z',
    });

    // Simulate process restart: reload DB from disk and expose a tenant-isolated repository view
    const reloadedDb = new DurableSpatialMirrorDb({ storagePath: dbPath });
    const reloadedRepo = {
      async getSchemeByParentErf(parentErfId: string, tenantId?: string) {
        const cleanErf = parentErfId.trim().toUpperCase();
        const cleanTenant = (tenantId ?? '').trim();
        if (!cleanErf || !cleanTenant || cleanTenant === 'system') return null;
        return (
          reloadedDb
            .loadAll()
            .schemes.find(
              (s) =>
                s.tenantId === cleanTenant &&
                s.parentErfId.trim().toUpperCase() === cleanErf,
            ) ?? null
        );
      },
    };

    // Tenant A resolves coordinate inside the Sea Point cadastre polygon -> HTTP 200
    let statusA = 0;
    let bodyA: any = null;
    await handleSchemeByCoordinateRequest(
      {
        query: { lng: '18.3866', lat: '-33.918' },
        auth: { identity: { tenantId: 'tenant-alpha', role: 'standard_user' } },
      },
      {
        status: (code) => ({
          json: (b) => {
            statusA = code;
            bodyA = b;
            return b;
          },
        }),
        json: (b) => {
          bodyA = b;
          return b;
        },
      },
      {
        mirrorBackend: reloadedDb,
        repository: reloadedRepo,
        now: () => new Date('2026-12-29T09:00:00.000Z'),
      },
    );

    assert.equal(statusA, 200);
    assert.equal(bodyA?.scheme?.id, 'scheme-tenant-a-1');
    assert.equal(bodyA?.scheme?.tenantId, 'tenant-alpha');
    assert.equal(bodyA?.matchedParcel?.prclKey, SEA_POINT_DEMO_ERF);
    assert.equal(bodyA?.freshness?.cadastreSyncedAt, '2026-12-29T08:00:00.000Z');
    assert.equal(bodyA?.freshness?.freshnessStatus, 'fresh');

    // Tenant B queries the exact same coordinate -> MUST NOT see Tenant A's scheme (HTTP 404)
    let statusB = 0;
    let bodyB: any = null;
    await handleSchemeByCoordinateRequest(
      {
        query: { lng: '18.3866', lat: '-33.918' },
        auth: { identity: { tenantId: 'tenant-beta', role: 'standard_user' } },
      },
      {
        status: (code) => ({
          json: (b) => {
            statusB = code;
            bodyB = b;
            return b;
          },
        }),
        json: (b) => {
          bodyB = b;
          return b;
        },
      },
      {
        mirrorBackend: reloadedDb,
        repository: reloadedRepo,
        now: () => new Date('2026-12-29T09:00:00.000Z'),
      },
    );

    assert.equal(statusB, 404);
    assert.equal(bodyB?.code, 'SCHEME_NOT_FOUND_AT_COORDINATE');

    // Null Island [0, 0] MUST be rejected with HTTP 400 NULL_ISLAND_REJECTED
    let statusNull = 0;
    let bodyNull: any = null;
    await handleSchemeByCoordinateRequest(
      {
        query: { lng: '0', lat: '0' },
        auth: { identity: { tenantId: 'tenant-alpha', role: 'standard_user' } },
      },
      {
        status: (code) => ({
          json: (b) => {
            statusNull = code;
            bodyNull = b;
            return b;
          },
        }),
        json: (b) => {
          bodyNull = b;
          return b;
        },
      },
      { mirrorBackend: reloadedDb, repository: reloadedRepo },
    );

    assert.equal(statusNull, 400);
    assert.equal(bodyNull?.code, 'NULL_ISLAND_REJECTED');
  });

  it('6. Blocks prototype-polluting idempotency keys while persisting valid keys across restarts', () => {
    const scheme = {
      id: 'scheme-proto-guard',
      schemeNumber: 'SS 99/2026',
      name: 'HARBOUR VIEW',
      parentErfId: SEA_POINT_DEMO_ERF,
      totalSections: 1,
      totalFloorAreaSqm: 120,
      registrationDate: '2026-02-01',
      status: 'REGISTERED' as const,
      tenantId: 'tenant-alpha',
      provenance: 'LIVE_INGEST' as const,
      createdAt: '2026-12-29T08:00:00.000Z',
      updatedAt: '2026-12-29T08:00:00.000Z',
    };

    for (const forbidden of ['__proto__', 'constructor', 'prototype']) {
      db.saveScheme(scheme, forbidden);
    }
    db.saveScheme(scheme, 'valid-idem-key-1');

    const loaded = db.loadAll();
    assert.equal(Object.prototype.hasOwnProperty.call(loaded.idempotencyKeys, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(loaded.idempotencyKeys, 'constructor'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(loaded.idempotencyKeys, 'prototype'), false);
    assert.equal(loaded.idempotencyKeys['valid-idem-key-1'], 'scheme-proto-guard');

    // Reload from disk to verify persistence and hydration filter
    const reloaded = new DurableSpatialMirrorDb({ storagePath: dbPath });
    const reloadedAll = reloaded.loadAll();
    assert.equal(
      Object.prototype.hasOwnProperty.call(reloadedAll.idempotencyKeys, 'constructor'),
      false,
    );
    assert.equal(reloadedAll.idempotencyKeys['valid-idem-key-1'], 'scheme-proto-guard');
  });
});
