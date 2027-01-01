/**
 * ============================================================
 * FILE: src/pages/app/__tests__/MunicipalServicesPages.unit.test.tsx
 * PURPOSE:
 *   Unit and component tests verifying municipal services pages
 *   (/app/services/billing, /app/services/valuations, /app/services/arrears),
 *   water kL vs electricity kWh units, loading/error states with retry,
 *   ?suburb= URL synchronization and /app/map?allotmentArea= navigation,
 *   Chart/Table toggles, client-side CSV exports, arrears layer registry
 *   entries + sidebar readiness gating, and zero leaked internal symbols.
 *
 * RESPONSIBILITIES:
 *   - Verify queryCctSuburbWaterBilling reads kL fields and returns unit 'kL'
 *   - Verify queryCctSuburbElectricityBilling reads kWh fields and returns unit 'kWh'
 *   - Verify cct_municipal_arrears and cct_prepaid_electricity exist in
 *     mapLayerRegistry and /app/services/arrears sidebar visibility is gated
 *   - Verify BillingExplorerPage loading skeletons, error retry, kL/kWh labels,
 *     ?suburb= hydration, Open in Map link, Chart/Table toggle, and CSV export
 *   - Verify BillingExplorerPage combobox open/close state, zero no-match flash,
 *     AbortController stale-response guard, partial-outage retry, and compact YAxis ticks
 *   - Verify ServicesValuationsPage Chart/Table toggle and CSV export
 *   - Verify ArrearsPrepaidPage, ArrearsPanel, and PrepaidPanel Chart/Table
 *     toggle and CSV export
 *   - Assert zero leaked engineering identifiers in rendered DOM text across
 *     all three pages
 *
 * ARCHITECTURE ROLE:
 *   Component and connector regression suite executed via `tsx --test` and
 *   discovered automatically by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/BillingExplorerPage, @/pages/app/ServicesValuationsPage,
 *     @/pages/app/services/ArrearsPrepaidPage
 *   - @/source_connectors/cctOpenDataClient, @/registry/mapLayerRegistry,
 *     @/config/routeManifest, @/utils/csvExport
 * ============================================================
 */

import { describe, it, afterEach, before } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import {
  queryCctMunicipalArrears,
  queryCctSuburbElectricityBilling,
  queryCctSuburbWaterBilling,
} from '@/source_connectors/cctOpenDataClient';
import { hasLayer, layerDataRights } from '@/registry/mapLayerRegistry';
import {
  APP_ROUTE_MANIFEST_BY_PATH,
  getSidebarGroups,
  isMunicipalArrearsServiceReady,
} from '@/config/routeManifest';
import { buildCsvContent } from '@/utils/csvExport';

let createRoot: typeof import('react-dom/client').createRoot;
let BillingExplorerPage: typeof import('@/pages/app/BillingExplorerPage').BillingExplorerPage;
let formatBillingAxisTick: typeof import('@/pages/app/BillingExplorerPage').formatBillingAxisTick;
let formatBillingTooltipValue: typeof import('@/pages/app/BillingExplorerPage').formatBillingTooltipValue;
let ServicesValuationsPage: typeof import('@/pages/app/ServicesValuationsPage').ServicesValuationsPage;
let ArrearsPrepaidPage: typeof import('@/pages/app/services/ArrearsPrepaidPage').ArrearsPrepaidPage;
let ArrearsPanel: typeof import('@/pages/app/services/ArrearsPrepaidPage').ArrearsPanel;
let PrepaidPanel: typeof import('@/pages/app/services/ArrearsPrepaidPage').PrepaidPanel;

const FORBIDDEN_DOM_SYMBOLS = [
  'mapLayerRegistry',
  'layerDataRights',
  'queryAllCctSuburbWards',
  'cctOpenDataClient',
  '/api/proxy',
  'sr-only',
] as const;

interface DomEnv {
  container: HTMLElement;
  downloadedFiles: Array<{ filename: string; content: string }>;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/services/billing'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url,
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    Element: g.Element,
    Document: g.Document,
    Window: g.Window,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    FocusEvent: g.FocusEvent,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.Element = dom.window.Element;
  g.Document = dom.window.Document;
  g.Window = dom.window.Window;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.ResizeObserver = MockResizeObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const blobTextByUrl = new Map<string, Promise<string>>();
  const downloadedFiles: Array<{ filename: string; content: string }> = [];
  let blobCounter = 0;

