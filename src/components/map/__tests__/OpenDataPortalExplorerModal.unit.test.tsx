/**
 * ============================================================
 * FILE: src/components/map/__tests__/OpenDataPortalExplorerModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying honest toast feedback, preview error alerts, and
 *   tabular-dataset UI guards in OpenDataPortalExplorerModal and CuratedTab:
 *   - Map button disabled for geometryType: 'table' datasets in CuratedTab and inspector
 *   - Warning toast (never green success or info) when a query returns 0 features/rows
 *   - Destructive error toast and role="alert" banner when an upstream query fails (HTTP 503)
 *   - Success toast and layer injection when spatial features are returned
 *   - Spreadsheet opening with live rows for tabular datasets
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
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added unit tests for limit-aware preview cache bypass (100/250/500), complete-sample (<15 rows) cache reuse, and tabular Download GeoJSON disabled guard.
 *   - 2026-12-29: Unified test coverage from PR #1752 and PR #1754.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

interface ModalHarness {
  doc: Document;
  act: typeof import('react').act;
  getToasts: () => Array<{ variant?: string | null; title?: unknown; description?: unknown }>;
  clearToasts: () => void;
  addCalls: Array<{ datasetId: string; count: number }>;
  rasterCalls: Array<{ layerId: string; tileUrlTemplate?: string }>;
  spreadsheetCalls: Array<{ datasetId: string; count: number }>;
}

interface WithModalDomOptions {
  wireRasterCallback?: boolean;
  initialActiveRasterLayerIds?: string[];
}

async function withModalDom(
  fetchImpl: (url: string) => Promise<Response>,
  fn: (h: ModalHarness) => Promise<void>,
  options: WithModalDomOptions = {},
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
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
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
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
  g.fetch = ((input: string | URL | Request) => fetchImpl(String(input))) as typeof fetch;
  URL.createObjectURL = () => 'blob:mock-open-data-export';
  URL.revokeObjectURL = () => {};

  const React = await import('react');
  const { act } = React;
  const { createRoot } = await import('react-dom/client');
  const { OpenDataPortalExplorerModal } = await import('@/components/map/OpenDataPortalExplorerModal');
  const { useToast } = await import('@/components/ui/useToast');

  let latestToasts: Array<{ variant?: string | null; title?: unknown; description?: unknown }> = [];
  let dismissAll: (() => void) | null = null;
  const addCalls: Array<{ datasetId: string; count: number }> = [];
  const rasterCalls: Array<{ layerId: string; tileUrlTemplate?: string }> = [];
  const spreadsheetCalls: Array<{ datasetId: string; count: number }> = [];
  const { wireRasterCallback = true, initialActiveRasterLayerIds = [] } = options;

  function ToastObserver() {
    const { toasts, dismiss } = useToast();
    latestToasts = toasts;
    dismissAll = () => dismiss();
    return null;
  }

  function ModalShell() {
    const [activeRasterIds, setActiveRasterIds] = React.useState<string[]>(initialActiveRasterLayerIds);
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(ToastObserver),
      React.createElement(OpenDataPortalExplorerModal, {
        isOpen: true,
        onClose: () => {},
        onAddDatasetToMap: (ds, payload) => {
          addCalls.push({ datasetId: ds.id, count: payload?.recordCount ?? 0 });
        },
        onAddRasterLayer: wireRasterCallback
          ? (layer) => {
              rasterCalls.push({ layerId: layer.id, tileUrlTemplate: layer.tileUrlTemplate });
              setActiveRasterIds((prev) => (prev.includes(layer.id) ? prev : [...prev, layer.id]));
            }
          : undefined,
        onRemoveRasterLayer: wireRasterCallback
          ? (layerId) => {
              rasterCalls.push({ layerId });
              setActiveRasterIds((prev) => prev.filter((id) => id !== layerId));
            }
          : undefined,
        activeRasterLayerIds: activeRasterIds,
        onOpenInSpreadsheet: (ds, payload) => {
          spreadsheetCalls.push({ datasetId: ds.id, count: payload.recordCount });
        },
      }),
    );
  }

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(React.createElement(ModalShell));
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
      rasterCalls,
      spreadsheetCalls,
    });
  } finally {
    await act(async () => {
      dismissAll?.();
      root.unmount();
    });
    Object.assign(g, prev);
    URL.createObjectURL = prev.createObjectURL;
    URL.revokeObjectURL = prev.revokeObjectURL;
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

describe('OpenDataPortalExplorerModal honest toasts & tabular guards', () => {
  it('disables Map overlay button for tabular datasets in CuratedTab and inspector while keeping Table enabled', async () => {
    await withModalDom(
      async () =>
        new Response(
          JSON.stringify({
            features: [{ attributes: { OFFICIAL_SUBURB: 'SEA POINT', GV2025_VAL: 6400000 } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      async ({ doc, act, addCalls }) => {
        const valuationsCard = findCardByTitle(doc, 'Municipal Valuations Roll');
        assert.ok(valuationsCard.textContent?.includes('TABLE'), 'Expected TABLE badge on tabular dataset');
        const mapBtn = findButtonByText(valuationsCard, 'Map');
        const tableBtn = findButtonByText(valuationsCard, 'Table');

        assert.equal(mapBtn.disabled, true, 'Map button must be disabled for tabular datasets');
        assert.equal(tableBtn.disabled, false, 'Table button must remain enabled for tabular datasets');

        const titleBtn = valuationsCard.querySelector('h3 button') as HTMLButtonElement | null;
        assert.ok(titleBtn);
        await act(async () => {
          titleBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        const aside = doc.querySelector('aside');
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
            features: [
              {
                attributes: { OBJECTID: 1, OFFICIAL_SUBURB: 'CLAREMONT', GV2025_VAL: 4500000 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      async ({ doc, act, getToasts, spreadsheetCalls }) => {
        const valuationsCard = findCardByTitle(doc, 'Municipal Valuations Roll');
        const tableBtn = findButtonByText(valuationsCard, 'Table');

        await act(async () => {
          tableBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        assert.equal(spreadsheetCalls.length, 1);
        assert.equal(spreadsheetCalls[0].datasetId, 'cct-valuations-2022-2025');
        assert.equal(spreadsheetCalls[0].count, 1);
        const latest = getToasts()[0];
        assert.ok(latest);
        assert.equal(latest.variant, 'info');
        assert.match(String(latest.description), /Synced 1 rows/i);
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

  it('bypasses 15-row preview cache when actions request 100, 250, or 500 rows', async () => {
    const buildPointsResponse = (count: number) =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: Array.from({ length: count }, (_, idx) => ({
            type: 'Feature',
            id: idx + 1,
            geometry: {
              type: 'Point',
              coordinates: [18.42 + idx * 0.0001, -33.92 - idx * 0.0001],
            },
            properties: { STOP_NAME: `Station ${idx + 1}` },
          })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const parseRequestedLimit = (proxyUrl: string): number => {
      const target = decodeURIComponent(proxyUrl.replace('/api/proxy?url=', ''));
      const parsed = new URL(target);
      return Number(parsed.searchParams.get('resultRecordCount'));
    };

    const runActionAfter15RowPreview = async (
      buttonText: 'Add to Map' | 'Spreadsheet' | 'Download GeoJSON' | 'Download CSV',
      expectedLimit: number,
    ) => {
      const requestedLimits: number[] = [];
      await withModalDom(
        async (url) => {
          const limit = parseRequestedLimit(url);
          requestedLimits.push(limit);
          return buildPointsResponse(limit);
        },
        async ({ doc, act, addCalls, spreadsheetCalls, getToasts }) => {
          const mycitiCard = findCardByTitle(doc, 'MyCiTi Bus Stations');
          const titleBtn = mycitiCard.querySelector('h3 button') as HTMLButtonElement | null;
          assert.ok(titleBtn);

          await act(async () => {
            titleBtn.click();
            await new Promise((r) => setTimeout(r, 25));
          });

          assert.deepEqual(requestedLimits, [15], 'Preview should request 15 rows');

          const aside = doc.querySelector('aside');
          assert.ok(aside, 'Expected inspector aside pane');
          const actionBtn = Array.from(aside.querySelectorAll('button')).find((b) =>
            b.textContent?.includes(buttonText),
          ) as HTMLButtonElement | undefined;
          assert.ok(actionBtn, `Expected "${buttonText}" button in inspector`);

          await act(async () => {
            actionBtn.click();
            await new Promise((r) => setTimeout(r, 25));
          });

          assert.deepEqual(
            requestedLimits,
            [15, expectedLimit],
            `"${buttonText}" must bypass 15-row preview cache and request ${expectedLimit} rows`,
          );

          if (buttonText === 'Add to Map') {
            assert.equal(addCalls[0]?.count, 100);
          } else if (buttonText === 'Spreadsheet') {
            assert.equal(spreadsheetCalls[0]?.count, 250);
          } else {
            assert.equal(getToasts()[0]?.variant, 'success');
          }
        },
      );
    };

    await runActionAfter15RowPreview('Add to Map', 100);
    await runActionAfter15RowPreview('Spreadsheet', 250);
    await runActionAfter15RowPreview('Download GeoJSON', 500);
    await runActionAfter15RowPreview('Download CSV', 500);
  });

  it('reuses complete preview payload without extra network calls when dataset has fewer than 15 rows', async () => {
    let fetchCount = 0;
    await withModalDom(
      async () => {
        fetchCount += 1;
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: Array.from({ length: 4 }, (_, idx) => ({
              type: 'Feature',
              id: idx + 1,
              geometry: { type: 'Point', coordinates: [18.42 + idx * 0.001, -33.92] },
              properties: { STOP_NAME: `Small Station ${idx + 1}` },
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      async ({ doc, act, addCalls, spreadsheetCalls }) => {
        const mycitiCard = findCardByTitle(doc, 'MyCiTi Bus Stations');
        const titleBtn = mycitiCard.querySelector('h3 button') as HTMLButtonElement | null;
        assert.ok(titleBtn);

        await act(async () => {
          titleBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });
        assert.equal(fetchCount, 1);

        const aside = doc.querySelector('aside')!;
        const findAsideBtn = (label: string) =>
          Array.from(aside.querySelectorAll('button')).find((b) =>
            b.textContent?.includes(label),
          ) as HTMLButtonElement;

        for (const label of ['Add to Map', 'Download GeoJSON', 'Download CSV', 'Spreadsheet']) {
          await act(async () => {
            findAsideBtn(label).click();
            await new Promise((r) => setTimeout(r, 25));
          });
        }

        assert.equal(
          fetchCount,
          1,
          'Actions should reuse the complete 4-row preview cache without redundant network calls',
        );
        assert.equal(addCalls[0]?.count, 4);
        assert.equal(spreadsheetCalls[0]?.count, 4);
      },
    );
  });

  it('disables Download GeoJSON with CSV/Spreadsheet tooltip for tabular datasets and exports CSV via f=json', async () => {
    const requestedTargets: string[] = [];
    await withModalDom(
      async (url) => {
        const decoded = decodeURIComponent(url.replace('/api/proxy?url=', ''));
        requestedTargets.push(decoded);
        const limit = Number(new URL(decoded).searchParams.get('resultRecordCount'));
        return new Response(
          JSON.stringify({
            features: Array.from({ length: limit }, (_, idx) => ({
              attributes: { OBJECTID: idx + 1, OFFICIAL_SUBURB: 'SEA POINT', GV2025_VAL: 6400000 },
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      async ({ doc, act, getToasts }) => {
        const valuationsCard = findCardByTitle(doc, 'Municipal Valuations Roll');
        const titleBtn = valuationsCard.querySelector('h3 button') as HTMLButtonElement | null;
        assert.ok(titleBtn);

        await act(async () => {
          titleBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        const aside = doc.querySelector('aside');
        assert.ok(aside, 'Expected inspector aside pane');
        const geoJsonBtn = Array.from(aside.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Download GeoJSON'),
        ) as HTMLButtonElement | undefined;
        const csvBtn = Array.from(aside.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Download CSV'),
        ) as HTMLButtonElement | undefined;

        assert.ok(geoJsonBtn, 'Expected Download GeoJSON button');
        assert.ok(csvBtn, 'Expected Download CSV button');
        assert.equal(geoJsonBtn.disabled, true, 'Download GeoJSON must be disabled for tabular datasets');
        assert.match(geoJsonBtn.title, /CSV/i);
        assert.match(geoJsonBtn.title, /Spreadsheet/i);
        assert.equal(csvBtn.disabled, false, 'Download CSV must remain enabled for tabular datasets');

        await act(async () => {
          csvBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        assert.equal(requestedTargets.length, 2, 'CSV export should fetch 500 rows after 15-row preview');
        for (const target of requestedTargets) {
          assert.equal(target.includes('f=geojson'), false, 'Tabular dataset must never request f=geojson');
          assert.equal(target.includes('f=json'), true, 'Tabular dataset must request f=json');
          assert.equal(target.includes('returnGeometry=false'), true);
        }
        assert.equal(new URL(requestedTargets[1]).searchParams.get('resultRecordCount'), '500');
        assert.equal(getToasts()[0]?.variant, 'success');
        assert.match(String(getToasts()[0]?.description), /500 attribute rows/i);
      },
    );
  });

  it('wires Add Raster Layer in EarthEngineTab to onAddRasterLayer and toggles active state', async () => {
    await withModalDom(
      async (url) => {
        if (url.includes('/api/earth-engine/status')) {
          return new Response(
            JSON.stringify({
              configured: true,
              status: 'configured',
              provider: 'open-stac-cog',
              providerHost: 'planetarycomputer.microsoft.com',
              message: 'Open STAC & COG tile service active.',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      async ({ doc, act, getToasts, rasterCalls }) => {
        const eeTabTrigger = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Earth Engine'),
        ) as HTMLElement | undefined;
        assert.ok(eeTabTrigger, 'Expected Earth Engine tab trigger');

        await act(async () => {
          eeTabTrigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
          eeTabTrigger.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.match(doc.body.textContent ?? '', /Active \(Open STAC\)/);
        const addBtn = findButtonByText(doc, 'Add Raster Layer');
        assert.equal(addBtn.disabled, false);

        await act(async () => {
          addBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        assert.equal(rasterCalls.length, 1);
        assert.equal(rasterCalls[0].layerId, 'sentinel2-ndvi');
        assert.equal(
          rasterCalls[0].tileUrlTemplate,
          '/api/earth-engine/tiles/sentinel2-ndvi/{z}/{x}/{y}',
        );
        assert.equal(getToasts()[0]?.variant, 'success');
        assert.equal(getToasts()[0]?.title, 'Raster Layer Mounted');

        const removeBtn = findButtonByText(doc, 'Remove Layer');
        await act(async () => {
          removeBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });
        assert.equal(rasterCalls.length, 2);
        assert.equal(getToasts()[0]?.title, 'Raster Layer Removed');
      },
    );
  });

  it('shows degraded badge and disables Add Raster Layer when /api/earth-engine/status reports degraded', async () => {
    await withModalDom(
      async (url) => {
        if (url.includes('/api/earth-engine/status')) {
          return new Response(
            JSON.stringify({
              configured: false,
              status: 'degraded',
              message: 'Open STAC tile service via planetarycomputer.microsoft.com is degraded.',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      async ({ doc, act, rasterCalls }) => {
        const eeTabTrigger = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Earth Engine'),
        ) as HTMLElement | undefined;
        assert.ok(eeTabTrigger, 'Expected Earth Engine tab trigger');

        await act(async () => {
          eeTabTrigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
          eeTabTrigger.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.match(doc.body.textContent ?? '', /Partial Availability/);
        const unavailableBtn = findButtonByText(doc, 'Unavailable');
        assert.equal(unavailableBtn.disabled, true);
        assert.equal(rasterCalls.length, 0);
      },
    );
  });

  it('does not emit a success toast when onAddRasterLayer is not wired', async () => {
    await withModalDom(
      async (url) => {
        if (url.includes('/api/earth-engine/status')) {
          return new Response(
            JSON.stringify({
              configured: true,
              status: 'configured',
              message: 'Open STAC & COG tile service active.',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      async ({ doc, act, getToasts }) => {
        const eeTabTrigger = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Earth Engine'),
        ) as HTMLElement | undefined;
        assert.ok(eeTabTrigger);

        await act(async () => {
          eeTabTrigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
          eeTabTrigger.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        const addBtn = findButtonByText(doc, 'Add Raster Layer');
        await act(async () => {
          addBtn.click();
          await new Promise((r) => setTimeout(r, 25));
        });

        assert.equal(
          getToasts().some((t) => t.variant === 'success'),
          false,
          'Must never emit success toast when onAddRasterLayer is not provided',
        );
        assert.equal(getToasts()[0]?.variant, 'destructive');
      },
      { wireRasterCallback: false },
    );
  });
});
