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
 *   - 2026-12-28: Added end-to-end jsdom tests for search focus retention during
 *     300ms debounced off-page queries, in-place retry after 502 errors,
 *     bidirectional URL parameter sync & restoration, CompareContext + CompareTray
 *     integration, and single/multi-page cancellable CSV export with GV2025 provenance.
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
  source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
};

interface DownloadedCsvCapture {
  filename: string;
  content: string;
}

interface DomHarness {
  doc: Document;
  win: JSDOM['window'];
  mountPage: (initialEntry?: string) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  typeSearch: (input: HTMLInputElement, value: string) => Promise<void>;
  waitMs: (ms: number) => Promise<void>;
  getLocation: () => { pathname: string; search: string };
  downloads: DownloadedCsvCapture[];
  fetchCalls: string[];
}

async function withDom(
  fn: (h: DomHarness) => Promise<void>,
  options?: {
    throwingStorage?: boolean;
    initialStorage?: Record<string, string>;
    fetchHandler?: (url: string, init?: RequestInit) => Promise<Response>;
  },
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
    localStorage: g.localStorage,
    fetch: g.fetch,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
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
  g.localStorage = options?.throwingStorage ? throwingStorage : dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;

  const blobMap = new Map<string, Blob>();
  const downloads: DownloadedCsvCapture[] = [];
  let blobSeq = 0;

  URL.createObjectURL = (blob: Blob | MediaSource) => {
    blobSeq += 1;
    const url = `blob:test-${blobSeq}`;
    if (blob instanceof Blob) {
      blobMap.set(url, blob);
    }
    return url;
  };
  URL.revokeObjectURL = () => {};

  const origAnchorClick = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function clickCapture(this: HTMLAnchorElement) {
    const dl = this.getAttribute('download');
    if (dl && this.href && blobMap.has(this.href)) {
      const blob = blobMap.get(this.href)!;
      void blob.text().then((content) => {
        downloads.push({ filename: dl, content });
      });
      return;
    }
    return origAnchorClick.call(this);
  };

  const fetchCalls: string[] = [];

  g.fetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push(url);
    if (options?.fetchHandler) {
      return options.fetchHandler(url, init);
    }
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
        source: MOCK_SUBURBS_RESPONSE.source,
      }),
    } as Response;
  };

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Route, Routes, useLocation } = await import('react-router');
  const { CompareProvider } = await import('@/contexts/CompareContext');
  const { CompareTray } = await import('@/components/compare/CompareTray');
  const { SuburbIndexPage } = await import('@/pages/app/SuburbIndexPage');

  let currentLocation = { pathname: '/app/suburbs', search: '' };
  const LocationObserver = () => {
    const loc = useLocation();
    currentLocation = { pathname: loc.pathname, search: loc.search };
    return null;
  };

  const container = dom.window.document.getElementById('app')!;
  let root = createRoot(container);

  const h: DomHarness = {
    doc: dom.window.document,
    win: dom.window,
    downloads,
    fetchCalls,
    getLocation: () => currentLocation,
    mountPage: async (initialEntry = '/app/suburbs') => {
      await act(async () => {
        root.render(
          ReactMod.createElement(
            MemoryRouter,
            { initialEntries: [initialEntry] },
            ReactMod.createElement(
              CompareProvider,
              { autoHydrate: false },
              ReactMod.createElement(LocationObserver),
              ReactMod.createElement(
                Routes,
                null,
                ReactMod.createElement(Route, {
                  path: '/app/suburbs',
                  element: ReactMod.createElement(SuburbIndexPage),
                }),
                ReactMod.createElement(Route, {
                  path: '/app/compare',
                  element: ReactMod.createElement('div', { 'data-testid': 'compare-page' }, 'Compare Page'),
                }),
              ),
              ReactMod.createElement(CompareTray),
            ),
          ),
        );
      });
      // Flush async fetch microtasks
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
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
    typeSearch: async (input, value) => {
      const valueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        valueSetter?.call(input, value);
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
    },
    waitMs: async (ms: number) => {
      await act(async () => {
        await new Promise((r) => setTimeout(r, ms));
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.window.HTMLAnchorElement.prototype.click = origAnchorClick;
    URL.createObjectURL = prev.createObjectURL;
    URL.revokeObjectURL = prev.revokeObjectURL;
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLFormElement = prev.HTMLFormElement;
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
});

describe('SuburbIndexPage URL sync, persistent search, retry, compare, and CSV export', () => {
  it('retains search focus during debounced off-page queries without flashing an empty state', async () => {
    const allSuburbs = [
      ...MOCK_SUBURBS_RESPONSE.suburbs,
      {
        suburb: 'Claremont',
        medianValueZar: 4800000,
        zarPerSqm: 23000,
        propertyCount: 95,
        valueChangePct: 9.4,
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
      },
    ];

    await withDom(
      async ({ doc, mountPage, typeSearch, waitMs, getLocation }) => {
        await mountPage('/app/suburbs');

        const searchInput = doc.querySelector('input[type="search"]') as HTMLInputElement | null;
        assert.ok(searchInput, 'Search input must be mounted');
        searchInput.focus();
        assert.equal(doc.activeElement, searchInput);

        // Type an off-page suburb name (Claremont is not in the initial page 1 results)
        await typeSearch(searchInput, 'Claremont');

        // Immediately before 300ms debounce fires: focus retained, previous rows visible, no false empty flash
        assert.equal(doc.activeElement, searchInput, 'Focus must stay in search input while typing');
        assert.ok(doc.body.textContent?.includes('Camps Bay'), 'Previous rows stay visible during debounce');
        assert.ok(!doc.body.textContent?.includes('No suburbs match'), 'Must not flash false empty state');

        // Wait for 300ms debounce + fetch
        await waitMs(380);

        assert.equal(doc.activeElement, searchInput, 'Focus must stay in search input after debounced fetch resolves');
        assert.ok(doc.body.textContent?.includes('Claremont'), 'Off-page suburb renders after server response');
        assert.equal(getLocation().search, '?search=Claremont', 'URL query syncs debounced search');
      },
      {
        fetchHandler: async (url) => {
          const parsed = new URL(url, 'http://localhost');
          const search = (parsed.searchParams.get('search') ?? '').trim().toLowerCase();
          const rows = search
            ? allSuburbs.filter((s) => s.suburb.toLowerCase().includes(search))
            : MOCK_SUBURBS_RESPONSE.suburbs; // initial page 1 excludes Claremont
          return {
            ok: true,
            status: 200,
            json: async () => ({
              suburbs: rows,
              total: rows.length,
              totalPages: 1,
              source: MOCK_SUBURBS_RESPONSE.source,
            }),
          } as Response;
        },
      },
    );
  });

  it('recovers from a simulated 502 error in place via Retry without reloading the window', async () => {
    let attempts = 0;

    await withDom(
      async ({ doc, mountPage, click, waitMs }) => {
        await mountPage('/app/suburbs?search=Camps%20Bay');

        assert.ok(doc.body.textContent?.includes('Failed to load suburb data'), 'Error state must display');
        const searchInput = doc.querySelector('input[type="search"]') as HTMLInputElement | null;
        assert.ok(searchInput, 'Search bar must remain mounted during error state');
        assert.equal(searchInput.value, 'Camps Bay', 'Typed search query must be preserved on error');

        const retryBtn = Array.from(doc.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Retry'),
        );
        assert.ok(retryBtn, 'Retry button must render inside error panel');

        await click(retryBtn);
        await waitMs(30);

        assert.equal(attempts, 2, 'Clicking Retry must trigger in-place refetch');
        assert.ok(doc.body.textContent?.includes('Camps Bay'), 'Table must recover with suburb rows');
        assert.ok(!doc.body.textContent?.includes('Failed to load suburb data'), 'Error banner must clear');
      },
      {
        fetchHandler: async () => {
          attempts += 1;
          if (attempts === 1) {
            return {
              ok: false,
              status: 502,
              json: async () => ({ error: 'UPSTREAM_UNAVAILABLE' }),
            } as Response;
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              suburbs: [MOCK_SUBURBS_RESPONSE.suburbs[0]],
              total: 1,
              totalPages: 1,
              source: MOCK_SUBURBS_RESPONSE.source,
            }),
          } as Response;
        },
      },
    );
  });

  it('syncs search, sort, dir, and page to URL params (omitting defaults) and restores exact state on remount', async () => {
    await withDom(
      async ({ doc, mountPage, unmount, click, waitMs, getLocation, fetchCalls }) => {
        await mountPage('/app/suburbs');

        // Default URL should be clean (no default params)
        assert.equal(getLocation().search, '');

        // Sort by ZAR/m² (defaults to desc, which is default dir so dir is omitted)
        const zarHeaderBtn = Array.from(doc.querySelectorAll('th button')).find((b) =>
          b.textContent?.includes('ZAR/m²'),
        );
        assert.ok(zarHeaderBtn, 'ZAR/m² sortable column button must exist');
        await click(zarHeaderBtn);
        await waitMs(20);
        assert.equal(getLocation().search, '?sort=zarPerSqm', 'Non-default sort added, default dir/page omitted');

        // Toggle same column -> dir=asc
        await click(zarHeaderBtn);
        await waitMs(20);
        assert.equal(getLocation().search, '?sort=zarPerSqm&dir=asc');

        // Advance to page 2
        const nextBtn = Array.from(doc.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Next',
        );
        assert.ok(nextBtn, 'Next pagination button must exist');
        await click(nextBtn);
        await waitMs(20);
        assert.equal(getLocation().search, '?sort=zarPerSqm&dir=asc&page=2');

        // Simulate navigating to /app/areas/:slug and pressing Back (remount with saved URL)
        const savedUrl = `/app/suburbs${getLocation().search}`;
        fetchCalls.length = 0;
        await unmount();
        await mountPage(savedUrl);

        assert.ok(
          fetchCalls.some(
            (u) =>
              u.includes('sort=zarPerSqm') &&
              u.includes('dir=asc') &&
              u.includes('page=2'),
          ),
          `Expected restored fetch to include sort=zarPerSqm&dir=asc&page=2, got: ${fetchCalls.join(', ')}`,
        );
        assert.ok(doc.body.textContent?.includes('Page 2 of 3'), 'Restored pagination must show Page 2 of 3');
      },
      {
        fetchHandler: async (url) => {
          const parsed = new URL(url, 'http://localhost');
          const page = Number(parsed.searchParams.get('page') ?? '1');
          return {
            ok: true,
            status: 200,
            json: async () => ({
              suburbs: MOCK_SUBURBS_RESPONSE.suburbs,
              total: 60,
              totalPages: 3,
              page,
              source: MOCK_SUBURBS_RESPONSE.source,
            }),
          } as Response;
        },
      },
    );
  });

  it('adds hydrated suburb to CompareContext, reveals CompareTray, and navigates to /app/compare', async () => {
    await withDom(async ({ doc, mountPage, click, getLocation }) => {
      await mountPage('/app/suburbs');

      const compareBtn = doc.querySelector(
        'button[aria-label="Add Camps Bay to compare"]',
      ) as HTMLButtonElement | null;
      assert.ok(compareBtn, 'Per-row Compare button must render for Camps Bay');

      await click(compareBtn);

      // CompareTray should appear with 1/4 count and Compare Now CTA
      assert.ok(doc.body.textContent?.includes('1/4'), 'CompareTray should display 1/4 count');
      const compareNowBtn = Array.from(doc.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Compare Now'),
      );
      assert.ok(compareNowBtn, 'CompareTray must render Compare Now button');

      await click(compareNowBtn);
      assert.equal(getLocation().pathname, '/app/compare', 'Compare Now must navigate to /app/compare');
    });
  });

  it('exports single-page CSV immediately with RFC 4180 escaping and CoCT GV2025 provenance', async () => {
    const specialSuburbs = [
      {
        suburb: 'De Waterkant, "Village"',
        medianValueZar: 9500000,
        zarPerSqm: 41234.6,
        propertyCount: 120,
        valueChangePct: 14.2,
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
      },
    ];

    await withDom(
      async ({ doc, mountPage, click, waitMs, downloads, fetchCalls }) => {
        await mountPage('/app/suburbs');
        const callsBeforeExport = fetchCalls.length;

        const exportBtn = doc.querySelector(
          'button[aria-label="Export filtered suburbs to CSV"]',
        ) as HTMLButtonElement | null;
        assert.ok(exportBtn, 'Export CSV button must render');
        assert.ok(exportBtn.className.includes('min-h-[44px]'), 'Export CSV button must meet 44px touch target');

        await click(exportBtn);
        await waitMs(20);

        assert.equal(fetchCalls.length, callsBeforeExport, 'Single-page export must not make extra network requests');
        assert.equal(downloads.length, 1, 'Expected one CSV download');
        assert.equal(downloads[0].filename, 'capewise-suburbs-gv2025.csv');
        assert.ok(
          downloads[0].content.startsWith('Suburb,Median Value (ZAR),ZAR/m²,Properties on Record,Value Change (%),Provenance') ||
            downloads[0].content.startsWith('\uFEFFSuburb,Median Value (ZAR),ZAR/m²,Properties on Record,Value Change (%),Provenance'),
          `Expected CSV header line, got: ${downloads[0].content.slice(0, 120)}`,
        );
        assert.ok(
          downloads[0].content.includes('"De Waterkant, ""Village""",9500000,41235,120,14.2,CCT Open Data Portal — municipal valuation roll GV2025'),
          `Expected escaped CSV row with GV2025 provenance, got:\n${downloads[0].content}`,
        );
      },
      {
        fetchHandler: async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({
              suburbs: specialSuburbs,
              total: 1,
              totalPages: 1,
              source: MOCK_SUBURBS_RESPONSE.source,
            }),
          }) as Response,
      },
    );
  });

  it('exports multi-page results sequentially with pageSize=100 and supports cancellation', async () => {
    let resolveSecondPage: (() => void) | null = null;
    let abortedSecondPage = false;

    await withDom(
      async ({ doc, mountPage, click, waitMs, downloads, fetchCalls }) => {
        await mountPage('/app/suburbs');
        fetchCalls.length = 0;

        const exportBtn = doc.querySelector(
          'button[aria-label="Export filtered suburbs to CSV"]',
        ) as HTMLButtonElement | null;
        assert.ok(exportBtn);

        // Start multi-page export (pauses on page 2)
        await click(exportBtn);
        await waitMs(20);

        const cancelBtn = doc.querySelector(
          'button[aria-label="Cancel CSV export"]',
        ) as HTMLButtonElement | null;
        assert.ok(cancelBtn, 'Cancel button must appear while multi-page export is in progress');

        // Cancel in-flight export
        await click(cancelBtn);
        await waitMs(20);
        assert.equal(abortedSecondPage, true, 'Cancelling export must abort in-flight page fetch');
        assert.equal(downloads.length, 0, 'Cancelled export must not trigger download');

        // Start again and let both pages resolve
        resolveSecondPage = null;
        abortedSecondPage = false;
        fetchCalls.length = 0;

        const exportBtnAgain = doc.querySelector(
          'button[aria-label="Export filtered suburbs to CSV"]',
        ) as HTMLButtonElement | null;
        await click(exportBtnAgain);
        await waitMs(20);
        resolveSecondPage?.();
        await waitMs(30);

        assert.equal(fetchCalls.length, 2, 'Multi-page export must fetch pages sequentially');
        assert.ok(fetchCalls[0].includes('page=1&pageSize=100'), 'First export page must cap pageSize=100');
        assert.ok(fetchCalls[1].includes('page=2&pageSize=100'), 'Second export page must cap pageSize=100');
        assert.equal(downloads.length, 1, 'Completed multi-page export must trigger CSV download');
        assert.ok(downloads[0].content.includes('Camps Bay'));
        assert.ok(downloads[0].content.includes('Claremont'));
        assert.ok(downloads[0].content.includes('GV2025'));
      },
      {
        fetchHandler: async (url, init) => {
          const parsed = new URL(url, 'http://localhost');
          const page = Number(parsed.searchParams.get('page') ?? '1');
          const pageSize = Number(parsed.searchParams.get('pageSize') ?? '20');

          if (pageSize === 100 && page === 2) {
            await new Promise<void>((resolve, reject) => {
              resolveSecondPage = resolve;
              init?.signal?.addEventListener('abort', () => {
                abortedSecondPage = true;
                reject(new DOMException('Aborted', 'AbortError'));
              });
            });
            return {
              ok: true,
              status: 200,
              json: async () => ({
                suburbs: [
                  {
                    suburb: 'Claremont',
                    medianValueZar: 4800000,
                    zarPerSqm: 23000,
                    propertyCount: 95,
                    valueChangePct: 9.4,
                    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
                  },
                ],
                total: 150,
                totalPages: 2,
                source: MOCK_SUBURBS_RESPONSE.source,
              }),
            } as Response;
          }

          return {
            ok: true,
            status: 200,
            json: async () => ({
              suburbs: [MOCK_SUBURBS_RESPONSE.suburbs[0]],
              total: 150,
              totalPages: pageSize === 100 ? 2 : 8,
              source: MOCK_SUBURBS_RESPONSE.source,
            }),
          } as Response;
        },
      },
    );
  });
});
