/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbStressAndRadarPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SuburbStressAndRadarPanel and suburbStressRadarCsv verifying:
 *   - Suburb name links to /app/areas/:slug via toAreaSlug and per-row View on map
 *     links to /app/map?allotmentArea=<suburb> on both Stress 360° and Acquisition Radar
 *   - Shared URL query state for search, tab, includeIndustrial, filters, and sort
 *     plus reload restoration
 *   - Independent inline Retry buttons inside stressError and radarError alerts
 *   - Client-side UTF-8 CSV export containing only filtered/sorted rows and provenance
 *   - Auth-aware dual-mode fetching (/api/planning/acquisition-radar with optional Bearer)
 *   - Blurred locked teaser rows and tab-preserving Sign-Up/Sign-In CTAs for public previews
 *   - Neutral UNSCORED stress badges, fail-closed upstream-unavailable radar banner,
 *     and zero occurrences of misspelled 13quad in SuburbStressAndRadarPanel.tsx
 *   - 44px touch targets and visible focus rings on interactive controls
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { buildRadarCsv, buildStressCsv } from '@/utils/suburbStressRadarCsv';
import {
  ACQUISITION_RADAR_DISCLAIMER,
  type AcquisitionRadarItem,
  type AcquisitionRadarResult,
} from '@/services/planning/acquisitionRadarService';
import type { SuburbStressRow, SuburbStressSnapshot } from '@/services/suburbStressService';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

const MOCK_STRESS_ROWS: SuburbStressRow[] = [
  {
    suburb: 'WOODSTOCK',
    propertyCount: 4120,
    gv2022MedianZar: 2_000_000,
    gv2025MedianZar: 2_400_000,
    gvDeltaPct: 20.0,
    c3OpenCount: 240,
    c3Per100Properties: 5.8,
    waterUsageIndex: null,
    arrearsSharePct: null,
    stressScore: 74,
    stressTier: 'HIGH',
    suppressed: false,
    suppressionReason: null,
    industrialQuarantined: false,
    provenance: 'live-arcgis-valuation-roll',
  },
  {
    suburb: 'CAMPS BAY',
    propertyCount: 2150,
    gv2022MedianZar: 13_000_000,
    gv2025MedianZar: 14_300_000,
    gvDeltaPct: 10.0,
    c3OpenCount: 30,
    c3Per100Properties: 1.4,
    waterUsageIndex: null,
    arrearsSharePct: null,
    stressScore: 28,
    stressTier: 'LOW',
    suppressed: false,
    suppressionReason: null,
    industrialQuarantined: false,
    provenance: 'live-arcgis-valuation-roll',
  },
];

const MOCK_STRESS_SNAPSHOT: SuburbStressSnapshot = {
  rows: MOCK_STRESS_ROWS,
  totalAvailable: 2,
  returnedCount: 2,
  quarantinedCount: 1,
  suppressedCount: 0,
  minSampleFloor: 200,
  suppressionThreshold: 5,
  provenance: 'live-arcgis-valuation-roll',
  unavailableReason: null,
  retrievedAt: '2026-12-30T00:00:00.000Z',
  attribution: 'City of Cape Town Open Data Portal (Valuations_Suburbs_for_2022_and_2025, Policy 27781 v3)',
};

const MOCK_RADAR_ITEMS: AcquisitionRadarItem[] = [
  {
    id: 'rad-1',
    suburb: 'WOODSTOCK',
    label: 'WOODSTOCK — Erf 1001 (Auction)',
    zoningBand: 'MU2',
    gvDeltaPct: 20.0,
    pipelineCases12m: 14,
    substationSpareMva: null,
    paperBulkHeadroomRatio: null,
    energizableStatus: 'UNVERIFIED',
    udzEligible: true,
    disposalActive: true,
    radarScore: 68,
    provenance: 'CoCT GV2022-GV2025 · CoCT Building Plans · CoCT Disposals · Indicative UDZ',
  },
  {
    id: 'rad-2',
    suburb: 'CAMPS BAY',
    label: 'CAMPS BAY Valuation Growth Precinct',
    zoningBand: 'Roll Benchmark',
    gvDeltaPct: 10.0,
    pipelineCases12m: 4,
    substationSpareMva: 9.5,
    paperBulkHeadroomRatio: null,
    energizableStatus: 'ENERGIZABLE',
    udzEligible: false,
    disposalActive: false,
    radarScore: 42,
    provenance: 'CoCT GV2022-GV2025 · CoCT Building Plans · Indicative UDZ',
  },
];

