/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbStressAndRadarPanel.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for SuburbStressAndRadarPanel verifying:
 *   - Stress 360 renders live GV2025 medians and GV Delta values alongside
 *     neutral UNSCORED badges and router-safe /app/areas/:slug and
 *     /app/map?allotmentArea=... links.
 *   - Acquisition Radar displays a prominent fail-closed unavailable banner when
 *     dataStatus === 'upstream-unavailable', with zero invented precinct rows,
 *     Spare MVA values, or City Disposal badges.
 *   - ?tab=radar URL parameter initialization and unified fetch to
 *     GET /api/planning/acquisition-radar without Authorization for guests.
 *   - Blurred locked teaser rows (only suburb, zoningBand, lock badge; redacted
 *     cells marked aria-hidden) and Sign-Up CTA with returnTo=/app/suburbs?tab=radar
 *     when truncatedForPublic is true, and hiding all lock UI when false.
 *   - Zero occurrences of misspelled `13quad` remain in SuburbStressAndRadarPanel.tsx.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { ACQUISITION_RADAR_DISCLAIMER } from '@/services/planning/acquisitionRadarService';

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
        suburb: 'CLAREMONT',
        propertyCount: 2500,
        gv2022MedianZar: 2_000_000,
        gv2025MedianZar: 2_500_000,
        gvDeltaPct: 25.0,
        c3OpenCount: null,
        c3Per100Properties: null,
        waterUsageIndex: null,
        arrearsSharePct: null,
        stressScore: null,
        stressTier: 'UNSCORED',
        suppressed: false,
        suppressionReason: null,
        industrialQuarantined: false,
        provenance: 'live-arcgis-valuation-roll',
      },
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
    totalAvailable: 2,
    returnedCount: 2,
    quarantinedCount: 2,
    suppressedCount: 0,
    minSampleFloor: 200,
    suppressionThreshold: 5,
    provenance: 'live-arcgis-valuation-roll',
    unavailableReason: null,
    retrievedAt: '2026-12-31T00:00:00.000Z',
    attribution: 'City of Cape Town Open Data Portal',
  },
};

const MOCK_RADAR_UNAVAILABLE = {
  data: {
    items: [],
    totalMatched: 0,
    truncatedForPublic: false,
    lockedCount: 0,
    lockedTeasers: [],
    maxPerSuburb: 3,
    dataStatus: 'upstream-unavailable',
    disclaimer: ACQUISITION_RADAR_DISCLAIMER,
    retrievedAt: '2026-12-31T00:00:00.000Z',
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
        provenance: 'test-fixture',
      },
    ],
    totalMatched: 2,
    truncatedForPublic: true,
    lockedCount: 1,
    lockedTeasers: [{ suburb: 'WOODSTOCK', zoningBand: 'GR4' }],
    maxPerSuburb: 3,
    dataStatus: 'live',
    disclaimer: ACQUISITION_RADAR_DISCLAIMER,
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
        provenance: 'test-fixture',
      },
    ],
    totalMatched: 2,
    truncatedForPublic: false,
    lockedCount: 0,
    lockedTeasers: [],
    maxPerSuburb: null,
    dataStatus: 'live',
    disclaimer: ACQUISITION_RADAR_DISCLAIMER,
    retrievedAt: '2026-12-31T10:00:00.000Z',
  },
};

interface FetchCall {
  url: string;
  headers: Record<string, string>;
}

