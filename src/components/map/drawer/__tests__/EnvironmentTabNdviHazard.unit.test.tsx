/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/EnvironmentTabNdviHazard.unit.test.tsx
 * PURPOSE:
 *   Component integration tests verifying parcel-specific NDVI wiring,
 *   immediate parcel-switch resets + AbortController cancellation,
 *   Null Island [0, 0] guards, sentinel2_ndvi overlay toggle + HTTP 503
 *   degraded notice, and coverage-aware floodline + CoCT metro-wide wetland
 *   screening in both EnvironmentTab and ParcelPlanningTab.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import { AuthContext } from '@/contexts/AuthContext';

// Ensure DOM globals exist before @radix-ui/utils evaluates canUseDOM at module load time
if (typeof globalThis.window === 'undefined') {
  const bootDom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost:3001/app/map',
  });
  Object.assign(globalThis, {
    window: bootDom.window,
    document: bootDom.window.document,
    HTMLElement: bootDom.window.HTMLElement,
    Element: bootDom.window.Element,
    Node: bootDom.window.Node,
    SVGElement: bootDom.window.SVGElement,
  });
}

const { Tabs } = await import('@/components/ui/Tabs');
const { EnvironmentTab } = await import('../EnvironmentTab');
const { ParcelPlanningTab } = await import('@/components/planning/ParcelPlanningTab');

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3001/app/map',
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

  const container = dom.window.document.getElementById('root')!;
  return {
    dom,
    container,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function makeEnvProps(
  feature: Record<string, unknown>,
  overrides: Record<string, unknown> = {}
) {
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
      zoningCode: 'R1',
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
    ...overrides,
  } as any;
}

function makeDossierResponse(ndvi: number | null, acquisitionDate: string, cloudCoverPercent: number) {
  return {
    propertyIdentity: {
      erfNumber: '1001',
      suburb: 'Durbanville',
      address: '1 Test Rd',
      coordinates: [18.65, -33.85],
      assembledAt: '2026-11-06T00:00:00Z',
    },
    statutoryPlanning: {
      zoningCode: 'R1',
      zoningDescription: 'Single Residential 1',
      municipalValuationZar: 2500000,
      estimatedMonthlyRatesZar: 1100,
      applicableRebateZar: 0,
      statutoryRatesBand: 'Residential',
    },
    environmentalContext: {
      weather: null,
      fireRisk: null,
      seismicRisk: null,
      earthObservation:
        ndvi === null
          ? null
          : {
              ndvi,
              acquisitionDate,
              cloudCoverPercent,
              reflectanceRed: 0.08,
              reflectanceNir: 0.31,
              canopyHealthRating: ndvi >= 0.5 ? 'EXCELLENT' : 'SPARSE',
              canopyHealthDescription: 'Parcel-specific Sentinel-2 observation.',
              urbanHeatResilienceIndex: 'HIGH',
              burnScarRiskTier: 'LOW',
              lifecycleStatus: 'LIVE',
              fallbackApplied: false,
            },
      floodVulnerabilityIndex: 'LOW',
    },
    transportAccessibility: null,
    compositeIntelligence: {
      compositeScore: 78,
      primaryOpportunities: [],
      primaryRiskFlags: [],
    },
    provenanceTrail: [],
  };
}

