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
 *   - 2026-12-29: Initial test suite for scheduled spatial monitoring agents.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as functionsIndex from '../functions/src/index.js';
import {
  assertAllowedOutboundHost,
  buildSnapshotId,
  createSpatialMonitoringFirestoreAdapter,
  runScheduledSpatialMonitoring,
  type MonitorSnapshotDoc,
  type SpatialMonitoringDbAdapter,
} from '../functions/src/spatialMonitoringAgent.js';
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
              attributes: { Case_ID: 'BP-LEGACY-1', ERF_Number: '444', Suburb: 'CAMPS BAY' },
              geometry: { x: 18.38, y: -33.95 },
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
