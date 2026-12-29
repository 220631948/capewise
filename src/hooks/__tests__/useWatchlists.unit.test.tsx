/**
 * ============================================================
 * FILE: src/hooks/__tests__/useWatchlists.unit.test.tsx
 * PURPOSE:
 *   Unit and React integration tests for `useWatchlists`, `useNotifications`,
 *   `WatchlistAlertsPopover`, and `firestore.indexes.json` verifying:
 *   - Opt-in `{ enabled: false }` attaches 0 `onSnapshot` listeners while
 *     keeping `createWatchlist` fully functional
 *   - Default `useWatchlists()` enforces `limit()` on `watchlists` and
 *     `orderBy('matchedAt', 'desc')` + `limit()` on `match_logs`
 *   - Auth `user` object refreshes with the same `uid` trigger 0 listener
 *     teardowns or restarts
 *   - `useNotifications()` enforces `limit(100)` on unread `match_logs`
 *   - `WatchlistAlertsPopover` defers subscription until opened while
 *     preserving the `unreadCount` badge
 *   - `ImportPage.tsx`, `FilterPanel.tsx`, and `firestore.indexes.json`
 *     contracts remain intact
 *
 * RESPONSIBILITIES:
 *   - Exercise real `useWatchlists`, `useNotifications`, and
 *     `WatchlistAlertsPopover` under React 19 + jsdom
 *   - Fail immediately if the `enabled` gate, query `limit()`, `orderBy()`,
 *     `userUid` stability, or composite index regresses
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via `tsx --test` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - Instrumented mock Firestore primitives recording query constraints,
 *     `onSnapshot` attach/unsubscribe counts, and `setDoc` writes
 *   - React 19 + jsdom test harnesses for hooks and `WatchlistAlertsPopover`
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, react-router, jsdom
 *   - ../useWatchlists, ../useNotifications
 *   - @/components/layout/WatchlistAlertsPopover
 *
 * DATA FLOW:
 *   Input: Mock user objects, enabled toggles, simulated Firestore snapshots
 *   Output: Assertions on listener attach/teardown counts, query constraints,
 *     and write mutations
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to verify opt-in watchlist subscriptions, query limits,
 *     uid-stable effects, and popover lazy subscription.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useWatchlists.unit.test.tsx`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  useWatchlists,
  WATCHLISTS_QUERY_LIMIT,
  MATCH_LOGS_QUERY_LIMIT,
  type UseWatchlistsOptions,
  type UseWatchlistsTestDeps,
} from '../useWatchlists';
import {
  useNotifications,
  UNREAD_NOTIFICATIONS_LIMIT,
  type UseNotificationsTestDeps,
} from '../useNotifications';

interface RecordedConstraint {
  type: 'where' | 'orderBy' | 'limit';
  args: unknown[];
}

interface RecordedQuery {
  collectionPath: string;
  constraints: RecordedConstraint[];
}

function createMockFirestoreDeps(user: { uid: string; email?: string } | null) {
  const attachedQueries: RecordedQuery[] = [];
  const snapshotCallbacks: Array<{
    query: RecordedQuery;
    onNext: (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }>; size: number }) => void;
    onError: (err: Error) => void;
  }> = [];
  const setDocCalls: Array<{ ref: { id: string; path: string }; data: Record<string, unknown> }> = [];
  let unsubscribeCount = 0;
  let docSeq = 0;

  const deps: UseWatchlistsTestDeps & UseNotificationsTestDeps = {
    user,
    db: { __mockDb: true },
    collection: ((_db: unknown, collectionPath: string) => ({
      __kind: 'collection',
      path: collectionPath,
    })) as unknown as UseWatchlistsTestDeps['collection'],
    where: ((...args: unknown[]) => ({
      type: 'where',
      args,
    })) as unknown as UseWatchlistsTestDeps['where'],
    orderBy: ((...args: unknown[]) => ({
      type: 'orderBy',
      args,
    })) as unknown as UseWatchlistsTestDeps['orderBy'],
    limit: ((n: number) => ({
      type: 'limit',
      args: [n],
    })) as unknown as UseWatchlistsTestDeps['limit'],
    query: ((colRef: { path: string }, ...constraints: RecordedConstraint[]) => ({
      collectionPath: colRef.path,
      constraints,
    })) as unknown as UseWatchlistsTestDeps['query'],
    onSnapshot: ((
      q: RecordedQuery,
      onNext: (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }>; size: number }) => void,
      onError: (err: Error) => void,
    ) => {
      attachedQueries.push(q);
      snapshotCallbacks.push({ query: q, onNext, onError });
      return () => {
        unsubscribeCount += 1;
      };
    }) as unknown as UseWatchlistsTestDeps['onSnapshot'],
    doc: ((colOrDb: { __kind?: string; path?: string }, maybeCol?: string, maybeId?: string) => {
      if (colOrDb && colOrDb.__kind === 'collection') {
        docSeq += 1;
        const id = `wl-generated-${docSeq}`;
        return { id, path: `${colOrDb.path}/${id}` };
      }
      return { id: maybeId ?? 'doc-1', path: `${maybeCol}/${maybeId}` };
    }) as unknown as UseWatchlistsTestDeps['doc'],
    setDoc: (async (ref: { id: string; path: string }, data: Record<string, unknown>) => {
      setDocCalls.push({ ref, data });
    }) as unknown as UseWatchlistsTestDeps['setDoc'],
    updateDoc: (async () => {}) as unknown as UseWatchlistsTestDeps['updateDoc'],
    deleteDoc: (async () => {}) as unknown as UseWatchlistsTestDeps['deleteDoc'],
  };

  return {
    deps,
    attachedQueries,
    snapshotCallbacks,
    setDocCalls,
    getUnsubscribeCount: () => unsubscribeCount,
  };
}

async function withDom(fn: (doc: Document, container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    Document: g.Document,
    navigator: g.navigator,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Element: g.Element,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.Document = dom.window.Document;
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const pendingRafs = new Set<ReturnType<typeof setTimeout>>();
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    const id = setTimeout(() => {
      pendingRafs.delete(id);
      cb(Date.now());
    }, 0);
    pendingRafs.add(id);
    return id as unknown as number;
  };
  g.cancelAnimationFrame = (id: number) => {
    const timer = id as unknown as ReturnType<typeof setTimeout>;
    pendingRafs.delete(timer);
    clearTimeout(timer);
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(dom.window.document, container);
  } finally {
    pendingRafs.forEach((id) => clearTimeout(id));
    pendingRafs.clear();
    g.window = prev.window;
    g.document = prev.document;
    g.Document = prev.Document;
    if (prev.navigator !== undefined) {
      Object.defineProperty(g, 'navigator', { value: prev.navigator, configurable: true, writable: true });
    }
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.Element = prev.Element;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.EventTarget = prev.EventTarget;
    g.MouseEvent = prev.MouseEvent;
    g.PointerEvent = prev.PointerEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.ResizeObserver = prev.ResizeObserver;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
}

describe('useWatchlists opt-in subscription, query limits, and uid stability', () => {
  test('attaches 0 onSnapshot listeners when enabled is false and still supports createWatchlist', async () => {
    await withDom(async (_doc, container) => {
      const mock = createMockFirestoreDeps({ uid: 'analyst-1' });
      let latest!: ReturnType<typeof useWatchlists>;

      function Harness() {
        latest = useWatchlists({ enabled: false, _testDeps: mock.deps });
        return null;
      }

      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(Harness));
      });

      assert.equal(mock.attachedQueries.length, 0, 'enabled: false must attach 0 onSnapshot listeners');
      assert.equal(latest.isLoading, false, 'isLoading must be false when enabled is false');
      assert.deepEqual(latest.watchlists, []);
      assert.deepEqual(latest.matchLogs, []);

      let createdId = '';
      await act(async () => {
        createdId = await latest.createWatchlist('Sea Point SR1', { zoning: 'SR1' }, true);
      });

      assert.equal(createdId, 'wl-generated-1');
      assert.equal(mock.setDocCalls.length, 1, 'createWatchlist must still persist to Firestore');
      assert.equal(mock.setDocCalls[0].data.ownerUid, 'analyst-1');
      assert.equal(mock.setDocCalls[0].data.name, 'Sea Point SR1');
      assert.equal(mock.setDocCalls[0].data.alertsEnabled, true);
      assert.equal(mock.attachedQueries.length, 0, 'createWatchlist must not attach any listeners');

      await act(async () => {
        root.unmount();
      });
    });
  });

  test('bounds watchlists and match_logs queries with limit() and orderBy matchedAt desc when enabled', async () => {
    await withDom(async (_doc, container) => {
      const mock = createMockFirestoreDeps({ uid: 'analyst-2' });
      let latest!: ReturnType<typeof useWatchlists>;

      function Harness() {
        latest = useWatchlists({ _testDeps: mock.deps });
        return null;
      }

      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(Harness));
      });

      assert.equal(mock.attachedQueries.length, 2, 'default enabled: true attaches 2 bounded listeners');

      const watchlistsQuery = mock.attachedQueries.find((q) => q.collectionPath === 'watchlists');
      const matchLogsQuery = mock.attachedQueries.find((q) => q.collectionPath === 'match_logs');

      assert.ok(watchlistsQuery, 'watchlists query must be attached');
      assert.ok(matchLogsQuery, 'match_logs query must be attached');

      assert.deepEqual(watchlistsQuery.constraints, [
        { type: 'where', args: ['ownerUid', '==', 'analyst-2'] },
        { type: 'limit', args: [WATCHLISTS_QUERY_LIMIT] },
      ]);

      assert.deepEqual(matchLogsQuery.constraints, [
        { type: 'where', args: ['ownerUid', '==', 'analyst-2'] },
        { type: 'orderBy', args: ['matchedAt', 'desc'] },
        { type: 'limit', args: [MATCH_LOGS_QUERY_LIMIT] },
      ]);

      assert.equal(latest.isLoading, true, 'isLoading stays true until both snapshots resolve');

      await act(async () => {
        mock.snapshotCallbacks[0].onNext({
          docs: [{ id: 'wl-1', data: () => ({ ownerUid: 'analyst-2', name: 'CBD', filters: {}, alertsEnabled: true }) }],
          size: 1,
        });
        mock.snapshotCallbacks[1].onNext({
          docs: [{
            id: 'ml-1',
            data: () => ({
              watchlistId: 'wl-1',
              ownerUid: 'analyst-2',
              erfNumber: '1234',
              allotmentArea: 'CAPE TOWN',
              matchedAt: '2026-12-28T10:00:00.000Z',
              read: false,
            }),
          }],
          size: 1,
        });
      });

      assert.equal(latest.isLoading, false);
      assert.equal(latest.watchlists.length, 1);
      assert.equal(latest.matchLogs.length, 1);

      await act(async () => {
        root.unmount();
      });
      assert.equal(mock.getUnsubscribeCount(), 2);
    });
  });

  test('does not tear down or restart listeners when user object refreshes with the same uid', async () => {
    await withDom(async (_doc, container) => {
      const mock = createMockFirestoreDeps({ uid: 'analyst-stable', email: 'v1@capewise.co.za' });

      function Harness({ user }: { user: { uid: string; email?: string } }) {
        useWatchlists({ _testDeps: { ...mock.deps, user } });
        return null;
      }

      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(Harness, { user: { uid: 'analyst-stable', email: 'v1@capewise.co.za' } }));
      });

      assert.equal(mock.attachedQueries.length, 2);
      assert.equal(mock.getUnsubscribeCount(), 0);

      // Re-render with a brand-new user object reference carrying the same uid
      await act(async () => {
        root.render(React.createElement(Harness, { user: { uid: 'analyst-stable', email: 'v2@capewise.co.za' } }));
      });

      assert.equal(mock.getUnsubscribeCount(), 0, 'same-uid user refresh must cause 0 listener teardowns');
      assert.equal(mock.attachedQueries.length, 2, 'same-uid user refresh must cause 0 listener restarts');

      // Re-render with a different uid -> must tear down and re-subscribe
      await act(async () => {
        root.render(React.createElement(Harness, { user: { uid: 'analyst-other', email: 'other@capewise.co.za' } }));
      });

      assert.equal(mock.getUnsubscribeCount(), 2, 'uid change must tear down previous 2 listeners');
      assert.equal(mock.attachedQueries.length, 4, 'uid change must attach 2 new listeners');

      await act(async () => {
        root.unmount();
      });
    });
  });

  test('subscribes when enabled transitions false -> true and unsubscribes on true -> false', async () => {
    await withDom(async (_doc, container) => {
      const mock = createMockFirestoreDeps({ uid: 'analyst-toggle' });

      function Harness({ enabled }: { enabled: boolean }) {
        useWatchlists({ enabled, _testDeps: mock.deps });
        return null;
      }

      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(Harness, { enabled: false }));
      });
      assert.equal(mock.attachedQueries.length, 0);
      assert.equal(mock.getUnsubscribeCount(), 0);

      await act(async () => {
        root.render(React.createElement(Harness, { enabled: true }));
      });
      assert.equal(mock.attachedQueries.length, 2);
      assert.equal(mock.getUnsubscribeCount(), 0);

      await act(async () => {
        root.render(React.createElement(Harness, { enabled: false }));
      });
      assert.equal(mock.attachedQueries.length, 2);
      assert.equal(mock.getUnsubscribeCount(), 2, 'closing must unsubscribe both listeners');

      await act(async () => {
        root.unmount();
      });
    });
  });
});

describe('useNotifications query limit', () => {
  test('bounds unread match_logs query with limit(100) and reports snap.size', async () => {
    await withDom(async (_doc, container) => {
      const mock = createMockFirestoreDeps({ uid: 'analyst-notif' });
      let latest!: ReturnType<typeof useNotifications>;

      function Harness() {
        latest = useNotifications({ _testDeps: mock.deps });
        return null;
      }

      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(Harness));
      });

      assert.equal(mock.attachedQueries.length, 1);
      assert.equal(mock.attachedQueries[0].collectionPath, 'match_logs');
      assert.deepEqual(mock.attachedQueries[0].constraints, [
        { type: 'where', args: ['ownerUid', '==', 'analyst-notif'] },
        { type: 'where', args: ['read', '==', false] },
        { type: 'limit', args: [UNREAD_NOTIFICATIONS_LIMIT] },
      ]);
      assert.equal(UNREAD_NOTIFICATIONS_LIMIT, 100);

      await act(async () => {
        mock.snapshotCallbacks[0].onNext({ docs: [], size: 12 });
      });
      assert.equal(latest.unreadCount, 12);

      await act(async () => {
        root.unmount();
      });
      assert.equal(mock.getUnsubscribeCount(), 1);
    });
  });
});

describe('WatchlistAlertsPopover lazy subscription and caller contracts', () => {
  test('passes { enabled: false } while closed and keeps unreadCount badge accurate', async () => {
    await withDom(async (doc, container) => {
      const { WatchlistAlertsPopover } = await import('@/components/layout/WatchlistAlertsPopover');
      const receivedOptions: Array<UseWatchlistsOptions | undefined> = [];
      const mockHook: typeof useWatchlists = (options) => {
        receivedOptions.push(options);
        return {
          watchlists: [],
          matchLogs: [],
          isLoading: false,
          error: null,
          retry: () => {},
          createWatchlist: async () => 'wl-1',
          updateWatchlist: async () => {},
          deleteWatchlist: async () => {},
          markMatchLogRead: async () => {},
        };
      };

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(WatchlistAlertsPopover, {
              unreadCount: 7,
              watchlistsHook: mockHook,
            }),
          ),
        );
      });

      assert.ok(receivedOptions.length >= 1);
      assert.equal(
        receivedOptions.every((opt) => opt?.enabled === false),
        true,
        'WatchlistAlertsPopover must call useWatchlists({ enabled: false }) while closed',
      );

      const trigger = doc.querySelector('button[title="Watchlist alerts"]');
      assert.ok(trigger, 'Bell trigger button must render');
      assert.ok(
        trigger.getAttribute('aria-label')?.includes('7 unread'),
        'Closed bell trigger must keep unreadCount badge accurate from useNotifications',
      );
      assert.ok(trigger.textContent?.includes('7'));

      // Open the Radix DropdownMenu via keyboard Enter / pointerdown
      await act(async () => {
        trigger.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });

      assert.equal(
        receivedOptions.some((opt) => opt?.enabled === true),
        true,
        'Opening WatchlistAlertsPopover must call useWatchlists({ enabled: true })',
      );

      // Close via Escape and verify it returns to { enabled: false }
      await act(async () => {
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      assert.equal(
        receivedOptions[receivedOptions.length - 1]?.enabled,
        false,
        'Closing WatchlistAlertsPopover must call useWatchlists({ enabled: false })',
      );

      await act(async () => {
        root.unmount();
      });
    });
  });

  test('ImportPage, FilterPanel, and firestore.indexes.json enforce opt-in flags and composite index', () => {
    const importPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/ImportPage.tsx'),
      'utf8',
    );
    assert.ok(
      importPageSrc.includes('useWatchlists({ enabled: false })'),
      'ImportPage.tsx must call useWatchlists({ enabled: false })',
    );

    const filterPanelSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/FilterPanel.tsx'),
      'utf8',
    );
    assert.ok(
      filterPanelSrc.includes('watchlistsHook({ enabled: false })'),
      'FilterPanel.tsx must call watchlistsHook({ enabled: false })',
    );

    const indexesJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8'),
    ) as {
      indexes: Array<{
        collectionGroup: string;
        queryScope: string;
        fields: Array<{ fieldPath: string; order?: string }>;
      }>;
    };

    const matchLogsIndex = indexesJson.indexes.find(
      (idx) =>
        idx.collectionGroup === 'match_logs' &&
        idx.queryScope === 'COLLECTION' &&
        idx.fields.length === 2 &&
        idx.fields[0].fieldPath === 'ownerUid' &&
        idx.fields[0].order === 'ASCENDING' &&
        idx.fields[1].fieldPath === 'matchedAt' &&
        idx.fields[1].order === 'DESCENDING',
    );
    assert.ok(
      matchLogsIndex,
      'firestore.indexes.json must include match_logs composite index (ownerUid ASCENDING, matchedAt DESCENDING)',
    );
  });
});
