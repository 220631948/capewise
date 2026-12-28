/**
 * ============================================================
 * FILE: src/hooks/__tests__/useDealsLiveSync.unit.test.tsx
 * PURPOSE:
 *   Unit and contract tests verifying that useDeals uses a live
 *   useSafeFirestoreListener subscription without mount-time getDocs,
 *   supports { enabled: false } for write-only callers, reconciles and
 *   prunes dealSyncQueue entries without event loops, commits bulk stage
 *   updates in chunked batches, and emits single summary toasts.
 *
 * RESPONSIBILITIES:
 *   - Verify useDeals attaches 1 live listener (`deals-${uid}`) and calls getDocs 0 times on mount
 *   - Verify useDeals({ enabled: false }) attaches 0 listeners and still executes createDeal
 *   - Verify onSnapshot merges & prunes dealSyncQueue without redundant storage event loops
 *   - Verify updateDealStagesBatch commits mixed set/update ops in one chunked batch
 *   - Verify runBulkStageUpdate (Kanban onBulkMove) emits 1 summary toast and batches busy state
 *   - Verify guest sessionStorage loading and batch stage updates work without Firestore
 *   - Verify static contracts for MapPage, AddDealDialog, DealsPage, and useDeals
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act hook harness
 *   - firestoreManager.subscribeQuery spy and auth.currentUser stub
 *   - Injected UseDealsDeps spies for getDocs, setDoc, and commitBatchOperations
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom
 *   - react, react-dom/client
 *   - @/contexts/AuthContext, @/contexts/WorkspaceContext, @/hooks/useDeals
 *   - @/components/deals/dealStageMutation, @/lib/dealSyncQueue
 *   - @/utils/FirestoreListenerManager, @/lib/firebase
 *
 * DATA FLOW:
 *   Input: Mock AuthContext/WorkspaceContext, stubbed auth.currentUser, spied firestoreManager
 *   Output: Assertions on listener count, getDocs calls, batch commits, queue pruning, and toasts
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to verify live onSnapshot migration and chunked batch writes for useDeals.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useDealsLiveSync.unit.test.tsx`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import type { DocumentData, QuerySnapshot } from 'firebase/firestore';
import { AuthContext } from '@/contexts/AuthContext';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { useDeals, type UseDealsDeps, type UseDealsOptions } from '@/hooks/useDeals';
import { runBulkStageUpdate, type StageToastPayload } from '@/components/deals/dealStageMutation';
import {
  enqueuePendingDealCreate,
  enqueuePendingStageUpdate,
  PENDING_DEALS_UPDATED_EVENT,
  readPendingDealQueue,
} from '@/lib/dealSyncQueue';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import { auth } from '@/lib/firebase';
import type { BatchWriteOperation } from '@/lib/safeFirestore';
import type { DealRecord } from '@/types/domain';

function makeAuthValue(user: (Partial<User> & { uid: string; tenantId?: string }) | null) {
  return {
    user: user as unknown as User & { tenantId?: string } | null,
    claims: user ? { tenantId: user.tenantId ?? 'tenant-1', role: 'standard_user' } : null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: user ? ('standard_user' as const) : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeWorkspaceValue(tenantId = 'tenant-1') {
  return {
    activeProject: { id: 'proj-1', name: 'Test Project', tenantId } as unknown as NonNullable<
      React.ContextType<typeof WorkspaceContext>
    >['activeProject'],
    setActiveProjectId: () => {},
    isLoading: false,
    exportProjectGeoJSON: () => {},
    activeTenantId: tenantId,
    setActiveTenantId: () => {},
    updateProject: async () => {},
  };
}

function makeDeal(overrides: Partial<DealRecord> = {}): DealRecord {
  return {
    id: overrides.id ?? 'deal-1',
    parcelId: overrides.parcelId ?? 'wcgp-101',
    projectName: overrides.projectName ?? 'Sea Point Mixed-Use',
    address: overrides.address ?? '12 Main Rd, Sea Point',
    stage: overrides.stage ?? 'lead',
    priority: overrides.priority ?? 'High',
    value: overrides.value ?? 5_000_000,
    ownerUid: overrides.ownerUid ?? 'user-1',
    tenantId: overrides.tenantId ?? 'tenant-1',
    createdAt: overrides.createdAt ?? '2026-12-20T08:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-20T08:00:00.000Z',
  };
}

async function withDom(fn: (container: HTMLElement, win: Window & typeof globalThis) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/deals',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    sessionStorage: g.sessionStorage,
    CustomEvent: g.CustomEvent,
    Event: g.Event,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  g.CustomEvent = dom.window.CustomEvent;
  g.Event = dom.window.Event;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(container, dom.window as unknown as Window & typeof globalThis);
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.sessionStorage = prev.sessionStorage;
    g.CustomEvent = prev.CustomEvent;
    g.Event = prev.Event;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
}

function stubCurrentUser(mockUser: { uid: string } | null): () => void {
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

describe('useDeals live onSnapshot sync & chunked batch writes', () => {
  test('mounts with 1 live listener (deals-{uid}), calls getDocs 0 times, and normalizes snapshot stages', async () => {
    const restoreAuth = stubCurrentUser({ uid: 'user-1' });
    const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);

    let subscribeCalls = 0;
    let capturedListenerId = '';
    let capturedOnNext: ((snap: QuerySnapshot<DocumentData>) => void) | null = null;
    let getDocsCalls = 0;

    firestoreManager.subscribeQuery = ((
      id: string,
      _q: unknown,
      onNext: (snap: QuerySnapshot<DocumentData>) => void,
    ) => {
      subscribeCalls += 1;
      capturedListenerId = id;
      capturedOnNext = onNext;
      return () => {};
    }) as typeof firestoreManager.subscribeQuery;

    try {
      await withDom(async (container) => {
        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);
        let latest: ReturnType<typeof useDeals> | null = null;

        const opts: UseDealsOptions = {
          deps: {
            getDocs: (async () => {
              getDocsCalls += 1;
              return { docs: [] } as unknown as QuerySnapshot<DocumentData>;
            }) as unknown as UseDealsDeps['getDocs'],
          },
        };

        function Harness() {
          latest = useDeals(opts);
          return null;
        }

        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' })}>
              <WorkspaceContext.Provider value={makeWorkspaceValue('tenant-1')}>
                <Harness />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        assert.equal(getDocsCalls, 0, 'useDeals must not invoke getDocs on mount');
        assert.equal(subscribeCalls, 1, 'useDeals must subscribe once via useSafeFirestoreListener');
        assert.equal(capturedListenerId, 'deals-user-1');
        assert.equal(latest?.isLoading, true);

        const fakeSnap = {
          docs: [
            {
              id: 'deal-legacy',
              data: () => ({
                ...makeDeal({ id: 'deal-legacy' }),
                stage: 'Prospecting',
              }),
            },
          ],
        } as unknown as QuerySnapshot<DocumentData>;

        await act(async () => {
          capturedOnNext?.(fakeSnap);
        });

        assert.equal(latest?.isLoading, false);
        assert.equal(latest?.deals.length, 1);
        assert.equal(latest?.deals[0].stage, 'lead', 'legacy stage should be normalized via normalizeDealStage');

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      firestoreManager.subscribeQuery = origSubscribe;
      restoreAuth();
    }
  });

  test('does not hang in isLoading=true when auth.currentUser is null (Lighthouse / unauthenticated)', async () => {
    const restoreAuth = stubCurrentUser(null);
    const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);
    let subscribeCalls = 0;

    firestoreManager.subscribeQuery = (() => {
      subscribeCalls += 1;
      return () => {};
    }) as typeof firestoreManager.subscribeQuery;

    try {
      await withDom(async (container) => {
        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);
        let latest: ReturnType<typeof useDeals> | null = null;

        function Harness() {
          latest = useDeals();
          return null;
        }

        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' })}>
              <WorkspaceContext.Provider value={makeWorkspaceValue('tenant-1')}>
                <Harness />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        assert.equal(subscribeCalls, 0);
        assert.equal(latest?.isLoading, false, 'isLoading must not hang when auth.currentUser is null');

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      firestoreManager.subscribeQuery = origSubscribe;
      restoreAuth();
    }
  });

  test('write-only caller passing { enabled: false } opens 0 listeners and still executes createDeal', async () => {
    const restoreAuth = stubCurrentUser({ uid: 'user-1' });
    const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);

    let subscribeCalls = 0;
    let getDocsCalls = 0;
    let setDocCalls = 0;

    firestoreManager.subscribeQuery = (() => {
      subscribeCalls += 1;
      return () => {};
    }) as typeof firestoreManager.subscribeQuery;

    try {
      await withDom(async (container) => {
        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);
        let latest: ReturnType<typeof useDeals> | null = null;

        const opts: UseDealsOptions = {
          enabled: false,
          deps: {
            getDocs: (async () => {
              getDocsCalls += 1;
              return { docs: [] } as unknown as QuerySnapshot<DocumentData>;
            }) as unknown as UseDealsDeps['getDocs'],
            setDoc: (async () => {
              setDocCalls += 1;
            }) as unknown as UseDealsDeps['setDoc'],
          },
        };

        function Harness() {
          latest = useDeals(opts);
          return null;
        }

        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' })}>
              <WorkspaceContext.Provider value={makeWorkspaceValue('tenant-1')}>
                <Harness />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        assert.equal(subscribeCalls, 0, 'enabled: false must open 0 Firestore listeners');
        assert.equal(latest?.isLoading, false);

        let createResult: Awaited<ReturnType<ReturnType<typeof useDeals>['createDeal']>> | null = null;
        await act(async () => {
          createResult = await latest!.createDeal({
            parcelId: 'wcgp-99',
            projectName: 'Newlands Site',
            address: '9 Main St',
            stage: 'lead',
            priority: 'Medium',
            value: 3_500_000,
            tenantId: 'tenant-1',
          });
        });

        assert.equal(setDocCalls, 1);
        assert.equal(getDocsCalls, 0, 'createDeal must not invoke getDocs after persisting');
        assert.equal(createResult?.status, 'persisted');
        assert.ok(createResult?.dealId);

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      firestoreManager.subscribeQuery = origSubscribe;
      restoreAuth();
    }
  });

  test('onSnapshot merges and prunes dealSyncQueue entries without redundant storage event loops', async () => {
    const restoreAuth = stubCurrentUser({ uid: 'user-1' });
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

    try {
      await withDom(async (container, win) => {
        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);
        let latest: ReturnType<typeof useDeals> | null = null;

        // Pre-seed pending queue with one deal that Firestore will confirm and one still unsynced
        enqueuePendingDealCreate(
          'user-1',
          'tenant-1',
          makeDeal({ id: 'deal-confirmed', stage: 'qualified' }),
          'offline',
        );
        enqueuePendingDealCreate(
          'user-1',
          'tenant-1',
          makeDeal({ id: 'deal-still-pending', stage: 'lead' }),
          'offline',
        );

        let queueEventCount = 0;
        win.addEventListener(PENDING_DEALS_UPDATED_EVENT, () => {
          queueEventCount += 1;
        });

        function Harness() {
          latest = useDeals();
          return null;
        }

        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' })}>
              <WorkspaceContext.Provider value={makeWorkspaceValue('tenant-1')}>
                <Harness />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        const storageProto = Object.getPrototypeOf(win.localStorage) as Storage;
        const origGetItem = storageProto.getItem;
        let storageReads = 0;
        storageProto.getItem = function (this: Storage, key: string) {
          storageReads += 1;
          return origGetItem.call(this, key);
        };

        try {
          const fakeSnap = {
            docs: [
              {
                id: 'deal-confirmed',
                data: () => makeDeal({ id: 'deal-confirmed', stage: 'qualified' }),
              },
            ],
          } as unknown as QuerySnapshot<DocumentData>;

          await act(async () => {
            capturedOnNext?.(fakeSnap);
          });

          assert.equal(queueEventCount, 1, 'pruning should dispatch PENDING_DEALS_UPDATED_EVENT once');
          assert.equal(
            storageReads,
            1,
            'originating useDeals instance must not re-read localStorage from its own prune event',
          );
          assert.deepEqual(
            latest?.pendingSyncItems.map((i) => i.dealId),
            ['deal-still-pending'],
          );
          assert.deepEqual(
            latest?.deals.map((d) => d.id).sort(),
            ['deal-confirmed', 'deal-still-pending'],
          );

          // Delivering the same snapshot again should have prunedCount === 0 and dispatch 0 events
          await act(async () => {
            capturedOnNext?.(fakeSnap);
          });
          assert.equal(queueEventCount, 1, 'subsequent snapshot with prunedCount=0 must not dispatch queue event');
        } finally {
          storageProto.getItem = origGetItem;
        }

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      firestoreManager.subscribeQuery = origSubscribe;
      restoreAuth();
    }
  });

  test('updateDealStagesBatch commits mixed set/update ops in one chunked batch and handles transient staging', async () => {
    const restoreAuth = stubCurrentUser({ uid: 'user-1' });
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

    try {
      await withDom(async (container) => {
        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);
        let latest: ReturnType<typeof useDeals> | null = null;
        let getDocsCalls = 0;
        let batchCommitCalls = 0;
        let capturedOps: ReadonlyArray<BatchWriteOperation> = [];
        let shouldFailTransient = false;

        // Seed a pending create for deal-pending so batch mixes set + update
        enqueuePendingDealCreate(
          'user-1',
          'tenant-1',
          makeDeal({ id: 'deal-pending', stage: 'lead' }),
          'offline',
        );
        enqueuePendingStageUpdate(
          'user-1',
          'tenant-1',
          'deal-2',
          'qualified',
          '2026-12-26T00:00:00.000Z',
          'offline',
        );

        const opts: UseDealsOptions = {
          deps: {
            getDocs: (async () => {
              getDocsCalls += 1;
              return { docs: [] } as unknown as QuerySnapshot<DocumentData>;
            }) as unknown as UseDealsDeps['getDocs'],
            commitBatchOperations: (async (_db: unknown, ops: ReadonlyArray<BatchWriteOperation>) => {
              batchCommitCalls += 1;
              capturedOps = ops;
              if (shouldFailTransient) {
                throw new Error('unavailable: client is offline');
              }
              return 1;
            }) as unknown as UseDealsDeps['commitBatchOperations'],
          },
        };

        function Harness() {
          latest = useDeals(opts);
          return null;
        }

        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' })}>
              <WorkspaceContext.Provider value={makeWorkspaceValue('tenant-1')}>
                <Harness />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        await act(async () => {
          capturedOnNext?.({
            docs: [
              { id: 'deal-1', data: () => makeDeal({ id: 'deal-1', stage: 'lead' }) },
              { id: 'deal-2', data: () => makeDeal({ id: 'deal-2', stage: 'lead' }) },
            ],
          } as unknown as QuerySnapshot<DocumentData>);
        });

        let batchRes: Awaited<ReturnType<ReturnType<typeof useDeals>['updateDealStagesBatch']>> | null = null;
        await act(async () => {
          batchRes = await latest!.updateDealStagesBatch([
            { id: 'deal-pending', stage: 'site_analysis' },
            { id: 'deal-1', stage: 'qualified' },
            { id: 'deal-2', stage: 'valuation' },
          ]);
        });

        assert.equal(batchCommitCalls, 1, 'all 3 updates must commit in one batch call');
        assert.equal(getDocsCalls, 0, 'updateDealStagesBatch must never invoke getDocs');
        assert.equal(capturedOps.length, 3);
        assert.equal(capturedOps[0].type, 'set', 'pending create must use batch set');
        assert.equal(capturedOps[1].type, 'update', 'existing doc must use batch update');
        assert.equal(capturedOps[2].type, 'update', 'existing doc must use batch update');
        assert.equal(batchRes?.status, 'persisted');
        assert.deepEqual(batchRes?.dealIds, ['deal-pending', 'deal-1', 'deal-2']);
        assert.equal(batchRes?.persistedCount, 3);
        assert.deepEqual(readPendingDealQueue('user-1', 'tenant-1'), []);

        // Now verify transient failure stages all items in one batch
        shouldFailTransient = true;
        let transientRes: Awaited<ReturnType<ReturnType<typeof useDeals>['updateDealStagesBatch']>> | null = null;
        await act(async () => {
          transientRes = await latest!.updateDealStagesBatch([
            { id: 'deal-1', stage: 'due_diligence' },
            { id: 'deal-2', stage: 'negotiation' },
          ]);
        });

        assert.equal(transientRes?.status, 'staged_locally');
        assert.deepEqual(transientRes?.dealIds, ['deal-1', 'deal-2']);
        assert.equal(transientRes?.stagedCount, 2);
        assert.equal(transientRes?.failedCount, 0);
        assert.equal(readPendingDealQueue('user-1', 'tenant-1').length, 2);

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      firestoreManager.subscribeQuery = origSubscribe;
      restoreAuth();
    }
  });

  test('runBulkStageUpdate (Kanban onBulkMove) commits once, batches busy state, and emits 1 summary toast', async () => {
    const busyRef = { current: new Set<string>(['deal-already-busy']) };
    let busyState = new Set<string>(['deal-already-busy']);
    let setBusyCalls = 0;
    const setBusyDealIds: React.Dispatch<React.SetStateAction<Set<string>>> = (updater) => {
      setBusyCalls += 1;
      busyState = typeof updater === 'function' ? updater(busyState) : updater;
    };

    const toasts: StageToastPayload[] = [];
    let batchCalls = 0;
    let receivedUpdates: ReadonlyArray<{ id: string; stage: string }> = [];

    const result = await runBulkStageUpdate({
      dealIds: ['deal-1', 'deal-2', 'deal-3', 'deal-already-busy', 'deal-2'],
      newStage: 'valuation',
      busyDealIdsRef: busyRef,
      setBusyDealIds,
      updateDealStagesBatch: async (updates) => {
        batchCalls += 1;
        receivedUpdates = updates.map((u) => ({ id: u.id, stage: String(u.stage) }));
        assert.equal(busyRef.current.has('deal-1'), true);
        assert.equal(busyRef.current.has('deal-2'), true);
        assert.equal(busyRef.current.has('deal-3'), true);
        return {
          status: 'persisted',
          dealIds: updates.map((u) => u.id),
          persistedCount: updates.length,
          stagedCount: 0,
          failedCount: 0,
        };
      },
      toast: (payload) => {
        toasts.push(payload);
      },
    });

    assert.equal(batchCalls, 1, 'Kanban bulk move must invoke updateDealStagesBatch once');
    assert.deepEqual(receivedUpdates, [
      { id: 'deal-1', stage: 'valuation' },
      { id: 'deal-2', stage: 'valuation' },
      { id: 'deal-3', stage: 'valuation' },
    ]);
    assert.equal(setBusyCalls, 2, 'busy state must update only twice (start + finally), not 2N');
    assert.equal(toasts.length, 1, 'Kanban bulk move must emit exactly 1 summary toast');
    assert.equal(toasts[0].title, 'Bulk Move Complete');
    assert.equal(result, true);
    assert.equal(busyState.has('deal-1'), false);
    assert.equal(busyState.has('deal-already-busy'), true);
  });

  test('guest mode (user === null) loads and updates sessionStorage deals without Firestore listeners', async () => {
    const restoreAuth = stubCurrentUser(null);
    const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);
    let subscribeCalls = 0;

    firestoreManager.subscribeQuery = (() => {
      subscribeCalls += 1;
      return () => {};
    }) as typeof firestoreManager.subscribeQuery;

    try {
      await withDom(async (container, win) => {
        win.sessionStorage.setItem(
          'capewise_session_deals',
          JSON.stringify([makeDeal({ id: 'guest-1', stage: 'lead', ownerUid: 'guest-analyst' })]),
        );

        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);
        let latest: ReturnType<typeof useDeals> | null = null;

        function Harness() {
          latest = useDeals();
          return null;
        }

        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue(null)}>
              <WorkspaceContext.Provider value={makeWorkspaceValue('tenant-1')}>
                <Harness />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        assert.equal(subscribeCalls, 0);
        assert.equal(latest?.isLoading, false);
        assert.equal(latest?.deals.length, 1);
        assert.equal(latest?.deals[0].id, 'guest-1');

        await act(async () => {
          const res = await latest!.updateDealStagesBatch([{ id: 'guest-1', stage: 'qualified' }]);
          assert.equal(res.status, 'staged_locally');
          assert.deepEqual(res.dealIds, ['guest-1']);
          assert.equal(res.stagedCount, 1);
        });

        assert.equal(latest?.deals[0].stage, 'qualified');
        const saved = JSON.parse(win.sessionStorage.getItem('capewise_session_deals') || '[]');
        assert.equal(saved[0].stage, 'qualified');

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      firestoreManager.subscribeQuery = origSubscribe;
      restoreAuth();
    }
  });
});

describe('Deals live sync & batch write source contracts', () => {
  test('write-only callers disable useDeals listener and post-mutation fetchDeals calls are removed', () => {
    const mapPageSrc = fs.readFileSync(path.resolve('src/pages/app/MapPage.tsx'), 'utf8');
    const addDialogSrc = fs.readFileSync(path.resolve('src/components/deals/AddDealDialog.tsx'), 'utf8');
    const dealsPageSrc = fs.readFileSync(path.resolve('src/pages/app/DealsPage.tsx'), 'utf8');
    const useDealsSrc = fs.readFileSync(path.resolve('src/hooks/useDeals.ts'), 'utf8');

    assert.match(
      mapPageSrc,
      /useDeals\s*\(\s*\{\s*enabled:\s*false\s*\}\s*\)/,
      'MapPage must call useDeals({ enabled: false })',
    );
    assert.match(
      addDialogSrc,
      /useDeals\s*\(\s*\{\s*enabled:\s*false\s*\}\s*\)/,
      'AddDealDialog must call useDeals({ enabled: false })',
    );
    assert.ok(
      !/await\s+fetchDeals\s*\(/.test(useDealsSrc),
      'useDeals.ts must not await fetchDeals() after mutations',
    );
    assert.ok(
      !/await\s+fetchDeals\s*\(/.test(dealsPageSrc),
      'DealsPage.tsx must not await fetchDeals() after mutations',
    );
    assert.ok(
      !/onSuccess=\{\(\)\s*=>\s*fetchDeals\(\)\}/.test(dealsPageSrc),
      'DealsPage AddDealDialog must not trigger fetchDeals() onSuccess',
    );
    assert.match(
      dealsPageSrc,
      /await\s+updateDealStagesBatch\s*\(/,
      'DealsPage handleBatchAdvance must use updateDealStagesBatch',
    );
    assert.match(
      dealsPageSrc,
      /runBulkStageUpdate\s*\(/,
      'DealsPage Kanban onBulkMove must use runBulkStageUpdate',
    );
    assert.match(
      useDealsSrc,
      /where\('ownerUid',\s*'==',\s*user\.uid\)/,
      'useDeals must preserve ownerUid == user.uid query predicate',
    );
  });
});
