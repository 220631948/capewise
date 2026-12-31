/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbStressAndRadarPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SuburbStressAndRadarPanel verifying guest preview CTAs,
 *   authenticated radar unlock with Bearer token, HTTP 401 and token-failure
 *   fallback without disrupting Stress 360°, independent stress loading, and
 *   per-row /app/areas/:slug and /app/map?allotmentArea= links in both router
 *   and standalone render modes.
 *
 * RESPONSIBILITIES:
 *   - Verify guest preview fetches /api/planning/acquisition-radar/preview and
 *     displays hidden signal count plus Sign-Up/Sign-In CTAs with returnTo=/app/suburbs
 *   - Verify signed-in users fetch /api/planning/acquisition-radar with Bearer
 *     token and see all 12 seed signals with unlocked status and no lock banner
 *   - Verify HTTP 401 and getIdToken() rejection fall back cleanly to preview
 *     with sign-in prompt while preserving Stress 360° rows
 *   - Verify /api/suburbs/stress loads immediately without waiting for auth
 *   - Verify every Stress 360° and Acquisition Radar row provides /app/areas/:slug
 *     and /app/map?allotmentArea=... links inside MemoryRouter and standalone
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test run via tsx --test.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:module, jsdom, react, react-dom/client, react-router
 *   - @/components/suburb/SuburbStressAndRadarPanel
 *   - @/contexts/AuthContext
 *   - @/services/planning/acquisitionRadarService
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial test suite for authenticated radar unlock, CTAs,
 *     401/token fallback, and table row drill-down links.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { getAcquisitionRadar } from '@/services/planning/acquisitionRadarService';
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

const PREVIEW_RADAR_RESULT = getAcquisitionRadar({ authenticated: false });
const FULL_RADAR_RESULT = getAcquisitionRadar({ authenticated: true });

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

  g.fetch = async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string> | undefined;
    const authorization = headers?.Authorization ?? headers?.authorization ?? null;
    calls.push({ url, authorization });

    if (url.includes('/api/suburbs/stress')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: MOCK_STRESS_SNAPSHOT }),
      } as Response;
    }

    if (url.includes('/api/planning/acquisition-radar/preview')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: PREVIEW_RADAR_RESULT }),
      } as Response;
    }

    if (url.includes('/api/planning/acquisition-radar')) {
      if (radarFullStatus === 200) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: FULL_RADAR_RESULT }),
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
          doc.body.textContent?.includes('No Deeds Office title or ownership data is implied.'),
          'Non-deeds illustrative preview attribution footer must remain unchanged',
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
        assert.equal(rows.length, 12, 'Signed-in user must see all 12 seed radar signals');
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
});
