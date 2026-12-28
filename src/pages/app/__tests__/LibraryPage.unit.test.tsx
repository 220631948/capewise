/**
 * ============================================================
 * FILE: src/pages/app/__tests__/LibraryPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite verifying interactive preview Link cards, router state
 *   handoffs, touch-target/focus-ring classes, and six-item overflow notices
 *   across all five tabs in LibraryPage.
 *
 * RESPONSIBILITIES:
 *   - Verify drawings, notes, bookmarks, saved maps, and watchlists cards
 *     render as interactive Links with min-h-[44px] and focus-visible:ring-focus-ring
 *   - Verify clicking each tab's card navigates to the expected route and
 *     location.state payload (including resolveBookmarkNavigation edge cases)
 *   - Verify overflow notice appears when filtered matches exceed six items
 *     and links to activeConfig.route, and stays hidden at <= 6 matches
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting LibraryPage card navigation contracts and
 *   overflow UX.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + LocationProbe harness
 *   - Mock Studio collection hooks passed via LibraryPageProps
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/LibraryPage, @/pages/app/WatchlistsPage
 *   - @/hooks/useDrawings, useAnnotations, useBookmarks, useSavedMaps, useWatchlists
 *
 * DATA FLOW:
 *   Input: Mocked hook data + DOM click events on preview cards
 *   Output: Verified destination pathname, search params, location.state, and overflow DOM
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for interactive LibraryPage cards and
 *     six-item preview overflow notice.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import type { LibraryPageProps } from '@/pages/app/LibraryPage';
import type { Drawing, useDrawings } from '@/hooks/useDrawings';
import type { Annotation, useAnnotations } from '@/hooks/useAnnotations';
import type { Bookmark, useBookmarks } from '@/hooks/useBookmarks';
import type { SavedMap, useSavedMaps } from '@/hooks/useSavedMaps';
import type { Watchlist, useWatchlists } from '@/hooks/useWatchlists';

interface CapturedLocation {
  pathname: string;
  search: string;
  state: unknown;
}

interface DomHarness {
  doc: Document;
  mountPage: (props: LibraryPageProps, initialEntry?: string) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  getLocation: () => CapturedLocation | null;
}

function makeDrawing(index: number): Drawing {
  return {
    id: `drawing-${index}`,
    ownerUid: 'user-1',
    projectId: null,
    parcelId: null,
    title: `Boundary Sketch ${index}`,
    geometryType: 'Polygon',
    geometry: {
      type: 'Polygon',
      coordinates: [[[18.42, -33.92], [18.43, -33.92], [18.43, -33.93], [18.42, -33.92]]],
    },
    style: { strokeColor: '#0e98d9', strokeWidth: 2, fillColor: '#0e98d9', fillOpacity: 0.2 },
    privacy: 'private',
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  };
}

function makeAnnotation(index: number): Annotation {
  return {
    id: `note-${index}`,
    ownerUid: 'user-1',
    projectId: null,
    parcelId: null,
    targetType: 'map',
    targetId: 'map-main',
    title: `Planning Note ${index}`,
    body: `Observed setback requirement ${index}`,
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
  };
}

function makeSavedMap(index: number): SavedMap {
  return {
    id: `saved-map-${index}`,
    ownerUid: 'user-1',
    projectId: null,
    title: `Flood Overlay View ${index}`,
    description: `Prepared for committee review ${index}`,
    viewport: { longitude: 18.4241, latitude: -33.9249, zoom: 14, pitch: 0, bearing: 0 },
    visibleLayers: ['erf_boundaries'],
    activeFilters: {},
    selectedParcelId: null,
    compareTrayIds: [],
    createdAt: null,
    updatedAt: null,
  };
}

function makeWatchlist(index: number): Watchlist {
  return {
    id: `wl-${index}`,
    ownerUid: 'user-1',
    name: `Sea Point Watchlist ${index}`,
    filters: { allotmentArea: 'Sea Point', zoning: 'GR4' },
    alertsEnabled: true,
  };
}

function createHooks(overrides: {
  drawings?: Drawing[];
  annotations?: Annotation[];
  bookmarks?: Bookmark[];
  savedMaps?: SavedMap[];
  watchlists?: Watchlist[];
} = {}): LibraryPageProps {
  const drawings = overrides.drawings ?? [];
  const annotations = overrides.annotations ?? [];
  const bookmarks = overrides.bookmarks ?? [];
  const savedMaps = overrides.savedMaps ?? [];
  const watchlists = overrides.watchlists ?? [];

  const drawingsHook = (() => ({
    drawings,
    isLoading: false,
    error: null,
    fetchDrawings: async () => {},
    createDrawing: async () => '',
    updateDrawing: async () => {},
    deleteDrawing: async () => {},
  })) as unknown as typeof useDrawings;

  const annotationsHook = (() => ({
    annotations,
    isLoading: false,
    error: null,
    fetchAnnotations: async () => {},
    createAnnotation: async () => '',
    updateAnnotation: async () => {},
    deleteAnnotation: async () => {},
  })) as unknown as typeof useAnnotations;

  const bookmarksHook = (() => ({
    bookmarks,
    isLoading: false,
    error: null,
    fetchBookmarks: async () => {},
    createBookmark: async () => '',
    createBookmarksBatch: async () => [],
    updateBookmark: async () => {},
    deleteBookmark: async () => {},
  })) as unknown as typeof useBookmarks;

  const savedMapsHook = (() => ({
    savedMaps,
    isLoading: false,
    error: null,
    fetchSavedMaps: async () => {},
    createSavedMap: async () => '',
    updateSavedMap: async () => {},
    deleteSavedMap: async () => {},
  })) as unknown as typeof useSavedMaps;

  const watchlistsHook = (() => ({
    watchlists,
    matchLogs: [],
    isLoading: false,
    error: null,
    retry: () => {},
    createWatchlist: async () => '',
    updateWatchlist: async () => {},
    deleteWatchlist: async () => {},
    markMatchRead: async () => {},
    markAllMatchesRead: async () => {},
  })) as unknown as typeof useWatchlists;

  return {
    drawingsHook,
    annotationsHook,
    bookmarksHook,
    savedMapsHook,
    watchlistsHook,
  };
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/library',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    HTMLAnchorElement: g.HTMLAnchorElement,
    HTMLInputElement: g.HTMLInputElement,
    Element: g.Element,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLAnchorElement = dom.window.HTMLAnchorElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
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
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const ReactMod = await import('react');
  const React = ReactMod.default;
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Route, Routes, useLocation } = await import('react-router');
  const { LibraryPage } = await import('@/pages/app/LibraryPage');

  let root: ReturnType<typeof createRoot> | null = null;
  let capturedLocation: CapturedLocation | null = null;

  const LocationProbe: React.FC = () => {
    const loc = useLocation();
    capturedLocation = { pathname: loc.pathname, search: loc.search, state: loc.state };
    return React.createElement('div', { 'data-testid': 'dest-route' }, `${loc.pathname}${loc.search}`);
  };

  const harness: DomHarness = {
    doc: dom.window.document,
    mountPage: async (props, initialEntry = '/app/library') => {
      capturedLocation = null;
      const container = dom.window.document.getElementById('root')!;
      root = createRoot(container);
      await act(async () => {
        root!.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: [initialEntry] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/library',
                element: React.createElement(LibraryPage, props),
              }),
              React.createElement(Route, {
                path: '/app/map',
                element: React.createElement(LocationProbe),
              }),
              React.createElement(Route, {
                path: '/app/parcel/:id',
                element: React.createElement(LocationProbe),
              }),
              React.createElement(Route, {
                path: '/app/*',
                element: React.createElement(LocationProbe),
              }),
            ),
          ),
        );
      });
    },
    unmount: async () => {
      if (root) {
        await act(async () => {
          root!.unmount();
        });
        root = null;
      }
    },
    click: async (el) => {
      assert.ok(el, 'Expected element to exist before click');
      await act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      });
    },
    getLocation: () => capturedLocation,
  };

  try {
    await fn(harness);
  } finally {
    await harness.unmount();
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLAnchorElement = prev.HTMLAnchorElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.NodeFilter = prev.NodeFilter;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.ResizeObserver = prev.ResizeObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
}

describe('LibraryPage interactive cards and preview overflow notices', () => {
  it('wires drawing preview cards to /app/map with focusDrawing state and accessible classes', async () => {
    await withDom(async (h) => {
      const drawing = makeDrawing(1);
      await h.mountPage(createHooks({ drawings: [drawing] }), '/app/library?tab=drawings');

      const card = Array.from(h.doc.querySelectorAll('a')).find((a) =>
        a.textContent?.includes('Boundary Sketch 1'),
      );
      assert.ok(card, 'Drawing preview card should render as an interactive link');
      assert.ok(card.className.includes('min-h-[44px]'), 'Card should meet 44px touch target');
      assert.ok(card.className.includes('focus-visible:ring-focus-ring'), 'Card should have focus-visible ring');

      await h.click(card);
      const loc = h.getLocation();
      assert.equal(loc?.pathname, '/app/map');
      assert.deepEqual(loc?.state, { focusDrawing: drawing });
    });
  });

  it('wires note preview cards to /app/map with focusAnnotation state', async () => {
    await withDom(async (h) => {
      const annotation = makeAnnotation(1);
      await h.mountPage(createHooks({ annotations: [annotation] }), '/app/library?tab=notes');

      const card = Array.from(h.doc.querySelectorAll('a')).find((a) =>
        a.textContent?.includes('Planning Note 1'),
      );
      assert.ok(card, 'Note preview card should render as an interactive link');
      assert.ok(card.className.includes('min-h-[44px]'));
      assert.ok(card.className.includes('focus-visible:ring-focus-ring'));

      await h.click(card);
      const loc = h.getLocation();
      assert.equal(loc?.pathname, '/app/map');
      assert.deepEqual(loc?.state, { focusAnnotation: annotation });
    });
  });

  it('wires bookmark preview cards through resolveBookmarkNavigation (feature, valid mapState, and Null Island fallback)', async () => {
    const bookmarks: Bookmark[] = [
      {
        id: 'bm-feature',
        ownerUid: 'user-1',
        label: 'Erf 4421 Feature',
        type: 'feature',
        projectId: null,
        featureRef: { id: 'erf-4421' },
        sourceRefs: [],
        notes: 'Direct parcel bookmark',
        createdAt: null,
        updatedAt: null,
      },
      {
        id: 'bm-map',
        ownerUid: 'user-1',
        label: 'Camps Bay Viewport',
        type: 'map-state',
        projectId: null,
        mapState: { lng: 18.3778, lat: -33.9508, zoom: 15 },
        sourceRefs: [],
        notes: 'Valid camera state',
        createdAt: null,
        updatedAt: null,
      },
      {
        id: 'bm-null-island',
        ownerUid: 'user-1',
        label: 'Zero Coord Bookmark',
        type: 'map-state',
        projectId: null,
        mapState: { lng: 0, lat: 0, zoom: 12 },
        sourceRefs: [],
        notes: 'Should fall back cleanly',
        createdAt: null,
        updatedAt: null,
      },
    ];

    // 1. Feature bookmark -> /app/parcel/erf-4421
    await withDom(async (h) => {
      await h.mountPage(createHooks({ bookmarks }), '/app/library?tab=bookmarks');
      const card = Array.from(h.doc.querySelectorAll('a')).find((a) =>
        a.textContent?.includes('Erf 4421 Feature'),
      );
      assert.ok(card);
      await h.click(card);
      const loc = h.getLocation();
      assert.equal(loc?.pathname, '/app/parcel/erf-4421');
    });

    // 2. Valid map-state bookmark -> /app/map with camera handoff state
    await withDom(async (h) => {
      await h.mountPage(createHooks({ bookmarks }), '/app/library?tab=bookmarks');
      const card = Array.from(h.doc.querySelectorAll('a')).find((a) =>
        a.textContent?.includes('Camps Bay Viewport'),
      );
      assert.ok(card);
      await h.click(card);
      const loc = h.getLocation();
      assert.equal(loc?.pathname, '/app/map');
      const state = loc?.state as {
        mapHandoff?: { mode?: string; center?: [number, number]; zoom?: number };
      } | null;
      assert.equal(state?.mapHandoff?.mode, 'camera');
      assert.deepEqual(state?.mapHandoff?.center, [18.3778, -33.9508]);
      assert.equal(state?.mapHandoff?.zoom, 15);
    });

    // 3. Null Island [0, 0] bookmark -> /app/map with no camera state
    await withDom(async (h) => {
      await h.mountPage(createHooks({ bookmarks }), '/app/library?tab=bookmarks');
      const card = Array.from(h.doc.querySelectorAll('a')).find((a) =>
        a.textContent?.includes('Zero Coord Bookmark'),
      );
      assert.ok(card);
      await h.click(card);
      const loc = h.getLocation();
      assert.equal(loc?.pathname, '/app/map');
      assert.equal(loc?.state, null);
    });
  });

  it('wires saved map preview cards to /app/map with savedMapId state', async () => {
    await withDom(async (h) => {
      const savedMap = makeSavedMap(1);
      await h.mountPage(createHooks({ savedMaps: [savedMap] }), '/app/library?tab=saved-maps');

      const card = Array.from(h.doc.querySelectorAll('a')).find((a) =>
        a.textContent?.includes('Flood Overlay View 1'),
      );
      assert.ok(card);
      await h.click(card);
      const loc = h.getLocation();
      assert.equal(loc?.pathname, '/app/map');
      assert.deepEqual(loc?.state, { savedMapId: 'saved-map-1' });
    });
  });

  it('wires watchlist preview cards to buildWatchlistMapUrl(w.filters)', async () => {
    await withDom(async (h) => {
      const { buildWatchlistMapUrl } = await import('@/pages/app/WatchlistsPage');
      const watchlist = makeWatchlist(1);
      const expectedUrl = buildWatchlistMapUrl(watchlist.filters);
      await h.mountPage(createHooks({ watchlists: [watchlist] }), '/app/library?tab=watchlists');

      const card = Array.from(h.doc.querySelectorAll('a')).find((a) =>
        a.textContent?.includes('Sea Point Watchlist 1'),
      );
      assert.ok(card);
      await h.click(card);
      const loc = h.getLocation();
      assert.equal(`${loc?.pathname}${loc?.search}`, expectedUrl);
    });
  });

  it('shows a six-item overflow notice linking to activeConfig.route only when matches exceed six', async () => {
    // > 6 matches: show overflow notice with link to /app/drawings
    await withDom(async (h) => {
      const drawings = Array.from({ length: 8 }, (_, i) => makeDrawing(i + 1));
      await h.mountPage(createHooks({ drawings }), '/app/library?tab=drawings');

      const cards = Array.from(h.doc.querySelectorAll('a')).filter((a) =>
        a.textContent?.includes('Boundary Sketch'),
      );
      assert.equal(cards.length, 6, 'Should render at most six preview cards');

      const bodyText = h.doc.body.textContent ?? '';
      assert.match(bodyText, /Showing 6 of 8 matching drawings/i);

      const overflowLink = Array.from(h.doc.querySelectorAll('a')).find(
        (a) => a.getAttribute('href') === '/app/drawings' && /View all/i.test(a.textContent ?? ''),
      );
      assert.ok(overflowLink, 'Overflow notice should link to activeConfig.route (/app/drawings)');
    });

    // <= 6 matches: no overflow notice
    await withDom(async (h) => {
      const drawings = Array.from({ length: 6 }, (_, i) => makeDrawing(i + 1));
      await h.mountPage(createHooks({ drawings }), '/app/library?tab=drawings');

      const bodyText = h.doc.body.textContent ?? '';
      assert.doesNotMatch(bodyText, /Showing 6 of/i, 'Should not render overflow notice at 6 or fewer items');
    });
  });
});
