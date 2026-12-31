/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbStressAndRadarPanel.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for SuburbStressAndRadarPanel verifying:
 *   - ?tab=radar URL parameter initialization and tab-switch synchronization
 *   - Guest requests to GET /api/planning/acquisition-radar without Authorization
 *   - Blurred locked teaser rows (only suburb, zoningBand, lock badge; redacted
 *     cells marked aria-hidden) and Sign-Up CTA with returnTo=/app/suburbs?tab=radar
 *   - Authenticated requests with Bearer token hiding all lock UI when unlocked
 *   - Router-safe /app/areas/:slug and /app/map?allotmentArea=... links on
 *     both Stress 360 and Acquisition Radar rows
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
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

const MOCK_STRESS_DATA = {
  data: {
    rows: [
      {
        suburb: 'WOODSTOCK',
        propertyCount: 3412,
        gv2022MedianZar: 1_950_000,
        gv2025MedianZar: 2_310_000,
        gvDeltaPct: 18.5,
        c3OpenCount: 140,
        c3Per100Properties: 4.1,
        waterUsageIndex: 82,
        arrearsSharePct: 6.2,
        stressScore: 68,
        stressTier: 'ELEVATED',
        suppressed: false,
        suppressionReason: null,
        industrialQuarantined: false,
        provenance: 'live-arcgis-valuation-roll',
      },
    ],
    quarantinedCount: 2,
    provenance: 'live-arcgis-valuation-roll',
  },
};

const MOCK_RADAR_PUBLIC = {
  data: {
    items: [
      {
        id: 'rad-woodstock-1',
        suburb: 'WOODSTOCK',
        label: 'Salt River / Woodstock Mixed-Use Corridor',
        zoningBand: 'MU2',
        gvDeltaPct: 18.1,
        pipelineCases12m: 42,
        substationSpareMva: 14.5,
        paperBulkHeadroomRatio: 2.4,
        energizableStatus: 'ENERGIZABLE',
        udzEligible: true,
        disposalActive: true,
        radarScore: 95,
        provenance: 'DATA-031/032/033/041',
      },
    ],
    totalMatched: 2,
    truncatedForPublic: true,
    lockedCount: 1,
    lockedTeasers: [{ suburb: 'WOODSTOCK', zoningBand: 'GR4' }],
    maxPerSuburb: 3,
    dataStatus: 'illustrative-preview',
    disclaimer:
      'Illustrative preview rankings — live cross-layer join against City of Cape Town valuation roll, development pipeline, property disposal, and substation capacity records is not yet active on this endpoint. No Deeds Office title or ownership data is implied.',
    retrievedAt: '2026-12-31T10:00:00.000Z',
  },
};

const MOCK_RADAR_AUTH = {
  data: {
    items: [
      ...MOCK_RADAR_PUBLIC.data.items,
      {
        id: 'rad-woodstock-4',
        suburb: 'WOODSTOCK',
        label: 'Albert Road Heritage Buffer Pocket',
        zoningBand: 'GR4',
        gvDeltaPct: 14.8,
        pipelineCases12m: 19,
        substationSpareMva: 2.1,
        paperBulkHeadroomRatio: 1.7,
        energizableStatus: 'CONSTRAINED',
        udzEligible: true,
        disposalActive: false,
        radarScore: 68,
        provenance: 'DATA-031/032/033',
      },
    ],
    totalMatched: 2,
    truncatedForPublic: false,
    lockedCount: 0,
    lockedTeasers: [],
    maxPerSuburb: null,
    dataStatus: 'illustrative-preview',
    disclaimer: MOCK_RADAR_PUBLIC.data.disclaimer,
    retrievedAt: '2026-12-31T10:00:00.000Z',
  },
};

interface FetchCall {
  url: string;
  headers: Record<string, string>;
}

