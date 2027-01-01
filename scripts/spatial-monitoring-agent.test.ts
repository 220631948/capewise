/**
 * ============================================================
 * FILE: scripts/spatial-monitoring-agent.test.ts
 * PURPOSE:
 *   Unit tests for the scheduled Cloud Function spatial monitoring agent
 *   (`functions/src/spatialMonitoringAgent.ts` and `spatialMonitoringGeometry.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify `scheduledSpatialMonitoringAgent` is exported from `functions/src/index.ts`
 *   - Verify EPSG:4326 AOI validation rejects invalid and Null-Island [0, 0] coordinates
 *     before any upstream FeatureServer request
 *   - Verify outbound host allowlist and CoCT FeatureServer query guardrails
 *     (`inSR=4326`, `outSR=4326`, `resultRecordCount <= 200`, no valuation columns on Property)
 *   - Verify detection of Building Plan Approvals, HPOZ gazette changes, Property/Zoning
 *     changes, and tenant-scoped Firestore `erfs` valuation changes
 *   - Verify zero duplicate `match_logs` across repeated runs with unchanged payloads
 *   - Verify paused watchlists skip polling and upstream outages preserve prior baselines
 *   - Verify strict multi-tenant isolation via `/users/{ownerUid}.tenantId`
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite protecting autonomous spatial monitoring agents.
 *
 * KEY ELEMENTS:
 *   - In-memory `SpatialMonitoringDbAdapter` mock with snapshot & match_logs persistence
 *   - Mock CoCT FeatureServer `fetchImpl` capturing query parameters and payloads
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../functions/src/spatialMonitoringAgent.js
 *   - ../functions/src/spatialMonitoringGeometry.js
 *   - ../functions/src/index.js
 *
 * DATA FLOW:
 *   Input: Mock watchlists, users, erfs, snapshots, and CoCT FeatureServer responses
 *   Output: Verified MonitoringRunSummary, persisted snapshots, and match_logs entries
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated Building_Plan_Approvals fixtures to realistic geometryless
 *     ArcGIS Table rows and added tests for two-stage cadastre spatial join,
 *     sanitized ERF batching, mixed-suburb/distinct-AOI filtering, parcel reuse,
 *     bounded resultOffset pagination with truncation metadata, fail-closed
 *     geometry checks, and citymaps/esapqa HPOZ failover.
 *   - 2026-12-30: Added tests for watchlist_monitor_state sync, paginated dispatcher,
 *     parallel Cloud Tasks worker, deterministic match_logs IDs + legacy rollout
 *     dedup, (tenantId, spatialBuckets) erfs queries + cached fallback, and backfill.
 *   - 2026-12-30: Added tests for commit-before-snapshot ordering, deterministic
 *     `match_logs` IDs and cross-engine parity, catch-block `saveSnapshot` failure
 *     isolation, and snapshot record/size bounding with stale key pruning.
 *   - 2026-12-30: Added regression and benchmark tests for deferred match_logs hash reads,
 *     run-scoped owner/erf caching, parallel register polling, and Firestore .select() projections.
 *   - 2026-12-29: Initial test suite for scheduled spatial monitoring agents.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as functionsIndex from '../functions/src/index.js';
import {
  BUILDING_PLANS_ORDER_BY_FIELDS,
  COCT_MONITORING_ENDPOINTS,
  ERF_VALUATION_SELECT_FIELDS,
  WATCHLIST_MONITORING_SELECT_FIELDS,
  assertAllowedOutboundHost,
  buildDeterministicMatchLogId,
  buildMatchLogDocId,
  buildSnapshotId,
  compactAndBoundSnapshotRecords,
  createSpatialMonitoringFirestoreAdapter,
  dispatchDueWatchlists,
  evaluateWatchlistMonitoring,
  handleWatchlistWritten,
  MAX_BUILDING_PLAN_ERF_BATCH_SIZE,
  MAX_SNAPSHOT_BYTES,
  MAX_SNAPSHOT_RECORDS,
  normalizeErfNumber,
  normalizeSuburbLabel,
  pollBuildingPlans,
  pollCoctPropertyAndZoning,
  pollHpozRegister,
  runScheduledSpatialMonitoring,
  runWatchlistMonitoringWorker,
  type MonitorSnapshotDoc,
  type NormalizedRegisterRecord,
  type SpatialMonitoringDbAdapter,
  type WatchlistMonitorStateDoc,
  type WatchlistTaskPayload,
} from '../functions/src/spatialMonitoringAgent.js';
import {
  buildDeterministicMatchLogId as buildExpressDeterministicMatchLogId,
} from '../src/server/services/watchlistMonitorService.ts';
import {
  aoiToSpatialBuckets,
  geometryIntersectsAoi,
  validateSpatialAoi,
  type SpatialAoi,
} from '../functions/src/spatialMonitoringGeometry.js';
import { computeDocumentSpatialBuckets } from '../src/server/tiles/spatialBuckets.js';
import {
  backfillWatchlistMonitorState,
  type WatchlistStateBackfillFirestoreLike,
} from './backfill-watchlist-monitor-state.js';

const CAMPS_BAY_POLYGON_AOI: SpatialAoi = {
  type: 'polygon',
  rings: [
    [
      [18.37, -33.945],
      [18.39, -33.945],
      [18.39, -33.96],
      [18.37, -33.96],
      [18.37, -33.945],
    ],
  ],
};

const CAMPS_BAY_RADIUS_AOI: SpatialAoi = {
  type: 'radius',
  center: [18.378, -33.952],
  radiusMeters: 800,
};

function createInMemoryAdapter(options: {
  watchlists: Array<{ id: string; data: Record<string, unknown> }>;
  users: Record<string, { tenantId?: string }>;
  erfs?: Array<{ id: string; data: Record<string, unknown> }>;
  snapshots?: Record<string, MonitorSnapshotDoc>;
  existingMatchLogs?: Array<Record<string, unknown>>;
}) {
  const snapshots = new Map<string, MonitorSnapshotDoc>(
    Object.entries(options.snapshots ?? {})
  );
  const matchLogs: Array<Record<string, unknown>> = [...(options.existingMatchLogs ?? [])];
  const callCounts = {
    getWatchlists: 0,
    getUserDoc: 0,
    getSnapshot: 0,
    saveSnapshot: 0,
    getErfsForTenant: 0,
    getExistingChangeHashes: 0,
    commitMatchLogs: 0,
    erfDocsRead: 0,
    matchLogDocsRead: 0,
  };

  const adapter: SpatialMonitoringDbAdapter = {
    getWatchlists: async () => {
      callCounts.getWatchlists += 1;
      return options.watchlists.map((w) => ({
        id: w.id,
        data: () => w.data,
      }));
    },
    getUserDoc: async (uid: string) => {
      callCounts.getUserDoc += 1;
      const user = options.users[uid];
      return {
        exists: Boolean(user),
        data: () => user,
      };
    },
    getSnapshot: async (snapshotId: string) => {
      callCounts.getSnapshot += 1;
      return snapshots.get(snapshotId) ?? null;
    },
    saveSnapshot: async (snapshotId: string, snapshot: MonitorSnapshotDoc) => {
      callCounts.saveSnapshot += 1;
      snapshots.set(snapshotId, snapshot);
    },
    getErfsForTenant: async (tenantId: string | null) => {
      callCounts.getErfsForTenant += 1;
      const allErfs = options.erfs ?? [];
      const matched = allErfs
        .filter((e) => {
          const erfTenant = typeof e.data.tenantId === 'string' ? e.data.tenantId.trim() : '';
          if (tenantId) {
            return erfTenant === tenantId;
          }
          return erfTenant === '';
        })
        .map((e) => ({ id: e.id, data: () => e.data }));
      callCounts.erfDocsRead += matched.length;
      return matched;
    },
    getExistingChangeHashes: async (watchlistId: string) => {
      callCounts.getExistingChangeHashes += 1;
      const hashes = new Set<string>();
      for (const log of matchLogs) {
        if (log.watchlistId === watchlistId) {
          callCounts.matchLogDocsRead += 1;
          if (typeof log.changeHash === 'string') {
            hashes.add(log.changeHash);
          }
        }
      }
      return hashes;
    },
    commitMatchLogs: async (entries: Array<Record<string, unknown>>) => {
      callCounts.commitMatchLogs += 1;
      matchLogs.push(...entries);
    },
  };

  return { adapter, snapshots, matchLogs, callCounts };
}

test('functions/src/index.ts exports scheduledSpatialMonitoringAgent alongside existing functions', () => {
  assert.ok(functionsIndex.scheduledSpatialMonitoringAgent, 'scheduledSpatialMonitoringAgent must be exported');
  assert.ok(functionsIndex.onPropertyCreated, 'onPropertyCreated must remain exported');
  assert.ok(functionsIndex.onPropertyUpdated, 'onPropertyUpdated must remain exported');
  assert.ok(functionsIndex.gisAgent, 'gisAgent must remain exported');
  assert.ok(functionsIndex.validateInviteCode, 'validateInviteCode must remain exported');
});

test('validateSpatialAoi rejects Null Island [0, 0], out-of-bounds, and non-finite coordinates', () => {
  assert.equal(
    validateSpatialAoi({ type: 'radius', center: [0, 0], radiusMeters: 500 }).valid,
    false
  );
  assert.equal(
    validateSpatialAoi({ type: 'radius', center: [18.4, -95], radiusMeters: 500 }).valid,
    false
  );
  assert.equal(
    validateSpatialAoi({ type: 'radius', center: [Number.NaN, -33.9], radiusMeters: 500 }).valid,
    false
  );
  assert.equal(
    validateSpatialAoi({
      type: 'polygon',
      rings: [
        [
          [0, 0],
          [18.38, -33.95],
          [18.39, -33.96],
        ],
      ],
    }).valid,
    false
  );
  assert.equal(validateSpatialAoi(CAMPS_BAY_POLYGON_AOI).valid, true);
  assert.equal(validateSpatialAoi(CAMPS_BAY_RADIUS_AOI).valid, true);
});

test('assertAllowedOutboundHost allows only verified CoCT HTTPS hosts', () => {
  assert.doesNotThrow(() =>
    assertAllowedOutboundHost(
      'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query'
    )
  );
  assert.doesNotThrow(() =>
    assertAllowedOutboundHost(
      'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query'
    )
  );
  assert.doesNotThrow(() =>
    assertAllowedOutboundHost(
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3/query'
    )
  );
  assert.throws(() => assertAllowedOutboundHost('https://evil.example.com/query'));
  assert.throws(() => assertAllowedOutboundHost('http://services6.arcgis.com/query'));
});

test('invalid or Null-Island AOI is rejected before any upstream FeatureServer request', async () => {
  let fetchCalls = 0;
  const { adapter, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-null-island',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans'],
          spatialAoi: { type: 'radius', center: [0, 0], radiusMeters: 500 },
        },
      },
    ],
    users: { 'user-1': { tenantId: 'tenant-a' } },
  });

  const summary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl: (async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch,
  });

  assert.equal(fetchCalls, 0, 'Must never call upstream FeatureServer for invalid AOI');
  assert.equal(summary.invalidAoiWatchlists, 1);
  assert.equal(summary.alertsWritten, 0);
  assert.equal(matchLogs.length, 0);
});

test('detects new CoCT Building Plan Approval, HPOZ change, zoning change, and emits zero duplicates on repeat run', async () => {
  const requestedUrls: string[] = [];
  let hpozStatus = 'Proposed';
  let zoningCode = 'SR1';

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    requestedUrls.push(urlStr);

    if (urlStr.includes('Building_Plan_Approvals')) {
      const parsed = new URL(urlStr);
      assert.equal(parsed.searchParams.get('returnGeometry'), 'false');
      assert.equal(parsed.searchParams.get('orderByFields'), BUILDING_PLANS_ORDER_BY_FIELDS);
      assert.equal(parsed.searchParams.get('geometry'), null);
      assert.equal(parsed.searchParams.get('geometryType'), null);
      assert.equal(parsed.searchParams.get('where'), 'ERF_Number IN (1234)');
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                Case_ID: 'BP-2026-001',
                ERF_Number: 1234,
                Suburb: 'CAMPS BAY',
                Case_Type: 'Additions',
                Type_of_Work_Description: 'Second dwelling',
                Approval_Date: '2026-12-20',
              },
            },
            {
              attributes: {
                Case_ID: 'BP-OUT-OF-SUBURB',
                ERF_Number: 1234,
                Suburb: 'NYANGA (CAPE)',
                Case_Type: 'New Building',
                Type_of_Work_Description: 'Same ERF in different suburb must be rejected',
                Approval_Date: '2026-12-21',
              },
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (urlStr.includes('ODP_SPLIT_3')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                OBJECTID: 42,
                CNSR_AREA: 'Camps Bay Heritage Overlay',
                GZT_NMBR: 'GZ-2026-88',
                STTS: hpozStatus,
                GRD: 'IIIA',
              },
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.375, -33.95],
                    [18.382, -33.95],
                    [18.382, -33.955],
                    [18.375, -33.955],
                    [18.375, -33.95],
                  ],
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (urlStr.includes('/Property/FeatureServer/0')) {
      const parsed = new URL(urlStr);
      assert.equal(parsed.searchParams.get('inSR'), '4326');
      assert.equal(parsed.searchParams.get('outSR'), '4326');
      assert.ok(Number(parsed.searchParams.get('resultRecordCount')) <= 200);
      assert.ok(!parsed.searchParams.get('outFields')?.includes('VALUATION'));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                SL_LAND_PRCL_KEY: 'KEY-99',
                PRTY_NMBR: '1234',
                OFC_SBRB_NAME: 'CAMPS BAY',
                ZONING: zoningCode,
                LU_LGL_STS_DSCR: 'Registered',
              },
              geometry: {
                type: 'Point',
                coordinates: [18.378, -33.952],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (urlStr.includes('/Zoning/FeatureServer/0')) {
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
      });
    }

    throw new Error(`Unexpected URL: ${urlStr}`);
  }) as typeof fetch;

  const { adapter, snapshots, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-corridor',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans', 'hpoz_gazette', 'coct_property_zoning'],
          spatialAoi: CAMPS_BAY_POLYGON_AOI,
        },
      },
    ],
    users: { 'user-1': { tenantId: 'tenant-alpha' } },
  });

  // Run 1: initial detection writes 3 alerts (1 per register)
  const day1 = new Date('2026-12-28T06:00:00.000Z');
  const run1 = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl,
    now: () => day1,
  });

  assert.equal(run1.evaluatedWatchlists, 1);
  assert.equal(run1.alertsWritten, 3);
  assert.equal(matchLogs.length, 3);
  for (const log of matchLogs) {
    assert.equal(log.read, false);
    assert.equal(log.ownerUid, 'user-1');
    assert.equal(log.tenantId, 'tenant-alpha');
    assert.ok(typeof log.sourceRegister === 'string' && log.sourceRegister.length > 0);
    assert.ok(typeof log.changeSummary === 'string' && log.changeSummary.length > 0);
    assert.ok(typeof log.changeHash === 'string' && log.changeHash.length > 0);
    assert.equal(log.retrievedAt, day1.toISOString());
  }

  // Run 2 (next day, unchanged payloads): zero duplicate match_logs
  const day2 = new Date('2026-12-29T07:00:00.000Z');
  const run2 = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl,
    now: () => day2,
  });
  assert.equal(run2.alertsWritten, 0, 'Unchanged upstream payloads must emit zero duplicates');
  assert.equal(matchLogs.length, 3);

  // Run 3 (day 3, HPOZ status & zoning code change): writes 2 new change-diff alerts
  hpozStatus = 'Gazetted';
  zoningCode = 'GR4';
  const day3 = new Date('2026-12-30T08:00:00.000Z');
  const run3 = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl,
    now: () => day3,
  });
  assert.equal(run3.alertsWritten, 2);
  assert.equal(matchLogs.length, 5);
  const hpozAlert = matchLogs.find(
    (l) => l.sourceRegister === 'hpoz_gazette' && String(l.changeSummary).includes('Proposed -> Gazetted')
  );
  const zoningAlert = matchLogs.find(
    (l) => l.sourceRegister === 'coct_property_zoning' && String(l.changeSummary).includes('SR1 -> GR4')
  );
  assert.ok(hpozAlert, 'Expected HPOZ status diff alert');
  assert.ok(zoningAlert, 'Expected zoning code diff alert');
  assert.equal(snapshots.get(buildSnapshotId('wl-corridor', 'hpoz_gazette'))?.status, 'ok');
  assert.ok(requestedUrls.length > 0);
});

test('detects tenant-scoped Firestore erfs valuation changes inside AOI with zero cross-tenant alerts', async () => {
  const erfs = [
    {
      id: 'erf-tenant-a-inside',
      data: {
        tenantId: 'tenant-a',
        erfNumber: '2001',
        allotmentArea: 'CAMPS BAY',
        askingPrice: 8500000,
        lastValuation: 7200000,
        landValue: 4100000,
        location: [18.378, -33.952],
      },
    },
    {
      id: 'erf-tenant-b-inside',
      data: {
        tenantId: 'tenant-b',
        erfNumber: '9999',
        allotmentArea: 'CAMPS BAY',
        askingPrice: 12000000,
        location: [18.378, -33.952],
      },
    },
    {
      id: 'erf-tenant-a-outside',
      data: {
        tenantId: 'tenant-a',
        erfNumber: '3003',
        allotmentArea: 'STELLENBOSCH',
        askingPrice: 5000000,
        location: [18.86, -33.93],
      },
    },
  ];

  const { adapter, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-val',
        data: {
          ownerUid: 'owner-a',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['erf_valuations'],
          spatialAoi: CAMPS_BAY_RADIUS_AOI,
        },
      },
    ],
    users: {
      'owner-a': { tenantId: 'tenant-a' },
      'owner-b': { tenantId: 'tenant-b' },
    },
    erfs,
  });

  const day1 = new Date('2026-12-28T06:00:00.000Z');
  const run1 = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    now: () => day1,
  });

  assert.equal(run1.alertsWritten, 1);
  assert.equal(matchLogs.length, 1);
  assert.equal(matchLogs[0].erfNumber, '2001');
  assert.equal(matchLogs[0].sourceRegister, 'erf_valuations');
  assert.equal(matchLogs[0].tenantId, 'tenant-a');

  // Update valuation for tenant-a's erf and re-run next day
  erfs[0].data.lastValuation = 7950000;
  const day2 = new Date('2026-12-29T07:00:00.000Z');
  const run2 = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    now: () => day2,
  });

  assert.equal(run2.alertsWritten, 1);
  assert.equal(matchLogs.length, 2);
  assert.ok(
    String(matchLogs[1].changeSummary).includes('lastValuation: 7200000 -> 7950000'),
    `Expected valuation diff summary, got: ${String(matchLogs[1].changeSummary)}`
  );
  assert.ok(
    matchLogs.every((l) => l.erfNumber !== '9999'),
    'Zero cross-tenant erfs alerts may ever be emitted'
  );
});

test('paused watchlists skip external polling and upstream outages preserve prior baseline snapshot', async () => {
  let fetchCalls = 0;
  const priorBaseline: MonitorSnapshotDoc = {
    watchlistId: 'wl-active',
    ownerUid: 'user-1',
    tenantId: 'tenant-a',
    register: 'building_plans',
    records: {
      'bp:existing': {
        recordKey: 'bp:existing',
        erfNumber: '1234',
        allotmentArea: 'CAMPS BAY',
        fields: { caseId: 'existing', approvalDate: '2026-01-10' },
      },
    },
    lastRunAt: '2026-12-27T06:00:00.000Z',
    lastSuccessAt: '2026-12-27T06:00:00.000Z',
    lastError: null,
    status: 'ok',
  };

  const snapId = buildSnapshotId('wl-active', 'building_plans');
  const { adapter, snapshots, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-paused',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'paused',
          monitoredRegisters: ['building_plans'],
          spatialAoi: CAMPS_BAY_RADIUS_AOI,
        },
      },
      {
        id: 'wl-active',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans'],
          spatialAoi: CAMPS_BAY_RADIUS_AOI,
        },
      },
    ],
    users: { 'user-1': { tenantId: 'tenant-a' } },
    snapshots: { [snapId]: priorBaseline },
  });

  const summary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    now: () => new Date('2026-12-29T06:00:00.000Z'),
    fetchImpl: (async () => {
      fetchCalls += 1;
      return new Response('Gateway Timeout', { status: 504 });
    }) as typeof fetch,
  });

  assert.equal(summary.skippedWatchlists, 1, 'Paused watchlist must be skipped');
  assert.equal(summary.evaluatedWatchlists, 1);
  assert.equal(fetchCalls, 1, 'Only active watchlist should poll upstream');
  assert.equal(summary.upstreamErrors, 1);
  assert.equal(summary.alertsWritten, 0, 'Upstream failure must emit zero false alerts');
  assert.equal(matchLogs.length, 0);

  const saved = snapshots.get(snapId);
  assert.equal(saved?.status, 'error');
  assert.ok(saved?.lastError?.includes('504'));
  assert.deepEqual(
    saved?.records,
    priorBaseline.records,
    'Prior baseline records must be preserved untouched on upstream outage'
  );
  assert.equal(saved?.lastSuccessAt, priorBaseline.lastSuccessAt);
});

test('Firestore adapter paginates watchlists & erfs with cursor limits and never queries .where(tenantId) on watchlists', async () => {
  let queriedWatchlistsWithWhere = false;
  const watchlistLimits: number[] = [];
  const erfLimits: number[] = [];

  const mockWatchlists = [
    { id: 'wl-1', exists: true, data: () => ({ ownerUid: 'u1' }) },
    { id: 'wl-2', exists: true, data: () => ({ ownerUid: 'u1' }) },
    { id: 'wl-3', exists: true, data: () => ({ ownerUid: 'u1' }) },
  ];
  const mockErfs = [
    { id: 'erf-1', exists: true, data: () => ({ tenantId: 'tenant-a' }) },
    { id: 'erf-2', exists: true, data: () => ({ tenantId: 'tenant-a' }) },
    { id: 'erf-3', exists: true, data: () => ({ tenantId: 'tenant-a' }) },
  ];

  function makePaginatedCollection(
    docs: Array<{ id: string; exists: boolean; data: () => Record<string, unknown> }>,
    limitSink: number[],
    disallowWhere: boolean
  ) {
    return {
      doc(id: string) {
        return {
          async get() {
            return docs.find((d) => d.id === id) ?? { id, exists: false, data: () => undefined };
          },
        };
      },
      where() {
        if (disallowWhere) {
          queriedWatchlistsWithWhere = true;
          throw new Error('Must never query watchlists with where(tenantId)');
        }
        return this;
      },
      orderBy(field: string) {
        assert.equal(field, '__name__');
        let startAfterId: string | null = null;
        let limitCount: number | null = null;
        const queryObj = {
          limit(n: number) {
            limitCount = n;
            limitSink.push(n);
            return queryObj;
          },
          startAfter(cursorDoc: { id: string }) {
            startAfterId = cursorDoc.id;
            return queryObj;
          },
          async get() {
            assert.ok(limitCount !== null && limitCount > 0, 'Must never issue unbounded .get()');
            let startIdx = 0;
            if (startAfterId) {
              const idx = docs.findIndex((d) => d.id === startAfterId);
              startIdx = idx >= 0 ? idx + 1 : 0;
            }
            return { docs: docs.slice(startIdx, startIdx + limitCount) };
          },
        };
        return queryObj;
      },
      async get() {
        throw new Error('Must never call unbounded collection.get()');
      },
    };
  }

  const mockDb: any = {
    collection(name: string) {
      if (name === 'watchlists') {
        return makePaginatedCollection(mockWatchlists, watchlistLimits, true);
      }
      if (name === 'erfs') {
        return makePaginatedCollection(mockErfs, erfLimits, false);
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  const adapter = createSpatialMonitoringFirestoreAdapter(mockDb);

  // Paginate watchlists with page size 2
  const wlPage1 = await adapter.listWatchlistsPage!(2);
  assert.deepEqual(wlPage1.docs.map((d) => d.id), ['wl-1', 'wl-2']);
  assert.equal(wlPage1.nextCursor, 'wl-2');
  const wlPage2 = await adapter.listWatchlistsPage!(2, wlPage1.nextCursor!);
  assert.deepEqual(wlPage2.docs.map((d) => d.id), ['wl-3']);
  assert.equal(wlPage2.nextCursor, null);
  assert.equal(queriedWatchlistsWithWhere, false);
  assert.deepEqual(watchlistLimits, [3, 3]);

  // Paginate erfs with page size 2
  const erfPage1 = await adapter.listErfsForTenantPage!('tenant-a', 2);
  assert.deepEqual(erfPage1.docs.map((d) => d.id), ['erf-1', 'erf-2']);
  assert.equal(erfPage1.nextCursor, 'erf-2');
  const erfPage2 = await adapter.listErfsForTenantPage!('tenant-a', 2, erfPage1.nextCursor!);
  assert.deepEqual(erfPage2.docs.map((d) => d.id), ['erf-3']);
  assert.equal(erfPage2.nextCursor, null);
  assert.deepEqual(erfLimits, [3, 3]);
});

test('runScheduledSpatialMonitoring executes legacy filters.bbox watchlists with canonical 64-char SHA-256 hashes and paginates batches', async () => {
  const snapshots = new Map<string, MonitorSnapshotDoc>();
  const matchLogs: Array<Record<string, unknown>> = [];
  const wlPagesRequested: Array<{ limit: number; cursor?: string }> = [];
  const erfPagesRequested: Array<{ limit: number; cursor?: string }> = [];

  const watchlists = [
    {
      id: 'wl-legacy-bbox',
      data: {
        ownerUid: 'user-1',
        alertsEnabled: true,
        filters: {
          bbox: [18.36, -33.97, 18.40, -33.93],
          externalRegisters: ['building_plans', 'zoning'],
        },
      },
    },
    {
      id: 'wl-erf-paged',
      data: {
        ownerUid: 'user-1',
        alertsEnabled: true,
        monitoringCadence: 'daily',
        monitoredRegisters: ['erf_valuations'],
        spatialAoi: { type: 'bbox', bbox: [18.36, -33.97, 18.40, -33.93] },
      },
    },
  ];
  const erfs = [
    {
      id: 'erf-a',
      data: { tenantId: 'tenant-a', erfNumber: '101', allotmentArea: 'CAMPS BAY', askingPrice: 4000000, location: [18.38, -33.95] },
    },
    {
      id: 'erf-b',
      data: { tenantId: 'tenant-a', erfNumber: '102', allotmentArea: 'CAMPS BAY', askingPrice: 5000000, location: [18.38, -33.95] },
    },
  ];

  const adapter: SpatialMonitoringDbAdapter = {
    listWatchlistsPage: async (limit, cursor) => {
      wlPagesRequested.push({ limit, cursor });
      const startIdx = cursor ? watchlists.findIndex((w) => w.id === cursor) + 1 : 0;
      const page = watchlists.slice(startIdx, startIdx + limit);
      const hasMore = startIdx + limit < watchlists.length;
      return {
        docs: page.map((w) => ({ id: w.id, data: () => w.data })),
        nextCursor: hasMore && page.length > 0 ? page[page.length - 1].id : null,
      };
    },
    getUserDoc: async () => ({ exists: true, data: () => ({ tenantId: 'tenant-a' }) }),
    getSnapshot: async (id) => snapshots.get(id) ?? null,
    saveSnapshot: async (id, snap) => {
      snapshots.set(id, snap);
    },
    listErfsForTenantPage: async (_tenantId, limit, cursor) => {
      erfPagesRequested.push({ limit, cursor });
      const startIdx = cursor ? erfs.findIndex((e) => e.id === cursor) + 1 : 0;
      const page = erfs.slice(startIdx, startIdx + limit);
      const hasMore = startIdx + limit < erfs.length;
      return {
        docs: page.map((e) => ({ id: e.id, data: () => e.data })),
        nextCursor: hasMore && page.length > 0 ? page[page.length - 1].id : null,
      };
    },
    getExistingChangeHashes: async (wlId) =>
      new Set(matchLogs.filter((l) => l.watchlistId === wlId).map((l) => String(l.changeHash))),
    commitMatchLogs: async (entries) => {
      matchLogs.push(...entries);
    },
  };

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    if (urlStr.includes('Building_Plan_Approvals')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: { Case_ID: 'BP-LEGACY-1', ERF_Number: 444, Suburb: 'CAMPS BAY' },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('/Property/FeatureServer/0')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { SL_LAND_PRCL_KEY: 'P-444', PRTY_NMBR: '444', OFC_SBRB_NAME: 'CAMPS BAY', ZONING: 'SR1' },
              geometry: { type: 'Point', coordinates: [18.38, -33.95] },
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
  }) as typeof fetch;

  const summary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl,
    watchlistPageSize: 1,
    erfPageSize: 1,
    now: () => new Date('2026-12-30T06:00:00.000Z'),
  });

  assert.equal(summary.evaluatedWatchlists, 2);
  assert.equal(summary.alertsWritten, 4); // 1 bp + 1 coct_property_zoning + 2 erfs
  assert.equal(wlPagesRequested.length, 2, 'Watchlists must be fetched in 2 cursor pages of size 1');
  assert.equal(erfPagesRequested.length, 2, 'ERFs must be fetched in 2 cursor pages of size 1');
  assert.ok(matchLogs.some((l) => l.watchlistId === 'wl-legacy-bbox' && l.sourceRegister === 'coct_property_zoning'));
  for (const log of matchLogs) {
    assert.match(String(log.changeHash), /^[a-f0-9]{64}$/, 'All changeHash values must be 64-char SHA-256 hex');
  }
});

test('geometryIntersectsAoi handles polygon and radius intersection accurately in EPSG:4326', () => {
  assert.equal(
    geometryIntersectsAoi(
      { type: 'Point', coordinates: [18.378, -33.952] },
      CAMPS_BAY_POLYGON_AOI
    ),
    true
  );
  assert.equal(
    geometryIntersectsAoi(
      { type: 'Point', coordinates: [18.5, -34.1] },
      CAMPS_BAY_POLYGON_AOI
    ),
    false
  );
  assert.equal(
    geometryIntersectsAoi(
      { type: 'Point', coordinates: [0, 0] },
      CAMPS_BAY_RADIUS_AOI
    ),
    false
  );
});

test('functions/src/index.ts exports processSpatialMonitoringWatchlist and syncWatchlistMonitorState', () => {
  assert.ok(
    functionsIndex.processSpatialMonitoringWatchlist,
    'processSpatialMonitoringWatchlist must be exported'
  );
  assert.ok(
    functionsIndex.syncWatchlistMonitorState,
    'syncWatchlistMonitorState must be exported'
  );
});

test('handleWatchlistWritten synchronizes watchlist_monitor_state on create, update, pause, and delete', async () => {
  const states = new Map<string, WatchlistMonitorStateDoc>();
  let saveCalls = 0;
  let deleteCalls = 0;

  const adapter: SpatialMonitoringDbAdapter = {
    ...createInMemoryAdapter({ watchlists: [], users: {} }).adapter,
    getMonitorState: async (id) => states.get(id) ?? null,
    saveMonitorState: async (id, state) => {
      saveCalls += 1;
      states.set(id, state);
    },
    deleteMonitorState: async (id) => {
      deleteCalls += 1;
      states.delete(id);
    },
  };

  const t0 = new Date('2026-12-30T06:00:00.000Z');
  const activeDoc = {
    ownerUid: 'user-1',
    name: 'Camps Bay Watch',
    alertsEnabled: true,
    monitoringCadence: 'daily',
    monitoredRegisters: ['building_plans'],
    spatialAoi: CAMPS_BAY_RADIUS_AOI,
  };

  // Create active watchlist -> active: true, nextDueAt: t0
  const created = await handleWatchlistWritten('wl-sync', null, activeDoc, {
    dbAdapter: adapter,
    now: () => t0,
  });
  assert.equal(created?.active, true);
  assert.equal(created?.cadence, 'daily');
  assert.equal(created?.nextDueAt, t0.toISOString());
  assert.equal(saveCalls, 1);

  // Advance state as if worker ran successfully
  const t1 = new Date('2026-12-30T06:05:00.000Z');
  const tomorrow = new Date('2026-12-31T06:05:00.000Z').toISOString();
  states.set('wl-sync', {
    ...created!,
    lastSuccessAt: t1.toISOString(),
    nextDueAt: tomorrow,
  });

  // Metadata-only update (name change) -> preserves nextDueAt and avoids redundant write
  const renamed = { ...activeDoc, name: 'Camps Bay Watch Renamed' };
  const afterRename = await handleWatchlistWritten('wl-sync', activeDoc, renamed, {
    dbAdapter: adapter,
    now: () => new Date('2026-12-30T07:00:00.000Z'),
  });
  assert.equal(afterRename?.nextDueAt, tomorrow);
  assert.equal(saveCalls, 1, 'Metadata-only update should not write redundant state');

  // Cadence change daily -> weekly recomputes nextDueAt from lastSuccessAt + 7d
  const weeklyDoc = { ...renamed, monitoringCadence: 'weekly' };
  const afterCadence = await handleWatchlistWritten('wl-sync', renamed, weeklyDoc, {
    dbAdapter: adapter,
    now: () => new Date('2026-12-30T08:00:00.000Z'),
  });
  assert.equal(afterCadence?.cadence, 'weekly');
  assert.equal(afterCadence?.nextDueAt, new Date('2027-01-06T06:05:00.000Z').toISOString());
  assert.equal(saveCalls, 2);

  // Pause -> active: false, nextDueAt: null
  const pausedDoc = { ...weeklyDoc, monitoringCadence: 'paused' };
  const afterPause = await handleWatchlistWritten('wl-sync', weeklyDoc, pausedDoc, {
    dbAdapter: adapter,
    now: () => new Date('2026-12-30T09:00:00.000Z'),
  });
  assert.equal(afterPause?.active, false);
  assert.equal(afterPause?.nextDueAt, null);
  assert.equal(saveCalls, 3);

  // Delete -> removes watchlist_monitor_state/{watchlistId}
  const afterDelete = await handleWatchlistWritten('wl-sync', pausedDoc, null, {
    dbAdapter: adapter,
    now: () => new Date('2026-12-30T10:00:00.000Z'),
  });
  assert.equal(afterDelete, null);
  assert.equal(deleteCalls, 1);
  assert.equal(states.has('wl-sync'), false);
});

test('dispatchDueWatchlists executes 0 watchlists/match_logs/erfs reads on a non-due tick and paginates 105 due watchlists', async () => {
  let watchlistReads = 0;
  let matchLogReads = 0;
  let erfReads = 0;
  let stateQueries = 0;

  const stateStore: WatchlistMonitorStateDoc[] = Array.from({ length: 105 }, (_, i) => ({
    watchlistId: `wl-${String(i).padStart(3, '0')}`,
    ownerUid: `user-${i % 10}`,
    active: true,
    cadence: 'daily',
    nextDueAt: `2026-12-30T06:00:${String(i % 60).padStart(2, '0')}.000Z`,
    updatedAt: '2026-12-29T06:00:00.000Z',
  }));

  const adapter: SpatialMonitoringDbAdapter = {
    getWatchlists: async () => {
      watchlistReads += 1;
      return [];
    },
    getUserDoc: async () => ({ exists: false, data: () => undefined }),
    getSnapshot: async () => null,
    saveSnapshot: async () => {},
    getErfsForTenant: async () => {
      erfReads += 1;
      return [];
    },
    getExistingChangeHashes: async () => {
      matchLogReads += 1;
      return new Set();
    },
    commitMatchLogs: async () => {},
    getDueMonitorStatesPage: async (nowIso, pageSize, cursor) => {
      stateQueries += 1;
      const due = stateStore
        .filter((s) => s.active && s.nextDueAt !== null && s.nextDueAt <= nowIso)
        .sort((a, b) => (a.nextDueAt! < b.nextDueAt! ? -1 : a.watchlistId.localeCompare(b.watchlistId)));
      const startIndex = typeof cursor === 'number' ? cursor : 0;
      const slice = due.slice(startIndex, startIndex + pageSize);
      const nextCursor = startIndex + slice.length < due.length ? startIndex + slice.length : null;
      return {
        docs: slice.map((s) => ({ id: s.watchlistId, data: s })),
        nextCursor,
      };
    },
  };

  // Non-due tick: before any nextDueAt
  const nonDueTasks: WatchlistTaskPayload[] = [];
  const nonDueSummary = await dispatchDueWatchlists({
    dbAdapter: adapter,
    now: () => new Date('2026-12-30T05:00:00.000Z'),
    pageSize: 40,
    enqueueWatchlistTask: async (payload) => {
      nonDueTasks.push(payload);
    },
  });

  assert.equal(nonDueSummary.pagesRead, 1);
  assert.equal(nonDueSummary.dueWatchlists, 0);
  assert.equal(nonDueSummary.tasksEnqueued, 0);
  assert.equal(nonDueTasks.length, 0);
  assert.equal(stateQueries, 1);
  assert.equal(watchlistReads, 0, 'Non-due tick must execute 0 watchlists scans');
  assert.equal(matchLogReads, 0, 'Non-due tick must execute 0 match_logs reads');
  assert.equal(erfReads, 0, 'Non-due tick must execute 0 erfs reads');

  // Due tick with 105 watchlists across 3 pages (40 + 40 + 25)
  const dueTasks: WatchlistTaskPayload[] = [];
  const dueSummary = await dispatchDueWatchlists({
    dbAdapter: adapter,
    now: () => new Date('2026-12-30T07:00:00.000Z'),
    pageSize: 40,
    enqueueWatchlistTask: async (payload) => {
      dueTasks.push(payload);
    },
  });

  assert.equal(dueSummary.pagesRead, 3);
  assert.equal(dueSummary.dueWatchlists, 105);
  assert.equal(dueSummary.tasksEnqueued, 105);
  assert.equal(dueSummary.enqueueErrors, 0);
  assert.equal(new Set(dueTasks.map((t) => t.watchlistId)).size, 105);
  assert.equal(watchlistReads, 0);
  assert.equal(matchLogReads, 0);
  assert.equal(erfReads, 0);
});

test('runWatchlistMonitoringWorker polls registers in parallel, uses deterministic keyed match_logs without full scans, and advances nextDueAt', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  let fullMatchLogScans = 0;
  let legacyHashChecks = 0;
  let userDocReads = 0;

  const snapshots = new Map<string, MonitorSnapshotDoc>();
  const states = new Map<string, WatchlistMonitorStateDoc>();
  const keyedMatchLogs = new Map<string, Record<string, unknown>>();
  const legacyRandomIdLogs: Array<{ watchlistId: string; changeHash: string }> = [];

  const adapter: SpatialMonitoringDbAdapter = {
    getWatchlists: async () => {
      throw new Error('Worker must read single watchlist doc, never scan full watchlists');
    },
    getWatchlistDoc: async (id) =>
      id === 'wl-parallel'
        ? {
            id: 'wl-parallel',
            data: () => ({
              ownerUid: 'user-1',
              alertsEnabled: true,
              monitoringCadence: 'daily',
              monitoredRegisters: ['building_plans', 'hpoz_gazette'],
              spatialAoi: CAMPS_BAY_POLYGON_AOI,
            }),
          }
        : null,
    getMonitorState: async (id) => states.get(id) ?? null,
    saveMonitorState: async (id, state) => {
      states.set(id, state);
    },
    getUserDoc: async () => {
      userDocReads += 1;
      return { exists: true, data: () => ({ tenantId: 'tenant-alpha' }) };
    },
    getSnapshot: async (id) => snapshots.get(id) ?? null,
    saveSnapshot: async (id, snap) => {
      snapshots.set(id, snap);
    },
    getErfsForTenant: async () => [],
    getExistingChangeHashes: async () => {
      fullMatchLogScans += 1;
      throw new Error('Worker with createMatchLogIfAbsent must never scan full match_logs');
    },
    hasMatchLogByHash: async (watchlistId, changeHash) => {
      legacyHashChecks += 1;
      return legacyRandomIdLogs.some(
        (l) => l.watchlistId === watchlistId && l.changeHash === changeHash
      );
    },
    createMatchLogIfAbsent: async (docId, entry) => {
      if (keyedMatchLogs.has(docId)) {
        return false;
      }
      keyedMatchLogs.set(docId, entry);
      return true;
    },
    commitMatchLogs: async () => {},
  };

  let failHpoz = false;
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 25));
    inFlight -= 1;

    if (urlStr.includes('/Property/FeatureServer/0')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                SL_LAND_PRCL_KEY: 'PAR-1234',
                PRTY_NMBR: '1234',
                OFC_SBRB_NAME: 'CAMPS BAY',
              },
              geometry: { type: 'Point', coordinates: [18.378, -33.952] },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('Building_Plan_Approvals')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: { Case_ID: 'BP-100', ERF_Number: '1234', Suburb: 'CAMPS BAY' },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (urlStr.includes('ODP_SPLIT_3')) {
      if (failHpoz) {
        return new Response('Upstream Error', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { OBJECTID: 77, CNSR_AREA: 'Camps Bay HPOZ', STTS: 'Gazetted' },
              geometry: { type: 'Point', coordinates: [18.378, -33.952] },
            },
          ],
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected URL: ${urlStr}`);
  }) as typeof fetch;

  const day1 = new Date('2026-12-28T06:00:00.000Z');
  const res1 = await runWatchlistMonitoringWorker('wl-parallel', {
    dbAdapter: adapter,
    fetchImpl,
    now: () => day1,
  });

  assert.equal(res1.status, 'evaluated');
  assert.equal(res1.registersPolled, 2);
  assert.equal(res1.alertsWritten, 2);
  assert.equal(res1.upstreamErrors, 0);
  assert.ok(maxInFlight >= 2, `Expected parallel register polling (maxInFlight=${maxInFlight})`);
  assert.equal(userDocReads, 1, 'Owner user doc must be read at most once per worker run');
  assert.equal(fullMatchLogScans, 0, 'Must never scan full match_logs');
  assert.equal(keyedMatchLogs.size, 2);
  assert.equal(
    states.get('wl-parallel')?.nextDueAt,
    new Date('2026-12-29T06:00:00.000Z').toISOString(),
    'nextDueAt must advance by 1 day after all registers succeed'
  );

  // Verify deterministic document IDs match buildMatchLogDocId(watchlistId, changeHash)
  for (const [docId, entry] of keyedMatchLogs.entries()) {
    assert.equal(docId, buildMatchLogDocId('wl-parallel', String(entry.changeHash)));
  }

  // Repeat run on day 2 with unchanged payloads -> 0 new match_logs, 0 legacy hash checks
  const prevLegacyChecks = legacyHashChecks;
  const day2 = new Date('2026-12-29T07:00:00.000Z');
  const res2 = await runWatchlistMonitoringWorker('wl-parallel', {
    dbAdapter: adapter,
    fetchImpl,
    now: () => day2,
  });
  assert.equal(res2.alertsWritten, 0);
  assert.equal(legacyHashChecks, prevLegacyChecks, 'Unchanged run must perform 0 match_logs checks');
  assert.equal(keyedMatchLogs.size, 2);

  // Simulate legacy random-ID match_log already present when a snapshot is cleared -> no duplicate
  const existingBpHash = Array.from(keyedMatchLogs.values()).find(
    (e) => e.sourceRegister === 'building_plans'
  )?.changeHash as string;
  keyedMatchLogs.clear();
  legacyRandomIdLogs.push({ watchlistId: 'wl-parallel', changeHash: existingBpHash });
  snapshots.delete(buildSnapshotId('wl-parallel', 'building_plans'));

  // Also fail HPOZ on day 3 -> preserves HPOZ baseline and keeps nextDueAt retry-eligible
  failHpoz = true;
  const day3 = new Date('2026-12-30T08:00:00.000Z');
  const res3 = await runWatchlistMonitoringWorker('wl-parallel', {
    dbAdapter: adapter,
    fetchImpl,
    now: () => day3,
  });
  assert.equal(res3.alertsWritten, 0, 'Legacy random-ID match_log must prevent duplicate creation');
  assert.equal(res3.upstreamErrors, 1);
  assert.equal(snapshots.get(buildSnapshotId('wl-parallel', 'hpoz_gazette'))?.status, 'error');
  assert.ok(
    Object.keys(snapshots.get(buildSnapshotId('wl-parallel', 'hpoz_gazette'))?.records ?? {}).length > 0,
    'HPOZ baseline records must be preserved on upstream error'
  );
  assert.ok(
    (states.get('wl-parallel')?.nextDueAt ?? '') <= day3.toISOString(),
    'nextDueAt must stay due for retry when a register fails'
  );
});

test('pollErfValuations queries (tenantId, spatialBuckets) when present and falls back to single cached tenant read for legacy erfs', async () => {
  const erfPoint = [18.378, -33.952] as [number, number];
  const erfBuckets = computeDocumentSpatialBuckets({ coordinates: erfPoint });
  const aoiBuckets = aoiToSpatialBuckets(CAMPS_BAY_RADIUS_AOI);
  assert.ok(
    erfBuckets.some((b) => aoiBuckets.includes(b)),
    'aoiToSpatialBuckets must overlap computeDocumentSpatialBuckets for matching coordinates'
  );

  // Case 1: Tenant with spatialBuckets -> uses indexed bucket query, 0 full tenant scans
  let bucketQueryCalls = 0;
  let fullTenantReads = 0;

  const bucketedErfs = [
    {
      id: 'erf-bucketed-1',
      data: {
        tenantId: 'tenant-bucketed',
        erfNumber: '4001',
        allotmentArea: 'CAMPS BAY',
        askingPrice: 9_200_000,
        location: erfPoint,
        spatialBuckets: erfBuckets,
      },
    },
    {
      id: 'erf-cross-tenant',
      data: {
        tenantId: 'tenant-other',
        erfNumber: '9999',
        allotmentArea: 'CAMPS BAY',
        askingPrice: 1_000_000,
        location: erfPoint,
        spatialBuckets: erfBuckets,
      },
    },
  ];

  const bucketedAdapter: SpatialMonitoringDbAdapter = {
    ...createInMemoryAdapter({
      watchlists: [
        {
          id: 'wl-b1',
          data: {
            ownerUid: 'owner-bucketed',
            alertsEnabled: true,
            monitoringCadence: 'daily',
            monitoredRegisters: ['erf_valuations'],
            spatialAoi: CAMPS_BAY_RADIUS_AOI,
          },
        },
      ],
      users: { 'owner-bucketed': { tenantId: 'tenant-bucketed' } },
      erfs: bucketedErfs,
    }).adapter,
    getErfsForTenant: async () => {
      fullTenantReads += 1;
      return [];
    },
    getErfsForTenantBySpatialBuckets: async (tenantId, buckets) => {
      bucketQueryCalls += 1;
      return bucketedErfs
        .filter(
          (e) =>
            e.data.tenantId === tenantId &&
            e.data.spatialBuckets.some((b) => buckets.includes(b))
        )
        .map((e) => ({ id: e.id, data: () => e.data }));
    },
    tenantHasSpatialBucketedErfs: async () => true,
  };

  const bucketedRun = await runScheduledSpatialMonitoring({
    dbAdapter: bucketedAdapter,
    now: () => new Date('2026-12-30T06:00:00.000Z'),
  });
  assert.equal(bucketedRun.alertsWritten, 1);
  assert.equal(bucketQueryCalls, 1);
  assert.equal(fullTenantReads, 0, 'Must not fall back to full tenant scan when spatialBuckets match');

  // Case 2: Legacy tenant without spatialBuckets -> falls back to ONE cached tenant read across 3 watchlists
  let legacyFullReads = 0;
  let legacyProbeReads = 0;
  const legacyErfs = [
    {
      id: 'erf-legacy-1',
      data: {
        tenantId: 'tenant-legacy',
        erfNumber: '5001',
        allotmentArea: 'CAMPS BAY',
        askingPrice: 6_500_000,
        location: erfPoint,
      },
    },
  ];

  const legacyBase = createInMemoryAdapter({
    watchlists: [1, 2, 3].map((idx) => ({
      id: `wl-legacy-${idx}`,
      data: {
        ownerUid: 'owner-legacy',
        alertsEnabled: true,
        monitoringCadence: 'daily',
        monitoredRegisters: ['erf_valuations'],
        spatialAoi: CAMPS_BAY_RADIUS_AOI,
      },
    })),
    users: { 'owner-legacy': { tenantId: 'tenant-legacy' } },
    erfs: legacyErfs,
  });

  const legacyAdapter: SpatialMonitoringDbAdapter = {
    ...legacyBase.adapter,
    getErfsForTenant: async (tenantId) => {
      legacyFullReads += 1;
      return legacyBase.adapter.getErfsForTenant(tenantId);
    },
    getErfsForTenantBySpatialBuckets: async () => [],
    tenantHasSpatialBucketedErfs: async () => {
      legacyProbeReads += 1;
      return false;
    },
  };

  const legacyRun = await runScheduledSpatialMonitoring({
    dbAdapter: legacyAdapter,
    now: () => new Date('2026-12-30T06:00:00.000Z'),
  });
  assert.equal(legacyRun.alertsWritten, 3);
  assert.equal(legacyProbeReads, 1, 'Tenant spatialBuckets probe must be cached per tenant');
  assert.equal(legacyFullReads, 1, 'Legacy fallback must execute only 1 cached tenant erfs read');
});

test('Firestore adapter createMatchLogIfAbsent ignores ALREADY_EXISTS and getDueMonitorStatesPage queries active + nextDueAt', async () => {
  const queryFilters: Array<[string, string, unknown]> = [];
  let createdAttempts = 0;

  const mockDb: any = {
    collection(name: string) {
      if (name === 'watchlist_monitor_state') {
        const queryObj: any = {
          where(field: string, op: string, value: unknown) {
            queryFilters.push([field, op, value]);
            return queryObj;
          },
          orderBy() {
            return queryObj;
          },
          limit() {
            return queryObj;
          },
          startAfter() {
            return queryObj;
          },
          async get() {
            return { docs: [] };
          },
        };
        return queryObj;
      }
      if (name === 'match_logs') {
        return {
          doc() {
            return {
              async create() {
                createdAttempts += 1;
                if (createdAttempts > 1) {
                  const err = new Error('ALREADY_EXISTS') as Error & { code: number };
                  err.code = 6;
                  throw err;
                }
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  const adapter = createSpatialMonitoringFirestoreAdapter(mockDb);
  const page = await adapter.getDueMonitorStatesPage!('2026-12-30T06:00:00.000Z', 50);
  assert.equal(page.docs.length, 0);
  assert.deepEqual(queryFilters, [
    ['active', '==', true],
    ['nextDueAt', '<=', '2026-12-30T06:00:00.000Z'],
  ]);

  const firstCreate = await adapter.createMatchLogIfAbsent!('sm_abc', { watchlistId: 'wl-1' });
  const secondCreate = await adapter.createMatchLogIfAbsent!('sm_abc', { watchlistId: 'wl-1' });
  assert.equal(firstCreate, true);
  assert.equal(secondCreate, false, 'ALREADY_EXISTS (code 6) must resolve to false without throwing');
});

test('backfillWatchlistMonitorState populates watchlist_monitor_state idempotently and respects existing snapshots', async () => {
  const watchlists = new Map<string, Record<string, unknown>>([
    [
      'wl-active-fresh',
      {
        ownerUid: 'user-1',
        alertsEnabled: true,
        monitoringCadence: 'daily',
        monitoredRegisters: ['building_plans'],
        spatialAoi: CAMPS_BAY_RADIUS_AOI,
      },
    ],
    [
      'wl-active-with-snap',
      {
        ownerUid: 'user-2',
        alertsEnabled: true,
        monitoringCadence: 'weekly',
        monitoredRegisters: ['hpoz_gazette'],
        spatialAoi: CAMPS_BAY_POLYGON_AOI,
      },
    ],
    [
      'wl-paused',
      {
        ownerUid: 'user-3',
        alertsEnabled: true,
        monitoringCadence: 'paused',
        monitoredRegisters: ['building_plans'],
        spatialAoi: CAMPS_BAY_RADIUS_AOI,
      },
    ],
  ]);

  const snapshots = new Map<string, Record<string, unknown>>([
    [
      buildSnapshotId('wl-active-with-snap', 'hpoz_gazette'),
      {
        watchlistId: 'wl-active-with-snap',
        ownerUid: 'user-2',
        register: 'hpoz_gazette',
        records: {},
        lastRunAt: '2026-12-28T06:00:00.000Z',
        lastSuccessAt: '2026-12-28T06:00:00.000Z',
        status: 'ok',
      },
    ],
  ]);

  const stateDocs = new Map<string, Record<string, unknown>>();

  const makeCollection = (store: Map<string, Record<string, unknown>>) => ({
    doc: (id: string) => ({ id }),
    get: async () => {
      const docs = Array.from(store.entries()).map(([id, data]) => ({
        id,
        data: () => data,
      }));
      return {
        docs,
        forEach: (cb: (d: (typeof docs)[number]) => void) => docs.forEach(cb),
      };
    },
  });

  const mockDb: WatchlistStateBackfillFirestoreLike = {
    collection: (name: string) => {
      if (name === 'watchlists') return makeCollection(watchlists);
      if (name === 'watchlist_monitor_snapshots') return makeCollection(snapshots);
      if (name === 'watchlist_monitor_state') return makeCollection(stateDocs);
      throw new Error(`Unexpected collection: ${name}`);
    },
    batch: () => {
      const ops: Array<{ id: string; data: Record<string, unknown> }> = [];
      return {
        set: (ref, data) => {
          ops.push({ id: ref.id, data });
        },
        commit: async () => {
          for (const op of ops) {
            stateDocs.set(op.id, op.data);
          }
        },
      };
    },
  };

  const now = new Date('2026-12-30T06:00:00.000Z');

  // Dry run writes nothing
  const drySummary = await backfillWatchlistMonitorState(mockDb, { dryRun: true, now: () => now });
  assert.equal(drySummary.scannedWatchlists, 3);
  assert.equal(drySummary.activeWatchlists, 2);
  assert.equal(drySummary.inactiveWatchlists, 1);
  assert.equal(drySummary.written, 3);
  assert.equal(drySummary.batchesCommitted, 0);
  assert.equal(stateDocs.size, 0);

  // Live run populates all 3 state records
  const liveSummary = await backfillWatchlistMonitorState(mockDb, { now: () => now });
  assert.equal(liveSummary.written, 3);
  assert.equal(liveSummary.batchesCommitted, 1);
  assert.equal(stateDocs.get('wl-active-fresh')?.nextDueAt, now.toISOString());
  assert.equal(
    stateDocs.get('wl-active-with-snap')?.nextDueAt,
    new Date('2027-01-04T06:00:00.000Z').toISOString()
  );
  assert.equal(stateDocs.get('wl-paused')?.active, false);
  assert.equal(stateDocs.get('wl-paused')?.nextDueAt, null);

  // Re-run is idempotent: 0 writes
  const rerunSummary = await backfillWatchlistMonitorState(mockDb, { now: () => now });
  assert.equal(rerunSummary.written, 0);
  assert.equal(rerunSummary.skippedUpToDate, 3);
  assert.equal(rerunSummary.batchesCommitted, 0);
});

test('commitMatchLogs runs before saveSnapshot so a commit failure leaves snapshots unchanged and retry delivers alerts', async () => {
  const callOrder: string[] = [];
  let failCommit = true;

  const { adapter, snapshots, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-order',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans'],
          spatialAoi: CAMPS_BAY_POLYGON_AOI,
        },
      },
    ],
    users: { 'user-1': { tenantId: 'tenant-a' } },
  });

  const instrumentedAdapter: SpatialMonitoringDbAdapter = {
    ...adapter,
    saveSnapshot: async (snapshotId, snapshot) => {
      callOrder.push(`saveSnapshot:${snapshotId}`);
      await adapter.saveSnapshot(snapshotId, snapshot);
    },
    commitMatchLogs: async (entries) => {
      callOrder.push(`commitMatchLogs:${entries.length}`);
      if (failCommit) {
        throw new Error('Simulated Firestore batch commit failure');
      }
      await adapter.commitMatchLogs(entries);
    },
  };

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    if (urlStr.includes('/Property/FeatureServer/0')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                SL_LAND_PRCL_KEY: 'PRCL-4400',
                PRTY_NMBR: '4400',
                OFC_SBRB_NAME: 'CAMPS BAY',
                ZONING: 'SR1',
              },
              geometry: { type: 'Point', coordinates: [18.378, -33.952] },
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        features: [
          {
            attributes: {
              Case_ID: 'BP-ORDER-1',
              ERF_Number: 4400,
              Suburb: 'CAMPS BAY',
              Type_of_Work_Description: 'New garage',
              Approval_Date: '2026-12-20',
            },
          },
        ],
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const snapId = buildSnapshotId('wl-order', 'building_plans');
  const now = () => new Date('2026-12-30T08:00:00.000Z');

  // Attempt 1: commitMatchLogs fails -> snapshot must NOT be saved
  await assert.rejects(
    () =>
      runScheduledSpatialMonitoring({
        dbAdapter: instrumentedAdapter,
        fetchImpl,
        now,
      }),
    /Simulated Firestore batch commit failure/
  );
  assert.equal(snapshots.has(snapId), false, 'Snapshot must remain untouched when commitMatchLogs fails');
  assert.equal(matchLogs.length, 0);
  assert.deepEqual(callOrder, ['commitMatchLogs:1']);

  // Attempt 2 (retry): commitMatchLogs succeeds first, then saveSnapshot persists baseline
  failCommit = false;
  callOrder.length = 0;
  const retrySummary = await runScheduledSpatialMonitoring({
    dbAdapter: instrumentedAdapter,
    fetchImpl,
    now,
  });

  assert.equal(retrySummary.alertsWritten, 1);
  assert.equal(matchLogs.length, 1);
  assert.equal(snapshots.get(snapId)?.lastSuccessAt, '2026-12-30T08:00:00.000Z');
  assert.deepEqual(callOrder, ['commitMatchLogs:1', `saveSnapshot:${snapId}`]);
});

test('Firestore adapter commits deterministic match_logs document IDs matching Express engine format', async () => {
  const writtenDocs = new Map<string, Record<string, unknown>>();
  const mockDb: any = {
    collection(name: string) {
      assert.equal(name, 'match_logs');
      return {
        doc(id?: string) {
          assert.ok(typeof id === 'string' && id.startsWith('ml_'), `Expected deterministic doc ID, got ${String(id)}`);
          return { id };
        },
      };
    },
    batch() {
      const staged: Array<{ id: string; data: Record<string, unknown> }> = [];
      return {
        set(ref: { id: string }, data: Record<string, unknown>) {
          staged.push({ id: ref.id, data });
        },
        async commit() {
          for (const item of staged) {
            writtenDocs.set(item.id, item.data);
          }
        },
      };
    },
  };

  const adapter = createSpatialMonitoringFirestoreAdapter(mockDb);
  const entry = {
    watchlistId: 'wl-shared',
    ownerUid: 'user-1',
    erfNumber: '1234',
    allotmentArea: 'CAMPS BAY',
    sourceRegister: 'coct_property_zoning',
    changeSummary: 'zoning: SR1 -> GR4',
    changeHash: 'abcdef0123456789abcdef01',
    matchedAt: '2026-12-30T08:00:00.000Z',
    retrievedAt: '2026-12-30T08:00:00.000Z',
    read: false,
  };

  // Writing twice must overwrite the exact same deterministic document ID
  await adapter.commitMatchLogs([entry]);
  await adapter.commitMatchLogs([entry]);
  assert.equal(writtenDocs.size, 1, 'Repeated commit must write at most one match_logs document');

  // Verify cross-engine deterministic ID parity (coct_property_zoning === zoning)
  const functionsId = buildDeterministicMatchLogId({
    watchlistId: 'wl-shared',
    sourceRegister: 'coct_property_zoning',
    erfNumber: '1234',
    changeFingerprint: 'abcdef0123456789abcdef01',
  });
  const expressId = buildExpressDeterministicMatchLogId({
    watchlistId: 'wl-shared',
    sourceRegister: 'zoning',
    erfNumber: '1234',
    changeFingerprint: 'abcdef0123456789abcdef01',
  });
  assert.equal(functionsId, expressId, 'Both monitoring engines must derive identical deterministic match_logs IDs');
  assert.ok(writtenDocs.has(functionsId));
});

test('catch-block saveSnapshot failure logs error without aborting sibling watchlists in mapWithConcurrency', async () => {
  const { adapter, snapshots, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-failing',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans'],
          spatialAoi: CAMPS_BAY_POLYGON_AOI,
        },
      },
      {
        id: 'wl-sibling',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['hpoz_gazette'],
          spatialAoi: CAMPS_BAY_POLYGON_AOI,
        },
      },
    ],
    users: { 'user-1': { tenantId: 'tenant-a' } },
  });

  const failingCatchAdapter: SpatialMonitoringDbAdapter = {
    ...adapter,
    saveSnapshot: async (snapshotId, snapshot) => {
      if (snapshotId === buildSnapshotId('wl-failing', 'building_plans') && snapshot.status === 'error') {
        throw new Error('Simulated Firestore error-metadata write failure');
      }
      await adapter.saveSnapshot(snapshotId, snapshot);
    },
  };

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    if (urlStr.includes('/Property/FeatureServer/0') || urlStr.includes('Building_Plan_Approvals')) {
      return new Response('Upstream 502', { status: 502 });
    }
    return new Response(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: {
              OBJECTID: 99,
              CNSR_AREA: 'Camps Bay HPOZ',
              STTS: 'Gazetted',
            },
            geometry: { type: 'Point', coordinates: [18.378, -33.952] },
          },
        ],
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const summary = await runScheduledSpatialMonitoring({
    dbAdapter: failingCatchAdapter,
    fetchImpl,
    maxConcurrentWatchlists: 2,
    now: () => new Date('2026-12-30T08:00:00.000Z'),
  });

  assert.equal(summary.evaluatedWatchlists, 2);
  assert.equal(summary.upstreamErrors, 1);
  assert.equal(summary.alertsWritten, 1, 'Sibling watchlist alert must still be written');
  assert.equal(matchLogs.length, 1);
  assert.equal(matchLogs[0].watchlistId, 'wl-sibling');
  assert.equal(snapshots.get(buildSnapshotId('wl-sibling', 'hpoz_gazette'))?.status, 'ok');
});

test('compactAndBoundSnapshotRecords enforces record count and byte ceiling well below 1 MiB and prunes stale keys', async () => {
  const hugeRecords: Record<string, NormalizedRegisterRecord> = {};
  for (let i = 0; i < MAX_SNAPSHOT_RECORDS + 150; i += 1) {
    const key = `erf:doc-${String(i).padStart(4, '0')}`;
    hugeRecords[key] = {
      recordKey: key,
      erfNumber: String(10000 + i),
      allotmentArea: 'CAMPS BAY',
      fields: {
        askingPrice: 5_000_000 + i,
        emptyField: null,
        longDescription: 'X'.repeat(1000),
      },
    };
  }

  const bounded = compactAndBoundSnapshotRecords(hugeRecords);
  const keys = Object.keys(bounded);
  assert.ok(keys.length <= MAX_SNAPSHOT_RECORDS, `Expected <= ${MAX_SNAPSHOT_RECORDS} records, got ${keys.length}`);
  const serializedBytes = Buffer.byteLength(JSON.stringify(bounded), 'utf8');
  assert.ok(serializedBytes <= MAX_SNAPSHOT_BYTES, `Expected <= ${MAX_SNAPSHOT_BYTES} bytes, got ${serializedBytes}`);
  assert.ok(serializedBytes < 1024 * 1024, 'Snapshot must stay well below 1 MiB');

  // Verify null fields stripped and long strings truncated
  const first = bounded[keys[0]];
  assert.equal('emptyField' in first.fields, false);
  assert.ok(String(first.fields.longDescription).length <= 200);
});

test('non-due 6h tick and zero-diff due tick perform zero getExistingChangeHashes calls', async () => {
  const now = new Date('2026-12-30T12:00:00.000Z');
  const sixHoursAgo = new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString();

  const watchlists: Array<{ id: string; data: Record<string, unknown> }> = [];
  const snapshots: Record<string, MonitorSnapshotDoc> = {};
  const existingMatchLogs: Array<Record<string, unknown>> = [];

  for (let i = 0; i < 20; i += 1) {
    const wlId = `wl-daily-${i}`;
    watchlists.push({
      id: wlId,
      data: {
        ownerUid: `user-${i % 4}`,
        alertsEnabled: true,
        monitoringCadence: 'daily',
        monitoredRegisters: ['building_plans', 'erf_valuations'],
        spatialAoi: CAMPS_BAY_RADIUS_AOI,
      },
    });
    for (const register of ['building_plans', 'erf_valuations'] as const) {
      snapshots[buildSnapshotId(wlId, register)] = {
        watchlistId: wlId,
        ownerUid: `user-${i % 4}`,
        tenantId: 'tenant-non-due',
        register,
        records: {},
        lastRunAt: sixHoursAgo,
        lastSuccessAt: sixHoursAgo,
        lastError: null,
        status: 'ok',
      };
    }
    for (let m = 0; m < 500; m += 1) {
      existingMatchLogs.push({
        watchlistId: wlId,
        changeHash: `hash-${i}-${m}`,
      });
    }
  }

  let fetchCalls = 0;
  const { adapter, callCounts } = createInMemoryAdapter({
    watchlists,
    users: {
      'user-0': { tenantId: 'tenant-non-due' },
      'user-1': { tenantId: 'tenant-non-due' },
      'user-2': { tenantId: 'tenant-non-due' },
      'user-3': { tenantId: 'tenant-non-due' },
    },
    snapshots,
    existingMatchLogs,
  });

  const nonDueSummary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    now: () => now,
    fetchImpl: (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as typeof fetch,
  });

  assert.equal(nonDueSummary.evaluatedWatchlists, 20);
  assert.equal(nonDueSummary.alertsWritten, 0);
  assert.equal(callCounts.getExistingChangeHashes, 0, 'Non-due tick must execute 0 hash queries');
  assert.equal(callCounts.matchLogDocsRead, 0, 'Non-due tick must execute 0 match_logs reads');
  assert.equal(callCounts.getUserDoc, 0, 'Non-due tick must execute 0 user reads');
  assert.equal(callCounts.getErfsForTenant, 0, 'Non-due tick must execute 0 erf reads');
  assert.equal(fetchCalls, 0, 'Non-due tick must execute 0 upstream fetches');

  // Due tick with unchanged empty payloads (zero diffs) must also skip getExistingChangeHashes
  const nextDay = new Date(now.getTime() + 25 * 60 * 60 * 1000);
  const zeroDiffSummary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    now: () => nextDay,
    fetchImpl: (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as typeof fetch,
  });

  assert.equal(zeroDiffSummary.evaluatedWatchlists, 20);
  assert.equal(zeroDiffSummary.alertsWritten, 0);
  assert.equal(
    callCounts.getExistingChangeHashes,
    0,
    'Due tick with zero candidate diffs must skip getExistingChangeHashes'
  );
  assert.equal(callCounts.matchLogDocsRead, 0);
  assert.equal(fetchCalls, 20);
});

test('multi-watchlist tenant caches getErfsForTenant once per tenant and getUserDoc once per unique owner', async () => {
  const erfs: Array<{ id: string; data: Record<string, unknown> }> = [
    {
      id: 'erf-in-aoi',
      data: {
        tenantId: 'tenant-shared',
        erfNumber: '4001',
        allotmentArea: 'CAMPS BAY',
        askingPrice: 9200000,
        lastValuation: 8100000,
        location: [18.378, -33.952],
      },
    },
    {
      id: 'erf-other-tenant-in-aoi',
      data: {
        tenantId: 'tenant-other',
        erfNumber: '9999',
        allotmentArea: 'CAMPS BAY',
        askingPrice: 15000000,
        location: [18.378, -33.952],
      },
    },
  ];
  for (let i = 1; i < 1000; i += 1) {
    erfs.push({
      id: `erf-outside-${i}`,
      data: {
        tenantId: 'tenant-shared',
        erfNumber: String(5000 + i),
        allotmentArea: 'STELLENBOSCH',
        askingPrice: 4000000,
        location: [18.86, -33.93],
      },
    });
  }

  const ownerUids = ['owner-1', 'owner-2', 'owner-3'];
  const watchlists = Array.from({ length: 10 }, (_, idx) => ({
    id: `wl-tenant-${idx}`,
    data: {
      ownerUid: ownerUids[idx % ownerUids.length],
      alertsEnabled: true,
      monitoringCadence: 'daily',
      monitoredRegisters: ['erf_valuations'],
      spatialAoi: CAMPS_BAY_RADIUS_AOI,
    },
  }));

  const { adapter, matchLogs, callCounts } = createInMemoryAdapter({
    watchlists,
    users: {
      'owner-1': { tenantId: 'tenant-shared' },
      'owner-2': { tenantId: 'tenant-shared' },
      'owner-3': { tenantId: 'tenant-shared' },
    },
    erfs,
  });

  const summary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    now: () => new Date('2026-12-30T12:00:00.000Z'),
  });

  assert.equal(summary.evaluatedWatchlists, 10);
  assert.equal(summary.alertsWritten, 10);
  assert.equal(
    callCounts.getErfsForTenant,
    1,
    '10 watchlists in 1 tenant must execute exactly 1 getErfsForTenant query'
  );
  assert.equal(
    callCounts.erfDocsRead,
    1000,
    '10 watchlists in a 1,000-erf tenant must read 1,000 erf docs total, not 10,000'
  );
  assert.equal(
    callCounts.getUserDoc,
    ownerUids.length,
    'Must execute at most 1 getUserDoc call per unique ownerUid'
  );
  assert.equal(
    callCounts.getExistingChangeHashes,
    10,
    'Watchlists with diffs should each check existing hashes once'
  );
  assert.ok(
    matchLogs.every((l) => l.erfNumber === '4001' && l.tenantId === 'tenant-shared'),
    'Cross-tenant erfs must never leak into alerts'
  );
});

test('polls configured HTTP registers in parallel and isolates per-register failures', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const delayMs = 40;

  const delayedFetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (urlStr.includes('Building_Plan_Approvals')) {
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  Case_ID: 'BP-PAR-1',
                  ERF_Number: 1234,
                  Suburb: 'CAMPS BAY',
                  Case_Type: 'New Building',
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (urlStr.includes('ODP_SPLIT_3')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { OBJECTID: 7, CNSR_AREA: 'Camps Bay', STTS: 'Gazetted' },
                geometry: { type: 'Point', coordinates: [18.378, -33.952] },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (urlStr.includes('/Property/FeatureServer/0')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  SL_LAND_PRCL_KEY: 'PAR-1',
                  PRTY_NMBR: '1234',
                  OFC_SBRB_NAME: 'CAMPS BAY',
                  ZONING: 'GR2',
                },
                geometry: { type: 'Point', coordinates: [18.378, -33.952] },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
      });
    } finally {
      inFlight -= 1;
    }
  }) as typeof fetch;

  const { adapter, callCounts } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-parallel',
        data: {
          ownerUid: 'user-par',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans', 'hpoz_gazette', 'coct_property_zoning'],
          spatialAoi: CAMPS_BAY_POLYGON_AOI,
        },
      },
    ],
    users: { 'user-par': { tenantId: 'tenant-par' } },
  });

  const startMs = performance.now();
  const summary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl: delayedFetchImpl,
    now: () => new Date('2026-12-30T12:00:00.000Z'),
  });
  const elapsedMs = performance.now() - startMs;

  assert.equal(summary.alertsWritten, 3);
  assert.equal(callCounts.getUserDoc, 1, 'Parallel registers must share 1 cached user lookup');
  assert.ok(
    maxInFlight >= 3,
    `Expected >= 3 concurrent HTTP requests across registers, observed maxInFlight=${maxInFlight}`
  );
  assert.ok(
    elapsedMs < 150,
    `Expected parallel 40ms two-stage register polls to complete under serial 160ms, took ${elapsedMs.toFixed(1)}ms`
  );

  // Partial failure isolation: building_plans returns 504 while hpoz_gazette succeeds
  const priorBpBaseline: MonitorSnapshotDoc = {
    watchlistId: 'wl-partial',
    ownerUid: 'user-par',
    tenantId: 'tenant-par',
    register: 'building_plans',
    records: {
      'bp:prior': {
        recordKey: 'bp:prior',
        erfNumber: '1234',
        allotmentArea: 'CAMPS BAY',
        fields: { caseId: 'prior' },
      },
    },
    lastRunAt: '2026-12-28T06:00:00.000Z',
    lastSuccessAt: '2026-12-28T06:00:00.000Z',
    lastError: null,
    status: 'ok',
  };
  const bpSnapId = buildSnapshotId('wl-partial', 'building_plans');
  const hpozSnapId = buildSnapshotId('wl-partial', 'hpoz_gazette');

  const partial = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-partial',
        data: {
          ownerUid: 'user-par',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans', 'hpoz_gazette'],
          spatialAoi: CAMPS_BAY_POLYGON_AOI,
        },
      },
    ],
    users: { 'user-par': { tenantId: 'tenant-par' } },
    snapshots: { [bpSnapId]: priorBpBaseline },
  });

  const partialSummary = await runScheduledSpatialMonitoring({
    dbAdapter: partial.adapter,
    now: () => new Date('2026-12-30T12:00:00.000Z'),
    fetchImpl: (async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('/Property/FeatureServer/0') || urlStr.includes('Building_Plan_Approvals')) {
        return new Response('Gateway Timeout', { status: 504 });
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { OBJECTID: 99, CNSR_AREA: 'Camps Bay', STTS: 'Gazetted' },
              geometry: { type: 'Point', coordinates: [18.378, -33.952] },
            },
          ],
        }),
        { status: 200 }
      );
    }) as typeof fetch,
  });

  assert.equal(partialSummary.upstreamErrors, 1);
  assert.equal(partialSummary.alertsWritten, 1);
  assert.equal(partial.matchLogs.length, 1);
  assert.equal(partial.matchLogs[0].sourceRegister, 'hpoz_gazette');
  assert.equal(partial.snapshots.get(bpSnapId)?.status, 'error');
  assert.deepEqual(partial.snapshots.get(bpSnapId)?.records, priorBpBaseline.records);
  assert.equal(partial.snapshots.get(bpSnapId)?.lastSuccessAt, priorBpBaseline.lastSuccessAt);
  assert.equal(partial.snapshots.get(hpozSnapId)?.status, 'ok');
});

test('Firestore adapter projects only required fields via .select() on watchlists, erfs, and match_logs', async () => {
  const selectCalls: Record<string, string[][]> = {
    watchlists: [],
    erfs: [],
    match_logs: [],
  };
  let queriedWatchlistsWithWhere = false;

  const mockDb: any = {
    collection(name: string) {
      if (name === 'watchlists') {
        return {
          where() {
            queriedWatchlistsWithWhere = true;
            throw new Error('Must never query watchlists with where()');
          },
          select(...fields: string[]) {
            selectCalls.watchlists.push(fields);
            return {
              async get() {
                return { docs: [] };
              },
            };
          },
          async get() {
            return { docs: [] };
          },
        };
      }
      if (name === 'erfs' || name === 'match_logs') {
        return {
          where() {
            return {
              select(...fields: string[]) {
                selectCalls[name].push(fields);
                return {
                  async get() {
                    return { docs: [] };
                  },
                };
              },
              async get() {
                return { docs: [] };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  const adapter = createSpatialMonitoringFirestoreAdapter(mockDb);
  await adapter.getWatchlists();
  await adapter.getErfsForTenant('tenant-a');
  await adapter.getExistingChangeHashes('wl-1');

  assert.equal(queriedWatchlistsWithWhere, false);
  assert.deepEqual(selectCalls.watchlists, [[...WATCHLIST_MONITORING_SELECT_FIELDS]]);
  assert.deepEqual(selectCalls.erfs, [[...ERF_VALUATION_SELECT_FIELDS]]);
  assert.deepEqual(selectCalls.match_logs, [['changeHash']]);
});

test('normalizeErfNumber and normalizeSuburbLabel sanitize ERF predicates and normalize suburb qualifiers', () => {
  assert.equal(normalizeErfNumber('1234'), '1234');
  assert.equal(normalizeErfNumber(20459), '20459');
  assert.equal(normalizeErfNumber('20459-RE'), '20459');
  assert.equal(normalizeErfNumber('001234 - re'), '1234');
  assert.equal(normalizeErfNumber('1234 OR 1=1'), null, 'SQL injection payload must be rejected');
  assert.equal(normalizeErfNumber('0'), null);
  assert.equal(normalizeErfNumber('-5'), null);
  assert.equal(normalizeErfNumber('ABC'), null);

  assert.equal(normalizeSuburbLabel('NYANGA (CAPE)'), 'NYANGA');
  assert.equal(normalizeSuburbLabel('  Camps   Bay  (Cape Town) '), 'CAMPS BAY');
  assert.equal(normalizeSuburbLabel('Somerset West'), 'SOMERSET WEST');
});

test('two-stage cadastre join isolates distinct AOIs (CBD vs Somerset West), batches ERFs, and reuses Stage 1 parcels with coct_property_zoning', async () => {
  const CBD_AOI: SpatialAoi = { type: 'bbox', bbox: [18.41, -33.93, 18.43, -33.91] };
  const SOMERSET_WEST_AOI: SpatialAoi = { type: 'bbox', bbox: [18.84, -34.09, 18.86, -34.07] };

  let propertyCalls = 0;
  const buildingPlanUrls: string[] = [];

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    const parsed = new URL(urlStr);

    if (urlStr.includes('/Property/FeatureServer/0')) {
      propertyCalls += 1;
      const geomStr = parsed.searchParams.get('geometry') ?? '';
      if (geomStr.includes('18.41')) {
        // CBD AOI parcels (including a -RE remainder and an untrusted SQL-injection string)
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  SL_LAND_PRCL_KEY: 'CBD-1',
                  PRTY_NMBR: '100-RE',
                  OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
                  ZONING: 'GB7',
                },
                geometry: { type: 'Point', coordinates: [18.42, -33.92] },
              },
              {
                type: 'Feature',
                properties: {
                  SL_LAND_PRCL_KEY: 'CBD-INJ',
                  PRTY_NMBR: '100 OR 1=1',
                  OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
                  ZONING: 'GB7',
                },
                geometry: { type: 'Point', coordinates: [18.42, -33.92] },
              },
              {
                type: 'Feature',
                properties: {
                  SL_LAND_PRCL_KEY: 'CBD-NOGEOM',
                  PRTY_NMBR: '999',
                  OFC_SBRB_NAME: 'NYANGA',
                  ZONING: 'SR1',
                },
                geometry: null,
              },
            ],
          }),
          { status: 200 }
        );
      }

      // Somerset West AOI parcels (same ERF number 100, different suburb!)
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                SL_LAND_PRCL_KEY: 'SW-1',
                PRTY_NMBR: '100',
                OFC_SBRB_NAME: 'SOMERSET WEST',
                ZONING: 'SR1',
              },
              geometry: { type: 'Point', coordinates: [18.85, -34.08] },
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (urlStr.includes('Building_Plan_Approvals')) {
      buildingPlanUrls.push(urlStr);
      assert.equal(parsed.searchParams.get('returnGeometry'), 'false');
      assert.equal(parsed.searchParams.get('orderByFields'), BUILDING_PLANS_ORDER_BY_FIELDS);
      assert.equal(parsed.searchParams.get('geometry'), null);
      assert.equal(parsed.searchParams.get('geometryType'), null);
      assert.equal(parsed.searchParams.get('spatialRel'), null);
      assert.equal(parsed.searchParams.get('where'), 'ERF_Number IN (100)');

      // Non-spatial table returns geometryless rows for ERF 100 across multiple suburbs
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                Case_ID: 'BP-CBD-100',
                ERF_Number: 100,
                Suburb: 'CAPE TOWN CITY CENTRE (CAPE)',
                Case_Type: 'Commercial',
                Approval_Date: '2026-11-15',
              },
            },
            {
              attributes: {
                Case_ID: 'BP-SW-100',
                ERF_Number: 100,
                Suburb: 'SOMERSET WEST',
                Case_Type: 'Residential',
                Approval_Date: '2026-11-20',
              },
            },
            {
              attributes: {
                Case_ID: 'BP-NYANGA-100',
                ERF_Number: 100,
                Suburb: 'NYANGA (CAPE)',
                Case_Type: 'Residential',
                Approval_Date: '2026-11-22',
              },
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (urlStr.includes('/Zoning/FeatureServer/0')) {
      return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), { status: 200 });
    }

    throw new Error(`Unexpected URL: ${urlStr}`);
  }) as typeof fetch;

  const { adapter, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-cbd',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans', 'coct_property_zoning'],
          spatialAoi: CBD_AOI,
        },
      },
      {
        id: 'wl-somerset-west',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans'],
          spatialAoi: SOMERSET_WEST_AOI,
        },
      },
    ],
    users: { 'user-1': { tenantId: 'tenant-a' } },
  });

  await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl,
    now: () => new Date('2027-01-01T08:00:00.000Z'),
  });

  // Property/FeatureServer/0 queried once for CBD (shared by building_plans + coct_property_zoning)
  // and once for Somerset West -> 2 total calls instead of 3.
  assert.equal(propertyCalls, 2, 'Stage 1 parcel query must be reused between building_plans and coct_property_zoning');
  assert.equal(buildingPlanUrls.length, 2);

  const cbdBpLogs = matchLogs.filter(
    (l) => l.watchlistId === 'wl-cbd' && l.sourceRegister === 'building_plans'
  );
  const swBpLogs = matchLogs.filter(
    (l) => l.watchlistId === 'wl-somerset-west' && l.sourceRegister === 'building_plans'
  );

  assert.equal(cbdBpLogs.length, 1);
  assert.ok(String(cbdBpLogs[0].changeSummary).includes('BP-CBD-100'));
  assert.equal(swBpLogs.length, 1);
  assert.ok(String(swBpLogs[0].changeSummary).includes('BP-SW-100'));
  assert.ok(
    matchLogs.every((l) => !String(l.changeSummary).includes('BP-NYANGA-100')),
    'Out-of-area NYANGA row must never leak into CBD or Somerset West watchlists'
  );
});

test('pollBuildingPlans batches ERF_Number IN (...) clauses at MAX_BUILDING_PLAN_ERF_BATCH_SIZE and paginates exceededTransferLimit with truncation metadata', async () => {
  const erfToSuburbs = new Map<string, Set<string>>();
  for (let i = 1; i <= MAX_BUILDING_PLAN_ERF_BATCH_SIZE + 5; i += 1) {
    erfToSuburbs.set(String(i), new Set(['CAMPS BAY']));
  }

  const capturedWheres: string[] = [];
  const capturedOffsets: Array<string | null> = [];

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const parsed = new URL(String(input));
    const where = parsed.searchParams.get('where') ?? '';
    const offset = parsed.searchParams.get('resultOffset');
    capturedWheres.push(where);
    capturedOffsets.push(offset);

    if (where.includes('(1,') && !offset) {
      return new Response(
        JSON.stringify({
          exceededTransferLimit: true,
          features: [
            { attributes: { Case_ID: 'BP-P1', ERF_Number: 1, Suburb: 'CAMPS BAY' } },
            { attributes: { Case_ID: 'BP-P1B', ERF_Number: 2, Suburb: 'CAMPS BAY' } },
          ],
        }),
        { status: 200 }
      );
    }

    if (where.includes('(1,') && offset === '2') {
      return new Response(
        JSON.stringify({
          exceededTransferLimit: false,
          features: [
            { attributes: { Case_ID: 'BP-P2', ERF_Number: 3, Suburb: 'CAMPS BAY' } },
          ],
        }),
        { status: 200 }
      );
    }

    // Second batch hits exceededTransferLimit on final allowed page
    return new Response(
      JSON.stringify({
        exceededTransferLimit: true,
        features: [
          { attributes: { Case_ID: 'BP-BATCH2', ERF_Number: 101, Suburb: 'CAMPS BAY' } },
        ],
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const meta = { truncated: false };
  const records = await pollBuildingPlans(CAMPS_BAY_POLYGON_AOI, {
    fetchImpl,
    timeoutMs: 8_000,
    maxRecordCount: 200,
    maxPages: 3,
    endpoint: COCT_MONITORING_ENDPOINTS.buildingPlans,
    preloadedParcels: { features: [], erfToSuburbs, truncated: false },
    meta,
  });

  assert.equal(capturedWheres.length, 3, 'Should execute 2 pages for batch 1 + 1 page for batch 2');
  assert.deepEqual(capturedOffsets, [null, '2', null]);
  assert.ok('bp:BP-P1' in records);
  assert.ok('bp:BP-P2' in records);
  assert.ok('bp:BP-BATCH2' in records);
  assert.equal(meta.truncated, true, 'Must record truncated=true when page cap stops pagination early');
});

test('pollHpozRegister paginates exceededTransferLimit and fails over sequentially between citymaps and esapqa in both directions', async () => {
  const attemptedHostsForward: string[] = [];
  const fetchCitymapsFails = (async (input: RequestInfo | URL) => {
    const parsed = new URL(String(input));
    attemptedHostsForward.push(parsed.hostname);
    if (parsed.hostname === 'citymaps.capetown.gov.za') {
      return new Response('Gateway Timeout', { status: 504 });
    }
    const offset = parsed.searchParams.get('resultOffset');
    if (!offset) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            {
              type: 'Feature',
              properties: { OBJECTID: 1, CNSR_AREA: 'Camps Bay HPOZ Page 1', STTS: 'Gazetted' },
              geometry: { type: 'Point', coordinates: [18.378, -33.952] },
            },
          ],
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        type: 'FeatureCollection',
        exceededTransferLimit: false,
        features: [
          {
            type: 'Feature',
            properties: { OBJECTID: 2, CNSR_AREA: 'Camps Bay HPOZ Page 2', STTS: 'Gazetted' },
            geometry: { type: 'Point', coordinates: [18.379, -33.953] },
          },
        ],
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const forwardMeta = { truncated: false };
  const forwardRecords = await pollHpozRegister(CAMPS_BAY_POLYGON_AOI, {
    fetchImpl: fetchCitymapsFails,
    timeoutMs: 8_000,
    maxRecordCount: 200,
    endpoint: COCT_MONITORING_ENDPOINTS.hpoz,
    meta: forwardMeta,
  });

  assert.equal(attemptedHostsForward[0], 'citymaps.capetown.gov.za', 'Primary host must be citymaps.capetown.gov.za');
  assert.equal(attemptedHostsForward[1], 'esapqa.capetown.gov.za', 'Fallback host must be esapqa.capetown.gov.za');
  assert.ok('hpoz:1' in forwardRecords);
  assert.ok('hpoz:2' in forwardRecords);
  assert.equal(forwardMeta.truncated, false);

  // Reverse direction: esapqa fails, citymaps responds
  const attemptedHostsReverse: string[] = [];
  const fetchEsapqaFails = (async (input: RequestInfo | URL) => {
    const parsed = new URL(String(input));
    attemptedHostsReverse.push(parsed.hostname);
    if (parsed.hostname === 'esapqa.capetown.gov.za') {
      throw new Error('ECONNREFUSED');
    }
    return new Response(
      JSON.stringify({
        type: 'FeatureCollection',
        exceededTransferLimit: true,
        features: [
          {
            type: 'Feature',
            properties: { OBJECTID: 9, CNSR_AREA: 'Camps Bay HPOZ Fallback', STTS: 'Gazetted' },
            geometry: { type: 'Point', coordinates: [18.378, -33.952] },
          },
        ],
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const reverseMeta = { truncated: false };
  const reverseRecords = await pollHpozRegister(CAMPS_BAY_POLYGON_AOI, {
    fetchImpl: fetchEsapqaFails,
    timeoutMs: 8_000,
    maxRecordCount: 200,
    maxPages: 1,
    endpoint: [COCT_MONITORING_ENDPOINTS.hpoz[1], COCT_MONITORING_ENDPOINTS.hpoz[0]],
    meta: reverseMeta,
  });

  assert.deepEqual(attemptedHostsReverse, ['esapqa.capetown.gov.za', 'citymaps.capetown.gov.za']);
  assert.ok('hpoz:9' in reverseRecords);
  assert.equal(reverseMeta.truncated, true, 'Must set truncated=true when maxPages stops HPOZ pagination');
});

test('pollCoctPropertyAndZoning fails closed on missing geometry and paginates exceededTransferLimit with truncation metadata', async () => {
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    const parsed = new URL(urlStr);
    const offset = parsed.searchParams.get('resultOffset');

    if (urlStr.includes('/Property/FeatureServer/0')) {
      if (!offset) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            exceededTransferLimit: true,
            features: [
              {
                type: 'Feature',
                properties: {
                  SL_LAND_PRCL_KEY: 'P-VALID',
                  PRTY_NMBR: '101',
                  OFC_SBRB_NAME: 'CAMPS BAY',
                  ZONING: 'SR1',
                },
                geometry: { type: 'Point', coordinates: [18.378, -33.952] },
              },
              {
                type: 'Feature',
                properties: {
                  SL_LAND_PRCL_KEY: 'P-MISSING-GEOM',
                  PRTY_NMBR: '102',
                  OFC_SBRB_NAME: 'CAMPS BAY',
                  ZONING: 'SR1',
                },
                geometry: null,
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          exceededTransferLimit: true,
          features: [
            {
              type: 'Feature',
              properties: {
                SL_LAND_PRCL_KEY: 'P-PAGE2',
                PRTY_NMBR: '103',
                OFC_SBRB_NAME: 'CAMPS BAY',
                ZONING: 'GR2',
              },
              geometry: { type: 'Point', coordinates: [18.379, -33.953] },
            },
          ],
        }),
        { status: 200 }
      );
    }

    if (urlStr.includes('/Zoning/FeatureServer/0')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          exceededTransferLimit: false,
          features: [
            {
              type: 'Feature',
              id: 501,
              properties: {
                OBJECTID: 501,
                PRTY_NMBR: '201',
                OFC_SBRB_NAME: 'CAMPS BAY',
                ZONING: 'GR4',
              },
              geometry: null,
            },
            {
              type: 'Feature',
              id: 502,
              properties: {
                OBJECTID: 502,
                PRTY_NMBR: '202',
                OFC_SBRB_NAME: 'CAMPS BAY',
                ZONING: 'GR4',
              },
              geometry: { type: 'Point', coordinates: [18.378, -33.952] },
            },
          ],
        }),
        { status: 200 }
      );
    }

    throw new Error(`Unexpected URL: ${urlStr}`);
  }) as typeof fetch;

  const meta = { truncated: false };
  const records = await pollCoctPropertyAndZoning(CAMPS_BAY_POLYGON_AOI, {
    fetchImpl,
    timeoutMs: 8_000,
    maxRecordCount: 200,
    maxPages: 2,
    propertyEndpoint: COCT_MONITORING_ENDPOINTS.property,
    zoningEndpoint: COCT_MONITORING_ENDPOINTS.zoning,
    meta,
  });

  assert.ok('parcel:P-VALID' in records);
  assert.ok('parcel:P-PAGE2' in records);
  assert.equal('parcel:P-MISSING-GEOM' in records, false, 'Property feature without geometry must be rejected');
  assert.equal('zoning:501' in records, false, 'Zoning feature without geometry must be rejected');
  assert.ok('zoning:502' in records);
  assert.equal(meta.truncated, true, 'Must set truncated=true when Property pagination hits maxPages cap');

  // Verify evaluateWatchlistMonitoring persists truncated flag on snapshot and result
  const { adapter, snapshots } = createInMemoryAdapter({
    watchlists: [],
    users: { 'user-1': { tenantId: 'tenant-a' } },
  });
  const evalResult = await evaluateWatchlistMonitoring(
    'wl-trunc',
    {
      ownerUid: 'user-1',
      alertsEnabled: true,
      monitoringCadence: 'daily',
      monitoredRegisters: ['coct_property_zoning'],
      spatialAoi: CAMPS_BAY_POLYGON_AOI,
    },
    {
      mode: 'manual',
      adapter,
      fetchImpl,
      nowDate: new Date('2027-01-01T08:00:00.000Z'),
      timeoutMs: 8_000,
      maxRecordCount: 200,
      maxPages: 2,
      endpoints: COCT_MONITORING_ENDPOINTS,
    }
  );
  assert.deepEqual(evalResult.truncatedRegisters, ['coct_property_zoning']);
  assert.equal(snapshots.get(buildSnapshotId('wl-trunc', 'coct_property_zoning'))?.truncated, true);
});
