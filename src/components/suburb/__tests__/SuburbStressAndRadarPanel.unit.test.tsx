/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbStressAndRadarPanel.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for SuburbStressAndRadarPanel verifying decoupled Stress 360°
 *   and Acquisition Radar fetch/loading/error/retry lifecycles, searchQuery
 *   forwarding and Radar filtering, plain-language unavailableReason mapping
 *   with 44px Retry buttons, jargon-free copy / empty states, neutral UNSCORED
 *   stress badges, fail-closed Acquisition Radar unavailable banner, and SARS
 *   Section 13quat UDZ spelling.
 *
 * RESPONSIBILITIES:
 *   - Verify formatStressUnavailableReason maps every backend code to plain copy
 *   - Verify toggling industrial filter re-fetches only /api/suburbs/stress
 *   - Verify error alert and upstream-unavailable banners render 44px Retry buttons
 *     and recover cleanly without leaking raw unavailableReason codes
 *   - Verify searchQuery forwards to /api/suburbs/stress?search=... and filters Radar
 *   - Verify Radar empty state avoids blaming a filter when no search is active
 *   - Verify subtitle, headers, and footer contain no raw dataset IDs or jargon
 *   - Verify neutral UNSCORED stress badges and fail-closed Acquisition Radar banner
 *   - Verify zero occurrences of misspelled `13quad` remain in SuburbStressAndRadarPanel.tsx
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting SuburbStressAndRadarPanel resilience and UX.
 *
 * KEY ELEMENTS:
 *   - jsdom + React 19 createRoot + act test harness with controllable fetch mock
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client
 *   - @/components/suburb/SuburbStressAndRadarPanel
 *   - @/services/planning/acquisitionRadarService
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial test suite for decoupled state, recovery, search, and copy.
 *   - 2026-12-31: Merged fail-closed Acquisition Radar, UNSCORED stress tier, and
 *     SARS Section 13quat UDZ spelling tests from master (#2023).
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

const MOCK_STRESS_ROW = {
  suburb: 'CLAREMONT',
  propertyCount: 3420,
  gv2022MedianZar: 4_500_000,
  gv2025MedianZar: 5_100_000,
  gvDeltaPct: 13.3,
  c3OpenCount: 120,
  c3Per100Properties: 3.5,
  waterUsageIndex: 88,
  arrearsSharePct: 4.1,
  stressScore: 42,
  stressTier: 'NORMAL' as const,
  suppressed: false,
  suppressionReason: null,
  industrialQuarantined: false,
  provenance: 'live-arcgis-valuation-roll' as const,
};

const MOCK_RADAR_ITEMS = [
  {
    id: 'rad-claremont-1',
    suburb: 'CLAREMONT',
    label: 'Main Road PT1 Transit Corridor',
    zoningBand: 'GB5',
    gvDeltaPct: 14.0,
    pipelineCases12m: 33,
    substationSpareMva: 4.5,
    paperBulkHeadroomRatio: 2.1,
    energizableStatus: 'CONSTRAINED' as const,
    udzEligible: false,
    disposalActive: false,
    radarScore: 68,
    provenance: 'DATA-031/032/033',
  },
  {
    id: 'rad-woodstock-1',
    suburb: 'WOODSTOCK',
    label: 'Salt River / Woodstock Mixed-Use Corridor',
    zoningBand: 'MU2',
    gvDeltaPct: 18.1,
    pipelineCases12m: 42,
    substationSpareMva: 14.5,
    paperBulkHeadroomRatio: 2.4,
    energizableStatus: 'ENERGIZABLE' as const,
    udzEligible: true,
    disposalActive: true,
    radarScore: 91,
    provenance: 'DATA-031/032/033/041',
  },
];

type MockFetchHandler = (url: string, init?: RequestInit) => Promise<Response>;

interface PanelHarness {
  doc: Document;
  renderPanel: (props?: { searchQuery?: string; onClearSearch?: () => void }) => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  flush: () => Promise<void>;
}

async function withPanelDom(
  fetchHandler: MockFetchHandler,
  fn: (h: PanelHarness) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/suburbs?view=intelligence',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    fetch: g.fetch,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.fetch = (input: string | URL, init?: RequestInit) => fetchHandler(String(input), init);

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { SuburbStressAndRadarPanel } = await import(
    '@/components/suburb/SuburbStressAndRadarPanel'
  );

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  };

  const h: PanelHarness = {
    doc: dom.window.document,
    renderPanel: async (props = {}) => {
      await act(async () => {
        root.render(ReactMod.createElement(SuburbStressAndRadarPanel, props));
      });
      await flush();
    },
    click: async (el) => {
      assert.ok(el, 'Expected element to exist before clicking');
      await act(async () => {
        (el as HTMLElement).click();
      });
      await flush();
    },
    flush,
  };

  try {
    await fn(h);
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.NodeFilter = prev.NodeFilter;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.fetch = prev.fetch;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    dom.window.close();
  }
}

