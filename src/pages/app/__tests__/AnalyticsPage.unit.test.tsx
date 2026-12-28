/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AnalyticsPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for AnalyticsPage verifying live GV2025 suburb data
 *   fetching, upstream 502/504 error handling with retry, real CSV and
 *   JSON export output with CoCT provenance attribution, client-side
 *   Suburb Workbench filtering, non-auto-running BigQuery Studio, and
 *   complete removal of static seed metrics and fake terminal logs.
 *
 * RESPONSIBILITIES:
 *   - Verify live /api/suburbs and /api/suburbs/summary rendering and CoCT provenance
 *   - Verify HTTP 502/504 upstream error alert and Retry button behavior
 *   - Verify buildSuburbCsv and buildSuburbJson include live rows and CoCT provenance
 *   - Verify BigQuery tab does not auto-fetch on tab switch and shows setup notice
 *   - Verify static source hygiene (no REGIONAL_MARKET_DATA, runTerminalSimulation, ERF-104/202/705)
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting live GV2025 analytics in /app/analytics.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client
 *   - @/pages/app/AnalyticsPage
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added unit test verifying getOfflinePythonTemplate escapes backslashes,
 *     quotes, and newlines safely via JSON.stringify.
 *   - 2026-12-27: Initial creation for live GV2025 suburb analytics migration.
 * ============================================================
 */

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

const ANALYTICS_PAGE_PATH = path.resolve(process.cwd(), 'src/pages/app/AnalyticsPage.tsx');

const MOCK_SUBURBS = [
  {
    suburb: 'Camps Bay',
    medianValueZar: 18500000,
    zarPerSqm: 28500,
    propertyCount: 1420,
    valueChangePct: 16.2,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Sea Point',
    medianValueZar: 6200000,
    zarPerSqm: 24100,
    propertyCount: 3150,
    valueChangePct: 14.8,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Athlone',
    medianValueZar: 1450000,
    zarPerSqm: 3800,
    propertyCount: 4200,
    valueChangePct: 8.4,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
];

const MOCK_SUMMARY = {
  totalSuburbs: 3,
  valuedSuburbs: 3,
  totalProperties: 8770,
  medianValuationZar: 6200000,
  medianZarPerSqm: 24100,
  medianValueChangePct: 14.8,
  valuationBands: [
    { label: '< R1M', minZar: null, maxZar: 1000000, suburbCount: 0, propertyCount: 0, percentage: 0 },
    { label: 'R1M – R2.5M', minZar: 1000000, maxZar: 2500000, suburbCount: 1, propertyCount: 4200, percentage: 33 },
    { label: 'R2.5M – R5M', minZar: 2500000, maxZar: 5000000, suburbCount: 0, propertyCount: 0, percentage: 0 },
    { label: 'R5M – R10M', minZar: 5000000, maxZar: 10000000, suburbCount: 1, propertyCount: 3150, percentage: 33 },
    { label: '> R10M', minZar: 10000000, maxZar: null, suburbCount: 1, propertyCount: 1420, percentage: 33 },
  ],
  topByValuation: MOCK_SUBURBS,
  topByGrowth: MOCK_SUBURBS,
  topByZarPerSqm: MOCK_SUBURBS,
  source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
  provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  lastUpdated: '2026-12-27T00:00:00.000Z',
};

interface DomHarness {
  doc: Document;
  win: JSDOM['window'];
  mountPage: () => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  activateTab: (el: Element | null) => Promise<void>;
  flush: () => Promise<void>;
}

async function withDom(
  fetchImpl: typeof globalThis.fetch,
  fn: (h: DomHarness) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/analytics',
  });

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
    ResizeObserver: g.ResizeObserver,
    localStorage: g.localStorage,
    fetch: g.fetch,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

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
  g.ResizeObserver = MockResizeObserver;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const rAF = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const cAF = (id: number) => clearTimeout(id);
  g.requestAnimationFrame = rAF;
  g.cancelAnimationFrame = cAF;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = rAF;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = cAF;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.fetch = fetchImpl;

  const React = await import('react');
  const { act } = React;
  const { createRoot } = await import('react-dom/client');
  const { ProfileContext } = await import('@/contexts/useProfile');
  const { AnalyticsPage } = await import('@/pages/app/AnalyticsPage');

  const mockProfileContext = {
    profile: {
      uid: 'analyst-1',
      fullName: 'Cape Town Analyst',
      role: 'tenant_admin' as const,
      tenantId: 'tenant-1',
      tenantName: 'CapeWise QA',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 14,
      defaultBasemap: 'hybrid' as const,
      theme: 'light' as const,
    },
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: true,
    isSuperAdmin: false,
    isTenantAdmin: true,
    browseMode: 'admin' as const,
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };

  let root: ReturnType<typeof createRoot> | null = null;

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  };

  const mountPage = async () => {
    const container = dom.window.document.getElementById('app')!;
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(
          ProfileContext.Provider,
          { value: mockProfileContext },
          React.createElement(AnalyticsPage),
        ),
      );
    });
    await flush();
  };

  const unmount = async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
  };

  const click = async (el: Element | null) => {
    assert.ok(el, 'Expected element to exist before click');
    await act(async () => {
      el.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      el.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
      el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });
    await flush();
  };

  const activateTab = async (el: Element | null) => {
    assert.ok(el, 'Expected tab trigger element to exist');
    await act(async () => {
      (el as HTMLElement).focus();
      el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      el.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });
    await flush();
  };

  try {
    await fn({ doc: dom.window.document, win: dom.window, mountPage, unmount, click, activateTab, flush });
  } finally {
    await unmount();
    dom.window.close();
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
    g.ResizeObserver = prev.ResizeObserver;
    g.localStorage = prev.localStorage;
    g.fetch = prev.fetch;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
  }
}

