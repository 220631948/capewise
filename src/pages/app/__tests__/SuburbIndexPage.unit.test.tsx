/**
 * ============================================================
 * FILE: src/pages/app/__tests__/SuburbIndexPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for SuburbIndexPage and SuburbTermsOfUseBanner verifying
 *   non-blocking table rendering, inline banner dismissal persistence under
 *   `suburb-terms-acknowledged`, compact attribution footer visibility,
 *   synchronous initial state without layout shift, safe fallback when
 *   localStorage throws, and removal of legacy dead terms code.
 *
 * RESPONSIBILITIES:
 *   - Verify SuburbTable renders immediately on /app/suburbs and /app/suburbs?search=<suburb>
 *     without any AlertDialog modal
 *   - Verify inline banner discloses CoCT Open Data Portal, GV2025 roll, as-is disclaimer,
 *     and CoCT Open Data Terms of Use link
 *   - Verify clicking Dismiss hides the banner and persists `suburb-terms-acknowledged`
 *   - Verify returning visits read `suburb-terms-acknowledged` synchronously and keep banner hidden
 *   - Verify compact attribution footer stays visible before and after banner dismissal
 *   - Verify safe fallback when localStorage.getItem / setItem throw errors
 *   - Verify no legacy `suburb-dashboard-acknowledged` or `#data-status-banner` references remain
 *   - Verify `src/components/suburb/index.ts` does not re-export or import `SuburbChoroplethLayer` or `maplibre-gl`
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting SuburbIndexPage provenance UX and accessibility.
 *
 * KEY ELEMENTS:
 *   - jsdom + MemoryRouter + React 19 createRoot + act test harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/SuburbIndexPage, @/components/suburb
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added regression guard verifying src/components/suburb/index.ts
 *     does not re-export SuburbChoroplethLayer or reference maplibre-gl.
 *   - 2026-12-25: Initial test suite for inline provenance banner & unconditional table render.
 * ============================================================
 */

import { describe, it } from 'node:test';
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

const ROOT = process.cwd();

const MOCK_SUBURBS_RESPONSE = {
  suburbs: [
    {
      suburb: 'Camps Bay',
      medianValueZar: 15000000,
      zarPerSqm: 30000,
      propertyCount: 50,
      valueChangePct: 12.5,
      provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
    },
    {
      suburb: 'Sea Point',
      medianValueZar: 12000000,
      zarPerSqm: 28000,
      propertyCount: 40,
      valueChangePct: 10.1,
      provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
    },
  ],
  total: 2,
  totalPages: 1,
};

interface DomHarness {
  doc: Document;
  win: JSDOM['window'];
  mountPage: (initialEntry?: string) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
}

async function withDom(
  fn: (h: DomHarness) => Promise<void>,
  options?: { throwingStorage?: boolean; initialStorage?: Record<string, string> },
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/suburbs',
  });

  if (options?.initialStorage) {
    for (const [key, value] of Object.entries(options.initialStorage)) {
      dom.window.localStorage.setItem(key, value);
    }
  }

  const throwingStorage = {
    get length() {
      return 0;
    },
    clear() {
      throw new Error('Storage disabled');
    },
    getItem() {
      throw new Error('Storage read blocked');
    },
    key() {
      throw new Error('Storage disabled');
    },
    removeItem() {
      throw new Error('Storage disabled');
    },
    setItem() {
      throw new Error('Storage write blocked');
    },
  } as unknown as Storage;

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
    localStorage: g.localStorage,
    fetch: g.fetch,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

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
  g.localStorage = options?.throwingStorage ? throwingStorage : dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;

  g.fetch = async (input: string | URL) => {
    const url = String(input);
    const parsed = new URL(url, 'http://localhost');
    const search = (parsed.searchParams.get('search') ?? '').trim().toLowerCase();
    const suburbs = search
      ? MOCK_SUBURBS_RESPONSE.suburbs.filter((s) => s.suburb.toLowerCase().includes(search))
      : MOCK_SUBURBS_RESPONSE.suburbs;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        suburbs,
        total: suburbs.length,
        totalPages: 1,
      }),
    } as Response;
  };

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Route, Routes } = await import('react-router');
  const { SuburbIndexPage } = await import('@/pages/app/SuburbIndexPage');

  const container = dom.window.document.getElementById('app')!;
  let root = createRoot(container);

  const h: DomHarness = {
    doc: dom.window.document,
    win: dom.window,
    mountPage: async (initialEntry = '/app/suburbs') => {
      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: [initialEntry] },
            ReactMod.createElement(
              Routes,
              null,
              ReactMod.createElement(Route, {
                path: '/app/suburbs',
                element: ReactMod.createElement(SuburbIndexPage),
              }),
            ),
          ),
        );
      });
      // Flush async fetch microtasks
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      root = createRoot(container);
    },
    click: async (el) => {
      assert.ok(el, 'Expected element to exist before clicking');
      await act(async () => {
        (el as HTMLElement).click();
      });
    },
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
    g.localStorage = prev.localStorage;
    g.fetch = prev.fetch;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    dom.window.close();
  }
}

