/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/RightDetailDrawerLifecycle.unit.test.tsx
 * PURPOSE:
 *   Behavioral unit tests verifying parcel-keyed drawer remounting,
 *   synchronous tab fallback to 'overview' on incompatible parcel/drawing
 *   switches, DrawerShell scroll/focus reset, and abortable wildfire/elevation
 *   fetch lifecycles.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveValidDrawerTab and DrawerShell fall back synchronously
 *     from 'scheme-units' -> 'overview' (freehold) and 'valuation'/'environment'/
 *     'zoning' -> 'overview' (drawing) with no blank frame.
 *   - Verify RightDetailDrawer keys RightDetailDrawerContent by singleParcelKey.
 *   - Verify EnvironmentTab clears wildfireAssessment immediately on parcel
 *     switch, missing coordinates, and failed responses, and aborts in-flight
 *     requests.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for RightDetailDrawer, DrawerShell, and EnvironmentTab
 *   parcel-switch lifecycle guarantees.
 *
 * KEY ELEMENTS:
 *   - resolveValidDrawerTab assertions
 *   - JSDOM React 19 rendering tests for DrawerShell and EnvironmentTab
 *   - Static contract assertions for RightDetailDrawer key + tab sync + elevation hook
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict, node:fs
 *   - ../types, ../DrawerShell, ../DrawerTabBar, ../EnvironmentTab
 *
 * DATA FLOW:
 *   Input: parcel features, activeTab states, mocked fetch responses
 *   Output: DOM assertions on rendered tab panels, WildfireRiskCard, and AbortSignals
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added multi-parcel RightDetailDrawer behavioral tests (Create
 *     Portfolio Deal, Site Assembly handoff, close button) and MapPage wiring
 *     contract assertions.
 *   - 2026-12-25: Created lifecycle unit test suite.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { TabsContent } from '@/components/ui/Tabs';
import { MemoryRouter } from 'react-router';
import { AuthContext } from '@/contexts/AuthContext';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { DrawerShell } from '../DrawerShell';
import { CANONICAL_DRAWER_TABS } from '../DrawerTabBar';
import { resolveValidDrawerTab, type CanonicalDrawerTab, type DrawerTab } from '../types';
import { EnvironmentTab } from '../EnvironmentTab';
import { PropertyTab } from '../PropertyTab';
import { RightDetailDrawer } from '../../RightDetailDrawer';
import { CompareProvider } from '@/contexts/CompareContext';
import type { ParcelRecord } from '@/types/domain';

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
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
    },
  };
}

test('resolveValidDrawerTab falls back synchronously to overview for unavailable tabs', () => {
  const freeholdTabs = CANONICAL_DRAWER_TABS;
  const sectionalTabs: DrawerTab[] = [
    ...CANONICAL_DRAWER_TABS,
    { id: 'scheme-units' as CanonicalDrawerTab, label: 'Scheme Units', short: 'Units' },
  ];
  const drawingTabs: DrawerTab[] = [
    { id: 'overview', label: 'Drawing Details' },
    { id: 'deals', label: 'Annotations' },
  ];

  // Sectional scheme preserves scheme-units
  assert.equal(resolveValidDrawerTab('scheme-units', sectionalTabs), 'scheme-units');

  // Switching from scheme-units to freehold falls back to overview
  assert.equal(resolveValidDrawerTab('scheme-units', freeholdTabs), 'overview');

  // Switching from valuation / environment / zoning to drawing falls back to overview
  assert.equal(resolveValidDrawerTab('valuation', drawingTabs), 'overview');
  assert.equal(resolveValidDrawerTab('environment', drawingTabs), 'overview');
  assert.equal(resolveValidDrawerTab('zoning', drawingTabs), 'overview');
  assert.equal(resolveValidDrawerTab('planning', drawingTabs), 'overview');

  // Valid drawing tabs remain active
  assert.equal(resolveValidDrawerTab('deals', drawingTabs), 'deals');
  assert.equal(resolveValidDrawerTab('notes', drawingTabs), 'deals');
});

