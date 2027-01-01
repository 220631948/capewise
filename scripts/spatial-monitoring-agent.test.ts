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
 *   - 2026-12-30: Added regression and benchmark tests for deferred match_logs hash reads,
 *     run-scoped owner/erf caching, parallel register polling, and Firestore .select() projections.
 *   - 2026-12-29: Initial test suite for scheduled spatial monitoring agents.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as functionsIndex from '../functions/src/index.js';
import {
  ERF_VALUATION_SELECT_FIELDS,
  MAX_SNAPSHOT_RECORD_HASHES,
  MONITOR_SNAPSHOT_SCHEMA_VERSION,
  WATCHLIST_MONITORING_SELECT_FIELDS,
  assertAllowedOutboundHost,
  buildDeterministicMatchLogId,
  buildSnapshotId,
  createSpatialMonitoringFirestoreAdapter,
  runScheduledSpatialMonitoring,
  type MonitorSnapshotDoc,
  type SpatialMonitoringDbAdapter,
} from '../functions/src/spatialMonitoringAgent.js';
import {
  computeNormalizedRecordHash,
  pruneAndCapSnapshotState,
} from '../functions/src/spatialMonitoringStateContract.js';
import {
  geometryIntersectsAoi,
  validateSpatialAoi,
  type SpatialAoi,
} from '../functions/src/spatialMonitoringGeometry.js';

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
  const existingRecord = {
    recordKey: 'bp:existing',
    erfNumber: '1234',
    allotmentArea: 'CAMPS BAY',
    fields: { caseId: 'existing', approvalDate: '2026-01-10' },
  };
  const expectedExistingHash = computeNormalizedRecordHash(existingRecord);
  const priorBaseline: MonitorSnapshotDoc = {
    schemaVersion: MONITOR_SNAPSHOT_SCHEMA_VERSION,
    watchlistId: 'wl-active',
    ownerUid: 'user-1',
    tenantId: 'tenant-a',
    register: 'building_plans',
    recordHashes: {
      'bp:existing': expectedExistingHash,
    },
    recordMeta: {
      'bp:existing': { caseId: 'existing', approvalDate: '2026-01-10' },
    },
    recordCount: 1,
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
    saved?.recordHashes,
    priorBaseline.recordHashes,
    'Prior baseline recordHashes must be preserved untouched on upstream outage'
  );
  assert.equal(saved?.records, undefined, 'v2 snapshots must not persist full records blobs');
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

