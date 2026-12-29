/**
 * ============================================================
 * FILE: src/pages/app/__tests__/CollectionActionAccessibility.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying WCAG 2.2 SC 2.4.4 (Link Purpose in Context),
 *   SC 2.4.6 (Headings and Labels), and SC 2.5.3 (Label in Name) across
 *   all nine collection views using ActionItemContext / Button itemContext.
 *
 * RESPONSIBILITIES:
 *   - Mount SavedMapsPage, BookmarksPage, WatchlistsPage, and AnnotationCard
 *     in JSDOM and verify unique, prefix-preserving accessible names across
 *     repeated links and buttons (including toggled Compare -> Comparing state)
 *   - Verify decorative icons inside updated action controls carry aria-hidden="true"
 *   - Verify all nine collection views wire item-specific context on every
 *     targeted repeated action control
 *
 * ARCHITECTURE ROLE:
 *   Automated accessibility regression suite for collection action controls.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 harness for SavedMapsPage, BookmarksPage, WatchlistsPage, AnnotationCard
 *   - Accessible name / visible label SC 2.5.3 assertions
 *   - Static contract assertions for ProjectDetailPage, TenantRolesPage,
 *     TenantUsersPage, TenantsPage, and DealsPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client, react-router
 *
 * DATA FLOW:
 *   Input: Mock collection hooks / props + component source files
 *   Output: Verified accessible names, uniqueness, and SC 2.5.3 compliance
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created accessibility unit tests for all nine collection views.
 *   - 2026-12-29: Updated TenantUsersPage action label assertion from `Login As` to `View As` for scoped read-only View-As sessions.
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

function readSource(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function computeAccessibleName(el: Element): string {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim()) {
    return normalizeText(ariaLabel);
  }
  const clone = el.cloneNode(true) as Element;
  for (const hidden of clone.querySelectorAll('[aria-hidden="true"]')) {
    hidden.remove();
  }
  return normalizeText(clone.textContent ?? '');
}

function computeVisibleLabel(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  for (const hidden of clone.querySelectorAll('.sr-only, [aria-hidden="true"]')) {
    hidden.remove();
  }
  return normalizeText(clone.textContent ?? '');
}

function assertIconsHidden(el: Element, context: string): void {
  const svgs = Array.from(el.querySelectorAll('svg'));
  for (const svg of svgs) {
    assert.equal(
      svg.getAttribute('aria-hidden'),
      'true',
      `${context}: decorative <svg> inside "${computeAccessibleName(el)}" must have aria-hidden="true"`,
    );
  }
}

function assertSc253Prefix(el: Element, context: string): void {
  const visible = computeVisibleLabel(el);
  const accName = computeAccessibleName(el);
  assert.ok(accName.length > 0, `${context}: control must have a non-empty accessible name`);
  if (visible.length > 0) {
    assert.ok(
      accName.startsWith(visible),
      `${context}: WCAG 2.2 SC 2.5.3 violation — accessible name "${accName}" must start with visible label "${visible}"`,
    );
  }
}

async function withDom(url: string, fn: (doc: Document) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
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
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  try {
    await fn(dom.window.document);
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.NodeFilter = prev.NodeFilter;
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

describe('Collection action accessibility (WCAG 2.2 SC 2.4.4, 2.4.6, 2.5.3)', () => {
  it('SavedMapsPage exposes unique, prefix-preserving names for View Project, Compare/Comparing, and Open Map', async () => {
    await withDom('http://localhost/app/maps', async (doc) => {
      const React = await import('react');
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { CompareProvider } = await import('@/contexts/CompareContext');
      const { ConnectionHealthProvider } = await import('@/contexts/ConnectionHealthContext');
      const { DestructiveActionProvider } = await import('@/contexts/DestructiveActionContext');
      const { SavedMapsPage } = await import('../SavedMapsPage');

      const mockHook = () => ({
        savedMaps: [
          {
            id: 'map-1',
            title: 'Cape Flats Study',
            description: 'Zoning analysis',
            projectId: 'proj-1',
            viewport: { lng: 18.5, lat: -34.0, zoom: 12 },
            visibleLayers: ['zoning'],
          },
          {
            id: 'map-2',
            title: 'Waterfront Precinct',
            description: 'Bulk density view',
            projectId: 'proj-2',
            viewport: { lng: 18.42, lat: -33.9, zoom: 14 },
            visibleLayers: ['zoning', 'heritage'],
          },
        ],
        isLoading: false,
        error: null,
        fetchSavedMaps: async () => {},
        deleteSavedMap: async () => {},
      });

      const container = doc.getElementById('app')!;
      const root = createRoot(container);
      await React.act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/maps'] },
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                null,
                React.createElement(
                  DestructiveActionProvider,
                  null,
                  React.createElement(SavedMapsPage, {
                    savedMapsHook: mockHook as unknown as typeof import('@/hooks/useSavedMaps').useSavedMaps,
                  }),
                ),
              ),
            ),
          ),
        );
      });

      const links = Array.from(container.querySelectorAll('a'));
      const buttons = Array.from(container.querySelectorAll('button'));

      const linkNames = links.map(computeAccessibleName);
      assert.ok(linkNames.includes('View Project: Cape Flats Study'));
      assert.ok(linkNames.includes('View Project: Waterfront Precinct'));
      assert.ok(linkNames.includes('Open Map: Cape Flats Study'));
      assert.ok(linkNames.includes('Open Map: Waterfront Precinct'));
      assert.equal(new Set(linkNames).size, linkNames.length, 'SavedMapsPage links must have zero duplicate names');

      const compareButtons = buttons.filter((b) => computeVisibleLabel(b) === 'Compare');
      assert.equal(compareButtons.length, 2);
      assert.deepEqual(
        compareButtons.map(computeAccessibleName),
        ['Compare: Cape Flats Study', 'Compare: Waterfront Precinct'],
      );

      for (const ctrl of [...links, ...compareButtons]) {
        assertSc253Prefix(ctrl, 'SavedMapsPage');
        assertIconsHidden(ctrl, 'SavedMapsPage');
      }

      // Toggle Compare -> Comparing and verify SC 2.5.3 stays synced
      await React.act(async () => {
        compareButtons[0].dispatchEvent(new doc.defaultView!.MouseEvent('click', { bubbles: true }));
      });

      const toggledBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => computeVisibleLabel(b) === 'Comparing',
      );
      assert.ok(toggledBtn, 'expected Compare button to toggle to Comparing');
      assert.equal(computeAccessibleName(toggledBtn), 'Comparing: Cape Flats Study');
      assertSc253Prefix(toggledBtn, 'SavedMapsPage toggled');

      await React.act(async () => {
        root.unmount();
      });
    });
  });

  it('BookmarksPage exposes unique, prefix-preserving names for View Project, Compare/Comparing, and Open Map', async () => {
    await withDom('http://localhost/app/bookmarks', async (doc) => {
      const React = await import('react');
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { CompareProvider } = await import('@/contexts/CompareContext');
      const { DestructiveActionProvider } = await import('@/contexts/DestructiveActionContext');
      const { BookmarksPage } = await import('../BookmarksPage');

      const mockHook = () => ({
        bookmarks: [
          {
            id: 'bk-1',
            label: 'ERF 101 Sea Point',
            type: 'location',
            projectId: 'proj-1',
            notes: 'Corner lot',
            mapState: { lng: 18.38, lat: -33.92, zoom: 16 },
          },
          {
            id: 'bk-2',
            label: 'ERF 202 Claremont',
            type: 'location',
            projectId: 'proj-2',
            notes: 'Mixed-use site',
            mapState: { lng: 18.46, lat: -33.98, zoom: 16 },
          },
        ],
        isLoading: false,
        error: null,
        fetchBookmarks: async () => {},
        deleteBookmark: async () => {},
      });

      const container = doc.getElementById('app')!;
      const root = createRoot(container);
      await React.act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/bookmarks'] },
            React.createElement(
              CompareProvider,
              null,
              React.createElement(
                DestructiveActionProvider,
                null,
                React.createElement(BookmarksPage, {
                  bookmarksHook: mockHook as unknown as typeof import('@/hooks/useBookmarks').useBookmarks,
                }),
              ),
            ),
          ),
        );
      });

      const links = Array.from(container.querySelectorAll('a'));
      const linkNames = links.map(computeAccessibleName);
      assert.ok(linkNames.includes('View Project: ERF 101 Sea Point'));
      assert.ok(linkNames.includes('View Project: ERF 202 Claremont'));
      assert.ok(linkNames.includes('Open Map: ERF 101 Sea Point'));
      assert.ok(linkNames.includes('Open Map: ERF 202 Claremont'));
      assert.equal(new Set(linkNames).size, linkNames.length, 'BookmarksPage links must have zero duplicate names');

      const compareButtons = Array.from(container.querySelectorAll('button')).filter(
        (b) => computeVisibleLabel(b) === 'Compare',
      );
      assert.deepEqual(
        compareButtons.map(computeAccessibleName),
        ['Compare: ERF 101 Sea Point', 'Compare: ERF 202 Claremont'],
      );

      for (const ctrl of [...links, ...compareButtons]) {
        assertSc253Prefix(ctrl, 'BookmarksPage');
        assertIconsHidden(ctrl, 'BookmarksPage');
      }

      // Toggle Compare -> Comparing
      await React.act(async () => {
        compareButtons[0].dispatchEvent(new doc.defaultView!.MouseEvent('click', { bubbles: true }));
      });
      const toggledBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => computeVisibleLabel(b) === 'Comparing',
      );
      assert.ok(toggledBtn, 'expected Compare button to toggle to Comparing');
      assert.equal(computeAccessibleName(toggledBtn), 'Comparing: ERF 101 Sea Point');
      assertSc253Prefix(toggledBtn, 'BookmarksPage toggled');

      await React.act(async () => {
        root.unmount();
      });
    });
  });

  it('AnnotationCard exposes unique, prefix-preserving names for Edit, View on Map, and Delete', async () => {
    await withDom('http://localhost/app/annotations', async (doc) => {
      const React = await import('react');
      const { createRoot } = await import('react-dom/client');
      const { AnnotationCard } = await import('@/components/annotations/AnnotationCard');

      const annotations = [
        {
          id: 'ann-1',
          title: 'Flood Risk Note',
          body: 'Check 1:100 year floodline',
          targetType: 'parcel',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'ann-2',
          title: 'Heritage Setback',
          body: 'Grade IIIA facade preservation',
          targetType: 'saved-map',
          createdAt: new Date().toISOString(),
        },
      ];

      const container = doc.getElementById('app')!;
      const root = createRoot(container);
      await React.act(async () => {
        root.render(
          React.createElement(
            'div',
            null,
            annotations.map((annotation) =>
              React.createElement(AnnotationCard, {
                key: annotation.id,
                annotation: annotation as unknown as Parameters<typeof AnnotationCard>[0]['annotation'],
                onEdit: () => {},
                onView: () => {},
                onDelete: () => {},
              }),
            ),
          ),
        );
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const names = buttons.map(computeAccessibleName);
      assert.deepEqual(names, [
        'Edit: Flood Risk Note',
        'View on Map: Flood Risk Note',
        'Delete annotation Flood Risk Note',
        'Edit: Heritage Setback',
        'View on Map: Heritage Setback',
        'Delete annotation Heritage Setback',
      ]);
      assert.equal(new Set(names).size, names.length, 'AnnotationCard buttons must have zero duplicate names');

      for (const btn of buttons) {
        assertSc253Prefix(btn, 'AnnotationCard');
        assertIconsHidden(btn, 'AnnotationCard');
      }

      await React.act(async () => {
        root.unmount();
      });
    });
  });

  it('WatchlistsPage match alert View Map buttons expose ERF and allotment area context', async () => {
    await withDom('http://localhost/app/watchlists', async (doc) => {
      const React = await import('react');
      const { createRoot } = await import('react-dom/client');
      const { MemoryRouter } = await import('react-router');
      const { WatchlistsPage } = await import('../WatchlistsPage');

      const mockHook = () => ({
        watchlists: [
          {
            id: 'wl-1',
            ownerUid: 'u1',
            name: 'Camps Bay Luxury',
            filters: { allotmentArea: 'CAMPS BAY', zoning: 'SR1' },
            alertsEnabled: true,
          },
        ],
        matchLogs: [
          {
            id: 'log-1',
            watchlistId: 'wl-1',
            erfNumber: '1042',
            allotmentArea: 'CAMPS BAY',
            matchedAt: '2026-12-20T10:00:00Z',
            read: false,
          },
          {
            id: 'log-2',
            watchlistId: 'wl-1',
            erfNumber: '2088',
            allotmentArea: 'CLAREMONT',
            matchedAt: '2026-12-21T10:00:00Z',
            read: true,
          },
        ],
        isLoading: false,
        error: null,
        fetchWatchlists: async () => {},
        createWatchlist: async () => 'wl-new',
        updateWatchlist: async () => true,
        toggleAlerts: async () => {},
        deleteWatchlist: async () => {},
        markLogAsRead: async () => {},
        unreadCount: 1,
      });

      const container = doc.getElementById('app')!;
      const root = createRoot(container);
      await React.act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/watchlists'] },
            React.createElement(WatchlistsPage, {
              watchlistsHook: mockHook as unknown as typeof import('@/hooks/useWatchlists').useWatchlists,
              suburbFetcher: async () => ['CAMPS BAY', 'CLAREMONT'],
            }),
          ),
        );
      });

      const viewMapButtons = Array.from(container.querySelectorAll('button')).filter(
        (b) => computeVisibleLabel(b) === 'View Map',
      );
      assert.equal(viewMapButtons.length, 2);
      assert.deepEqual(viewMapButtons.map(computeAccessibleName), [
        'View Map: ERF 1042 in CAMPS BAY',
        'View Map: ERF 2088 in CLAREMONT',
      ]);

      for (const btn of viewMapButtons) {
        assertSc253Prefix(btn, 'WatchlistsPage match alert');
        assertIconsHidden(btn, 'WatchlistsPage match alert');
      }

      await React.act(async () => {
        root.unmount();
      });
    });
  });

  it('verifies item-context wiring and aria-hidden icons across ProjectDetailPage, TenantRolesPage, TenantUsersPage, TenantsPage, DealsPage, and BookmarksPage Open Parcel', () => {
    const bookmarksSrc = readSource('src/pages/app/BookmarksPage.tsx');
    assert.match(
      bookmarksSrc,
      /itemContext=\{bookmark\.label\}[\s\S]{0,120}Open Parcel/,
      'BookmarksPage Open Parcel button must carry itemContext={bookmark.label}',
    );

    const projectDetailSrc = readSource('src/pages/app/ProjectDetailPage.tsx');
    assert.match(projectDetailSrc, /itemContext=\{bk\.label\}>(?:<span[^>]*>)?View(?:<\/span>)?<\/Button>/, 'ProjectDetailPage bookmark View button must use bk.label');
    assert.match(projectDetailSrc, /itemContext=\{d\.title\}>(?:<span[^>]*>)?View(?:<\/span>)?<\/Button>/, 'ProjectDetailPage drawing View button must use d.title');
    assert.match(projectDetailSrc, /itemContext=\{note\.title\}>(?:<span[^>]*>)?View(?:<\/span>)?<\/Button>/, 'ProjectDetailPage annotation View button must use note.title');

    const rolesSrc = readSource('src/pages/app/TenantRolesPage.tsx');
    assert.match(rolesSrc, /<span[^>]*>Edit<\/span>\s*<ActionItemContext itemName=\{role\.name\} \/>/, 'TenantRolesPage Edit button must use role.name');
    assert.match(rolesSrc, /<span[^>]*>Delete<\/span>\s*<ActionItemContext itemName=\{role\.name\} \/>/, 'TenantRolesPage Delete button must use role.name');

    const usersSrc = readSource('src/pages/app/TenantUsersPage.tsx');
    assert.match(usersSrc, /const userLabel = u\.fullName \|\| u\.email \|\| u\.uid;/, 'TenantUsersPage must derive userLabel from fullName || email || uid');
    assert.match(usersSrc, /<Key className="h-3 w-3" aria-hidden="true" \/>\s*<span[^>]*>View As<\/span>\s*<ActionItemContext itemName=\{userLabel\} \/>/);
    assert.match(usersSrc, /<Edit2 className="h-3 w-3" aria-hidden="true" \/>\s*<span[^>]*>Edit<\/span>\s*<ActionItemContext itemName=\{userLabel\} \/>/);
    assert.match(usersSrc, /<Trash2 className="h-3\.5 w-3\.5" aria-hidden="true" \/>\s*<span[^>]*>Delete<\/span>\s*<ActionItemContext itemName=\{userLabel\} \/>/);

    const tenantsSrc = readSource('src/pages/app/TenantsPage.tsx');
    assert.match(tenantsSrc, /<Edit2 className="w-3 h-3" aria-hidden="true" \/>\s*<span[^>]*>Edit<\/span>\s*<ActionItemContext itemName=\{tenant\.name\} \/>/);
    assert.match(tenantsSrc, /<Trash2 className="w-3 h-3" aria-hidden="true" \/>\s*<span[^>]*>Delete<\/span>\s*<ActionItemContext itemName=\{tenant\.name\} \/>/);

    const dealsSrc = readSource('src/pages/app/DealsPage.tsx');
    assert.match(dealsSrc, /(?:<span[^>]*>)?Retry Sync(?:<\/span>)?\s*<ActionItemContext itemName=\{deal\.projectName\} \/>/);
    assert.match(dealsSrc, /<MapIcon className="h-3 w-3" aria-hidden="true" \/> (?:<span[^>]*>)?Map(?:<\/span>)?\s*<ActionItemContext itemName=\{deal\.projectName\} \/>/);
    assert.match(dealsSrc, /<FileText className="h-3 w-3" aria-hidden="true" \/> (?:<span[^>]*>)?Dossier(?:<\/span>)?\s*<ActionItemContext itemName=\{deal\.projectName\} \/>/);
    assert.match(dealsSrc, /(?:<span[^>]*>)?\{busyStageDealIds\.has\(deal\.id\) \? 'Updating…' : 'Advance →'\}(?:<\/span>)?\s*<ActionItemContext itemName=\{deal\.projectName\} \/>/);
  });
});
