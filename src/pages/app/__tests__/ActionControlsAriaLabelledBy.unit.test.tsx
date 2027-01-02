/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ActionControlsAriaLabelledBy.unit.test.tsx
 * PURPOSE:
 *   Accessibility regression tests verifying that repeated action controls
 *   across all nine target views resolve unique accessible names from their
 *   visible label and item heading/title via aria-labelledby (WCAG 2.2
 *   SC 2.4.4, SC 2.4.6, and SC 2.5.3).
 *
 * RESPONSIBILITIES:
 *   - Render SavedMapsPage, BookmarksPage, AnnotationCard, and WatchlistsPage
 *     in JSDOM and verify zero duplicate IDs and valid aria-labelledby resolution
 *   - Verify Button asChild forwards aria-labelledby onto slotted Link elements
 *   - Verify dynamic label text (Compare -> Comparing) stays synchronized
 *   - Verify static structural bindings across all nine target view files
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting repeated action control accessibility.
 *
 * KEY ELEMENTS:
 *   - assertAriaLabelledByInvariants(): DOM validator for ID uniqueness and token resolution
 *   - Mounted JSDOM tests for SavedMapsPage, BookmarksPage, AnnotationCard, WatchlistsPage
 *   - Structural check covering all 9 target views
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client, react-router
 *   - SavedMapsPage, BookmarksPage, AnnotationCard, WatchlistsPage, CompareProvider, DestructiveActionProvider
 *
 * DATA FLOW:
 *   Input:  Mocked collection hooks + rendered React trees in JSDOM
 *   Output: Verified DOM IDs, aria-labelledby token resolution, and computed names
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial test suite covering all 9 views.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { CompareProvider } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { DestructiveActionProvider } from '@/contexts/DestructiveActionContext';
import { AnnotationCard } from '@/components/annotations/AnnotationCard';
import { SavedMapsPage } from '@/pages/app/SavedMapsPage';
import { BookmarksPage } from '@/pages/app/BookmarksPage';
import { WatchlistsPage } from '@/pages/app/WatchlistsPage';
import type { Annotation } from '@/hooks/useAnnotations';
import type { useSavedMaps } from '@/hooks/useSavedMaps';
import type { useBookmarks } from '@/hooks/useBookmarks';
import type { useWatchlists } from '@/hooks/useWatchlists';

function computeLabelledByName(doc: Document, el: Element): string {
  const attr = el.getAttribute('aria-labelledby');
  assert.ok(attr, 'Expected aria-labelledby attribute');
  const tokens = attr.trim().split(/\s+/).filter(Boolean);
  assert.ok(tokens.length >= 2, `Expected at least 2 tokens in aria-labelledby, got "${attr}"`);
  return tokens
    .map((id) => {
      const target = doc.getElementById(id);
      assert.ok(target, `aria-labelledby token "${id}" does not resolve to any DOM element`);
      const text = target.textContent?.trim() ?? '';
      assert.ok(text.length > 0, `Referenced element #${id} must have non-empty text`);
      return text;
    })
    .join(' ');
}

function assertAriaLabelledByInvariants(doc: Document): string[] {
  const allIdElements = Array.from(doc.querySelectorAll('[id]'));
  const seen = new Set<string>();
  for (const el of allIdElements) {
    const id = el.getAttribute('id') ?? '';
    assert.ok(id.length > 0, 'id attribute must not be empty');
    assert.equal(/\s/.test(id), false, `id "${id}" must not contain whitespace`);
    assert.equal(seen.has(id), false, `Duplicate DOM id detected: "${id}"`);
    seen.add(id);
  }

  const labelledControls = Array.from(doc.querySelectorAll('a[aria-labelledby], button[aria-labelledby]'));
  assert.ok(labelledControls.length > 0, 'Expected at least one action control with aria-labelledby');

  const computedNames: string[] = [];
  for (const control of labelledControls) {
    const tokens = (control.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/);
    const labelEl = doc.getElementById(tokens[0]);
    assert.ok(labelEl, `First aria-labelledby token "${tokens[0]}" not found in DOM`);
    assert.ok(
      control.contains(labelEl),
      `First aria-labelledby token "${tokens[0]}" must reference the control's own visible label (WCAG 2.5.3)`
    );

    const visibleLabel = labelEl.textContent?.trim() ?? '';
    const computedName = computeLabelledByName(doc, control);
    assert.ok(
      computedName.startsWith(visibleLabel),
      `Computed accessible name "${computedName}" must start with visible label "${visibleLabel}"`
    );
    computedNames.push(computedName);
  }

  assert.equal(
    new Set(computedNames).size,
    computedNames.length,
    `Repeated action controls must resolve unique accessible names; got duplicates in [${computedNames.join(', ')}]`
  );

  return computedNames;
}

