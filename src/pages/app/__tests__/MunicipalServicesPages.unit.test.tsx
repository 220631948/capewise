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
import { createRoot, type Root } from 'react-dom/client';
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

let BillingExplorerPage: typeof import('@/pages/app/BillingExplorerPage').BillingExplorerPage;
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
    SVGElement: g.SVGElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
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
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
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
      g.SVGElement = prev.SVGElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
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
      const billingMod = await import('@/pages/app/BillingExplorerPage');
      const valuationsMod = await import('@/pages/app/ServicesValuationsPage');
      const arrearsMod = await import('@/pages/app/services/ArrearsPrepaidPage');
      BillingExplorerPage = billingMod.BillingExplorerPage;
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
