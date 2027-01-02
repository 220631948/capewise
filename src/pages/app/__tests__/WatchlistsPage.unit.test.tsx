/**
 * ============================================================
 * FILE: src/pages/app/__tests__/WatchlistsPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for WatchlistsPage deletion guardrails:
 *   ConfirmDialog confirmation/cancellation, 5-second deferred soft-delete,
 *   Undo ToastAction restoration with prompt toast dismissal, timer-expiry
 *   commit, Firestore error rollback, concurrent delete timer isolation, and
 *   unmount flush.
 *
 * RESPONSIBILITIES:
 *   - Verify single-click delete opens ConfirmDialog without immediate deletion
 *   - Verify Cancel preserves the watchlist and never calls deleteWatchlist
 *   - Verify Confirm hides the watchlist, shows Undo toast, and defers deletion
 *   - Verify Undo cancels the timer, restores visibility, and dismisses toast promptly
 *   - Verify timer expiration commits deleteWatchlist(id)
 *   - Verify Firestore error restores visibility and displays a destructive toast
 *   - Verify rapid consecutive deletes maintain independent per-ID timers
 *   - Verify unmount flushes uncancelled pending deletes
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting WatchlistsPage destructive action UX.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + createRoot + act harness mounting WatchlistsPage + Toaster
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/WatchlistsPage, @/components/ui/Toaster, @/components/ui/useToast
 *
 * DATA FLOW:
 *   Input: Mocked useWatchlists hook + DOM click events
 *   Output: Verified DOM state, toast queue state, and deleteWatchlist calls
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added unit test verifying unread/read match alert cards render
 *     visible StatusBadge labels ("Unread" / "Read") with aria-hidden icons and
 *     no default role="status".
 *   - 2026-12-24: Added unit tests for watchlist editing via updateWatchlist,
 *     structured CoCT DMS zoning selector and suburb suggestions (with fallback
 *     and legacy custom value preservation), and View on Map URL navigation.
 *   - 2026-12-21: Initial test suite for ConfirmDialog and deferred Undo toast deletion.
 *   - 2026-12-24: Expose dom.window.EventTarget on globalThis in withDom so
 *     @radix-ui/utils aria-hidden prototype lookups bind to JSDOM EventTarget.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { Watchlist, MatchLog, useWatchlists } from '@/hooks/useWatchlists';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const SAMPLE_WATCHLISTS: Watchlist[] = [
  {
    id: 'wl-1',
    ownerUid: 'user-1',
    name: 'Camps Bay Luxury',
    filters: { allotmentArea: 'CAMPS BAY', zoning: 'SR1' },
    alertsEnabled: true,
  },
  {
    id: 'wl-2',
    ownerUid: 'user-1',
    name: 'Claremont Infill',
    filters: { allotmentArea: 'CLAREMONT', zoning: 'GR2' },
    alertsEnabled: false,
  },
];

interface DomHarness {
  doc: Document;
  mountPage: (
    hook: typeof useWatchlists,
    deleteDelayMs?: number,
    options?: {
      suburbFetcher?: () => Promise<string[]>;
      onMapNavigate?: (url: string) => void;
      onMapState?: (state: unknown) => void;
      monitorRunner?: (watchlistId: string) => Promise<{
        checkedWatchlists: number;
        createdMatchLogs: number;
        results?: Array<{
          watchlistId: string;
          skipped: boolean;
          skipReason?: string;
          baselineInitialized?: boolean;
          createdMatchLogs: number;
          upstreamErrors?: string[];
        }>;
      }>;
    }
  ) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  setInputValue: (el: HTMLInputElement | HTMLSelectElement | null, value: string) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
  wait: (ms: number) => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/watchlists',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Route, Routes, useLocation } = await import('react-router');
  const { DestructiveActionProvider } = await import('@/contexts/DestructiveActionContext');
  const { WatchlistsPage } = await import('@/pages/app/WatchlistsPage');
  const { Toaster } = await import('@/components/ui/Toaster');
  const { useToast } = await import('@/components/ui/useToast');

  let clearToasts: (() => void) | null = null;
  function ToastCleaner() {
    const { dismiss } = useToast();
    clearToasts = () => dismiss();
    return null;
  }

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    doc: dom.window.document,
    mountPage: async (hook, deleteDelayMs, options) => {
      function MapProbe() {
        const loc = useLocation();
        const fullUrl = `${loc.pathname}${loc.search}`;
        options?.onMapNavigate?.(fullUrl);
        options?.onMapState?.(loc.state);
        return ReactMod.createElement('div', { 'data-testid': 'map-route' }, fullUrl);
      }

      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/watchlists'] },
            ReactMod.createElement(
              DestructiveActionProvider,
              { defaultDelayMs: deleteDelayMs },
              ReactMod.createElement(ToastCleaner),
              ReactMod.createElement(
                Routes,
                null,
                ReactMod.createElement(Route, {
                  path: '/app/watchlists',
                  element: ReactMod.createElement(WatchlistsPage, {
                    watchlistsHook: hook,
                    deleteDelayMs,
                    suburbFetcher: options?.suburbFetcher,
                    monitorRunner: options?.monitorRunner,
                  }),
                }),
                ReactMod.createElement(Route, {
                  path: '/app/map',
                  element: ReactMod.createElement(MapProbe),
                })
              ),
              ReactMod.createElement(Toaster)
            )
          )
        );
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
    click: async (el) => {
      assert.ok(el, 'Expected element to exist before clicking');
      await act(async () => {
        (el as HTMLElement).click();
      });
    },
    setInputValue: async (el, value) => {
      assert.ok(el, 'Expected form control to exist');
      const proto =
        el.tagName === 'SELECT'
          ? dom.window.HTMLSelectElement.prototype
          : dom.window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      assert.ok(setter, 'Expected native value setter');
      await act(async () => {
        setter.call(el, value);
        el.dispatchEvent(new dom.window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
      });
    },
    findButtonByText: (text) => {
      const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
      return buttons.find((b) => b.textContent?.trim() === text) ?? null;
    },
    wait: async (ms) => {
      await act(async () => {
        await sleep(ms);
      });
    },
  };

  try {
    await fn(h);
  } finally {
    if (clearToasts) {
      await act(async () => {
        clearToasts?.();
      });
    }
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.NodeFilter = prev.NodeFilter;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.EventTarget = prev.EventTarget;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    dom.window.close();
  }
}

function makeWatchlistsHook(options: {
  watchlists?: Watchlist[];
  matchLogs?: MatchLog[];
  deleteWatchlist?: (id: string) => Promise<void>;
  updateWatchlist?: (id: string, updates: Partial<Watchlist>) => Promise<void>;
  createWatchlist?: (name: string, filters: Watchlist['filters'], alertsEnabled?: boolean) => Promise<string>;
}): typeof useWatchlists {
  const items = options.watchlists ?? SAMPLE_WATCHLISTS;
  const logs = options.matchLogs ?? [];
  const deleteFn = options.deleteWatchlist ?? (async () => {});
  const updateFn = options.updateWatchlist ?? (async () => {});
  const createFn = options.createWatchlist ?? (async () => 'new-id');
  return () => ({
    watchlists: items,
    matchLogs: logs,
    isLoading: false,
    error: null,
    retry: () => {},
    createWatchlist: createFn,
    updateWatchlist: updateFn,
    deleteWatchlist: deleteFn,
    markMatchLogRead: async () => {},
  });
}

describe('WatchlistsPage shared deferred undo delete', () => {
  it('hides watchlist immediately without a blocking dialog and restores + dismisses toast promptly on Undo', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 600);

      assert.ok(h.doc.body.textContent?.includes('Camps Bay Luxury'));

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));

      // Hidden immediately, toast with Undo visible, Firestore delete not yet called
      assert.equal(deletedIds.length, 0, 'deleteWatchlist must be deferred during undo window');
      assert.ok(!h.doc.body.textContent?.includes('Delete Watchlist'), 'Should not render a blocking ConfirmDialog');
      assert.ok(!h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'), 'Watchlist should be hidden immediately');
      const undoBtn = h.findButtonByText('Undo');
      assert.ok(undoBtn, 'Undo ToastAction button should be rendered');

      // Click Undo before delay elapses
      await h.click(undoBtn);

      // Restored immediately and toast dismissed promptly without waiting for a second delay
      assert.ok(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'), 'Watchlist should be restored on Undo');
      assert.equal(h.findButtonByText('Undo'), null, 'Toast should be dismissed promptly on Undo');

      // Wait past original delay to verify timer was cancelled
      await h.wait(700);
      assert.equal(deletedIds.length, 0, 'deleteWatchlist must never run after Undo');
    });
  });

  it('commits deleteWatchlist after timer expiration', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 250);

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));

      assert.equal(deletedIds.length, 0, 'Should not commit before timer expires');

      await h.wait(350);

      assert.deepEqual(deletedIds, ['wl-1'], 'Should commit deleteWatchlist after delay expires');
    });
  });

  it('restores watchlist and displays destructive toast on Firestore failure', async () => {
    const hook = makeWatchlistsHook({
      deleteWatchlist: async () => {
        throw new Error('Firestore permission denied');
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 150);

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));

      assert.ok(!h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'), 'Watchlist hidden during pending window');

      await h.wait(250);

      assert.ok(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'), 'Watchlist should be restored after Firestore failure');
      assert.ok(h.doc.body.textContent?.includes('Failed to delete watchlist'), 'Error toast title should appear');
      assert.ok(h.doc.body.textContent?.includes('Firestore permission denied'), 'Error toast description should appear');
    });
  });

  it('tracks independent timers for rapid consecutive deletes', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 350);

      // Delete first watchlist
      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));

      // Immediately delete second watchlist
      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Claremont Infill"]'));

      // Two Undo buttons exist; click Undo specifically on the Claremont Infill (wl-2) toast
      const undoButtons = (Array.from(h.doc.querySelectorAll('button')) as HTMLButtonElement[]).filter(
        (b) => b.textContent?.trim() === 'Undo'
      );
      assert.equal(undoButtons.length, 2, 'Both pending deletes should show Undo toasts');
      const secondUndoBtn = undoButtons.find((b) => b.closest('li')?.textContent?.includes('Claremont Infill'));
      assert.ok(secondUndoBtn, 'Undo button for Claremont Infill toast should exist');

      await h.click(secondUndoBtn);

      await h.wait(450);

      assert.deepEqual(deletedIds, ['wl-1'], 'First watchlist should still commit while second was undone');
      assert.ok(h.doc.querySelector('button[aria-label="Delete watchlist Claremont Infill"]'), 'Undone watchlist should remain visible');
    });
  });

  it('flushes uncancelled pending deletes on unmount', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 5000);

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));

      assert.equal(deletedIds.length, 0, 'Should still be pending before unmount');

      await h.unmount();

      assert.deepEqual(deletedIds, ['wl-1'], 'Uncancelled pending delete must flush immediately on unmount');
    });
  });

  it('keeps default Undo toast persistent (no 5s forced expiry) and commits on manual Close dismissal', async () => {
    const deletedIds: string[] = [];
    const hook = makeWatchlistsHook({
      deleteWatchlist: async (id) => {
        deletedIds.push(id);
      },
    });

    await withDom(async (h) => {
      // Pass undefined to exercise the production default (duration: Infinity)
      await h.mountPage(hook, undefined);

      await h.click(h.doc.querySelector('button[aria-label="Delete watchlist Camps Bay Luxury"]'));

      const undoBtn = h.findButtonByText('Undo');
      assert.ok(undoBtn, 'Undo button should render');

      undoBtn.focus();
      await h.wait(250);
      assert.equal(deletedIds.length, 0, 'Persistent Undo toast must not auto-commit while open or focused');

      const closeBtn = h.doc.querySelector('button[aria-label="Close notification"]');
      await h.click(closeBtn);
      await h.wait(20);

      assert.deepEqual(deletedIds, ['wl-1'], 'Dismissing Undo toast must commit permanent deletion');
    });
  });
});

describe('WatchlistsPage editing, structured pickers, and View on Map', () => {
  it('loads a watchlist into edit mode and persists updates via updateWatchlist', async () => {
    const updates: Array<{ id: string; data: Partial<Watchlist> }> = [];
    const hook = makeWatchlistsHook({
      watchlists: [
        {
          id: 'wl-edit-1',
          ownerUid: 'user-1',
          name: 'Camps Bay Luxury',
          filters: { allotmentArea: 'CAMPS BAY', zoning: 'SR1', minPrice: 4000000, maxPrice: 9000000 },
          alertsEnabled: true,
        },
      ],
      updateWatchlist: async (id, data) => {
        updates.push({ id, data });
      },
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 80, {
        suburbFetcher: async () => ['BANTRY BAY', 'FRESNAYE'],
      });

      const editBtn = h.doc.querySelector('button[aria-label="Edit watchlist Camps Bay Luxury"]');
      await h.click(editBtn);

      assert.ok(h.doc.body.textContent?.includes('Edit Watchlist'), 'Form heading should indicate edit mode');

      const nameInput = h.doc.querySelector('#watchlist-name') as HTMLInputElement;
      const areaInput = h.doc.querySelector('#watchlist-area') as HTMLInputElement;
      const zoningSelect = h.doc.querySelector('#watchlist-zoning') as HTMLSelectElement;
      const minPriceInput = h.doc.querySelector('#watchlist-min-price') as HTMLInputElement;

      assert.equal(nameInput.value, 'Camps Bay Luxury');
      assert.equal(areaInput.value, 'CAMPS BAY');
      assert.equal(zoningSelect.value, 'SR1');
      assert.equal(minPriceInput.value, '4000000');

      await h.setInputValue(nameInput, 'Sea Point High-Density');
      await h.setInputValue(areaInput, 'SEA POINT');
      await h.setInputValue(zoningSelect, 'GR4');
      await h.setInputValue(minPriceInput, '5500000');

      const updateBtn = h.findButtonByText('Update Watchlist');
      await h.click(updateBtn);

      assert.equal(updates.length, 1);
      assert.equal(updates[0].id, 'wl-edit-1');
      assert.equal(updates[0].data.name, 'Sea Point High-Density');
      assert.deepEqual(updates[0].data.filters, {
        allotmentArea: 'SEA POINT',
        zoning: 'GR4',
        minPrice: 5500000,
        maxPrice: 9000000,
      });
      assert.equal(updates[0].data.alertsEnabled, true);
    });
  });

  it('preserves legacy custom zoning and falls back to static Cape Town suburbs when /api/suburbs fails', async () => {
    const hook = makeWatchlistsHook({
      watchlists: [
        {
          id: 'wl-legacy',
          ownerUid: 'user-1',
          name: 'Legacy Custom Search',
          filters: { allotmentArea: 'CUSTOM HERITAGE PRECINCT', zoning: 'LEGACY-Z9' },
          alertsEnabled: false,
        },
      ],
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 80, {
        suburbFetcher: async () => {
          throw new Error('upstream unavailable');
        },
      });

      await h.click(h.doc.querySelector('button[aria-label="Edit watchlist Legacy Custom Search"]'));
      await h.wait(20);

      const zoningSelect = h.doc.querySelector('#watchlist-zoning') as HTMLSelectElement;
      const optionValues = Array.from(zoningSelect.options).map((o) => o.value);
      assert.equal(zoningSelect.value, 'LEGACY-Z9', 'Legacy custom zoning must stay selected');
      assert.ok(optionValues.includes('LEGACY-Z9'), 'Legacy custom zoning must be present as an option');
      assert.ok(optionValues.includes('SR1') && optionValues.includes('GR4') && optionValues.includes('GB1'), 'CoCT DMS codes must be listed');

      const datalistOptions = Array.from(
        h.doc.querySelectorAll('#watchlist-area-suggestions option')
      ).map((o) => o.getAttribute('value'));
      assert.ok(datalistOptions.includes('CAMPS BAY'), 'Static Cape Town fallback suburbs must populate datalist');
      assert.ok(datalistOptions.includes('CLAREMONT'), 'Static Cape Town fallback suburbs must populate datalist');
    });
  });

  it('merges live /api/suburbs suggestions into the allotment area datalist', async () => {
    const hook = makeWatchlistsHook({ watchlists: [] });

    await withDom(async (h) => {
      await h.mountPage(hook, 80, {
        suburbFetcher: async () => ['Bantry Bay', 'Oranjezicht'],
      });

      await h.click(h.findButtonByText('New Watchlist'));
      await h.wait(20);

      const datalistOptions = Array.from(
        h.doc.querySelectorAll('#watchlist-area-suggestions option')
      ).map((o) => o.getAttribute('value'));
      assert.ok(datalistOptions.includes('BANTRY BAY'));
      assert.ok(datalistOptions.includes('ORANJEZICHT'));
      assert.ok(datalistOptions.includes('SEA POINT'));
    });
  });

  it('navigates to /app/map with watchlist criteria query params on View on Map click', async () => {
    let navigatedUrl = '';
    const hook = makeWatchlistsHook({
      watchlists: [
        {
          id: 'wl-map-1',
          ownerUid: 'user-1',
          name: 'Camps Bay Preview',
          filters: {
            allotmentArea: 'CAMPS BAY',
            zoning: 'SR1',
            minPrice: 5000000,
            maxPrice: 12000000,
          },
          alertsEnabled: true,
        },
      ],
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 80, {
        onMapNavigate: (url) => {
          navigatedUrl = url;
        },
      });

      const mapBtn = h.doc.querySelector('button[aria-label="View Camps Bay Preview on map"]');
      await h.click(mapBtn);

      assert.ok(navigatedUrl.startsWith('/app/map?'), `Expected /app/map navigation, got: ${navigatedUrl}`);
      const params = new URLSearchParams(navigatedUrl.split('?')[1]);
      assert.equal(params.get('allotmentArea'), 'CAMPS BAY');
      assert.equal(params.get('zoning'), 'SR1');
      assert.equal(params.get('priceMin'), '5000000');
      assert.equal(params.get('priceMax'), '12000000');
    });
  });

  it('aborts in-flight /api/suburbs fetch on unmount using AbortSignal.any and falls back if unavailable', async () => {
    const hook = makeWatchlistsHook({ watchlists: [] });
    const origFetch = globalThis.fetch;

    try {
      let capturedSignal: AbortSignal | undefined;
      globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }) as typeof fetch;

      await withDom(async (h) => {
        await h.mountPage(hook, 80);
        await h.click(h.findButtonByText('New Watchlist'));
        await h.wait(10);
        assert.ok(capturedSignal instanceof AbortSignal, 'Expected AbortSignal passed to fetch');
        assert.equal(capturedSignal?.aborted, false, 'Signal should remain active while mounted');
        await h.unmount();
        assert.equal(capturedSignal?.aborted, true, 'Signal must abort on component unmount');
      });

      // Verify fallback guard when AbortSignal.any is unavailable
      const origAny = AbortSignal.any;
      let fallbackSignal: AbortSignal | undefined;
      globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
        fallbackSignal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }) as typeof fetch;
      try {
        Object.defineProperty(AbortSignal, 'any', {
          value: null,
          configurable: true,
          writable: true,
        });
        await withDom(async (h) => {
          await h.mountPage(hook, 80);
          await h.click(h.findButtonByText('New Watchlist'));
          await h.wait(10);
          assert.ok(fallbackSignal instanceof AbortSignal, 'Expected fallback AbortSignal');
          assert.equal(fallbackSignal?.aborted, false);
          await h.unmount();
          assert.equal(fallbackSignal?.aborted, true, 'Fallback signal must still abort on unmount');
        });
      } finally {
        Object.defineProperty(AbortSignal, 'any', {
          value: origAny,
          configurable: true,
          writable: true,
        });
      }
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('renders visible Unread and Read StatusBadges with aria-hidden icons on recent match alert cards', async () => {
    const hook = makeWatchlistsHook({
      watchlists: SAMPLE_WATCHLISTS,
      matchLogs: [
        {
          id: 'log-unread',
          ownerUid: 'user-1',
          watchlistId: 'wl-1',
          erfNumber: '1234',
          allotmentArea: 'CAMPS BAY',
          matchedAt: '2026-12-27T08:00:00.000Z',
          read: false,
        },
        {
          id: 'log-read',
          ownerUid: 'user-1',
          watchlistId: 'wl-2',
          erfNumber: '5678',
          allotmentArea: 'CLAREMONT',
          matchedAt: '2026-12-26T08:00:00.000Z',
          read: true,
        },
      ],
    });

    await withDom(async (h) => {
      await h.mountPage(hook, 80);

      const unreadBadge = h.doc.querySelector('[data-status-state="destructive"]');
      const readBadge = h.doc.querySelector('[data-status-state="neutral"]');

      assert.ok(unreadBadge, 'Unread alert should render a destructive StatusBadge');
      assert.equal(unreadBadge.textContent?.trim(), 'Unread');
      assert.equal(unreadBadge.getAttribute('role'), null, 'Static alert badge should not emit role="status"');
      assert.ok(unreadBadge.querySelector('svg[aria-hidden="true"]'), 'Unread badge icon must be aria-hidden');

      assert.ok(readBadge, 'Read alert should render a neutral StatusBadge');
      assert.equal(readBadge.textContent?.trim(), 'Read');
      assert.equal(readBadge.getAttribute('role'), null, 'Static alert badge should not emit role="status"');
      assert.ok(readBadge.querySelector('svg[aria-hidden="true"]'), 'Read badge icon must be aria-hidden');

      const dots = h.doc.querySelectorAll('.h-2.w-2.rounded-full');
      assert.equal(dots.length, 0, 'Expected zero color-only 8px status dots in match alert cards');
    });
  });

  it('creates a watchlist with a radius AOI, monitored registers, and daily cadence, and rejects [0, 0] coordinates before persistence', async () => {
    const createdCalls: Array<{
      name: string;
      filters: Watchlist['filters'];
      alertsEnabled: boolean;
      monitoringOptions?: unknown;
    }> = [];

    const hook = (() => ({
      watchlists: [],
      matchLogs: [],
      isLoading: false,
      error: null,
      retry: () => {},
      createWatchlist: async (
        name: string,
        filters: Watchlist['filters'],
        alertsEnabled = false,
        monitoringOptions?: unknown
      ) => {
        createdCalls.push({ name, filters, alertsEnabled, monitoringOptions });
        return 'wl-new-spatial';
      },
      updateWatchlist: async () => {},
      deleteWatchlist: async () => {},
      markMatchLogRead: async () => {},
    })) as unknown as typeof useWatchlists;

    await withDom(async (h) => {
      await h.mountPage(hook, 80);

      await h.click(h.findButtonByText('New Watchlist'));

      const nameInput = h.doc.querySelector('#watchlist-name') as HTMLInputElement;
      const aoiModeSelect = h.doc.querySelector('#watchlist-aoi-mode') as HTMLSelectElement;
      const cadenceSelect = h.doc.querySelector('#watchlist-cadence') as HTMLSelectElement;

      await h.setInputValue(nameInput, 'Camps Bay Corridor Agent');
      await h.setInputValue(aoiModeSelect, 'radius');
      await h.setInputValue(cadenceSelect, 'daily');

      const lngInput = h.doc.querySelector('#watchlist-aoi-lng') as HTMLInputElement;
      const latInput = h.doc.querySelector('#watchlist-aoi-lat') as HTMLInputElement;
      const radiusInput = h.doc.querySelector('#watchlist-aoi-radius') as HTMLInputElement;

      // Attempt to save with [0, 0] Null Island -> must be rejected before persistence
      await h.setInputValue(lngInput, '0');
      await h.setInputValue(latInput, '0');
      await h.setInputValue(radiusInput, '600');
      await h.click(h.findButtonByText('Save Watchlist'));

      assert.equal(createdCalls.length, 0, 'Invalid [0, 0] AOI must be rejected before persistence');
      const alertEl = h.doc.querySelector('[role="alert"]');
      assert.ok(alertEl, 'Expected inline validation alert for invalid [0, 0] coordinates');

      // Enter valid Cape Town WGS84 coordinates and select registers
      await h.setInputValue(lngInput, '18.378');
      await h.setInputValue(latInput, '-33.952');
      await h.setInputValue(radiusInput, '750');

      const bpCheckbox = h.doc.querySelector('#watchlist-register-building_plans') as HTMLInputElement;
      const hpozCheckbox = h.doc.querySelector('#watchlist-register-hpoz_gazette') as HTMLInputElement;
      await h.click(bpCheckbox);
      await h.click(hpozCheckbox);

      await h.click(h.findButtonByText('Save Watchlist'));

      assert.equal(createdCalls.length, 1);
      assert.equal(createdCalls[0].name, 'Camps Bay Corridor Agent');
      assert.deepEqual(createdCalls[0].filters.spatialAoi, {
        type: 'radius',
        center: [18.378, -33.952],
        radiusMeters: 750,
      });
      assert.deepEqual(createdCalls[0].filters.monitoredRegisters, ['building_plans', 'hpoz_gazette']);
      assert.equal(createdCalls[0].filters.monitoringCadence, 'daily');
    });
  });

  it('saves a watchlist with a valid EPSG:4326 bbox in the unified spatial section, rejects Null-Island bbox, and triggers manual Check Now', async () => {
    const createdCalls: Array<{ name: string; filters: Record<string, unknown>; alertsEnabled: boolean }> = [];
    const checkedWatchlistIds: string[] = [];

    const hook = (() => ({
      watchlists: SAMPLE_WATCHLISTS,
      matchLogs: [],
      isLoading: false,
      error: null,
      retry: () => {},
      createWatchlist: async (name: string, filters: Record<string, unknown>, alertsEnabled = false) => {
        createdCalls.push({ name, filters, alertsEnabled });
        return 'wl-new';
      },
      updateWatchlist: async () => {},
      deleteWatchlist: async () => {},
      markMatchLogRead: async () => {},
    })) as unknown as typeof useWatchlists;

    await withDom(async (h) => {
      await h.mountPage(hook, 80, {
        monitorRunner: async (watchlistId) => {
          checkedWatchlistIds.push(watchlistId);
          return {
            checkedWatchlists: 1,
            createdMatchLogs: 2,
            results: [{ watchlistId, skipped: false, createdMatchLogs: 2, upstreamErrors: [] }],
          };
        },
      });

      // Open create form
      const newBtn = h.findButtonByText('New Watchlist');
      assert.ok(newBtn, 'Expected New Watchlist button');
      await h.click(newBtn);

      await h.setInputValue(h.doc.querySelector('#watchlist-name'), 'Atlantic Seaboard AOI');

      // Select bbox mode from the single unified AOI geometry selector
      await h.setInputValue(h.doc.querySelector('#watchlist-aoi-mode'), 'bbox');

      // Enter Null-Island bbox -> should show validation alert and NOT call createWatchlist
      await h.setInputValue(h.doc.querySelector('#watchlist-min-lng'), '-0.00001');
      await h.setInputValue(h.doc.querySelector('#watchlist-min-lat'), '-0.00001');
      await h.setInputValue(h.doc.querySelector('#watchlist-max-lng'), '0.00001');
      await h.setInputValue(h.doc.querySelector('#watchlist-max-lat'), '0.00001');

      const saveBtn = h.findButtonByText('Save Watchlist');
      assert.ok(saveBtn);
      await h.click(saveBtn);

      assert.equal(createdCalls.length, 0, 'Null-Island bbox must not be saved');
      const alertEl = h.doc.querySelector('[role="alert"]');
      assert.ok(alertEl?.textContent?.includes('Null-Island'), 'Expected Null-Island validation error');

      // Enter valid Cape Town bbox and select canonical registers -> saves canonical spatialAoi & monitoredRegisters
      await h.setInputValue(h.doc.querySelector('#watchlist-min-lng'), '18.36');
      await h.setInputValue(h.doc.querySelector('#watchlist-min-lat'), '-33.97');
      await h.setInputValue(h.doc.querySelector('#watchlist-max-lng'), '18.40');
      await h.setInputValue(h.doc.querySelector('#watchlist-max-lat'), '-33.93');
      await h.click(h.doc.querySelector('#watchlist-register-building_plans'));
      await h.click(h.doc.querySelector('#watchlist-register-coct_property_zoning'));
      await h.click(saveBtn);

      assert.equal(createdCalls.length, 1, 'Valid bbox watchlist should be saved');
      assert.deepEqual(createdCalls[0].filters.spatialAoi, {
        type: 'bbox',
        bbox: [18.36, -33.97, 18.4, -33.93],
      });
      assert.deepEqual(createdCalls[0].filters.monitoredRegisters, [
        'building_plans',
        'coct_property_zoning',
      ]);

      // Trigger manual Check Now on first watchlist
      const checkBtn = h.doc.querySelector('button[aria-label="Check Camps Bay Luxury now"]');
      assert.ok(checkBtn, 'Expected Check Now button on watchlist card');
      await h.click(checkBtn);
      assert.deepEqual(checkedWatchlistIds, ['wl-1']);
    });
  });

  it('upgrades legacy filters.bbox & externalRegisters on edit and surfaces explicit skip, baseline, and upstream error toasts on Check Now', async () => {
    const updates: Array<{ id: string; data: Partial<Watchlist> }> = [];
    const legacyWatchlist: Watchlist = {
      id: 'wl-legacy-bbox',
      ownerUid: 'user-1',
      name: 'Legacy Bbox Watchlist',
      alertsEnabled: true,
      filters: {
        bbox: [18.36, -33.97, 18.40, -33.93],
        externalRegisters: ['building_plans', 'zoning'],
      },
    };

    const hook = makeWatchlistsHook({
      watchlists: [legacyWatchlist],
      updateWatchlist: async (id, data) => {
        updates.push({ id, data });
      },
    });

    let nextRunResponse: {
      checkedWatchlists: number;
      createdMatchLogs: number;
      results: Array<{
        watchlistId: string;
        skipped: boolean;
        skipReason?: string;
        baselineInitialized?: boolean;
        createdMatchLogs: number;
        upstreamErrors?: string[];
      }>;
    } = {
      checkedWatchlists: 0,
      createdMatchLogs: 0,
      results: [{ watchlistId: 'wl-legacy-bbox', skipped: true, skipReason: 'no_spatial_area', createdMatchLogs: 0 }],
    };

    await withDom(async (h) => {
      await h.mountPage(hook, 80, {
        monitorRunner: async () => nextRunResponse,
      });

      // Edit legacy bbox watchlist -> opens in bbox mode with canonical registers prechecked
      await h.click(h.doc.querySelector('button[aria-label="Edit watchlist Legacy Bbox Watchlist"]'));
      const aoiSelect = h.doc.querySelector('#watchlist-aoi-mode') as HTMLSelectElement;
      assert.equal(aoiSelect.value, 'bbox');
      assert.equal((h.doc.querySelector('#watchlist-min-lng') as HTMLInputElement).value, '18.36');
      assert.equal((h.doc.querySelector('#watchlist-register-building_plans') as HTMLInputElement).checked, true);
      assert.equal((h.doc.querySelector('#watchlist-register-coct_property_zoning') as HTMLInputElement).checked, true);

      // Save upgrades to canonical spatialAoi & monitoredRegisters without legacy filters.bbox
      await h.click(h.findButtonByText('Update Watchlist'));
      assert.equal(updates.length, 1);
      assert.deepEqual(updates[0].data.spatialAoi, {
        type: 'bbox',
        bbox: [18.36, -33.97, 18.4, -33.93],
      });
      assert.deepEqual(updates[0].data.monitoredRegisters, ['building_plans', 'coct_property_zoning']);
      assert.equal(updates[0].data.filters?.bbox, undefined);

      // Check Now -> skipped toast
      const checkBtn = h.doc.querySelector('button[aria-label="Check Legacy Bbox Watchlist now"]');
      await h.click(checkBtn);
      assert.ok(
        h.doc.body.textContent?.includes('Watchlist check skipped'),
        'Expected explicit skipped toast title',
      );
      assert.ok(
        h.doc.body.textContent?.includes('Add a bounding box, radius, or polygon area'),
        'Expected explicit skip reason guidance',
      );

      // Check Now -> upstream error toast
      nextRunResponse = {
        checkedWatchlists: 1,
        createdMatchLogs: 0,
        results: [
          {
            watchlistId: 'wl-legacy-bbox',
            skipped: false,
            createdMatchLogs: 0,
            upstreamErrors: ['building_plans: CoCT upstream HTTP 504'],
          },
        ],
      };
      await h.click(checkBtn);
      assert.ok(
        h.doc.body.textContent?.includes('upstream errors'),
        'Expected upstream error toast title',
      );
      assert.ok(
        h.doc.body.textContent?.includes('504'),
        'Expected upstream error details in toast',
      );

      // Check Now -> baseline initialized toast
      nextRunResponse = {
        checkedWatchlists: 1,
        createdMatchLogs: 0,
        results: [
          {
            watchlistId: 'wl-legacy-bbox',
            skipped: false,
            baselineInitialized: true,
            createdMatchLogs: 0,
            upstreamErrors: [],
          },
        ],
      };
      await h.click(checkBtn);
      assert.ok(
        h.doc.body.textContent?.includes('Monitoring baseline initialized'),
        'Expected baseline initialization toast',
      );
    });
  });

  it('validates and persists webhook settings and launches Investigate with AI from triaged alerts', async () => {
    const created: Array<{ name: string; options: Record<string, unknown> | undefined }> = [];
    const markedRead: string[] = [];
    let capturedMapState: unknown = null;

    const triagedLog: MatchLog = {
      id: 'log-triaged-1',
      watchlistId: 'wl-1',
      ownerUid: 'user-1',
      erfNumber: '7742',
      allotmentArea: 'CAMPS BAY',
      matchedAt: '2027-01-01T10:00:00.000Z',
      read: false,
      sourceRegister: 'hpoz_gazette',
      changeSummary: 'status: Proposed -> Gazetted',
      riskTier: 'HIGH',
      aiImpactSummary: 'Heritage Protection Overlay Zone gazetted; demolition and facade controls now apply.',
      suggestedPrompt: 'Review HPOZ heritage constraints and NHRA triggers for ERF 7742 in Camps Bay.',
      triageStatus: 'completed',
      webhookDeliveryStatus: 'sent',
    };

    const hook = (() => ({
      watchlists: SAMPLE_WATCHLISTS,
      matchLogs: [triagedLog],
      isLoading: false,
      error: null,
      retry: () => {},
      createWatchlist: async (
        name: string,
        _filters: unknown,
        _alertsEnabled?: boolean,
        options?: Record<string, unknown>
      ) => {
        created.push({ name, options });
        return 'wl-new';
      },
      updateWatchlist: async () => {},
      deleteWatchlist: async () => {},
      markMatchLogRead: async (id: string) => {
        markedRead.push(id);
      },
    })) as unknown as typeof useWatchlists;

    await withDom(async (h) => {
      await h.mountPage(hook, 80, {
        onMapState: (state) => {
          capturedMapState = state;
        },
      });

      // 1. Verify triaged alert displays risk badge, AI impact summary, and webhook status
      assert.ok(h.doc.body.textContent?.includes('High Risk'), 'Expected High Risk badge');
      assert.ok(
        h.doc.body.textContent?.includes('Heritage Protection Overlay Zone gazetted'),
        'Expected AI impact summary'
      );
      assert.ok(h.doc.body.textContent?.includes('Webhook sent'), 'Expected webhook sent indicator');

      // 2. Open New Watchlist form, enable webhook, and verify HTTP/private URL rejection
      await h.click(h.findButtonByText('New Watchlist'));
      await h.setInputValue(h.doc.querySelector('#watchlist-name') as HTMLInputElement, 'Webhook Watchlist');
      await h.click(h.doc.querySelector('#watchlist-webhook-enabled'));

      const urlInput = h.doc.querySelector('#watchlist-webhook-url') as HTMLInputElement;
      assert.ok(urlInput, 'Expected webhook URL input when enabled');

      await h.setInputValue(urlInput, 'http://127.0.0.1/hook');
      await h.click(h.findButtonByText('Save Watchlist'));
      assert.equal(created.length, 0, 'Expected invalid HTTP/loopback webhook URL to be rejected');
      assert.ok(
        h.doc.body.textContent?.includes('Webhook URL must use HTTPS'),
        'Expected inline HTTPS validation error'
      );

      // 3. Enter valid HTTPS Slack webhook URL, choose JSON format & HIGH risk threshold, and save
      await h.setInputValue(urlInput, 'https://alerts.example.org/capewise-hook');
      await h.setInputValue(h.doc.querySelector('#watchlist-webhook-format') as HTMLSelectElement, 'json');
      await h.setInputValue(h.doc.querySelector('#watchlist-webhook-min-risk') as HTMLSelectElement, 'HIGH');
      await h.click(h.findButtonByText('Save Watchlist'));

      assert.equal(created.length, 1);
      assert.deepEqual(created[0].options?.webhookConfig, {
        enabled: true,
        url: 'https://alerts.example.org/capewise-hook',
        format: 'json',
        minRiskTier: 'HIGH',
      });

      // 4. Click Investigate with AI on the triaged alert
      const investigateBtn = (Array.from(h.doc.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => b.textContent?.includes('Investigate with AI')
      ) ?? null;
      assert.ok(investigateBtn, 'Expected Investigate with AI button');
      await h.click(investigateBtn);

      assert.deepEqual(markedRead, ['log-triaged-1']);
      const navState = capturedMapState as {
        mapHandoff?: { mode?: string; erfNumber?: string };
        agentQuery?: string;
      };
      assert.equal(navState?.mapHandoff?.mode, 'lookup_erf');
      assert.equal(navState?.mapHandoff?.erfNumber, '7742');
      assert.equal(
        navState?.agentQuery,
        'Review HPOZ heritage constraints and NHRA triggers for ERF 7742 in Camps Bay.'
      );
    });
  });
});
