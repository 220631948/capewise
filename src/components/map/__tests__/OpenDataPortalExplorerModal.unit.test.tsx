/**
 * ============================================================
 * FILE: src/components/map/__tests__/OpenDataPortalExplorerModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying honest toast feedback, preview error alerts,
 *   tabular-dataset UI guards, and backend catalog endpoint integration in
 *   OpenDataPortalExplorerModal and CuratedTab:
 *   - Map button disabled for geometryType: 'table' datasets in CuratedTab and inspector
 *   - Warning toast (never green success or info) when a query returns 0 features/rows
 *   - Destructive error toast and role="alert" banner when a query fails (HTTP 503)
 *   - Suburb-joined water billing dataset remains mappable via /api/open-data/datasets/:id/query
 *   - Success toast and layer injection when spatial features are returned
 *   - Spreadsheet opening with live rows for tabular datasets
 *   - All 6 SpatialStorySection STORY_CHAPTERS resolve to mappable curated datasets
 *
 * RESPONSIBILITIES:
 *   - Render OpenDataPortalExplorerModal in JSDOM with mocked fetch
 *   - Inspect emitted toasts via useToast state, preview pane alerts, and callbacks
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe UI unit test discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/map/OpenDataPortalExplorerModal
 *   - @/components/ui/useToast
 *   - @/services/openDataCatalogService
 *   - @/components/landing/SpatialStorySection
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Unified test coverage from PR #1752, PR #1754, and PR #1753
 *     (server catalog endpoint + suburb choropleth joins).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { CURATED_OPEN_DATASETS } from '@/services/openDataCatalogService';
import { STORY_CHAPTERS } from '@/components/landing/SpatialStorySection';

interface ModalHarness {
  doc: Document;
  act: typeof import('react').act;
  getToasts: () => Array<{ variant?: string | null; title?: unknown; description?: unknown }>;
  clearToasts: () => void;
  addCalls: Array<{ datasetId: string; count: number }>;
  spreadsheetCalls: Array<{ datasetId: string; count: number }>;
  requestedUrls: string[];
}

async function withModalDom(
  fetchImpl: (url: string) => Promise<Response>,
  fn: (h: ModalHarness) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLButtonElement: g.HTMLButtonElement,
    HTMLInputElement: g.HTMLInputElement,
    SVGElement: g.SVGElement,
    Element: g.Element,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    FocusEvent: g.FocusEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    fetch: g.fetch,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;

  const requestedUrls: string[] = [];
  g.fetch = ((input: string | URL | Request) => {
    const url = String(input);
    requestedUrls.push(url);
    return fetchImpl(url);
  }) as typeof fetch;

  const React = await import('react');
  const { act } = React;
  const { createRoot } = await import('react-dom/client');
  const { OpenDataPortalExplorerModal } = await import('@/components/map/OpenDataPortalExplorerModal');
  const { useToast } = await import('@/components/ui/useToast');

  let latestToasts: Array<{ variant?: string | null; title?: unknown; description?: unknown }> = [];
  let dismissAll: (() => void) | null = null;
  const addCalls: Array<{ datasetId: string; count: number }> = [];
  const spreadsheetCalls: Array<{ datasetId: string; count: number }> = [];

  function ToastObserver() {
    const { toasts, dismiss } = useToast();
    latestToasts = toasts;
    dismissAll = () => dismiss();
    return null;
  }

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(ToastObserver),
        React.createElement(OpenDataPortalExplorerModal, {
          isOpen: true,
          onClose: () => {},
          onAddDatasetToMap: (ds, payload) => {
            addCalls.push({ datasetId: ds.id, count: payload?.recordCount ?? 0 });
          },
          onOpenInSpreadsheet: (ds, payload) => {
            spreadsheetCalls.push({ datasetId: ds.id, count: payload.recordCount });
          },
        }),
      ),
    );
  });

  try {
    await fn({
      doc: dom.window.document,
      act,
      getToasts: () => latestToasts,
      clearToasts: () => {
        dismissAll?.();
      },
      addCalls,
      spreadsheetCalls,
      requestedUrls,
    });
  } finally {
    await act(async () => {
      dismissAll?.();
      root.unmount();
    });
    Object.assign(g, prev);
    dom.window.close();
  }
}

function findCardByTitle(doc: Document, titleSubstring: string): HTMLElement {
  const articles = Array.from(doc.querySelectorAll('article'));
  const card = articles.find((a) => a.textContent?.includes(titleSubstring));
  assert.ok(card, `Could not find dataset card containing "${titleSubstring}"`);
  return card as HTMLElement;
}

function findButtonByText(root: ParentNode, text: string): HTMLButtonElement {
  const buttons = Array.from(root.querySelectorAll('button'));
  const btn = buttons.find((b) => b.textContent?.trim() === text);
  assert.ok(btn, `Could not find button with text "${text}"`);
  return btn as HTMLButtonElement;
}

describe('OpenDataPortalExplorerModal honest toasts, tabular guards & server catalog', () => {
  it('disables Map overlay button for all 4 table datasets in CuratedTab and inspector while keeping Table enabled', async () => {
    await withModalDom(
      async () =>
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
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      async ({ doc, act, addCalls }) => {
        const tableTitles = [
          'Building Plan Approvals (2014-2025)',
          'Municipal Property Disposals (2025-2026)',
          'C3 Municipal Service Requests & Maintenance',
          'Air Quality Monitoring Stations (PM10)',
        ];

        for (const title of tableTitles) {
          const card = findCardByTitle(doc, title);
          assert.ok(card.textContent?.includes('TABLE'), `Expected TABLE badge on ${title}`);
          const mapBtn = findButtonByText(card, 'Map');
          const tableBtn = findButtonByText(card, 'Table');

          assert.equal(mapBtn.disabled, true, `Map button must be disabled for table dataset ${title}`);
          assert.equal(tableBtn.disabled, false, `Table button must remain enabled for ${title}`);
        }

        const bpCard = findCardByTitle(doc, 'Building Plan Approvals (2014-2025)');
        const titleBtn = bpCard.querySelector('h3 button') as HTMLButtonElement | null;
        assert.ok(titleBtn);
        await act(async () => {
          titleBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        const aside = doc.querySelector('aside[aria-label="Dataset attributes and metadata"]');
        assert.ok(aside, 'Expected inspector aside pane');
        const inspectorAddBtn = Array.from(aside.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Add to Map'),
        ) as HTMLButtonElement | undefined;
        assert.ok(inspectorAddBtn, 'Expected Add to Map button in inspector');
        assert.equal(
          inspectorAddBtn.disabled,
          true,
          'Inspector Add to Map button must be disabled for table datasets',
        );
        assert.equal(addCalls.length, 0);
      },
    );
  });

  it('shows warning toast (not green success or info) when a dataset returns 0 features/rows', async () => {
    await withModalDom(
      async () =>
        new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      async ({ doc, act, getToasts, addCalls, spreadsheetCalls }) => {
        const parcelsCard = findCardByTitle(doc, 'Cadastral Land Parcels');
        const mapBtn = findButtonByText(parcelsCard, 'Map');

        await act(async () => {
          mapBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        assert.equal(addCalls.length, 0, '0-feature payload must not inject a map layer');
        const latestMapToast = getToasts()[0];
        assert.ok(latestMapToast, 'Expected a toast to be emitted');
        assert.equal(latestMapToast.variant, 'warning');
        assert.match(String(latestMapToast.description), /0 mappable features/i);

        const tableBtn = findButtonByText(parcelsCard, 'Table');
        await act(async () => {
          tableBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        assert.equal(spreadsheetCalls.length, 0, '0-row payload must not open spreadsheet');
        assert.equal(getToasts()[0]?.variant, 'warning');
        assert.equal(
          getToasts().some((t) => t.variant === 'info'),
          false,
          'Must not emit info toast when 0 rows are returned for spreadsheet',
        );
      },
    );
  });

  it('shows destructive error toast and preview alert when upstream returns HTTP 503', async () => {
    await withModalDom(
      async () => new Response('Service Unavailable', { status: 503, statusText: 'Service Unavailable' }),
      async ({ doc, act, getToasts, addCalls }) => {
        const parcelsCard = findCardByTitle(doc, 'Cadastral Land Parcels');
        const titleBtn = parcelsCard.querySelector('h3 button') as HTMLButtonElement | null;
        assert.ok(titleBtn);

        await act(async () => {
          titleBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        const alertEl = doc.querySelector('aside [role="alert"]');
        assert.ok(alertEl, 'Expected role="alert" error banner in preview pane');
        assert.match(alertEl.textContent ?? '', /Upstream request failed/i);
        assert.ok(
          getToasts().some((t) => t.variant === 'destructive'),
          'Expected destructive toast on preview failure',
        );

        const mapBtn = findButtonByText(parcelsCard, 'Map');
        await act(async () => {
          mapBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        assert.equal(addCalls.length, 0);
        const latest = getToasts()[0];
        assert.ok(latest);
        assert.equal(latest.variant, 'destructive');
        assert.match(String(latest.description), /503/);
      },
    );
  });

  it('loads tabular rows into spreadsheet workbench with info toast when rows are present', async () => {
    await withModalDom(
      async () =>
        new Response(
          JSON.stringify({
            datasetId: 'cct-building-plans',
            datasetTitle: 'Building Plan Approvals (2014-2025)',
            featureCollection: {
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  id: 1,
                  geometry: null,
                  properties: { OBJECTID: 1, PLAN_TYPE: 'Residential', SUB_COUNCIL: 'Subcouncil 16' },
                },
              ],
            },
            fetchedAt: new Date().toISOString(),
            recordCount: 1,
            geometryType: 'table',
            color: '#f59e0b',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      async ({ doc, act, getToasts, spreadsheetCalls }) => {
        const bpCard = findCardByTitle(doc, 'Building Plan Approvals (2014-2025)');
        const tableBtn = findButtonByText(bpCard, 'Table');

        await act(async () => {
          tableBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        assert.equal(spreadsheetCalls.length, 1);
        assert.equal(spreadsheetCalls[0].datasetId, 'cct-building-plans');
        assert.equal(spreadsheetCalls[0].count, 1);
        const latest = getToasts()[0];
        assert.ok(latest);
        assert.equal(latest.variant, 'info');
        assert.match(String(latest.description), /Synced 1 rows/i);
      },
    );
  });

  it('routes suburb-joined water billing through /api/open-data/datasets/:id/query and handles error, empty, and polygon success', async () => {
    let responseMode: 'error' | 'empty' | 'ok' = 'error';

    await withModalDom(
      async () => {
        if (responseMode === 'error') {
          return new Response(
            JSON.stringify({
              error: 'UPSTREAM_UNAVAILABLE',
              message: 'The municipal open-data service is temporarily unavailable.',
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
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
            { status: 200, headers: { 'Content-Type': 'application/json' } },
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
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      async ({ doc, act, getToasts, addCalls, requestedUrls }) => {
        const waterCard = findCardByTitle(doc, 'Suburb-Level Water Billing (2021-2026)');
        const mapBtn = findButtonByText(waterCard, 'Map');
        assert.equal(mapBtn.disabled, false, 'Suburb-joined water billing must remain mappable');

        // 1. Error case -> destructive toast, layer not added
        responseMode = 'error';
        await act(async () => {
          mapBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });
        assert.equal(addCalls.length, 0);
        assert.equal(getToasts()[0]?.variant, 'destructive');
        assert.ok(requestedUrls[0].startsWith('/api/open-data/datasets/cct-suburb-water-billing/query?'));

        // 2. Empty 0-record case -> warning toast, layer not added
        responseMode = 'empty';
        await act(async () => {
          mapBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });
        assert.equal(addCalls.length, 0);
        assert.equal(getToasts()[0]?.variant, 'warning');

        // 3. Valid suburb-joined polygon payload -> success toast, layer added
        responseMode = 'ok';
        await act(async () => {
          mapBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });
        assert.equal(addCalls.length, 1);
        assert.equal(addCalls[0].datasetId, 'cct-suburb-water-billing');
        assert.equal(getToasts()[0]?.variant, 'success');
      },
    );
  });

  it('adds spatial dataset to map and shows success toast when features are returned', async () => {
    await withModalDom(
      async () =>
        new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { STOP_NAME: 'Civic Centre' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      async ({ doc, act, getToasts, addCalls }) => {
        const mycitiCard = findCardByTitle(doc, 'MyCiTi Bus Stations');
        const mapBtn = findButtonByText(mycitiCard, 'Map');

        await act(async () => {
          mapBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        assert.equal(addCalls.length, 1);
        assert.equal(addCalls[0].datasetId, 'cct-myciti-stations');
        assert.equal(addCalls[0].count, 1);
        const latest = getToasts()[0];
        assert.ok(latest);
        assert.equal(latest.variant, 'success');
        assert.match(String(latest.description), /Successfully loaded 1 features/i);
      },
    );
  });

  it('keeps all 6 SpatialStorySection chapter datasets mappable in CURATED_OPEN_DATASETS', () => {
    assert.equal(STORY_CHAPTERS.length, 6);
    for (const chapter of STORY_CHAPTERS) {
      const ds = CURATED_OPEN_DATASETS.find((d) => d.id === chapter.datasetId);
      assert.ok(ds, `Missing curated dataset ${chapter.datasetId}`);
      assert.notEqual(ds.geometryType, 'table', `Story chapter dataset ${chapter.datasetId} must be mappable`);
    }
  });
});
