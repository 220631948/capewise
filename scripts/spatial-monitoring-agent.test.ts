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
 *   - 2026-12-30: Added tests for watchlist_monitor_state sync, paginated dispatcher,
 *     parallel Cloud Tasks worker, deterministic match_logs IDs + legacy rollout
 *     dedup, (tenantId, spatialBuckets) erfs queries + cached fallback, and backfill.
 *   - 2026-12-29: Initial test suite for scheduled spatial monitoring agents.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as functionsIndex from '../functions/src/index.js';
import {
  assertAllowedOutboundHost,
  buildMatchLogDocId,
  buildSnapshotId,
  createSpatialMonitoringFirestoreAdapter,
  dispatchDueWatchlists,
  handleWatchlistWritten,
  runScheduledSpatialMonitoring,
  runWatchlistMonitoringWorker,
  type MonitorSnapshotDoc,
  type SpatialMonitoringDbAdapter,
  type WatchlistMonitorStateDoc,
  type WatchlistTaskPayload,
} from '../functions/src/spatialMonitoringAgent.js';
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

  const adapter: SpatialMonitoringDbAdapter = {
    getWatchlists: async () =>
      options.watchlists.map((w) => ({
        id: w.id,
        data: () => w.data,
      })),
    getUserDoc: async (uid: string) => {
      const user = options.users[uid];
      return {
        exists: Boolean(user),
        data: () => user,
      };
    },
    getSnapshot: async (snapshotId: string) => snapshots.get(snapshotId) ?? null,
    saveSnapshot: async (snapshotId: string, snapshot: MonitorSnapshotDoc) => {
      snapshots.set(snapshotId, snapshot);
    },
    getErfsForTenant: async (tenantId: string | null) => {
      const allErfs = options.erfs ?? [];
      return allErfs
        .filter((e) => {
          const erfTenant = typeof e.data.tenantId === 'string' ? e.data.tenantId.trim() : '';
          if (tenantId) {
            return erfTenant === tenantId;
          }
          return erfTenant === '';
        })
        .map((e) => ({ id: e.id, data: () => e.data }));
    },
    getExistingChangeHashes: async (watchlistId: string) => {
      const hashes = new Set<string>();
      for (const log of matchLogs) {
        if (log.watchlistId === watchlistId && typeof log.changeHash === 'string') {
          hashes.add(log.changeHash);
        }
      }
      return hashes;
    },
    commitMatchLogs: async (entries: Array<Record<string, unknown>>) => {
      matchLogs.push(...entries);
    },
  };

  return { adapter, snapshots, matchLogs };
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
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: {
                Case_ID: 'BP-2026-001',
                ERF_Number: '1234',
                Suburb: 'CAMPS BAY',
                Case_Type: 'Additions',
                Type_of_Work_Description: 'Second dwelling',
                Approval_Date: '2026-12-20',
              },
              geometry: { x: 18.378, y: -33.952 },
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

test('Firestore adapter never queries .where(tenantId) on watchlists', async () => {
  let queriedWatchlistsWithWhere = false;
  const mockDb: any = {
    collection(name: string) {
      if (name === 'watchlists') {
        return {
          where() {
            queriedWatchlistsWithWhere = true;
            throw new Error('Must never query watchlists with where(tenantId)');
          },
          async get() {
            return { docs: [] };
          },
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };

  const adapter = createSpatialMonitoringFirestoreAdapter(mockDb);
  const docs = await adapter.getWatchlists();
  assert.equal(docs.length, 0);
  assert.equal(queriedWatchlistsWithWhere, false);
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

    if (urlStr.includes('Building_Plan_Approvals')) {
      return new Response(
        JSON.stringify({
          features: [
            {
              attributes: { Case_ID: 'BP-100', ERF_Number: '1234', Suburb: 'CAMPS BAY' },
              geometry: { x: 18.378, y: -33.952 },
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
