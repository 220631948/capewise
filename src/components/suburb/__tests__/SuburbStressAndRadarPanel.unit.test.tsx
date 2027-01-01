/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbStressAndRadarPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SuburbStressAndRadarPanel and suburbStressRadarCsv verifying:
 *   - Guest preview fetches unified GET /api/planning/acquisition-radar without
 *     Authorization header and displays hidden signal count, blurred locked
 *     teaser rows (redacted cells aria-hidden), and Sign-Up/Sign-In CTAs with
 *     tab-preserving returnTo=/app/suburbs?tab=radar.
 *   - Shared URL query state for search, tab, includeIndustrial, filters, and
 *     sort plus reload restoration.
 *   - Signed-in users fetch GET /api/planning/acquisition-radar with Bearer
 *     token and see all 12 signals with unlocked status and no lock banner or
 *     blurred teaser rows.
 *   - HTTP 401 and getIdToken() rejection fall back cleanly to unauthenticated
 *     public preview with a session-expired sign-in prompt while preserving
 *     Stress 360° rows.
 *   - /api/suburbs/stress loads immediately without waiting on isAuthReady.
 *   - Independent inline Retry buttons inside stressError and radarError alerts
 *     re-fetch only the failed endpoint.
 *   - Client-side UTF-8 CSV export containing only filtered/sorted rows and
 *     provenance headers with zero Deeds Office claims.
 *   - Every Stress 360° and Acquisition Radar row provides /app/areas/:slug and
 *     /app/map?allotmentArea=... links inside MemoryRouter and standalone with
 *     44px touch targets and visible focus rings.
 *   - Neutral UNSCORED stress badges, fail-closed upstream-unavailable radar
 *     banner, and zero occurrences of misspelled 13quad.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test run via tsx --test.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:module, jsdom,
 *     react, react-dom/client, react-router
 *   - @/components/suburb/SuburbStressAndRadarPanel
 *   - @/contexts/AuthContext
 *   - @/services/planning/acquisitionRadarService
 *   - @/utils/suburbStressRadarCsv
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Unified dual-mode acquisition radar, blurred locked teasers,
 *     ?tab=radar sync, 401/token fallback, row links, URL filter/sort sync,
 *     inline Retry, CSV export, and fail-closed tests.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { buildRadarCsv, buildStressCsv } from '@/utils/suburbStressRadarCsv';