describe('SuburbIndexPage inline provenance banner', () => {
  it('renders SuburbTable immediately without a blocking AlertDialog on /app/suburbs and /app/suburbs?search=<suburb>', async () => {
    await withDom(async ({ doc, mountPage, unmount }) => {
      await mountPage('/app/suburbs');

      assert.equal(doc.querySelector('[role="alertdialog"]'), null, 'Must not render blocking AlertDialog');
      assert.ok(doc.body.textContent?.includes('Camps Bay'), 'SuburbTable must render immediately');
      assert.ok(doc.body.textContent?.includes('Sea Point'), 'SuburbTable must render all rows');

      const banner = doc.querySelector('section[aria-label="Data Provenance & Terms of Use"]');
      assert.ok(banner, 'Inline provenance banner should be visible on first visit');
      assert.ok(banner.textContent?.includes('General Valuation 2025 (GV2025)'));
      assert.ok(banner.textContent?.includes('as-is'));
      assert.ok(
        banner.querySelector('a[href*="Valuations_Suburbs_for_2022_and_2025"]'),
        'Banner must link to CoCT Open Data Portal',
      );
      assert.ok(
        banner.querySelector('a[href="https://www.capetown.gov.za/General/Terms-of-use-open-data"]'),
        'Banner must link to CoCT Open Data Terms of Use',
      );

      // Verify WCAG AA dismiss button attributes
      const dismissBtn = banner.querySelector(
        'button[aria-label="Dismiss data provenance and terms notice"]',
      );
      assert.ok(dismissBtn, 'Dismiss button must have accessible aria-label');
      assert.equal(dismissBtn.getAttribute('type'), 'button');
      assert.ok(dismissBtn.className.includes('min-h-[44px]'), 'Dismiss button must meet 44px touch target');
      assert.ok(dismissBtn.className.includes('focus-visible:ring-focus-ring'), 'Dismiss button must have visible focus ring');

      // Re-mount with ?search=Camps%20Bay
      await unmount();
      await mountPage('/app/suburbs?search=Camps%20Bay');
      assert.equal(doc.querySelector('[role="alertdialog"]'), null);
      assert.ok(doc.body.textContent?.includes('Camps Bay'));
      assert.ok(!doc.body.textContent?.includes('Sea Point'));
    });
  });

  it('dismisses the banner, persists suburb-terms-acknowledged, and keeps banner hidden on return visits while preserving compact attribution', async () => {
    await withDom(async ({ doc, win, mountPage, unmount, click }) => {
      await mountPage('/app/suburbs');

      const dismissBtn = doc.querySelector(
        'button[aria-label="Dismiss data provenance and terms notice"]',
      );
      assert.ok(dismissBtn, 'Expected dismiss button on first visit');

      await click(dismissBtn);

      assert.equal(
        doc.querySelector('section[aria-label="Data Provenance & Terms of Use"]'),
        null,
        'Banner must hide immediately on dismiss',
      );

      const storedRaw = win.localStorage.getItem('suburb-terms-acknowledged');
      assert.ok(storedRaw, 'Dismissal must persist under suburb-terms-acknowledged');
      const parsed = JSON.parse(storedRaw);
      assert.equal(parsed.acknowledged, true);
      assert.equal(typeof parsed.acknowledgedAt, 'string');

      // Compact attribution footer remains visible after dismissal
      const footer = doc.querySelector('footer[aria-label="Data provenance attribution"]');
      assert.ok(footer, 'Compact attribution footer must remain visible after dismissal');
      assert.ok(
        footer.querySelector('a[href="https://www.capetown.gov.za/General/Terms-of-use-open-data"]'),
        'Footer must link to City of Cape Town Open Data Terms of Use',
      );

      // Simulate reload / return visit — banner stays hidden synchronously
      await unmount();
      await mountPage('/app/suburbs');
      assert.equal(
        doc.querySelector('section[aria-label="Data Provenance & Terms of Use"]'),
        null,
        'Returning visit must keep banner hidden',
      );
      assert.ok(doc.body.textContent?.includes('Camps Bay'), 'Table still renders on return visit');
      assert.ok(
        doc.querySelector('footer[aria-label="Data provenance attribution"]'),
        'Compact attribution footer stays visible on return visit',
      );
    });
  });

  it('falls back safely without crashing when localStorage throws on read and write', async () => {
    await withDom(
      async ({ doc, mountPage, click }) => {
        await mountPage('/app/suburbs');

        assert.ok(doc.body.textContent?.includes('Camps Bay'), 'Table renders when localStorage throws');
        const banner = doc.querySelector('section[aria-label="Data Provenance & Terms of Use"]');
        assert.ok(banner, 'Banner renders safely when localStorage.getItem throws');

        const dismissBtn = banner.querySelector(
          'button[aria-label="Dismiss data provenance and terms notice"]',
        );
        await click(dismissBtn);

        assert.equal(
          doc.querySelector('section[aria-label="Data Provenance & Terms of Use"]'),
          null,
          'Banner still dismisses in UI state when localStorage.setItem throws',
        );
        assert.ok(
          doc.querySelector('footer[aria-label="Data provenance attribution"]'),
          'Compact attribution footer remains visible when localStorage throws',
        );
      },
      { throwingStorage: true },
    );
  });

  it('removes legacy unwritten storage key, dead terms handlers, and empty data-status-banner from SuburbIndexPage', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/pages/app/SuburbIndexPage.tsx'), 'utf8');
    assert.equal(src.includes('suburb-dashboard-acknowledged'), false);
    assert.equal(src.includes('isTermsAcknowledged'), false);
    assert.equal(src.includes('handleTermsAccept'), false);
    assert.equal(src.includes('data-status-banner'), false);
  });

  it('keeps SuburbChoroplethLayer and maplibre-gl out of the suburb barrel', () => {
    const barrelSrc = fs.readFileSync(path.join(ROOT, 'src/components/suburb/index.ts'), 'utf8');
    const codeOnly = barrelSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.equal(
      codeOnly.includes('SuburbChoroplethLayer'),
      false,
      'src/components/suburb/index.ts must not re-export SuburbChoroplethLayer',
    );
    assert.equal(
      codeOnly.includes('maplibre-gl'),
      false,
      'src/components/suburb/index.ts must not reference maplibre-gl',
    );
  });
});