const MOCK_RADAR_RESULT: AcquisitionRadarResult = {
  items: MOCK_RADAR_ITEMS,
  totalMatched: 2,
  truncatedForPublic: false,
  lockedCount: 0,
  lockedTeasers: [],
  maxPerSuburb: 3,
  dataStatus: 'live',
  sources: {
    valuationRoll: { status: 'live', dataset: 'Valuations_Suburbs_for_2022_and_2025' },
    municipalDisposals: { status: 'live', dataset: 'Property_Disposals_Jan_2025_to_June_2026' },
    developmentPipeline: { status: 'live', dataset: 'Building_Plan_Approvals_2014_to_2025' },
    udzEligibility: { status: 'indicative', dataset: 'SARS Section 13quat UDZ' },
    substationCapacity: { status: 'unverified', dataset: 'CoCT Substations', reason: 'live_spare_mva_feed_unavailable' },
  },
  disclaimer:
    'Live cross-layer screening built from City of Cape Town Open Data Portal valuation roll (GV2022-GV2025), municipal property disposals, and development pipeline records, plus indicative SARS Section 13quat UDZ zones. Substation spare capacity is marked UNVERIFIED when live feeder capacity data is absent. No Deeds Office title or ownership data is implied.',
  retrievedAt: '2026-12-30T00:00:00.000Z',
};

interface FetchRecord {
  url: string;
  headers?: Record<string, string>;
}

