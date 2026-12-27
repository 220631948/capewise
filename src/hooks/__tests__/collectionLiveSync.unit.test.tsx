/**
 * ============================================================
 * FILE: src/hooks/__tests__/collectionLiveSync.unit.test.tsx
 * PURPOSE:
 *   Regression tests verifying that useTenantFirestoreCollection relies on
 *   live onSnapshot subscriptions without automatic mount-time getDocs calls,
 *   supports enabled: false for write-only callers like ImportPage, and that
 *   useBookmarks, useAnnotations, and useSavedMaps perform 0 post-mutation
 *   collection scans.
 *
 * RESPONSIBILITIES:
 *   - Verify mounting useTenantFirestoreCollection with an authenticated user
 *     attaches 1 live listener, sets isLoading=true until first snapshot/error,
 *     sorts delivered docs by updatedAt desc, and runs 0 automatic getDocs calls
 *   - Verify mounting useTenantFirestoreCollection with enabled: false attaches
 *     0 listeners and keeps isLoading=false
 *   - Verify useBookmarks, useAnnotations, and useSavedMaps never invoke
 *     fetchBookmarks / fetchAnnotations / fetchSavedMaps after CRUD mutations
 *   - Verify ImportPage disables bookmark subscription on mount and uses
 *     createBookmarksBatch instead of per-row createBookmark writes
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act hook harness
 *   - firestoreManager.subscribeQuery spy and auth.currentUser stub
 *   - Source regression guards for post-mutation fetch removal and ImportPage batching
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom
 *   - react, react-dom/client
 *   - @/contexts/AuthContext, @/hooks/useTenantFirestoreCollection
 *   - @/utils/FirestoreListenerManager, @/lib/firebase
 *
 * DATA FLOW:
 *   Input: Mock AuthContext, stubbed auth.currentUser, spied firestoreManager
 *   Output: Assertions on listener count, isLoading transitions, sorted items,
 *           and source regression contracts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to guard against mount double-reads and post-mutation scans.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/collectionLiveSync.unit.test.tsx`.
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
import { useTenantFirestoreCollection } from '@/hooks/useTenantFirestoreCollection';
import { firestoreManager } from '@/utils/FirestoreListenerManager';
import { auth } from '@/lib/firebase';

interface TestDoc {
  id: string;
  label: string;
  updatedAt?: { seconds: number };
}

function makeAuthValue(user: (Partial<User> & { uid: string; tenantId?: string }) | null) {
  return {
    user: user as unknown as NonNullable<React.ContextType<typeof AuthContext>>['user'],
    claims: user ? { tenantId: user.tenantId ?? user.uid, role: 'standard_user' } : null,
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

async function withDom(fn: (container: HTMLElement) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/bookmarks',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(container);
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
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

describe('useTenantFirestoreCollection live-listener lifecycle', () => {
  test('mounts with 1 live listener, clears isLoading on first snapshot, and skips mount-time getDocs', async () => {
    const restoreAuth = stubCurrentUser({ uid: 'user-1' });
    const origSubscribe = firestoreManager.subscribeQuery.bind(firestoreManager);

    let subscribeCalls = 0;
    let capturedOnNext: ((snap: QuerySnapshot<DocumentData>) => void) | null = null;
    let capturedOnError: ((err: unknown) => void) | null = null;
    let capturedListenerId = '';

    firestoreManager.subscribeQuery = ((
      id: string,
      _q: unknown,
      onNext: (snap: QuerySnapshot<DocumentData>) => void,
      onError?: (err: unknown) => void,
    ) => {
      subscribeCalls += 1;
      capturedListenerId = id;
      capturedOnNext = onNext;
      capturedOnError = onError ?? null;
      return () => {};
    }) as typeof firestoreManager.subscribeQuery;

    try {
      await withDom(async (container) => {
        const { createRoot } = await import('react-dom/client');
        const root = createRoot(container);

        let latestState: ReturnType<typeof useTenantFirestoreCollection<TestDoc>> | null = null;

        function Harness() {
          latestState = useTenantFirestoreCollection<TestDoc>({
            collectionName: 'bookmarks',
            listenerPrefix: 'bookmarks',
            errorFallback: 'Failed to load bookmarks.',
            filters: [{ field: 'projectId', value: 'proj-1' }],
          });
          return null;
        }

        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' })}>
              <Harness />
            </AuthContext.Provider>,
          );
        });

        assert.equal(subscribeCalls, 1, 'should attach exactly 1 live listener on mount');
        assert.equal(capturedListenerId, 'bookmarks-tenant-1-proj-1');
        assert.equal(latestState?.isLoading, true, 'isLoading should stay true until first snapshot or error');
        assert.equal(latestState?.error, null);
        assert.ok(capturedOnNext, 'onNext callback must be registered');

        // Deliver initial snapshot (out of order) and verify descending updatedAt sort + isLoading cleared
        const fakeSnap = {
          docs: [
            { id: 'doc-old', data: () => ({ label: 'Old', updatedAt: { seconds: 100 } }) },
            { id: 'doc-new', data: () => ({ label: 'New', updatedAt: { seconds: 500 } }) },
          ],
        } as unknown as QuerySnapshot<DocumentData>;

        await act(async () => {
          capturedOnNext?.(fakeSnap);
        });

        assert.equal(latestState?.isLoading, false, 'isLoading must clear after first snapshot');
        assert.deepEqual(
          latestState?.items.map((item) => item.id),
          ['doc-new', 'doc-old'],
          'items must be sorted descending by updatedAt',
        );

        // Deliver an error callback and verify error state + isLoading cleared
        await act(async () => {
          capturedOnError?.(new Error('transient listener failure'));
        });
        assert.equal(latestState?.error, 'transient listener failure');
        assert.equal(latestState?.isLoading, false);

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      firestoreManager.subscribeQuery = origSubscribe;
      restoreAuth();
    }
  });

  test('skips attaching listener and keeps isLoading=false when enabled is false', async () => {
    const restoreAuth = stubCurrentUser({ uid: 'user-1' });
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

        let latestState: ReturnType<typeof useTenantFirestoreCollection<TestDoc>> | null = null;

        function Harness() {
          latestState = useTenantFirestoreCollection<TestDoc>({
            collectionName: 'bookmarks',
            listenerPrefix: 'bookmarks',
            errorFallback: 'Failed to load bookmarks.',
            enabled: false,
          });
          return null;
        }

        await act(async () => {
          root.render(
            <AuthContext.Provider value={makeAuthValue({ uid: 'user-1', tenantId: 'tenant-1' })}>
              <Harness />
            </AuthContext.Provider>,
          );
        });

        assert.equal(subscribeCalls, 0, 'enabled: false must attach 0 Firestore listeners');
        assert.equal(latestState?.isLoading, false);
        assert.deepEqual(latestState?.items, []);
        assert.equal(latestState?.error, null);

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

describe('Zero mount double-reads and zero post-mutation collection scans', () => {
  test('useTenantFirestoreCollection does not invoke fetchItems() inside useEffect', () => {
    const src = fs.readFileSync(path.resolve('src/hooks/useTenantFirestoreCollection.ts'), 'utf8');
    const effectMatch = src.match(/useEffect\(\(\)\s*=>\s*\{[\s\S]*?\},\s*\[[\s\S]*?\]\);/);
    assert.ok(effectMatch, 'expected lifecycle useEffect in useTenantFirestoreCollection.ts');
    assert.ok(
      !/fetchItems\s*\(/.test(effectMatch[0]),
      'mount useEffect must not call fetchItems() (live onSnapshot handles initial load)',
    );
    assert.match(
      src,
      /return\s*\{\s*items,\s*setItems,\s*isLoading,\s*isLoadingMore,\s*hasMore,\s*error,\s*fetchItems,\s*loadMore,?\s*\}/,
    );
  });

  test('useBookmarks, useAnnotations, and useSavedMaps do not call fetch* after CRUD mutations', () => {
    const bookmarksSrc = fs.readFileSync(path.resolve('src/hooks/useBookmarks.ts'), 'utf8');
    const annotationsSrc = fs.readFileSync(path.resolve('src/hooks/useAnnotations.ts'), 'utf8');
    const savedMapsSrc = fs.readFileSync(path.resolve('src/hooks/useSavedMaps.ts'), 'utf8');

    assert.ok(
      !/await\s+fetchBookmarks\s*\(/.test(bookmarksSrc),
      'useBookmarks must not await fetchBookmarks() after mutations',
    );
    assert.ok(
      !/await\s+fetchAnnotations\s*\(/.test(annotationsSrc),
      'useAnnotations must not await fetchAnnotations() after mutations',
    );
    assert.ok(
      !/await\s+fetchSavedMaps\s*\(/.test(savedMapsSrc),
      'useSavedMaps must not await fetchSavedMaps() after mutations',
    );
    assert.match(bookmarksSrc, /commitSetBatch\s*\(/, 'useBookmarks must use commitSetBatch for batch writes');
  });

  test('ImportPage disables bookmark subscription on mount and batch-saves matched rows', () => {
    const importPageSrc = fs.readFileSync(path.resolve('src/pages/app/ImportPage.tsx'), 'utf8');
    assert.match(
      importPageSrc,
      /useBookmarks\s*\(\s*undefined\s*,\s*\{\s*enabled:\s*false\s*\}\s*\)/,
      'ImportPage must mount useBookmarks with { enabled: false }',
    );
    assert.match(
      importPageSrc,
      /await\s+createBookmarksBatch\s*\(/,
      'ImportPage must save matched rows via createBookmarksBatch',
    );
    assert.ok(
      !/await\s+createBookmark\s*\(/.test(importPageSrc),
      'ImportPage must not sequentially await createBookmark per row',
    );
  });
});