test('unified v2 snapshot stores 64-char SHA-256 hashes, prunes stale keys, and caps size well below 1 MiB', async () => {
  const overCapHashes: Record<string, string> = {};
  const overCapMeta: Record<string, Record<string, string | number | null>> = {};
  for (let i = 0; i < MAX_SNAPSHOT_RECORD_HASHES + 75; i += 1) {
    const key = `erf:parcel-${String(i).padStart(4, '0')}`;
    overCapHashes[key] = 'a'.repeat(64);
    overCapMeta[key] = { askingPrice: 5_000_000 + i, notes: 'x'.repeat(200) };
  }

  const pruned = pruneAndCapSnapshotState(overCapHashes, overCapMeta);
  assert.equal(pruned.recordCount, MAX_SNAPSHOT_RECORD_HASHES);
  assert.equal(Object.keys(pruned.recordHashes).length, MAX_SNAPSHOT_RECORD_HASHES);
  assert.equal(pruned.truncated, true);
  const serializedBytes = Buffer.byteLength(JSON.stringify(pruned), 'utf8');
  assert.ok(
    serializedBytes < 512 * 1024,
    `Expected capped snapshot well below 1 MiB, got ${serializedBytes} bytes`
  );

  // Also verify live run prunes stale keys and writes 64-char SHA-256 hashes
  let activeCaseIds = ['BP-OLD-1', 'BP-KEEP-1'];
  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        features: activeCaseIds.map((id) => ({
          attributes: { Case_ID: id, ERF_Number: '1234', Suburb: 'CAMPS BAY' },
          geometry: { x: 18.378, y: -33.952 },
        })),
      }),
      { status: 200 }
    )) as typeof fetch;

  const { adapter, snapshots, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-prune',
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

  await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl,
    now: () => new Date('2026-12-28T06:00:00.000Z'),
  });
  const snapId = buildSnapshotId('wl-prune', 'building_plans');
  const snap1 = snapshots.get(snapId);
  assert.ok(snap1);
  assert.equal(snap1.schemaVersion, MONITOR_SNAPSHOT_SCHEMA_VERSION);
  assert.equal(snap1.records, undefined);
  assert.equal(Object.keys(snap1.recordHashes).length, 2);
  for (const hash of Object.values(snap1.recordHashes)) {
    assert.match(hash, /^[0-9a-f]{64}$/, 'Snapshot recordHash must be 64-char lowercase SHA-256');
  }
  for (const log of matchLogs) {
    assert.match(String(log.changeHash), /^[0-9a-f]{64}$/, 'Match log changeHash must be 64-char SHA-256');
  }

  // Next day: BP-OLD-1 disappears -> stale key must be pruned from snapshot
  activeCaseIds = ['BP-KEEP-1'];
  await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl,
    now: () => new Date('2026-12-29T07:00:00.000Z'),
  });
  const snap2 = snapshots.get(snapId);
  assert.ok(snap2);
  assert.deepEqual(Object.keys(snap2.recordHashes), ['bp:BP-KEEP-1']);
});

test('migrates legacy v1 snapshot records and legacy watchlist_monitor_state without duplicate alerts', async () => {
  const bpRecord = {
    recordKey: 'bp:BP-MIG-1',
    erfNumber: '1234',
    allotmentArea: 'CAMPS BAY',
    fields: {
      caseId: 'BP-MIG-1',
      caseType: null,
      workDescription: null,
      submissionDate: null,
      approvalDate: '2026-12-20',
      commencementDate: null,
      completionDate: null,
      buildingWorkValue: null,
    },
  };
  const bpHash = computeNormalizedRecordHash(bpRecord);

  const fetchImpl = (async () =>
    new Response(
      JSON.stringify({
        features: [
          {
            attributes: {
              Case_ID: 'BP-MIG-1',
              ERF_Number: '1234',
              Suburb: 'CAMPS BAY',
              Approval_Date: '2026-12-20',
            },
            geometry: { x: 18.378, y: -33.952 },
          },
        ],
      }),
      { status: 200 }
    )) as typeof fetch;

  const snapIdLegacyV1 = buildSnapshotId('wl-v1', 'building_plans');
  const { adapter, snapshots, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-v1',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans'],
          spatialAoi: CAMPS_BAY_POLYGON_AOI,
        },
      },
      {
        id: 'wl-legacy-state',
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
    snapshots: {
      [snapIdLegacyV1]: {
        watchlistId: 'wl-v1',
        ownerUid: 'user-1',
        register: 'building_plans',
        recordHashes: undefined as unknown as Record<string, string>,
        records: { 'bp:BP-MIG-1': bpRecord },
        lastRunAt: '2026-12-27T06:00:00.000Z',
        lastSuccessAt: '2026-12-27T06:00:00.000Z',
        status: 'ok',
      },
    },
  });

  adapter.getLegacyMonitorState = async (watchlistId: string) => {
    if (watchlistId === 'wl-legacy-state') {
      return {
        watchlistId,
        ownerUid: 'user-1',
        lastCheckedAt: '2026-12-27T06:00:00.000Z',
        recordHashes: {
          'bp:BP-MIG-1': bpHash,
        },
      };
    }
    return null;
  };

  const summary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    fetchImpl,
    now: () => new Date('2026-12-29T07:00:00.000Z'),
  });

  assert.equal(summary.alertsWritten, 0, 'Unchanged migrated records must emit 0 duplicate alerts');
  assert.equal(matchLogs.length, 0);
  const migratedSnap = snapshots.get(buildSnapshotId('wl-legacy-state', 'building_plans'));
  assert.ok(migratedSnap);
  assert.equal(migratedSnap.recordHashes['bp:BP-MIG-1'], bpHash);
});

