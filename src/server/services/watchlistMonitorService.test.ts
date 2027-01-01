/**
 * ============================================================
 * FILE: src/server/services/watchlistMonitorService.test.ts
 * PURPOSE:
 *   Unit tests for bulk Firestore prefetching (`db.getAll`), bounded
 *   concurrency waves, parallel register polling, chunked `WriteBatch`
 *   commits, error isolation, and single-document fallback behavior in
 *   `watchlistMonitorService.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify 50-watchlist batch runs perform at most 2 bulk `db.getAll`
 *     reads (`users` and `watchlist_monitor_state`) before ArcGIS polling.
 *   - Verify `commitWatchlistResults` respects the 500-operation Firestore
 *     `WriteBatch` limit, keeps logs + state atomic when <= 500 ops, and
 *     commits logs strictly before state when > 500 ops.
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
 *   Input:  Seeded watchlists, users, monitor states, stubbed fetch
 *   Output: Verified RPC counts, WriteBatch operation groupings, and summaries
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial test suite for bulk prefetch and batched commits.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Firestore } from 'firebase-admin/firestore';
import {
  FIRESTORE_BATCH_WRITE_LIMIT,
  createFirestoreWatchlistMonitorStore,
  runBatchWatchlistMonitor,
  runUserWatchlistMonitor,
  type MonitorMatchLogEntry,
  type StoredWatchlist,
  type WatchlistMonitorStateDoc,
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
  monitorStates: Map<string, WatchlistMonitorStateDoc>;
  setFailOnCommitNumber: (commitNumber: number | null, message?: string) => void;
}

function createMockFirestore(seed: {
  watchlists: StoredWatchlist[];
  users: Record<string, { tenantId?: string | null }>;
  monitorStates?: Record<string, WatchlistMonitorStateDoc>;
}): MockFirestoreHarness {
  const watchlists = new Map<string, StoredWatchlist>(
    seed.watchlists.map((w) => [w.id, w]),
  );
  const users = new Map<string, { tenantId?: string | null }>(Object.entries(seed.users));
  const monitorStates = new Map<string, WatchlistMonitorStateDoc>(
    Object.entries(seed.monitorStates ?? {}),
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
        if (collectionName === 'watchlist_monitor_state') {
          monitorStates.set(id, data as unknown as WatchlistMonitorStateDoc);
        }
      },
    };
  };

  const readDocSnap = (collectionName: string, id: string) => {
    if (collectionName === 'users') {
      const data = users.get(id);
      return { id, exists: data !== undefined, data: () => data };
    }
    if (collectionName === 'watchlist_monitor_state') {
      const data = monitorStates.get(id);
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
          startAfter: (snap: { id: string }) => makeQuery(limitCount, snap.id),
          get: async () => {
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
            } else if (op.collection === 'watchlist_monitor_state') {
              monitorStates.set(op.id, op.data as unknown as WatchlistMonitorStateDoc);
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
    monitorStates,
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
        : isZoning || isParcels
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
                geometry: null,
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
                geometry: null,
                properties: {
                  SL_LAND_PRCL_KEY: 'PRCL-99',
                  PRTY_NMBR: '5678',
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

function makeStateDoc(watchlistId: string): WatchlistMonitorStateDoc {
  return {
    watchlistId,
    ownerUid: 'owner-1',
    lastCheckedAt: '2026-12-30T10:00:00.000Z',
    recordHashes: { [`building_plans:BP-${watchlistId}`]: 'abc123' },
  };
}

describe('Watchlist monitor bulk prefetch & batched commits', () => {
  it('prefetches 50 distinct owners and monitor states in 2 bulk db.getAll calls and commits in chunked WriteBatches', async () => {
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

    // Exactly 2 bulk db.getAll calls (users + watchlist_monitor_state), 0 single-doc gets
    assert.equal(harness.singleDocGetCalls.length, 0);
    assert.equal(harness.getAllCalls.length, 2);
    const collectionsRead = harness.getAllCalls.map((c) => c.collections[0]).sort();
    assert.deepEqual(collectionsRead, ['users', 'watchlist_monitor_state']);
    assert.equal(harness.getAllCalls[0].ids.length, 50);
    assert.equal(harness.getAllCalls[1].ids.length, 50);

    // 50 watchlists / concurrency 5 = 10 waves = 10 WriteBatch commits (down from 100)
    assert.equal(harness.committedBatches.length, 10);
    assert.equal(harness.matchLogs.length, 100);
    assert.equal(harness.monitorStates.size, 50);
    assert.equal(harness.matchLogs[0].tenantId, 'tenant-00');
    assert.equal(harness.matchLogs[0].sourceRegister, 'building_plans');
    assert.equal(harness.matchLogs[1].sourceRegister, 'zoning');

    // Second run with same store hits tenantCache (only 1 db.getAll for monitor states) and creates 0 duplicates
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
    assert.deepEqual(harness.getAllCalls[2].collections, ['watchlist_monitor_state']);
  });

  it('prefetches monitor states in bulk for runUserWatchlistMonitor and commits in a single batch', async () => {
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
    assert.equal(harness.committedBatches[0].length, 6); // 4 match_logs + 2 monitor states
  });

  it('keeps logs and state atomic within 500-op WriteBatches and commits logs strictly before state when a watchlist exceeds 500 ops', async () => {
    // Case A: two watchlists with 300 logs + 1 state each (301 ops each) -> 2 batches of 301 ops
    const harnessA = createMockFirestore({ watchlists: [], users: {} });
    const storeA = createFirestoreWatchlistMonitorStore(harnessA.db);
    assert.ok(storeA.commitWatchlistResults);

    await storeA.commitWatchlistResults([
      {
        entries: Array.from({ length: 300 }, (_, i) => makeMatchLogEntry('wl-a', i)),
        state: makeStateDoc('wl-a'),
      },
      {
        entries: Array.from({ length: 300 }, (_, i) => makeMatchLogEntry('wl-b', i)),
        state: makeStateDoc('wl-b'),
      },
    ]);

    assert.equal(harnessA.committedBatches.length, 2);
    assert.equal(harnessA.committedBatches[0].length, 301);
    assert.equal(harnessA.committedBatches[1].length, 301);
    assert.ok(
      harnessA.committedBatches[0][0].id.startsWith('ml_'),
      'commitWatchlistResults must write deterministic ml_* match_logs document IDs',
    );
    assert.equal(harnessA.committedBatches[0][300].collection, 'watchlist_monitor_state');
    assert.equal(harnessA.committedBatches[0][300].id, 'wl-a');
    assert.equal(
      harnessA.committedBatches[0][300].options,
      undefined,
      'commitWatchlistResults must overwrite monitor state without { merge: true }',
    );
    assert.equal(harnessA.committedBatches[1][300].collection, 'watchlist_monitor_state');
    assert.equal(harnessA.committedBatches[1][300].id, 'wl-b');

    // Case B: single watchlist with 650 logs + 1 state (651 ops) -> batch 1: 500 logs, batch 2: 150 logs + 1 state
    const harnessB = createMockFirestore({ watchlists: [], users: {} });
    const storeB = createFirestoreWatchlistMonitorStore(harnessB.db);
    assert.ok(storeB.commitWatchlistResults);

    await storeB.commitWatchlistResults([
      {
        entries: Array.from({ length: 650 }, (_, i) => makeMatchLogEntry('wl-big', i)),
        state: makeStateDoc('wl-big'),
      },
    ]);

    assert.equal(harnessB.committedBatches.length, 2);
    assert.equal(harnessB.committedBatches[0].length, 500);
    assert.ok(harnessB.committedBatches[0].every((op) => op.collection === 'match_logs'));
    assert.equal(harnessB.committedBatches[1].length, 151);
    assert.equal(harnessB.committedBatches[1][150].collection, 'watchlist_monitor_state');
    assert.equal(harnessB.committedBatches[1][150].id, 'wl-big');

    // Case C: log batch failure prevents monitor state from advancing
    const harnessC = createMockFirestore({ watchlists: [], users: {} });
    harnessC.setFailOnCommitNumber(1, 'Log chunk commit failed');
    const storeC = createFirestoreWatchlistMonitorStore(harnessC.db);
    assert.ok(storeC.commitWatchlistResults);

    await assert.rejects(
      () =>
        storeC.commitWatchlistResults!([
          {
            entries: Array.from({ length: 500 }, (_, i) => makeMatchLogEntry('wl-fail', i)),
            state: makeStateDoc('wl-fail'),
          },
        ]),
      /Log chunk commit failed/,
    );
    assert.equal(harnessC.monitorStates.size, 0, 'State must not be saved when log batch fails');
  });

  it('bounds watchlist concurrency and runs building_plans and zoning concurrently with deterministic ordering', async () => {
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

    // Verify building_plans always precedes zoning in match_logs per watchlist even though BP was slower
    for (let i = 0; i < 8; i += 1) {
      const wlLogs = harness.matchLogs.filter((m) => m.watchlistId === `wl-${i}`);
      assert.deepEqual(
        wlLogs.map((m) => m.sourceRegister),
        ['building_plans', 'zoning'],
      );
    }

    // Verify deterministic upstreamErrors ordering (building_plans before zoning)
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
    assert.ok(errSummary.results[0].upstreamErrors[1].startsWith('zoning:'));
  });

  it('flushes completed waves before later waves fail and isolates invalid watchlists in batch mode', async () => {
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

    // Wave 1's valid watchlist committed and survived wave 2's failure
    assert.deepEqual(
      summary.results.map((r) => r.watchlistId),
      ['wl-1'],
    );
    assert.ok(harness.monitorStates.has('wl-1'));
    assert.ok(!harness.monitorStates.has('wl-3'));
    assert.ok(!harness.monitorStates.has('wl-4'));

    // Errors contain wl-2-invalid first, then wave 2 failures in deterministic order
    assert.deepEqual(
      summary.errors.map((e) => e.watchlistId),
      ['wl-2-invalid', 'wl-3', 'wl-4'],
    );
    assert.match(summary.errors[1].error, /Wave 2 commit timeout/);
  });

  it('falls back cleanly to single-document store methods and does not advance state when commitMatchLogs fails', async () => {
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

    const savedStates = new Map<string, WatchlistMonitorStateDoc>();
    const savedLogs: MonitorMatchLogEntry[] = [];
    let tenantCalls = 0;
    let stateCalls = 0;

    // Intentionally omit getUserTenantIds, getMonitorStates, commitWatchlistResults
    const fallbackStore: WatchlistMonitorStore = {
      getWatchlistById: async (id) => watchlists.find((w) => w.id === id) ?? null,
      getWatchlistsByOwner: async (ownerUid) => watchlists.filter((w) => w.ownerUid === ownerUid),
      listAlertEnabledWatchlistsBatch: async () => ({ watchlists, nextCursor: null }),
      getUserTenantId: async (ownerUid) => {
        tenantCalls += 1;
        return ownerUid === 'alice' ? 'tenant-a' : 'tenant-b';
      },
      getMonitorState: async (watchlistId) => {
        stateCalls += 1;
        return savedStates.get(watchlistId) ?? null;
      },
      commitMatchLogs: async (entries) => {
        if (entries.some((e) => e.watchlistId === 'wl-log-fail')) {
          throw new Error('Fallback log write failed');
        }
        savedLogs.push(...entries);
      },
      saveMonitorState: async (state) => {
        savedStates.set(state.watchlistId, state);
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
    assert.equal(stateCalls, 2);
    assert.deepEqual(
      summary.results.map((r) => r.watchlistId),
      ['wl-ok'],
    );
    assert.deepEqual(
      summary.errors.map((e) => e.watchlistId),
      ['wl-log-fail'],
    );
    assert.equal(savedLogs.length, 1);
    assert.ok(savedStates.has('wl-ok'));
    assert.ok(
      !savedStates.has('wl-log-fail'),
      'Fallback must not save monitor state when commitMatchLogs fails',
    );
  });
});