describe('formatStressUnavailableReason', () => {
  it('maps every backend unavailableReason code to plain language without leaking raw codes', async () => {
    const { formatStressUnavailableReason } = await import(
      '@/components/suburb/SuburbStressAndRadarPanel'
    );

    const codes = [
      'http_502',
      'http_503',
      'arcgis_error_500',
      'arcgis_error_unknown',
      'empty_upstream',
      'timeout',
      'upstream_error',
      'upstream_unavailable',
      null,
      undefined,
    ];

    for (const code of codes) {
      const msg = formatStressUnavailableReason(code);
      assert.ok(msg.length > 20, `Expected plain-language message for ${String(code)}`);
      assert.ok(!msg.includes('_'), `Message must not contain snake_case codes: ${msg}`);
      if (code) {
        assert.ok(!msg.includes(code), `Message must not interpolate raw code "${code}": ${msg}`);
      }
    }
  });
});

describe('SuburbStressAndRadarPanel', () => {
  it('toggling industrial filter re-fetches only /api/suburbs/stress and never blanks or re-fetches Radar', async () => {
    const stressUrls: string[] = [];
    let radarCalls = 0;

    await withPanelDom(
      async (url) => {
        if (url.includes('/api/suburbs/stress')) {
          stressUrls.push(url);
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                rows: [MOCK_STRESS_ROW],
                totalAvailable: 1,
                returnedCount: 1,
                quarantinedCount: 2,
                suppressedCount: 0,
                minSampleFloor: 200,
                suppressionThreshold: 5,
                provenance: 'live-arcgis-valuation-roll',
                unavailableReason: null,
                retrievedAt: '2026-12-31T00:00:00Z',
                attribution: 'City of Cape Town Open Data Portal',
              },
            }),
          } as Response;
        }
        radarCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              items: MOCK_RADAR_ITEMS,
              totalMatched: MOCK_RADAR_ITEMS.length,
              truncatedForPublic: false,
              maxPerSuburb: 3,
              dataStatus: 'illustrative-preview',
              disclaimer: 'Illustrative preview',
              retrievedAt: '2026-12-31T00:00:00Z',
            },
          }),
        } as Response;
      },
      async ({ doc, renderPanel, click }) => {
        await renderPanel();

        assert.equal(stressUrls.length, 1);
        assert.equal(radarCalls, 1);
        assert.ok(stressUrls[0].includes('includeIndustrial=false'));

        const checkbox = doc.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
        assert.ok(checkbox, 'Industrial checkbox should exist');
        await click(checkbox);

        assert.equal(stressUrls.length, 2, 'Toggling industrial checkbox should re-fetch Stress');
        assert.ok(stressUrls[1].includes('includeIndustrial=true'));
        assert.equal(radarCalls, 1, 'Toggling industrial checkbox must NOT re-fetch Radar');

        // Switch to Radar tab and confirm data is immediately visible without a skeleton
        const radarTab = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);
        assert.equal(doc.querySelector('[aria-busy="true"]'), null, 'Radar must not show loading skeleton');
        assert.ok(doc.body.textContent?.includes('Salt River / Woodstock Mixed-Use Corridor'));
      },
    );
  });

  it('forwards searchQuery to /api/suburbs/stress, filters Radar by suburb, and supports Clear search', async () => {
    const stressUrls: string[] = [];
    let cleared = false;

    await withPanelDom(
      async (url) => {
        if (url.includes('/api/suburbs/stress')) {
          stressUrls.push(url);
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                rows: [MOCK_STRESS_ROW],
                totalAvailable: 1,
                returnedCount: 1,
                quarantinedCount: 0,
                suppressedCount: 0,
                minSampleFloor: 200,
                suppressionThreshold: 5,
                provenance: 'live-arcgis-valuation-roll',
                unavailableReason: null,
                retrievedAt: '2026-12-31T00:00:00Z',
                attribution: 'City of Cape Town Open Data Portal',
              },
            }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              items: MOCK_RADAR_ITEMS,
              totalMatched: MOCK_RADAR_ITEMS.length,
              truncatedForPublic: false,
              maxPerSuburb: 3,
              dataStatus: 'illustrative-preview',
              disclaimer: 'Illustrative preview',
              retrievedAt: '2026-12-31T00:00:00Z',
            },
          }),
        } as Response;
      },
      async ({ doc, renderPanel, click }) => {
        await renderPanel({
          searchQuery: 'CLAREMONT',
          onClearSearch: () => {
            cleared = true;
          },
        });

        assert.equal(stressUrls.length, 1);
        assert.ok(
          stressUrls[0].includes('search=CLAREMONT'),
          `Expected search=CLAREMONT in ${stressUrls[0]}`,
        );

        // Switch to Radar tab and confirm only CLAREMONT item is rendered
        const radarTab = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);
        assert.ok(doc.body.textContent?.includes('Main Road PT1 Transit Corridor'));
        assert.ok(!doc.body.textContent?.includes('Salt River / Woodstock Mixed-Use Corridor'));

        // Click Clear search button
        const clearBtn = Array.from(doc.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Clear search'),
        );
        assert.ok(clearBtn, 'Clear search button should be rendered');
        assert.ok(clearBtn.className.includes('min-h-[44px]'), 'Clear search button must be >= 44px');
        await click(clearBtn);
        assert.equal(cleared, true, 'Clicking Clear search should invoke onClearSearch');
      },
    );
  });

  it('recovers from Stress network error and upstream-unavailable outage via 44px Retry button without leaking raw codes', async () => {
    let stressAttempt = 0;
    let radarCalls = 0;

    await withPanelDom(
      async (url) => {
        if (url.includes('/api/suburbs/stress')) {
          stressAttempt += 1;
          if (stressAttempt === 1) {
            return { ok: false, status: 503, json: async () => ({}) } as Response;
          }
          if (stressAttempt === 2) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                data: {
                  rows: [],
                  totalAvailable: 0,
                  returnedCount: 0,
                  quarantinedCount: 0,
                  suppressedCount: 0,
                  minSampleFloor: 200,
                  suppressionThreshold: 5,
                  provenance: 'upstream-unavailable',
                  unavailableReason: 'arcgis_error_500',
                  retrievedAt: '2026-12-31T00:00:00Z',
                  attribution: 'City of Cape Town Open Data Portal',
                },
              }),
            } as Response;
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                rows: [MOCK_STRESS_ROW],
                totalAvailable: 1,
                returnedCount: 1,
                quarantinedCount: 0,
                suppressedCount: 0,
                minSampleFloor: 200,
                suppressionThreshold: 5,
                provenance: 'live-arcgis-valuation-roll',
                unavailableReason: null,
                retrievedAt: '2026-12-31T00:00:00Z',
                attribution: 'City of Cape Town Open Data Portal',
              },
            }),
          } as Response;
        }
        radarCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              items: [],
              totalMatched: 0,
              truncatedForPublic: false,
              maxPerSuburb: 3,
              dataStatus: 'illustrative-preview',
              disclaimer: 'Illustrative preview',
              retrievedAt: '2026-12-31T00:00:00Z',
            },
          }),
        } as Response;
      },
      async ({ doc, renderPanel, click }) => {
        await renderPanel();

        // Attempt 1: HTTP 503 error alert with 44px Retry button
        const alertBanner = doc.querySelector('[role="alert"]');
        assert.ok(alertBanner, 'Error alert banner should render on network failure');
        const retryBtn1 = alertBanner.querySelector('button');
        assert.ok(retryBtn1?.textContent?.includes('Retry'));
        assert.ok(retryBtn1.className.includes('min-h-[44px]'));
        await click(retryBtn1);

        // Attempt 2: upstream-unavailable banner with plain-language copy & no raw code
        const statusText = doc.body.textContent ?? '';
        assert.ok(
          !statusText.includes('arcgis_error_500'),
          'Must never leak raw unavailableReason code into UI',
        );
        assert.ok(statusText.includes('reported a temporary data error'));
        const retryBtn2 = Array.from(doc.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry'),
        );
        assert.ok(retryBtn2, 'Upstream-unavailable banner must include a Retry button');
        assert.ok(retryBtn2.className.includes('min-h-[44px]'));
        await click(retryBtn2);

        // Attempt 3: recovered with live row
        assert.ok(doc.body.textContent?.includes('CLAREMONT'), 'Should recover and render rows after Retry');
        assert.equal(radarCalls, 1, 'Retrying Stress must not re-fetch Acquisition Radar');
      },
    );
  });

  it('uses plain-language copy for subtitle, headers, Radar empty state without search, and attribution footer', async () => {
    await withPanelDom(
      async (url) => {
        if (url.includes('/api/suburbs/stress')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                rows: [MOCK_STRESS_ROW],
                totalAvailable: 1,
                returnedCount: 1,
                quarantinedCount: 0,
                suppressedCount: 0,
                minSampleFloor: 200,
                suppressionThreshold: 5,
                provenance: 'live-arcgis-valuation-roll',
                unavailableReason: null,
                retrievedAt: '2026-12-31T00:00:00Z',
                attribution: 'City of Cape Town Open Data Portal',
              },
            }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              items: [],
              totalMatched: 0,
              truncatedForPublic: false,
              maxPerSuburb: 3,
              dataStatus: 'illustrative-preview',
              disclaimer: 'Illustrative preview',
              retrievedAt: '2026-12-31T00:00:00Z',
            },
          }),
        } as Response;
      },
      async ({ doc, renderPanel, click }) => {
        await renderPanel();

        const stressText = doc.body.textContent ?? '';
        assert.ok(stressText.includes('Service requests per 100 properties'));
        assert.ok(stressText.includes('City of Cape Town Open Data Portal (2022 and 2025 Valuation Rolls)'));
        assert.ok(!stressText.includes('Valuations_Suburbs_for_2022_and_2025'));
        assert.ok(!stressText.includes('Policy 27781'));
        assert.ok(!stressText.includes('C3 / 100'));
        assert.ok(!stressText.includes('n ≥ 200'));
        assert.ok(!stressText.includes('n >= 200'));
        assert.ok(!stressText.includes('n < 5'));

        // Switch to Radar tab with empty items and no search query
        const radarTab = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);

        const radarText = doc.body.textContent ?? '';
        assert.ok(radarText.includes('No acquisition or disposal preview signals are currently available.'));
        assert.ok(
          !radarText.includes('match the current filter'),
          'Radar empty state must not blame a filter when no search is active',
        );
      },
    );
  });

  it('renders neutral UNSCORED badges on Stress 360 and fail-closed unavailable banner on Acquisition Radar', async () => {
    await withPanelDom(
      async (url) => {
        if (url.includes('/api/suburbs/stress')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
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
          } as Response;
        }

        if (url.includes('/api/planning/acquisition-radar/preview')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                items: [],
                totalMatched: 0,
                truncatedForPublic: false,
                maxPerSuburb: 3,
                dataStatus: 'upstream-unavailable',
                disclaimer: ACQUISITION_RADAR_DISCLAIMER,
                retrievedAt: '2026-12-31T00:00:00.000Z',
              },
            }),
          } as Response;
        }

        return { ok: false, status: 404, json: async () => ({}) } as Response;
      },
      async ({ doc, renderPanel, click }) => {
        await renderPanel();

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

  it('contains zero occurrences of misspelled 13quad in SuburbStressAndRadarPanel.tsx', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/components/suburb/SuburbStressAndRadarPanel.tsx'),
      'utf8',
    );
    assert.equal(src.includes('13quad'), false);
    assert.equal(src.includes('SARS Section 13quat UDZ'), true);
  });
});
