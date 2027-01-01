/**
 * ============================================================
 * FILE: src/server/services/watchlistMonitorService.test.ts
 * PURPOSE:
 *   Unit tests for bulk Firestore prefetching (`db.getAll`), bounded
 *   concurrency waves, parallel register polling, chunked `WriteBatch`
 *   commits, error isolation, and single-document fallback behavior in
 *   `watchlistMonitorService.ts` on top of the unified spatial monitoring
 *   core (`watchlist_monitor_snapshots`).
 *
 * RESPONSIBILITIES:
 *   - Verify 50-watchlist batch runs perform at most 2 bulk `db.getAll`
 *     reads (`users` and `watchlist_monitor_snapshots`) before ArcGIS polling.
 *   - Verify `commitWatchlistResults` respects the 500-operation Firestore
 *     `WriteBatch` limit, keeps logs + snapshots atomic when <= 500 ops, and
 *     commits logs strictly before snapshots when > 500 ops.
 *   - Verify bounded concurrency across watchlists, parallel register
 *     polling per watchlist, deterministic ordering, wave flushing, error
 *     isolation, and fallback compatibility for stores without bulk methods.
 *
 * ARCHITECTURE ROLE:
 *   Automated service contract & performance-invariant test suite.
 *
 * KEY ELEMENTS:
 *   - Mock Firestore harness tracking `getAll`, `doc().get()`, and `WriteBatch`
 *   - Service-level tests for `runBatchWatchlistMonitor`, `runUserWatchlistMonitor`,
 *     and `createFirestoreWatchlistMonitorStore`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - firebase-admin/firestore (Firestore type)
 *   - ./watchlistMonitorService.ts
 *
 * DATA FLOW:
 *   Input:  Seeded watchlists, users, monitor snapshots, stubbed fetch
 *   Output: Verified RPC counts, WriteBatch operation groupings, and summaries
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated test harness and assertions for unified
 *     `watchlist_monitor_snapshots` / `coct_property_zoning` schema (#1999)
 *     and added 499-log + 2-snapshot boundary test.
 *   - 2026-12-30: Initial test suite for bulk prefetch and batched commits.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Firestore } from 'firebase-admin/firestore';
import {
  FIRESTORE_BATCH_WRITE_LIMIT,
  buildSnapshotId,
  createFirestoreWatchlistMonitorStore,
  runBatchWatchlistMonitor,
  runUserWatchlistMonitor,
  type MonitorMatchLogEntry,
  type StoredWatchlist,
  type WatchlistMonitorSnapshotDoc,
  type WatchlistMonitorStore,
} from './watchlistMonitorService.ts';

interface MockBatchOp {
  collection: string;
  id: string;
  data: Record<string, unknown>;
  options?: { merge?: boolean };
}

interface MockFirestoreHarness {
  db: Firestore;
  getAllCalls: Array<{ collections: string[]; ids: string[] }>;
  singleDocGetCalls: Array<{ collection: string; id: string }>;
  committedBatches: MockBatchOp[][];
  matchLogs: MonitorMatchLogEntry[];
  snapshots: Map<string, WatchlistMonitorSnapshotDoc>;
  setFailOnCommitNumber: (commitNumber: number | null, message?: string) => void;
}

function createMockFirestore(seed: {
  watchlists: StoredWatchlist[];
  users: Record<string, { tenantId?: string | null }>;
  snapshots?: Record<string, WatchlistMonitorSnapshotDoc>;
}): MockFirestoreHarness {
  const watchlists = new Map<string, StoredWatchlist>(
    seed.watchlists.map((w) => [w.id, w]),
  );
  const users = new Map<string, { tenantId?: string | null }>(Object.entries(seed.users));
  const snapshots = new Map<string, WatchlistMonitorSnapshotDoc>(
    Object.entries(seed.snapshots ?? {}),
  );
  const matchLogs: MonitorMatchLogEntry[] = [];

  const getAllCalls: Array<{ collections: string[]; ids: string[] }> = [];
  const singleDocGetCalls: Array<{ collection: string; id: string }> = [];
  const committedBatches: MockBatchOp[][] = [];

  let autoDocSeq = 0;
  let totalCommitAttempts = 0;
  let failOnCommitNumber: number | null = null;
  let failMessage = 'Simulated Firestore commit failure';

  const makeDocRef = (collectionName: string, docId?: string) => {
    const id = docId ?? `auto-${++autoDocSeq}`;
    return {
      __collection: collectionName,
      id,
      get: async () => {
        singleDocGetCalls.push({ collection: collectionName, id });
        return readDocSnap(collectionName, id);
      },
      set: async (data: Record<string, unknown>) => {
        if (collectionName === 'watchlist_monitor_snapshots') {
          snapshots.set(id, data as unknown as WatchlistMonitorSnapshotDoc);
        }
      },
    };
  };

  const readDocSnap = (collectionName: string, id: string) => {
    if (collectionName === 'users') {
      const data = users.get(id);
      return { id, exists: data !== undefined, data: () => data };
    }
    if (collectionName === 'watchlist_monitor_snapshots') {
      const data = snapshots.get(id);
      return { id, exists: data !== undefined, data: () => data };
    }
    if (collectionName === 'watchlists') {
      const data = watchlists.get(id);
      return { id, exists: data !== undefined, data: () => data };
    }
    return { id, exists: false, data: () => undefined };
  };

  const db = {
    collection: (collectionName: string) => ({
      doc: (id?: string) => makeDocRef(collectionName, id),
      where: (field: string, _op: string, value: unknown) => {
        const makeQuery = (limitCount?: number, startAfterId?: string) => ({
          orderBy: () => makeQuery(limitCount, startAfterId),
          limit: (n: number) => makeQuery(n, startAfterId),
          startAfter: (cursor: unknown) => {
            const cursorId =
              typeof cursor === 'string'
                ? cursor
                : cursor && typeof cursor === 'object' && 'id' in cursor
                  ? String((cursor as { id: string }).id)
                  : undefined;
            return makeQuery(limitCount, cursorId);
          },
          get: async () => {
            if (collectionName === 'match_logs' && field === 'watchlistId') {
              let matched = matchLogs
                .filter((m) => m.watchlistId === value)
                .map((m, idx) => ({ id: `ml_${idx}`, exists: true, data: () => m }));
              if (startAfterId) {
                const idx = matched.findIndex((m) => m.id === startAfterId);
                matched = idx >= 0 ? matched.slice(idx + 1) : matched;
              }
              if (typeof limitCount === 'number') {
                matched = matched.slice(0, limitCount);
              }
              return { docs: matched };
            }
            if (collectionName !== 'watchlists') {
              return { docs: [] };
            }
            let list = Array.from(watchlists.values()).filter((w) => {
              if (field === 'ownerUid') return w.ownerUid === value;
              if (field === 'alertsEnabled') return w.alertsEnabled === value;
              return true;
            });
            list = list.sort((a, b) => a.id.localeCompare(b.id));
            if (startAfterId) {
              const idx = list.findIndex((w) => w.id === startAfterId);
              list = idx >= 0 ? list.slice(idx + 1) : list;
            }
            if (typeof limitCount === 'number') {
              list = list.slice(0, limitCount);
            }
            return {
              docs: list.map((w) => ({ id: w.id, exists: true, data: () => w })),
            };
          },
        });
        return makeQuery();
      },
    }),
    getAll: async (...refs: Array<{ __collection: string; id: string }>) => {
      getAllCalls.push({
        collections: Array.from(new Set(refs.map((r) => r.__collection))),
        ids: refs.map((r) => r.id),
      });
      return refs.map((r) => readDocSnap(r.__collection, r.id));
    },
    batch: () => {
      const ops: MockBatchOp[] = [];
      return {
        set: (
          ref: { __collection: string; id: string },
          data: Record<string, unknown>,
          options?: { merge?: boolean },
        ) => {
          ops.push({ collection: ref.__collection, id: ref.id, data, options });
        },
        commit: async () => {
          totalCommitAttempts += 1;
          if (failOnCommitNumber !== null && totalCommitAttempts === failOnCommitNumber) {
            throw new Error(failMessage);
          }
          assert.ok(
            ops.length <= FIRESTORE_BATCH_WRITE_LIMIT,
            `WriteBatch exceeded Firestore 500-op limit: ${ops.length}`,
          );
          committedBatches.push([...ops]);
          for (const op of ops) {
            if (op.collection === 'match_logs') {
              matchLogs.push(op.data as unknown as MonitorMatchLogEntry);
            } else if (op.collection === 'watchlist_monitor_snapshots') {
              snapshots.set(op.id, op.data as unknown as WatchlistMonitorSnapshotDoc);
            }
          }
        },
      };
    },
  } as unknown as Firestore;

  return {
    db,
    getAllCalls,
    singleDocGetCalls,
    committedBatches,
    matchLogs,
    snapshots,
    setFailOnCommitNumber: (commitNumber, message) => {
      failOnCommitNumber = commitNumber;
      if (message) failMessage = message;
    },
  };
}

function createStubArcGisFetch(options?: {
  delayMs?: number;
  bpDelayMs?: number;
  zoningDelayMs?: number;
  failRegisters?: Set<'building_plans' | 'zoning'>;
  onFetchStart?: (url: string) => void;
  onFetchEnd?: (url: string) => void;
}): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    options?.onFetchStart?.(url);
    try {
      const isBp = url.includes('Building_Plan_Approvals');
      const isZoning = url.includes('/Zoning/FeatureServer/0/query');
      const isParcels = url.includes('/Property/FeatureServer/0/query');

      const delay = isBp
        ? (options?.bpDelayMs ?? options?.delayMs ?? 0)
        : isZoning
          ? (options?.zoningDelayMs ?? options?.delayMs ?? 0)
          : (options?.delayMs ?? 0);

      if (delay > 0) {
        await new Promise((resolve) => setTimeout(resolve, delay));
      }

      if (isBp) {
        if (options?.failRegisters?.has('building_plans')) {
          return new Response('Upstream error', { status: 500 });
        }
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  Case_ID: 'BP-2026-100',
                  ERF_Number: 1234,
                  Suburb: 'CAMPS BAY',
                  Case_Type: 'Building Plan',
                  Type_of_Work_Description: 'Alterations',
                  Submission_Date: Date.UTC(2026, 4, 10),
                  Approval_Date: Date.UTC(2026, 5, 15),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (isZoning) {
        if (options?.failRegisters?.has('zoning')) {
          return new Response('Upstream error', { status: 500 });
        }
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 77,
                geometry: { type: 'Point', coordinates: [18.38, -33.95] },
                properties: {
                  OBJECTID: 77,
                  SL_LAND_PRCL_KEY: 'PRCL-99',
                  LU_IZNG_CD_KEY: 'GR4',
                  INT_ZONE_DESC: 'General Residential Subzone 4',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
        );
      }

      if (isParcels) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: { type: 'Point', coordinates: [18.38, -33.95] },
                properties: {
                  SL_LAND_PRCL_KEY: 'PRCL-99',
                  PRTY_NMBR: '1234',
                  OFC_SBRB_NAME: 'CAMPS BAY',
                  ZONING: 'GR4',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/geo+json' } },
        );
      }

      return new Response(JSON.stringify({ features: [] }), { status: 200 });
    } finally {
      options?.onFetchEnd?.(url);
    }
  }) as typeof fetch;
}

function makeMatchLogEntry(watchlistId: string, index: number): MonitorMatchLogEntry {
  return {
    watchlistId,
    ownerUid: 'owner-1',
    tenantId: 'tenant-1',
    erfNumber: String(1000 + index),
    allotmentArea: 'CAMPS BAY',
    matchedAt: '2026-12-30T10:00:00.000Z',
    read: false,
    sourceRegister: 'building_plans',
    changeSummary: `New building plan (BP-${index})`,
    retrievedAt: '2026-12-30T10:00:00.000Z',
    changeHash: `hash-${index}`,
  };
}

function makeSnapshotWrite(
  watchlistId: string,
  register: 'building_plans' | 'coct_property_zoning' = 'building_plans',
) {
  return {
    snapshotId: buildSnapshotId(watchlistId, register),
    snapshot: {
      watchlistId,
      ownerUid: 'owner-1',
      tenantId: 'tenant-1',
      register,
      records: {
        [`bp:BP-${watchlistId}`]: {
          recordKey: `bp:BP-${watchlistId}`,
          erfNumber: '1234',
          allotmentArea: 'CAMPS BAY',
          fields: { caseId: `BP-${watchlistId}` },
        },
      },
      lastRunAt: '2026-12-30T10:00:00.000Z',
      lastSuccessAt: '2026-12-30T10:00:00.000Z',
      lastError: null,
      status: 'ok' as const,
    },
  };
}

describe('Watchlist monitor bulk prefetch & batched commits', () => {
  it('prefetches 50 distinct owners and monitor snapshots in 2 bulk db.getAll calls and commits in chunked WriteBatches', async () => {
    const watchlists: StoredWatchlist[] = [];
    const users: Record<string, { tenantId: string }> = {};

    for (let i = 0; i < 50; i += 1) {
      const idx = String(i).padStart(2, '0');
      const ownerUid = `owner-${idx}`;
      watchlists.push({
        id: `wl-${idx}`,
        ownerUid,
        name: `Watchlist ${idx}`,
        alertsEnabled: true,
        filters: {
          bbox: [18.36, -33.97, 18.40, -33.93],
          externalRegisters: ['building_plans', 'zoning'],
        },
      });
      users[ownerUid] = { tenantId: `tenant-${idx}` };
    }

    const harness = createMockFirestore({ watchlists, users });
    const store = createFirestoreWatchlistMonitorStore(harness.db);

    const summary = await runBatchWatchlistMonitor(
      { limit: 50 },
      {
        store,
        fetchImpl: createStubArcGisFetch(),
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      },
    );

    assert.equal(summary.processed, 50);
    assert.equal(summary.errors.length, 0);
    assert.equal(summary.results.length, 50);
    assert.equal(summary.createdMatchLogs, 100);
    assert.deepEqual(
      summary.results.map((r) => r.watchlistId),
      watchlists.map((w) => w.id),
      'Results must preserve deterministic input order',
    );

    // Exactly 2 bulk db.getAll calls (users + watchlist_monitor_snapshots), 0 single-doc gets
    assert.equal(harness.singleDocGetCalls.length, 0);
    assert.equal(harness.getAllCalls.length, 2);
    const byCollection = new Map(harness.getAllCalls.map((c) => [c.collections[0], c.ids.length]));
    assert.equal(byCollection.get('users'), 50);
    assert.equal(byCollection.get('watchlist_monitor_snapshots'), 100);

    // 50 watchlists / concurrency 5 = 10 waves = 10 WriteBatch commits (down from 150)
    assert.equal(harness.committedBatches.length, 10);
    assert.equal(harness.matchLogs.length, 100);
    assert.equal(harness.snapshots.size, 100);
    assert.equal(harness.matchLogs[0].tenantId, 'tenant-00');
    assert.equal(harness.matchLogs[0].sourceRegister, 'building_plans');
    assert.equal(harness.matchLogs[1].sourceRegister, 'coct_property_zoning');

    // Second run with same store hits tenantCache (only 1 db.getAll for monitor snapshots) and creates 0 duplicates
    const secondSummary = await runBatchWatchlistMonitor(
      { limit: 50 },
      {
        store,
        fetchImpl: createStubArcGisFetch(),
        now: () => new Date('2026-12-30T10:05:00.000Z'),
      },
    );
    assert.equal(secondSummary.createdMatchLogs, 0);
    assert.equal(harness.getAllCalls.length, 3);
    assert.deepEqual(harness.getAllCalls[2].collections, ['watchlist_monitor_snapshots']);
  });

  it('prefetches monitor snapshots in bulk for runUserWatchlistMonitor and commits in a single batch', async () => {
    const watchlists: StoredWatchlist[] = [
      {
        id: 'wl-1',
        ownerUid: 'alice',
        name: 'WL 1',
        alertsEnabled: true,
        filters: { bbox: [18.36, -33.97, 18.40, -33.93] },
      },
      {
        id: 'wl-2-nobbox',
        ownerUid: 'alice',
        name: 'WL 2 No BBox',
        alertsEnabled: true,
        filters: {},
      },
      {
        id: 'wl-3',
        ownerUid: 'alice',
        name: 'WL 3',
        alertsEnabled: true,
        filters: { bbox: [18.36, -33.97, 18.40, -33.93] },
      },
    ];

    const harness = createMockFirestore({
      watchlists,
      users: { alice: { tenantId: 'tenant-alice' } },
    });
    const store = createFirestoreWatchlistMonitorStore(harness.db);

    const summary = await runUserWatchlistMonitor(
      { ownerUid: 'alice' },
      {
        store,
        fetchImpl: createStubArcGisFetch(),
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      },
    );

    assert.equal(summary.checkedWatchlists, 2);
    assert.equal(summary.createdMatchLogs, 4);
    assert.deepEqual(
      summary.results.map((r) => ({ id: r.watchlistId, skipped: r.skipped })),
      [
        { id: 'wl-1', skipped: false },
        { id: 'wl-2-nobbox', skipped: true },
        { id: 'wl-3', skipped: false },
      ],
    );
    assert.equal(harness.getAllCalls.length, 2);
    assert.equal(harness.committedBatches.length, 1);
    assert.equal(harness.committedBatches[0].length, 8); // 4 match_logs + 4 monitor snapshots
  });

  it('keeps logs and snapshots atomic within 500-op WriteBatches and commits logs strictly before snapshots when a watchlist exceeds 500 ops', async () => {
    // Case A: two watchlists with 300 logs + 1 snapshot each (301 ops each) -> 2 batches of 301 ops
    const harnessA = createMockFirestore({ watchlists: [], users: {} });
    const storeA = createFirestoreWatchlistMonitorStore(harnessA.db);
    assert.ok(storeA.commitWatchlistResults);

    await storeA.commitWatchlistResults([
      {
        entries: Array.from({ length: 300 }, (_, i) => makeMatchLogEntry('wl-a', i)),
        snapshots: [makeSnapshotWrite('wl-a')],
      },
      {
        entries: Array.from({ length: 300 }, (_, i) => makeMatchLogEntry('wl-b', i)),
        snapshots: [makeSnapshotWrite('wl-b')],
      },
    ]);

    assert.equal(harnessA.committedBatches.length, 2);
    assert.equal(harnessA.committedBatches[0].length, 301);
    assert.equal(harnessA.committedBatches[1].length, 301);
    assert.ok(
      harnessA.committedBatches[0][0].id.startsWith('ml_'),
      'commitWatchlistResults must write deterministic ml_* match_logs document IDs',
    );
    assert.equal(harnessA.committedBatches[0][300].collection, 'watchlist_monitor_snapshots');
    assert.equal(harnessA.committedBatches[0][300].id, buildSnapshotId('wl-a', 'building_plans'));
    assert.equal(
      harnessA.committedBatches[0][300].options,
      undefined,
      'commitWatchlistResults must overwrite monitor snapshot without { merge: true }',
    );
    assert.equal(harnessA.committedBatches[1][300].collection, 'watchlist_monitor_snapshots');
    assert.equal(harnessA.committedBatches[1][300].id, buildSnapshotId('wl-b', 'building_plans'));

    // Case B: single watchlist with 650 logs + 2 snapshots (652 ops) -> batch 1: 500 logs, batch 2: 150 logs + 2 snapshots
    const harnessB = createMockFirestore({ watchlists: [], users: {} });
    const storeB = createFirestoreWatchlistMonitorStore(harnessB.db);
    assert.ok(storeB.commitWatchlistResults);

    await storeB.commitWatchlistResults([
      {
        entries: Array.from({ length: 650 }, (_, i) => makeMatchLogEntry('wl-big', i)),
        snapshots: [
          makeSnapshotWrite('wl-big', 'building_plans'),
          makeSnapshotWrite('wl-big', 'coct_property_zoning'),
        ],
      },
    ]);

    assert.equal(harnessB.committedBatches.length, 2);
    assert.equal(harnessB.committedBatches[0].length, 500);
    assert.ok(harnessB.committedBatches[0].every((op) => op.collection === 'match_logs'));
    assert.equal(harnessB.committedBatches[1].length, 152);
    assert.equal(harnessB.committedBatches[1][150].collection, 'watchlist_monitor_snapshots');
    assert.equal(harnessB.committedBatches[1][151].collection, 'watchlist_monitor_snapshots');

    // Case B2: single watchlist with 499 logs + 2 snapshots (501 ops) -> batch 1: 499 logs, batch 2: 2 snapshots
    const harnessB2 = createMockFirestore({ watchlists: [], users: {} });
    const storeB2 = createFirestoreWatchlistMonitorStore(harnessB2.db);
    assert.ok(storeB2.commitWatchlistResults);

    await storeB2.commitWatchlistResults([
      {
        entries: Array.from({ length: 499 }, (_, i) => makeMatchLogEntry('wl-edge', i)),
        snapshots: [
          makeSnapshotWrite('wl-edge', 'building_plans'),
          makeSnapshotWrite('wl-edge', 'coct_property_zoning'),
        ],
      },
    ]);

    assert.equal(harnessB2.committedBatches.length, 2);
    assert.equal(harnessB2.committedBatches[0].length, 499);
    assert.ok(harnessB2.committedBatches[0].every((op) => op.collection === 'match_logs'));
    assert.equal(harnessB2.committedBatches[1].length, 2);
    assert.ok(
      harnessB2.committedBatches[1].every((op) => op.collection === 'watchlist_monitor_snapshots'),
    );

    // Case C: log batch failure prevents monitor snapshots from advancing
    const harnessC = createMockFirestore({ watchlists: [], users: {} });
    harnessC.setFailOnCommitNumber(1, 'Log chunk commit failed');
    const storeC = createFirestoreWatchlistMonitorStore(harnessC.db);
    assert.ok(storeC.commitWatchlistResults);

    await assert.rejects(
      () =>
        storeC.commitWatchlistResults!([
          {
            entries: Array.from({ length: 500 }, (_, i) => makeMatchLogEntry('wl-fail', i)),
            snapshots: [makeSnapshotWrite('wl-fail')],
          },
        ]),
      /Log chunk commit failed/,
    );
    assert.equal(harnessC.snapshots.size, 0, 'Snapshots must not be saved when log batch fails');
  });

  it('bounds watchlist concurrency and runs building_plans and coct_property_zoning concurrently with deterministic ordering', async () => {
    const watchlists: StoredWatchlist[] = Array.from({ length: 8 }, (_, i) => ({
      id: `wl-${i}`,
      ownerUid: `owner-${i}`,
      name: `WL ${i}`,
      alertsEnabled: true,
      filters: {
        bbox: [18.36, -33.97, 18.40, -33.93],
        externalRegisters: ['building_plans', 'zoning'],
      },
    }));

    const harness = createMockFirestore({
      watchlists,
      users: Object.fromEntries(watchlists.map((w) => [w.ownerUid, { tenantId: 't1' }])),
    });
    const store = createFirestoreWatchlistMonitorStore(harness.db);

    let inFlightFetches = 0;
    let peakInFlightFetches = 0;
    let bpInFlight = 0;
    let zoningInFlight = 0;
    let sawRegisterOverlap = false;

    const fetchImpl = createStubArcGisFetch({
      // Make building_plans slower than zoning to verify deterministic ordering (building_plans still first)
      bpDelayMs: 25,
      zoningDelayMs: 10,
      onFetchStart: (url) => {
        inFlightFetches += 1;
        peakInFlightFetches = Math.max(peakInFlightFetches, inFlightFetches);
        if (url.includes('Building_Plan_Approvals')) bpInFlight += 1;
        if (url.includes('/Zoning/FeatureServer/0/query')) zoningInFlight += 1;
        if (bpInFlight > 0 && zoningInFlight > 0) {
          sawRegisterOverlap = true;
        }
      },
      onFetchEnd: (url) => {
        inFlightFetches -= 1;
        if (url.includes('Building_Plan_Approvals')) bpInFlight -= 1;
        if (url.includes('/Zoning/FeatureServer/0/query')) zoningInFlight -= 1;
      },
    });

    const summary = await runBatchWatchlistMonitor(
      { limit: 8 },
      {
        store,
        fetchImpl,
        concurrency: 3,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      },
    );

    assert.equal(summary.results.length, 8);
    assert.ok(sawRegisterOverlap, 'Expected building_plans and zoning to run concurrently');
    // Each watchlist fires up to 3 fetches (BP + Zoning + Parcels); concurrency=3 => max 9 fetches in flight
    assert.ok(peakInFlightFetches <= 9, `Peak in-flight fetches exceeded bound: ${peakInFlightFetches}`);
    assert.ok(peakInFlightFetches > 3, `Expected concurrent watchlists, peak was ${peakInFlightFetches}`);

    // Verify building_plans always precedes coct_property_zoning in match_logs per watchlist even though BP was slower
    for (let i = 0; i < 8; i += 1) {
      const wlLogs = harness.matchLogs.filter((m) => m.watchlistId === `wl-${i}`);
      assert.deepEqual(
        wlLogs.map((m) => m.sourceRegister),
        ['building_plans', 'coct_property_zoning'],
      );
    }

    // Verify deterministic upstreamErrors ordering (building_plans before coct_property_zoning)
    const errSummary = await runBatchWatchlistMonitor(
      { limit: 1 },
      {
        store,
        fetchImpl: createStubArcGisFetch({
          bpDelayMs: 20,
          zoningDelayMs: 5,
          failRegisters: new Set(['building_plans', 'zoning']),
        }),
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      },
    );
    assert.equal(errSummary.results[0].upstreamErrors.length, 2);
    assert.ok(errSummary.results[0].upstreamErrors[0].startsWith('building_plans:'));
    assert.ok(errSummary.results[0].upstreamErrors[1].startsWith('coct_property_zoning:'));
  });

  it('flushes completed waves before later waves fail and skips invalid watchlists without blocking valid ones in batch mode', async () => {
    const watchlists: StoredWatchlist[] = [
      {
        id: 'wl-1',
        ownerUid: 'u1',
        name: 'WL 1',
        alertsEnabled: true,
        filters: { bbox: [18.36, -33.97, 18.40, -33.93] },
      },
      {
        id: 'wl-2-invalid',
        ownerUid: 'u2',
        name: 'WL 2 Invalid',
        alertsEnabled: true,
        filters: { bbox: [0, 0, 0, 0] },
      },
      {
        id: 'wl-3',
        ownerUid: 'u3',
        name: 'WL 3',
        alertsEnabled: true,
        filters: { bbox: [18.36, -33.97, 18.40, -33.93] },
      },
      {
        id: 'wl-4',
        ownerUid: 'u4',
        name: 'WL 4',
        alertsEnabled: true,
        filters: { bbox: [18.36, -33.97, 18.40, -33.93] },
      },
    ];

    const harness = createMockFirestore({
      watchlists,
      users: {
        u1: { tenantId: 't1' },
        u2: { tenantId: 't2' },
        u3: { tenantId: 't3' },
        u4: { tenantId: 't4' },
      },
    });
    // Wave 1 (wl-1, wl-2-invalid) commits on attempt 1; wave 2 (wl-3, wl-4) fails on attempt 2
    harness.setFailOnCommitNumber(2, 'Wave 2 commit timeout');
    const store = createFirestoreWatchlistMonitorStore(harness.db);

    const summary = await runBatchWatchlistMonitor(
      { limit: 10 },
      {
        store,
        fetchImpl: createStubArcGisFetch(),
        concurrency: 2,
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      },
    );

    // Wave 1's valid watchlist committed and survived wave 2's failure; wl-2-invalid skipped cleanly
    assert.deepEqual(
      summary.results.map((r) => ({
        id: r.watchlistId,
        skipped: r.skipped,
        skipReason: r.skipReason ?? null,
      })),
      [
        { id: 'wl-1', skipped: false, skipReason: null },
        { id: 'wl-2-invalid', skipped: true, skipReason: 'invalid_aoi' },
      ],
    );
    assert.ok(harness.snapshots.has(buildSnapshotId('wl-1', 'building_plans')));
    assert.ok(!harness.snapshots.has(buildSnapshotId('wl-3', 'building_plans')));
    assert.ok(!harness.snapshots.has(buildSnapshotId('wl-4', 'building_plans')));

    // Wave 2 commit failures recorded in deterministic order
    assert.deepEqual(
      summary.errors.map((e) => e.watchlistId),
      ['wl-3', 'wl-4'],
    );
    assert.match(summary.errors[0].error, /Wave 2 commit timeout/);
  });

  it('falls back cleanly to single-document store methods and does not advance snapshots when commitMatchLogs fails', async () => {
    const watchlists: StoredWatchlist[] = [
      {
        id: 'wl-ok',
        ownerUid: 'alice',
        name: 'WL OK',
        alertsEnabled: true,
        filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
      },
      {
        id: 'wl-log-fail',
        ownerUid: 'bob',
        name: 'WL Fail',
        alertsEnabled: true,
        filters: { bbox: [18.36, -33.97, 18.40, -33.93], externalRegisters: ['building_plans'] },
      },
    ];

    const savedSnapshots = new Map<string, WatchlistMonitorSnapshotDoc>();
    const savedLogs: MonitorMatchLogEntry[] = [];
    let tenantCalls = 0;
    let snapshotCalls = 0;

    // Intentionally omit getUserTenantIds, getSnapshots, commitWatchlistResults
    const fallbackStore: WatchlistMonitorStore = {
      getWatchlistById: async (id) => watchlists.find((w) => w.id === id) ?? null,
      getWatchlistsByOwner: async (ownerUid) => watchlists.filter((w) => w.ownerUid === ownerUid),
      listAlertEnabledWatchlistsBatch: async () => ({ watchlists, nextCursor: null }),
      getUserTenantId: async (ownerUid) => {
        tenantCalls += 1;
        return ownerUid === 'alice' ? 'tenant-a' : 'tenant-b';
      },
      getSnapshot: async (snapshotId) => {
        snapshotCalls += 1;
        return savedSnapshots.get(snapshotId) ?? null;
      },
      saveSnapshot: async (snapshotId, snapshot) => {
        savedSnapshots.set(snapshotId, snapshot);
      },
      commitMatchLogs: async (entries) => {
        if (entries.some((e) => e.watchlistId === 'wl-log-fail')) {
          throw new Error('Fallback log write failed');
        }
        savedLogs.push(...entries);
      },
    };

    const summary = await runBatchWatchlistMonitor(
      { limit: 10 },
      {
        store: fallbackStore,
        fetchImpl: createStubArcGisFetch(),
        now: () => new Date('2026-12-30T10:00:00.000Z'),
      },
    );

    assert.equal(tenantCalls, 2);
    assert.equal(snapshotCalls, 2);
    assert.deepEqual(
      summary.results.map((r) => r.watchlistId),
      ['wl-ok'],
    );
    assert.deepEqual(
      summary.errors.map((e) => e.watchlistId),
      ['wl-log-fail'],
    );
    assert.equal(savedLogs.length, 1);
    assert.ok(savedSnapshots.has(buildSnapshotId('wl-ok', 'building_plans')));
    assert.ok(
      !savedSnapshots.has(buildSnapshotId('wl-log-fail', 'building_plans')),
      'Fallback must not save monitor snapshot when commitMatchLogs fails',
    );
  });
});
