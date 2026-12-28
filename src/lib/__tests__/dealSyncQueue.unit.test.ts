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
  mergeDealsWithPendingQueue,
  readPendingDealQueue,
  removePendingDealOperationsBatch,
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

test('enqueuePendingStageUpdatesBatch and removePendingDealOperationsBatch perform single-pass storage I/O', () => {
  const baseStorage = createMemoryStorage();
  let getCalls = 0;
  let setCalls = 0;
  let removeCalls = 0;
  const instrumentedStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
    getItem(key: string) {
      getCalls += 1;
      return baseStorage.getItem(key);
    },
    setItem(key: string, value: string) {
      setCalls += 1;
      baseStorage.setItem(key, value);
    },
    removeItem(key: string) {
      removeCalls += 1;
      baseStorage.removeItem(key);
    },
  };

  // Seed one pending create so we verify it gets updated in place
  enqueuePendingDealCreate('user-a', 'tenant-1', makeDeal({ id: 'deal-create-1', stage: 'lead' }), 'offline', baseStorage);

  getCalls = 0;
  setCalls = 0;
  removeCalls = 0;

  const staged = enqueuePendingStageUpdatesBatch(
    'user-a',
    'tenant-1',
    [
      { dealId: 'deal-create-1', stage: 'qualified', updatedAt: '2026-12-27T10:00:00.000Z' },
      { dealId: 'deal-2', stage: 'site_analysis', updatedAt: '2026-12-27T10:00:00.000Z' },
      { dealId: 'deal-3', stage: 'valuation', updatedAt: '2026-12-27T10:00:00.000Z' },
    ],
    'unavailable',
    instrumentedStorage,
  );

  assert.equal(staged.ok, true);
  assert.equal(getCalls, 1, 'bulk stage enqueue should read localStorage once');
  assert.equal(setCalls, 1, 'bulk stage enqueue should write localStorage once');
  assert.equal(staged.items.length, 3);
  const updatedCreate = staged.items.find((i) => i.dealId === 'deal-create-1');
  assert.equal(updatedCreate?.type, 'create');
  if (updatedCreate?.type === 'create') {
    assert.equal(updatedCreate.deal.stage, 'qualified');
  }

  getCalls = 0;
  setCalls = 0;
  removeCalls = 0;

  // Removing IDs not in queue performs 0 writes
  const noOpRemove = removePendingDealOperationsBatch('user-a', 'tenant-1', ['unknown-id'], instrumentedStorage);
  assert.equal(noOpRemove.removedCount, 0);
  assert.equal(getCalls, 1);
  assert.equal(setCalls, 0);
  assert.equal(removeCalls, 0);

  // Removing all 3 IDs in one batch performs 1 read + 1 removeItem
  getCalls = 0;
  const fullRemove = removePendingDealOperationsBatch(
    'user-a',
    'tenant-1',
    ['deal-create-1', 'deal-2', 'deal-3'],
    instrumentedStorage,
  );
  assert.equal(fullRemove.removedCount, 3);
  assert.equal(fullRemove.items.length, 0);
  assert.equal(getCalls, 1);
  assert.equal(removeCalls, 1);
});