test('DrawerShell renders overview content with no blank frame when activeTab is unavailable', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const drawingTabs: DrawerTab[] = [
    { id: 'overview', label: 'Drawing Details' },
    { id: 'deals', label: 'Annotations' },
  ];

  try {
    // 1. Freehold parcel receives stale 'scheme-units' tab -> must render overview synchronously
    await act(async () => {
      root.render(
        React.createElement(
          DrawerShell,
          {
            isOpen: true,
            setIsOpen: () => {},
            title: 'ERF 1001',
            tabs: CANONICAL_DRAWER_TABS,
            activeTab: 'scheme-units' as CanonicalDrawerTab,
            onTabChange: () => {},
          },
          React.createElement(TabsContent, { value: 'overview' }, 'Freehold Overview Content'),
        ),
      );
    });
    assert.ok(
      container.textContent?.includes('Freehold Overview Content'),
      'Freehold parcel must render overview immediately instead of blank frame',
    );

    // 2. Drawing receives stale 'valuation' tab -> must render overview synchronously
    await act(async () => {
      root.render(
        React.createElement(
          DrawerShell,
          {
            isOpen: true,
            setIsOpen: () => {},
            title: 'User Drawing',
            tabs: drawingTabs,
            activeTab: 'valuation',
            onTabChange: () => {},
          },
          React.createElement(TabsContent, { value: 'overview' }, 'Drawing Overview Content'),
          React.createElement(TabsContent, { value: 'deals' }, 'Drawing Annotations'),
        ),
      );
    });
    assert.ok(
      container.textContent?.includes('Drawing Overview Content'),
      'Drawing must render overview immediately when previous tab was valuation',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('EnvironmentTab clears wildfireAssessment on parcel switch, aborts prior fetch, and clears on missing coords/failure', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const prevFetch = globalThis.fetch;
  const wildfireSignals: AbortSignal[] = [];
  let wildfireMode: 'high' | 'fail' = 'high';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/environmental/risk')) {
      if (init?.signal) wildfireSignals.push(init.signal);
      if (wildfireMode === 'fail') {
        return new Response(null, { status: 500 });
      }
      return new Response(
        JSON.stringify({
          riskTier: 'HIGH',
          activeFiresWithin10km: 3,
          historicalFiresWithin5km: 12,
          nearestFireDistanceMeters: 850,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(null, { status: 503 });
  }) as typeof fetch;

  const makeProps = (feature: Record<string, unknown>) =>
    ({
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
    }) as any;

  const renderEnvTab = (feature: Record<string, unknown>) =>
    React.createElement(
      AuthContext.Provider,
      { value: { role: 'standard_user', user: null, tenantId: null } as any },
      React.createElement(EnvironmentTab, makeProps(feature)),
    );

  try {
    // Parcel A: HIGH wildfire risk
    await act(async () => {
      root.render(
        renderEnvTab({
          id: 'parcel-A',
          sg26: 'C01600070000100100000',
          erfNumber: '1001',
          center: { lat: -33.9249, lng: 18.4241 },
        }),
      );
    });
    assert.ok(
      container.textContent?.includes('ELEVATED WILDFIRE EXPOSURE'),
      'Parcel A must show HIGH wildfire tier',
    );
    assert.equal(wildfireSignals.length, 1);

    // Switch to Parcel B with missing coordinates -> must NOT retain Parcel A's HIGH badge
    await act(async () => {
      root.render(
        renderEnvTab({
          id: 'parcel-B',
          sg26: 'C01600070000100200000',
          erfNumber: '1002',
          center: null,
        }),
      );
    });
    assert.equal(wildfireSignals[0].aborted, true, 'Parcel A wildfire fetch signal must be aborted');
    assert.ok(
      !container.textContent?.includes('ELEVATED WILDFIRE EXPOSURE'),
      'Parcel B without coordinates must never display Parcel A wildfire risk',
    );
    assert.ok(
      container.textContent?.includes('DATA CURRENTLY UNAVAILABLE'),
      'Parcel B without coordinates must display unavailable state',
    );

    // Switch to Parcel C whose wildfire request fails (HTTP 500) -> must display unavailable
    wildfireMode = 'fail';
    await act(async () => {
      root.render(
        renderEnvTab({
          id: 'parcel-C',
          sg26: 'C01600070000100300000',
          erfNumber: '1003',
          center: { lat: -33.93, lng: 18.43 },
        }),
      );
    });
    assert.ok(
      container.textContent?.includes('DATA CURRENTLY UNAVAILABLE'),
      'Failed wildfire fetch must show unavailable state',
    );
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('RightDetailDrawer mounts RightDetailDrawerContent with key={singleParcelKey} and syncs invalid tabs to overview', () => {
  const drawerPath = path.resolve(process.cwd(), 'src/components/map/RightDetailDrawer.tsx');
  const source = fs.readFileSync(drawerPath, 'utf8');

  assert.ok(
    source.includes('<RightDetailDrawerContent key={singleParcelKey}'),
    'RightDetailDrawer must key RightDetailDrawerContent by singleParcelKey to reset modal/note/tab state atomically',
  );
  assert.ok(
    source.includes('resolveValidDrawerTab('),
    'RightDetailDrawerContent must resolve activeTab against rendered tabs synchronously',
  );
  assert.ok(
    source.includes('onTabChange?.(resolvedActiveTab)'),
    'RightDetailDrawerContent must synchronize invalid activeTab back to MapPage via onTabChange',
  );
  assert.ok(
    source.includes('useParcelAsyncFetch<number>'),
    'RightDetailDrawerContent must use shared useParcelAsyncFetch for elevation',
  );
  assert.ok(
    source.includes('resolvedActiveTab === candidateActiveTab'),
    'RightDetailDrawerContent must preserve valid subtab identifiers (e.g. assembly) in tabContext',
  );
});

test('RightDetailDrawer multi-parcel mode wires Create Portfolio Deal, Site Assembly, and Close actions', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const selectedParcels: ParcelRecord[] = [
    {
      id: 'parcel-1',
      erfNumber: '1001',
      suburb: 'Sea Point',
      zoningCode: 'GR4',
      zoning: 'GR4',
      extentSqm: 500,
      valuationZar: 4500000,
    } as unknown as ParcelRecord,
    {
      id: 'parcel-2',
      erfNumber: '1002',
      suburb: 'Sea Point',
      zoningCode: 'GR4',
      zoning: 'GR4',
      extentSqm: 650,
      valuationZar: 5200000,
    } as unknown as ParcelRecord,
  ];

  let bulkDealClicks = 0;
  let launchAssemblyClicks = 0;
  let addSingleFeatureClicks = 0;
  const openChanges: boolean[] = [];

  try {
    await act(async () => {
      root.render(
        React.createElement(
          CompareProvider,
          null,
          React.createElement(RightDetailDrawer, {
            isOpen: true,
            setIsOpen: (open: boolean) => {
              openChanges.push(open);
            },
            selectedParcels,
            onBulkAddDeal: () => {
              bulkDealClicks += 1;
            },
            onLaunchSiteAssembly: () => {
              launchAssemblyClicks += 1;
            },
            onAddCurrentFeatureToAssembly: () => {
              addSingleFeatureClicks += 1;
            },
          }),
        ),
      );
    });

    // Wait for lazy MultiParcelPortfolioSummary Suspense boundary to resolve
    for (let i = 0; i < 10; i += 1) {
      if (container.textContent?.includes('Create Portfolio Deal')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
    }

    const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const createDealBtn = buttons.find((btn) => btn.textContent?.includes('Create Portfolio Deal'));
    const siteAssemblyBtn = buttons.find((btn) => btn.textContent?.includes('Site Assembly'));
    const closeBtn = container.querySelector('button[aria-label="Close portfolio summary"]');

    assert.ok(createDealBtn, 'Create Portfolio Deal button must render when onBulkAddDeal is provided');
    assert.ok(siteAssemblyBtn, 'Site Assembly button must render when onLaunchSiteAssembly is provided');
    assert.ok(closeBtn, 'Close portfolio summary button must render in multi-parcel header');

    await act(async () => {
      createDealBtn.click();
      siteAssemblyBtn.click();
      (closeBtn as HTMLButtonElement).click();
    });

    assert.equal(bulkDealClicks, 1, 'Clicking Create Portfolio Deal must invoke onBulkAddDeal');
    assert.equal(launchAssemblyClicks, 1, 'Clicking Site Assembly must invoke onLaunchSiteAssembly');
    assert.equal(
      addSingleFeatureClicks,
      0,
      'Multi-parcel Site Assembly must NOT invoke single-parcel onAddCurrentFeatureToAssembly',
    );
    assert.deepEqual(openChanges, [false], 'Clicking close must invoke setIsOpen(false)');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('MapPage wires multi-parcel bulk deal, polygon-filtered assembly handoff, and drawer close cleanup', () => {
  const mapPagePath = path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx');
  const source = fs.readFileSync(mapPagePath, 'utf8');

  assert.ok(
    source.includes('onBulkAddDeal={handleBulkAddDeal}'),
    'MapPage must pass handleBulkAddDeal to RightDetailDrawer',
  );
  assert.ok(
    source.includes('onLaunchSiteAssembly={handleLaunchMultiParcelAssembly}'),
    'MapPage must pass handleLaunchMultiParcelAssembly to RightDetailDrawer',
  );
  assert.ok(
    source.includes('onAddCurrentFeatureToAssembly={handleAddCurrentFeatureToAssembly}'),
    'MapPage must preserve handleAddCurrentFeatureToAssembly for single-parcel DealsTab',
  );
  assert.ok(
    source.includes('setIsOpen={handleSetRightDrawerOpen}'),
    'MapPage must bind RightDetailDrawer setIsOpen to handleSetRightDrawerOpen',
  );
  assert.ok(
    source.includes("geom.type !== 'Polygon' && geom.type !== 'MultiPolygon'"),
    'handleLaunchMultiParcelAssembly must skip features lacking polygon geometry',
  );
  assert.ok(
    source.includes("setRightDrawerTab('assembly')"),
    'handleLaunchMultiParcelAssembly must switch RightDetailDrawer to the assembly tab',
  );
  assert.ok(
    source.includes('if (selectedParcelsList.length > 1)') && source.includes('clearSpatialSelection()'),
    'handleSetRightDrawerOpen must clear multi-parcel selection when closing',
  );
  assert.ok(
    source.includes("useOverlayRegistry.getState().activeMajorOverlay === 'right-drawer'"),
    'handleSetRightDrawerOpen must reset activeMajorOverlay only when right-drawer owns the slot',
  );
});

test('PropertyTab queries POST /api/accessibility/scorecard, aborts on parcel switch, resolves multi-field area, and avoids literal zoning placeholders', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const prevFetch = globalThis.fetch;
  const accessibilitySignals: AbortSignal[] = [];
  const accessibilityBodies: Array<Record<string, unknown>> = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/accessibility/scorecard')) {
      if (init?.signal) accessibilitySignals.push(init.signal);
      if (typeof init?.body === 'string') {
        accessibilityBodies.push(JSON.parse(init.body));
      }
      if (accessibilitySignals.length === 1) {
        return new Response(
          JSON.stringify({
            parcelSg26: 'C01600070000100100000',
            status: 'available',
            walkScore15Min: 82,
            transitScore15Min: 64,
            amenitiesWithin15MinWalk: {
              schools: 2,
              healthcare: 1,
              groceryRetail: 4,
              publicParks: 1,
              mycitiBusStops: 3,
              railStations: 0,
            },
            isochroneContours: null,
            provenance: { networkVersion: 'OSM_COCT_2026_Q4', evidenceTier: 'Tier 0' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          parcelSg26: 'C01600070000100200000',
          status: 'unavailable',
          walkScore15Min: null,
          transitScore15Min: null,
          amenitiesWithin15MinWalk: {
            schools: 0,
            healthcare: 0,
            groceryRetail: 0,
            publicParks: 0,
            mycitiBusStops: 0,
            railStations: 0,
          },
          isochroneContours: null,
          provenance: { networkVersion: 'OSM_COCT_2026_Q4', evidenceTier: 'unavailable' },
          unavailableReason: 'Network routing provider is unavailable; no network contour was generated.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(null, { status: 503 });
  }) as typeof fetch;

  const makeProps = (feature: Record<string, unknown>) =>
    ({
      feature,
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
    }) as any;

  const renderPropTab = (feature: Record<string, unknown>) =>
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(
        AuthContext.Provider,
        { value: { role: 'standard_user', user: null, tenantId: null } as any },
        React.createElement(
          WorkspaceContext.Provider,
          {
            value: {
              activeProject: null,
              setActiveProjectId: () => {},
              isLoading: false,
              exportProjectGeoJSON: () => {},
              activeTenantId: null,
              setActiveTenantId: () => {},
              updateProject: async () => {},
            },
          },
          React.createElement(PropertyTab, makeProps(feature)),
        ),
      ),
    );

  try {
    // Parcel 1: live scorecard + areaSqm fallback + missing zoning
    await act(async () => {
      root.render(
        renderPropTab({
          id: 'prop-1',
          sg26: 'C01600070000100100000',
          erfNumber: '1001',
          center: { lng: 18.4241, lat: -33.9249 },
          areaSqm: 640,
        }),
      );
    });
    assert.equal(accessibilitySignals.length, 1);
    assert.deepEqual(accessibilityBodies[0], {
      parcelSg26: 'C01600070000100100000',
      origin: [18.4241, -33.9249],
    });
    assert.ok(container.textContent?.includes('82'), 'must display live Walk Score');
    assert.ok(container.textContent?.includes('640 m²'), 'must resolve areaSqm in PropertyTab Area card');
    assert.ok(!container.textContent?.includes('Category'), 'must never render literal Category placeholder');
    assert.ok(!container.textContent?.includes('Description'), 'must never render literal Description placeholder');

    // Switch to Parcel 2: unavailable scorecard + extentSqm fallback
    await act(async () => {
      root.render(
        renderPropTab({
          id: 'prop-2',
          sg26: 'C01600070000100200000',
          erfNumber: '1002',
          center: { lng: 18.431, lat: -33.931 },
          extentSqm: 915,
        }),
      );
    });
    assert.equal(accessibilitySignals[0].aborted, true, 'must abort prior accessibility fetch on parcel switch');
    assert.equal(accessibilitySignals.length, 2);
    assert.ok(
      container.textContent?.includes('Network routing provider is unavailable; no network contour was generated.'),
      'must display backend unavailableReason',
    );
    assert.ok(container.textContent?.includes('915 m²'), 'must resolve extentSqm in PropertyTab Area card');
    assert.ok(!container.textContent?.includes('Walkable Metro'), 'must not display Walkable Metro when unavailable');
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('EnvironmentTab queries GET /api/raster/stac/ndvi, renders live STAC metadata or backend error, and aborts on parcel switch', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const prevFetch = globalThis.fetch;
  const ndviSignals: AbortSignal[] = [];
  const ndviUrls: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/raster/stac/ndvi')) {
      if (init?.signal) ndviSignals.push(init.signal);
      ndviUrls.push(url);
      if (ndviSignals.length === 1) {
        return new Response(
          JSON.stringify({
            count: 1,
            scenes: [
              {
                id: 'S2A_34HBH_20261210_0_L2A',
                acquisitionDate: '2026-12-10T08:12:00Z',
                cloudCoverPercent: 3.2,
                assets: {},
                provenance: {
                  evidenceTier: 1,
                  provider: 'Element84 Earth Search',
                  collection: 'sentinel-2-l2a',
                  attribution: 'Copernicus',
                  retrievedAt: '2026-12-28T00:00:00Z',
                  sceneId: 'S2A_34HBH_20261210_0_L2A',
                  acquisitionDate: '2026-12-10T08:12:00Z',
                  assetUrls: {},
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ code: 'STAC_UNAVAILABLE', message: 'STAC search is temporarily unavailable.' }),
        { status: 504, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(null, { status: 503 });
  }) as typeof fetch;

  const makeProps = (feature: Record<string, unknown>) =>
    ({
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
    }) as any;

  const renderEnvTab = (feature: Record<string, unknown>) =>
    React.createElement(
      AuthContext.Provider,
      { value: { role: 'standard_user', user: null, tenantId: null } as any },
      React.createElement(EnvironmentTab, makeProps(feature)),
    );

  try {
    // Parcel 1: live STAC scene metadata, no synthetic NDVI score
    await act(async () => {
      root.render(
        renderEnvTab({
          id: 'ndvi-parcel-1',
          sg26: 'C01600070000100100000',
          erfNumber: '1001',
          center: { lng: 18.4241, lat: -33.9249 },
        }),
      );
    });
    assert.equal(ndviSignals.length, 1);
    assert.ok(ndviUrls[0].includes('bbox='), 'must pass bbox query parameter to /api/raster/stac/ndvi');
    assert.ok(container.textContent?.includes('2026-12-10'), 'must display live scene acquisition date');
    assert.ok(container.textContent?.includes('3.2%'), 'must display live cloud cover percent');
    assert.ok(!container.textContent?.includes('+0.42'), 'must never render synthetic +0.42 NDVI');
    assert.ok(!container.textContent?.includes('+0.38'), 'must never render synthetic +0.38 NDVI');

    // Switch to Parcel 2: 504 STAC_UNAVAILABLE -> aborts prior signal and renders backend message
    await act(async () => {
      root.render(
        renderEnvTab({
          id: 'ndvi-parcel-2',
          sg26: 'C01600070000100200000',
          erfNumber: '1002',
          center: { lng: 18.45, lat: -33.95 },
        }),
      );
    });
    assert.equal(ndviSignals[0].aborted, true, 'must abort prior NDVI STAC fetch on parcel switch');
    assert.equal(ndviSignals.length, 2);
    assert.ok(
      container.textContent?.includes('STAC search is temporarily unavailable.'),
      'must display backend unavailable message on 504',
    );
    assert.ok(!container.textContent?.includes('STAC L2A'), 'must hide STAC L2A badge when unavailable');
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
