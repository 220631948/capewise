/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbStressAndRadarPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SuburbStressAndRadarPanel verifying:
 *   - Guest preview fetches /api/planning/acquisition-radar/preview and displays
 *     hidden signal count plus Sign-Up/Sign-In CTAs with returnTo=/app/suburbs.
 *   - Signed-in users fetch /api/planning/acquisition-radar with Bearer token
 *     and see all 12 signals with unlocked status and no lock banner.
 *   - HTTP 401 and getIdToken() rejection fall back cleanly to preview with
 *     sign-in prompt while preserving Stress 360° rows.
 *   - /api/suburbs/stress loads immediately without waiting on isAuthReady.
 *   - Every Stress 360° and Acquisition Radar row provides /app/areas/:slug and
 *     /app/map?allotmentArea=... links inside MemoryRouter and standalone.
 *   - Stress 360° renders live GV2025 medians and GV Delta values alongside
 *     neutral UNSCORED badges and notes that C3/arrears scoring awaits live joins.
 *   - Acquisition Radar displays a prominent fail-closed unavailable banner when
 *     dataStatus === 'upstream-unavailable', with zero invented precinct rows.
 *   - Zero occurrences of misspelled `13quad` remain in SuburbStressAndRadarPanel.tsx.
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
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Merged authenticated radar unlock/CTA/row-link tests with
 *     fail-closed upstream-unavailable and UNSCORED stress tier tests.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import {
  ACQUISITION_RADAR_DISCLAIMER,
  scoreRadarItem,
  type AcquisitionRadarItem,
} from '@/services/planning/acquisitionRadarService';
import type { SuburbStressSnapshot } from '@/services/suburbStressService';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