  URL.createObjectURL = ((blob: Blob) => {
    const objectUrl = `blob:test-${++blobCounter}`;
    blobTextByUrl.set(objectUrl, blob.text());
    return objectUrl;
  }) as typeof URL.createObjectURL;

  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;

  const origClick = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function clickSpy(this: HTMLAnchorElement) {
    const filename = this.getAttribute('download') ?? '';
    const href = this.getAttribute('href') ?? '';
    const promise = blobTextByUrl.get(href);
    if (promise) {
      void promise.then((content) => {
        downloadedFiles.push({ filename, content });
      });
    }
  };

  return {
    container: dom.window.document.getElementById('root')!,
    downloadedFiles,
    cleanup: () => {
      dom.window.HTMLAnchorElement.prototype.click = origClick;
      URL.createObjectURL = prev.createObjectURL;
      URL.revokeObjectURL = prev.revokeObjectURL;
      g.window = prev.window;
      g.document = prev.document;
      g.Element = prev.Element;
      g.Document = prev.Document;
      g.Window = prev.Window;
      g.HTMLElement = prev.HTMLElement;
      g.HTMLInputElement = prev.HTMLInputElement;
      g.SVGElement = prev.SVGElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.FocusEvent = prev.FocusEvent;
      g.ResizeObserver = prev.ResizeObserver;
      g.getComputedStyle = prev.getComputedStyle;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function assertNoLeakedSymbols(text: string, context: string) {
  for (const symbol of FORBIDDEN_DOM_SYMBOLS) {
    assert.ok(
      !text.includes(symbol),
      `Expected zero occurrences of "${symbol}" in rendered DOM text for ${context}`,
    );
  }
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const view = input.ownerDocument.defaultView!;
  const proto = Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value');
  proto?.set?.call(input, value);
  input.dispatchEvent(new view.Event('input', { bubbles: true }));
  input.dispatchEvent(new view.Event('change', { bubbles: true }));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Municipal services connectors, registry, and pages', () => {
  let env: DomEnv | null = null;
  let root: Root | null = null;
  const originalFetch = globalThis.fetch;

  before(async () => {
    const bootEnv = setupDom('http://localhost/app/services/billing');
    try {
      const reactDomClientMod = await import('react-dom/client');
      const billingMod = await import('@/pages/app/BillingExplorerPage');
      const valuationsMod = await import('@/pages/app/ServicesValuationsPage');
      const arrearsMod = await import('@/pages/app/services/ArrearsPrepaidPage');
      createRoot = reactDomClientMod.createRoot;
      BillingExplorerPage = billingMod.BillingExplorerPage;
      formatBillingAxisTick = billingMod.formatBillingAxisTick;
      formatBillingTooltipValue = billingMod.formatBillingTooltipValue;
      ServicesValuationsPage = valuationsMod.ServicesValuationsPage;
      ArrearsPrepaidPage = arrearsMod.ArrearsPrepaidPage;
      ArrearsPanel = arrearsMod.ArrearsPanel;
      PrepaidPanel = arrearsMod.PrepaidPanel;
    } finally {
      bootEnv.cleanup();
    }
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('registers cct_municipal_arrears and cct_prepaid_electricity and gates /app/services/arrears in sidebar', () => {
    assert.strictEqual(hasLayer('cct_municipal_arrears'), true);
    assert.strictEqual(hasLayer('cct_prepaid_electricity'), true);
    assert.strictEqual(layerDataRights('cct_municipal_arrears'), 'unverified');
    assert.strictEqual(layerDataRights('cct_prepaid_electricity'), 'unverified');
    assert.strictEqual(isMunicipalArrearsServiceReady(), false);

    const guestGroups = getSidebarGroups({ isAuthenticated: false }, 'general');
    const servicesPaths = guestGroups.find((g) => g.key === 'services')?.items.map((i) => i.fullPath) ?? [];
    assert.ok(!servicesPaths.includes('/app/services/arrears'));
    assert.ok(servicesPaths.includes('/app/services/billing'));
    assert.ok(servicesPaths.includes('/app/services/valuations'));

    const readyGroups = getSidebarGroups(
      { isAuthenticated: false, municipalArrearsReady: true },
      'general',
    );
    const readyPaths = readyGroups.find((g) => g.key === 'services')?.items.map((i) => i.fullPath) ?? [];
    assert.ok(readyPaths.includes('/app/services/arrears'));

    const billingEntry = APP_ROUTE_MANIFEST_BY_PATH['services/billing'];
    assert.ok(billingEntry?.description.includes('kL'));
    assert.ok(billingEntry?.description.includes('kWh'));
  });

  it('reads kilolitre fields with unit kL for water billing and kWh for electricity billing', async () => {
    env = setupDom('http://localhost/app/services/billing');
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('FeatureServer%2F8') || url.includes('FeatureServer/8')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            {
              properties: {
                PERIOD: '2026-08',
                CONSUMPTION_KL: 420.5,
                BILLED_AMOUNT_ZAR: 18500,
              },
            },
          ],
        });
      }
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          {
            properties: {
              PERIOD: '2026-08',
              CONSUMPTION_KWH: 125000,
              BILLED_AMOUNT_ZAR: 410000,
            },
          },
        ],
      });
    }) as typeof fetch;

    const water = await queryCctSuburbWaterBilling('Claremont');
    assert.strictEqual(water.unit, 'kL');
    assert.strictEqual(water.available, true);
    assert.strictEqual(water.points[0]?.consumptionKl, 420.5);
    assert.strictEqual(water.points[0]?.consumption, 420.5);
    assert.strictEqual(water.points[0]?.consumptionKwh, null);
    assert.strictEqual(water.points[0]?.billedAmountZar, 18500);

    const electricity = await queryCctSuburbElectricityBilling('Claremont');
    assert.strictEqual(electricity.unit, 'kWh');
    assert.strictEqual(electricity.available, true);
    assert.strictEqual(electricity.points[0]?.consumptionKwh, 125000);
    assert.strictEqual(electricity.points[0]?.consumption, 125000);
    assert.strictEqual(electricity.points[0]?.consumptionKl, null);

    const arrears = await queryCctMunicipalArrears();
    assert.strictEqual(arrears.state, 'UNAVAILABLE');
    assert.ok(!String(arrears.note ?? '').includes('layerDataRights'));
  });

  it('renders BillingExplorerPage with ?suburb= hydration, loading skeletons, kL/kWh units, Table toggle, CSV export, Open in Map link, and zero leaked symbols', async () => {
    env = setupDom('http://localhost/app/services/billing?suburb=Sea%20Point');

    let resolveBillingFetch: (() => void) | null = null;
    const billingGate = new Promise<void>((resolve) => {
      resolveBillingFetch = resolve;
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/suburbs')) {
        return jsonResponse({ suburbs: [], total: 0, page: 1, pageSize: 25, totalPages: 0 });
      }
      if (url.includes('FeatureServer%2F6') || url.includes('FeatureServer/6')) {
        return jsonResponse({ type: 'FeatureCollection', features: [{ properties: { WARD_NAME: 'Ward 54' } }] });
      }
      await billingGate;
      if (url.includes('FeatureServer%2F8') || url.includes('FeatureServer/8')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [
            { properties: { PERIOD: '2026-08', CONSUMPTION_KL: 312, BILLED_AMOUNT_ZAR: 14200 } },
          ],
        });
      }
      return jsonResponse({
        type: 'FeatureCollection',
        features: [
          { properties: { PERIOD: '2026-08', CONSUMPTION_KWH: 98500, BILLED_AMOUNT_ZAR: 325000 } },
        ],
      });
    }) as typeof fetch;

    let navigatedTo = '';
    function MapRouteProbe() {
      const loc = useLocation();
      navigatedTo = `${loc.pathname}${loc.search}`;
      return <div data-testid="map-probe">{navigatedTo}</div>;
    }

    root = createRoot(env.container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/app/services/billing?suburb=Sea%20Point']}>
          <Routes>
            <Route path="/app/services/billing" element={<BillingExplorerPage />} />
            <Route path="/app/map" element={<MapRouteProbe />} />
          </Routes>
        </MemoryRouter>,
      );
    });

    // Loading skeletons must be visible while series fetch is in flight
    const statusNode = env.container.querySelector('[role="status"][aria-busy="true"]');
    assert.ok(statusNode, 'Expected loading skeleton container while billing series is fetching');

    // Release billing fetch
    resolveBillingFetch?.();
    await flushMicrotasks(8);

    const renderedText = env.container.textContent ?? '';
    assert.ok(renderedText.includes('Sea Point'), 'Suburb should hydrate from ?suburb=');
    assert.ok(renderedText.includes('Consumption (kL)'), 'Water panel must label Consumption (kL)');
    assert.ok(renderedText.includes('Consumption (kWh)'), 'Electricity panel must label Consumption (kWh)');
    assertNoLeakedSymbols(renderedText, 'BillingExplorerPage (Chart view)');

    // Toggle to Table view
    const tableBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Table'),
    );
    assert.ok(tableBtn, 'Expected visible Table toggle button');
    await act(async () => {
      tableBtn.click();
    });

    const tableText = env.container.textContent ?? '';
    assert.ok(tableText.includes('Water (kL)'), 'Table view must include Water (kL) column');
    assert.ok(tableText.includes('Electricity (kWh)'), 'Table view must include Electricity (kWh) column');
    assert.ok(tableText.includes('2026-08'), 'Table view must render fetched period row');

    // Export CSV
    const exportBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Export CSV'),
    );
    assert.ok(exportBtn, 'Expected Export CSV button');
    await act(async () => {
      exportBtn.click();
    });
    await flushMicrotasks(4);

    assert.strictEqual(env.downloadedFiles.length, 1);
    assert.strictEqual(env.downloadedFiles[0].filename, 'sea-point-municipal-billing.csv');
    assert.ok(env.downloadedFiles[0].content.includes('Water consumption (kL)'));
    assert.ok(env.downloadedFiles[0].content.includes('2026-08,98500,325000,312,14200'));

    // Open in Map with active suburb
    const mapBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Open in Map'),
    );
    assert.ok(mapBtn, 'Expected Open in Map button');
    await act(async () => {
      mapBtn.click();
    });
    assert.strictEqual(navigatedTo, '/app/map?allotmentArea=Sea%20Point');
  });

  it('shows an error alert with Retry on BillingExplorerPage when billing fetches fail and recovers on retry', async () => {
    env = setupDom('http://localhost/app/services/billing?suburb=Claremont');
    let shouldFail = true;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/suburbs')) {
        return jsonResponse({ suburbs: [], total: 0, page: 1, pageSize: 25, totalPages: 0 });
      }
      if (url.includes('FeatureServer%2F6') || url.includes('FeatureServer/6')) {
        return jsonResponse({ type: 'FeatureCollection', features: [] });
      }
      if (shouldFail) {
        return new Response('Upstream unavailable', { status: 400 });
      }
      if (url.includes('FeatureServer%2F8') || url.includes('FeatureServer/8')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [{ properties: { PERIOD: '2026-09', CONSUMPTION_KL: 500, BILLED_AMOUNT_ZAR: 21000 } }],
        });
      }
      return jsonResponse({
        type: 'FeatureCollection',
        features: [{ properties: { PERIOD: '2026-09', CONSUMPTION_KWH: 110000, BILLED_AMOUNT_ZAR: 380000 } }],
      });
    }) as typeof fetch;

    root = createRoot(env.container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/app/services/billing?suburb=Claremont']}>
          <BillingExplorerPage />
        </MemoryRouter>,
      );
    });
    await flushMicrotasks(8);

    const alertNode = env.container.querySelector('[role="alert"]');
    assert.ok(alertNode, 'Expected error alert when billing fetches fail');
    const retryBtn = Array.from(alertNode.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    assert.ok(retryBtn, 'Expected Retry button inside error alert');

    shouldFail = false;
    await act(async () => {
      retryBtn.click();
    });
    await flushMicrotasks(8);

    assert.strictEqual(env.container.querySelector('[role="alert"]'), null);
    assert.ok((env.container.textContent ?? '').includes('Consumption (kL)'));
  });

  it('collapses suburb listbox on selection, skips redundant /api/suburbs fetch, never flashes no-match, and closes on Escape or outside click', async () => {
    env = setupDom('http://localhost/app/services/billing');
    const suburbRequests: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/suburbs')) {
        suburbRequests.push(url);
        const search = new URL(url, 'http://localhost').searchParams.get('search') ?? '';
        if (search.toLowerCase().includes('sea')) {
          return jsonResponse({
            suburbs: [
              {
                suburb: 'Sea Point',
                medianValueZar: 4500000,
                propertyCount: 1200,
              },
            ],
            total: 1,
            page: 1,
            pageSize: 25,
            totalPages: 1,
          });
        }
        return jsonResponse({ suburbs: [], total: 0, page: 1, pageSize: 25, totalPages: 0 });
      }
      if (url.includes('FeatureServer%2F6') || url.includes('FeatureServer/6')) {
        return jsonResponse({ type: 'FeatureCollection', features: [] });
      }
      if (url.includes('FeatureServer%2F8') || url.includes('FeatureServer/8')) {
        return jsonResponse({
          type: 'FeatureCollection',
          features: [{ properties: { PERIOD: '2026-08', CONSUMPTION_KL: 312, BILLED_AMOUNT_ZAR: 14200 } }],
        });
      }
      return jsonResponse({
        type: 'FeatureCollection',
        features: [{ properties: { PERIOD: '2026-08', CONSUMPTION_KWH: 98500, BILLED_AMOUNT_ZAR: 325000 } }],
      });
    }) as typeof fetch;

    let currentSearch = '';
    function LocationProbe() {
      const loc = useLocation();
      currentSearch = loc.search;
      return null;
    }

    root = createRoot(env.container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/app/services/billing']}>
          <LocationProbe />
          <BillingExplorerPage />
        </MemoryRouter>,
      );
    });
    await flushMicrotasks(4);

    // Listbox must be collapsed initially
    const combobox = env.container.querySelector('input[role="combobox"]') as HTMLInputElement | null;
    assert.ok(combobox, 'Expected suburb input with role="combobox"');
    assert.strictEqual(combobox.getAttribute('aria-expanded'), 'false');
    assert.strictEqual(env.container.querySelector('[role="listbox"]'), null);
    assert.strictEqual(suburbRequests.length, 0, 'Closed picker should not fetch /api/suburbs on mount');

    // Type "Sea" into combobox -> opens listbox, no premature "No suburbs match" during debounce
    await act(async () => {
      setNativeInputValue(combobox, 'Sea');
    });
    assert.strictEqual(combobox.getAttribute('aria-expanded'), 'true');
    assert.ok(env.container.querySelector('[role="listbox"]'), 'Expected listbox to open when typing');
    assert.ok(
      !(env.container.textContent ?? '').includes('No suburbs match'),
      'Must not flash "No suburbs match" while debounce timer is pending',
    );

    // Wait past 300ms debounce for /api/suburbs response
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 360));
    });
    await flushMicrotasks(4);

    assert.strictEqual(suburbRequests.length, 1);
    const optionBtn = Array.from(env.container.querySelectorAll('[role="option"]')).find((el) =>
      el.textContent?.includes('Sea Point'),
    ) as HTMLButtonElement | undefined;
    assert.ok(optionBtn, 'Expected Sea Point option in listbox');

    // Click option -> collapses listbox, updates ?suburb=, never flashes no-match, skips redundant fetch
    await act(async () => {
      optionBtn.click();
    });
    assert.strictEqual(env.container.querySelector('[role="listbox"]'), null, 'Listbox must collapse immediately on selection');
    assert.strictEqual(combobox.getAttribute('aria-expanded'), 'false');
    assert.ok(
      currentSearch.includes('suburb=Sea+Point') || currentSearch.includes('suburb=Sea%20Point'),
      `Expected ?suburb= URL param to update, got "${currentSearch}"`,
    );
    assert.ok(
      !(env.container.textContent ?? '').includes('No suburbs match'),
      'Must not flash "No suburbs match" immediately after selection',
    );

    // Wait past 300ms debounce window to confirm no redundant fetch or delayed no-match flash
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 360));
    });
    await flushMicrotasks(4);
    assert.strictEqual(
      suburbRequests.length,
      1,
      'Selecting a suburb must not trigger a redundant /api/suburbs fetch',
    );
    assert.ok(
      !(env.container.textContent ?? '').includes('No suburbs match'),
      'Must not render "No suburbs match" after selection settles',
    );

    // Focus opens picker; Escape closes it
    await act(async () => {
      combobox.focus();
      combobox.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
    });
    assert.ok(env.container.querySelector('[role="listbox"]'), 'Expected listbox to open on focus');
    await act(async () => {
      combobox.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    assert.strictEqual(env.container.querySelector('[role="listbox"]'), null, 'Expected Escape to close listbox');

    // Focus opens picker; outside click closes it
    await act(async () => {
      combobox.blur();
      combobox.focus();
      combobox.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
    });
    assert.ok(env.container.querySelector('[role="listbox"]'));
    await act(async () => {
      document.body.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true }));
    });
    assert.strictEqual(env.container.querySelector('[role="listbox"]'), null, 'Expected outside click to close listbox');
  });

  it('aborts prior /api/suburbs requests on rapid queries so stale responses cannot overwrite newer results', async () => {
    env = setupDom('http://localhost/app/services/billing');

    let firstSignal: AbortSignal | undefined;
    let resolveFirstFetch: ((res: Response) => void) | null = null;
    let fetchCount = 0;

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/suburbs')) {
        fetchCount += 1;
        const search = new URL(url, 'http://localhost').searchParams.get('search') ?? '';
        if (search === 'Cl') {
          firstSignal = init?.signal ?? undefined;
          return new Promise<Response>((resolve) => {
            resolveFirstFetch = resolve;
          });
        }
        return Promise.resolve(
          jsonResponse({
            suburbs: [{ suburb: 'Sea Point', medianValueZar: 4500000, propertyCount: 1200 }],
            total: 1,
            page: 1,
            pageSize: 25,
            totalPages: 1,
          }),
        );
      }
      return Promise.resolve(jsonResponse({ type: 'FeatureCollection', features: [] }));
    }) as typeof fetch;

    root = createRoot(env.container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/app/services/billing']}>
          <BillingExplorerPage />
        </MemoryRouter>,
      );
    });

    const combobox = env.container.querySelector('input[role="combobox"]') as HTMLInputElement;

    // Start first search "Cl" and wait past debounce so fetch #1 is in flight
    await act(async () => {
      setNativeInputValue(combobox, 'Cl');
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    assert.strictEqual(fetchCount, 1);
    assert.ok(firstSignal, 'Expected AbortSignal to be passed to /api/suburbs fetch');
    assert.strictEqual(firstSignal.aborted, false);

    // Type newer query "Sea" -> must abort first request immediately
    await act(async () => {
      setNativeInputValue(combobox, 'Sea');
    });
    assert.strictEqual(firstSignal.aborted, true, 'Expected prior in-flight /api/suburbs request to be aborted');

    // Wait for second request to complete
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 360));
    });
    await flushMicrotasks(4);
    assert.strictEqual(fetchCount, 2);
    assert.ok((env.container.textContent ?? '').includes('Sea Point'));

    // Resolve stale first response late -> must NOT overwrite Sea Point
    await act(async () => {
      resolveFirstFetch?.(
        jsonResponse({
          suburbs: [{ suburb: 'Claremont', medianValueZar: 3800000, propertyCount: 900 }],
          total: 1,
          page: 1,
          pageSize: 25,
          totalPages: 1,
        }),
      );
    });
    await flushMicrotasks(4);

    const optionsText = Array.from(env.container.querySelectorAll('[role="option"]'))
      .map((el) => el.textContent ?? '')
      .join(',');
    assert.ok(optionsText.includes('Sea Point'), 'Expected Sea Point to remain active');
    assert.ok(!optionsText.includes('Claremont'), 'Stale response must not overwrite newer suggestion list');
  });

  it('keeps healthy electricity panels visible and retries failed water panels on partial utility outage', async () => {
    env = setupDom('http://localhost/app/services/billing?suburb=Sea%20Point');
    let waterShouldFail = true;
    let electricityFetchCount = 0;
    let waterFetchCount = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/suburbs')) {
        return jsonResponse({ suburbs: [], total: 0, page: 1, pageSize: 25, totalPages: 0 });
      }
      if (url.includes('FeatureServer%2F6') || url.includes('FeatureServer/6')) {
        return jsonResponse({ type: 'FeatureCollection', features: [] });
      }
      if (url.includes('FeatureServer%2F8') || url.includes('FeatureServer/8')) {
        waterFetchCount += 1;
        if (waterShouldFail) {
          return new Response('Water billing upstream error', { status: 400 });
        }
        return jsonResponse({
          type: 'FeatureCollection',
          features: [{ properties: { PERIOD: '2026-08', CONSUMPTION_KL: 312, BILLED_AMOUNT_ZAR: 14200 } }],
        });
      }
      electricityFetchCount += 1;
      return jsonResponse({
        type: 'FeatureCollection',
        features: [{ properties: { PERIOD: '2026-08', CONSUMPTION_KWH: 98500, BILLED_AMOUNT_ZAR: 325000 } }],
      });
    }) as typeof fetch;

    root = createRoot(env.container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/app/services/billing?suburb=Sea%20Point']}>
          <BillingExplorerPage />
        </MemoryRouter>,
      );
    });
    await flushMicrotasks(8);

    // Must NOT render full-section error alert when electricity succeeded
    assert.strictEqual(
      env.container.querySelector('[role="alert"]'),
      null,
      'Single-utility outage should not replace healthy panels with full-section alert',
    );
    assert.strictEqual(electricityFetchCount, 1);
    assert.strictEqual(waterFetchCount, 1);

    const textBeforeRetry = env.container.textContent ?? '';
    assert.ok(textBeforeRetry.includes('98') && textBeforeRetry.includes('kWh'), 'Healthy electricity summary must render');

    // Water panels must expose inline Retry buttons
    const waterRetryButtons = Array.from(
      env.container.querySelectorAll('[data-availability="unavailable"] button'),
    ).filter((b) => b.textContent?.includes('Retry')) as HTMLButtonElement[];
    assert.ok(
      waterRetryButtons.length >= 2,
      `Expected Retry button on both failed water panels, found ${waterRetryButtons.length}`,
    );

    // Fix water upstream and click Retry -> reloads only water without re-fetching or clearing electricity
    waterShouldFail = false;
    await act(async () => {
      waterRetryButtons[0].click();
    });
    await flushMicrotasks(8);

    assert.strictEqual(electricityFetchCount, 1, 'Retrying water must not re-fetch healthy electricity series');
    assert.strictEqual(waterFetchCount, 2, 'Retrying water must re-fetch water series');

    const remainingUnavailableRetries = Array.from(
      env.container.querySelectorAll('[data-availability="unavailable"] button'),
    ).filter((b) => b.textContent?.includes('Retry'));
    assert.strictEqual(remainingUnavailableRetries.length, 0, 'Water error Retry buttons should clear after recovery');
    assert.ok((env.container.textContent ?? '').includes('312 kL'), 'Recovered water KPI should render');
  });

  it('formats compact Y-axis ticks for ZAR, kWh, and kL while preserving full precision for tooltips', () => {
    assert.strictEqual(formatBillingAxisTick(325000, 'ZAR'), 'R 325k');
    assert.strictEqual(formatBillingAxisTick(1200000, 'ZAR'), 'R 1.2M');
    assert.strictEqual(formatBillingAxisTick(98500, 'kWh'), '98.5k');
    assert.strictEqual(formatBillingAxisTick(1200000, 'kWh'), '1.2M');
    assert.strictEqual(formatBillingAxisTick(2000000, 'kL'), '2M');
    assert.strictEqual(formatBillingAxisTick(312, 'kL'), '312');
    assert.strictEqual(formatBillingAxisTick(0, 'kWh'), '0');

    // Tooltips must still preserve full precision
    const tooltipKwh = formatBillingTooltipValue(98500, 'kWh');
    assert.ok(tooltipKwh.includes('98') && tooltipKwh.includes('500') && tooltipKwh.includes('kWh'));
    const tooltipZar = formatBillingTooltipValue(325000, 'ZAR');
    assert.ok(tooltipZar.includes('325') && tooltipZar.includes('000'));
  });

  it('renders ServicesValuationsPage with Chart/Table toggles, CSV exports, and zero leaked symbols', async () => {
    env = setupDom('http://localhost/app/services/valuations');

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('Valuations_Suburbs')) {
        return jsonResponse({
          features: [
            {
              attributes: {
                OBJECTID: 1,
                OFFICIAL_SUBURB: 'Claremont',
                GV2025_VAL: 3500000,
                GV2022_VAL: 2900000,
                MED_LAND_EXTENT_m2: 650,
                NUM_RES_PROP: 2400,
              },
            },
          ],
        });
      }
      if (url.includes('Building_Plan_Approvals')) {
        return jsonResponse({ count: 120 });
      }
      return jsonResponse({ features: [] });
    }) as typeof fetch;

    root = createRoot(env.container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/app/services/valuations']}>
          <ServicesValuationsPage />
        </MemoryRouter>,
      );
    });
    await flushMicrotasks(8);

    const text = env.container.textContent ?? '';
    assertNoLeakedSymbols(text, 'ServicesValuationsPage');

    const tableButtons = Array.from(env.container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Table'),
    );
    assert.strictEqual(tableButtons.length, 2, 'Expected Table toggles on both valuation panels');
    await act(async () => {
      tableButtons[0].click();
      tableButtons[1].click();
    });

    assert.ok((env.container.textContent ?? '').includes('R2 000 000 – R4 000 000'));

    const exportButtons = Array.from(env.container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Export CSV'),
    );
    assert.strictEqual(exportButtons.length, 2, 'Expected Export CSV buttons on both valuation panels');
    await act(async () => {
      exportButtons[0].click();
      exportButtons[1].click();
    });
    await flushMicrotasks(4);

    assert.strictEqual(env.downloadedFiles.length, 2);
    assert.strictEqual(env.downloadedFiles[0].filename, 'capewise-gv2025-valuation-bands.csv');
    assert.ok(env.downloadedFiles[0].content.includes('Valuation band (ZAR),Suburbs on roll'));
    assert.strictEqual(env.downloadedFiles[1].filename, 'capewise-building-plan-approvals.csv');
    assert.ok(env.downloadedFiles[1].content.includes('Year,Building-plan approvals,Status'));
  });

  it('renders ArrearsPrepaidPage with zero leaked symbols and supports Chart/Table toggles + CSV exports on live panels', async () => {
    env = setupDom('http://localhost/app/services/arrears');

    root = createRoot(env.container);
    await act(async () => {
      root!.render(
        <MemoryRouter initialEntries={['/app/services/arrears']}>
          <ArrearsPrepaidPage />
        </MemoryRouter>,
      );
    });
    await flushMicrotasks(4);

    assertNoLeakedSymbols(env.container.textContent ?? '', 'ArrearsPrepaidPage');

    const recoveryLinks = Array.from(env.container.querySelectorAll('a')).map((anchor) => ({
      href: anchor.getAttribute('href'),
      text: anchor.textContent?.trim(),
      className: anchor.getAttribute('class') ?? '',
    }));
    const expectedRecoveryLinks = [
      { href: '/app/services/billing', text: 'Municipal Billing' },
      { href: '/app/services/valuations', text: 'Valuation Services' },
      { href: '/app/suburbs', text: 'Suburbs & Areas' },
      { href: '/sources', text: 'Source Catalog' },
    ];
    for (const expected of expectedRecoveryLinks) {
      const match = recoveryLinks.find(
        (link) => link.href === expected.href && link.text === expected.text,
      );
      assert.ok(
        match,
        `Expected RightsWithheldPanel recovery link "${expected.text}" pointing to ${expected.href}`,
      );
      assert.ok(
        match.className.includes('min-h-[44px]'),
        `Expected recovery link "${expected.text}" to maintain >=44px touch target height`,
      );
    }

    // Exercise live ArrearsPanel and PrepaidPanel Chart/Table toggles + CSV export
    await act(async () => {
      root!.render(
        <div>
          <ArrearsPanel
            result={{
              data: [
                {
                  suburb: 'Claremont',
                  serviceType: 'Water',
                  ageingBucket: '90+ days',
                  amountZar: 125000,
                  accountCount: 42,
                  period: '2026-09',
                },
              ],
              state: 'LIVE',
              retrievedAt: '2026-12-30T00:00:00Z',
              sourceAttribution: 'City of Cape Town Open Data Portal',
              note: null,
              error: null,
            }}
            panelState={{ status: 'live', error: null }}
            onRetry={() => {}}
          />
          <PrepaidPanel
            result={{
              data: [
                {
                  suburb: 'Claremont',
                  tariff: 'Domestic',
                  month: '2026-11',
                  salesZar: 890000,
                  unitsKwh: 265000,
                  transactionCount: 1450,
                },
              ],
              state: 'LIVE',
              retrievedAt: '2026-12-30T00:00:00Z',
              sourceAttribution: 'City of Cape Town Open Data Portal',
              note: null,
              error: null,
            }}
            panelState={{ status: 'live', error: null }}
            onRetry={() => {}}
          />
        </div>,
      );
    });

    assertNoLeakedSymbols(env.container.textContent ?? '', 'ArrearsPanel & PrepaidPanel');

    const tableButtons = Array.from(env.container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Table'),
    );
    assert.strictEqual(tableButtons.length, 2);
    await act(async () => {
      tableButtons[0].click();
      tableButtons[1].click();
    });

    const tableText = env.container.textContent ?? '';
    assert.ok(tableText.includes('90+ days'));
    assert.ok(tableText.includes('Domestic'));

    const exportButtons = Array.from(env.container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Export CSV'),
    );
    assert.strictEqual(exportButtons.length, 2);
    await act(async () => {
      exportButtons[0].click();
      exportButtons[1].click();
    });
    await flushMicrotasks(4);

    assert.strictEqual(env.downloadedFiles.length, 2);
    assert.strictEqual(env.downloadedFiles[0].filename, 'capewise-municipal-arrears.csv');
    assert.ok(env.downloadedFiles[0].content.includes('Claremont,Water,90+ days,125000,42,2026-09'));
    assert.strictEqual(env.downloadedFiles[1].filename, 'capewise-prepaid-electricity-sales.csv');
    assert.ok(env.downloadedFiles[1].content.includes('Claremont,Domestic,890000,265000,1450,2026-11'));
  });

  it('escapes commas, quotes, and formula prefixes safely in CSV output', () => {
    const csv = buildCsvContent(
      ['Suburb', 'Value', 'Note'],
      [['Sea Point, Ward 54', -42.5, '=SUM(A1:A2)']],
    );
    assert.strictEqual(
      csv,
      'Suburb,Value,Note\r\n"Sea Point, Ward 54",-42.5,\'=SUM(A1:A2)\r\n',
    );
  });
});
