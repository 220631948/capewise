/**
 * ============================================================
 * FILE: src/components/property/__tests__/routedAccessibilityWiring.unit.test.tsx
 * PURPOSE:
 *   Behavioral regression tests for wired routed accessibility surfaces:
 *   - PropertyTab fetching POST /api/accessibility/scorecard with AbortController
 *   - ParcelPlanningTab fetching GET /api/planning/parcel/:id/potential with Bearer auth
 *   - usePlanningOverlays retrying POST /api/accessibility/scorecard on failure
 *   - server.ts wiring shared accessibilityScorecardService to property enrichment
 *     and planning workspace dependencies
 *
 * RESPONSIBILITIES:
 *   - Verify live routed scorecards render in PropertyTab without straight-line notice
 *   - Verify ParcelPlanningTab renders server-computed non-zero accessibilityScore
 *   - Verify usePlanningOverlays retry handler increments trigger and re-fetches
 *   - Verify AbortController aborts in-flight requests on unmount
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite verifying end-to-end frontend/backend wiring.
 *
 * KEY ELEMENTS:
 *   - PropertyTab scorecard fetch + AbortController test
 *   - ParcelPlanningTab potential fetch + retry test
 *   - usePlanningOverlays retry trigger test
 *   - server.ts composition wiring contract test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom
 *   - react, react-dom/client, react-router
 *   - PropertyTab, ParcelPlanningTab, usePlanningOverlays
 *
 * DATA FLOW:
 *   Input: Mocked fetch responses, AuthContext user, and jsdom containers
 *   Output: Assertions over DOM output, HTTP request payloads, and abort signals
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for routed accessibility surface wiring.
 * ============================================================
 */

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { AuthContext } from '@/contexts/AuthContext';
import type { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { usePlanningOverlays } from '@/pages/app/map/usePlanningOverlays';
import { resetParcelAccessibilityCacheForTest } from '@/hooks/useParcelAccessibility';
import type { DrawerTabComponentProps } from '@/components/map/drawer/types';
import type { AccessibilityScorecard } from '@/types/accessibilityScorecard';
import type { ParcelPotentialProfile } from '@/types/planning';
import type { ErfRecord } from '@/types/spatial';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type AuthContextValue = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;
type WorkspaceContextValue = NonNullable<React.ComponentProps<typeof WorkspaceContext.Provider>['value']>;

function makeWorkspaceValue(): WorkspaceContextValue {
  return {
    workspaces: [],
    activeWorkspace: null,
    activeWorkspaceId: 'ws-test',
    loading: false,
    error: null,
    setActiveWorkspaceId: () => {},
    refreshWorkspaces: async () => {},
    createWorkspace: async () => {
      throw new Error('not implemented in test');
    },
  } as unknown as WorkspaceContextValue;
}

function makeAuthValue(token = 'test-firebase-token'): AuthContextValue {
  return {
    user: {
      uid: 'uid-test',
      getIdToken: async () => token,
    } as unknown as AuthContextValue['user'],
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
    role: 'standard_user',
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
    sg26: 'C01600070000102900000',
    sg26Code: 'C01600070000102900000',
  },
};

const LIVE_SCORECARD: AccessibilityScorecard = {
  parcelSg26: 'C01600070000102900000',
  status: 'available',
  walkScore15Min: 82,
  transitScore15Min: 74,
  amenitiesWithin15MinWalk: {
    schools: 3,
    healthcare: 2,
    groceryRetail: 5,
    publicParks: 4,
    mycitiBusStops: 6,
    railStations: 1,
  },
  isochroneContours: {
    minutes5: {
      type: 'Feature',
      properties: { minutes: 5 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.463, -33.987], [18.467, -33.987], [18.467, -33.983], [18.463, -33.983], [18.463, -33.987]]],
      },
    },
    minutes10: {
      type: 'Feature',
      properties: { minutes: 10 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.461, -33.989], [18.469, -33.989], [18.469, -33.981], [18.461, -33.981], [18.461, -33.989]]],
      },
    },
    minutes15: {
      type: 'Feature',
      properties: { minutes: 15 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.459, -33.991], [18.471, -33.991], [18.471, -33.979], [18.459, -33.979], [18.459, -33.991]]],
      },
    },
    networkVersion: 'valhalla-wc-2026-q4',
  },
  provenance: {
    networkVersion: 'valhalla-wc-2026-q4',
    evidenceTier: 'Tier 0',
  },
};