test('EnvironmentTab displays distinct per-parcel NDVI, resets on parcel switch, aborts prior fetches, and rejects [0,0]', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  const dossierSignals: AbortSignal[] = [];
  const hazardSignals: AbortSignal[] = [];
  let dossierCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/context/property-dossier')) {
      dossierCalls += 1;
      if (init?.signal) dossierSignals.push(init.signal);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (body.erfNumber === '1001') {
        return new Response(JSON.stringify(makeDossierResponse(0.64, '2026-11-02T08:00:00Z', 1.2)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (body.erfNumber === '1002') {
        return new Response(JSON.stringify(makeDossierResponse(0.19, '2026-11-05T08:00:00Z', 7.6)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify(makeDossierResponse(null, '', 0)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('/api/spatial/parcels/') && url.includes('/environmental-hazard')) {
      if (init?.signal) hazardSignals.push(init.signal);
      return new Response(
        JSON.stringify({
          verdict: 'NO_MAPPED_INTERSECTION',
          hazardIntersects: false,
          bufferProximity: false,
          primaryHazard: null,
          allHazards: [],
          nearestDistanceMeters: 1500,
          statutoryNotice: 'No mapped floodline.',
          citations: [],
          evaluatedAt: '2026-11-06T00:00:00Z',
          coverageScope: 'OUTSIDE_MAPPED_SCOPE',
          wetlandScreening: {
            verdict: 'WETLAND_BUFFER_PROXIMITY',
            wetlandIntersects: false,
            within100mBuffer: true,
            nearestDistanceMeters: 55,
            matches: [
              {
                wetlandId: 'w-42',
                name: 'Durbanville Depression Wetland',
                wetlandType: 'Depression',
                ecosystemStatus: 'Moderately Modified',
                distanceMeters: 55,
              },
            ],
            source: 'City of Cape Town Open Data Portal — Wetlands (ODP_SPLIT_3/15)',
            sourceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/15/query',
            coverageScope: 'METRO_WIDE',
            degraded: false,
            degradedReason: null,
            evaluatedAt: '2026-11-06T00:00:00Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(null, { status: 503 });
  }) as typeof fetch;

  const renderTab = (feature: Record<string, unknown>, overrides?: Record<string, unknown>) =>
    React.createElement(
      AuthContext.Provider,
      { value: { role: 'standard_user', user: null, tenantId: null } as any },
      React.createElement(
        Tabs,
        { value: 'environment', onValueChange: () => {} },
        React.createElement(EnvironmentTab, makeEnvProps(feature, overrides) as any)
      )
    );

  try {
    // Parcel A (outside the 7 mapped boxes)
    await act(async () => {
      root.render(
        renderTab({
          id: 'parcel-A',
          sg26: 'C01600070000100100000',
          erfNumber: '1001',
          center: { lng: 18.65, lat: -33.85 },
        })
      );
    });

    const ndviCardA = container.querySelector('[data-testid="ndvi-vegetation-card"]')?.textContent ?? '';
    assert.ok(ndviCardA.includes('+0.64'), `Expected Parcel A NDVI +0.64, got: ${ndviCardA}`);
    assert.ok(ndviCardA.includes('2026-11-02'));
    assert.ok(ndviCardA.includes('1.2%'));
    assert.equal(ndviCardA.includes('0.42'), false, 'Must never show hardcoded 0.42');
    assert.equal(ndviCardA.includes('2026-10-28'), false, 'Must never show hardcoded 2026-10-28');

    // Partial coverage disclosure & live CoCT wetland proximity rendered together
    const partialNotice = container.querySelector('[data-testid="hazard-partial-coverage-notice"]')?.textContent ?? '';
    assert.ok(partialNotice.includes('Partial Floodline Coverage'));
    const wetlandsSection = container.querySelector('[data-testid="hazard-wetlands-section"]')?.textContent ?? '';
    assert.ok(wetlandsSection.includes('Durbanville Depression Wetland'));
    assert.ok(wetlandsSection.includes('55m'));

    // Switch to Parcel B -> distinct NDVI and prior AbortSignals aborted
    await act(async () => {
      root.render(
        renderTab({
          id: 'parcel-B',
          sg26: 'C01600070000100200000',
          erfNumber: '1002',
          center: { lng: 18.66, lat: -33.86 },
        })
      );
    });

    assert.equal(dossierSignals[0].aborted, true, 'Prior parcel dossier request must be aborted');
    assert.equal(hazardSignals[0].aborted, true, 'Prior parcel hazard request must be aborted');

    const ndviCardB = container.querySelector('[data-testid="ndvi-vegetation-card"]')?.textContent ?? '';
    assert.ok(ndviCardB.includes('+0.19'), `Expected Parcel B NDVI +0.19, got: ${ndviCardB}`);
    assert.ok(ndviCardB.includes('2026-11-05'));
    assert.ok(ndviCardB.includes('7.6%'));
    assert.equal(ndviCardB.includes('+0.64'), false, 'Must clear Parcel A NDVI immediately');

    // Switch to Null Island [0, 0] parcel -> must reject without fetching & show unavailable state
    const callsBeforeNullIsland = dossierCalls;
    await act(async () => {
      root.render(
        renderTab({
          id: 'parcel-null-island',
          sg26: 'C01600070000100300000',
          erfNumber: '1003',
          center: { lng: 0, lat: 0 },
        })
      );
    });

    assert.equal(dossierCalls, callsBeforeNullIsland, 'Null Island [0,0] must not dispatch dossier fetch');
    const ndviCardNull = container.querySelector('[data-testid="ndvi-vegetation-card"]')?.textContent ?? '';
    assert.ok(ndviCardNull.includes('Parcel NDVI Data Unavailable'));
    assert.equal(ndviCardNull.includes('0.42'), false);
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    cleanup();
  }
});

test('EnvironmentTab NDVI overlay toggle activates sentinel2_ndvi and shows plain-language notice on HTTP 503', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  const toggledLayers: string[] = [];
  let tileProbeUrl = '';

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/raster/stac/tiles/')) {
      tileProbeUrl = url;
      return new Response(
        JSON.stringify({
          code: 'TITILER_UNAVAILABLE',
          message: 'NDVI tile rendering is unavailable because TiTiler is not configured.',
          available: false,
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/api/context/property-dossier')) {
      return new Response(JSON.stringify(makeDossierResponse(0.47, '2026-11-01', 3.0)), {
        status: 200,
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
            Tabs,
            { value: 'environment', onValueChange: () => {} },
            React.createElement(
              EnvironmentTab,
              makeEnvProps(
                {
                  id: 'parcel-toggle',
                  sg26: 'C01600070000100100000',
                  erfNumber: '1001',
                  center: { lng: 18.65, lat: -33.85 },
                },
                {
                  isNdviLayerActive: false,
                  onToggleLayer: (layerId: string) => toggledLayers.push(layerId),
                }
              ) as any
            )
          )
        )
      );
    });

    const toggleBtn = container.querySelector('[data-testid="ndvi-overlay-toggle"]') as HTMLButtonElement | null;
    assert.ok(toggleBtn, 'NDVI overlay toggle button must render on every parcel');

    await act(async () => {
      toggleBtn.click();
    });

    assert.deepEqual(toggledLayers, ['sentinel2_ndvi'], 'Clicking toggle must activate sentinel2_ndvi layer');
    assert.ok(tileProbeUrl.includes('/api/raster/stac/tiles/'), 'Must probe /api/raster/stac/tiles endpoint');
    assert.ok(tileProbeUrl.includes('.png'), 'Tile probe URL must target .png route');

    const offlineNotice = container.querySelector('[data-testid="ndvi-tile-unavailable-notice"]')?.textContent ?? '';
    assert.ok(
      offlineNotice.includes('TiTiler is not configured'),
      `Expected plain-language 503 notice, got: ${offlineNotice}`
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    cleanup();
  }
});

test('ParcelPlanningTab renders partial-coverage disclosure and CoCT wetland screening for parcels outside 7 corridors', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/spatial/parcels/') && url.includes('/environmental-hazard')) {
      return new Response(
        JSON.stringify({
          verdict: 'NO_MAPPED_INTERSECTION',
          hazardIntersects: false,
          bufferProximity: false,
          primaryHazard: null,
          allHazards: [],
          nearestDistanceMeters: 2400,
          statutoryNotice: 'No mapped floodline.',
          citations: [],
          evaluatedAt: '2026-11-06T00:00:00Z',
          coverageScope: 'OUTSIDE_MAPPED_SCOPE',
          wetlandScreening: {
            verdict: 'WETLAND_INTERSECTS',
            wetlandIntersects: true,
            within100mBuffer: false,
            nearestDistanceMeters: 0,
            matches: [
              {
                wetlandId: 'w-99',
                name: 'Kuils River Seep Wetland',
                wetlandType: 'Seep',
                ecosystemStatus: 'Natural',
                distanceMeters: 0,
              },
            ],
            source: 'City of Cape Town Open Data Portal — Wetlands (ODP_SPLIT_3/15)',
            sourceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/15/query',
            coverageScope: 'METRO_WIDE',
            degraded: false,
            degradedReason: null,
            evaluatedAt: '2026-11-06T00:00:00Z',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(null, { status: 503 });
  }) as typeof fetch;

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            AuthContext.Provider,
            { value: { role: 'standard_user', user: null, tenantId: null } as any },
            React.createElement(ParcelPlanningTab, {
              feature: {
                id: 'C01600070000100900000',
                sg26: 'C01600070000100900000',
                erfNumber: '1009',
                zoning: 'R1',
                areaSqm: 650,
                center: { lng: 18.68, lat: -33.92 },
              } as any,
            })
          )
        )
      );
    });

    // Switch to the Feasibility Dossier subtab where EnvironmentalHazardCard is mounted
    const allButtons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const dossierTab = allButtons.find((b) => b.textContent?.trim() === 'Dossier');
    assert.ok(dossierTab, 'Feasibility Dossier subtab button must exist in ParcelPlanningTab');
    await act(async () => {
      // Radix Tabs activates on mousedown (button 0); dispatching click alone does not switch tabs.
      dossierTab.dispatchEvent(
        new globalThis.window.MouseEvent('mousedown', { bubbles: true, button: 0 })
      );
    });

    const partialNotice = container.querySelector('[data-testid="hazard-partial-coverage-notice"]')?.textContent ?? '';
    assert.ok(
      partialNotice.includes('Partial Floodline Coverage'),
      `ParcelPlanningTab must show partial-coverage disclosure, got: ${partialNotice}`
    );

    const wetlandsSection = container.querySelector('[data-testid="hazard-wetlands-section"]')?.textContent ?? '';
    assert.ok(
      wetlandsSection.includes('Kuils River Seep Wetland'),
      `ParcelPlanningTab must surface CoCT wetland intersection, got: ${wetlandsSection}`
    );
    assert.ok(wetlandsSection.includes('Inside (0m)'));
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    cleanup();
  }
});
