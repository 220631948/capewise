/**
 * ============================================================
 * FILE: src/contexts/__tests__/WatchlistContext.unit.test.tsx
 * PURPOSE:
 *   Regression suite verifying consolidated, bounded watchlist and match-log
 *   Firestore listeners via WatchlistProvider, derived unread counts in
 *   useNotifications, auth user reference stability, optimistic CRUD with
 *   rollback, open-gated WatchlistAlertsPopover sorting/triage, and matching
 *   composite index configuration in firestore.indexes.json.
 *
 * RESPONSIBILITIES:
 *   - Assert at most 2 bounded onSnapshot listeners (watchlists + match_logs)
 *     across simulated /app/map, /app/dashboard, /app/watchlists, /app/library,
 *     and /app/import route transitions
 *   - Assert useNotifications opens 0 independent listeners inside WatchlistProvider
 *   - Assert query constraints include limit() (>= 100 for match_logs) and
 *     orderBy('matchedAt', 'desc') with matching firestore.indexes.json entry
 *   - Assert AuthContext user object refreshes with same uid cause 0 teardown/
 *     re-subscribe cycles, while guest sessions open 0 listeners
 *   - Assert WatchlistAlertsPopover skips Date.parse() sorting while closed,
 *     shows up to 99+ badge, displays top 20 sorted alerts when opened, marks
 *     single/all alerts read, and navigates to /app/map with queryErfNumber
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - Mock WatchlistFirestoreOps recorder capturing queries, constraints,
 *     onSnapshot callbacks, unsubscribe counts, and write operations
 *   - JSDOM + React 19 createRoot harness for WatchlistProvider, useNotifications,
 *     useWatchlists, and WatchlistAlertsPopover
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom
 *   - react, react-dom/client, react-router
 *   - @/contexts/AuthContext, @/contexts/WatchlistContext
 *   - @/hooks/useWatchlists, @/hooks/useNotifications
 *   - @/components/layout/WatchlistAlertsPopover
 *
 * DATA FLOW:
 *   Input: Mock AuthContext values and synthetic Firestore snapshot payloads
 *   Output: Assertions on listener counts, query bounds, DOM state, and navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside WatchlistProvider consolidation.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/contexts/__tests__/WatchlistContext.unit.test.tsx`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useEffect } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { AuthContext } from '@/contexts/AuthContext';
import {
  WatchlistProvider,
  MATCH_LOGS_QUERY_LIMIT,
  WATCHLISTS_QUERY_LIMIT,
  setWatchlistFirestoreOpsForTesting,
  type MatchLog,
  type Watchlist,
  type WatchlistContextValue,
  type WatchlistFirestoreOps,
} from '@/contexts/WatchlistContext';
import { useWatchlists } from '@/hooks/useWatchlists';
import { useNotifications } from '@/hooks/useNotifications';

interface RecordedConstraint {
  kind: 'where' | 'orderBy' | 'limit';
  args: unknown[];
}

interface RecordedQuery {
  collectionName: string;
  constraints: RecordedConstraint[];
}

interface ActiveSubscription {
  id: number;
  query: RecordedQuery;
  onNext: (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => void;
  onError?: (err: Error) => void;
  unsubscribed: boolean;
}

function createMockFirestoreHarness() {
  const subscriptions: ActiveSubscription[] = [];
  let nextSubId = 1;
  let nextDocSeq = 1;

  const writes = {
    setDoc: [] as Array<{ id: string; payload: Record<string, unknown> }>,
    updateDoc: [] as Array<{ collectionName: string; id: string; payload: Record<string, unknown> }>,
    deleteDoc: [] as Array<{ collectionName: string; id: string }>,
  };

  let failNextSetDoc = false;
  let failNextUpdateDoc = false;
  let failNextDeleteDoc = false;

  const ops: WatchlistFirestoreOps = {
    getDb: () => ({} as ReturnType<WatchlistFirestoreOps['getDb']>),
    collection: ((_db: unknown, name: string) => ({ __collectionName: name })) as unknown as WatchlistFirestoreOps['collection'],
    where: ((field: string, op: string, value: unknown) => ({
      kind: 'where',
      args: [field, op, value],
    })) as unknown as WatchlistFirestoreOps['where'],
    orderBy: ((field: string, direction?: string) => ({
      kind: 'orderBy',
      args: [field, direction ?? 'asc'],
    })) as unknown as WatchlistFirestoreOps['orderBy'],
    limit: ((count: number) => ({
      kind: 'limit',
      args: [count],
    })) as unknown as WatchlistFirestoreOps['limit'],
    query: ((colRef: { __collectionName: string }, ...constraints: RecordedConstraint[]) => ({
      collectionName: colRef.__collectionName,
      constraints,
    })) as unknown as WatchlistFirestoreOps['query'],
    doc: ((first: unknown, ...rest: string[]) => {
      if (typeof first === 'object' && first !== null && '__collectionName' in first) {
        const id = `doc-${nextDocSeq++}`;
        return {
          collectionName: (first as { __collectionName: string }).__collectionName,
          id,
        };
      }
      return {
        collectionName: rest[0] ?? 'unknown',
        id: rest[1] ?? `doc-${nextDocSeq++}`,
      };
    }) as unknown as WatchlistFirestoreOps['doc'],
    onSnapshot: ((q: RecordedQuery, onNext: ActiveSubscription['onNext'], onError?: ActiveSubscription['onError']) => {
      const sub: ActiveSubscription = {
        id: nextSubId++,
        query: q,
        onNext,
        onError,
        unsubscribed: false,
      };
      subscriptions.push(sub);
      return () => {
        sub.unsubscribed = true;
      };
    }) as unknown as WatchlistFirestoreOps['onSnapshot'],
    setDoc: (async (ref: { id: string }, payload: Record<string, unknown>) => {
      if (failNextSetDoc) {
        failNextSetDoc = false;
        throw new Error('Simulated setDoc failure');
      }
      writes.setDoc.push({ id: ref.id, payload });
    }) as unknown as WatchlistFirestoreOps['setDoc'],
    updateDoc: (async (ref: { collectionName: string; id: string }, payload: Record<string, unknown>) => {
      if (failNextUpdateDoc) {
        failNextUpdateDoc = false;
        throw new Error('Simulated updateDoc failure');
      }
      writes.updateDoc.push({ collectionName: ref.collectionName, id: ref.id, payload });
    }) as unknown as WatchlistFirestoreOps['updateDoc'],
    deleteDoc: (async (ref: { collectionName: string; id: string }) => {
      if (failNextDeleteDoc) {
        failNextDeleteDoc = false;
        throw new Error('Simulated deleteDoc failure');
      }
      writes.deleteDoc.push({ collectionName: ref.collectionName, id: ref.id });
    }) as unknown as WatchlistFirestoreOps['deleteDoc'],
  };

  const emitSnapshot = (
    collectionName: 'watchlists' | 'match_logs',
    items: Array<Record<string, unknown> & { id: string }>
  ) => {
    const active = subscriptions.filter(
      (s) => !s.unsubscribed && s.query.collectionName === collectionName
    );
    for (const sub of active) {
      sub.onNext({
        docs: items.map((item) => ({
          id: item.id,
          data: () => item,
        })),
      });
    }
  };

  return {
    ops,
    subscriptions,
    writes,
    emitSnapshot,
    setFailNextSetDoc: (v: boolean) => {
      failNextSetDoc = v;
    },
    setFailNextUpdateDoc: (v: boolean) => {
      failNextUpdateDoc = v;
    },
    setFailNextDeleteDoc: (v: boolean) => {
      failNextDeleteDoc = v;
    },
    activeCount: () => subscriptions.filter((s) => !s.unsubscribed).length,
    unsubscribedCount: () => subscriptions.filter((s) => s.unsubscribed).length,
  };
}

function makeAuthValue(user: (Partial<User> & { uid: string }) | null) {
  return {
    user: user as unknown as User | null,
    claims: user ? { tenantId: 'tenant-1', role: 'standard_user' } : null,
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

async function withDom(fn: (dom: JSDOM, container: HTMLElement) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'localStorage',
    'HTMLElement',
    'SVGElement',
    'Element',
    'Node',
    'EventTarget',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'PointerEvent',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const prev: Record<string, unknown> = {};
  for (const key of keys) {
    prev[key] = g[key];
  }

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  class MockPointerEvent extends dom.window.MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(type: string, init: Record<string, unknown> = {}) {
      super(type, init);
      this.pointerId = Number(init.pointerId ?? 1);
      this.pointerType = String(init.pointerType ?? 'mouse');
    }
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = MockResizeObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.PointerEvent = MockPointerEvent;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  (dom.window as unknown as Record<string, unknown>).PointerEvent = MockPointerEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(dom, container);
  } finally {
    setWatchlistFirestoreOpsForTesting(null);
    for (const key of keys) {
      g[key] = prev[key];
    }
    dom.window.close();
  }
}

describe('WatchlistProvider consolidation and bounded listeners', () => {
  test('opens at most 2 bounded listeners across all /app/* route consumers and 0 independent listeners in useNotifications', async () => {
    await withDom(async (_dom, container) => {
      const harness = createMockFirestoreHarness();
      setWatchlistFirestoreOpsForTesting(harness.ops);

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      let latestUnreadCount = -1;
      let latestHookValue: WatchlistContextValue | null = null;

      const HeaderConsumer: React.FC = () => {
        const { unreadCount } = useNotifications();
        const wl = useWatchlists();
        latestUnreadCount = unreadCount;
        latestHookValue = wl;
        return React.createElement('div', { 'data-testid': 'header' }, String(unreadCount));
      };

      const RouteConsumer: React.FC<{ routeName: string }> = ({ routeName }) => {
        const { watchlists, matchLogs, createWatchlist } = useWatchlists();
        return React.createElement(
          'div',
          { 'data-route': routeName, 'data-has-create': String(typeof createWatchlist === 'function') },
          `${watchlists.length}:${matchLogs.length}`
        );
      };

      const routes = ['/app/map', '/app/dashboard', '/app/watchlists', '/app/library', '/app/import'];
      const authValue = makeAuthValue({ uid: 'analyst-1', email: 'analyst@example.com' });

      for (const routeName of routes) {
        await act(async () => {
          root.render(
            React.createElement(
              AuthContext.Provider,
              { value: authValue },
              React.createElement(
                WatchlistProvider,
                null,
                React.createElement(HeaderConsumer),
                React.createElement(RouteConsumer, { routeName })
              )
            )
          );
        });
      }

      // Exactly 2 listeners total across all 5 route transitions + header + notifications
      assert.equal(harness.subscriptions.length, 2, 'Expected exactly 2 Firestore onSnapshot subscriptions');
      assert.equal(harness.activeCount(), 2, 'Expected 2 active listeners');
      assert.equal(harness.unsubscribedCount(), 0, 'Expected 0 unsubscribes across route transitions');

      const watchlistSub = harness.subscriptions.find((s) => s.query.collectionName === 'watchlists');
      const matchLogsSub = harness.subscriptions.find((s) => s.query.collectionName === 'match_logs');
      assert.ok(watchlistSub, 'Expected watchlists listener');
      assert.ok(matchLogsSub, 'Expected match_logs listener');

      // Assert bounded watchlists query
      assert.deepEqual(watchlistSub.query.constraints, [
        { kind: 'where', args: ['ownerUid', '==', 'analyst-1'] },
        { kind: 'limit', args: [WATCHLISTS_QUERY_LIMIT] },
      ]);

      // Assert ordered & bounded match_logs query (>= 100 for 99+ badge)
      assert.ok(MATCH_LOGS_QUERY_LIMIT >= 100, 'match_logs limit must be >= 100 for 99+ badge');
      assert.deepEqual(matchLogsSub.query.constraints, [
        { kind: 'where', args: ['ownerUid', '==', 'analyst-1'] },
        { kind: 'orderBy', args: ['matchedAt', 'desc'] },
        { kind: 'limit', args: [MATCH_LOGS_QUERY_LIMIT] },
      ]);

      // Emit snapshots and verify derived unreadCount in useNotifications
      await act(async () => {
        harness.emitSnapshot('watchlists', [
          {
            id: 'wl-1',
            ownerUid: 'analyst-1',
            name: 'Sea Point SR1',
            filters: { allotmentArea: 'SEA POINT' },
            alertsEnabled: true,
          },
        ]);
        harness.emitSnapshot('match_logs', [
          {
            id: 'ml-1',
            watchlistId: 'wl-1',
            ownerUid: 'analyst-1',
            erfNumber: '101',
            allotmentArea: 'SEA POINT',
            matchedAt: '2026-12-28T10:00:00.000Z',
            read: false,
          },
          {
            id: 'ml-2',
            watchlistId: 'wl-1',
            ownerUid: 'analyst-1',
            erfNumber: '102',
            allotmentArea: 'SEA POINT',
            matchedAt: '2026-12-28T09:00:00.000Z',
            read: true,
          },
          {
            id: 'ml-3',
            watchlistId: 'wl-1',
            ownerUid: 'analyst-1',
            erfNumber: '103',
            allotmentArea: 'SEA POINT',
            matchedAt: '2026-12-28T08:00:00.000Z',
            read: false,
          },
        ]);
      });

      assert.equal(latestUnreadCount, 2, 'useNotifications should derive 2 unread match logs');
      assert.equal(latestHookValue?.isLoading, false);
      assert.equal(harness.subscriptions.length, 2, 'Snapshot delivery must not open extra listeners');

      await act(async () => {
        root.unmount();
      });
      assert.equal(harness.activeCount(), 0, 'All listeners must clean up on unmount');
    });
  });

  test('does not tear down or re-subscribe listeners when AuthContext user reference refreshes with same uid', async () => {
    await withDom(async (_dom, container) => {
      const harness = createMockFirestoreHarness();
      setWatchlistFirestoreOpsForTesting(harness.ops);

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const Consumer: React.FC = () => {
        const { watchlists } = useWatchlists();
        return React.createElement('div', null, String(watchlists.length));
      };

      // Initial render with user object #1
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ uid: 'analyst-1', displayName: 'Initial' }) },
            React.createElement(WatchlistProvider, null, React.createElement(Consumer))
          )
        );
      });

      assert.equal(harness.subscriptions.length, 2);
      assert.equal(harness.unsubscribedCount(), 0);

      // Re-render with a brand-new user object reference carrying the SAME uid
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ uid: 'analyst-1', displayName: 'Token Refreshed' }) },
            React.createElement(WatchlistProvider, null, React.createElement(Consumer))
          )
        );
      });

      assert.equal(harness.subscriptions.length, 2, 'Same uid refresh must open 0 new listeners');
      assert.equal(harness.unsubscribedCount(), 0, 'Same uid refresh must cause 0 unsubscribes');

      // Re-render with a DIFFERENT uid -> should unsubscribe old 2 and open 2 new
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ uid: 'analyst-2', displayName: 'Switched User' }) },
            React.createElement(WatchlistProvider, null, React.createElement(Consumer))
          )
        );
      });

      assert.equal(harness.unsubscribedCount(), 2, 'Different uid must unsubscribe prior 2 listeners');
      assert.equal(harness.subscriptions.length, 4, 'Different uid must subscribe 2 new listeners');
      assert.equal(harness.activeCount(), 2);

      await act(async () => {
        root.unmount();
      });
    });
  });

  test('opens 0 listeners and resolves isLoading=false for signed-out guests and provider-less fallback', async () => {
    await withDom(async (_dom, container) => {
      const harness = createMockFirestoreHarness();
      setWatchlistFirestoreOpsForTesting(harness.ops);

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      let providerState: WatchlistContextValue | null = null;
      let fallbackState: WatchlistContextValue | null = null;

      const ProviderConsumer: React.FC = () => {
        providerState = useWatchlists();
        return null;
      };

      const FallbackConsumer: React.FC = () => {
        fallbackState = useWatchlists();
        return null;
      };

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(null) },
            React.createElement(WatchlistProvider, null, React.createElement(ProviderConsumer)),
            React.createElement(FallbackConsumer)
          )
        );
      });

      assert.equal(harness.subscriptions.length, 0, 'Guest session must open 0 Firestore listeners');
      assert.equal(providerState?.isLoading, false);
      assert.deepEqual(providerState?.watchlists, []);
      assert.deepEqual(providerState?.matchLogs, []);
      assert.equal(fallbackState?.isLoading, false);
      assert.deepEqual(fallbackState?.watchlists, []);

      await act(async () => {
        root.unmount();
      });
    });
  });

  test('preserves optimistic create, update, delete, and rollback on Firestore failure', async () => {
    await withDom(async (_dom, container) => {
      const harness = createMockFirestoreHarness();
      setWatchlistFirestoreOpsForTesting(harness.ops);

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      let hookRef: WatchlistContextValue | null = null;
      const Consumer: React.FC = () => {
        hookRef = useWatchlists();
        return null;
      };

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue({ uid: 'analyst-1' }) },
            React.createElement(WatchlistProvider, null, React.createElement(Consumer))
          )
        );
      });

      // Successful create
      let createdId = '';
      await act(async () => {
        createdId = await hookRef!.createWatchlist('Claremont SR1', { zoning: 'SR1' }, true);
      });
      assert.ok(createdId.startsWith('doc-'));
      assert.equal(hookRef!.watchlists.length, 1);
      assert.equal(hookRef!.watchlists[0].id, createdId);
      assert.equal(hookRef!.watchlists[0].name, 'Claremont SR1');

      // Failed create -> rollback
      harness.setFailNextSetDoc(true);
      await assert.rejects(async () => {
        await act(async () => {
          await hookRef!.createWatchlist('Should Rollback', {}, false);
        });
      }, /Simulated setDoc failure/);
      assert.equal(hookRef!.watchlists.length, 1, 'Failed create must roll back optimistic watchlist');

      // Failed update -> rollback
      harness.setFailNextUpdateDoc(true);
      await assert.rejects(async () => {
        await act(async () => {
          await hookRef!.updateWatchlist(createdId, { name: 'Bad Rename' });
        });
      }, /Simulated updateDoc failure/);
      assert.equal(hookRef!.watchlists[0].name, 'Claremont SR1', 'Failed update must restore prior name');

      // Failed delete -> rollback
      harness.setFailNextDeleteDoc(true);
      await assert.rejects(async () => {
        await act(async () => {
          await hookRef!.deleteWatchlist(createdId);
        });
      }, /Simulated deleteDoc failure/);
      assert.equal(hookRef!.watchlists.length, 1, 'Failed delete must restore removed watchlist');

      // Successful delete
      await act(async () => {
        await hookRef!.deleteWatchlist(createdId);
      });
      assert.equal(hookRef!.watchlists.length, 0);

      await act(async () => {
        root.unmount();
      });
    });
  });

  test('WatchlistAlertsPopover skips Date.parse() sorting while closed, caps badge at 99+, shows top 20 sorted alerts when open, marks read, and navigates to /app/map', async () => {
    await withDom(async (dom, container) => {
      const harness = createMockFirestoreHarness();
      setWatchlistFirestoreOpsForTesting(harness.ops);

      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter, Routes, Route, useLocation } = await import('react-router');
      const { WatchlistAlertsPopover } = await import('@/components/layout/WatchlistAlertsPopover');

      let navigatedLocation: { pathname: string; state: unknown } | null = null;
      const MapLocationSpy: React.FC = () => {
        const loc = useLocation();
        useEffect(() => {
          navigatedLocation = { pathname: loc.pathname, state: loc.state };
        }, [loc]);
        return React.createElement('div', { 'data-testid': 'map-page' }, 'Map');
      };

      const HeaderBridge: React.FC = () => {
        const { unreadCount } = useNotifications();
        return React.createElement(WatchlistAlertsPopover, { unreadCount });
      };

      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/dashboard'] },
            React.createElement(
              AuthContext.Provider,
              { value: makeAuthValue({ uid: 'analyst-1' }) },
              React.createElement(
                WatchlistProvider,
                null,
                React.createElement(HeaderBridge),
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: '/app/dashboard',
                    element: React.createElement('div', null, 'Dashboard'),
                  }),
                  React.createElement(Route, {
                    path: '/app/map',
                    element: React.createElement(MapLocationSpy),
                  })
                )
              )
            )
          )
        );
      });

      // Spy on Date.parse while popover is CLOSED
      const origDateParse = Date.parse;
      let dateParseCallsWhileClosed = 0;
      Date.parse = ((...args: Parameters<typeof Date.parse>) => {
        dateParseCallsWhileClosed += 1;
        return origDateParse(...args);
      }) as typeof Date.parse;

      // Build 100 unread logs + 0 read logs to verify 99+ badge cap
      const hundredUnread: MatchLog[] = Array.from({ length: 100 }, (_, i) => ({
        id: `ml-bulk-${i}`,
        watchlistId: 'wl-1',
        ownerUid: 'analyst-1',
        erfNumber: String(5000 + i),
        allotmentArea: 'SEA POINT',
        matchedAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
        read: false,
      }));

      try {
        await act(async () => {
          harness.emitSnapshot('watchlists', [
            {
              id: 'wl-1',
              ownerUid: 'analyst-1',
              name: 'Atlantic Seaboard',
              filters: {},
              alertsEnabled: true,
            } as Watchlist & Record<string, unknown>,
          ]);
          harness.emitSnapshot('match_logs', hundredUnread as unknown as Array<Record<string, unknown> & { id: string }>);
        });
      } finally {
        Date.parse = origDateParse;
      }

      assert.equal(
        dateParseCallsWhileClosed,
        0,
        'Date.parse() must not run while WatchlistAlertsPopover is closed'
      );

      const triggerBtn = container.querySelector('button[title="Watchlist alerts"]') as HTMLButtonElement | null;
      assert.ok(triggerBtn, 'Expected Watchlist alerts trigger button');
      assert.ok(
        triggerBtn.textContent?.includes('99+'),
        `Expected 99+ badge for 100 unread alerts, got: "${triggerBtn.textContent}"`
      );

      // Now push 25 alerts (5 unread + 20 read) to verify top-20 cap, sorting, mark-read, and navigation
      const mixedLogs: MatchLog[] = [
        ...Array.from({ length: 20 }, (_, i) => ({
          id: `ml-read-${i}`,
          watchlistId: 'wl-1',
          ownerUid: 'analyst-1',
          erfNumber: String(2000 + i),
          allotmentArea: 'CLAREMONT',
          matchedAt: new Date(Date.UTC(2026, 11, 20, 10, i)).toISOString(),
          read: true,
        })),
        {
          id: 'ml-unread-old',
          watchlistId: 'wl-1',
          ownerUid: 'analyst-1',
          erfNumber: '9001',
          allotmentArea: 'CAMPS BAY',
          matchedAt: '2026-12-27T08:00:00.000Z',
          read: false,
        },
        {
          id: 'ml-unread-newest',
          watchlistId: 'wl-1',
          ownerUid: 'analyst-1',
          erfNumber: '9002',
          allotmentArea: 'SEA POINT',
          matchedAt: '2026-12-28T12:00:00.000Z',
          read: false,
        },
        {
          id: 'ml-unread-mid',
          watchlistId: 'wl-1',
          ownerUid: 'analyst-1',
          erfNumber: '9003',
          allotmentArea: 'GREEN POINT',
          matchedAt: '2026-12-28T06:00:00.000Z',
          read: false,
        },
      ];

      await act(async () => {
        harness.emitSnapshot('match_logs', mixedLogs as unknown as Array<Record<string, unknown> & { id: string }>);
      });

      assert.equal(triggerBtn.textContent?.trim(), '3', 'Badge should show 3 unread alerts');

      // Open the Radix DropdownMenu via pointerdown + click / Enter key
      await act(async () => {
        triggerBtn.focus();
        triggerBtn.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });

      const menuItems = Array.from(
        dom.window.document.querySelectorAll('[role="menuitem"]')
      ) as HTMLElement[];
      // 20 alert items + 1 footer "Manage watchlists & rules" item = 21
      const alertItems = menuItems.filter((el) => el.textContent?.includes('ERF '));
      assert.equal(alertItems.length, 20, `Expected top 20 alert items rendered, got ${alertItems.length}`);
      assert.ok(alertItems[0].textContent?.includes('ERF 9002'), 'Newest unread ERF 9002 must appear first');
      assert.ok(alertItems[1].textContent?.includes('ERF 9003'), 'Second unread ERF 9003 must appear second');
      assert.ok(alertItems[2].textContent?.includes('ERF 9001'), 'Oldest unread ERF 9001 must appear third');

      // Mark single alert read
      const markSingleBtn = dom.window.document.querySelector(
        'button[aria-label="Mark ERF 9003 alert as read"]'
      ) as HTMLButtonElement | null;
      assert.ok(markSingleBtn, 'Expected single Mark as read button');
      await act(async () => {
        markSingleBtn.click();
      });
      assert.ok(
        harness.writes.updateDoc.some((w) => w.collectionName === 'match_logs' && w.id === 'ml-unread-mid' && w.payload.read === true),
        'Expected markMatchLogRead write for ml-unread-mid'
      );

      // Mark all unread alerts read
      const markAllBtn = dom.window.document.querySelector(
        'button[aria-label="Mark all read — watchlist alerts"]'
      ) as HTMLButtonElement | null;
      assert.ok(markAllBtn, 'Expected Mark all read button');
      await act(async () => {
        markAllBtn.click();
      });
      for (const expectedId of ['ml-unread-newest', 'ml-unread-mid', 'ml-unread-old']) {
        assert.ok(
          harness.writes.updateDoc.some((w) => w.collectionName === 'match_logs' && w.id === expectedId && w.payload.read === true),
          `Expected markMatchLogRead write for ${expectedId}`
        );
      }

      // Click first alert item to navigate to /app/map with queryErfNumber state
      await act(async () => {
        (alertItems[0] as HTMLElement).click();
      });

      assert.deepEqual(navigatedLocation, {
        pathname: '/app/map',
        state: { queryErfNumber: '9002' },
      });

      await act(async () => {
        root.unmount();
      });
    });
  });

  test('static architecture contracts: AppRouteShell mounts WatchlistProvider, useNotifications has no onSnapshot, and firestore.indexes.json indexes match_logs', () => {
    const shellSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/layouts/AppRouteShell.tsx'),
      'utf8'
    );
    assert.ok(
      shellSrc.includes('<WatchlistProvider>'),
      'AppRouteShell.tsx must mount <WatchlistProvider>'
    );

    const notificationsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useNotifications.ts'),
      'utf8'
    );
    assert.equal(
      /\bonSnapshot\s*\(/.test(notificationsSrc),
      false,
      'useNotifications.ts must not open an independent onSnapshot listener'
    );

    const indexesJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8')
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
        idx.fields[1].order === 'DESCENDING'
    );

    assert.ok(
      matchLogsIndex,
      'firestore.indexes.json must define a composite index on match_logs (ownerUid ASCENDING, matchedAt DESCENDING)'
    );
  });
});
