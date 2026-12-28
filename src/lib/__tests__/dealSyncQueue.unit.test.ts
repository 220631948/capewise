/**
 * ============================================================
 * FILE: src/lib/__tests__/dealSyncQueue.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/lib/dealSyncQueue.ts covering Firestore error
 *   classification, user- and tenant-scoped localStorage persistence,
 *   storage quota failure handling, sign-out cleanup, fetchDeals merge
 *   deduplication, and idempotent retry replay.
 *
 * RESPONSIBILITIES:
 *   - Verify transient vs permanent Firestore error classification
 *   - Verify ownerUid + tenantId queue isolation and purgeCapewiseStorage cleanup
 *   - Verify storage quota errors return { ok: false } without silent loss
 *   - Verify idempotent replay clears items only after Firestore confirmation
 *   - Verify Firestore-wins merge prunes stale pending entries
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for local deal staging and retry queue logic.
 *
 * KEY ELEMENTS:
 *   - In-memory Storage stub (with optional QuotaExceededError injection)
 *   - node:test + node:assert/strict assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../dealSyncQueue, ../capewiseStorage, @/types/domain
 *
 * DATA FLOW:
 *   Input: synthetic DealRecords, Firestore-like errors, and Storage stubs
 *   Output: assertions on classification, persistence, merge, and replay outcomes
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created unit test suite for real local deal staging & retry queue.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/lib/__tests__/dealSyncQueue.unit.test.ts`.
 * ============================================================
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import type { DealRecord } from '@/types/domain';
import { purgeCapewiseStorage } from '../capewiseStorage';
import {
  classifyDealWriteError,
  enqueuePendingDealCreate,
  enqueuePendingStageUpdate,
  enqueuePendingStageUpdatesBatch,
  getPendingDealsStorageKey,
  GUEST_SESSION_DEALS_KEY,
  mergeDealsWithPendingQueue,
  migrateGuestSessionDeals,
  readPendingDealQueue,
  removePendingDealOperations,
  replayPendingDealQueue,
} from '../dealSyncQueue';

function createMemoryStorage(options?: { throwOnSet?: Error }): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      if (options?.throwOnSet) {
        throw options.throwOnSet;
      }
      map.set(key, value);
    },
  };
}

function makeDeal(overrides: Partial<DealRecord> = {}): DealRecord {
  return {
    id: 'deal-uuid-1',
    parcelId: 'wcgp-1029',
    projectName: '5 Retreat Road Acquisition',
    address: '5 Retreat Road, Retreat',
    stage: 'lead',
    priority: 'High',
    value: 1450000,
    ownerUid: 'user-a',
    tenantId: 'tenant-1',
    createdAt: '2026-12-25T10:00:00.000Z',
    updatedAt: '2026-12-25T10:00:00.000Z',
    ...overrides,
  };
}

test('classifyDealWriteError classifies transient network/unavailable errors vs permanent errors', () => {
  // Transient errors (raw codes and SafeFirestore-wrapped messages)
  assert.equal(classifyDealWriteError({ code: 'unavailable', message: 'Service unavailable' }), 'transient');
  assert.equal(classifyDealWriteError({ code: 'deadline-exceeded', message: 'Request timed out' }), 'transient');
  assert.equal(
    classifyDealWriteError(
      new Error('[SafeFirestore Error] Operation: write, Path: deals/1. Details: Failed to get document because the client is offline.'),
    ),
    'transient',
  );
  assert.equal(classifyDealWriteError(new TypeError('Failed to fetch')), 'transient');
  assert.equal(classifyDealWriteError(new Error('Could not reach Cloud Firestore backend.')), 'transient');

  // Permanent errors (permission, auth, validation, quota)
  assert.equal(classifyDealWriteError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }), 'permanent');
  assert.equal(
    classifyDealWriteError(
      new Error('[SafeFirestore Error] Operation: write, Path: deals/1. Details: Missing or insufficient permissions.'),
    ),
    'permanent',
  );
  assert.equal(classifyDealWriteError({ code: 'unauthenticated', message: 'Unauthenticated' }), 'permanent');
  assert.equal(classifyDealWriteError({ code: 'invalid-argument', message: 'Unsupported field value: undefined' }), 'permanent');
  assert.equal(classifyDealWriteError({ code: 'failed-precondition', message: 'Index required' }), 'permanent');
  assert.equal(classifyDealWriteError(new Error('Unknown internal failure')), 'permanent');
});

test('pending deal queue is strictly scoped by ownerUid and tenantId and purged on sign-out', () => {
  const storage = createMemoryStorage();
  const dealA = makeDeal({ id: 'deal-a', ownerUid: 'user-a', tenantId: 'tenant-1' });
  const dealB = makeDeal({ id: 'deal-b', ownerUid: 'user-b', tenantId: 'tenant-1' });

  const resA = enqueuePendingDealCreate('user-a', 'tenant-1', dealA, 'offline', storage);
  assert.equal(resA.ok, true);
  const resB = enqueuePendingDealCreate('user-b', 'tenant-1', dealB, 'offline', storage);
  assert.equal(resB.ok, true);

  // User A cannot see User B's staged deal or a different tenant's staged deal
  assert.deepEqual(
    readPendingDealQueue('user-a', 'tenant-1', storage).map((i) => i.dealId),
    ['deal-a'],
  );
  assert.deepEqual(
    readPendingDealQueue('user-b', 'tenant-1', storage).map((i) => i.dealId),
    ['deal-b'],
  );
  assert.deepEqual(readPendingDealQueue('user-a', 'tenant-2', storage), []);

  // Storage key starts with capewise_ so purgeCapewiseStorage removes it cleanly on sign-out
  assert.ok(getPendingDealsStorageKey('user-a', 'tenant-1').startsWith('capewise_'));
  purgeCapewiseStorage([storage]);
  assert.deepEqual(readPendingDealQueue('user-a', 'tenant-1', storage), []);
  assert.deepEqual(readPendingDealQueue('user-b', 'tenant-1', storage), []);
});

test('storage quota error returns { ok: false } instead of silently dropping data', () => {
  const quotaErr = new Error('QuotaExceededError: storage limit reached');
  const fullStorage = createMemoryStorage({ throwOnSet: quotaErr });
  const deal = makeDeal();

  const createRes = enqueuePendingDealCreate('user-a', 'tenant-1', deal, 'offline', fullStorage);
  assert.equal(createRes.ok, false);
  if (!createRes.ok) {
    assert.match(createRes.error, /QuotaExceededError/i);
  }

  const stageRes = enqueuePendingStageUpdate(
    'user-a',
    'tenant-1',
    deal.id,
    'qualified',
    '2026-12-25T10:05:00.000Z',
    'offline',
    fullStorage,
  );
  assert.equal(stageRes.ok, false);
});

test('replayPendingDealQueue replays creates and stage updates idempotently and clears only confirmed items', async () => {
  const storage = createMemoryStorage();
  const deal1 = makeDeal({ id: 'deal-1', stage: 'lead' });

  enqueuePendingDealCreate('user-a', 'tenant-1', deal1, 'offline', storage);
  // Updating stage on a pending create coalesces into the pending create payload
  enqueuePendingStageUpdate('user-a', 'tenant-1', 'deal-1', 'site_analysis', '2026-12-25T10:10:00.000Z', 'offline', storage);
  enqueuePendingStageUpdate('user-a', 'tenant-1', 'deal-2', 'due_diligence', '2026-12-25T10:11:00.000Z', 'offline', storage);

  const createdPayloads: DealRecord[] = [];
  const updatedStages: Array<{ dealId: string; stage: string }> = [];

  // First replay: deal-1 succeeds, deal-2 fails transiently
  const firstRun = await replayPendingDealQueue(
    'user-a',
    'tenant-1',
    {
      persistCreate: async (d) => {
        createdPayloads.push(d);
      },
      persistStageUpdate: async () => {
        throw new Error('unavailable');
      },
    },
    { storage },
  );

  assert.equal(firstRun.result.syncedCount, 1);
  assert.equal(firstRun.result.failedCount, 1);
  assert.equal(firstRun.result.remainingCount, 1);
  assert.equal(createdPayloads.length, 1);
  assert.equal(createdPayloads[0].id, 'deal-1');
  assert.equal(createdPayloads[0].stage, 'site_analysis');
  assert.deepEqual(
    readPendingDealQueue('user-a', 'tenant-1', storage).map((i) => i.dealId),
    ['deal-2'],
  );

  // Second replay: deal-2 now succeeds and queue becomes empty
  const secondRun = await replayPendingDealQueue(
    'user-a',
    'tenant-1',
    {
      persistCreate: async () => {
        throw new Error('should not be called again for already-synced deal-1');
      },
      persistStageUpdate: async (dealId, stage) => {
        updatedStages.push({ dealId, stage });
      },
    },
    { storage },
  );

  assert.equal(secondRun.result.syncedCount, 1);
  assert.equal(secondRun.result.failedCount, 0);
  assert.equal(secondRun.result.remainingCount, 0);
  assert.deepEqual(updatedStages, [{ dealId: 'deal-2', stage: 'due_diligence' }]);
  assert.deepEqual(readPendingDealQueue('user-a', 'tenant-1', storage), []);
});

test('mergeDealsWithPendingQueue preserves unsynced drafts and prunes confirmed Firestore deals', () => {
  const storage = createMemoryStorage();
  const syncedDeal = makeDeal({ id: 'deal-synced', stage: 'valuation', updatedAt: '2026-12-25T12:00:00.000Z' });
  const unsyncedDraft = makeDeal({ id: 'deal-unsynced', stage: 'lead' });
  const stageOverlayDeal = makeDeal({ id: 'deal-existing', stage: 'lead', updatedAt: '2026-12-25T10:00:00.000Z' });

  enqueuePendingDealCreate('user-a', 'tenant-1', syncedDeal, 'offline', storage);
  enqueuePendingDealCreate('user-a', 'tenant-1', unsyncedDraft, 'offline', storage);
  enqueuePendingStageUpdate('user-a', 'tenant-1', 'deal-existing', 'negotiation', '2026-12-25T11:00:00.000Z', 'offline', storage);

  const pending = readPendingDealQueue('user-a', 'tenant-1', storage);
  const { mergedDeals, remainingPending, prunedCount } = mergeDealsWithPendingQueue(
    [syncedDeal, stageOverlayDeal],
    pending,
  );

  assert.equal(prunedCount, 1, 'already-persisted create should be pruned');
  assert.deepEqual(
    remainingPending.map((p) => p.dealId).sort(),
    ['deal-existing', 'deal-unsynced'],
  );
  assert.equal(mergedDeals.find((d) => d.id === 'deal-unsynced')?.stage, 'lead');
  assert.equal(mergedDeals.find((d) => d.id === 'deal-existing')?.stage, 'negotiation');
  assert.equal(mergedDeals.find((d) => d.id === 'deal-synced')?.stage, 'valuation');
});

test('migrateGuestSessionDeals stamps ownerUid/tenantId, writes to Firestore, deduplicates, and clears capewise_session_deals', async () => {
  const sessionStore = createMemoryStorage();
  const localStore = createMemoryStorage();

  const existingFirestoreDeal = makeDeal({ id: 'deal-already-in-fs', ownerUid: 'user-auth', tenantId: 'tenant-auth' });
  const existingQueuedDeal = makeDeal({ id: 'deal-already-queued', ownerUid: 'user-auth', tenantId: 'tenant-auth' });
  enqueuePendingDealCreate('user-auth', 'tenant-auth', existingQueuedDeal, 'offline', localStore);

  const guestDealNew = makeDeal({
    id: 'deal-guest-1',
    ownerUid: 'guest-analyst',
    tenantId: 'tenant_companya',
    stage: 'lead',
  });
  const guestDealDupFs = makeDeal({
    id: 'deal-already-in-fs',
    ownerUid: 'guest-analyst',
    tenantId: 'tenant_companya',
  });
  const guestDealDupQueued = makeDeal({
    id: 'deal-already-queued',
    ownerUid: 'guest-analyst',
    tenantId: 'tenant_companya',
  });

  // Include a duplicate entry of deal-guest-1 inside sessionStorage as well
  sessionStore.setItem(
    GUEST_SESSION_DEALS_KEY,
    JSON.stringify([guestDealNew, guestDealNew, guestDealDupFs, guestDealDupQueued]),
  );

  const written: DealRecord[] = [];
  const result = await migrateGuestSessionDeals(
    'user-auth',
    'tenant-auth',
    [existingFirestoreDeal],
    async (deal) => {
      written.push(deal);
    },
    { sessionStorage: sessionStore, localStorage: localStore },
  );

  assert.equal(written.length, 1, 'Must only write the non-duplicate guest deal once');
  assert.equal(written[0].id, 'deal-guest-1');
  assert.equal(written[0].ownerUid, 'user-auth');
  assert.equal(written[0].tenantId, 'tenant-auth');
  assert.equal(result.migratedDeals.length, 1);
  assert.equal(result.skippedDuplicateCount, 3);
  assert.equal(result.stagedCount, 0);
  assert.equal(result.failedPermanentCount, 0);
  assert.equal(result.sessionCleared, true);
  assert.equal(sessionStore.getItem(GUEST_SESSION_DEALS_KEY), null);
});

test('migrateGuestSessionDeals stages transient Firestore failures in dealSyncQueue and clears capewise_session_deals', async () => {
  const sessionStore = createMemoryStorage();
  const localStore = createMemoryStorage();

  const guestDeal = makeDeal({
    id: 'deal-guest-offline',
    ownerUid: 'guest-analyst',
    tenantId: 'tenant_companya',
    stage: 'qualified',
  });
  sessionStore.setItem(GUEST_SESSION_DEALS_KEY, JSON.stringify([guestDeal]));

  const result = await migrateGuestSessionDeals(
    'user-auth',
    'tenant-auth',
    [],
    async () => {
      const err = new Error('Client is offline') as Error & { code: string };
      err.code = 'unavailable';
      throw err;
    },
    { sessionStorage: sessionStore, localStorage: localStore },
  );

  assert.equal(result.migratedDeals.length, 0);
  assert.equal(result.stagedCount, 1);
  assert.equal(result.sessionCleared, true);
  assert.equal(sessionStore.getItem(GUEST_SESSION_DEALS_KEY), null);

  // Staged item survives reload in localStorage pending queue with stamped ownerUid/tenantId
  const persistedQueue = readPendingDealQueue('user-auth', 'tenant-auth', localStore);
  assert.equal(persistedQueue.length, 1);
  assert.equal(persistedQueue[0].type, 'create');
  if (persistedQueue[0].type === 'create') {
    assert.equal(persistedQueue[0].deal.id, 'deal-guest-offline');
    assert.equal(persistedQueue[0].deal.ownerUid, 'user-auth');
    assert.equal(persistedQueue[0].deal.tenantId, 'tenant-auth');
  }
});

test('migrateGuestSessionDeals retains unmigrated items in capewise_session_deals on permanent Firestore error', async () => {
  const sessionStore = createMemoryStorage();
  const localStore = createMemoryStorage();

  const guestDeal = makeDeal({
    id: 'deal-guest-perm-err',
    ownerUid: 'guest-analyst',
    tenantId: 'tenant_companya',
  });
  sessionStore.setItem(GUEST_SESSION_DEALS_KEY, JSON.stringify([guestDeal]));

  const result = await migrateGuestSessionDeals(
    'user-auth',
    'tenant-auth',
    [],
    async () => {
      const err = new Error('Missing or insufficient permissions') as Error & { code: string };
      err.code = 'permission-denied';
      throw err;
    },
    { sessionStorage: sessionStore, localStorage: localStore },
  );

  assert.equal(result.migratedDeals.length, 0);
  assert.equal(result.stagedCount, 0);
  assert.equal(result.failedPermanentCount, 1);
  assert.equal(result.sessionCleared, false);
  const remaining = JSON.parse(sessionStore.getItem(GUEST_SESSION_DEALS_KEY) || '[]');
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, 'deal-guest-perm-err');
});

test('enqueuePendingStageUpdatesBatch and removePendingDealOperations persist in a single storage write', () => {
  let setCalls = 0;
  let removeCalls = 0;
  const baseStorage = createMemoryStorage();
  const countingStorage: Storage = {
    get length() {
      return baseStorage.length;
    },
    clear: () => baseStorage.clear(),
    getItem: (key) => baseStorage.getItem(key),
    key: (index) => baseStorage.key(index),
    removeItem: (key) => {
      removeCalls += 1;
      baseStorage.removeItem(key);
    },
    setItem: (key, value) => {
      setCalls += 1;
      baseStorage.setItem(key, value);
    },
  };

  // Seed one pending create draft and one untouched deal
  enqueuePendingDealCreate('user-a', 'tenant-1', makeDeal({ id: 'deal-create', stage: 'lead' }), 'offline', countingStorage);
  enqueuePendingStageUpdate('user-a', 'tenant-1', 'deal-untouched', 'offer', '2026-12-27T08:00:00.000Z', 'offline', countingStorage);
  setCalls = 0;
  removeCalls = 0;

  const staged = enqueuePendingStageUpdatesBatch(
    'user-a',
    'tenant-1',
    [
      { dealId: 'deal-create', stage: 'site_analysis' },
      { dealId: 'deal-2', stage: 'due_diligence' },
      { dealId: 'deal-3', stage: 'valuation' },
    ],
    '2026-12-27T12:00:00.000Z',
    'offline',
    countingStorage,
  );

  assert.equal(staged.ok, true);
  assert.equal(setCalls, 1, 'bulk stage enqueue must perform 1 storage setItem call');
  assert.equal(removeCalls, 0);

  const afterEnqueue = readPendingDealQueue('user-a', 'tenant-1', countingStorage);
  assert.equal(afterEnqueue.length, 4);
  const createItem = afterEnqueue.find((i) => i.dealId === 'deal-create');
  assert.equal(createItem?.type, 'create');
  if (createItem?.type === 'create') {
    assert.equal(createItem.deal.stage, 'site_analysis');
  }

  // Bulk removal of the 3 affected deals performs 1 storage write and preserves untouched deal
  setCalls = 0;
  removeCalls = 0;
  const removed = removePendingDealOperations(
    'user-a',
    'tenant-1',
    new Set(['deal-create', 'deal-2', 'deal-3']),
    countingStorage,
  );
  assert.equal(removed.changed, true);
  assert.equal(setCalls, 1, 'bulk removal must perform 1 storage write');
  assert.deepEqual(
    removed.items.map((i) => i.dealId),
    ['deal-untouched'],
  );

  // Removing IDs not in queue performs 0 storage writes
  setCalls = 0;
  removeCalls = 0;
  const noop = removePendingDealOperations('user-a', 'tenant-1', ['deal-missing'], countingStorage);
  assert.equal(noop.changed, false);
  assert.equal(setCalls, 0);
  assert.equal(removeCalls, 0);
});