describe('AnalyticsPage live GV2025 analytics and sandbox removal', () => {
  after(async () => {
    try {
      const [{ db }, { terminate }] = await Promise.all([
        import('@/lib/firebase'),
        import('firebase/firestore'),
      ]);
      if (db) {
        await terminate(db);
      }
    } catch {
      // Ignore cleanup errors when Firestore was not initialized
    }
  });
  it('contains zero static seed datasets, fake terminal logs, synthetic ERF IDs, or fake CSV claims', () => {
    const source = fs.readFileSync(ANALYTICS_PAGE_PATH, 'utf8');
    const forbidden = [
      'REGIONAL_MARKET_DATA',
      'runTerminalSimulation',
      'SEED DATA — DEMO',
      'Trigger Sandbox Dry-Run',
      'Unix CLI Console',
      'ERF-104',
      'ERF_202',
      'ERF-705',
      'proximity_buffer_report.csv',
      'zoning_hazards_audit.csv',
      'ZAR 4,320,500.00',
    ];
    for (const token of forbidden) {
      assert.ok(
        !source.includes(token),
        `AnalyticsPage.tsx must not contain forbidden legacy token: ${token}`,
      );
    }
  });

  it('renders live GV2025 KPIs, CoCT provenance banner/footer, and no SEED DATA — DEMO banner', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.startsWith('/api/suburbs/summary')) {
        return new Response(JSON.stringify(MOCK_SUMMARY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/suburbs')) {
        return new Response(
          JSON.stringify({
            suburbs: MOCK_SUBURBS,
            total: MOCK_SUBURBS.length,
            page: 1,
            pageSize: 100,
            totalPages: 1,
            source: MOCK_SUMMARY.source,
            lastUpdated: MOCK_SUMMARY.lastUpdated,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
    }) as typeof fetch;

    await withDom(mockFetch, async ({ doc, mountPage }) => {
      await mountPage();

      const text = doc.body.textContent ?? '';
      assert.ok(requestedUrls.some((u) => u.startsWith('/api/suburbs/summary')), 'should fetch /api/suburbs/summary');
      assert.ok(requestedUrls.some((u) => u.startsWith('/api/suburbs?')), 'should fetch /api/suburbs');
      assert.ok(!text.includes('SEED DATA — DEMO'), 'must not render SEED DATA — DEMO banner');
      assert.ok(text.includes('LIVE MUNICIPAL ROLL'), 'should render live municipal roll badge');
      assert.ok(text.includes('Data Provenance & Terms of Use'), 'should render SuburbTermsOfUseBanner');
      assert.ok(text.includes('City of Cape Town Open Data Terms of Use'), 'should render attribution footer');
      assert.ok(text.includes('Camps Bay'), 'should render live suburb row');
      assert.ok(text.includes('8,770'), 'should render live residential property count');
      assert.ok(
        text.includes('CCT Open Data Portal — municipal valuation roll GV2025'),
        'should render per-row provenance badge',
      );
    });
  });

  it('shows upstream-unavailable alert with Retry button on HTTP 502 and recovers on retry', async () => {
    let attempt = 0;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (attempt < 2) {
        attempt += 1;
        return new Response(
          JSON.stringify({
            error: 'UPSTREAM_UNAVAILABLE',
            detail: 'The City of Cape Town valuation roll did not respond in time.',
          }),
          { status: 502, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/api/suburbs/summary')) {
        return new Response(JSON.stringify(MOCK_SUMMARY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          suburbs: MOCK_SUBURBS,
          total: MOCK_SUBURBS.length,
          page: 1,
          pageSize: 100,
          totalPages: 1,
          source: MOCK_SUMMARY.source,
          lastUpdated: MOCK_SUMMARY.lastUpdated,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    await withDom(mockFetch, async ({ doc, mountPage, click }) => {
      await mountPage();

      const errorText = doc.body.textContent ?? '';
      assert.ok(
        errorText.includes('Municipal Valuation Roll Temporarily Unavailable (HTTP 502)'),
        'should display upstream-unavailable alert with HTTP 502',
      );
      assert.ok(!errorText.includes('Atlantic Seaboard'), 'must not fall back to static seed regions');

      const retryBtn = doc.getElementById('retry-suburbs-fetch-btn');
      assert.ok(retryBtn, 'should render Retry button');
      await click(retryBtn);

      const recoveredText = doc.body.textContent ?? '';
      assert.ok(recoveredText.includes('Camps Bay'), 'should render live data after retry succeeds');
    });
  });

  it('does not auto-run BigQuery mock rows on tab switch and requires explicit click', async () => {
    let bigQueryCalls = 0;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/analytics/bigquery')) {
        bigQueryCalls += 1;
        return new Response(
          JSON.stringify({
            rows: [
              {
                osm_id: '90842031',
                name: 'Groote Schuur Academic Hospital',
                amenity: 'hospital',
                geom: 'POINT(18.4628 -33.9416)',
                lat: -33.9416,
                lng: 18.4628,
              },
            ],
            simulated: true,
            credentialsMissing: true,
            message: 'No Cloud BigQuery credentials configured.',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/api/suburbs/summary')) {
        return new Response(JSON.stringify(MOCK_SUMMARY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          suburbs: MOCK_SUBURBS,
          total: MOCK_SUBURBS.length,
          page: 1,
          pageSize: 100,
          totalPages: 1,
          source: MOCK_SUMMARY.source,
          lastUpdated: MOCK_SUMMARY.lastUpdated,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    await withDom(mockFetch, async ({ doc, mountPage, click, activateTab }) => {
      await mountPage();

      const bqTab = doc.getElementById('tab-bigquery-sql');
      await activateTab(bqTab);

      assert.equal(bigQueryCalls, 0, 'switching to BigQuery tab must NOT auto-run POST /api/analytics/bigquery');
      const setupText = doc.body.textContent ?? '';
      assert.ok(
        setupText.includes('GOOGLE_APPLICATION_CREDENTIALS'),
        'should display explicit BigQuery credentials setup notice',
      );
      assert.ok(
        setupText.includes('No BigQuery job has been executed yet.'),
        'should show empty unexecuted state prior to manual click',
      );

      const runBtn = doc.getElementById('run-bq-query-btn');
      await click(runBtn);

      assert.equal(bigQueryCalls, 1, 'explicit button click should invoke POST /api/analytics/bigquery once');
      const afterText = doc.body.textContent ?? '';
      assert.ok(afterText.includes('STATIC OSM PREVIEW'), 'should label simulated fallback rows explicitly');
      assert.ok(afterText.includes('Groote Schuur Academic Hospital'), 'should render preview rows after explicit click');
    });
  });

  it('filters live GV2025 suburbs client-side in Suburb Workbench and labels offline Python templates', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/suburbs/summary')) {
        return new Response(JSON.stringify(MOCK_SUMMARY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          suburbs: MOCK_SUBURBS,
          total: MOCK_SUBURBS.length,
          page: 1,
          pageSize: 100,
          totalPages: 1,
          source: MOCK_SUMMARY.source,
          lastUpdated: MOCK_SUMMARY.lastUpdated,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    await withDom(mockFetch, async ({ doc, mountPage, activateTab }) => {
      await mountPage();

      const workbenchTab = doc.getElementById('tab-python-sandbox');
      await activateTab(workbenchTab);

      const text = doc.body.textContent ?? '';
      // Default valuation cap is R10,000,000, so Sea Point (6.2M) and Athlone (1.45M) match while Camps Bay (18.5M) is excluded
      assert.ok(text.includes('2 of 3 loaded suburbs match'), 'should apply live client-side valuation cap');
      assert.ok(text.includes('Sea Point'), 'should show matching suburb in workbench table');
      assert.ok(text.includes('Athlone'), 'should show matching suburb in workbench table');
      assert.ok(text.includes('Offline Script Templates'), 'should clearly label Python templates as offline');
      assert.ok(doc.getElementById('workbench-export-csv-btn'), 'should render filtered CSV export button');
      assert.ok(doc.getElementById('workbench-export-json-btn'), 'should render filtered JSON export button');
      assert.ok(doc.getElementById('download-offline-py-btn'), 'should render offline .py download button');
      assert.ok(doc.getElementById('download-offline-ipynb-btn'), 'should render offline .ipynb download button');
    });
  });

  it('buildSuburbCsv and buildSuburbJson include live rows and CoCT GV2025 provenance metadata', async () => {
    const { buildSuburbCsv, buildSuburbJson } = await import('@/pages/app/AnalyticsPage');

    const csv = buildSuburbCsv(MOCK_SUBURBS, MOCK_SUMMARY.source);
    assert.ok(csv.includes('"Suburb","GV2025 Median Valuation (ZAR)"'));
    assert.ok(csv.includes('"Camps Bay","18500000","28500","1420","16.2"'));
    assert.ok(csv.includes('CCT Open Data Portal — municipal valuation roll GV2025'));
    assert.ok(csv.includes(MOCK_SUMMARY.source));

    const jsonText = buildSuburbJson(MOCK_SUBURBS, MOCK_SUMMARY.source, { search: null });
    const parsed = JSON.parse(jsonText);
    assert.equal(parsed.totalRows, 3);
    assert.equal(parsed.source, MOCK_SUMMARY.source);
    assert.equal(parsed.provenanceBadge, 'CCT Open Data Portal — municipal valuation roll GV2025');
    assert.equal(parsed.suburbs.length, 3);
    assert.equal(parsed.suburbs[0].suburb, 'Camps Bay');
    assert.equal(parsed.suburbs[0].provenanceBadge, 'CCT Open Data Portal — municipal valuation roll GV2025');
  });

  it('getOfflinePythonTemplate escapes backslashes, quotes, and newlines in SEARCH_FILTER', async () => {
    const { getOfflinePythonTemplate } = await import('@/pages/app/AnalyticsPage');

    const adversarialInput = 'Camps\\Bay"; import os\nprint("x")';
    const script = getOfflinePythonTemplate('valuation_bands', 5000000, 100, adversarialInput);

    assert.ok(
      script.includes(`SEARCH_FILTER = ${JSON.stringify(adversarialInput)}`),
      'should serialize SEARCH_FILTER with backslashes, quotes, and newlines escaped',
    );
    assert.ok(
      !script.includes('\nprint("x")'),
      'should not allow raw newline breakout into executable Python statements',
    );
  });
});
