/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/DrawerStateResets.unit.test.tsx
 * PURPOSE:
 *   Behavioral unit tests verifying synchronous tab fallback in DrawerShell,
 *   wildfire risk reset + AbortController cleanup in EnvironmentTab, and
 *   RightDetailDrawer per-parcel reset contracts.
 * CHANGE NOTES:
 *   - 2026-12-27: Dynamically import Radix-backed drawer components after setupJsdom() so @radix-ui/utils evaluates canUseDOM=true.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import type { CanonicalDrawerTab, DrawerTabComponentProps } from '../types';
import type { ParcelRecord } from '@/types/domain';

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

function makeEnvironmentProps(feature: ParcelRecord): DrawerTabComponentProps {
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
  };
}

describe('DrawerShell synchronous tab fallback', () => {
  it('falls back to overview immediately when scheme-units is active on a freehold parcel', async () => {
    const env = setupJsdom();
    const [{ TabsContent }, { DrawerShell }, { CANONICAL_DRAWER_TABS }, { createRoot }] = await Promise.all([
      import('@/components/ui/Tabs'),
      import('../DrawerShell'),
      import('../DrawerTabBar'),
      import('react-dom/client'),
    ]);
    const root = createRoot(env.container);
    const notifiedTabs: CanonicalDrawerTab[] = [];

    try {
      await act(async () => {
        root.render(
          React.createElement(
            DrawerShell,
            {
              isOpen: true,
              setIsOpen: () => {},
              title: 'ERF 1029',
              tabs: CANONICAL_DRAWER_TABS,
              activeTab: 'scheme-units' as CanonicalDrawerTab,
              onTabChange: (tab) => notifiedTabs.push(tab),
            },
            React.createElement(
              TabsContent,
              { value: 'overview' },
              React.createElement('div', { 'data-testid': 'overview-body' }, 'Overview Panel Content'),
            ),
          ),
        );
      });

      assert.ok(
        env.container.textContent?.includes('Overview Panel Content'),
        'must render overview content synchronously instead of blank drawer body',
      );
      assert.deepStrictEqual(notifiedTabs, ['overview']);
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('falls back to overview immediately when valuation is active on a user drawing', async () => {
    const env = setupJsdom();
    const [{ TabsContent }, { DrawerShell }, { createRoot }] = await Promise.all([
      import('@/components/ui/Tabs'),
      import('../DrawerShell'),
      import('react-dom/client'),
    ]);
    const root = createRoot(env.container);
    const notifiedTabs: CanonicalDrawerTab[] = [];

    const drawingTabs = [
      { id: 'overview' as const, label: 'Drawing Details' },
      { id: 'deals' as const, label: 'Annotations' },
    ];

    try {
      await act(async () => {
        root.render(
          React.createElement(
            DrawerShell,
            {
              isOpen: true,
              setIsOpen: () => {},
              title: 'My Polygon',
              tabs: drawingTabs,
              activeTab: 'valuation',
              onTabChange: (tab) => notifiedTabs.push(tab),
            },
            React.createElement(
              TabsContent,
              { value: 'overview' },
              React.createElement('div', null, 'Drawing Overview Content'),
            ),
            React.createElement(
              TabsContent,
              { value: 'deals' },
              React.createElement('div', null, 'Drawing Annotations Content'),
            ),
          ),
        );
      });

      assert.ok(
        env.container.textContent?.includes('Drawing Overview Content'),
        'must fall back to overview when valuation tab is unavailable in drawing mode',
      );
      assert.deepStrictEqual(notifiedTabs, ['overview']);
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});

describe('EnvironmentTab wildfire reset and AbortController', () => {
  it('clears wildfireAssessment on early return and aborts obsolete /api/environmental/risk requests', async () => {
    const env = setupJsdom();
    const [{ EnvironmentTab }, { createRoot }] = await Promise.all([
      import('../EnvironmentTab'),
      import('react-dom/client'),
    ]);
    const root = createRoot(env.container);

    const prevFetch = globalThis.fetch;
    const wildfireSignals: AbortSignal[] = [];
    let resolveSecondFetch: ((res: Response) => void) | null = null;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/environmental/risk') {
        if (init?.signal) wildfireSignals.push(init.signal);
        const callIndex = wildfireSignals.length;
        if (callIndex === 1) {
          return new Response(
            JSON.stringify({
              parcelSg26: 'C01600000000102900000',
              overallRiskLevel: 'HIGH',
              wildfire: {
                status: 'OK',
                riskLevel: 'HIGH',
                wuiZone: 'Fynbos Interface',
                distanceToWildlandM: 120,
                nearestBurnScarKm: 1.4,
                fuelLoadCategory: 'High Fynbos',
                advisory: 'Parcel A Wildfire Advisory',
              },
              evaluatedAt: '2026-12-25T00:00:00Z',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Promise<Response>((resolve) => {
          resolveSecondFetch = resolve;
        });
      }
      return new Response(JSON.stringify({ error: 'mocked unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const parcelA = {
      id: 'erf-A',
      sg26: 'C01600000000102900000',
      erfNumber: '1029',
      center: { lat: -33.95, lng: 18.42 },
    } as unknown as ParcelRecord;

    const parcelNoCoords = {
      id: 'erf-B',
      sg26: 'C01600000000204800000',
      erfNumber: '2048',
    } as unknown as ParcelRecord;

    const parcelC = {
      id: 'erf-C',
      sg26: 'C01600000000307200000',
      erfNumber: '3072',
      center: { lat: -33.96, lng: 18.43 },
    } as unknown as ParcelRecord;

    const parcelD = {
      id: 'erf-D',
      sg26: 'C01600000000409600000',
      erfNumber: '4096',
      center: { lat: -33.97, lng: 18.44 },
    } as unknown as ParcelRecord;

    const renderEnvTab = (parcel: ParcelRecord) =>
      React.createElement(
        AuthContext.Provider,
        { value: { role: 'standard_user', user: null, loading: false } as any },
        React.createElement(EnvironmentTab, makeEnvironmentProps(parcel)),
      );

    try {
      // 1. Mount Parcel A -> loads wildfire assessment
      await act(async () => {
        root.render(renderEnvTab(parcelA));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });
      assert.strictEqual(wildfireSignals.length, 1);
      assert.strictEqual(wildfireSignals[0].aborted, false);

      // 2. Switch to Parcel B with missing coordinates -> early return clears wildfireAssessment
      await act(async () => {
        root.render(renderEnvTab(parcelNoCoords));
      });
      assert.strictEqual(wildfireSignals[0].aborted, true, 'prior request signal must be aborted on switch');
      assert.strictEqual(wildfireSignals.length, 1, 'no new fetch when coordinates are missing');
      assert.ok(
        !env.container.textContent?.includes('Parcel A Wildfire Advisory'),
        'stale wildfire assessment must be cleared on early return',
      );

      // 3. Switch to Parcel C (in-flight fetch), then immediately to Parcel D -> aborts Parcel C's fetch
      await act(async () => {
        root.render(renderEnvTab(parcelC));
      });
      assert.strictEqual(wildfireSignals.length, 2);
      assert.strictEqual(wildfireSignals[1].aborted, false);

      await act(async () => {
        root.render(renderEnvTab(parcelD));
      });
      assert.strictEqual(
        wildfireSignals[1].aborted,
        true,
        'in-flight /api/environmental/risk request must abort when switching parcels',
      );

      // Clean up dangling promise if needed
      resolveSecondFetch?.(new Response(JSON.stringify({}), { status: 200 }));
    } finally {
      globalThis.fetch = prevFetch;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