const LIVE_POTENTIAL_PROFILE: ParcelPotentialProfile = {
  parcelId: 'C01600070000102900000',
  erfNumber: '1029',
  address: '10 Main Road, Claremont',
  suburb: 'Claremont',
  municipality: 'City of Cape Town',
  extentM2: 850,
  currentZoning: 'SR1',
  primaryPermittedUse: 'Dwelling house',
  maxFloorFactor: 1.0,
  maxPermissibleFloorAreaM2: 850,
  maxPermissibleHeightM: 10,
  statutorySetbacks: {
    streetM: 3.5,
    commonM: 1.5,
  },
  developmentPotentialScore: 79,
  scoreBreakdown: {
    zoningCapacityScore: 70,
    accessibilityScore: 79,
    infrastructureCapacityScore: 75,
    climateResilienceScore: 80,
    marketDemandScore: 80,
  },
  fifteenMinuteAccessSummary: 'Walk 82/100, Transit 74/100 (valhalla-wc-2026-q4)',
  climateExposureSummary: 'Low flood exposure',
  keyOpportunities: ['Network-backed 15-min pedestrian score: 82/100'],
  statutoryConstraints: ['Standard 3.5m street setback'],
  recommendedNextActions: [],
  evidenceTrail: [],
  dataFreshnessTimestamp: '2026-12-30T12:00:00.000Z',
  licenseAttribution: '© OpenStreetMap contributors',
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
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    SVGElement: g.SVGElement,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    MutationObserver: g.MutationObserver,
    localStorage: g.localStorage,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: globalThis.fetch,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.MutationObserver = dom.window.MutationObserver;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter } = await import('react-router');
  const { AuthContext } = await import('@/contexts/AuthContext');
  const { WorkspaceContext } = await import('@/contexts/WorkspaceContext');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  };

  const render = async (el: React.ReactElement) => {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue() as unknown as React.ComponentProps<typeof AuthContext.Provider>['value'] },
            React.createElement(
              WorkspaceContext.Provider,
              { value: makeWorkspaceValue() as unknown as React.ComponentProps<typeof WorkspaceContext.Provider>['value'] },
              el,
            ),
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
  };

  try {
    await fn({ container, render, unmount, flush });
  } finally {
    await unmount().catch(() => {});
    for (const [key, value] of Object.entries(saved)) {
      g[key] = value;
    }
    dom.window.close();
  }
}

function makePropertyTabProps(feature: ErfRecord): DrawerTabComponentProps {
  return {
    feature: feature as unknown as DrawerTabComponentProps['feature'],
    activeTab: 'overview',
    setActiveTab: () => {},
    elevation: null,
    isElevationLoading: false,
    featureAnnotations: [],
    isEditingNote: false,
    setIsEditingNote: () => {},
    editingNote: null,
    setEditingNote: () => {},
    handleSaveNote: async () => {},
    startEditNote: () => {},
    deleteAnnotation: async () => {},
    getProjectName: () => null,
    handleCompareClick: () => {},
    isComparing: () => false,
    compareItems: [],
    isAddDealOpen: false,
    setIsAddDealOpen: () => {},
    valuationResult: {},
    coctRatesResult: null,
    udzEligibility: null,
    heritageStatus: null,
    isLowLyingCatchment: false,
    zoningEnvelope: {
      zoningCode: 'SR1',
      floorFactor: 1,
      maxPermissibleBulkM2: 500,
      maxHeightM: 11,
      coveragePct: 50,
      maxFootprintM2: 250,
      secondDwellingAllowed: true,
      streetSetbackM: 3.5,
      boundarySetbackM: 3,
      primaryUses: 'Dwelling house',
      disclaimer: '',
    },
    propertyRisk: null,
    rentalEstimate: null,
    anomalyResult: null,
    marketSegment: null,
    priceForecast: null,
    memoizedValuationTrends: [],
    memoizedTransactionHistory: [],
    bufferResults: [],
    showBuffer: false,
    setShowBuffer: () => {},
    isAnalyzingBuffer: false,
    onSaveBufferToDrawings: async () => {},
    isSavingBuffer: false,
    onOpenCommercialCheckout: () => {},
  } as unknown as DrawerTabComponentProps;
}