describe('SuburbIndexPage top-level Directory and Stress & Radar tabs', () => {
  it('defaults to Suburb Directory on /app/suburbs?search=Camps%20Bay without mounting or fetching Stress & Radar', async () => {
    const requestedUrls: string[] = [];
    await withDom(async ({ doc, mountPage }) => {
      const baseFetch = globalThis.fetch;
      globalThis.fetch = async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        requestedUrls.push(url);
        return baseFetch(input, init);
      };

      await mountPage('/app/suburbs?search=Camps%20Bay');

      const tabs = Array.from(doc.querySelectorAll('[role="tab"]'));
      const directoryTab = tabs.find((el) => el.textContent?.includes('Suburb Directory'));
      const intelligenceTab = tabs.find((el) => el.textContent?.includes('Stress & Radar'));
      assert.ok(directoryTab, 'Suburb Directory tab should render');
      assert.ok(intelligenceTab, 'Stress & Radar tab should render');
      assert.equal(directoryTab.getAttribute('aria-selected'), 'true');
      assert.equal(intelligenceTab.getAttribute('aria-selected'), 'false');

      // SuburbTable is visible and Stress & Radar panel is not mounted
      assert.ok(doc.body.textContent?.includes('Camps Bay'));
      assert.equal(
        doc.querySelector('section[aria-label="Infrastructure Stress and Acquisition Radar"]'),
        null,
        'SuburbStressAndRadarPanel must not mount while Suburb Directory is active',
      );
      assert.equal(
        requestedUrls.some(
          (u) => u.includes('/api/suburbs/stress') || u.includes('/api/planning/acquisition-radar/preview'),
        ),
        false,
        'No intelligence API requests may fire while Suburb Directory is active',
      );
    });
  });

  it('mounts Stress & Radar on ?view=intelligence and forwards ?search= to /api/suburbs/stress', async () => {
    const requestedUrls: string[] = [];
    await withDom(async ({ doc, mountPage }) => {
      const baseFetch = globalThis.fetch;
      globalThis.fetch = async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes('/api/suburbs/stress')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                rows: [
                  {
                    suburb: 'CLAREMONT',
                    propertyCount: 3420,
                    gv2022MedianZar: 4500000,
                    gv2025MedianZar: 5100000,
                    gvDeltaPct: 13.3,
                    c3OpenCount: 120,
                    c3Per100Properties: 3.5,
                    waterUsageIndex: 88,
                    arrearsSharePct: 4.1,
                    stressScore: 42,
                    stressTier: 'NORMAL',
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
                retrievedAt: '2026-12-31T00:00:00Z',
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
                dataStatus: 'illustrative-preview',
                disclaimer: 'Illustrative preview',
                retrievedAt: '2026-12-31T00:00:00Z',
              },
            }),
          } as Response;
        }
        return baseFetch(input, init);
      };

      await mountPage('/app/suburbs?search=CLAREMONT&view=intelligence');

      const panel = doc.querySelector(
        'section[aria-label="Infrastructure Stress and Acquisition Radar"]',
      );
      assert.ok(panel, 'Stress & Radar panel should mount when ?view=intelligence');
      assert.ok(
        requestedUrls.some((u) => u.includes('/api/suburbs/stress') && u.includes('search=CLAREMONT')),
        'Stress endpoint should receive ?search=CLAREMONT',
      );
      assert.ok(
        requestedUrls.some((u) => u.includes('/api/planning/acquisition-radar/preview')),
        'Radar preview endpoint should be fetched when Stress & Radar tab is active',
      );
      assert.ok(panel.textContent?.includes('CLAREMONT'));
    });
  });
});
