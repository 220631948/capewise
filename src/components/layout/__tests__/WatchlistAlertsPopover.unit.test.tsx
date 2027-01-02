/**
 * ============================================================
 * FILE: src/components/layout/__tests__/WatchlistAlertsPopover.unit.test.tsx
 * PURPOSE:
 *   Unit tests for WatchlistAlertsPopover provenance rendering (external
 *   register labels, autonomous spatial monitoring register badges,
 *   changeSummary diff, retrieval timestamp) and click-to-read + /app/map
 *   navigation.
 *
 * RESPONSIBILITIES:
 *   - Verify WatchlistAlertsPopover displays register label, changeSummary,
 *     and retrieval timestamp for scheduled spatial monitoring match_logs
 *   - Verify WatchlistAlertsPopover renders external register labels
 *     (`Building Plans`, `Zoning`) and `changeSummary` alongside ERF links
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
 * DATA FLOW:
 *   Input: Mocked watchlists and matchLogs with sourceRegister, changeSummary, retrievedAt
 *   Output: Verified rendered provenance text, read-state marking, and map navigation
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Unified provenance unit tests covering both scheduled spatial
 *     monitoring registers and Express bbox external registers.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { MatchLog, Watchlist, useWatchlists } from '@/hooks/useWatchlists';

function setupDomGlobals(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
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
    ResizeObserver: g.ResizeObserver,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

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
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const cleanup = () => {
    for (const t of activeTimers) clearTimeout(t);
    activeTimers.clear();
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
      ResizeObserver: prev.ResizeObserver,
      requestAnimationFrame: prev.requestAnimationFrame,
      cancelAnimationFrame: prev.cancelAnimationFrame,
      IS_REACT_ACT_ENVIRONMENT: prev.actEnv,
    });
    dom.window.close();
  };

  return { dom, cleanup };
}

describe('WatchlistAlertsPopover', () => {
  it('displays register provenance badge, changeSummary, and navigates to /app/map on click', async () => {
    const { dom, cleanup } = setupDomGlobals('http://localhost/app/watchlists');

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
      cleanup();
    }
  });

  it('renders external register label and changeSummary alongside the parcel link', async () => {
    const { dom, cleanup } = setupDomGlobals('http://localhost/app/map');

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

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            ReactMod.createElement(WatchlistAlertsPopover, {
              unreadCount: 2,
              watchlistsHook: mockHook,
              defaultOpen: true,
            })
          )
        );
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(bodyText.includes('ERF 1234'), 'Expected ERF 1234 parcel link');
      assert.ok(bodyText.includes('Building Plan Approvals'), 'Expected canonical Building Plan Approvals register label');
      assert.ok(bodyText.includes('BP-2026-001'), 'Expected building plan changeSummary');
      assert.ok(bodyText.includes('ERF 5678'), 'Expected ERF 5678 parcel link');
      assert.ok(bodyText.includes('Property & Zoning'), 'Expected legacy zoning log to map to canonical Property & Zoning label');
      assert.ok(bodyText.includes('GR4 (General Residential Subzone 4)'), 'Expected zoning changeSummary');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('displays risk badge and AI impact summary and launches Investigate with AI handoff', async () => {
    const { dom, cleanup } = setupDomGlobals('http://localhost/app/watchlists');

    const ReactMod = await import('react');
    const { act } = ReactMod;
    const { createRoot } = await import('react-dom/client');
    const { MemoryRouter, Route, Routes, useLocation } = await import('react-router');
    const { WatchlistAlertsPopover } = await import('@/components/layout/WatchlistAlertsPopover');

    const markedReadIds: string[] = [];
    let navigatedState: { pathname: string; state: unknown } | null = null;

    const sampleWatchlists: Watchlist[] = [
      {
        id: 'wl-ai',
        ownerUid: 'user-1',
        name: 'Sea Point Rezoning',
        filters: { allotmentArea: 'SEA POINT' },
        alertsEnabled: true,
      },
    ];
    const sampleLogs: MatchLog[] = [
      {
        id: 'log-ai-1',
        watchlistId: 'wl-ai',
        ownerUid: 'user-1',
        erfNumber: '4821',
        allotmentArea: 'SEA POINT',
        matchedAt: '2027-01-01T08:00:00.000Z',
        read: false,
        sourceRegister: 'coct_property_zoning',
        changeSummary: 'zoning: SR1 -> GR4',
        riskTier: 'HIGH',
        aiImpactSummary: 'Upzoning to GR4 materially increases permissible bulk and height.',
        suggestedPrompt: 'Assess GR4 bulk rights and parking impact for ERF 4821 in Sea Point.',
        triageStatus: 'completed',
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
                  defaultOpen: true,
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

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(bodyText.includes('High Risk'), 'Expected High Risk badge text');
      assert.ok(
        bodyText.includes('Upzoning to GR4 materially increases permissible bulk'),
        'Expected AI impact summary text'
      );

      const investigateBtn = dom.window.document.querySelector(
        'button[aria-label="Investigate ERF 4821 with AI"]'
      ) as HTMLButtonElement | null;
      assert.ok(investigateBtn, 'Expected Investigate with AI button');

      await act(async () => {
        investigateBtn.click();
      });

      assert.deepEqual(markedReadIds, ['log-ai-1']);
      assert.ok(navigatedState, 'Expected navigation to /app/map');
      assert.equal((navigatedState as { pathname: string }).pathname, '/app/map');
      const state = (navigatedState as { state: { mapHandoff?: { mode?: string; erfNumber?: string }; agentQuery?: string } }).state;
      assert.equal(state.mapHandoff?.mode, 'lookup_erf');
      assert.equal(state.mapHandoff?.erfNumber, '4821');
      assert.equal(state.agentQuery, 'Assess GR4 bulk rights and parking impact for ERF 4821 in Sea Point.');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });
});