test('commits match_logs BEFORE saveSnapshot and isolates catch-block saveSnapshot failures from sibling watchlists', async () => {
  const opOrder: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const urlStr = String(input);
    if (urlStr.includes('fail-endpoint')) {
      return new Response('Upstream error', { status: 502 });
    }
    return new Response(
      JSON.stringify({
        features: [
          {
            attributes: { Case_ID: 'BP-ORDER-1', ERF_Number: '1234', Suburb: 'CAMPS BAY' },
            geometry: { x: 18.378, y: -33.952 },
          },
        ],
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const { adapter, snapshots, matchLogs } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-failing-catch',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans'],
          spatialAoi: CAMPS_BAY_POLYGON_AOI,
        },
      },
      {
        id: 'wl-sibling-ok',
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

  const origCommit = adapter.commitMatchLogs;
  const origSave = adapter.saveSnapshot;
  let callCount = 0;

  adapter.commitMatchLogs = async (entries) => {
    opOrder.push(`commit:${String(entries[0]?.watchlistId ?? '')}`);
    await origCommit(entries);
  };
  adapter.saveSnapshot = async (snapshotId, snapshot) => {
    opOrder.push(`save:${snapshot.watchlistId}:${snapshot.status}`);
    if (snapshot.watchlistId === 'wl-failing-catch') {
      throw new Error('Simulated Firestore write failure in catch block');
    }
    await origSave(snapshotId, snapshot);
  };

  const summary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    maxConcurrentWatchlists: 2,
    fetchImpl: (async (input: RequestInfo | URL) => {
      callCount += 1;
      if (callCount === 1) {
        return new Response('Bad Gateway', { status: 502 });
      }
      return fetchImpl(input);
    }) as typeof fetch,
    now: () => new Date('2026-12-29T07:00:00.000Z'),
  });

  assert.equal(summary.evaluatedWatchlists, 2);
  assert.equal(summary.upstreamErrors, 1);
  assert.equal(summary.alertsWritten, 1, 'Sibling watchlist must still write its alert');
  assert.equal(matchLogs.length, 1);
  assert.ok(snapshots.has(buildSnapshotId('wl-sibling-ok', 'building_plans')));

  const commitIdx = opOrder.indexOf('commit:wl-sibling-ok');
  const saveIdx = opOrder.indexOf('save:wl-sibling-ok:ok');
  assert.ok(commitIdx >= 0 && saveIdx > commitIdx, `Expected commit before save, got: ${opOrder.join(', ')}`);
});

