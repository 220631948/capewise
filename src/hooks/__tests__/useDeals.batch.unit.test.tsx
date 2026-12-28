/**
 * ============================================================
 * FILE: src/hooks/__tests__/useDeals.batch.unit.test.tsx
 * PURPOSE:
 *   Unit and regression tests for useDeals batch stage updates
 *   (updateDealStagesBatch) and post-mutation rescan elimination
 *   (createDeal, updateDeal) in src/hooks/useDeals.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify 25-deal updateDealStagesBatch issues 1 writeBatch commit,
 *     1 localStorage queue write, 1 PENDING_DEALS_UPDATED_EVENT dispatch,
 *     1 setDeals state transition, and 0 trailing getDocs rescans
 *   - Verify transient failures bulk-stage all affected deals in 1 queue write
 *     and permanent failures return 'failed' without local staging
 *   - Verify guest/unauthenticated batch updates read/write sessionStorage once
 *     and update deals state once
 *   - Verify createDeal and updateDeal update local state without invoking fetchDeals
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe regression suite for bulk deal pipeline performance.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 hook harness around useDeals(deps)
 *   - Instrumented Storage spy and commitBatchOperations spy
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useDeals, @/lib/safeFirestore, @/lib/dealSyncQueue
 *   - @/contexts/AuthContext, @/contexts/WorkspaceContext, @/types/domain
 *
 * DATA FLOW:
 *   Input: 300-deal pipeline fixture, 25-deal batch updates, mocked Firestore/Storage
 *   Output: Assertions on writeBatch commits, storage I/O counts, event dispatches, and rescans
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created batch stage update and rescan-elimination test suite.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useDeals.batch.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act, useEffect, useRef } from 'react';
import { JSDOM } from 'jsdom';
import type { DocumentData, QuerySnapshot, WriteBatch } from 'firebase/firestore';
import type { DealRecord, DealStage } from '@/types/domain';
import { nextDealStage } from '@/types/domain';
import { AuthContext } from '@/contexts/AuthContext';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { useDeals, type UseDealsDeps } from '@/hooks/useDeals';
import { commitBatchOperations, type BatchWriteOperation } from '@/lib/safeFirestore';
import {
  enqueuePendingDealCreate,
  PENDING_DEALS_UPDATED_EVENT,
  readPendingDealQueue,
} from '@/lib/dealSyncQueue';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import { auth } from '@/lib/firebase';

function stubAuthCurrentUser(mockUser: { uid: string } | null): () => void {
  const descriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  Object.defineProperty(auth, 'currentUser', {
    configurable: true,
    get: () => mockUser,
  });
  return () => {
    if (descriptor) {
      Object.defineProperty(auth, 'currentUser', descriptor);
    } else {
      delete (auth as unknown as Record<string, unknown>).currentUser;
    }
  };
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/deals',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

interface InstrumentedStorage extends Storage {
  reads: number;
  writes: number;
  removes: number;
  resetCounts: () => void;
}

function createInstrumentedStorage(): InstrumentedStorage {
  const map = new Map<string, string>();
  const storage: InstrumentedStorage = {
    reads: 0,
    writes: 0,
    removes: 0,
    resetCounts() {
      this.reads = 0;
      this.writes = 0;
      this.removes = 0;
    },
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      this.reads += 1;
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      this.removes += 1;
      map.delete(key);
    },
    setItem(key: string, value: string) {
      this.writes += 1;
      map.set(key, value);
    },
  };
  return storage;
}

function makeDeals(count: number, ownerUid = 'user-1', tenantId = 'tenant-1'): DealRecord[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `deal-${idx + 1}`,
    parcelId: `wcgp-${idx + 1}`,
    projectName: `Deal ${idx + 1}`,
    address: `${idx + 1} Main Road, Cape Town`,
    stage: 'lead' as DealStage,
    priority: 'Medium' as const,
    value: 2_500_000 + idx * 10_000,
    ownerUid,
    tenantId,
    createdAt: '2026-12-27T08:00:00.000Z',
    updatedAt: '2026-12-27T08:00:00.000Z',
  }));
}

function makeQuerySnapshot<T extends DocumentData = DocumentData>(deals: DealRecord[]): QuerySnapshot<T> {
  return {
    docs: deals.map((d) => ({
      id: d.id,
      data: () => {
        const { id: _ignored, ...rest } = d;
        return rest;
      },
    })),
  } as unknown as QuerySnapshot<T>;
}

test('updateDealStagesBatch commits 25 deals in 1 writeBatch commit, 1 queue write, 1 event dispatch, 1 setDeals, and 0 rescans', async () => {
  const restoreAuth = stubAuthCurrentUser({ uid: 'user-1' });
  const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);
  let capturedOnNext: ((snap: QuerySnapshot<DocumentData>) => void) | null = null;
  firestoreManager.subscribeQuery = ((
    _id: string,
    _q: unknown,
    onNext: (snap: QuerySnapshot<DocumentData>) => void,
  ) => {
    capturedOnNext = onNext;
    return () => {};
  }) as typeof firestoreManager.subscribeQuery;

  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const localStorageSpy = createInstrumentedStorage();
  const pipelineDeals = makeDeals(300);
  // Stage deal-1 as a pending create draft so the batch exercises mixed set + update operations
  enqueuePendingDealCreate('user-1', 'tenant-1', pipelineDeals[0], 'offline', localStorageSpy);
  localStorageSpy.resetCounts();

  let getDocsCalls = 0;
  let writeBatchCommits = 0;
  let capturedSetOps = 0;
  let capturedUpdateOps = 0;
  let eventDispatches = 0;

  dom.window.addEventListener(PENDING_DEALS_UPDATED_EVENT, () => {
    eventDispatches += 1;
  });

  const deps: UseDealsDeps = {
    storage: localStorageSpy,
    getDocs: async () => {
      getDocsCalls += 1;
      // Return deals 2..300 from Firestore (deal-1 is in pending create queue)
      return makeQuerySnapshot(pipelineDeals.slice(1));
    },
    commitBatchOperations: async (firestoreDb, operations: ReadonlyArray<BatchWriteOperation>) => {
      return commitBatchOperations(firestoreDb, operations, 450, {
        waitForAuth: async () => {},
        getUser: () => ({ uid: 'user-1', tenantId: 'tenant-1' }),
        createBatch: () => {
          const batch: Pick<WriteBatch, 'set' | 'update' | 'commit'> = {
            set: () => {
              capturedSetOps += 1;
              return batch as unknown as WriteBatch;
            },
            update: () => {
              capturedUpdateOps += 1;
              return batch as unknown as WriteBatch;
            },
            commit: async () => {
              writeBatchCommits += 1;
            },
          };
          return batch;
        },
      });
    },
  };

  let hookApi!: ReturnType<typeof useDeals>;
  let dealsStateTransitions = 0;

  function Harness() {
    const api = useDeals(deps);
    hookApi = api;
    const prevDealsRef = useRef<DealRecord[]>(api.deals);
    useEffect(() => {
      if (prevDealsRef.current !== api.deals) {
        dealsStateTransitions += 1;
        prevDealsRef.current = api.deals;
      }
    }, [api.deals]);
    return null;
  }

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: { uid: 'user-1', tenantId: 'tenant-1' }, claims: { tenantId: 'tenant-1' } } as never },
          React.createElement(
            WorkspaceContext.Provider,
            { value: { activeProject: null } as never },
            React.createElement(Harness),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      capturedOnNext?.(makeQuerySnapshot(pipelineDeals.slice(1)));
    });

    assert.equal(getDocsCalls, 0, 'initial mount should use live onSnapshot, not getDocs');
    assert.equal(hookApi.deals.length, 300);

    // Reset counters after initial load to measure the 25-deal batch advance cleanly
    getDocsCalls = 0;
    localStorageSpy.resetCounts();
    eventDispatches = 0;
    dealsStateTransitions = 0;

    const batchUpdates = pipelineDeals.slice(0, 25).map((deal) => ({
      id: deal.id,
      stage: nextDealStage(deal.stage)!,
    }));

    let result!: Awaited<ReturnType<typeof hookApi.updateDealStagesBatch>>;
    await act(async () => {
      result = await hookApi.updateDealStagesBatch(batchUpdates);
    });

    assert.equal(result.status, 'persisted');
    assert.equal(result.persistedCount, 25);
    assert.equal(result.stagedCount, 0);
    assert.equal(result.failedCount, 0);

    // Benchmark / instrumentation assertions: 1 batch commit & 0 rescans (vs 25 writes & 300 reads)
    assert.equal(writeBatchCommits, 1, '25 deals must commit in 1 writeBatch');
    assert.equal(capturedSetOps, 1, '1 pending create draft must map to batch.set');
    assert.equal(capturedUpdateOps, 24, '24 existing deals must map to batch.update');
    assert.equal(
      localStorageSpy.writes + localStorageSpy.removes,
      1,
      'pending queue reconciliation must perform 1 storage write/remove',
    );
    assert.equal(eventDispatches, 1, 'PENDING_DEALS_UPDATED_EVENT must dispatch once');
    assert.equal(dealsStateTransitions, 1, 'setDeals must trigger 1 deals state transition');
    assert.equal(getDocsCalls, 0, 'batch stage update must trigger 0 trailing getDocs rescans');

    // Verify all 25 deals updated locally and remaining 275 untouched
    const updatedById = new Map(hookApi.deals.map((d) => [d.id, d]));
    for (let i = 1; i <= 25; i++) {
      assert.equal(updatedById.get(`deal-${i}`)?.stage, 'qualified');
    }
    assert.equal(updatedById.get('deal-26')?.stage, 'lead');
    assert.deepEqual(readPendingDealQueue('user-1', 'tenant-1', localStorageSpy), []);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
    firestoreManager.subscribeQuery = origSubscribe;
    restoreAuth();
  }
});

test('updateDealStagesBatch stages all deals in 1 queue write on transient error and returns failed without staging on permanent error', async () => {
  const restoreAuth = stubAuthCurrentUser({ uid: 'user-1' });
  const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);
  let capturedOnNext: ((snap: QuerySnapshot<DocumentData>) => void) | null = null;
  firestoreManager.subscribeQuery = ((
    _id: string,
    _q: unknown,
    onNext: (snap: QuerySnapshot<DocumentData>) => void,
  ) => {
    capturedOnNext = onNext;
    return () => {};
  }) as typeof firestoreManager.subscribeQuery;

  const { container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const localStorageSpy = createInstrumentedStorage();
  const initialDeals = makeDeals(10);
  let nextError: Error = new Error('unavailable: client is offline');

  const deps: UseDealsDeps = {
    storage: localStorageSpy,
    getDocs: async () => makeQuerySnapshot(initialDeals),
    commitBatchOperations: async () => {
      throw nextError;
    },
  };

  let hookApi!: ReturnType<typeof useDeals>;
  function Harness() {
    hookApi = useDeals(deps);
    return null;
  }

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: { uid: 'user-1', tenantId: 'tenant-1' }, claims: { tenantId: 'tenant-1' } } as never },
          React.createElement(
            WorkspaceContext.Provider,
            { value: { activeProject: null } as never },
            React.createElement(Harness),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      capturedOnNext?.(makeQuerySnapshot(initialDeals));
    });

    // 1. Transient failure stages all 5 deals in 1 localStorage write
    localStorageSpy.resetCounts();
    let transientRes!: Awaited<ReturnType<typeof hookApi.updateDealStagesBatch>>;
    await act(async () => {
      transientRes = await hookApi.updateDealStagesBatch(
        initialDeals.slice(0, 5).map((d) => ({ id: d.id, stage: 'site_analysis' })),
      );
    });

    assert.equal(transientRes.status, 'staged_locally');
    assert.equal(transientRes.stagedCount, 5);
    assert.equal(localStorageSpy.writes, 1, 'transient failure must write queue once');
    const stagedQueue = readPendingDealQueue('user-1', 'tenant-1', localStorageSpy);
    assert.equal(stagedQueue.length, 5);
    assert.ok(hookApi.deals.slice(0, 5).every((d) => d.stage === 'site_analysis'));

    // 2. Permanent failure returns 'failed' with 0 staging writes and does not mutate deals
    nextError = new Error('permission-denied: Missing or insufficient permissions.');
    localStorageSpy.resetCounts();
    let permanentRes!: Awaited<ReturnType<typeof hookApi.updateDealStagesBatch>>;
    await act(async () => {
      permanentRes = await hookApi.updateDealStagesBatch(
        initialDeals.slice(5, 8).map((d) => ({ id: d.id, stage: 'valuation' })),
      );
    });

    assert.equal(permanentRes.status, 'failed');
    assert.equal(permanentRes.failedCount, 3);
    assert.equal(localStorageSpy.writes, 0, 'permanent failure must never write to pending queue');
    assert.equal(localStorageSpy.removes, 0);
    assert.ok(hookApi.deals.slice(5, 8).every((d) => d.stage === 'lead'));
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
    firestoreManager.subscribeQuery = origSubscribe;
    restoreAuth();
  }
});

test('updateDealStagesBatch handles guest sessions with 1 sessionStorage read, 1 write, and 1 state update', async () => {
  const { container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const sessionStorageSpy = createInstrumentedStorage();
  const guestDeals = makeDeals(10, 'guest-analyst', 'tenant_companya');
  sessionStorageSpy.setItem('capewise_session_deals', JSON.stringify(guestDeals));
  sessionStorageSpy.resetCounts();

  let hookApi!: ReturnType<typeof useDeals>;
  let dealsTransitions = 0;

  function Harness() {
    const api = useDeals({ sessionStorage: sessionStorageSpy });
    hookApi = api;
    const prevRef = useRef(api.deals);
    useEffect(() => {
      if (prevRef.current !== api.deals) {
        dealsTransitions += 1;
        prevRef.current = api.deals;
      }
    }, [api.deals]);
    return null;
  }

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: null, claims: null } as never },
          React.createElement(
            WorkspaceContext.Provider,
            { value: { activeProject: null } as never },
            React.createElement(Harness),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(hookApi.deals.length, 10);
    sessionStorageSpy.resetCounts();
    dealsTransitions = 0;

    let res!: Awaited<ReturnType<typeof hookApi.updateDealStagesBatch>>;
    await act(async () => {
      res = await hookApi.updateDealStagesBatch(
        guestDeals.slice(0, 6).map((d) => ({ id: d.id, stage: 'due_diligence' })),
      );
    });

    assert.equal(res.status, 'staged_locally');
    assert.equal(res.stagedCount, 6);
    assert.equal(sessionStorageSpy.reads, 1, 'guest batch must read sessionStorage once');
    assert.equal(sessionStorageSpy.writes, 1, 'guest batch must write sessionStorage once');
    assert.equal(dealsTransitions, 1, 'guest batch must update deals state once');
    assert.ok(hookApi.deals.slice(0, 6).every((d) => d.stage === 'due_diligence'));
    assert.ok(hookApi.deals.slice(6).every((d) => d.stage === 'lead'));
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('createDeal and updateDeal update local state without invoking fetchDeals rescans', async () => {
  const restoreAuth = stubAuthCurrentUser({ uid: 'user-1' });
  const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);
  let capturedOnNext: ((snap: QuerySnapshot<DocumentData>) => void) | null = null;
  firestoreManager.subscribeQuery = ((
    _id: string,
    _q: unknown,
    onNext: (snap: QuerySnapshot<DocumentData>) => void,
  ) => {
    capturedOnNext = onNext;
    return () => {};
  }) as typeof firestoreManager.subscribeQuery;

  const { container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const localStorageSpy = createInstrumentedStorage();
  const initialDeals = makeDeals(3);
  let getDocsCalls = 0;
  let setDocCalls = 0;
  let updateDocCalls = 0;

  const deps: UseDealsDeps = {
    storage: localStorageSpy,
    getDocs: async () => {
      getDocsCalls += 1;
      return makeQuerySnapshot(initialDeals);
    },
    setDoc: async () => {
      setDocCalls += 1;
    },
    updateDoc: async () => {
      updateDocCalls += 1;
    },
  };

  let hookApi!: ReturnType<typeof useDeals>;
  function Harness() {
    hookApi = useDeals(deps);
    return null;
  }

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: { uid: 'user-1', tenantId: 'tenant-1' }, claims: { tenantId: 'tenant-1' } } as never },
          React.createElement(
            WorkspaceContext.Provider,
            { value: { activeProject: null } as never },
            React.createElement(Harness),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      capturedOnNext?.(makeQuerySnapshot(initialDeals));
    });

    assert.equal(getDocsCalls, 0);

    let createRes!: Awaited<ReturnType<typeof hookApi.createDeal>>;
    await act(async () => {
      createRes = await hookApi.createDeal({
        parcelId: 'wcgp-999',
        projectName: 'New Waterfront Acquisition',
        stage: 'lead',
        priority: 'High',
        value: 12_000_000,
      });
    });

    assert.equal(createRes.status, 'persisted');
    assert.equal(setDocCalls, 1);
    assert.equal(getDocsCalls, 0, 'createDeal must not trigger a post-mutation getDocs rescan');
    assert.equal(hookApi.deals.length, 4);
    assert.equal(hookApi.deals[0].id, createRes.dealId);

    await act(async () => {
      await hookApi.updateDeal('deal-1', { projectName: 'Updated Deal 1', value: 9_900_000 });
    });

    assert.equal(updateDocCalls, 1);
    assert.equal(getDocsCalls, 0, 'updateDeal must not trigger a post-mutation getDocs rescan');
    assert.equal(hookApi.deals.find((d) => d.id === 'deal-1')?.projectName, 'Updated Deal 1');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
    firestoreManager.subscribeQuery = origSubscribe;
    restoreAuth();
  }
});
