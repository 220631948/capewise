/**
 * ============================================================
 * FILE: src/components/layout/__tests__/WatchlistAlertsPopover.unit.test.tsx
 * PURPOSE:
 *   Unit test verifying that WatchlistAlertsPopover renders external register
 *   provenance labels (`Building Plans`, `Zoning`) and `changeSummary`
 *   alongside the parcel link (`ERF ...`) when present on match_logs.
 *
 * RESPONSIBILITIES:
 *   - Mount WatchlistAlertsPopover in JSDOM with mocked useWatchlists hook
 *   - Open the popover and assert register badges, changeSummary, and ERF text
 *
 * ARCHITECTURE ROLE:
 *   Automated UI regression test for watchlist alert provenance display.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + WatchlistAlertsPopover test harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/layout/WatchlistAlertsPopover
 *
 * DATA FLOW:
 *   Input: Mocked watchlists and matchLogs with sourceRegister and changeSummary
 *   Output: Verified rendered provenance text alongside ERF links
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test for WatchlistAlertsPopover provenance.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { MatchLog, Watchlist, useWatchlists } from '@/hooks/useWatchlists';

describe('WatchlistAlertsPopover provenance rendering', () => {
  it('renders external register label and changeSummary alongside the parcel link', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      HTMLElement: g.HTMLElement,
      Element: g.Element,
      Node: g.Node,
      NodeFilter: g.NodeFilter,
      EventTarget: g.EventTarget,
      Event: g.Event,
      CustomEvent: g.CustomEvent,
      MouseEvent: g.MouseEvent,
      PointerEvent: g.PointerEvent,
      KeyboardEvent: g.KeyboardEvent,
      MutationObserver: g.MutationObserver,
      getComputedStyle: g.getComputedStyle,
      requestAnimationFrame: g.requestAnimationFrame,
      cancelAnimationFrame: g.cancelAnimationFrame,
      ResizeObserver: g.ResizeObserver,
      actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.HTMLElement = dom.window.HTMLElement;
    g.Element = dom.window.Element;
    g.Node = dom.window.Node;
    g.NodeFilter = dom.window.NodeFilter;
    g.EventTarget = dom.window.EventTarget;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.MouseEvent = dom.window.MouseEvent;
    g.PointerEvent = dom.window.MouseEvent;
    g.KeyboardEvent = dom.window.KeyboardEvent;
    g.MutationObserver = dom.window.MutationObserver;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    g.IS_REACT_ACT_ENVIRONMENT = true;
    const activeTimers = new Set<ReturnType<typeof setTimeout>>();
    const raf = (cb: FrameRequestCallback) => {
      const id = setTimeout(() => {
        activeTimers.delete(id);
        cb(Date.now());
      }, 0);
      activeTimers.add(id);
      return id as unknown as number;
    };
    const caf = (id: number) => {
      clearTimeout(id);
      activeTimers.delete(id as unknown as ReturnType<typeof setTimeout>);
    };
    dom.window.requestAnimationFrame = raf;
    dom.window.cancelAnimationFrame = caf;
    g.requestAnimationFrame = raf;
    g.cancelAnimationFrame = caf;
    g.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    try {
      const ReactMod = await import('react');
      const { act } = ReactMod;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { WatchlistAlertsPopover } = await import('@/components/layout/WatchlistAlertsPopover');

      const sampleWatchlists: Watchlist[] = [
        {
          id: 'wl-1',
          ownerUid: 'user-1',
          name: 'Camps Bay AOI',
          filters: { bbox: [18.36, -33.97, 18.4, -33.93] },
          alertsEnabled: true,
        },
      ];

      const sampleLogs: MatchLog[] = [
        {
          id: 'log-bp',
          watchlistId: 'wl-1',
          ownerUid: 'user-1',
          erfNumber: '1234',
          allotmentArea: 'CAMPS BAY',
          matchedAt: '2026-12-29T08:00:00.000Z',
          read: false,
          sourceRegister: 'building_plans',
          changeSummary: 'New building plan (BP-2026-001): New double-storey dwelling — approved 2026-06-15',
          retrievedAt: '2026-12-29T08:00:00.000Z',
        },
        {
          id: 'log-z',
          watchlistId: 'wl-1',
          ownerUid: 'user-1',
          erfNumber: '5678',
          allotmentArea: 'CAMPS BAY',
          matchedAt: '2026-12-29T07:30:00.000Z',
          read: false,
          sourceRegister: 'zoning',
          changeSummary: 'Zoning updated to GR4 (General Residential Subzone 4)',
          retrievedAt: '2026-12-29T07:30:00.000Z',
        },
      ];

      const mockHook = (() => ({
        watchlists: sampleWatchlists,
        matchLogs: sampleLogs,
        isLoading: false,
        error: null,
        retry: () => {},
        createWatchlist: async () => 'id',
        updateWatchlist: async () => {},
        deleteWatchlist: async () => {},
        markMatchLogRead: async () => {},
      })) as unknown as typeof useWatchlists;

      const container = dom.window.document.getElementById('app')!;
      const root = createRoot(container);

      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            ReactMod.createElement(WatchlistAlertsPopover, {
              unreadCount: 2,
              watchlistsHook: mockHook,
              defaultOpen: true,
            }),
          ),
        );
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(bodyText.includes('ERF 1234'), 'Expected ERF 1234 parcel link');
      assert.ok(bodyText.includes('Building Plans'), 'Expected Building Plans register label');
      assert.ok(bodyText.includes('BP-2026-001'), 'Expected building plan changeSummary');
      assert.ok(bodyText.includes('ERF 5678'), 'Expected ERF 5678 parcel link');
      assert.ok(bodyText.includes('Zoning'), 'Expected Zoning register label');
      assert.ok(bodyText.includes('GR4 (General Residential Subzone 4)'), 'Expected zoning changeSummary');

      await act(async () => {
        root.unmount();
      });
      for (const t of activeTimers) clearTimeout(t);
      activeTimers.clear();
    } finally {
      Object.assign(g, {
        window: prev.window,
        document: prev.document,
        HTMLElement: prev.HTMLElement,
        Element: prev.Element,
        Node: prev.Node,
        NodeFilter: prev.NodeFilter,
        EventTarget: prev.EventTarget,
        Event: prev.Event,
        CustomEvent: prev.CustomEvent,
        MouseEvent: prev.MouseEvent,
        PointerEvent: prev.PointerEvent,
        KeyboardEvent: prev.KeyboardEvent,
        MutationObserver: prev.MutationObserver,
        getComputedStyle: prev.getComputedStyle,
        requestAnimationFrame: prev.requestAnimationFrame,
        cancelAnimationFrame: prev.cancelAnimationFrame,
        ResizeObserver: prev.ResizeObserver,
        IS_REACT_ACT_ENVIRONMENT: prev.actEnv,
      });
      dom.window.close();
    }
  });
});
