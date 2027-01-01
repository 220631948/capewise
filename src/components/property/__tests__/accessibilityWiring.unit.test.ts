/**
 * ============================================================
 * FILE: src/components/property/__tests__/accessibilityWiring.unit.test.ts
 * PURPOSE:
 *   Regression tests verifying routed accessibility wiring across:
 *   - PropertyTab -> POST /api/accessibility/scorecard + AbortController
 *   - ParcelPlanningTab -> GET /api/planning/parcel/:id/potential + AbortController
 *   - usePlanningOverlays -> retry counter re-triggers POST /api/accessibility/scorecard
 *   - server.ts -> shared accessibilityScorecardService injection into
 *     createEnrichPropertyContextHandler and planningWorkspaceDeps
 *
 * HARNESS: node:test + JSDOM + React 19 createRoot/act.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import type { ErfRecord } from '@/types/spatial';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';
import type { ParcelPotentialProfile } from '@/types/planning';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../..');

type AuthContextValue = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;

function makeAuthValue(token: string | null = 'test-bearer-value'): AuthContextValue {
  return {
    user: token
      ? ({
          uid: 'uid-test',
          email: 'planner@capewise.test',
          getIdToken: async () => token,
        } as unknown as AuthContextValue['user'])
      : null,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => {
      throw new Error('not implemented');
    },
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: token ? 'standard_user' : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

const SAMPLE_PARCEL: ErfRecord = {
  id: 'C01600070000102900000',
  erfNumber: '1029',
  suburb: 'Claremont',
  allotmentArea: 'Claremont',
  zoning: 'SR1',
  areaSqm: 850,
  center: { lng: 18.465, lat: -33.985 },
  properties: {
    sg26Code: 'C01600070000102900000',
  },
};

function makeContour(halfDeg: number, contour: number): GeoJSON.Feature<GeoJSON.Polygon> {
  return {
    type: 'Feature',
    properties: { contour },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [18.465 - halfDeg, -33.985 - halfDeg],
        [18.465 + halfDeg, -33.985 - halfDeg],
        [18.465 + halfDeg, -33.985 + halfDeg],
        [18.465 - halfDeg, -33.985 + halfDeg],
        [18.465 - halfDeg, -33.985 - halfDeg],
      ]],
    },
  };
}

const LIVE_SCORECARD: AccessibilityScorecard = {
  parcelSg26: 'C01600070000102900000',
  status: 'available',
  walkScore15Min: 82,
  transitScore15Min: 74,
  amenitiesWithin15MinWalk: {
    schools: 3,
    healthcare: 2,
    groceryRetail: 6,
    publicParks: 2,
    mycitiBusStops: 3,
    railStations: 1,
  },
  isochroneContours: {
    minutes5: makeContour(0.003, 5),
    minutes10: makeContour(0.006, 10),
    minutes15: makeContour(0.009, 15),
    networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
  },
  provenance: {
    networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
    evidenceTier: 'Tier 0',
  },
};

const LIVE_POTENTIAL_PROFILE: ParcelPotentialProfile = {
  parcelId: 'C01600070000102900000',
  erfNumber: '1029',
  suburb: 'Claremont',
  municipality: 'City of Cape Town',
  address: '1029 Main Road, Claremont',
  extentM2: 850,
  currentZoning: 'SR1',
  primaryPermittedUse: 'Dwelling House',
  maxFloorFactor: 1.0,
  maxPermissibleFloorAreaM2: 850,
  maxPermissibleHeightM: 10.0,
  statutorySetbacks: {
    streetM: 3.5,
    commonM: 1.5,
  },
  developmentPotentialScore: 79,
  scoreBreakdown: {
    zoningCapacityScore: 70,
    accessibilityScore: 78,
    infrastructureCapacityScore: 75,
    climateResilienceScore: 85,
    marketDemandScore: 80,
  },
  fifteenMinuteAccessSummary: 'Routed 15-min walk score 82/100 (OSM_WESTERN_CAPE_2026_Q4).',
  climateExposureSummary: 'Low flood exposure.',
  keyOpportunities: ['Network-backed 15-min pedestrian score: 82/100.'],
  statutoryConstraints: ['Standard 3.5m street setback applies.'],
  recommendedNextActions: ['Verify zoning bulk headroom with local planner.'],
  evidenceTrail: [],
  dataFreshnessTimestamp: '2026-12-30T10:00:00.000Z',
  licenseAttribution: 'City of Cape Town Open Data & OSM (ODbL)',
};

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    render: (el: React.ReactElement) => Promise<void>;
    unmount: () => Promise<void>;
    flush: () => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: globalThis.fetch,
    EventTarget: g.EventTarget,
    CustomEvent: g.CustomEvent,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    SVGElement: g.SVGElement,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  };

  const render = async (el: React.ReactElement) => {
    await act(async () => {
      root.render(el);
    });
    await flush();
  };

  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
  };

  try {
    await fn({ container, render, unmount, flush });
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.window.close();
    for (const [key, val] of Object.entries(saved)) {
      if (key === 'fetch') {
        globalThis.fetch = val as typeof fetch;
      } else {
        g[key] = val;
      }
    }
  }
}

describe('Accessibility backend & frontend wiring', () => {
  test('server.ts initializes accessibilityScorecardService before property enrichment and passes it to enrichment and planningWorkspaceDeps', () => {
    const serverSrc = fs.readFileSync(path.join(REPO_ROOT, 'server.ts'), 'utf8');
    const initIdx = serverSrc.indexOf('createConfiguredAccessibilityScorecardService()');
    const enrichIdx = serverSrc.indexOf('createEnrichPropertyContextHandler(');
    const workspaceDepsIdx = serverSrc.indexOf('const planningWorkspaceDeps: PlanningWorkspaceDependencies');

    assert.ok(initIdx > 0, 'expected createConfiguredAccessibilityScorecardService() in server.ts');
    assert.ok(enrichIdx > initIdx, 'expected accessibilityScorecardService to be initialized before createEnrichPropertyContextHandler');
    assert.ok(
      serverSrc.slice(enrichIdx, enrichIdx + 200).includes('accessibilityService: accessibilityScorecardService'),
      'expected createEnrichPropertyContextHandler to receive accessibilityService: accessibilityScorecardService',
    );
    assert.ok(
      serverSrc.slice(workspaceDepsIdx, workspaceDepsIdx + 350).includes('accessibilityScorecardService'),
      'expected planningWorkspaceDeps to include accessibilityScorecardService',
    );
  });

  test('PropertyTab fetches POST /api/accessibility/scorecard, renders live scores and network provenance, and aborts on unmount', async () => {
    await withDom(async ({ container, render, unmount }) => {
      const requests: Array<{ url: string; method?: string; auth?: string; body?: string; signal?: AbortSignal | null }> = [];
      let capturedSignal: AbortSignal | null | undefined;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/accessibility/scorecard') {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          capturedSignal = init?.signal;
          requests.push({
            url,
            method: init?.method,
            auth: headers.Authorization,
            body: typeof init?.body === 'string' ? init.body : undefined,
            signal: init?.signal,
          });
          return {
            ok: true,
            status: 200,
            json: async () => LIVE_SCORECARD,
          } as Response;
        }
        return {
          ok: false,
          status: 404,
          json: async () => ({ error: 'not mocked' }),
        } as Response;
      }) as typeof fetch;

      const { PropertyTab } = await import('@/components/map/drawer/PropertyTab');
      const authValue = makeAuthValue('bearer-prop-tab');

      await render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(
              WorkspaceProvider,
              null,
              React.createElement(PropertyTab, {
                feature: SAMPLE_PARCEL as any,
                elevation: 42.5,
                featureAnnotations: [],
                setIsAddDealOpen: () => {},
                setIsEditingNote: () => {},
                setActiveTab: () => {},
                handleCompareClick: () => {},
                isComparing: () => false,
                coctRatesResult: null,
                onOpenCommercialCheckout: () => {},
              } as any),
            ),
          ),
        ),
      );

      assert.equal(requests.length, 1);
      assert.equal(requests[0].method, 'POST');
      assert.equal(requests[0].auth, 'Bearer bearer-prop-tab');
      const parsedBody = JSON.parse(requests[0].body || '{}');
      assert.equal(parsedBody.parcelSg26, 'C01600070000102900000');
      assert.deepEqual(parsedBody.origin, [18.465, -33.985]);

      const card = container.querySelector('[data-testid="accessibility-scorecard-card"]');
      assert.ok(card, 'expected AccessibilityScorecardCard to be rendered');
      const text = card.textContent || '';
      assert.ok(text.includes('82'), 'expected live walk score 82');
      assert.ok(text.includes('74'), 'expected live transit score 74');
      assert.ok(text.includes('OSM_WESTERN_CAPE_2026_Q4'), 'expected routed network dataset provenance');
      assert.ok(!text.includes('Straight-Line Estimate Notice'), 'must not render hardcoded straight-line notice');

      assert.equal(capturedSignal?.aborted, false);
      await unmount();
      assert.equal(capturedSignal?.aborted, true, 'expected AbortController to abort on unmount');
    });
  });

  test('ParcelPlanningTab fetches GET /api/planning/parcel/:id/potential and renders non-zero routed accessibilityScore', async () => {
    await withDom(async ({ container, render, unmount, flush }) => {
      const potentialCalls: Array<{ url: string; auth?: string; signal?: AbortSignal | null }> = [];
      let capturedSignal: AbortSignal | null | undefined;

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('/api/planning/parcel/') && url.endsWith('/potential')) {
          const headers = (init?.headers ?? {}) as Record<string, string>;
          capturedSignal = init?.signal;
          potentialCalls.push({ url, auth: headers.Authorization, signal: init?.signal });
          return {
            ok: true,
            status: 200,
            json: async () => ({
              success: true,
              timestamp: '2026-12-30T10:00:00.000Z',
              data: LIVE_POTENTIAL_PROFILE,
            }),
          } as Response;
        }
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: 'unauthenticated' }),
        } as Response;
      }) as typeof fetch;

      const { ParcelPlanningTab } = await import('@/components/planning/ParcelPlanningTab');
      const authValue = makeAuthValue('bearer-planning-tab');

      await render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(ParcelPlanningTab, {
              feature: SAMPLE_PARCEL,
              blockerClientDeps: {
                fetchImpl: (async () => ({
                  ok: true,
                  status: 200,
                  json: async () => ({ blockers: [], status: 'clear' }),
                })) as unknown as typeof fetch,
                getToken: async () => 'bearer-planning-tab',
              },
              blockerDebounceMs: 0,
            }),
          ),
        ),
      );

      assert.equal(potentialCalls.length, 1);
      assert.equal(potentialCalls[0].url, '/api/planning/parcel/C01600070000102900000/potential');
      assert.equal(potentialCalls[0].auth, 'Bearer bearer-planning-tab');

      // Switch to the Dossier sub-tab where the potential score breakdown renders
      const dossierTab = Array.from(container.querySelectorAll('[role="tab"]')).find(
        (el) => el.textContent?.trim() === 'Dossier',
      ) as HTMLElement | undefined;
      assert.ok(dossierTab, 'expected Dossier sub-tab trigger');
      await act(async () => {
        dossierTab.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
        dossierTab.click();
      });
      await flush();

      const text = container.textContent || '';
      assert.ok(text.includes('78%'), 'expected non-zero routed accessibilityScore percentage 78%');
      assert.ok(text.includes('78/100'), 'expected non-zero routed accessibilityScore 78/100');
      assert.ok(text.includes('79'), 'expected composite developmentPotentialScore 79');

      assert.equal(capturedSignal?.aborted, false);
      await unmount();
      assert.equal(capturedSignal?.aborted, true, 'expected AbortController to abort on unmount');
    });
  });

  test('usePlanningOverlays re-executes POST /api/accessibility/scorecard when handleRetryPlanningOverlays is called after a failure', async () => {
    await withDom(async ({ render, flush }) => {
      const { usePlanningOverlays } = await import('@/pages/app/map/usePlanningOverlays');
      let callCount = 0;
      const mockFetch = (async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            ok: false,
            status: 503,
            json: async () => ({ message: 'Temporary routing failure' }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => LIVE_SCORECARD,
        } as Response;
      }) as unknown as typeof fetch;

      let latestHookState: ReturnType<typeof usePlanningOverlays> | null = null;
      const activeLayers = ['planning_isochrones'];
      const noopToast = () => {};
      const getIdToken = async () => 'bearer-overlay';

      function Harness() {
        latestHookState = usePlanningOverlays({
          activeLayers,
          selectedErf: SAMPLE_PARCEL,
          toast: noopToast,
          fetchImpl: mockFetch,
          getIdToken,
        });
        return null;
      }

      await render(React.createElement(Harness));
      assert.equal(callCount, 1);
      assert.equal(latestHookState!.planningIsochronesGeoJSON, null);
      assert.ok(latestHookState!.planningOverlayError?.includes('Temporary routing failure'));

      await act(async () => {
        latestHookState!.handleRetryPlanningOverlays();
      });
      await flush();

      assert.equal(callCount, 2, 'expected retry handler to trigger a fresh POST /api/accessibility/scorecard');
      assert.equal(latestHookState!.planningOverlayError, null);
      assert.ok(latestHookState!.planningIsochronesGeoJSON, 'expected contours GeoJSON after retry succeeds');
      assert.equal(latestHookState!.planningIsochronesGeoJSON.features.length, 3);
    });
  });

  test('PropertyTab and ParcelPlanningTab skip authenticated scorecard and potential requests for unauthenticated guests', async () => {
    await withDom(async ({ container, render }) => {
      const authenticatedUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (
          url.includes('/api/accessibility/scorecard') ||
          (url.includes('/api/planning/parcel/') && url.endsWith('/potential'))
        ) {
          authenticatedUrls.push(url);
          return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
        }
        return new Response(JSON.stringify({ data: {} }), { status: 200 });
      }) as typeof fetch;

      const { PropertyTab } = await import('@/components/map/drawer/PropertyTab');
      const { ParcelPlanningTab } = await import('@/components/planning/ParcelPlanningTab');
      const guestAuth = makeAuthValue(null);

      await render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            AuthContext.Provider,
            { value: guestAuth },
            React.createElement(
              WorkspaceProvider,
              null,
              React.createElement(
                React.Fragment,
                null,
                React.createElement(PropertyTab, {
                  feature: SAMPLE_PARCEL as any,
                  elevation: 42.5,
                  featureAnnotations: [],
                  setIsAddDealOpen: () => {},
                  setIsEditingNote: () => {},
                  setActiveTab: () => {},
                  handleCompareClick: () => {},
                  isComparing: () => false,
                  coctRatesResult: null,
                  onOpenCommercialCheckout: () => {},
                } as any),
                React.createElement(ParcelPlanningTab, {
                  feature: SAMPLE_PARCEL,
                  blockerClientDeps: { getToken: async () => null },
                  blockerDebounceMs: 0,
                }),
              ),
            ),
          ),
        ),
      );

      assert.deepEqual(
        authenticatedUrls,
        [],
        'Guests must not trigger unauthenticated requests to scorecard or parcel potential routes',
      );
      const card = container.querySelector('[data-testid="accessibility-scorecard-card"]');
      assert.ok(card?.textContent?.includes('Sign in to load routed 15-minute accessibility scores'));
    });
  });
});