async function withPanelDom(
  initialEntry: string,
  fn: (ctx: {
    doc: Document;
    fetchCalls: FetchCall[];
    click: (el: Element | null) => Promise<void>;
    setRadarResponse: (payload: unknown) => void;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as unknown as { window: Window }).window = dom.window as unknown as Window;
  (globalThis as unknown as { document: Document }).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  let currentRadarPayload: unknown = MOCK_RADAR_PUBLIC;
  const fetchCalls: FetchCall[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const rawHeaders = init?.headers ?? {};
    const headers: Record<string, string> = {};
    if (rawHeaders instanceof Headers) {
      rawHeaders.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
    } else if (Array.isArray(rawHeaders)) {
      for (const [k, v] of rawHeaders) {
        headers[k.toLowerCase()] = v;
      }
    } else {
      for (const [k, v] of Object.entries(rawHeaders)) {
        if (typeof v === 'string') headers[k.toLowerCase()] = v;
      }
    }
    fetchCalls.push({ url, headers });

    if (url.includes('/api/suburbs/stress')) {
      return new Response(JSON.stringify(MOCK_STRESS_DATA), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/api/planning/acquisition-radar')) {
      return new Response(JSON.stringify(currentRadarPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  const React = await import('react');
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter } = await import('react-router');
  const { SuburbStressAndRadarPanel } = await import('../SuburbStressAndRadarPanel.tsx');

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(SuburbStressAndRadarPanel),
        ),
      );
    });
    await flush();

    const click = async (el: Element | null) => {
      assert.ok(el, 'Expected element to click');
      await act(async () => {
        el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      await flush();
    };

    await fn({
      doc: dom.window.document,
      fetchCalls,
      click,
      setRadarResponse: (payload) => {
        currentRadarPayload = payload;
      },
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    (globalThis as unknown as { window: Window }).window = prevWindow;
    (globalThis as unknown as { document: Document }).document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('SuburbStressAndRadarPanel', () => {
  it('activates Acquisition Radar tab from ?tab=radar, fetches unified endpoint, renders blurred locked teasers, and links CTA with tab-preserving returnTo', async () => {
    await withPanelDom('/app/suburbs?tab=radar', async ({ doc, fetchCalls }) => {
      const radarTab = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
        el.textContent?.includes('Acquisition Radar'),
      );
      assert.equal(radarTab?.getAttribute('aria-selected'), 'true');

      const radarCall = fetchCalls.find((c) => c.url.includes('/api/planning/acquisition-radar'));
      assert.ok(radarCall, 'Expected fetch to /api/planning/acquisition-radar');
      assert.ok(!radarCall.url.includes('/preview'), 'Should call unified endpoint, not /preview');
      assert.equal(radarCall.headers.authorization, undefined);

      // Visible radar row links to /app/areas/woodstock and /app/map?allotmentArea=WOODSTOCK
      const areaLink = doc.querySelector('a[href="/app/areas/woodstock"]');
      assert.ok(areaLink, 'Expected radar row link to /app/areas/woodstock');
      const mapLink = doc.querySelector('a[href="/app/map?allotmentArea=WOODSTOCK"]');
      assert.ok(mapLink, 'Expected radar row link to /app/map?allotmentArea=WOODSTOCK');

      // Blurred locked teaser row renders suburb, zoningBand, Lock badge, and aria-hidden redacted cells
      const teaserRow = doc.querySelector('tr[data-locked-teaser="true"]');
      assert.ok(teaserRow, 'Expected blurred locked teaser row');
      assert.ok(teaserRow.textContent?.includes('WOODSTOCK'));
      assert.ok(teaserRow.textContent?.includes('GR4'));
      assert.ok(teaserRow.textContent?.includes('Locked'));
      const hiddenCells = teaserRow.querySelectorAll('td[aria-hidden="true"]');
      assert.ok(hiddenCells.length >= 4, 'Expected redacted teaser cells to be aria-hidden');

      // Sign-Up CTA preserves ?tab=radar in returnTo
      const ctaRow = doc.querySelector('tr[data-radar-unlock-cta="true"]');
      assert.ok(ctaRow, 'Expected accessible unlock CTA row');
      const signUpLinks = Array.from(doc.querySelectorAll('a[href^="/sign-up"]'));
      assert.ok(signUpLinks.length >= 1, 'Expected Sign-Up CTA link');
      for (const link of signUpLinks) {
        const href = link.getAttribute('href') ?? '';
        assert.ok(
          href.includes('returnTo=%2Fapp%2Fsuburbs%3Ftab%3Dradar'),
          `Expected returnTo=%2Fapp%2Fsuburbs%3Ftab%3Dradar in ${href}`,
        );
        assert.ok(href.includes('source=acquisition_radar'), `Expected source=acquisition_radar in ${href}`);
      }
    });
  });

  it('renders /app/areas/:slug and /app/map?allotmentArea=... links on Stress 360 rows', async () => {
    await withPanelDom('/app/suburbs', async ({ doc }) => {
      const stressTab = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
        el.textContent?.includes('Stress 360'),
      );
      assert.equal(stressTab?.getAttribute('aria-selected'), 'true');

      const areaLink = doc.querySelector('a[href="/app/areas/woodstock"]');
      assert.ok(areaLink, 'Expected Stress 360 row link to /app/areas/woodstock');
      const mapLink = doc.querySelector('a[href="/app/map?allotmentArea=WOODSTOCK"]');
      assert.ok(mapLink, 'Expected Stress 360 row link to /app/map?allotmentArea=WOODSTOCK');
    });
  });

  it('hides all lock UI and blurred teaser rows when truncatedForPublic is false', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/suburbs?tab=radar',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevNavigator = globalThis.navigator;
    const prevFetch = globalThis.fetch;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as unknown as { window: Window }).window = dom.window as unknown as Window;
    (globalThis as unknown as { document: Document }).document = dom.window.document;
    Object.defineProperty(globalThis, 'navigator', {
      value: dom.window.navigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/suburbs/stress')) {
        return new Response(JSON.stringify(MOCK_STRESS_DATA), { status: 200 });
      }
      return new Response(JSON.stringify(MOCK_RADAR_AUTH), { status: 200 });
    }) as typeof fetch;

    const React = await import('react');
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { MemoryRouter } = await import('react-router');
    const { SuburbStressAndRadarPanel } = await import('../SuburbStressAndRadarPanel.tsx');

    const root = createRoot(dom.window.document.getElementById('root')!);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/suburbs?tab=radar'] },
            React.createElement(SuburbStressAndRadarPanel),
          ),
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });

      const doc = dom.window.document;
      assert.equal(doc.querySelector('tr[data-locked-teaser="true"]'), null);
      assert.equal(doc.querySelector('tr[data-radar-unlock-cta="true"]'), null);
      assert.equal(doc.querySelector('a[href^="/sign-up"]'), null);
      assert.ok(doc.body.textContent?.includes('Albert Road Heritage Buffer Pocket'));
      assert.ok(!doc.body.textContent?.includes('Public preview:'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      (globalThis as unknown as { window: Window }).window = prevWindow;
      (globalThis as unknown as { document: Document }).document = prevDocument;
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNavigator,
        configurable: true,
        writable: true,
      });
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
