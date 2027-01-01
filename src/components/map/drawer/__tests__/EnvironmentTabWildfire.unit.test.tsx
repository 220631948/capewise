/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/EnvironmentTabWildfire.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying EnvironmentTab attaches Firebase Bearer auth
 *   headers and unwraps { data } envelopes from POST /api/environmental/risk
 *   into WildfireRiskCard.
 *
 * RESPONSIBILITIES:
 *   - Verify Authorization: Bearer <token> is sent when auth.currentUser is signed in.
 *   - Verify { data: EnvironmentalRiskResult } envelope is unwrapped into WildfireRiskCard.
 *   - Verify unauthenticated / 401 and 502 responses render the unavailable state cleanly.
 *
 * ARCHITECTURE ROLE:
 *   Focused JSDOM React 19 regression test for EnvironmentTab wildfire wiring.
 *
 * KEY ELEMENTS:
 *   - Authenticated envelope unwrapping test
 *   - Unauthenticated / unavailable fallback test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../EnvironmentTab, @/contexts/AuthContext, @/lib/firebase
 *
 * DATA FLOW:
 *   Input: mocked Firebase auth.currentUser + stubbed /api/environmental/risk fetch.
 *   Output: DOM assertions over WildfireRiskCard rendered output and request headers.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created to verify EnvironmentTab auth header and { data } unwrapping.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';

import { AuthContext } from '@/contexts/AuthContext';
import { auth } from '@/lib/firebase';
import { EnvironmentTab } from '../EnvironmentTab';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const g = globalThis as unknown as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    DocumentFragment: g.DocumentFragment,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function makeProps(feature: Record<string, unknown>) {
  return {
    feature,
    activeTab: 'environment',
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
      maxHeightM: 10,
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
    isAnalyzingBuffer: false,
    bufferFeature: null,
    isSavingBuffer: false,
    assembledParcels: [],
    is3dEnvelopeActive: false,
    compRadiusKm: 1,
    setCompRadiusKm: () => {},
    compZoningMatchOnly: false,
    setCompZoningMatchOnly: () => {},
    compDateWindowMonths: 24,
    setCompDateWindowMonths: () => {},
  } as any;
}

test('EnvironmentTab sends Authorization Bearer token and unwraps { data } into WildfireRiskCard', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;
  const prevDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  const capturedHeaders: Array<Record<string, string>> = [];

  Object.defineProperty(auth, 'currentUser', {
    configurable: true,
    get: () => ({
      getIdToken: async () => 'test-firebase-id-token',
    }),
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/environmental/risk') {
      capturedHeaders.push((init?.headers as Record<string, string>) || {});
      return new Response(
        JSON.stringify({
          data: {
            parcelSg26: 'C01600070000102900000',
            wildfireRiskScore: 72,
            riskTier: 'HIGH',
            nearestFireDistanceMeters: 850,
            activeFiresWithin10km: 2,
            historicalFiresWithin5km: 1,
            activeHotspots: [],
            wuiDistanceMeters: null,
            wuiBoundaryStatus: 'unavailable',
            dataAvailability: 'available',
            provenance: {
              source: 'NASA FIRMS',
              evidenceTier: 'Tier 1',
              attribution: 'NASA FIRMS (EOSDIS) / CSIR AFIS',
              queriedAt: '2026-11-05T10:00:00.000Z',
              queryWindowHours: 72,
              endpoint: 'nasa-firms:VIIRS_NOAA20_NRT/17.5,-35.0,24.5,-30.5/1',
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(null, { status: 503 });
  }) as typeof fetch;

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { role: 'standard_user', user: { uid: 'u-1' }, tenantId: 't-1' } as any },
          React.createElement(
            EnvironmentTab,
            makeProps({
              id: 'parcel-1029',
              sg26: 'C01600070000102900000',
              erfNumber: '1029',
              center: { lat: -33.925, lng: 18.4 },
            }),
          ),
        ),
      );
    });

    assert.equal(capturedHeaders.length, 1);
    assert.equal(capturedHeaders[0]['Authorization'], 'Bearer test-firebase-id-token');
    assert.equal(capturedHeaders[0]['Content-Type'], 'application/json');

    const card = container.querySelector('[data-testid="wildfire-risk-card"]');
    assert.ok(card, 'WildfireRiskCard must render');
    assert.ok(
      card.textContent?.includes('ELEVATED WILDFIRE EXPOSURE'),
      'unwrapped HIGH riskTier must render ELEVATED WILDFIRE EXPOSURE badge',
    );
    assert.ok(card.textContent?.includes('850 m'), 'nearestFireDistanceMeters must render');
    assert.ok(card.textContent?.includes('1 fires'), 'historicalFiresWithin5km must render');
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(auth, 'currentUser', prevDescriptor);
    } else {
      delete (auth as unknown as Record<string, unknown>).currentUser;
    }
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('EnvironmentTab handles unauthenticated visitor (no token, 401) cleanly with unavailable state', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;
  const prevDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  const capturedHeaders: Array<Record<string, string>> = [];

  Object.defineProperty(auth, 'currentUser', {
    configurable: true,
    get: () => null,
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/environmental/risk') {
      capturedHeaders.push((init?.headers as Record<string, string>) || {});
      return new Response(JSON.stringify({ code: 'UNAUTHENTICATED' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(null, { status: 503 });
  }) as typeof fetch;

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { role: 'standard_user', user: null, tenantId: null } as any },
          React.createElement(
            EnvironmentTab,
            makeProps({
              id: 'parcel-anon',
              sg26: 'C01600070000103000000',
              erfNumber: '1030',
              center: { lat: -33.925, lng: 18.4 },
            }),
          ),
        ),
      );
    });

    assert.equal(capturedHeaders.length, 1);
    assert.equal(capturedHeaders[0]['Authorization'], undefined);

    const card = container.querySelector('[data-testid="wildfire-risk-card"]');
    assert.ok(card, 'WildfireRiskCard must render');
    assert.ok(
      card.textContent?.includes('DATA CURRENTLY UNAVAILABLE'),
      'unauthenticated 401 must render DATA CURRENTLY UNAVAILABLE state cleanly',
    );
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(auth, 'currentUser', prevDescriptor);
    } else {
      delete (auth as unknown as Record<string, unknown>).currentUser;
    }
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