const MOCK_STRESS_SNAPSHOT: SuburbStressSnapshot = {
  rows: [
    {
      suburb: 'Sea Point',
      propertyCount: 1420,
      gv2022MedianZar: 4100000,
      gv2025MedianZar: 4850000,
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
      gv2022MedianZar: 13200000,
      gv2025MedianZar: 15100000,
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
  ],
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
};

const MOCK_RADAR_ITEMS: AcquisitionRadarItem[] = Array.from({ length: 12 }, (_, idx) => {
  const suburbs = ['WOODSTOCK', 'BELLVILLE', 'SALT RIVER', 'CLAREMONT', 'OBSERVATORY', 'WYNBERG'];
  const suburb = suburbs[idx % suburbs.length];
  return scoreRadarItem({
    id: `radar-fixture-${idx + 1}`,
    suburb,
    label: `${suburb} Opportunity Pocket #${idx + 1}`,
    zoningBand: 'MU2',
    gvDeltaPct: 16 + (idx % 5),
    pipelineCases12m: 12 + idx,
    substationSpareMva: idx % 3 === 0 ? 8.5 : 3.2,
    paperBulkHeadroomRatio: 2.1,
    udzEligible: idx % 2 === 0,
    disposalActive: idx % 4 === 0,
    provenance: 'unit-test-fixture',
  });
});

interface MockRadarPayload {
  items: AcquisitionRadarItem[];
  totalMatched: number;
  truncatedForPublic: boolean;
  maxPerSuburb: number | null;
  dataStatus?: 'live' | 'upstream-unavailable';
  disclaimer: string;
  retrievedAt: string;
}

const PREVIEW_RADAR_RESULT: MockRadarPayload = {
  items: MOCK_RADAR_ITEMS.slice(0, 10),
  totalMatched: MOCK_RADAR_ITEMS.length,
  truncatedForPublic: true,
  maxPerSuburb: 3,
  dataStatus: 'live',
  disclaimer: ACQUISITION_RADAR_DISCLAIMER,
  retrievedAt: '2026-12-31T00:00:00.000Z',
};

const FULL_RADAR_RESULT: MockRadarPayload = {
  items: MOCK_RADAR_ITEMS,
  totalMatched: MOCK_RADAR_ITEMS.length,
  truncatedForPublic: false,
  maxPerSuburb: null,
  dataStatus: 'live',
  disclaimer: ACQUISITION_RADAR_DISCLAIMER,
  retrievedAt: '2026-12-31T00:00:00.000Z',
};

const UNAVAILABLE_RADAR_RESULT: MockRadarPayload = {
  items: [],
  totalMatched: 0,
  truncatedForPublic: false,
  maxPerSuburb: 3,
  dataStatus: 'upstream-unavailable',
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
  auth?: AuthOverride | null;
  withRouter?: boolean;
  radarFullStatus?: number;
  stressSnapshot?: SuburbStressSnapshot;
  previewRadarResult?: MockRadarPayload;
  fullRadarResult?: MockRadarPayload;
}

interface DomHarness {
  doc: Document;
  calls: FetchCall[];
  click: (el: Element | null) => Promise<void>;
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
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/suburbs',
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
  const radarFullStatus = options.radarFullStatus ?? 200;
  const stressSnapshot = options.stressSnapshot ?? MOCK_STRESS_SNAPSHOT;
  const previewRadarResult = options.previewRadarResult ?? PREVIEW_RADAR_RESULT;
  const fullRadarResult = options.fullRadarResult ?? FULL_RADAR_RESULT;

  g.fetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string> | undefined;
    const authorization = headers?.Authorization ?? headers?.authorization ?? null;
    calls.push({ url, authorization });

    if (url.includes('/api/suburbs/stress')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: stressSnapshot }),
      } as Response;
    }

    if (url.includes('/api/planning/acquisition-radar/preview')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: previewRadarResult }),
      } as Response;
    }

    if (url.includes('/api/planning/acquisition-radar')) {
      if (radarFullStatus === 200) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: fullRadarResult }),
        } as Response;
      }
      return {
        ok: false,
        status: radarFullStatus,
        json: async () => ({ error: 'Unauthorized' }),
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
  const { MemoryRouter } = await import('react-router');
  const { AuthContext } = await import('@/contexts/AuthContext');
  const { SuburbStressAndRadarPanel } = await import(
    '@/components/suburb/SuburbStressAndRadarPanel'
  );

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const buildTree = () => {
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
      node = ReactMod.createElement(MemoryRouter, { initialEntries: ['/app/suburbs'] }, node);
    }

    return node;
  };

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  };

  await act(async () => {
    root.render(buildTree());
  });
  await flush();

  const h: DomHarness = {
    doc: dom.window.document,
    calls,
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
  it('fetches public preview for guests and renders hidden count plus Sign-Up and Sign-In CTAs with returnTo=/app/suburbs', async () => {
    await withPanelDom(
      async ({ doc, calls, click }) => {
        const previewCall = calls.find((c) => c.url.includes('/api/planning/acquisition-radar/preview'));
        assert.ok(previewCall, 'Guest must fetch /api/planning/acquisition-radar/preview');
        assert.equal(previewCall.authorization, null, 'Preview request must not send Authorization header');
        assert.equal(
          calls.some(
            (c) =>
              c.url.includes('/api/planning/acquisition-radar') &&
              !c.url.includes('/preview'),
          ),
          false,
          'Guest must not call authenticated /api/planning/acquisition-radar endpoint',
        );

        const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);

        // Verify preview cap (10 items of 12 total -> 2 hidden)
        const rows = doc.querySelectorAll('table[aria-label="Acquisition and disposal radar opportunities"] tbody tr');
        assert.equal(rows.length, PREVIEW_RADAR_RESULT.items.length);
        assert.ok(
          doc.body.textContent?.includes('2 more signals locked'),
          'Guest controls bar must report hidden signal count',
        );

        // Verify Sign-Up and Sign-In CTA hrefs, 44px touch targets, and focus rings
        const signUpLink = doc.querySelector(
          'a[href="/sign-up?returnTo=%2Fapp%2Fsuburbs&source=acquisition_radar"]',
        );
        const signInLink = doc.querySelector(
          'a[href="/sign-in?returnTo=%2Fapp%2Fsuburbs&source=acquisition_radar"]',
        );
        assert.ok(signUpLink, 'Guest must see clickable Sign-Up link with returnTo=/app/suburbs and source=acquisition_radar');
        assert.ok(signInLink, 'Guest must see clickable Sign-In link with returnTo=/app/suburbs and source=acquisition_radar');
        assert.ok(signUpLink.className.includes('min-h-[44px]'), 'Sign-Up CTA must have min-h-[44px]');
        assert.ok(signUpLink.className.includes('focus-visible:ring-focus-ring'), 'Sign-Up CTA must have visible focus ring');
        assert.ok(signInLink.className.includes('min-h-[44px]'), 'Sign-In CTA must have min-h-[44px]');
        assert.ok(signInLink.className.includes('focus-visible:ring-focus-ring'), 'Sign-In CTA must have visible focus ring');

        // Attribution footer remains intact
        assert.ok(
          doc.body.textContent?.includes('Deeds Office title or ownership data is implied.'),
          'Non-deeds attribution footer must remain unchanged',
        );
      },
      { auth: { user: null, isAuthReady: true } },
    );
  });

  it('fetches authenticated radar with Bearer token for signed-in users and shows all 12 signals with unlocked label and no lock banner', async () => {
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

  it('falls back cleanly to public preview on HTTP 401 without crashing or clearing Stress 360° rows', async () => {
    const mockUser = createMockUser(async () => 'expired-id-token');

    await withPanelDom(
      async ({ doc, calls, click }) => {
        assert.ok(
          calls.some(
            (c) =>
              c.url.includes('/api/planning/acquisition-radar') &&
              !c.url.includes('/preview'),
          ),
          'Must attempt authenticated radar endpoint first',
        );
        assert.ok(
          calls.some((c) => c.url.includes('/api/planning/acquisition-radar/preview')),
          'Must fall back to preview endpoint on HTTP 401',
        );

        // Stress 360° rows remain intact
        assert.ok(doc.body.textContent?.includes('Sea Point'), 'Stress 360° rows must remain loaded');
        assert.ok(doc.body.textContent?.includes('Camps Bay'), 'Stress 360° rows must remain loaded');

        const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);

        const rows = doc.querySelectorAll('table[aria-label="Acquisition and disposal radar opportunities"] tbody tr');
        assert.equal(rows.length, PREVIEW_RADAR_RESULT.items.length, '401 fallback must render preview items');
        assert.ok(
          doc.body.textContent?.includes('Session expired'),
          '401 fallback must show sign-in prompt',
        );
        assert.ok(
          doc.querySelector('a[href="/sign-in?returnTo=%2Fapp%2Fsuburbs&source=acquisition_radar"]'),
          '401 fallback must expose Sign-In CTA with returnTo=/app/suburbs',
        );
      },
      { auth: { user: mockUser, isAuthReady: true }, radarFullStatus: 401 },
    );
  });

  it('falls back cleanly to public preview when getIdToken() rejects without clearing Stress 360° rows', async () => {
    const mockUser = createMockUser(async () => {
      throw new Error('Token refresh failed');
    });

    await withPanelDom(
      async ({ doc, calls, click }) => {
        assert.ok(
          calls.some((c) => c.url.includes('/api/planning/acquisition-radar/preview')),
          'Must fall back to preview endpoint when getIdToken rejects',
        );
        assert.ok(doc.body.textContent?.includes('Sea Point'), 'Stress 360° rows must remain loaded');

        const radarTab = Array.from(doc.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Acquisition Radar'),
        );
        await click(radarTab ?? null);

        const rows = doc.querySelectorAll('table[aria-label="Acquisition and disposal radar opportunities"] tbody tr');
        assert.equal(rows.length, PREVIEW_RADAR_RESULT.items.length);
        assert.ok(
          doc.querySelector('a[href="/sign-in?returnTo=%2Fapp%2Fsuburbs&source=acquisition_radar"]'),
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
