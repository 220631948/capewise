/**
 * ============================================================
 * FILE: src/components/map/__tests__/FilterPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for FilterPanel watchlist saving and useMapFilters URL sync:
 *   verifies multi-location municipalities, multi-propertyTypes, allotmentAreas,
 *   zonings, price bounds, and alertsEnabled: true are persisted cleanly.
 *
 * RESPONSIBILITIES:
 *   - Verify FilterPanel saves all selected locations into `municipalities`
 *   - Verify FilterPanel saves all selected propertyTypes into `propertyTypes` (never `zoning`)
 *   - Verify FilterPanel saves `allotmentAreas` and `zonings` alongside legacy fields
 *   - Verify FilterPanel passes `alertsEnabled: true` to `createWatchlist`
 *   - Verify useMapFilters reads/writes `allotmentArea` and `zoning` URL params and activeCount
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting map filter -> watchlist alert synchronization.
 *
 * KEY ELEMENTS:
 *   - FilterPanel, useMapFilters, WatchlistFilters
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *
 * DATA FLOW:
 *   Input: URL search params & simulated FilterPanel modal submission
 *   Output: Verified createWatchlist payload and URL query state
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added regression tests for default watchlistsHook/mapFiltersHook
 *     production render path, zoning category chip + areaMin/areaMax watchlist
 *     serialization, deduplication, invalid URL param sanitization, and
 *     buildWatchlistMapUrl round-trip.
 *   - 2026-12-24: Initial unit test suite for FilterPanel save sync and useMapFilters URL params.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { WatchlistFilters, useWatchlists } from '@/hooks/useWatchlists';

async function withDom(fn: (doc: Document, win: JSDOM['window']) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLFormElement: g.HTMLFormElement,
    NodeFilter: g.NodeFilter,
    SVGElement: g.SVGElement,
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
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.NodeFilter = dom.window.NodeFilter;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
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

  try {
    await fn(dom.window.document, dom.window);
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.NodeFilter = prev.NodeFilter;
    g.SVGElement = prev.SVGElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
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

describe('FilterPanel watchlist saving and useMapFilters URL sync', () => {
  it('saves multi-location, multi-propertyType, allotmentArea, zoning, and price filters with alertsEnabled: true', async () => {
    await withDom(async (doc, win) => {
      const ReactMod = await import('react');
      const { act } = ReactMod;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { FilterPanel } = await import('@/components/map/FilterPanel');
      const { mapFilterStore } = await import('@/store/mapFilterStore');
      mapFilterStore.clearFilters();

      const savedCalls: Array<{
        name: string;
        filters: WatchlistFilters;
        alertsEnabled?: boolean;
      }> = [];

      const mockWatchlistsHook: typeof useWatchlists = () => ({
        watchlists: [],
        matchLogs: [],
        isLoading: false,
        error: null,
        retry: () => {},
        createWatchlist: async (name, filters, alertsEnabled) => {
          savedCalls.push({ name, filters, alertsEnabled });
          return 'wl-saved-1';
        },
        updateWatchlist: async () => {},
        deleteWatchlist: async () => {},
        markMatchLogRead: async () => {},
      });

      const container = doc.getElementById('app')!;
      const root = createRoot(container);

      const initialUrl =
        '/app/map?location=City+of+Cape+Town&location=Stellenbosch&type=Erf&type=Farm&allotmentArea=CAMPS+BAY&allotmentArea=SEA+POINT&zoning=SR1&zoning=GR4&priceMin=3000000&priceMax=12000000';

      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: [initialUrl] },
            ReactMod.createElement(FilterPanel, {
              watchlistsHook: mockWatchlistsHook,
            })
          )
        );
      });

      // Active count badge should reflect all 10 filter params
      assert.ok(doc.body.textContent?.includes('(10)'), 'Expected activeCount badge to include allotmentArea and zoning params');
      assert.ok(doc.body.textContent?.includes('CAMPS BAY'), 'Expected active allotmentArea chip');
      assert.ok(doc.body.textContent?.includes('SR1'), 'Expected active zoning chip');

      const saveTrigger = Array.from(doc.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Save Search as Watchlist')
      );
      assert.ok(saveTrigger, 'Expected Save Search as Watchlist button');

      await act(async () => {
        saveTrigger.click();
      });

      const nameInput = doc.querySelector('form input[type="text"]') as HTMLInputElement;
      assert.ok(nameInput, 'Expected watchlist name input in modal');
      const nativeSetter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        nativeSetter.call(nameInput, 'Western Cape Multi-Search');
        nameInput.dispatchEvent(new win.Event('input', { bubbles: true }));
      });

      const form = nameInput.closest('form')!;
      await act(async () => {
        form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      });

      assert.equal(savedCalls.length, 1);
      assert.equal(savedCalls[0].name, 'Western Cape Multi-Search');
      assert.equal(savedCalls[0].alertsEnabled, true, 'FilterPanel must pass alertsEnabled: true');
      assert.deepEqual(savedCalls[0].filters, {
        municipalities: ['City of Cape Town', 'Stellenbosch'],
        propertyTypes: ['Erf', 'Farm'],
        allotmentAreas: ['CAMPS BAY', 'SEA POINT'],
        allotmentArea: 'CAMPS BAY',
        zonings: ['SR1', 'GR4'],
        zoning: 'SR1',
        minPrice: 3000000,
        maxPrice: 12000000,
      });

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('does not write parcel types into zoning when only municipality and parcel type filters are active', async () => {
    await withDom(async (doc, win) => {
      const ReactMod = await import('react');
      const { act } = ReactMod;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { FilterPanel } = await import('@/components/map/FilterPanel');
      const { mapFilterStore } = await import('@/store/mapFilterStore');
      mapFilterStore.clearFilters();

      const savedCalls: Array<{
        name: string;
        filters: WatchlistFilters;
        alertsEnabled?: boolean;
      }> = [];

      const mockWatchlistsHook: typeof useWatchlists = () => ({
        watchlists: [],
        matchLogs: [],
        isLoading: false,
        error: null,
        retry: () => {},
        createWatchlist: async (name, filters, alertsEnabled) => {
          savedCalls.push({ name, filters, alertsEnabled });
          return 'wl-saved-2';
        },
        updateWatchlist: async () => {},
        deleteWatchlist: async () => {},
        markMatchLogRead: async () => {},
      });

      const container = doc.getElementById('app')!;
      const root = createRoot(container);

      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map?location=City+of+Cape+Town&location=George&type=Farm'] },
            ReactMod.createElement(FilterPanel, {
              watchlistsHook: mockWatchlistsHook,
            })
          )
        );
      });

      const saveTrigger = Array.from(doc.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Save Search as Watchlist')
      );
      await act(async () => {
        saveTrigger!.click();
      });

      const nameInput = doc.querySelector('form input[type="text"]') as HTMLInputElement;
      const nativeSetter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        nativeSetter.call(nameInput, 'Cape Farms');
        nameInput.dispatchEvent(new win.Event('input', { bubbles: true }));
      });

      await act(async () => {
        nameInput.closest('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      });

      assert.equal(savedCalls.length, 1);
      assert.equal(savedCalls[0].alertsEnabled, true);
      assert.deepEqual(savedCalls[0].filters, {
        municipalities: ['City of Cape Town', 'George'],
        propertyTypes: ['Farm'],
      });
      assert.equal('zoning' in savedCalls[0].filters, false, 'Parcel types must never be written into zoning');
      assert.equal('allotmentArea' in savedCalls[0].filters, false, 'Municipalities must never be written into allotmentArea');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('renders without crashing when watchlistsHook and mapFiltersHook props are omitted (production default path)', async () => {
    await withDom(async (doc) => {
      const ReactMod = await import('react');
      const { act } = ReactMod;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { FilterPanel } = await import('@/components/map/FilterPanel');
      const { mapFilterStore } = await import('@/store/mapFilterStore');
      mapFilterStore.clearFilters();

      const container = doc.getElementById('app')!;
      const root = createRoot(container);

      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map'] },
            ReactMod.createElement(FilterPanel, {
              onClose: () => {},
              onZoomToFit: () => {},
            })
          )
        );
      });

      assert.ok(doc.body.textContent?.includes('Filters'), 'Expected Filters header to render');
      assert.ok(doc.body.textContent?.includes('Zoning Categories'), 'Expected Zoning Categories section');
      assert.ok(doc.body.textContent?.includes('Site Area (m²)'), 'Expected Site Area section');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('saves selected zoning category chips and areaMin/areaMax bounds and round-trips via URL and buildWatchlistMapUrl', async () => {
    await withDom(async (doc, win) => {
      const ReactMod = await import('react');
      const { act } = ReactMod;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter, useLocation } = await import('react-router');
      const { FilterPanel } = await import('@/components/map/FilterPanel');
      const { mapFilterStore } = await import('@/store/mapFilterStore');
      const {
        applyFiltersToSearchParams,
        clearFilterSearchParams,
        parseFiltersFromSearchParams,
      } = await import('@/hooks/useMapFilters');
      const { buildWatchlistMapUrl } = await import('@/pages/app/WatchlistsPage');
      mapFilterStore.clearFilters();

      const savedCalls: Array<{
        name: string;
        filters: WatchlistFilters;
        alertsEnabled?: boolean;
      }> = [];

      const mockWatchlistsHook: typeof useWatchlists = () => ({
        watchlists: [],
        matchLogs: [],
        isLoading: false,
        error: null,
        retry: () => {},
        createWatchlist: async (name, filters, alertsEnabled) => {
          savedCalls.push({ name, filters, alertsEnabled });
          return 'wl-saved-3';
        },
        updateWatchlist: async () => {},
        deleteWatchlist: async () => {},
        markMatchLogRead: async () => {},
      });

      let latestSearch = '';
      const LocationSpy: React.FC = () => {
        const loc = useLocation();
        latestSearch = loc.search;
        return null;
      };

      const container = doc.getElementById('app')!;
      const root = createRoot(container);

      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map?zoning=SR1&zoning=Commercial'] },
            ReactMod.createElement(LocationSpy),
            ReactMod.createElement(FilterPanel, {
              watchlistsHook: mockWatchlistsHook,
            })
          )
        );
      });

      // Click 'Industrial' zoning category chip (in addition to hydrated SR1 + Commercial)
      const industrialBtn = Array.from(doc.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Industrial'
      );
      assert.ok(industrialBtn, 'Expected Industrial zoning category button');
      await act(async () => {
        industrialBtn.click();
      });

      // Set areaMin and areaMax inputs
      const areaMinInput = doc.getElementById('filter-area-min') as HTMLInputElement;
      const areaMaxInput = doc.getElementById('filter-area-max') as HTMLInputElement;
      assert.ok(areaMinInput && areaMaxInput, 'Expected areaMin and areaMax inputs');
      const nativeSetter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
      await act(async () => {
        nativeSetter.call(areaMinInput, '750');
        areaMinInput.dispatchEvent(new win.Event('input', { bubbles: true }));
      });
      await act(async () => {
        nativeSetter.call(areaMaxInput, '12500');
        areaMaxInput.dispatchEvent(new win.Event('input', { bubbles: true }));
      });

      // Verify URL search params contain deduplicated zonings and area bounds
      const liveParams = new URLSearchParams(latestSearch);
      assert.deepEqual(liveParams.getAll('zoning'), ['SR1', 'Commercial', 'Industrial']);
      assert.equal(liveParams.get('areaMin'), '750');
      assert.equal(liveParams.get('areaMax'), '12500');

      // Save as Watchlist
      const saveTrigger = Array.from(doc.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Save Search as Watchlist')
      );
      assert.ok(saveTrigger, 'Expected Save Search as Watchlist button');
      await act(async () => {
        saveTrigger.click();
      });

      const nameInput = doc.querySelector('form input[type="text"]') as HTMLInputElement;
      assert.ok(nameInput, 'Expected watchlist name input in modal');
      await act(async () => {
        nativeSetter.call(nameInput, 'Commercial & Industrial Sites');
        nameInput.dispatchEvent(new win.Event('input', { bubbles: true }));
      });
      await act(async () => {
        nameInput.closest('form')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      });

      assert.equal(savedCalls.length, 1);
      assert.deepEqual(savedCalls[0].filters, {
        zonings: ['SR1', 'Commercial', 'Industrial'],
        zoning: 'SR1',
        areaMin: 750,
        areaMax: 12500,
      });

      // Round-trip through buildWatchlistMapUrl -> parseFiltersFromSearchParams
      const mapUrl = buildWatchlistMapUrl(savedCalls[0].filters);
      const parsedFromUrl = parseFiltersFromSearchParams(new URLSearchParams(mapUrl.split('?')[1] ?? ''));
      assert.deepEqual(parsedFromUrl.zoning, ['SR1', 'Commercial', 'Industrial']);
      assert.deepEqual(parsedFromUrl.zonings, ['SR1', 'Commercial', 'Industrial']);
      assert.equal(parsedFromUrl.areaMin, 750);
      assert.equal(parsedFromUrl.areaMax, 12500);

      // Invalid/negative/NaN area bounds parse as null
      const invalidParsed = parseFiltersFromSearchParams(
        new URLSearchParams('areaMin=-50&areaMax=NaN&priceMin=&priceMax=Infinity')
      );
      assert.equal(invalidParsed.areaMin, null);
      assert.equal(invalidParsed.areaMax, null);
      assert.equal(invalidParsed.priceMin, null);
      assert.equal(invalidParsed.priceMax, null);

      // Deduplication across overlapping zoning and zonings + clearing areaMin/areaMax
      const dedupedParams = applyFiltersToSearchParams(new URLSearchParams('erf=99'), {
        zonings: ['SR1', 'Commercial'],
        zoning: ['Commercial', 'Industrial'],
        areaMin: 500,
        areaMax: 2500,
      });
      assert.deepEqual(dedupedParams.getAll('zoning'), ['SR1', 'Commercial', 'Industrial']);
      assert.equal(dedupedParams.get('areaMin'), '500');
      assert.equal(dedupedParams.get('areaMax'), '2500');

      const clearedParams = clearFilterSearchParams(dedupedParams);
      assert.equal(clearedParams.get('erf'), '99');
      assert.equal(clearedParams.get('zoning'), null);
      assert.equal(clearedParams.get('areaMin'), null);
      assert.equal(clearedParams.get('areaMax'), null);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('keeps Apply button accessible name, aria-busy, and hidden spinner while AI natural language query is loading', async () => {
    await withDom(async (doc, win) => {
      const ReactMod = await import('react');
      const { act } = ReactMod;
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { FilterPanel } = await import('@/components/map/FilterPanel');
      const { geminiService } = await import('@/services/geminiService');
      const { mapFilterStore } = await import('@/store/mapFilterStore');
      mapFilterStore.clearFilters();

      let resolveParse!: (value: null) => void;
      const originalParse = geminiService.parseSpatialQuery.bind(geminiService);
      geminiService.parseSpatialQuery = () =>
        new Promise((resolve) => {
          resolveParse = resolve;
        });

      const mockWatchlistsHook: typeof useWatchlists = () => ({
        watchlists: [],
        matchLogs: [],
        isLoading: false,
        error: null,
        retry: () => {},
        createWatchlist: async () => 'wl-1',
        updateWatchlist: async () => {},
        deleteWatchlist: async () => {},
        markMatchLogRead: async () => {},
      });

      const container = doc.getElementById('app')!;
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            ReactMod.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map'] },
              ReactMod.createElement(FilterPanel, {
                watchlistsHook: mockWatchlistsHook,
              })
            )
          );
        });

        const queryInput = container.querySelector(
          'input[aria-label="Natural language filter query"]'
        ) as HTMLInputElement;
        assert.ok(queryInput, 'Expected natural language filter input');

        const applyButton = Array.from(container.querySelectorAll('button')).find(
          (btn) => btn.textContent?.trim() === 'Apply'
        ) as HTMLButtonElement | undefined;
        assert.ok(applyButton, 'Expected Apply button');
        assert.equal(applyButton.getAttribute('aria-busy'), null, 'Idle Apply button must omit aria-busy');

        const nativeSetter = Object.getOwnPropertyDescriptor(
          win.HTMLInputElement.prototype,
          'value'
        )!.set!;
        await act(async () => {
          nativeSetter.call(queryInput, 'commercial in Cape Town');
          queryInput.dispatchEvent(new win.Event('input', { bubbles: true }));
        });

        await act(async () => {
          applyButton.click();
        });

        assert.equal(applyButton.getAttribute('aria-busy'), 'true', 'Loading Apply button must set aria-busy="true"');
        assert.equal(applyButton.disabled, true, 'Loading Apply button must be disabled');
        const spinnerSvg = applyButton.querySelector('svg');
        assert.ok(spinnerSvg, 'Expected spinner SVG while Apply is loading');
        assert.equal(spinnerSvg.getAttribute('aria-hidden'), 'true', 'Spinner icon must have aria-hidden="true"');
        const srLabel = applyButton.querySelector('.sr-only');
        assert.equal(srLabel?.textContent?.trim(), 'Apply');
        assert.equal(applyButton.textContent?.trim(), 'Apply');

        await act(async () => {
          resolveParse(null);
          await Promise.resolve();
        });

        assert.equal(applyButton.getAttribute('aria-busy'), null, 'Settled Apply button must omit aria-busy');
        assert.equal(applyButton.textContent?.trim(), 'Apply');
      } finally {
        geminiService.parseSpatialQuery = originalParse;
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