import {
  ACQUISITION_RADAR_DISCLAIMER,
  scoreRadarItem,
  type AcquisitionRadarItem,
  type AcquisitionRadarResult,
  type AcquisitionRadarSources,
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

const MOCK_RADAR_SOURCES: AcquisitionRadarSources = {
  valuationRoll: { status: 'live', dataset: 'Valuations_Suburbs_for_2022_and_2025' },
  municipalDisposals: { status: 'live', dataset: 'Property_Disposals_Jan_2025_to_June_2026' },
  developmentPipeline: { status: 'live', dataset: 'Building_Plan_Approvals_2014_to_2025' },
  udzEligibility: { status: 'indicative', dataset: 'SARS Section 13quat UDZ' },
  substationCapacity: {
    status: 'unverified',
    dataset: 'CoCT Substations',
    reason: 'live_spare_mva_feed_unavailable',
  },
};

const MOCK_STRESS_ROWS: SuburbStressRow[] = [
  {
    suburb: 'Sea Point',
    propertyCount: 1420,
    gv2022MedianZar: 4_100_000,
    gv2025MedianZar: 4_850_000,
    gvDeltaPct: 18.3,
    c3OpenCount: 91,
    c3Per100Properties: 6.4,
    waterUsageIndex: null,
    arrearsSharePct: null,
    stressScore: 72,
    stressTier: 'HIGH',
    suppressed: false,
    suppressionReason: null,
    industrialQuarantined: false,
    provenance: 'live-arcgis-valuation-roll',
  },
  {
    suburb: 'Camps Bay',
    propertyCount: 860,
    gv2022MedianZar: 13_200_000,
    gv2025MedianZar: 15_100_000,
    gvDeltaPct: 14.4,
    c3OpenCount: 18,
    c3Per100Properties: 2.1,
    waterUsageIndex: null,
    arrearsSharePct: null,
    stressScore: 41,
    stressTier: 'ELEVATED',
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
  quarantinedCount: 4,
  suppressedCount: 2,
  minSampleFloor: 200,
  suppressionThreshold: 5,
  provenance: 'live-arcgis-valuation-roll',
  unavailableReason: null,
  retrievedAt: '2026-12-31T00:00:00.000Z',
  attribution: 'City of Cape Town Open Data Portal (GV2025)',
};

const UNSCORED_STRESS_SNAPSHOT: SuburbStressSnapshot = {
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
};

const MOCK_RADAR_ITEMS: AcquisitionRadarItem[] = Array.from({ length: 12 }, (_, idx) => {
  const suburbs = ['WOODSTOCK', 'BELLVILLE', 'SALT RIVER', 'CLAREMONT', 'OBSERVATORY', 'WYNBERG'];
  const suburb = suburbs[idx % suburbs.length];
  return scoreRadarItem({
    id: `radar-fixture-${idx + 1}`,
    suburb,
    label: `${suburb} Opportunity Pocket #${idx + 1}`,
    zoningBand: idx % 2 === 0 ? 'MU2' : 'GR4',
    gvDeltaPct: 16 + (idx % 5),
    pipelineCases12m: 12 + idx,
    substationSpareMva: idx % 3 === 0 ? 8.5 : 3.2,
    paperBulkHeadroomRatio: 2.1,
    udzEligible: idx % 2 === 0,
    disposalActive: idx % 4 === 0,
    provenance: 'unit-test-fixture',
  });
});

const PREVIEW_RADAR_RESULT: AcquisitionRadarResult = {
  items: MOCK_RADAR_ITEMS.slice(0, 10),
  totalMatched: MOCK_RADAR_ITEMS.length,
  truncatedForPublic: true,
  lockedCount: 2,
  lockedTeasers: [
    { suburb: 'WOODSTOCK', zoningBand: 'GR4' },
    { suburb: 'BELLVILLE', zoningBand: 'MU2' },
  ],
  maxPerSuburb: 3,
  dataStatus: 'live',
  sources: MOCK_RADAR_SOURCES,
  disclaimer: ACQUISITION_RADAR_DISCLAIMER,
  retrievedAt: '2026-12-31T00:00:00.000Z',
};

const FULL_RADAR_RESULT: AcquisitionRadarResult = {
  items: MOCK_RADAR_ITEMS,
  totalMatched: MOCK_RADAR_ITEMS.length,
  truncatedForPublic: false,
  lockedCount: 0,
  lockedTeasers: [],
  maxPerSuburb: null,
  dataStatus: 'live',
  sources: MOCK_RADAR_SOURCES,
  disclaimer: ACQUISITION_RADAR_DISCLAIMER,
  retrievedAt: '2026-12-31T00:00:00.000Z',
};

const UNAVAILABLE_RADAR_RESULT: AcquisitionRadarResult = {
  items: [],
  totalMatched: 0,
  truncatedForPublic: false,
  lockedCount: 0,
  lockedTeasers: [],
  maxPerSuburb: 3,
  dataStatus: 'upstream-unavailable',
  sources: MOCK_RADAR_SOURCES,
  disclaimer: ACQUISITION_RADAR_DISCLAIMER,
  retrievedAt: '2026-12-31T00:00:00.000Z',
};

interface FetchCall {
  url: string;
  authorization: string | null;
}

interface AuthOverride {
  user: User | null;
  isAuthReady: boolean;
}

interface HarnessOptions {
  initialEntry?: string;
  auth?: AuthOverride | null;
  withRouter?: boolean;
  radarAuthStatus?: number;
  stressSnapshot?: SuburbStressSnapshot;
  previewRadarResult?: AcquisitionRadarResult;
  fullRadarResult?: AcquisitionRadarResult;
  fetchHandler?: (url: string, init?: RequestInit) => Promise<Response>;
}

interface DomHarness {
  doc: Document;
  calls: FetchCall[];
  getLocationSearch: () => string;
  mount: (nextEntry?: string) => Promise<void>;
  unmount: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
  changeValue: (el: HTMLInputElement | HTMLSelectElement | null, value: string) => Promise<void>;
  flush: () => Promise<void>;
}

function createMockUser(getIdTokenImpl: () => Promise<string>): User {
  return {
    uid: 'user-radar-1',
    email: 'analyst@capewise.test',
    getIdToken: getIdTokenImpl,
  } as unknown as User;
}

async function withPanelDom(
  fn: (h: DomHarness) => Promise<void>,
  options: HarnessOptions = {},
): Promise<void> {
  const initialEntry = options.initialEntry ?? '/app/suburbs';
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    navigator: globalThis.navigator,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLSelectElement: g.HTMLSelectElement,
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
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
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
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;

  const calls: FetchCall[] = [];
  const radarAuthStatus = options.radarAuthStatus ?? 200;
  const stressSnapshot = options.stressSnapshot ?? MOCK_STRESS_SNAPSHOT;
  const previewRadarResult = options.previewRadarResult ?? PREVIEW_RADAR_RESULT;
  const fullRadarResult = options.fullRadarResult ?? FULL_RADAR_RESULT;

  g.fetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string> | undefined;
    const authorization = headers?.Authorization ?? headers?.authorization ?? null;
    calls.push({ url, authorization });

    if (options.fetchHandler) {
      return options.fetchHandler(url, init);
    }

    if (url.includes('/api/suburbs/stress')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: stressSnapshot }),
      } as Response;
    }

    if (url.includes('/api/planning/acquisition-radar')) {
      if (authorization) {
        if (radarAuthStatus === 200) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ data: fullRadarResult }),
          } as Response;
        }
        return {
          ok: false,
          status: radarAuthStatus,
          json: async () => ({ error: 'Unauthorized' }),
        } as Response;
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({ data: previewRadarResult }),
      } as Response;
    }

    return {
      ok: false,
      status: 404,
      json: async () => ({ error: 'Not found' }),
    } as Response;
  };

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, useLocation } = await import('react-router');
  const { AuthContext } = await import('@/contexts/AuthContext');
  const { SuburbStressAndRadarPanel } = await import(
    '@/components/suburb/SuburbStressAndRadarPanel'
  );

  let currentSearch = '';
  const LocationSpy: React.FC = () => {
    const loc = useLocation();
    currentSearch = loc.search;
    return null;
  };

  const container = dom.window.document.getElementById('root')!;
  let root = createRoot(container);

  const buildTree = (entry: string) => {
    let node: React.ReactElement = ReactMod.createElement(SuburbStressAndRadarPanel);

    if (options.auth !== null && options.auth !== undefined) {
      const authValue = {
        user: options.auth.user,
        claims: null,
        loading: !options.auth.isAuthReady,
        isAuthReady: options.auth.isAuthReady,
        googleAccessToken: null,
        signInWithGoogle: async () => {
          throw new Error('not implemented');
        },
        signUpWithEmail: async () => {},
        signInWithEmail: async () => {},
        logout: async () => {},
        isSuperAdmin: () => false,
        hasPermission: () => false,
        role: options.auth.user ? 'standard_user' : null,
        refreshCustomClaims: async () => {},
        logPermissionDeniedError: () => {},
      };
      node = ReactMod.createElement(AuthContext.Provider, { value: authValue }, node);
    }

    if (options.withRouter !== false) {
      node = ReactMod.createElement(
        MemoryRouter,
        { initialEntries: [entry] },
        ReactMod.createElement(LocationSpy),
        node,
      );
    }

    return node;
  };

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  };

  const mount = async (entry = initialEntry) => {
    await act(async () => {
      root.render(buildTree(entry));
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

  await mount(initialEntry);

  const h: DomHarness = {
    doc: dom.window.document,
    calls,
    getLocationSearch: () => currentSearch,
    mount,
    unmount,
    click,
    changeValue,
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
    Object.defineProperty(globalThis, 'navigator', {
      value: prev.navigator,
      configurable: true,
      writable: true,
    });
    g.HTMLElement = prev.HTMLElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.HTMLSelectElement = prev.HTMLSelectElement;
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

describe('SuburbStressAndRadarPanel', () => {
  it('fetches unified endpoint without Authorization for guests and renders hidden count, blurred locked teasers, and tab-preserving CTAs', async () => {
    await withPanelDom(
      async ({ doc, calls, click }) => {
        const radarCall = calls.find((c) => c.url.includes('/api/planning/acquisition-radar'));
        assert.ok(radarCall, 'Guest must fetch /api/planning/acquisition-radar');
        assert.equal(radarCall.url.includes('/preview'), false, 'Should call unified endpoint, not /preview');
        assert.equal(radarCall.authorization, null, 'Guest request must not send Authorization header');

        const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);

        // Verify preview cap (10 items + 2 locked teasers + 1 unlock CTA row)
        const teaserRows = doc.querySelectorAll('tr[data-locked-teaser="true"]');
        assert.equal(teaserRows.length, 2, 'Guest must see blurred locked teaser rows');
        assert.ok(teaserRows[0].textContent?.includes('WOODSTOCK'));
        assert.ok(teaserRows[0].textContent?.includes('GR4'));
        assert.ok(teaserRows[0].textContent?.includes('Locked'));
        const hiddenCells = teaserRows[0].querySelectorAll('td[aria-hidden="true"]');
        assert.ok(hiddenCells.length >= 4, 'Expected redacted teaser cells to be aria-hidden');

        const ctaRow = doc.querySelector('tr[data-radar-unlock-cta="true"]');
        assert.ok(ctaRow, 'Expected accessible unlock CTA row');

        assert.ok(
          doc.body.textContent?.includes('2 more signals locked'),
          'Guest controls bar must report hidden signal count',
        );

        // Verify Sign-Up and Sign-In CTA hrefs preserve ?tab=radar, 44px touch targets, and focus rings
        const signUpLink = doc.querySelector(
          'a[href="/sign-up?returnTo=%2Fapp%2Fsuburbs%3Ftab%3Dradar&source=acquisition_radar"]',
        );
        const signInLink = doc.querySelector(
          'a[href="/sign-in?returnTo=%2Fapp%2Fsuburbs%3Ftab%3Dradar&source=acquisition_radar"]',
        );
        assert.ok(
          signUpLink,
          'Guest must see clickable Sign-Up link with returnTo=/app/suburbs?tab=radar and source=acquisition_radar',
        );
        assert.ok(
          signInLink,
          'Guest must see clickable Sign-In link with returnTo=/app/suburbs?tab=radar and source=acquisition_radar',
        );
        assert.ok(signUpLink.className.includes('min-h-[44px]'), 'Sign-Up CTA must have min-h-[44px]');
        assert.ok(
          signUpLink.className.includes('focus-visible:ring-focus-ring'),
          'Sign-Up CTA must have visible focus ring',
        );
        assert.ok(signInLink.className.includes('min-h-[44px]'), 'Sign-In CTA must have min-h-[44px]');
        assert.ok(
          signInLink.className.includes('focus-visible:ring-focus-ring'),
          'Sign-In CTA must have visible focus ring',
        );

        // Attribution footer remains intact
        assert.ok(
          doc.body.textContent?.includes('Deeds Office title or ownership data is implied.'),
          'Non-deeds attribution footer must remain unchanged',
        );
      },
      { auth: { user: null, isAuthReady: true } },
    );
  });

  it('activates Acquisition Radar tab from ?tab=radar URL parameter on mount', async () => {
    await withPanelDom(
      async ({ doc }) => {
        const radarTab = Array.from(doc.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Acquisition Radar'),
        );
        assert.equal(radarTab?.getAttribute('aria-selected'), 'true');
        assert.ok(doc.querySelector('a[href="/app/areas/woodstock"]'));
        assert.ok(doc.querySelector('a[href="/app/map?allotmentArea=WOODSTOCK"]'));
      },
      { initialEntry: '/app/suburbs?tab=radar', auth: { user: null, isAuthReady: true } },
    );
  });

  it('syncs tab, filters, and sort state to URL query parameters and restores them on reload', async () => {
    await withPanelDom(async ({ doc, getLocationSearch, mount, unmount, click, changeValue }) => {
      // Filter by stress tier = HIGH
      const tierSelect = doc.querySelector<HTMLSelectElement>('select[aria-label="Filter by stress tier"]');
      await changeValue(tierSelect, 'HIGH');
      assert.ok(getLocationSearch().includes('stressTier=HIGH'));
      assert.ok(doc.body.textContent?.includes('Sea Point'));
      assert.equal(doc.body.textContent?.includes('Camps Bay'), false);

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
      assert.ok(doc.body.textContent?.includes('Sea Point'));
      assert.equal(doc.body.textContent?.includes('Camps Bay'), false);

      // Switch to Radar tab and apply UDZ filter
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
    });
  });

  it('fetches authenticated radar with Bearer token for signed-in users and shows all 12 signals with unlocked label and no lock UI', async () => {
    const mockUser = createMockUser(async () => 'mock-firebase-id-token');

    await withPanelDom(
      async ({ doc, calls, click }) => {
        const authCall = calls.find(
          (c) =>
            c.url.includes('/api/planning/acquisition-radar') &&
            !c.url.includes('/preview'),
        );
        assert.ok(authCall, 'Signed-in user must fetch /api/planning/acquisition-radar');
        assert.equal(
          authCall.authorization,
          'Bearer mock-firebase-id-token',
          'Authenticated radar request must include Authorization: Bearer header',
        );

        const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);

        const rows = doc.querySelectorAll('table[aria-label="Acquisition and disposal radar opportunities"] tbody tr');
        assert.equal(rows.length, 12, 'Signed-in user must see all 12 radar signals');
        assert.equal(doc.querySelector('tr[data-locked-teaser="true"]'), null);
        assert.equal(doc.querySelector('tr[data-radar-unlock-cta="true"]'), null);
        assert.ok(
          doc.body.textContent?.includes('Full Acquisition Radar unlocked'),
          'Signed-in user must see unlocked status label',
        );
        assert.equal(
          doc.querySelector('a[href^="/sign-up"]'),
          null,
          'Signed-in user must not see Sign-Up lock banner CTA',
        );
        assert.equal(
          doc.querySelector('a[href^="/sign-in"]'),
          null,
          'Signed-in user must not see Sign-In lock banner CTA',
        );
      },
      { auth: { user: mockUser, isAuthReady: true } },
    );
  });

  it('hides all lock UI and blurred teaser rows when truncatedForPublic is false and maxPerSuburb is null', async () => {
    await withPanelDom(
      async ({ doc }) => {
        assert.equal(doc.querySelector('tr[data-locked-teaser="true"]'), null);
        assert.equal(doc.querySelector('tr[data-radar-unlock-cta="true"]'), null);
        assert.equal(doc.querySelector('a[href^="/sign-up"]'), null);
        assert.ok(doc.body.textContent?.includes('Full Acquisition Radar unlocked'));
        assert.equal(doc.body.textContent?.includes('Public preview:'), false);
      },
      {
        initialEntry: '/app/suburbs?tab=radar',
        auth: null,
        previewRadarResult: FULL_RADAR_RESULT,
      },
    );
  });

  it('falls back cleanly to public preview on HTTP 401 without crashing or clearing Stress 360° rows', async () => {
    const mockUser = createMockUser(async () => 'expired-id-token');

    await withPanelDom(
      async ({ doc, calls, click }) => {
        const radarCalls = calls.filter((c) => c.url.includes('/api/planning/acquisition-radar'));
        assert.ok(
          radarCalls.some((c) => c.authorization === 'Bearer expired-id-token'),
          'Must attempt authenticated radar request first',
        );
        assert.ok(
          radarCalls.some((c) => c.authorization === null),
          'Must fall back to unauthenticated preview request on HTTP 401',
        );

        // Stress 360° rows remain intact
        assert.ok(doc.body.textContent?.includes('Sea Point'), 'Stress 360° rows must remain loaded');
        assert.ok(doc.body.textContent?.includes('Camps Bay'), 'Stress 360° rows must remain loaded');

        const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);

        assert.ok(
          doc.body.textContent?.includes('Session expired'),
          '401 fallback must show sign-in prompt',
        );
        assert.ok(
          doc.querySelector(
            'a[href="/sign-in?returnTo=%2Fapp%2Fsuburbs%3Ftab%3Dradar&source=acquisition_radar"]',
          ),
          '401 fallback must expose Sign-In CTA with returnTo=/app/suburbs?tab=radar',
        );
      },
      { auth: { user: mockUser, isAuthReady: true }, radarAuthStatus: 401 },
    );
  });

  it('falls back cleanly to public preview when getIdToken() rejects without clearing Stress 360° rows', async () => {
    const mockUser = createMockUser(async () => {
      throw new Error('Token refresh failed');
    });

    await withPanelDom(
      async ({ doc, calls, click }) => {
        assert.ok(
          calls.some(
            (c) => c.url.includes('/api/planning/acquisition-radar') && c.authorization === null,
          ),
          'Must fall back to unauthenticated preview when getIdToken rejects',
        );
        assert.ok(doc.body.textContent?.includes('Sea Point'), 'Stress 360° rows must remain loaded');

        const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);

        assert.ok(
          doc.body.textContent?.includes('Session expired'),
          'Token failure fallback must show sign-in prompt',
        );
        assert.ok(
          doc.querySelector(
            'a[href="/sign-in?returnTo=%2Fapp%2Fsuburbs%3Ftab%3Dradar&source=acquisition_radar"]',
          ),
          'Token failure fallback must expose Sign-In CTA',
        );
      },
      { auth: { user: mockUser, isAuthReady: true } },
    );
  });

  it('loads /api/suburbs/stress immediately without waiting on isAuthReady', async () => {
    await withPanelDom(
      async ({ doc, calls }) => {
        assert.ok(
          calls.some((c) => c.url.includes('/api/suburbs/stress')),
          'Stress endpoint must fire immediately while auth is still initializing',
        );
        assert.ok(
          doc.body.textContent?.includes('Sea Point'),
          'Stress 360° table must render immediately without waiting for auth',
        );
        assert.equal(
          calls.some((c) => c.url.includes('/api/planning/acquisition-radar')),
          false,
          'Radar endpoint waits for auth readiness when AuthProvider has not yet settled',
        );
      },
      { auth: { user: null, isAuthReady: false } },
    );
  });

  it('displays an inline Retry button on failed stress fetch and re-fetches only the failed endpoint', async () => {
    let stressAttempts = 0;
    let radarAttempts = 0;

    await withPanelDom(
      async ({ doc, click }) => {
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
        assert.ok(doc.body.textContent?.includes('Sea Point'));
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
            return new Response(JSON.stringify({ data: PREVIEW_RADAR_RESULT }), { status: 200 });
          }
          return new Response('{}', { status: 404 });
        },
      },
    );
  });

  it('displays an inline Retry button on failed radar fetch and re-fetches only the radar endpoint', async () => {
    let stressAttempts = 0;
    let radarAttempts = 0;

    await withPanelDom(
      async ({ doc, click }) => {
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
        initialEntry: '/app/suburbs?tab=radar',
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
            return new Response(JSON.stringify({ data: PREVIEW_RADAR_RESULT }), { status: 200 });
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
    assert.ok(stressCsv.includes('Sea Point'));
    assert.equal(stressCsv.includes('Camps Bay'), false);

    const radarCsv = buildRadarCsv([MOCK_RADAR_ITEMS[0]], {
      dataStatus: 'live',
      disclaimer: PREVIEW_RADAR_RESULT.disclaimer,
      filterSummary: 'udz=true',
      exportedAt: '2026-12-30T12:00:00.000Z',
    });
    assert.ok(radarCsv.startsWith('\uFEFF'), 'Radar CSV must start with UTF-8 BOM');
    assert.ok(radarCsv.includes('No Deeds Office title or ownership data is implied'));
    assert.ok(radarCsv.includes('WOODSTOCK'));
    assert.equal(radarCsv.includes('BELLVILLE'), false);
  });

  it('renders /app/areas/:slug and /app/map?allotmentArea= links for every Stress 360° and Acquisition Radar row inside Router and standalone', async () => {
    for (const withRouter of [true, false]) {
      await withPanelDom(
        async ({ doc, click }) => {
          // Stress 360° row links
          const seaPointProfile = doc.querySelector('a[href="/app/areas/sea-point"]');
          const seaPointMap = doc.querySelector('a[href="/app/map?allotmentArea=Sea%20Point"]');
          const campsBayProfile = doc.querySelector('a[href="/app/areas/camps-bay"]');
          const campsBayMap = doc.querySelector('a[href="/app/map?allotmentArea=Camps%20Bay"]');

          assert.ok(seaPointProfile, `Stress row must link Sea Point to /app/areas/sea-point (withRouter=${withRouter})`);
          assert.ok(seaPointMap, `Stress row must link Sea Point to /app/map?allotmentArea=Sea%20Point (withRouter=${withRouter})`);
          assert.ok(campsBayProfile, `Stress row must link Camps Bay to /app/areas/camps-bay (withRouter=${withRouter})`);
          assert.ok(campsBayMap, `Stress row must link Camps Bay to /app/map?allotmentArea=Camps%20Bay (withRouter=${withRouter})`);
          assert.ok(seaPointProfile.className.includes('min-h-[44px]'));
          assert.ok(seaPointProfile.className.includes('focus-visible:ring-focus-ring'));
          assert.ok(seaPointMap.className.includes('min-h-[44px]'));

          // Switch to Acquisition Radar tab
          const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
            b.textContent?.includes('Acquisition Radar'),
          );
          await click(radarTab ?? null);

          const woodstockProfile = doc.querySelector('a[href="/app/areas/woodstock"]');
          const woodstockMap = doc.querySelector('a[href="/app/map?allotmentArea=WOODSTOCK"]');
          const bellvilleProfile = doc.querySelector('a[href="/app/areas/bellville"]');
          const bellvilleMap = doc.querySelector('a[href="/app/map?allotmentArea=BELLVILLE"]');

          assert.ok(woodstockProfile, `Radar row must link WOODSTOCK to /app/areas/woodstock (withRouter=${withRouter})`);
          assert.ok(woodstockMap, `Radar row must link WOODSTOCK to /app/map?allotmentArea=WOODSTOCK (withRouter=${withRouter})`);
          assert.ok(bellvilleProfile, `Radar row must link BELLVILLE to /app/areas/bellville (withRouter=${withRouter})`);
          assert.ok(bellvilleMap, `Radar row must link BELLVILLE to /app/map?allotmentArea=BELLVILLE (withRouter=${withRouter})`);
          assert.ok(woodstockProfile.className.includes('min-h-[44px]'));
          assert.ok(woodstockMap.className.includes('min-h-[44px]'));
        },
        { auth: null, withRouter },
      );
    }
  });

  it('renders neutral UNSCORED badges on Stress 360 and fail-closed unavailable banner on Acquisition Radar', async () => {
    await withPanelDom(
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
        assert.ok(radarText.includes('Live cross-layer municipal joins not yet active'));
        assert.equal(radarText.includes('Full Acquisition Radar unlocked'), false);
        assert.equal(radarText.includes('Spare MVA'), false);
        assert.equal(radarText.includes('City Disposal'), false);
        assert.equal(radarText.includes('Salt River / Woodstock Mixed-Use Corridor'), false);
        assert.equal(doc.querySelector('table[aria-label="Acquisition and disposal radar opportunities"]'), null);
      },
      {
        auth: null,
        withRouter: false,
        stressSnapshot: UNSCORED_STRESS_SNAPSHOT,
        previewRadarResult: UNAVAILABLE_RADAR_RESULT,
        fullRadarResult: UNAVAILABLE_RADAR_RESULT,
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