test('Firestore adapter uses deterministic match_logs IDs and FieldPath.documentId() pagination', async () => {
  const writtenIds: string[] = [];
  let capturedOrderBy: unknown;
  let capturedStartAfter: unknown;

  const mockDb: any = {
    collection(name: string) {
      if (name === 'match_logs') {
        return {
          doc(id?: string) {
            assert.ok(id && id.startsWith('ml_'), `Expected deterministic ml_ doc ID, got: ${String(id)}`);
            return { id };
          },
        };
      }
      if (name === 'watchlists') {
        const queryObj = {
          orderBy(field: unknown) {
            capturedOrderBy = field;
            return queryObj;
          },
          limit() {
            return queryObj;
          },
          startAfter(cursor: unknown) {
            capturedStartAfter = cursor;
            return queryObj;
          },
          async get() {
            return {
              docs: [
                { id: 'wl-3', data: () => ({ ownerUid: 'u1' }) },
                { id: 'wl-4', data: () => ({ ownerUid: 'u1' }) },
              ],
            };
          },
        };
        return queryObj;
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
    batch() {
      const staged: string[] = [];
      return {
        set(ref: { id: string }) {
          staged.push(ref.id);
        },
        async commit() {
          writtenIds.push(...staged);
        },
      };
    },
  };

  const adapter = createSpatialMonitoringFirestoreAdapter(mockDb);
  const entry = {
    watchlistId: 'wl-1',
    sourceRegister: 'building_plans',
    erfNumber: '1234',
    changeHash: 'b'.repeat(64),
  };
  await adapter.commitMatchLogs([entry]);
  await adapter.commitMatchLogs([entry]);

  assert.equal(writtenIds.length, 2);
  assert.equal(writtenIds[0], writtenIds[1], 'Repeated commits must use identical deterministic doc ID');
  assert.equal(writtenIds[0], buildDeterministicMatchLogId(entry));

  const page = await adapter.getWatchlistsPage!(1, 'wl-2-deleted');
  assert.ok(capturedOrderBy, 'getWatchlistsPage must orderBy FieldPath.documentId()');
  assert.equal(capturedStartAfter, 'wl-2-deleted', 'startAfter must pass raw cursor string so deleted cursors resume cleanly');
  assert.equal(page.docs.length, 1);
  assert.equal(page.docs[0].id, 'wl-3');
  assert.equal(page.nextCursor, 'wl-3');
});

test('runScheduledSpatialMonitoring stops cleanly with resumable nextCursor when wall-clock budget expires', async () => {
  let fakeNowMs = Date.parse('2026-12-29T07:00:00.000Z');
  const { adapter } = createInMemoryAdapter({
    watchlists: [
      {
        id: 'wl-1',
        data: {
          ownerUid: 'user-1',
          alertsEnabled: true,
          monitoringCadence: 'daily',
          monitoredRegisters: ['building_plans'],
          spatialAoi: CAMPS_BAY_POLYGON_AOI,
        },
      },
      {
        id: 'wl-2',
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

  const summary = await runScheduledSpatialMonitoring({
    dbAdapter: adapter,
    maxConcurrentWatchlists: 1,
    timeBudgetMs: 1_000,
    now: () => new Date(fakeNowMs),
    fetchImpl: (async () => {
      fakeNowMs += 1_500; // Exhaust budget after first watchlist wave
      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    }) as typeof fetch,
  });

  assert.equal(summary.evaluatedWatchlists, 1);
  assert.equal(summary.budgetExhausted, true);
  assert.equal(summary.nextCursor, 'wl-1');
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
        schemaVersion: MONITOR_SNAPSHOT_SCHEMA_VERSION,
        watchlistId: wlId,
        ownerUid: `user-${i % 4}`,
        tenantId: 'tenant-non-due',
        register,
        recordHashes: {},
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
                  ERF_Number: '1234',
                  Suburb: 'CAMPS BAY',
                  Case_Type: 'New Building',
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
    elapsedMs < 110,
    `Expected parallel 40ms register polls to complete well under serial 120ms, took ${elapsedMs.toFixed(1)}ms`
  );

  // Partial failure isolation: building_plans returns 504 while hpoz_gazette succeeds
  const priorBpHash = computeNormalizedRecordHash({
    recordKey: 'bp:prior',
    erfNumber: '1234',
    allotmentArea: 'CAMPS BAY',
    fields: { caseId: 'prior' },
  });
  const priorBpBaseline: MonitorSnapshotDoc = {
    schemaVersion: MONITOR_SNAPSHOT_SCHEMA_VERSION,
    watchlistId: 'wl-partial',
    ownerUid: 'user-par',
    tenantId: 'tenant-par',
    register: 'building_plans',
    recordHashes: {
      'bp:prior': priorBpHash,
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
      if (urlStr.includes('Building_Plan_Approvals')) {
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
  assert.deepEqual(partial.snapshots.get(bpSnapId)?.recordHashes, priorBpBaseline.recordHashes);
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
