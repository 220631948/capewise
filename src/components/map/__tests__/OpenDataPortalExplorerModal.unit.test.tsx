/**
 * ============================================================
 * FILE: src/components/map/__tests__/OpenDataPortalExplorerModal.unit.test.tsx
 * PURPOSE:
 *   Component tests for OpenDataPortalExplorerModal and CuratedTab verifying
 *   table dataset map-action disabling, error/empty-state toasts, and backend
 *   catalog endpoint integration.
 *
 * RESPONSIBILITIES:
 *   - Confirm table datasets disable Map buttons in CuratedTab and inspector
 *   - Confirm destructive toast is shown on HTTP 502/503 failure
 *   - Confirm warning toast is shown on zero-record payload (no green success toast)
 *   - Confirm suburb-joined water billing dataset adds polygon layer to map
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/map/OpenDataPortalExplorerModal.tsx
 *   and src/components/map/openData/CuratedTab.tsx.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { Root } from 'react-dom/client';
import { CURATED_OPEN_DATASETS } from '@/services/openDataCatalogService';
import { useToast } from '@/components/ui/useToast';

const originalFetch = globalThis.fetch;

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLButtonElement',
    'HTMLInputElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'ResizeObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, g[key]);
  }
  const prevNavigator = g.navigator;

  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(g, 'navigator', { value: dom.window.navigator, configurable: true, writable: true });
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        g[key] = val;
      }
      Object.defineProperty(g, 'navigator', { value: prevNavigator, configurable: true, writable: true });
      dom.window.close();
    },
  };
}

let activeEnv: DomEnv | null = null;
let activeRoot: Root | null = null;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  if (activeRoot) {
    await act(async () => {
      activeRoot?.unmount();
    });
    activeRoot = null;
  }
  if (activeEnv) {
    activeEnv.cleanup();
    activeEnv = null;
  }
});

function ToastObserver({ onToasts }: { onToasts: (toasts: Array<{ variant?: string | null; title?: React.ReactNode; description?: React.ReactNode }>) => void }) {
  const { toasts, dismiss } = useToast();
  const dismissRef = React.useRef(dismiss);
  dismissRef.current = dismiss;
  const onToastsRef = React.useRef(onToasts);
  onToastsRef.current = onToasts;

  React.useEffect(() => {
    onToastsRef.current(toasts);
  }, [toasts]);

  React.useEffect(() => {
    return () => dismissRef.current();
  }, []);

  return null;
}

function findCardForTitle(doc: Document, title: string): HTMLElement {
  const headings = Array.from(doc.querySelectorAll('article h3'));
  const heading = headings.find((h) => h.textContent?.includes(title));
  assert.ok(heading, `Expected card for "${title}"`);
  const article = heading.closest('article');
  assert.ok(article, `Expected article wrapper for "${title}"`);
  return article as HTMLElement;
}

describe('OpenDataPortalExplorerModal', () => {
  it('disables Map actions for table datasets in CuratedTab and inspector while keeping Table enabled', async () => {
    activeEnv = setupDom();
    const { container, dom } = activeEnv;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          datasetId: 'cct-building-plans',
          datasetTitle: 'Building Plan Approvals (2014-2025)',
          featureCollection: {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', id: 1, geometry: null, properties: { PLAN_TYPE: 'Residential' } }],
          },
          fetchedAt: new Date().toISOString(),
          recordCount: 1,
          geometryType: 'table',
          color: '#f59e0b',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const { OpenDataPortalExplorerModal } = await import('../OpenDataPortalExplorerModal.tsx');
    activeRoot = createRoot(container);
    await act(async () => {
      activeRoot!.render(
        React.createElement(OpenDataPortalExplorerModal, {
          isOpen: true,
          onClose: () => {},
        })
      );
    });

    const tableTitles = [
      'Building Plan Approvals (2014-2025)',
      'Municipal Property Disposals (2025-2026)',
      'C3 Municipal Service Requests & Maintenance',
      'Air Quality Monitoring Stations (PM10)',
    ];

    for (const title of tableTitles) {
      const card = findCardForTitle(dom.window.document, title);
      const buttons = Array.from(card.querySelectorAll('button'));
      const mapBtn = buttons.find((b) => b.textContent?.trim() === 'Map');
      const tableBtn = buttons.find((b) => b.textContent?.trim() === 'Table');
      assert.ok(mapBtn, `Map button missing on ${title}`);
      assert.ok(tableBtn, `Table button missing on ${title}`);
      assert.equal(mapBtn.disabled, true, `Map button must be disabled for table dataset ${title}`);
      assert.equal(tableBtn.disabled, false, `Table button must remain enabled for ${title}`);
    }

    // Inspect Building Plans and confirm inspector "Add to Map" is disabled
    const bpCard = findCardForTitle(dom.window.document, 'Building Plan Approvals (2014-2025)');
    const inspectBtn = bpCard.querySelector('h3 button') as HTMLButtonElement;
    await act(async () => {
      inspectBtn.click();
    });

    const aside = dom.window.document.querySelector('aside[aria-label="Dataset attributes and metadata"]');
    assert.ok(aside, 'Inspector pane should open');
    const addToMapBtn = (Array.from(aside.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent?.includes('Add to Map')
    );
    assert.ok(addToMapBtn, 'Inspector Add to Map button should exist');
    assert.equal(addToMapBtn.disabled, true, 'Inspector Add to Map must be disabled for table dataset');
  });

  it('surfaces destructive toast on backend 503 error and warning toast on zero-record payload', async () => {
    activeEnv = setupDom();
    const { container, dom } = activeEnv;

    let latestToasts: Array<{ variant?: string | null; title?: React.ReactNode; description?: React.ReactNode }> = [];
    let addedCount = 0;

    let responseMode: 'error' | 'empty' | 'ok' = 'error';
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      if (responseMode === 'error') {
        return new Response(
          JSON.stringify({
            error: 'UPSTREAM_UNAVAILABLE',
            message: 'The municipal open-data service is temporarily unavailable.',
          }),
          { status: 503, headers: { 'content-type': 'application/json' } }
        );
      }
      if (responseMode === 'empty') {
        return new Response(
          JSON.stringify({
            datasetId: 'cct-suburb-water-billing',
            datasetTitle: 'Suburb-Level Water Billing (2021-2026)',
            featureCollection: { type: 'FeatureCollection', features: [] },
            fetchedAt: new Date().toISOString(),
            recordCount: 0,
            geometryType: 'polygon',
            color: '#06b6d4',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          datasetId: 'cct-suburb-water-billing',
          datasetTitle: 'Suburb-Level Water Billing (2021-2026)',
          featureCollection: {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: {
                  type: 'Polygon',
                  coordinates: [[[18.38, -33.93], [18.4, -33.93], [18.4, -33.91], [18.38, -33.91], [18.38, -33.93]]],
                },
                properties: { SUBURB: 'SEA POINT', CONSUMPTION_KL: 12000 },
              },
            ],
          },
          fetchedAt: new Date().toISOString(),
          recordCount: 1,
          geometryType: 'polygon',
          color: '#06b6d4',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const { OpenDataPortalExplorerModal } = await import('../OpenDataPortalExplorerModal.tsx');
    activeRoot = createRoot(container);
    await act(async () => {
      activeRoot!.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(ToastObserver, {
            onToasts: (t) => {
              latestToasts = t;
            },
          }),
          React.createElement(OpenDataPortalExplorerModal, {
            isOpen: true,
            onClose: () => {},
            onAddDatasetToMap: () => {
              addedCount += 1;
            },
          })
        )
      );
    });

    const waterCard = findCardForTitle(dom.window.document, 'Suburb-Level Water Billing (2021-2026)');
    const mapBtn = Array.from(waterCard.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Map'
    ) as HTMLButtonElement;
    assert.equal(mapBtn.disabled, false, 'Suburb-joined water billing must remain mappable');

    // 1. Error case -> destructive toast, layer not added
    responseMode = 'error';
    await act(async () => {
      mapBtn.click();
    });
    assert.equal(addedCount, 0);
    assert.equal(latestToasts[0]?.variant, 'destructive');
    assert.ok(requestedUrls[0].startsWith('/api/open-data/datasets/cct-suburb-water-billing/query?'));

    // 2. Empty 0-record case -> warning toast, layer not added
    responseMode = 'empty';
    await act(async () => {
      mapBtn.click();
    });
    assert.equal(addedCount, 0);
    assert.equal(latestToasts[0]?.variant, 'warning');

    // 3. Valid suburb-joined polygon payload -> success toast, layer added
    responseMode = 'ok';
    await act(async () => {
      mapBtn.click();
    });
    assert.equal(addedCount, 1);
    assert.equal(latestToasts[0]?.variant, 'success');
  });

  it('keeps all 6 SpatialStorySection chapter datasets mappable in CURATED_OPEN_DATASETS', () => {
    const storyDatasetIds = [
      'cct-myciti-stations',
      'cct-health-facilities',
      'cct-zoning-dms',
      'cct-wetlands',
      'cct-suburb-water-billing',
      'cct-land-parcels',
    ];
    for (const id of storyDatasetIds) {
      const ds = CURATED_OPEN_DATASETS.find((d) => d.id === id);
      assert.ok(ds, `Missing curated dataset ${id}`);
      assert.notEqual(ds.geometryType, 'table', `Story chapter dataset ${id} must be mappable`);
    }
  });
});