describe('Routed accessibility surfaces wiring', () => {
  beforeEach(() => {
    resetParcelAccessibilityCacheForTest();
  });

  test('PropertyTab calls POST /api/accessibility/scorecard, renders live scores and provenance, and aborts in-flight fetch on unmount', async () => {
    const requests: Array<{ url: string; method?: string; auth?: string; body?: string; signal?: AbortSignal | null }> = [];

    await withDom(async ({ container, render, unmount }) => {
      const { PropertyTab } = await import('@/components/map/drawer/PropertyTab');
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/accessibility/scorecard')) {
          requests.push({
            url,
            method: init?.method,
            auth: (init?.headers as Record<string, string>)?.Authorization,
            body: typeof init?.body === 'string' ? init.body : undefined,
            signal: init?.signal,
          });
          return {
            ok: true,
            status: 200,
            json: async () => LIVE_SCORECARD,
          } as unknown as Response;
        }
        return {
          ok: false,
          status: 404,
          json: async () => ({ error: 'not mocked' }),
        } as unknown as Response;
      }) as unknown as typeof fetch;

      await render(React.createElement(PropertyTab, makePropertyTabProps(SAMPLE_PARCEL)));

      assert.equal(requests.length, 1);
      assert.equal(requests[0].method, 'POST');
      assert.equal(requests[0].auth, 'Bearer test-firebase-token');
      assert.deepEqual(JSON.parse(requests[0].body!), {
        parcelSg26: 'C01600070000102900000',
        origin: [18.465, -33.985],
      });

      const card = container.querySelector('[data-testid="accessibility-scorecard-card"]');
      assert.ok(card, 'AccessibilityScorecardCard should render');
      const text = card.textContent || '';
      assert.ok(text.includes('82'), 'Expected live walk score 82');
      assert.ok(text.includes('74'), 'Expected live transit score 74');
      assert.ok(text.includes('valhalla-wc-2026-q4'), 'Expected routed network dataset version');
      assert.ok(!text.includes('Straight-Line Estimate Notice'), 'Must not show hardcoded straight-line notice');

      // Verify an in-flight request for a new parcel aborts cleanly on unmount
      let pendingSignal: AbortSignal | null | undefined;
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/accessibility/scorecard')) {
          pendingSignal = init?.signal;
          return new Promise<Response>(() => {});
        }
        return Promise.resolve({
          ok: false,
          status: 404,
          json: async () => ({ error: 'not mocked' }),
        } as unknown as Response);
      }) as unknown as typeof fetch;

      const secondParcel: ErfRecord = {
        ...SAMPLE_PARCEL,
        id: 'C01600070000103000000',
        erfNumber: '1030',
        properties: { sg26: 'C01600070000103000000' },
      };
      await render(React.createElement(PropertyTab, makePropertyTabProps(secondParcel)));
      assert.equal(pendingSignal?.aborted, false);
      await unmount();
      assert.equal(pendingSignal?.aborted, true, 'In-flight AbortController must abort on unmount');
    });
  });

  test('ParcelPlanningTab calls authenticated GET /api/planning/parcel/:id/potential and renders non-zero accessibilityScore', async () => {
    const potentialRequests: Array<{ url: string; method?: string; auth?: string; signal?: AbortSignal | null }> = [];

    const mockPotentialFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      potentialRequests.push({
        url: String(input),
        method: init?.method,
        auth: (init?.headers as Record<string, string>)?.Authorization,
        signal: init?.signal,
      });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          timestamp: '2026-12-30T12:00:00.000Z',
          data: LIVE_POTENTIAL_PROFILE,
        }),
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const mockBlockerFetch = (async () => ({
      status: 401,
      ok: false,
      json: async () => ({ error: 'unauthenticated' }),
    })) as unknown as typeof fetch;

    await withDom(async ({ container, render, flush }) => {
      globalThis.fetch = mockBlockerFetch;
      const { ParcelPlanningTab } = await import('@/components/planning/ParcelPlanningTab');

      await render(
        React.createElement(ParcelPlanningTab, {
          feature: SAMPLE_PARCEL,
          blockerDebounceMs: 0,
          blockerClientDeps: { fetchImpl: mockBlockerFetch, isOnline: () => true },
          potentialFetchImpl: mockPotentialFetch,
        }),
      );

      assert.equal(potentialRequests.length, 1);
      assert.equal(
        potentialRequests[0].url,
        '/api/planning/parcel/C01600070000102900000/potential',
      );
      assert.equal(potentialRequests[0].method, 'GET');
      assert.equal(potentialRequests[0].auth, 'Bearer test-firebase-token');
      assert.ok(potentialRequests[0].signal instanceof AbortSignal);

      // Activate the Dossier sub-view where the potential score card and 15-min access snapshot render
      const dossierTab = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === 'Dossier',
      );
      assert.ok(dossierTab, 'Dossier tab trigger should exist');
      await act(async () => {
        dossierTab.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
        dossierTab.click();
      });
      await flush();

      const text = container.textContent || '';
      assert.ok(text.includes('79%'), 'Expected routed 15-min accessibility percentage 79%');
      assert.ok(text.includes('79/100'), 'Expected routed 15-min accessibility score 79/100');
    });
  });

  test('usePlanningOverlays re-issues POST /api/accessibility/scorecard when handleRetryPlanningOverlays is invoked after failure', async () => {
    let callCount = 0;
    let latestState: ReturnType<typeof usePlanningOverlays> | null = null;

    const mockFetch = (async () => {
      callCount += 1;
      if (callCount === 1) {
        return {
          ok: false,
          status: 503,
          json: async () => ({ message: 'Temporary routing outage' }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => LIVE_SCORECARD,
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const activeLayers = ['planning_isochrones'];
    const noopToast = () => {};
    const getOverlayToken = async () => 'tok-overlay';

    const Harness: React.FC = () => {
      latestState = usePlanningOverlays({
        activeLayers,
        selectedErf: SAMPLE_PARCEL,
        toast: noopToast,
        fetchImpl: mockFetch,
        getIdToken: getOverlayToken,
      });
      return null;
    };

    await withDom(async ({ render, flush }) => {
      await render(React.createElement(Harness));
      assert.equal(callCount, 1);
      assert.equal(latestState?.planningIsochronesGeoJSON, null);
      assert.match(latestState?.planningOverlayError ?? '', /Temporary routing outage/);

      await act(async () => {
        latestState?.handleRetryPlanningOverlays();
      });
      await flush();

      assert.equal(callCount, 2, 'Retry must issue a fresh POST /api/accessibility/scorecard request');
      assert.equal(latestState?.planningOverlayError, null);
      assert.ok(latestState?.planningIsochronesGeoJSON, 'Retry should populate isochrone contours');
    });
  });

  test('guest sessions skip requireAuth() accessibility scorecard and parcel potential fetches (zero 401s)', async () => {
    const requestedUrls: string[] = [];

    await withDom(async ({ render }) => {
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyTab } = await import('@/components/map/drawer/PropertyTab');
      const { ParcelPlanningTab } = await import('@/components/planning/ParcelPlanningTab');

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: 'Unauthorized' }),
        } as unknown as Response;
      }) as typeof fetch;

      const guestAuth: AuthContextValue = {
        ...makeAuthValue(),
        user: null,
        role: null,
      };

      await render(
        React.createElement(
          AuthContext.Provider,
          { value: guestAuth },
          React.createElement(
            React.Fragment,
            null,
            React.createElement(PropertyTab, makePropertyTabProps(SAMPLE_PARCEL)),
            React.createElement(ParcelPlanningTab, {
              feature: SAMPLE_PARCEL,
              potentialFetchImpl: globalThis.fetch,
              blockerClientDeps: { getToken: async () => null },
            }),
          ),
        ),
      );

      assert.equal(
        requestedUrls.some((url) => url.includes('/api/accessibility/scorecard')),
        false,
        'Guest PropertyTab must not fire unauthenticated POST /api/accessibility/scorecard',
      );
      assert.equal(
        requestedUrls.some((url) => url.includes('/api/planning/parcel/') && url.includes('/potential')),
        false,
        'Guest ParcelPlanningTab must not fire unauthenticated GET /api/planning/parcel/:id/potential',
      );
    });
  });

  test('server.ts wires shared accessibilityScorecardService before property enrichment and into planningWorkspaceDeps', () => {
    const serverSource = fs.readFileSync(path.resolve(__dirname, '../../../../server.ts'), 'utf8');
    const initMatch =
      /const\s*\{[^}]*\bservice:\s*accessibilityScorecardService\b[^}]*\}\s*=\s*createConfiguredAccessibilityScorecardService\(\);/.exec(
        serverSource,
      );
    const initIdx = initMatch ? initMatch.index : -1;
    const enrichIdx = serverSource.indexOf('createEnrichPropertyContextHandler({');
    const workspaceIdx = serverSource.indexOf('const planningWorkspaceDeps: PlanningWorkspaceDependencies');

    assert.ok(initIdx > 0, 'accessibilityScorecardService initialization must exist');
    assert.ok(enrichIdx > initIdx, 'accessibilityScorecardService must initialize before property enrichment mount');
    assert.ok(
      serverSource.slice(enrichIdx, enrichIdx + 250).includes('accessibilityService: accessibilityScorecardService'),
      'createEnrichPropertyContextHandler must receive accessibilityService: accessibilityScorecardService',
    );
    assert.ok(
      serverSource.slice(workspaceIdx, workspaceIdx + 350).includes('accessibilityScorecardService'),
      'planningWorkspaceDeps must include accessibilityScorecardService',
    );
  });
});