async function withDom(
  fn: (doc: Document, mount: (el: React.ReactElement) => Promise<void>) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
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

  let root: Root | null = null;
  const mount = async (el: React.ReactElement) => {
    const container = dom.window.document.getElementById('app');
    assert.ok(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(el);
    });
  };

  try {
    await fn(dom.window.document, mount);
  } finally {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLFormElement = prev.HTMLFormElement;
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

describe('Repeated action controls aria-labelledby compliance', () => {
  it('SavedMapsPage links View Project, Compare/Comparing, and slotted Open Map to card h2 headings', async () => {
    const mockUseSavedMaps = (() => ({
      savedMaps: [
        {
          id: 'map-1',
          title: 'Cape Flats Study',
          description: 'Flood overlay analysis',
          projectId: 'proj-1',
          viewport: { zoom: 14, center: [18.5, -34.0] },
          visibleLayers: ['cadastre', 'zoning'],
        },
        {
          id: 'map-2',
          title: 'Table Bay Corridor',
          description: 'Transit zoning',
          projectId: 'proj-2',
          viewport: { zoom: 13, center: [18.45, -33.9] },
          visibleLayers: ['cadastre'],
        },
      ],
      isLoading: false,
      error: null,
      fetchSavedMaps: async () => {},
      deleteSavedMap: async () => {},
    })) as unknown as typeof useSavedMaps;

    await withDom(async (doc, mount) => {
      await mount(
        <MemoryRouter>
          <ConnectionHealthProvider>
            <CompareProvider>
              <DestructiveActionProvider>
                <SavedMapsPage savedMapsHook={mockUseSavedMaps} />
              </DestructiveActionProvider>
            </CompareProvider>
          </ConnectionHealthProvider>
        </MemoryRouter>
      );

      const names = assertAriaLabelledByInvariants(doc);
      assert.deepEqual(names, [
        'View Project Cape Flats Study',
        'Compare Cape Flats Study',
        'Open Map Cape Flats Study',
        'View Project Table Bay Corridor',
        'Compare Table Bay Corridor',
        'Open Map Table Bay Corridor',
      ]);

      // Clicking Compare updates visible span to "Comparing" and accessible name stays synchronized
      const compareBtn = Array.from(doc.querySelectorAll('button[aria-labelledby]')).find(
        (btn) => computeLabelledByName(doc, btn) === 'Compare Cape Flats Study'
      );
      assert.ok(compareBtn);
      await act(async () => {
        compareBtn.dispatchEvent(new doc.defaultView!.MouseEvent('click', { bubbles: true }));
      });
      assert.equal(computeLabelledByName(doc, compareBtn), 'Comparing Cape Flats Study');
    });
  });

  it('BookmarksPage links View Project, Compare, Open Parcel, and Open Map to card h2 headings', async () => {
    const mockUseBookmarks = (() => ({
      bookmarks: [
        {
          id: 'bk-1',
          label: 'ERF 1042 Sea Point',
          type: 'feature',
          projectId: 'proj-1',
          featureRef: { id: 'cct-1042' },
          notes: 'Live parcel',
        },
        {
          id: 'bk-2',
          label: 'Claremont Node',
          type: 'parcel',
          projectId: 'proj-2',
          mapState: { lng: 18.46, lat: -33.98, zoom: 16 },
          notes: 'Saved map view',
        },
      ],
      isLoading: false,
      error: null,
      fetchBookmarks: async () => {},
      deleteBookmark: async () => {},
    })) as unknown as typeof useBookmarks;

    await withDom(async (doc, mount) => {
      await mount(
        <MemoryRouter>
          <CompareProvider>
            <DestructiveActionProvider>
              <BookmarksPage bookmarksHook={mockUseBookmarks} />
            </DestructiveActionProvider>
          </CompareProvider>
        </MemoryRouter>
      );

      const names = assertAriaLabelledByInvariants(doc);
      assert.deepEqual(names, [
        'View Project ERF 1042 Sea Point',
        'Compare ERF 1042 Sea Point',
        'Open Parcel ERF 1042 Sea Point',
        'View Project Claremont Node',
        'Compare Claremont Node',
        'Open Map Claremont Node',
      ]);
    });
  });

  it('AnnotationCard links Edit and View on Map to card h3 headings without duplicate IDs', async () => {
    const annotations: Annotation[] = [
      {
        id: 'ann-1',
        title: 'Heritage Overlay Note',
        body: 'Section 34 applies',
        targetType: 'map',
      } as Annotation,
      {
        id: 'ann-2',
        title: 'Floodline Setback',
        body: '1:100 year line',
        targetType: 'drawing',
      } as Annotation,
    ];

    await withDom(async (doc, mount) => {
      await mount(
        <div>
          {annotations.map((ann) => (
            <AnnotationCard
              key={ann.id}
              annotation={ann}
              onEdit={() => {}}
              onDelete={() => {}}
              onView={() => {}}
            />
          ))}
        </div>
      );

      const names = assertAriaLabelledByInvariants(doc);
      assert.deepEqual(names, [
        'Edit Heritage Overlay Note',
        'View on Map Heritage Overlay Note',
        'Edit Floodline Setback',
        'View on Map Floodline Setback',
      ]);
    });
  });

  it('WatchlistsPage links match alert Investigate with AI and View Map buttons to alert h3 headings', async () => {
    const mockUseWatchlists = (() => ({
      watchlists: [
        {
          id: 'wl-1',
          ownerUid: 'u-1',
          name: 'Camps Bay Watch',
          filters: { allotmentArea: 'CAMPS BAY', zoning: 'SR1' },
          alertsEnabled: true,
        },
      ],
      matchLogs: [
        {
          id: 'log-1',
          watchlistId: 'wl-1',
          erfNumber: '4521',
          allotmentArea: 'CAMPS BAY',
          matchedAt: '2026-12-20T00:00:00Z',
          read: false,
        },
        {
          id: 'log-2',
          watchlistId: 'wl-1',
          erfNumber: '8810',
          allotmentArea: 'CLIFTON',
          matchedAt: '2026-12-21T00:00:00Z',
          read: true,
        },
      ],
      isLoading: false,
      error: null,
      retry: () => {},
      createWatchlist: async () => {},
      deleteWatchlist: async () => {},
      updateWatchlist: async () => {},
      markMatchLogRead: async () => {},
    })) as unknown as typeof useWatchlists;

    await withDom(async (doc, mount) => {
      await mount(
        <MemoryRouter>
          <DestructiveActionProvider>
            <WatchlistsPage watchlistsHook={mockUseWatchlists} />
          </DestructiveActionProvider>
        </MemoryRouter>
      );

      const names = assertAriaLabelledByInvariants(doc);
      assert.deepEqual(names, [
        'Investigate with AI ERF 4521 in CAMPS BAY',
        'View Map ERF 4521 in CAMPS BAY',
        'Investigate with AI ERF 8810 in CLIFTON',
        'View Map ERF 8810 in CLIFTON',
      ]);
    });
  });

  it('all nine target views wire useActionLabelIds/useItemActionIds with headingId and aria-labelledby', () => {
    const targets: Array<{ file: string; hook: string; minBindings: number }> = [
      { file: 'src/pages/app/SavedMapsPage.tsx', hook: 'useActionLabelIds', minBindings: 3 },
      { file: 'src/pages/app/BookmarksPage.tsx', hook: 'useItemActionIds', minBindings: 4 },
      { file: 'src/pages/app/ProjectDetailPage.tsx', hook: 'useActionLabelIds', minBindings: 3 },
      { file: 'src/pages/app/TenantRolesPage.tsx', hook: 'useActionLabelIds', minBindings: 2 },
      { file: 'src/pages/app/TenantUsersPage.tsx', hook: 'useActionLabelIds', minBindings: 3 },
      { file: 'src/pages/app/TenantsPage.tsx', hook: 'useActionLabelIds', minBindings: 2 },
      { file: 'src/components/annotations/AnnotationCard.tsx', hook: 'useItemActionIds', minBindings: 2 },
      { file: 'src/pages/app/DealsPage.tsx', hook: 'useActionLabelIds', minBindings: 4 },
      { file: 'src/pages/app/WatchlistsPage.tsx', hook: 'useActionLabelIds', minBindings: 2 },
    ];

    const repoRoot = resolve(process.cwd());
    for (const { file, hook, minBindings } of targets) {
      const src = readFileSync(resolve(repoRoot, file), 'utf8');
      assert.ok(src.includes(hook), `${file} must use ${hook}`);
      assert.ok(src.includes('id={itemIds.headingId}'), `${file} must assign id={itemIds.headingId} to item title`);
      const labelledByMatches = src.match(/aria-labelledby=\{[a-zA-Z0-9_]+\.labelledBy\}/g) ?? [];
      assert.ok(
        labelledByMatches.length >= minBindings,
        `${file} expected at least ${minBindings} aria-labelledby bindings, found ${labelledByMatches.length}`
      );
      const labelSpanMatches = src.match(/<span id=\{[a-zA-Z0-9_]+\.labelId\}>/g) ?? [];
      assert.ok(
        labelSpanMatches.length >= minBindings,
        `${file} expected at least ${minBindings} action label spans, found ${labelSpanMatches.length}`
      );
    }
  });
});
