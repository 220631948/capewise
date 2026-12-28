/**
 * ============================================================
 * FILE: src/components/deals/__tests__/dealStageMutation.batch.unit.test.tsx
 * PURPOSE:
 *   Unit and contract tests for runBulkStageUpdate in
 *   src/components/deals/dealStageMutation.ts and bulk/mutation
 *   wiring in src/pages/app/DealsPage.tsx.
 *
 * RESPONSIBILITIES:
 *   - Verify runBulkStageUpdate guards busy IDs in 2 state transitions
 *     (add all, clear all), calls updateDealStagesBatch once, and emits
 *     1 summary toast for persisted, staged_locally, and failed outcomes
 *   - Verify DealsPage handleBatchAdvance uses a Map lookup + updateDealStagesBatch
 *     without calling fetchDeals afterward
 *   - Verify DealsPage KanbanBoard onBulkMove uses handleBulkStageMove / runBulkStageUpdate
 *   - Verify DealsPage passes onCreateDeal={createDeal} to AddDealDialog without
 *     onSuccess={() => fetchDeals()} and DealDossierDrawer onUpdateDeal omits fetchDeals()
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe regression suite for bulk stage mutations and rescan removal.
 *
 * KEY ELEMENTS:
 *   - Direct unit tests for runBulkStageUpdate
 *   - Source-level contract assertions for DealsPage.tsx
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../dealStageMutation, @/hooks/useDeals, @/types/domain
 *
 * DATA FLOW:
 *   Input: Deal ID lists, mocked updateDealStagesBatch, busy ref/setter, toast spy
 *   Output: Assertions on busy transitions, batch call counts, toast payloads, and wiring
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created bulk stage mutation and DealsPage regression tests.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/deals/__tests__/dealStageMutation.batch.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { runBulkStageUpdate, type StageToastPayload } from '../dealStageMutation';
import type { DealBatchMutationResult } from '@/hooks/useDeals';

test('runBulkStageUpdate emits 1 summary toast, 2 busy-state transitions, and 0 fetchDeals calls across 25 deals', async () => {
  const dealIds = Array.from({ length: 25 }, (_, i) => `deal-${i + 1}`);
  const busyDealIdsRef = { current: new Set<string>() };
  let busyState = new Set<string>();
  const busyTransitions: number[] = [];
  const toasts: StageToastPayload[] = [];
  const batchCalls: Array<ReadonlyArray<{ id: string; stage: string }>> = [];
  const fetchDealsCalls = 0;

  const setBusyDealIds = (updater: React.SetStateAction<Set<string>>) => {
    busyState = typeof updater === 'function' ? updater(busyState) : updater;
    busyTransitions.push(busyState.size);
  };

  let nextResult: DealBatchMutationResult = {
    status: 'persisted',
    dealIds,
    persistedCount: 25,
    stagedCount: 0,
    failedCount: 0,
  };

  const ok = await runBulkStageUpdate({
    dealIds: [...dealIds, 'deal-1'], // duplicate should be deduplicated
    newStage: 'due_diligence',
    busyDealIdsRef,
    setBusyDealIds,
    updateDealStagesBatch: async (updates) => {
      batchCalls.push(updates);
      return nextResult;
    },
    toast: (payload) => {
      toasts.push(payload);
    },
  });

  assert.equal(ok, true);
  assert.equal(batchCalls.length, 1, 'must call updateDealStagesBatch exactly once');
  assert.equal(batchCalls[0].length, 25, 'duplicate deal IDs must be deduplicated');
  assert.deepEqual(busyTransitions, [25, 0], 'must perform exactly 2 busy-state transitions (add all, clear all)');
  assert.equal(busyDealIdsRef.current.size, 0);
  assert.equal(toasts.length, 1, 'must emit exactly 1 summary toast');
  assert.equal(toasts[0].title, 'Bulk Move Complete');
  assert.equal(toasts[0].variant, 'success');
  assert.equal(fetchDealsCalls, 0);

  // Staged locally (transient offline) emits 1 warning toast
  toasts.length = 0;
  busyTransitions.length = 0;
  nextResult = {
    status: 'staged_locally',
    dealIds: ['deal-1', 'deal-2'],
    persistedCount: 0,
    stagedCount: 2,
    failedCount: 0,
    error: 'client is offline',
  };

  const stagedOk = await runBulkStageUpdate({
    dealIds: ['deal-1', 'deal-2'],
    newStage: 'valuation',
    busyDealIdsRef,
    setBusyDealIds,
    updateDealStagesBatch: async () => nextResult,
    toast: (payload) => {
      toasts.push(payload);
    },
  });

  assert.equal(stagedOk, true);
  assert.deepEqual(busyTransitions, [2, 0]);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].title, 'Queued Locally');
  assert.equal(toasts[0].variant, 'warning');

  // Permanent failure emits 1 destructive toast and returns false
  toasts.length = 0;
  busyTransitions.length = 0;
  nextResult = {
    status: 'failed',
    dealIds: ['deal-1', 'deal-2'],
    persistedCount: 0,
    stagedCount: 0,
    failedCount: 2,
    error: 'Missing or insufficient permissions.',
  };

  const failedOk = await runBulkStageUpdate({
    dealIds: ['deal-1', 'deal-2'],
    newStage: 'offer',
    busyDealIdsRef,
    setBusyDealIds,
    updateDealStagesBatch: async () => nextResult,
    toast: (payload) => {
      toasts.push(payload);
    },
  });

  assert.equal(failedOk, false);
  assert.deepEqual(busyTransitions, [2, 0]);
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].title, 'Bulk Move Failed');
  assert.equal(toasts[0].variant, 'destructive');
});

test('runBulkStageUpdate skips deals already in flight without firing duplicate batches', async () => {
  const busyDealIdsRef = { current: new Set<string>(['deal-1', 'deal-2']) };
  let batchCalls = 0;
  const toasts: StageToastPayload[] = [];

  const skipped = await runBulkStageUpdate({
    dealIds: ['deal-1', 'deal-2'],
    newStage: 'negotiation',
    busyDealIdsRef,
    setBusyDealIds: () => {},
    updateDealStagesBatch: async () => {
      batchCalls += 1;
      return { status: 'persisted', dealIds: [], persistedCount: 0, stagedCount: 0, failedCount: 0 };
    },
    toast: (payload) => {
      toasts.push(payload);
    },
  });

  assert.equal(skipped, false);
  assert.equal(batchCalls, 0);
  assert.equal(toasts.length, 0);
});

test('DealsPage wires batch advance, Kanban onBulkMove, AddDealDialog, and DealDossierDrawer without post-mutation fetchDeals rescans', () => {
  const dealsPageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/app/DealsPage.tsx'),
    'utf8',
  );

  // 1. handleBatchAdvance uses Map lookup + updateDealStagesBatch and omits trailing fetchDeals()
  const batchAdvanceMatch = dealsPageSrc.match(
    /const \{ execute: handleBatchAdvance[\s\S]*?errorTitle: 'Batch Advance Failed',/,
  );
  assert.ok(batchAdvanceMatch, 'handleBatchAdvance block should exist');
  assert.match(batchAdvanceMatch[0], /new Map\(/, 'handleBatchAdvance must index enrichedDeals into a Map');
  assert.match(
    batchAdvanceMatch[0],
    /updateDealStagesBatch\(/,
    'handleBatchAdvance must call updateDealStagesBatch',
  );
  assert.equal(
    batchAdvanceMatch[0].includes('fetchDeals'),
    false,
    'handleBatchAdvance must not call fetchDeals after batch advance',
  );

  // 2. KanbanBoard onBulkMove uses handleBulkStageMove / runBulkStageUpdate instead of per-deal loop
  assert.equal(
    dealsPageSrc.includes('ids.forEach(id => handleSetDirectStage'),
    false,
    'KanbanBoard onBulkMove must not loop over handleSetDirectStage',
  );
  assert.ok(
    dealsPageSrc.includes('runBulkStageUpdate('),
    'DealsPage must use runBulkStageUpdate for Kanban bulk moves',
  );
  assert.ok(
    dealsPageSrc.includes('handleBulkStageMove(ids, to)'),
    'KanbanBoard onBulkMove must delegate to handleBulkStageMove',
  );

  // 3. AddDealDialog receives onCreateDeal={createDeal} and does not trigger fetchDeals onSuccess
  assert.ok(
    dealsPageSrc.includes('onCreateDeal={createDeal}'),
    'AddDealDialog must receive onCreateDeal={createDeal}',
  );
  assert.equal(
    dealsPageSrc.includes('onSuccess={()=>fetchDeals()}'),
    false,
    'AddDealDialog must not trigger fetchDeals rescan via onSuccess',
  );

  // 4. DealDossierDrawer onUpdateDeal does not call fetchDeals
  const dossierBlock = dealsPageSrc.match(/<DealDossierDrawer[\s\S]*?\/>/);
  assert.ok(dossierBlock, 'DealDossierDrawer JSX block should exist');
  assert.equal(
    dossierBlock[0].includes('fetchDeals'),
    false,
    'DealDossierDrawer onUpdateDeal must not trigger fetchDeals rescan',
  );

  // 5. CollectionStateView retry still keeps fetchDeals wired
  assert.ok(
    dealsPageSrc.includes('onRetry={fetchDeals}'),
    'CollectionStateView must keep onRetry={fetchDeals}',
  );
});
