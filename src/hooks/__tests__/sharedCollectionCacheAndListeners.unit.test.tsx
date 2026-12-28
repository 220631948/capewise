/**
 * ============================================================
 * FILE: src/hooks/__tests__/sharedCollectionCacheAndListeners.unit.test.tsx
 * PURPOSE:
 *   Unit and regression tests verifying:
 *   - Reference-counted listener sharing, snapshot replay, grace-period reuse,
 *     user-isolation teardown, and clearAll() in FirestoreListenerManager
 *   - Write-only useAnnotationMutations() and ParcelNotesPanel opening 0 listeners
 *   - Concurrent useAnnotations() subscribers sharing 1 live onSnapshot stream
 *   - Tenant-scoped in-memory caching, in-flight deduplication, mutation sync,
 *     pending offline queue merging, and sign-out/tenant-switch invalidation
 *     in useDeals() and useProjects()
 *   - 0 redundant Firestore reads across 25 parcel-switch remounts
 *
 * RESPONSIBILITIES:
 *   - Guard against read amplification when RightDetailDrawerContent remounts
 *     via key={singleParcelKey}
 *   - Verify cross-consumer cache synchronization on mutations (e.g. deal notes)
 *   - Verify zero cross-tenant or post-logout cache/listener leakage
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - FirestoreListenerManager ref-counting & grace window tests
 *   - useAnnotations / useAnnotationMutations / ParcelNotesPanel listener count tests
 *   - useDeals 25-remount cache reuse, updateDeal propagation, pending queue, and invalidation tests
 *   - useProjects 25-remount cache reuse, CRUD sync, and invalidation tests
 *   - Static contract checks on RightDetailDrawer.tsx and ParcelNotesPanel.tsx
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom
 *   - react, react-dom/client
 *   - @/utils/FirestoreListenerManager, @/lib/collectionCacheRegistry
 *   - @/hooks/useAnnotations, @/hooks/useDeals, @/hooks/useProjects
 *   - @/components/property/ParcelNotesPanel
 *
 * DATA FLOW:
 *   Input: Mock AuthContext / WorkspaceContext / ToastContext, stubbed Firestore adapters
 *   Output: Assertions on query/listener call counts, shared state sync, and cleanup
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to verify shared collection caches and ref-counted annotation listeners.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/sharedCollectionCacheAndListeners.unit.test.tsx`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import type { DocumentData, Query, QuerySnapshot } from 'firebase/firestore';
import { AuthContext } from '@/contexts/AuthContext';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import { clearAllCollectionCaches } from '@/lib/collectionCacheRegistry';
import { auth } from '@/lib/firebase';
import { useAnnotations, useAnnotationMutations } from '@/hooks/useAnnotations';
import {
  useDeals,
  clearDealsCache,
  __setDealsFirestoreForTesting,
  type DealRecord,
} from '@/hooks/useDeals';
import {
  useProjects,
  clearProjectsCache,
  __setProjectsRuntimeForTesting,
  type SavedProject,
} from '@/hooks/useProjects';
import { ParcelNotesPanel } from '@/components/property/ParcelNotesPanel';
import { enqueuePendingDealCreate } from '@/lib/dealSyncQueue';

function makeAuthValue(user: (Partial<User> & { uid: string; tenantId?: string }) | null) {
  return {
    user: user as (User & { tenantId?: string }) | null,
    claims: user ? { tenantId: user.tenantId ?? user.uid, role: 'standard_user' } : null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {
      clearAllCollectionCaches();
    },
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: user ? ('standard_user' as const) : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeWorkspaceValue(tenantId: string) {
  const activeProject = {
    id: 'proj-1',
    ownerUid: 'user-1',
    title: 'Test Workspace',
    description: '',
    privacy: 'private' as const,
    status: 'active' as const,
    tags: [],
    linkedSavedMapIds: [],
    bookmarkIds: [],
    sourceRefs: [],
    tenantId,
    createdAt: null,
    updatedAt: null,
  } as SavedProject;
  return {
    projects: [activeProject],
    activeProject,
    setActiveProjectId: () => {},
    isLoading: false,
    ensureWorkspace: async () => activeProject,
    saveMapState: async () => {},
    exportProjectGeoJSON: () => {},
    activeTenantId: tenantId,
    setActiveTenantId: () => {},
    updateProject: async () => {},
  };
}

async function withDom(fn: (container: HTMLElement) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    sessionStorage: g.sessionStorage,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    CustomEvent: g.CustomEvent,
    Event: g.Event,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.CustomEvent = dom.window.CustomEvent;
  g.Event = dom.window.Event;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(container);
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.sessionStorage = prev.sessionStorage;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.CustomEvent = prev.CustomEvent;
    g.Event = prev.Event;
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

function makeFakeSnapshot(docs: Array<{ id: string; data: Record<string, unknown> }>): QuerySnapshot<DocumentData> {
  return {
    docs: docs.map((d) => ({
      id: d.id,
      data: () => d.data,
    })),
  } as unknown as QuerySnapshot<DocumentData>;
}

const FAKE_QUERY = {} as unknown as Query<DocumentData, DocumentData>;

describe('FirestoreListenerManager reference counting and grace window', () => {
  test('shares 1 onSnapshot across concurrent subscribers, replays latest snapshot, and reuses stream across rapid unmount-remount', async () => {
    const restoreAuth = stubCurrentUser({ uid: 'user-a' });
    let snapshotOpens = 0;
    let snapshotCloses = 0;
    let emitNext: ((snap: QuerySnapshot<DocumentData>) => void) | null = null;

    firestoreManager.clearAll();
    firestoreManager.setUnmountGraceMs(40);
    firestoreManager.setSnapshotFactoryForTesting((_q, onNext) => {
      snapshotOpens += 1;
      emitNext = onNext;
      return () => {
        snapshotCloses += 1;
      };
    });

    try {
      const sub1Snaps: QuerySnapshot<DocumentData>[] = [];
      const sub2Snaps: QuerySnapshot<DocumentData>[] = [];

      const unsub1 = firestoreManager.subscribeQuery(
        'annotations-tenant-1-all-all',
        FAKE_QUERY,
        (s) => sub1Snaps.push(s),
      );
      const unsub2 = firestoreManager.subscribeQuery(
        'annotations-tenant-1-all-all',
        FAKE_QUERY,
        (s) => sub2Snaps.push(s),
      );

      assert.equal(snapshotOpens, 1, 'two concurrent subscribers must open only 1 onSnapshot');
      assert.equal(snapshotCloses, 0, 'second subscriber must not close the first stream');
      assert.equal(firestoreManager.getSubscriberCount('annotations-tenant-1-all-all'), 2);

      const snap1 = makeFakeSnapshot([{ id: 'ann-1', data: { title: 'First' } }]);
      emitNext?.(snap1);
      assert.equal(sub1Snaps.length, 1);
      assert.equal(sub2Snaps.length, 1);

      // Unsubscribing first subscriber keeps underlying listener open for second
      unsub1();
      assert.equal(snapshotCloses, 0);
      assert.equal(firestoreManager.getSubscriberCount('annotations-tenant-1-all-all'), 1);

      // Unsubscribing second starts grace period (does not immediately close)
      unsub2();
      assert.equal(snapshotCloses, 0, 'stream should remain warm during unmount grace window');

      // Re-subscribing within grace window reuses the stream and replays latestSnapshot synchronously
      const sub3Snaps: QuerySnapshot<DocumentData>[] = [];
      const unsub3 = firestoreManager.subscribeQuery(
        'annotations-tenant-1-all-all',
        FAKE_QUERY,
        (s) => sub3Snaps.push(s),
      );
      assert.equal(snapshotOpens, 1, 'remount within grace window must reuse existing onSnapshot');
      assert.equal(sub3Snaps.length, 1, 'remounted subscriber must immediately receive latestSnapshot');
      assert.equal(sub3Snaps[0], snap1);

      // Unsubscribing and waiting past grace window tears down cleanly
      unsub3();
      await new Promise((resolve) => setTimeout(resolve, 80));
      assert.equal(snapshotCloses, 1, 'underlying stream must unsubscribe after grace window expires');
      assert.equal(firestoreManager.getActiveListenerCount(), 0);
    } finally {
      firestoreManager.clearAll();
      firestoreManager.setSnapshotFactoryForTesting(null);
      firestoreManager.setUnmountGraceMs(5_000);
      restoreAuth();
    }
  });

  test('tears down immediately on user switch or clearAll()', () => {
    let restoreAuth = stubCurrentUser({ uid: 'user-a' });
    let snapshotOpens = 0;
    let snapshotCloses = 0;

    firestoreManager.clearAll();
    firestoreManager.setUnmountGraceMs(5_000);
    firestoreManager.setSnapshotFactoryForTesting(() => {
      snapshotOpens += 1;
      return () => {
        snapshotCloses += 1;
      };
    });

    try {
      const unsubA = firestoreManager.subscribeQuery('shared-id', FAKE_QUERY, () => {});
      assert.equal(snapshotOpens, 1);

      // Switch user while listener is still active on same id
      restoreAuth();
      restoreAuth = stubCurrentUser({ uid: 'user-b' });

      const unsubB = firestoreManager.subscribeQuery('shared-id', FAKE_QUERY, () => {});
      assert.equal(snapshotCloses, 1, 'user switch must immediately tear down previous user listener');
      assert.equal(snapshotOpens, 2, 'user switch must open a fresh listener for the new user');

      unsubA(); // stale cleanup must be a safe no-op
      assert.equal(snapshotCloses, 1);

      // clearAll() immediately closes active/grace-period streams
      clearAllCollectionCaches();
      assert.equal(snapshotCloses, 2);
      assert.equal(firestoreManager.getActiveListenerCount(), 0);
      unsubB();
    } finally {
      firestoreManager.clearAll();
      firestoreManager.setSnapshotFactoryForTesting(null);
      restoreAuth();
    }
  });
});

describe('useAnnotations sharing and write-only ParcelNotesPanel', () => {
  test('two concurrent useAnnotations() share 1 onSnapshot, 25 remounts trigger 0 extra reads, and ParcelNotesPanel opens 0 annotation listeners', async () => {
    const restoreAuth = stubCurrentUser({ uid: 'user-1' });
    let snapshotOpens = 0;
    let emitNext: ((snap: QuerySnapshot<DocumentData>) => void) | null = null;

    firestoreManager.clearAll();
    firestoreManager.setUnmountGraceMs(5_000);
    firestoreManager.setSnapshotFactoryForTesting((_q, onNext) => {
      snapshotOpens += 1;
      emitNext = onNext;
      return () => {};
    });

    clearDealsCache();
    __setDealsFirestoreForTesting({
      getDocs: (async () => makeFakeSnapshot([])) as unknown as typeof import('@/lib/safeFirestore').getDocs,
    });

    try {
      await withDom(async (container) => {
        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);

        let a1Count = 0;
        let a2Count = 0;

        function ReaderOne() {
          const { annotations } = useAnnotations();
          a1Count = annotations.length;
          return null;
        }
        function ReaderTwo() {
          const { annotations } = useAnnotations();
          a2Count = annotations.length;
          return null;
        }

        const authVal = makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' });
        const wsVal = makeWorkspaceValue('tenant-1');

        await act(async () => {
          root.render(
            <AuthContext.Provider value={authVal}>
              <WorkspaceContext.Provider value={wsVal}>
                <ReaderOne />
                <ReaderTwo />
                <ParcelNotesPanel parcel={{ id: 'parcel-1', erfNumber: '1001' }} />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        assert.equal(snapshotOpens, 1, 'two useAnnotations() + ParcelNotesPanel must open exactly 1 annotations listener');

        await act(async () => {
          emitNext?.(
            makeFakeSnapshot([
              { id: 'ann-1', data: { title: 'Note A', targetId: 'parcel-1', updatedAt: { seconds: 200 } } },
            ]),
          );
        });

        assert.equal(a1Count, 1);
        assert.equal(a2Count, 1);

        // Simulate 25 parcel switches remounting a keyed subtree
        for (let i = 1; i <= 25; i += 1) {
          await act(async () => {
            root.render(
              <AuthContext.Provider value={authVal}>
                <WorkspaceContext.Provider value={wsVal}>
                  <React.Fragment key={`parcel-${i}`}>
                    <ReaderOne />
                    <ParcelNotesPanel parcel={{ id: `parcel-${i}`, erfNumber: String(1000 + i) }} />
                  </React.Fragment>
                </WorkspaceContext.Provider>
              </AuthContext.Provider>,
            );
          });
        }

        assert.equal(snapshotOpens, 1, '25 parcel-switch remounts must perform 0 additional annotations onSnapshot opens');
        assert.equal(a1Count, 1, 'remounted consumer must immediately receive replayed annotations');

        // Standalone ParcelNotesPanel + useAnnotationMutations must open 0 listeners after clearAll
        await act(async () => {
          root.unmount();
        });
        firestoreManager.clearAll();
        snapshotOpens = 0;

        const root2 = createRoot(container);
        function WriteOnlyConsumer() {
          const { createAnnotation } = useAnnotationMutations();
          assert.equal(typeof createAnnotation, 'function');
          return null;
        }

        await act(async () => {
          root2.render(
            <AuthContext.Provider value={authVal}>
              <WorkspaceContext.Provider value={wsVal}>
                <WriteOnlyConsumer />
                <ParcelNotesPanel parcel={{ id: 'parcel-99', erfNumber: '1099' }} />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        assert.equal(snapshotOpens, 0, 'ParcelNotesPanel and useAnnotationMutations must open 0 annotation listeners');

        await act(async () => {
          root2.unmount();
        });
      });
    } finally {
      firestoreManager.clearAll();
      firestoreManager.setSnapshotFactoryForTesting(null);
      clearDealsCache();
      __setDealsFirestoreForTesting(null);
      restoreAuth();
    }
  });
});

describe('useDeals shared tenant-scoped cache', () => {
  test('reuses cached deals across 25 remounts, syncs updateDeal across mounted consumers, merges pending queue, and clears on tenant switch/sign-out', async () => {
    clearDealsCache();

    let getDocsCalls = 0;
    let updateDocCalls = 0;
    let remoteDeals: Array<{ id: string; data: Record<string, unknown> }> = [
      {
        id: 'deal-1',
        data: {
          projectName: 'Sea Point Erf 1001',
          parcelId: 'parcel-1',
          erfNumber: '1001',
          stage: 'lead',
          ownerUid: 'user-1',
          tenantId: 'tenant-1',
          notes: 'Initial note',
          activityCount: 1,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      },
    ];

    __setDealsFirestoreForTesting({
      getDocs: (async () => {
        getDocsCalls += 1;
        return makeFakeSnapshot(remoteDeals);
      }) as unknown as typeof import('@/lib/safeFirestore').getDocs,
      updateDoc: (async () => {
        updateDocCalls += 1;
      }) as unknown as typeof import('@/lib/safeFirestore').updateDoc,
    });

    try {
      await withDom(async (container) => {
        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);

        // Stage a pending offline deal create before initial fetch to verify mergeDealsWithPendingQueue
        const stagedDeal: DealRecord = {
          id: 'deal-pending-1',
          projectName: 'Offline Staged Deal',
          parcelId: 'parcel-offline',
          erfNumber: '9999',
          stage: 'lead',
          ownerUid: 'user-1',
          tenantId: 'tenant-1',
          createdAt: '2026-12-02T00:00:00.000Z',
          updatedAt: '2026-12-02T00:00:00.000Z',
        } as DealRecord;
        enqueuePendingDealCreate('user-1', 'tenant-1', stagedDeal, 'offline');

        let consumerA: ReturnType<typeof useDeals> | null = null;
        let consumerB: ReturnType<typeof useDeals> | null = null;

        function ConsumerA() {
          consumerA = useDeals();
          return null;
        }
        function ConsumerB() {
          consumerB = useDeals();
          return null;
        }

        const authT1 = makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' });
        const wsT1 = makeWorkspaceValue('tenant-1');

        await act(async () => {
          root.render(
            <AuthContext.Provider value={authT1}>
              <WorkspaceContext.Provider value={wsT1}>
                <ConsumerA />
                <ConsumerB />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        assert.equal(getDocsCalls, 1, 'two concurrent useDeals() must deduplicate to 1 getDocs call');
        assert.equal(consumerA?.deals.length, 2, 'must merge Firestore deal + pending offline queued deal');
        assert.equal(consumerB?.deals.length, 2);

        // Simulate 25 parcel switches remounting ConsumerB
        for (let i = 1; i <= 25; i += 1) {
          await act(async () => {
            root.render(
              <AuthContext.Provider value={authT1}>
                <WorkspaceContext.Provider value={wsT1}>
                  <ConsumerA />
                  <ConsumerB key={`parcel-${i}`} />
                </WorkspaceContext.Provider>
              </AuthContext.Provider>,
            );
          });
        }

        assert.equal(getDocsCalls, 1, '25 parcel switches must trigger 0 redundant deals getDocs calls');

        // Updating a deal in ConsumerB (like ParcelNotesPanel) must immediately update ConsumerA
        await act(async () => {
          await consumerB!.updateDeal('deal-1', {
            notes: 'Initial note\n\n---\nSite visit booked',
            activityCount: 2,
          });
        });

        assert.equal(updateDocCalls, 1);
        const updatedInA = consumerA?.deals.find((d) => d.id === 'deal-1');
        assert.equal(updatedInA?.notes, 'Initial note\n\n---\nSite visit booked');
        assert.equal(updatedInA?.activityCount, 2);

        // Switching tenantId must clear tenant-1 cache and fetch tenant-2 cleanly
        remoteDeals = [
          {
            id: 'deal-t2',
            data: {
              projectName: 'Tenant 2 Deal',
              stage: 'lead',
              ownerUid: 'user-1',
              tenantId: 'tenant-2',
              createdAt: '2026-12-03T00:00:00.000Z',
              updatedAt: '2026-12-03T00:00:00.000Z',
            },
          },
        ];

        const authT2 = makeAuthValue({ uid: 'user-1', tenantId: 'tenant-2' });
        const wsT2 = makeWorkspaceValue('tenant-2');

        await act(async () => {
          root.render(
            <AuthContext.Provider value={authT2}>
              <WorkspaceContext.Provider value={wsT2}>
                <ConsumerA />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        assert.equal(getDocsCalls, 2, 'tenant switch must fetch fresh deals for the new tenant');
        assert.deepEqual(
          consumerA?.deals.map((d) => d.id),
          ['deal-t2'],
          'tenant-1 deals must not leak into tenant-2',
        );

        // Signing out must clear cached deals immediately
        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue(null)}>
              <WorkspaceContext.Provider value={wsT2}>
                <ConsumerA />
              </WorkspaceContext.Provider>
            </AuthContext.Provider>,
          );
        });

        assert.deepEqual(consumerA?.deals, [], 'sign-out must clear cached deals immediately');

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      clearDealsCache();
      __setDealsFirestoreForTesting(null);
    }
  });
});

describe('useProjects shared tenant-scoped cache', () => {
  test('reuses cached projects across 25 remounts, syncs CRUD mutations across consumers, and clears on tenant switch/sign-out', async () => {
    clearProjectsCache();

    let getDocsCalls = 0;
    let projectStore: SavedProject[] = [
      {
        id: 'proj-1',
        ownerUid: 'user-1',
        tenantId: 'tenant-1',
        title: 'Cape Town CBD',
        description: 'Initial',
        privacy: 'private',
        status: 'active',
        tags: [],
        linkedSavedMapIds: [],
        bookmarkIds: [],
        sourceRefs: [],
        createdAt: { seconds: 100 },
        updatedAt: { seconds: 100 },
      },
    ];

    __setProjectsRuntimeForTesting({
      db: {},
      collection: () => ({}),
      query: () => ({}),
      where: () => ({}),
      orderBy: () => ({}),
      limit: () => ({}),
      doc: (_db, _col, id) => ({ id }),
      serverTimestamp: () => ({ seconds: Math.floor(Date.now() / 1000) }),
      waitForAuthToBeReady: async () => {},
      getDocs: async () => {
        getDocsCalls += 1;
        return {
          docs: projectStore.map((p) => ({
            id: p.id,
            data: () => ({ ...p }),
          })),
        };
      },
      setDoc: async (_ref, data) => {
        projectStore = [data as SavedProject, ...projectStore];
      },
      updateDoc: async (ref, updates) => {
        const targetId = (ref as { id: string }).id;
        const patch = updates as Partial<SavedProject>;
        projectStore = projectStore.map((p) => (p.id === targetId ? { ...p, ...patch } : p));
      },
      deleteDoc: async (ref) => {
        const targetId = (ref as { id: string }).id;
        projectStore = projectStore.filter((p) => p.id !== targetId);
      },
    });

    try {
      await withDom(async (container) => {
        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);

        let workspaceProjects: ReturnType<typeof useProjects> | null = null;
        let drawerProjects: ReturnType<typeof useProjects> | null = null;

        function WorkspaceConsumer() {
          workspaceProjects = useProjects();
          return null;
        }
        function DrawerConsumer() {
          drawerProjects = useProjects();
          return null;
        }

        const authT1 = makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' });

        await act(async () => {
          root.render(
            <AuthContext.Provider value={authT1}>
              <WorkspaceConsumer />
              <DrawerConsumer />
            </AuthContext.Provider>,
          );
        });

        assert.equal(getDocsCalls, 1, 'concurrent WorkspaceContext + drawer useProjects() must share 1 getDocs call');
        assert.equal(workspaceProjects?.projects.length, 1);
        assert.equal(drawerProjects?.projects.length, 1);

        // Simulate 25 parcel switches remounting DrawerConsumer
        for (let i = 1; i <= 25; i += 1) {
          await act(async () => {
            root.render(
              <AuthContext.Provider value={authT1}>
                <WorkspaceConsumer />
                <DrawerConsumer key={`parcel-${i}`} />
              </AuthContext.Provider>,
            );
          });
        }

        assert.equal(getDocsCalls, 1, '25 parcel switches must trigger 0 redundant saved_projects getDocs calls');

        // Mutations sync across all mounted consumers
        let createdId = '';
        await act(async () => {
          createdId = await drawerProjects!.createProject('Atlantic Seaboard', 'New study');
        });
        assert.ok(workspaceProjects?.projects.some((p) => p.id === createdId && p.title === 'Atlantic Seaboard'));

        await act(async () => {
          await drawerProjects!.updateProject(createdId, { title: 'Atlantic Seaboard Updated' });
        });
        assert.ok(workspaceProjects?.projects.some((p) => p.id === createdId && p.title === 'Atlantic Seaboard Updated'));

        await act(async () => {
          await drawerProjects!.deleteProject(createdId);
        });
        assert.ok(!workspaceProjects?.projects.some((p) => p.id === createdId));

        // Tenant switch clears tenant-1 cache and fetches tenant-2
        const callsBeforeTenantSwitch = getDocsCalls;
        projectStore = [
          {
            id: 'proj-t2',
            ownerUid: 'user-1',
            tenantId: 'tenant-2',
            title: 'Tenant 2 Project',
            description: '',
            privacy: 'private',
            status: 'active',
            tags: [],
            linkedSavedMapIds: [],
            bookmarkIds: [],
            sourceRefs: [],
            createdAt: { seconds: 200 },
            updatedAt: { seconds: 200 },
          },
        ];

        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue({ uid: 'user-1', tenantId: 'tenant-2' })}>
              <WorkspaceConsumer />
            </AuthContext.Provider>,
          );
        });

        assert.equal(getDocsCalls, callsBeforeTenantSwitch + 1, 'tenant switch must invalidate cache and fetch tenant-2');
        assert.deepEqual(
          workspaceProjects?.projects.map((p) => p.id),
          ['proj-t2'],
        );

        // Sign-out clears cached projects immediately
        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue(null)}>
              <WorkspaceConsumer />
            </AuthContext.Provider>,
          );
        });

        assert.deepEqual(workspaceProjects?.projects, [], 'sign-out must clear cached projects immediately');

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      clearProjectsCache();
      __setProjectsRuntimeForTesting(null);
    }
  });
});

describe('Drawer and ParcelNotesPanel static regression guards', () => {
  test('RightDetailDrawer keeps key={singleParcelKey} and does not call unused useDeals()', () => {
    const drawerSrc = fs.readFileSync(path.resolve('src/components/map/RightDetailDrawer.tsx'), 'utf8');
    assert.ok(
      drawerSrc.includes('<RightDetailDrawerContent key={singleParcelKey}'),
      'RightDetailDrawer must retain key={singleParcelKey}',
    );
    assert.ok(
      !/\buseDeals\s*\(/.test(drawerSrc),
      'RightDetailDrawerContent must not call unused useDeals()',
    );
  });

  test('ParcelNotesPanel uses write-only useAnnotationMutations() instead of useAnnotations()', () => {
    const panelSrc = fs.readFileSync(path.resolve('src/components/property/ParcelNotesPanel.tsx'), 'utf8');
    assert.match(panelSrc, /useAnnotationMutations\s*\(/);
    assert.ok(
      !/\buseAnnotations\s*\(/.test(panelSrc),
      'ParcelNotesPanel must not subscribe via useAnnotations()',
    );
  });
});