async function withPanelDom(
  options: { initialEntry: string; radarPayload: unknown },
  fn: (ctx: {
    doc: Document;
    fetchCalls: FetchCall[];
    click: (el: Element | null) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: `http://localhost${options.initialEntry}`,
  });

  const g = globalThis as Record<string, unknown>;
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevFetch = globalThis.fetch;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
  const prevHTMLElement = g.HTMLElement;
  const prevElement = g.Element;
  const prevNode = g.Node;
  const prevEventTarget = g.EventTarget;
  const prevEvent = g.Event;
  const prevMouseEvent = g.MouseEvent;

  (globalThis as unknown as { window: Window }).window = dom.window as unknown as Window;
  (globalThis as unknown as { document: Document }).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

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
      return new Response(JSON.stringify(options.radarPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  const React = await import('react');
  const { act } = React;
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
          { initialEntries: [options.initialEntry] },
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
    g.HTMLElement = prevHTMLElement;
    g.Element = prevElement;
    g.Node = prevNode;
    g.EventTarget = prevEventTarget;
    g.Event = prevEvent;
    g.MouseEvent = prevMouseEvent;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('SuburbStressAndRadarPanel', () => {
  it('renders neutral UNSCORED badges on Stress 360 and fail-closed unavailable banner on Acquisition Radar', async () => {
    await withPanelDom(
      { initialEntry: '/app/suburbs', radarPayload: MOCK_RADAR_UNAVAILABLE },
      async ({ doc, click }) => {
        // Stress 360 tab (default)
        const text = doc.body.textContent ?? '';
        assert.ok(text.includes('CLAREMONT'));
        assert.ok(text.includes('+25.0%'));
        assert.ok(text.includes('UNSCORED'));
        assert.ok(text.includes('C3 service request and municipal arrears stress scoring awaits live joins'));

        const badges = Array.from(doc.querySelectorAll('span')).filter(
          (el) => el.textContent?.trim() === 'UNSCORED',
        );
        assert.equal(badges.length, 1);
        assert.ok(badges[0].className.includes('bg-muted'));
        assert.ok(badges[0].className.includes('text-fg-secondary'));
        assert.equal(badges[0].className.includes('text-state-warning'), false);
        assert.equal(badges[0].className.includes('text-state-error'), false);

        // Switch to Acquisition Radar tab
        const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((btn) =>
          btn.textContent?.includes('Acquisition Radar'),
        );
        assert.ok(radarTab, 'Expected Acquisition Radar tab button');
        await click(radarTab);

        const statusBanner = doc.querySelector('[role="status"]');
        assert.ok(statusBanner, 'Expected fail-closed unavailable status banner');
        assert.ok(statusBanner.textContent?.includes('Acquisition Radar is currently unavailable'));
        assert.ok(statusBanner.textContent?.includes('SARS Section 13quat UDZ'));

        const radarText = doc.body.textContent ?? '';
        assert.equal(radarText.includes('Spare MVA'), false);
        assert.equal(radarText.includes('City Disposal'), false);
        assert.equal(radarText.includes('Salt River / Woodstock Mixed-Use Corridor'), false);
        assert.equal(doc.querySelector('table[aria-label="Acquisition and disposal radar opportunities"]'), null);
      },
    );
  });

  it('activates Acquisition Radar tab from ?tab=radar, fetches unified endpoint, renders blurred locked teasers, and links CTA with tab-preserving returnTo', async () => {
    await withPanelDom(
      { initialEntry: '/app/suburbs?tab=radar', radarPayload: MOCK_RADAR_PUBLIC },
      async ({ doc, fetchCalls }) => {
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
      },
    );
  });

  it('renders /app/areas/:slug and /app/map?allotmentArea=... links on Stress 360 rows', async () => {
    await withPanelDom(
      { initialEntry: '/app/suburbs', radarPayload: MOCK_RADAR_UNAVAILABLE },
      async ({ doc }) => {
        const stressTab = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Stress 360'),
        );
        assert.equal(stressTab?.getAttribute('aria-selected'), 'true');

        const areaLink = doc.querySelector('a[href="/app/areas/woodstock"]');
        assert.ok(areaLink, 'Expected Stress 360 row link to /app/areas/woodstock');
        const mapLink = doc.querySelector('a[href="/app/map?allotmentArea=WOODSTOCK"]');
        assert.ok(mapLink, 'Expected Stress 360 row link to /app/map?allotmentArea=WOODSTOCK');
      },
    );
  });

  it('hides all lock UI and blurred teaser rows when truncatedForPublic is false', async () => {
    await withPanelDom(
      { initialEntry: '/app/suburbs?tab=radar', radarPayload: MOCK_RADAR_AUTH },
      async ({ doc }) => {
        assert.equal(doc.querySelector('tr[data-locked-teaser="true"]'), null);
        assert.equal(doc.querySelector('tr[data-radar-unlock-cta="true"]'), null);
        assert.equal(doc.querySelector('a[href^="/sign-up"]'), null);
        assert.ok(doc.body.textContent?.includes('Albert Road Heritage Buffer Pocket'));
        assert.ok(!doc.body.textContent?.includes('Public preview:'));
      },
    );
  });

  it('contains zero occurrences of misspelled 13quad in SuburbStressAndRadarPanel.tsx', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/components/suburb/SuburbStressAndRadarPanel.tsx'),
      'utf8',
    );
    assert.equal(src.includes('13quad'), false);
    assert.equal(src.includes('SARS Section 13quat UDZ'), true);
  });
});
