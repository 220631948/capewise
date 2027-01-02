/**
 * ============================================================
 * FILE: src/components/planning/__tests__/SignageEligibility.unit.test.tsx
 * PURPOSE:
 *   JSDOM behavioral unit tests for SignageEligibilityCard (ParcelDetailPage
 *   Zoning tab) and SignageEligibilityCompactCard (RightDetailDrawer Planning
 *   section on MapPage).
 *
 * RESPONSIBILITIES:
 *   - Verify SignageEligibilityCard renders Area of Control badge, statutory
 *     prohibition blockers, nearest road/SANRAL authority, UNKNOWN_COVERAGE
 *     degraded banner + static HPOZ provenance, and safe-harbor disclaimer
 *   - Verify SignageEligibilityCompactCard renders compact badge, expands and
 *     collapses blocker list, links to /app/parcel/:id, and resets expanded
 *     state cleanly on parcel switch
 *
 * ARCHITECTURE ROLE:
 *   Automated UI component test suite discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { SignageEligibilityCard } from '@/components/planning/SignageEligibilityCard';
import { SignageEligibilityCompactCard } from '@/components/planning/SignageEligibilityCompactCard';
import { AuthContext } from '@/contexts/AuthContext';
import {
  evaluateParcelSignageControl,
  SIGNAGE_STATUTORY_DISCLAIMER,
  type SignageControlEvaluationResult,
} from '@/services/planning/ParcelSignageScreenerService';
import {
  classifyBaseZoneControlArea,
  OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER,
} from '@/services/planning/SignageControlAreaService';
import type { ErfRecord } from '@/types/spatial';

function setupJsdom() {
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
    MouseEvent: g.MouseEvent,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function makeMockResult(
  overrides: Partial<SignageControlEvaluationResult> = {},
): SignageControlEvaluationResult {
  return {
    controlArea: 'MAXIMUM',
    baseControlArea: 'MINIMUM',
    overallVerdict: 'PROHIBITED_OR_RESTRICTED',
    escalatedByOverlay: true,
    hasUnverifiedOverlays: false,
    baseZoning: {
      rawZoningCode: 'GB7',
      resolvedZoneCode: 'GB7',
      resolvedZoneName: 'General Business 7: Central Business District',
      resolvedCategory: 'COMMERCIAL',
      controlArea: 'MINIMUM',
      rationale: 'GB7 maps to Minimum Control before overlays.',
      bylawRef: 'CoCT Outdoor Advertising & Signage By-law Schedule 1',
    },
    blockers: [
      {
        code: 'HPOZ_PROHIBITION',
        severity: 'HARD_BLOCKER',
        title: 'Inside Heritage Protection Overlay Zone (City Bowl HPOZ)',
        detail: 'Heritage Protection Overlay Zones are classified as Areas of Maximum Control.',
        statutoryRef: 'CoCT Outdoor Advertising & Signage By-law §12',
        provenance: 'CoCT ODP_SPLIT_3/3 (Live HPOZ)',
      },
      {
        code: 'SANRAL_ROAD_FRONTAGE',
        severity: 'HARD_BLOCKER',
        title: 'SANRAL-controlled road frontage (N2 Settlers Way)',
        detail: 'Adjacent road frontage is under SANRAL jurisdiction.',
        statutoryRef: 'SANRAL Act 7 of 1998 §50',
        provenance: 'CoCT ODP_SPLIT_6/8 (SANRAL)',
      },
    ],
    roadFrontage: {
      status: 'VERIFIED',
      roadName: 'N2 Settlers Way',
      roadClassCode: 'Class 1 Freeway',
      speedLimitKmh: 120,
      maintenanceAuthority: 'SANRAL',
      ownership: 'National',
      distanceMeters: 18,
      isSanral: true,
      isFreewayOrNational: true,
      sourceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/8',
      provenanceNote: 'Nearest road centerline is SANRAL-controlled (CoCT ODP_SPLIT_6/8).',
    },
    scenicMatches: [],
    overlayChecks: [
      {
        id: 'hpoz',
        label: 'Heritage Protection Overlay (HPOZ)',
        status: 'TRIGGERED',
        source: 'CoCT ODP_SPLIT_3/3',
        detail: 'Inside City Bowl HPOZ.',
      },
    ],
    hpozDataSource: 'cct-odp-split3-live',
    hpozFallbackReason: null,
    statutoryDisclaimer: SIGNAGE_STATUTORY_DISCLAIMER,
    evaluatedAt: '2026-12-31T00:00:00.000Z',
    coordinates: [18.423, -33.925],
    ...overrides,
  };
}

describe('SignageEligibility UI Components', () => {
  it('renders Area of Control, blockers, SANRAL frontage, and statutory disclaimer in SignageEligibilityCard', async () => {
    const env = setupJsdom();
    const root = createRoot(env.container);
    try {
      await act(async () => {
        root.render(
          <SignageEligibilityCard
            parcelId="cct-1001"
            erfNumber="1001"
            zoningCode="GB7"
            lngLat={[18.423, -33.925]}
            evaluateFn={async () => makeMockResult()}
          />,
        );
      });

      const badge = env.container.querySelector('[data-testid="signage-control-area-badge"]');
      assert.ok(badge?.textContent?.includes('Area of Maximum Control'));

      const blockers = env.container.querySelector('[data-testid="signage-blocker-list"]');
      assert.ok(blockers?.textContent?.includes('City Bowl HPOZ'));
      assert.ok(blockers?.textContent?.includes('SANRAL-controlled road frontage'));

      const roadBadge = env.container.querySelector('[data-testid="signage-road-authority-badge"]');
      assert.ok(roadBadge?.textContent?.includes('SANRAL Controlled'));

      const disclaimer = env.container.querySelector('[data-testid="signage-statutory-disclaimer"]');
      assert.ok(disclaimer?.textContent?.includes('Outdoor Advertising and Signage By-law'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('renders UNKNOWN_COVERAGE and static HPOZ fallback provenance when overlays fail', async () => {
    const env = setupJsdom();
    const root = createRoot(env.container);
    try {
      const degraded = makeMockResult({
        controlArea: 'MINIMUM',
        overallVerdict: 'UNKNOWN_COVERAGE',
        escalatedByOverlay: false,
        hasUnverifiedOverlays: true,
        blockers: [],
        hpozDataSource: 'cct-hpoz-static-seed',
        hpozFallbackReason: 'upstream timeout',
        roadFrontage: {
          status: 'UNKNOWN_COVERAGE',
          roadName: null,
          roadClassCode: null,
          speedLimitKmh: null,
          maintenanceAuthority: null,
          ownership: null,
          distanceMeters: null,
          isSanral: false,
          isFreewayOrNational: false,
          sourceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/8',
          provenanceNote: 'Road centerline layer unreachable (upstream timeout).',
        },
      });

      await act(async () => {
        root.render(
          <SignageEligibilityCard
            parcelId="cct-1002"
            erfNumber="1002"
            zoningCode="GB7"
            lngLat={[18.52, -33.95]}
            evaluateFn={async () => degraded}
          />,
        );
      });

      const pill = env.container.querySelector('[data-testid="signage-unknown-coverage-pill"]');
      assert.strictEqual(pill?.textContent?.trim(), 'UNKNOWN_COVERAGE');
      assert.ok(env.container.textContent?.includes('Static fallback seed used'));
      assert.ok(env.container.textContent?.includes('upstream timeout'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('expands blocker list, links to full parcel view, and resets cleanly on parcel switch in SignageEligibilityCompactCard', async () => {
    const env = setupJsdom();
    const root = createRoot(env.container);

    const parcelA: ErfRecord = {
      id: 'cct-501',
      erfNumber: '501',
      zoning: 'GB7',
      center: { lng: 18.423, lat: -33.925 },
      geometry: null,
      properties: {},
    } as unknown as ErfRecord;

    const parcelB: ErfRecord = {
      id: 'cct-902',
      erfNumber: '902',
      zoning: 'MU2',
      center: { lng: 18.46, lat: -33.96 },
      geometry: null,
      properties: {},
    } as unknown as ErfRecord;

    const mockEval = async (input: { parcelId?: string | null }) => {
      if (input.parcelId === 'cct-902') {
        return makeMockResult({
          controlArea: 'PARTIAL',
          baseControlArea: 'PARTIAL',
          overallVerdict: 'CONDITIONAL_REVIEW',
          escalatedByOverlay: false,
          blockers: [],
        });
      }
      return makeMockResult();
    };

    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <SignageEligibilityCompactCard feature={parcelA} evaluateFn={mockEval} />
          </MemoryRouter>,
        );
      });

      const badgeA = env.container.querySelector('[data-testid="signage-compact-badge"]');
      assert.ok(badgeA?.textContent?.includes('Maximum Control'));
      assert.strictEqual(
        env.container.querySelector('[data-testid="signage-compact-details"]'),
        null,
        'Details should start collapsed',
      );

      // Expand details
      const toggleBtn = env.container.querySelector('button[aria-expanded]') as HTMLButtonElement;
      assert.ok(toggleBtn);
      await act(async () => {
        toggleBtn.click();
      });

      const details = env.container.querySelector('[data-testid="signage-compact-details"]');
      assert.ok(details, 'Details should expand after click');
      assert.ok(details.textContent?.includes('City Bowl HPOZ'));
      const fullLink = details.querySelector('a[href="/app/parcel/cct-501"]');
      assert.ok(fullLink, 'Expected link to full parcel view /app/parcel/cct-501');

      // Switch to parcelB -> must collapse expanded state and load parcelB result
      await act(async () => {
        root.render(
          <MemoryRouter>
            <SignageEligibilityCompactCard feature={parcelB} evaluateFn={mockEval} />
          </MemoryRouter>,
        );
      });

      const badgeB = env.container.querySelector('[data-testid="signage-compact-badge"]');
      assert.ok(badgeB?.textContent?.includes('Partial Control'));
      assert.strictEqual(
        env.container.querySelector('[data-testid="signage-compact-details"]'),
        null,
        'Expanded state must reset cleanly on parcel switch',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('skips live overlay fetches for guest users in SignageEligibilityCompactCard and surfaces local screening with sign-in CTA', async () => {
    const env = setupJsdom();
    const root = createRoot(env.container);
    let evalCalls = 0;
    let signInClicks = 0;

    const guestAuth = {
      user: null,
      loading: false,
      isAuthReady: true,
    } as unknown as React.ContextType<typeof AuthContext>;

    const parcel: ErfRecord = {
      id: 'cct-1029',
      erfNumber: '1029',
      zoning: 'GB7',
      center: { lng: 18.465, lat: -33.985 },
      geometry: null,
      properties: {},
    } as unknown as ErfRecord;

    try {
      await act(async () => {
        root.render(
          <AuthContext.Provider value={guestAuth}>
            <MemoryRouter>
              <SignageEligibilityCompactCard
                feature={parcel}
                onSignIn={() => {
                  signInClicks += 1;
                }}
                evaluateFn={async () => {
                  evalCalls += 1;
                  return makeMockResult();
                }}
              />
            </MemoryRouter>
          </AuthContext.Provider>,
        );
      });

      assert.strictEqual(evalCalls, 0, 'Guest render must not trigger live overlay fetches');
      const card = env.container.querySelector('[data-testid="signage-compact-card"]');
      assert.strictEqual(card?.getAttribute('data-overall-verdict'), 'UNKNOWN_COVERAGE');
      const badge = env.container.querySelector('[data-testid="signage-compact-badge"]');
      assert.ok(badge?.textContent?.includes('Minimum Control'));

      const toggleBtn = env.container.querySelector('button[aria-expanded]') as HTMLButtonElement;
      await act(async () => {
        toggleBtn.click();
      });

      const signInBtn = env.container.querySelector(
        '[data-testid="signage-compact-sign-in"]',
      ) as HTMLButtonElement | null;
      assert.ok(signInBtn, 'Expected Sign in button in expanded guest view');
      await act(async () => {
        signInBtn.click();
      });
      assert.strictEqual(signInClicks, 1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('renders identical Area of Control and statutory disclaimer across SignageEligibilityCard and SignageEligibilityCompactCard for GR5 and MU3 parcels', async () => {
    assert.strictEqual(SIGNAGE_STATUTORY_DISCLAIMER, OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER);
    assert.strictEqual(classifyBaseZoneControlArea('GR5').controlArea, 'MAXIMUM_CONTROL');
    assert.strictEqual(classifyBaseZoneControlArea('MU3').controlArea, 'PARTIAL_CONTROL');

    const env = setupJsdom();
    const root = createRoot(env.container);
    const emptyFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    const liveEval = (input: Parameters<typeof evaluateParcelSignageControl>[0]) =>
      evaluateParcelSignageControl(input, {
        fetchImpl: emptyFetch,
        bypassCache: true,
        precomputedHeritage: {
          verdict: 'OUTSIDE_MAPPED_EXTENT',
          status: 'clear',
          zoneId: null,
          zoneName: null,
          grade: null,
          protectionTier: null,
          permitRequired: false,
          advisoryReview: false,
          distanceMeters: 500,
          provenanceNote: 'Clear',
          proclamationGazette: null,
          section34: {
            yearBuilt: null,
            ageYears: null,
            isStructureAge60Plus: null,
            source: 'unverified',
            section34Triggered: false,
            advisoryNotice: 'Unverified',
          },
          isStructureAge60Plus: null,
          structureAgeYears: null,
          datasetId: 'DATA-022',
          datasetVersionDate: '2026-12-31',
          retrievedAt: '2026-12-31T00:00:00.000Z',
          dataSource: 'cct-odp-split3-live',
          liveFallbackReason: null,
        },
      });

    const gr5Parcel: ErfRecord = {
      id: 'cct-gr5',
      erfNumber: '4005',
      zoning: 'GR5',
      center: { lng: 18.4915, lat: -33.9212 },
      geometry: null,
      properties: {},
    } as unknown as ErfRecord;

    const mu3Parcel: ErfRecord = {
      id: 'cct-mu3',
      erfNumber: '4006',
      zoning: 'MU3',
      center: { lng: 18.4915, lat: -33.9212 },
      geometry: null,
      properties: {},
    } as unknown as ErfRecord;

    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <SignageEligibilityCard
              parcelId="cct-gr5"
              erfNumber="4005"
              zoningCode="GR5"
              lngLat={[18.4915, -33.9212]}
              evaluateFn={liveEval}
            />
            <SignageEligibilityCompactCard feature={gr5Parcel} evaluateFn={liveEval} />
          </MemoryRouter>,
        );
      });

      const fullCard = env.container.querySelector('[data-testid="signage-eligibility-card"]');
      const compactCard = env.container.querySelector('[data-testid="signage-compact-card"]');
      assert.strictEqual(fullCard?.getAttribute('data-control-area'), 'MAXIMUM');
      assert.strictEqual(compactCard?.getAttribute('data-control-area'), 'MAXIMUM');
      assert.strictEqual(
        env.container.querySelector('[data-testid="signage-statutory-disclaimer"]')?.textContent,
        OUTDOOR_ADVERTISING_STATUTORY_DISCLAIMER,
      );

      await act(async () => {
        root.render(
          <MemoryRouter>
            <SignageEligibilityCard
              parcelId="cct-mu3"
              erfNumber="4006"
              zoningCode="MU3"
              lngLat={[18.4915, -33.9212]}
              evaluateFn={liveEval}
            />
            <SignageEligibilityCompactCard feature={mu3Parcel} evaluateFn={liveEval} />
          </MemoryRouter>,
        );
      });

      const fullCardMu3 = env.container.querySelector('[data-testid="signage-eligibility-card"]');
      const compactCardMu3 = env.container.querySelector('[data-testid="signage-compact-card"]');
      assert.strictEqual(fullCardMu3?.getAttribute('data-control-area'), 'PARTIAL');
      assert.strictEqual(compactCardMu3?.getAttribute('data-control-area'), 'PARTIAL');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
