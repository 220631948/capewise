/**
 * ============================================================
 * FILE: src/components/layout/__tests__/WatchlistAlertsPopover.unit.test.tsx
 * PURPOSE:
 *   Unit tests for WatchlistAlertsPopover autonomous spatial monitoring
 *   provenance rendering (register badge, changeSummary diff, retrieval
 *   timestamp) and click-to-read + /app/map navigation.
 *
 * RESPONSIBILITIES:
 *   - Verify WatchlistAlertsPopover displays register label, changeSummary,
 *     and retrieval timestamp for scheduled spatial monitoring match_logs
 *   - Verify clicking an alert marks it read and navigates to /app/map with
 *     queryErfNumber state
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting WatchlistAlertsPopover provenance & triage UX.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/layout/WatchlistAlertsPopover
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for WatchlistAlertsPopover provenance display.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { MatchLog, Watchlist, useWatchlists } from '@/hooks/useWatchlists';

describe('WatchlistAlertsPopover', () => {
  it('displays register provenance badge, changeSummary, and navigates to /app/map on click', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/watchlists',
    });

    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      HTMLElement: g.HTMLElement,
      Element: g.Element,
      Node: g.Node,
      EventTarget: g.EventTarget,
      Event: g.Event,
      CustomEvent: g.CustomEvent,
      MouseEvent: g.MouseEvent,
      PointerEvent: g.PointerEvent,
      KeyboardEvent: g.KeyboardEvent,
      MutationObserver: g.MutationObserver,
      getComputedStyle: g.getComputedStyle,
      ResizeObserver: g.ResizeObserver,
      requestAnimationFrame: g.requestAnimationFrame,
      cancelAnimationFrame: g.cancelAnimationFrame,
      actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.HTMLElement = dom.window.HTMLElement;
    g.Element = dom.window.Element;
    g.Node = dom.window.Node;
    g.EventTarget = dom.window.EventTarget;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.MouseEvent = dom.window.MouseEvent;
    g.PointerEvent = dom.window.MouseEvent;
    g.KeyboardEvent = dom.window.KeyboardEvent;
    g.MutationObserver = dom.window.MutationObserver;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    g.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
    const caf = (id: number) => clearTimeout(id);
    dom.window.requestAnimationFrame = raf;
    dom.window.cancelAnimationFrame = caf;
    g.requestAnimationFrame = raf;
    g.cancelAnimationFrame = caf;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const ReactMod = await import('react');
    const { act } = ReactMod;
    const { createRoot } = await import('react-dom/client');
    const { MemoryRouter, Route, Routes, useLocation } = await import('react-router');
    const { WatchlistAlertsPopover } = await import('@/components/layout/WatchlistAlertsPopover');

    const markedReadIds: string[] = [];
    let navigatedState: { pathname: string; state: unknown } | null = null;

    const sampleWatchlists: Watchlist[] = [
      {
        id: 'wl-corridor',
        ownerUid: 'user-1',
        name: 'Camps Bay Corridor',
        filters: { allotmentArea: 'CAMPS BAY' },
        alertsEnabled: true,
      },
    ];
    const sampleLogs: MatchLog[] = [
      {
        id: 'log-1',
        watchlistId: 'wl-corridor',
        ownerUid: 'user-1',
        erfNumber: '1234',
        allotmentArea: 'CAMPS BAY',
        matchedAt: '2026-12-29T06:00:00.000Z',
        retrievedAt: '2026-12-29T06:00:00.000Z',
        read: false,
        sourceRegister: 'hpoz_gazette',
        changeSummary: 'status: Proposed -> Gazetted',
        changeHash: 'abc123',
      },
    ];

    const mockHook = (() => ({
      watchlists: sampleWatchlists,
      matchLogs: sampleLogs,
      isLoading: false,
      error: null,
      retry: () => {},
      createWatchlist: async () => 'new-id',
      updateWatchlist: async () => {},
      deleteWatchlist: async () => {},
      markMatchLogRead: async (id: string) => {
        markedReadIds.push(id);
      },
    })) as unknown as typeof useWatchlists;

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    function MapProbe() {
      const loc = useLocation();
      navigatedState = { pathname: loc.pathname, state: loc.state };
      return ReactMod.createElement('div', { 'data-testid': 'map-probe' }, loc.pathname);
    }

    try {
      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/watchlists'] },
            ReactMod.createElement(
              Routes,
              null,
              ReactMod.createElement(Route, {
                path: '/app/watchlists',
                element: ReactMod.createElement(WatchlistAlertsPopover, {
                  unreadCount: 1,
                  watchlistsHook: mockHook,
                }),
              }),
              ReactMod.createElement(Route, {
                path: '/app/map',
                element: ReactMod.createElement(MapProbe),
              })
            )
          )
        );
      });

      const trigger = dom.window.document.querySelector('button[title="Watchlist alerts"]');
      assert.ok(trigger, 'Trigger button should render');

      await act(async () => {
        trigger.dispatchEvent(new dom.window.MouseEvent('pointerdown', { bubbles: true, button: 0 }));
        trigger.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(bodyText.includes('HPOZ Heritage Gazettes'), `Expected register label in popover, got: ${bodyText}`);
      assert.ok(bodyText.includes('status: Proposed -> Gazetted'), `Expected changeSummary in popover, got: ${bodyText}`);
      assert.ok(bodyText.includes('Retrieved'), 'Expected Retrieved timestamp label');

      const alertItem = Array.from<Element>(
        dom.window.document.querySelectorAll('[role="menuitem"]')
      ).find((el) => el.textContent?.includes('ERF 1234'));
      assert.ok(alertItem, 'Expected ERF 1234 menu item');

      await act(async () => {
        alertItem.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      assert.deepEqual(markedReadIds, ['log-1']);
      assert.equal(navigatedState?.pathname, '/app/map');
      assert.deepEqual(navigatedState?.state, { queryErfNumber: '1234' });
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.Element = prev.Element;
      g.Node = prev.Node;
      g.EventTarget = prev.EventTarget;
      g.Event = prev.Event;
      g.CustomEvent = prev.CustomEvent;
      g.MouseEvent = prev.MouseEvent;
      g.PointerEvent = prev.PointerEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.MutationObserver = prev.MutationObserver;
      g.getComputedStyle = prev.getComputedStyle;
      g.ResizeObserver = prev.ResizeObserver;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
      dom.window.close();
    }
  });
});