async function withPanelDom(
  fn: (ctx: {
    doc: Document;
    fetches: FetchRecord[];
    getLocationSearch: () => string;
    mount: (initialEntry?: string) => Promise<void>;
    unmount: () => Promise<void>;
    click: (el: Element | null) => Promise<void>;
    changeValue: (el: HTMLInputElement | HTMLSelectElement | null, value: string) => Promise<void>;
    flush: () => Promise<void>;
  }) => Promise<void>,
  options: {
    fetchHandler?: (url: string, init?: RequestInit) => Promise<Response>;
    authUser?: { uid: string; getIdToken: () => Promise<string> } | null;
  } = {},
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/suburbs',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLSelectElement: g.HTMLSelectElement,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    fetch: g.fetch,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const fetches: FetchRecord[] = [];
  g.fetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    fetches.push({
      url,
      headers: init?.headers as Record<string, string> | undefined,
    });
    if (options.fetchHandler) {
      return options.fetchHandler(url, init);
    }
    if (url.includes('/api/suburbs/stress')) {
      return new Response(JSON.stringify({ data: MOCK_STRESS_SNAPSHOT }), { status: 200 });
    }
    if (url.includes('/api/planning/acquisition-radar')) {
      return new Response(JSON.stringify({ data: MOCK_RADAR_RESULT }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Route, Routes, useLocation } = await import('react-router');
  const { SuburbStressAndRadarPanel } = await import('@/components/suburb/SuburbStressAndRadarPanel');
  const { AuthContext } = await import('@/contexts/AuthContext');

  let currentSearch = '';
  const LocationSpy: React.FC = () => {
    const loc = useLocation();
    currentSearch = loc.search;
    return null;
  };

  const container = dom.window.document.getElementById('app')!;
  let root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  };

  const mount = async (initialEntry = '/app/suburbs') => {
    const panelEl = ReactMod.createElement(SuburbStressAndRadarPanel);
    const wrappedEl =
      options.authUser !== undefined
        ? ReactMod.createElement(
            AuthContext.Provider,
            { value: { user: options.authUser } as never },
            panelEl,
          )
        : panelEl;

    await act(async () => {
      root.render(
        ReactMod.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          ReactMod.createElement(LocationSpy),
          ReactMod.createElement(
            Routes,
            null,
            ReactMod.createElement(Route, {
              path: '/app/suburbs',
              element: wrappedEl,
            }),
          ),
        ),
      );
    });
    await flush();
  };

  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
  };

  const click = async (el: Element | null) => {
    assert.ok(el, 'Expected element to exist before clicking');
    await act(async () => {
      (el as HTMLElement).click();
    });
    await flush();
  };

  const changeValue = async (el: HTMLInputElement | HTMLSelectElement | null, value: string) => {
    assert.ok(el, 'Expected input/select element to exist');
    const proto =
      el instanceof dom.window.HTMLSelectElement
        ? dom.window.HTMLSelectElement.prototype
        : dom.window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    await act(async () => {
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    await flush();
  };

  try {
    await fn({
      doc: dom.window.document,
      fetches,
      getLocationSearch: () => currentSearch,
      mount,
      unmount,
      click,
      changeValue,
      flush,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.HTMLSelectElement = prev.HTMLSelectElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.MouseEvent = prev.MouseEvent;
    g.fetch = prev.fetch;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('SuburbStressAndRadarPanel', () => {
  it('renders /app/areas/:slug and /app/map?allotmentArea= links with 44px touch targets on both tabs', async () => {
    await withPanelDom(async ({ doc, mount, click }) => {
      await mount('/app/suburbs');

      // Stress 360° links
      const areaLink = doc.querySelector('a[href="/app/areas/woodstock"]');
      assert.ok(areaLink, 'Stress row must link suburb name to /app/areas/:slug');
      assert.ok(areaLink.className.includes('min-h-[44px]'));
      assert.ok(areaLink.className.includes('focus-visible:ring-focus-ring'));

      const mapLink = doc.querySelector('a[href="/app/map?allotmentArea=WOODSTOCK"]');
      assert.ok(mapLink, 'Stress row must render View on map link');
      assert.ok(mapLink.className.includes('min-h-[44px]'));

      // Switch to Acquisition Radar tab
      const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('Acquisition Radar'),
      );
      await click(radarTab ?? null);

      const radarAreaLink = doc.querySelector('a[href="/app/areas/camps-bay"]');
      assert.ok(radarAreaLink, 'Radar row must link suburb name to /app/areas/:slug');
      const radarMapLink = doc.querySelector('a[href="/app/map?allotmentArea=CAMPS%20BAY"]');
      assert.ok(radarMapLink, 'Radar row must render View on map link');

      // Guest sign-in prompt must be visible with tab-preserving returnTo
      const signInLink = doc.querySelector('a[href^="/sign-in"]');
      assert.ok(signInLink, 'Guest users should see a sign-in link for full radar');
      assert.ok(signInLink.className.includes('min-h-[44px]'));
      assert.ok(
        (signInLink.getAttribute('href') ?? '').includes('returnTo=%2Fapp%2Fsuburbs%3Ftab%3Dradar'),
      );
    });
  });

  it('syncs tab, filters, and sort state to URL query parameters and restores them on reload', async () => {
    await withPanelDom(async ({ doc, getLocationSearch, mount, unmount, click, changeValue }) => {
      await mount('/app/suburbs');

      // Filter by stress tier = HIGH
      const tierSelect = doc.querySelector<HTMLSelectElement>('select[aria-label="Filter by stress tier"]');
      await changeValue(tierSelect, 'HIGH');
      assert.ok(getLocationSearch().includes('stressTier=HIGH'));
      assert.ok(doc.body.textContent?.includes('WOODSTOCK'));
      assert.ok(!doc.body.textContent?.includes('CAMPS BAY'));

      // Click GV Delta sort button
      const gvDeltaBtn = Array.from(doc.querySelectorAll('th button')).find((b) =>
        b.textContent?.includes('GV Delta'),
      );
      await click(gvDeltaBtn ?? null);
      assert.ok(getLocationSearch().includes('stressSort=gvDeltaPct'));

      // Simulate reload with the persisted query string
      const savedQuery = getLocationSearch();
      await unmount();
      await mount(`/app/suburbs${savedQuery}`);

      const restoredSelect = doc.querySelector<HTMLSelectElement>(
        'select[aria-label="Filter by stress tier"]',
      );
      assert.equal(restoredSelect?.value, 'HIGH');
      assert.ok(doc.body.textContent?.includes('WOODSTOCK'));
      assert.ok(!doc.body.textContent?.includes('CAMPS BAY'));

      // Switch to Radar tab and apply UDZ + City Disposal filters
      const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('Acquisition Radar'),
      );
      await click(radarTab ?? null);
      assert.ok(getLocationSearch().includes('tab=radar'));

      const udzBtn = Array.from(doc.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'UDZ Eligible',
      );
      await click(udzBtn ?? null);
      assert.ok(getLocationSearch().includes('radarUdz=true'));
      assert.ok(doc.body.textContent?.includes('WOODSTOCK'));
      assert.ok(!doc.body.textContent?.includes('CAMPS BAY'));
    });
  });

  it('displays an inline Retry button on failed stress fetch and re-fetches only the failed endpoint', async () => {
    let stressAttempts = 0;
    let radarAttempts = 0;

    await withPanelDom(
      async ({ doc, mount, click }) => {
        await mount('/app/suburbs');
        assert.equal(stressAttempts, 1);
        assert.equal(radarAttempts, 1);

        const alert = doc.querySelector('[role="alert"]');
        assert.ok(alert, 'Stress error alert should render');
        const retryBtn = Array.from(alert.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry'),
        );
        assert.ok(retryBtn, 'Inline Retry button must exist inside alert');
        assert.ok(retryBtn.className.includes('min-h-[44px]'));

        await click(retryBtn);
        assert.equal(stressAttempts, 2, 'Retry must re-run only the failed stress endpoint');
        assert.equal(radarAttempts, 1, 'Retry must not re-fetch the unaffected radar endpoint');
        assert.equal(doc.querySelector('[role="alert"]'), null);
        assert.ok(doc.body.textContent?.includes('WOODSTOCK'));
      },
      {
        fetchHandler: async (url) => {
          if (url.includes('/api/suburbs/stress')) {
            stressAttempts += 1;
            if (stressAttempts === 1) {
              return new Response('Internal Server Error', { status: 500 });
            }
            return new Response(JSON.stringify({ data: MOCK_STRESS_SNAPSHOT }), { status: 200 });
          }
          if (url.includes('/api/planning/acquisition-radar')) {
            radarAttempts += 1;
            return new Response(JSON.stringify({ data: MOCK_RADAR_RESULT }), { status: 200 });
          }
          return new Response('{}', { status: 404 });
        },
      },
    );
  });

  it('builds valid UTF-8 CSV exports with provenance headers, filtered rows only, and no Deeds Office claims', () => {
    const stressCsv = buildStressCsv([MOCK_STRESS_ROWS[0]], {
      attribution: MOCK_STRESS_SNAPSHOT.attribution,
      provenance: MOCK_STRESS_SNAPSHOT.provenance,
      filterSummary: 'tier=HIGH',
      exportedAt: '2026-12-30T12:00:00.000Z',
    });
    assert.ok(stressCsv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
    assert.ok(stressCsv.includes('City of Cape Town Open Data Portal'));
    assert.ok(stressCsv.includes('WOODSTOCK'));
    assert.equal(stressCsv.includes('CAMPS BAY'), false);

    const radarCsv = buildRadarCsv([MOCK_RADAR_ITEMS[0]], {
      dataStatus: 'live',
      disclaimer: MOCK_RADAR_RESULT.disclaimer,
      filterSummary: 'udz=true',
      exportedAt: '2026-12-30T12:00:00.000Z',
    });
    assert.ok(radarCsv.startsWith('\uFEFF'), 'Radar CSV must start with UTF-8 BOM');
    assert.ok(radarCsv.includes('No Deeds Office title or ownership data is implied'));
    assert.ok(radarCsv.includes('WOODSTOCK'));
    assert.equal(radarCsv.includes('CAMPS BAY'), false);
  });

  it('calls authenticated /api/planning/acquisition-radar with Bearer token when signed in', async () => {
    await withPanelDom(
      async ({ doc, fetches, mount }) => {
        await mount('/app/suburbs?tab=radar');

        const radarCall = fetches.find((f) => f.url.includes('/api/planning/acquisition-radar'));
        assert.ok(radarCall, 'Should fetch acquisition radar');
        assert.equal(
          radarCall.url.includes('/preview'),
          false,
          'Authenticated user must call /api/planning/acquisition-radar, not /preview',
        );
        assert.equal(radarCall.headers?.Authorization, 'Bearer firebase-id-token-abc');
        assert.ok(doc.body.textContent?.includes('Full live radar'));
        assert.equal(doc.querySelector('a[href^="/sign-in"]'), null);
      },
      {
        authUser: {
          uid: 'user-123',
          getIdToken: async () => 'firebase-id-token-abc',
        },
      },
    );
  });

  it('displays an inline Retry button on failed radar fetch and re-fetches only the radar endpoint', async () => {
    let stressAttempts = 0;
    let radarAttempts = 0;

    await withPanelDom(
      async ({ doc, mount, click }) => {
        await mount('/app/suburbs?tab=radar');
        assert.equal(stressAttempts, 1);
        assert.equal(radarAttempts, 1);

        const alert = doc.querySelector('[role="alert"]');
        assert.ok(alert, 'Radar error alert should render');
        const retryBtn = Array.from(alert.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry'),
        );
        assert.ok(retryBtn, 'Inline Retry button must exist inside radar alert');

        await click(retryBtn);
        assert.equal(radarAttempts, 2, 'Retry must re-run only the failed radar endpoint');
        assert.equal(stressAttempts, 1, 'Retry must not re-fetch the unaffected stress endpoint');
        assert.equal(doc.querySelector('[role="alert"]'), null);
        assert.ok(doc.body.textContent?.includes('WOODSTOCK'));
      },
      {
        fetchHandler: async (url) => {
          if (url.includes('/api/suburbs/stress')) {
            stressAttempts += 1;
            return new Response(JSON.stringify({ data: MOCK_STRESS_SNAPSHOT }), { status: 200 });
          }
          if (url.includes('/api/planning/acquisition-radar')) {
            radarAttempts += 1;
            if (radarAttempts === 1) {
              return new Response('Bad Gateway', { status: 502 });
            }
            return new Response(JSON.stringify({ data: MOCK_RADAR_RESULT }), { status: 200 });
          }
          return new Response('{}', { status: 404 });
        },
      },
    );
  });

  it('renders neutral UNSCORED badges on Stress 360 and fail-closed unavailable banner on Acquisition Radar', async () => {
    await withPanelDom(
      async ({ doc, mount, click }) => {
        await mount('/app/suburbs');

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
      {
        fetchHandler: async (url) => {
          if (url.includes('/api/suburbs/stress')) {
            return new Response(
              JSON.stringify({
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
                  ],
                  totalAvailable: 1,
                  returnedCount: 1,
                  quarantinedCount: 0,
                  suppressedCount: 0,
                  minSampleFloor: 200,
                  suppressionThreshold: 5,
                  provenance: 'live-arcgis-valuation-roll',
                  unavailableReason: null,
                  retrievedAt: '2026-12-31T00:00:00.000Z',
                  attribution: 'City of Cape Town Open Data Portal',
                },
              }),
              { status: 200 },
            );
          }
          if (url.includes('/api/planning/acquisition-radar')) {
            return new Response(
              JSON.stringify({
                data: {
                  items: [],
                  totalMatched: 0,
                  truncatedForPublic: false,
                  lockedCount: 0,
                  lockedTeasers: [],
                  maxPerSuburb: 3,
                  dataStatus: 'upstream-unavailable',
                  sources: MOCK_RADAR_RESULT.sources,
                  disclaimer: ACQUISITION_RADAR_DISCLAIMER,
                  retrievedAt: '2026-12-31T00:00:00.000Z',
                },
              }),
              { status: 200 },
            );
          }
          return new Response('{}', { status: 404 });
        },
      },
    );
  });

  it('activates Acquisition Radar tab from ?tab=radar, fetches unified endpoint, renders blurred locked teasers, and links CTA with tab-preserving returnTo', async () => {
    const truncatedRadar: AcquisitionRadarResult = {
      ...MOCK_RADAR_RESULT,
      items: [MOCK_RADAR_ITEMS[0]],
      totalMatched: 2,
      truncatedForPublic: true,
      lockedCount: 1,
      lockedTeasers: [{ suburb: 'WOODSTOCK', zoningBand: 'GR4' }],
      maxPerSuburb: 3,
    };

    await withPanelDom(
      async ({ doc, fetches, mount }) => {
        await mount('/app/suburbs?tab=radar');

        const radarTab = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Acquisition Radar'),
        );
        assert.equal(radarTab?.getAttribute('aria-selected'), 'true');

        const radarCall = fetches.find((c) => c.url.includes('/api/planning/acquisition-radar'));
        assert.ok(radarCall, 'Expected fetch to /api/planning/acquisition-radar');
        assert.ok(!radarCall.url.includes('/preview'), 'Should call unified endpoint, not /preview');
        assert.equal(radarCall.headers?.Authorization, undefined);

        const teaserRow = doc.querySelector('tr[data-locked-teaser="true"]');
        assert.ok(teaserRow, 'Expected blurred locked teaser row');
        assert.ok(teaserRow.textContent?.includes('WOODSTOCK'));
        assert.ok(teaserRow.textContent?.includes('GR4'));
        assert.ok(teaserRow.textContent?.includes('Locked'));
        const hiddenCells = teaserRow.querySelectorAll('td[aria-hidden="true"]');
        assert.ok(hiddenCells.length >= 4, 'Expected redacted teaser cells to be aria-hidden');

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
          assert.ok(
            href.includes('source=acquisition_radar'),
            `Expected source=acquisition_radar in ${href}`,
          );
        }
      },
      {
        fetchHandler: async (url) => {
          if (url.includes('/api/suburbs/stress')) {
            return new Response(JSON.stringify({ data: MOCK_STRESS_SNAPSHOT }), { status: 200 });
          }
          if (url.includes('/api/planning/acquisition-radar')) {
            return new Response(JSON.stringify({ data: truncatedRadar }), { status: 200 });
          }
          return new Response('{}', { status: 404 });
        },
      },
    );
  });

  it('hides all lock UI and blurred teaser rows when truncatedForPublic is false and maxPerSuburb is null', async () => {
    const unlockedRadar: AcquisitionRadarResult = {
      ...MOCK_RADAR_RESULT,
      truncatedForPublic: false,
      lockedCount: 0,
      lockedTeasers: [],
      maxPerSuburb: null,
    };

    await withPanelDom(
      async ({ doc, mount }) => {
        await mount('/app/suburbs?tab=radar');

        assert.equal(doc.querySelector('tr[data-locked-teaser="true"]'), null);
        assert.equal(doc.querySelector('tr[data-radar-unlock-cta="true"]'), null);
        assert.equal(doc.querySelector('a[href^="/sign-up"]'), null);
        assert.ok(doc.body.textContent?.includes('WOODSTOCK — Erf 1001 (Auction)'));
        assert.ok(!doc.body.textContent?.includes('Public preview:'));
      },
      {
        fetchHandler: async (url) => {
          if (url.includes('/api/suburbs/stress')) {
            return new Response(JSON.stringify({ data: MOCK_STRESS_SNAPSHOT }), { status: 200 });
          }
          if (url.includes('/api/planning/acquisition-radar')) {
            return new Response(JSON.stringify({ data: unlockedRadar }), { status: 200 });
          }
          return new Response('{}', { status: 404 });
        },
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
