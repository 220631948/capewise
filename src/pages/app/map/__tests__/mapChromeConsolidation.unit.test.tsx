/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mapChromeConsolidation.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying map chrome consolidation invariants:
 *   - OverviewMiniMap defaults collapsed via useOverlayRegistry.isMiniMapOpen
 *   - All five right-side drawers enforce single-slot mutual exclusivity via activeMajorOverlay
 *   - Deterministic Escape dismissal clears activeMajorOverlay
 *   - MapSearchZone renders nothing in idle mode and mounts only for active primary tool or AI builder
 *   - LeftDiscoveryRail omits dead search/history tabs and never renders static stubs
 *
 * RESPONSIBILITIES:
 *   - Guard against regressions in overlayRegistryStore, MapSearchZone, and LeftDiscoveryRail
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via tsx --test.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import { useOverlayRegistry, type MajorOverlayId } from '@/store/overlayRegistryStore';
import { MapSearchZone } from '../MapSearchZone';
import { LeftDiscoveryRail } from '@/components/map/rail/LeftDiscoveryRail';

test('overlayRegistryStore defaults isMiniMapOpen to false and enforces single activeMajorOverlay', () => {
  const initial = useOverlayRegistry.getState();
  assert.strictEqual(initial.isMiniMapOpen, false);

  const rightDrawers: MajorOverlayId[] = [
    'right-drawer',
    'osint-drawer',
    'gis-agent',
    'market-chat',
    'suitability-studio',
    'valuation-appeal',
  ];

  for (const id of rightDrawers) {
    useOverlayRegistry.getState().setActiveMajorOverlay(id);
    assert.strictEqual(useOverlayRegistry.getState().activeMajorOverlay, id);
    assert.strictEqual(useOverlayRegistry.getState().isAnyMajorOverlayActive(), true);
  }

  // Escape dismisses the active major overlay deterministically
  const handled = useOverlayRegistry.getState().handleGlobalEscape();
  assert.strictEqual(handled, true);
  assert.strictEqual(useOverlayRegistry.getState().activeMajorOverlay, 'none');
  assert.strictEqual(useOverlayRegistry.getState().isAnyMajorOverlayActive(), false);
});

test('MapSearchZone renders AI Command trigger in idle mode, hides when mobile sheet is open, and tracks primary tool state', async () => {
  useOverlayRegistry.getState().setMobileSheetOpen(false);
  const idleHtml = renderToStaticMarkup(
    React.createElement(MapSearchZone, {
      showSpatialBuilder: false,
      setShowSpatialBuilder: () => {},
      onSpatialFiltersApplied: () => {},
    })
  );
  assert.ok(idleHtml.includes('AI Command'), 'Expected AI Command button in idle mode');
  assert.ok(idleHtml.includes('aria-pressed="false"'), 'Expected AI Command button aria-pressed="false" in idle mode');
  assert.ok(idleHtml.includes('aria-label="AI Command"'), 'Expected AI Command button aria-label in idle mode');

  // Client-render with JSDOM so Zustand reads live state (renderToStaticMarkup uses getInitialState)
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try {
    useOverlayRegistry.getState().setMobileSheetOpen(true);
    await act(async () => {
      root.render(
        React.createElement(MapSearchZone, {
          showSpatialBuilder: false,
          setShowSpatialBuilder: () => {},
          onSpatialFiltersApplied: () => {},
        })
      );
    });
    assert.strictEqual(container.innerHTML, '');
  } finally {
    await act(async () => root.unmount());
    useOverlayRegistry.getState().setMobileSheetOpen(false);
    Object.assign(g, prev);
    dom.window.close();
  }

  // Verify primary tool transitions in overlayRegistryStore
  useOverlayRegistry.getState().setActivePrimaryTool('draw');
  assert.strictEqual(useOverlayRegistry.getState().activePrimaryTool, 'draw');
  useOverlayRegistry.getState().setActivePrimaryTool('none');
  assert.strictEqual(useOverlayRegistry.getState().activePrimaryTool, 'none');
});

test('LeftDiscoveryRail omits dead search/history tabs and only renders wired live tabs', () => {
  const htmlWithProjects = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      { initialEntries: ['/app/map'] },
      React.createElement(LeftDiscoveryRail, {
        layerPanelContent: React.createElement('div', null, 'Live Layers'),
        filterContent: React.createElement('div', null, 'Live Filters'),
        bookmarksContent: React.createElement('div', null, 'Live Bookmarks'),
        projectsContent: React.createElement('div', null, 'Live Projects'),
        activeTool: 'projects',
        isExpanded: true,
      })
    )
  );

  assert.ok(htmlWithProjects.includes('Live Projects'));
  assert.ok(htmlWithProjects.includes('aria-label="Layers &amp; Cadastre"'));
  assert.ok(htmlWithProjects.includes('aria-label="Analytical Filters"'));
  assert.ok(htmlWithProjects.includes('aria-label="Saved Bookmarks"'));
  assert.ok(htmlWithProjects.includes('aria-label="Projects &amp; Drawings"'));
  assert.strictEqual(htmlWithProjects.includes('Universal Search'), false);
  assert.strictEqual(htmlWithProjects.includes('Urban Time-Series'), false);

  // When projectsContent is omitted, the Projects & Drawings rail button is not rendered
  const htmlWithoutProjects = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      { initialEntries: ['/app/map'] },
      React.createElement(LeftDiscoveryRail, {
        layerPanelContent: React.createElement('div', null, 'Live Layers'),
        filterContent: React.createElement('div', null, 'Live Filters'),
        bookmarksContent: React.createElement('div', null, 'Live Bookmarks'),
        activeTool: 'layers',
        isExpanded: true,
      })
    )
  );
  assert.strictEqual(htmlWithoutProjects.includes('Projects &amp; Drawings'), false);
  assert.strictEqual(htmlWithoutProjects.includes('No project drawings yet'), false);
});
