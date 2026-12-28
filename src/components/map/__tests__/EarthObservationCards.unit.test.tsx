/**
 * ============================================================
 * FILE: src/components/map/__tests__/EarthObservationCards.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying fail-closed Earth Observation UI behavior across
 *   EnvironmentalSummaryCard, PropertySpatialContextCard, and EnvironmentTab.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthContext } from '@/contexts/AuthContext';
import type { ErfRecord } from '@/types/spatial';
import type { DrawerTabComponentProps } from '../drawer/types';
import { EnvironmentalSummaryCard } from '../EnvironmentalSummaryCard';
import { PropertySpatialContextCard } from '../PropertySpatialContextCard';
import { EnvironmentTab } from '../drawer/EnvironmentTab';

type AuthContextValue = React.ContextType<typeof AuthContext>;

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
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
    },
  };
}

test('EnvironmentalSummaryCard renders no hardcoded EO values and shows unavailable notice when live metrics are absent', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ enabled: true, configured: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const signedInAuth = {
      role: 'admin',
      user: { uid: 'test-user-1' },
      tenantId: 'tenant-1',
    } as unknown as AuthContextValue;

    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: signedInAuth },
          React.createElement(EnvironmentalSummaryCard, { featureId: 'area-1' }),
        ),
      );
    });

    const text = container.textContent ?? '';
    assert.ok(text.includes('Live Earth Observation Metrics Unavailable'));
    assert.ok(!text.includes('0.42 - Moderate'));
    assert.ok(!text.includes('Elevated (LST)'));
    assert.ok(!text.includes('Dry Surface'));
    assert.ok(!text.includes('4% Slope'));
    assert.ok(!text.includes('Landsat 8'));
    assert.ok(!text.includes('SRTM'));
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('PropertySpatialContextCard renders a single Sentinel-2 card and handles indexComputed: false gracefully', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/context/property-dossier')) {
      return new Response(
        JSON.stringify({
          propertyIdentity: {
            erfNumber: '1001',
            suburb: 'Sea Point',
            address: '1 Main Road',
            coordinates: [18.39, -33.91],
            assembledAt: '2026-12-28T00:00:00Z',
          },
          statutoryPlanning: {
            zoningCode: 'SR1',
            zoningDescription: 'Single Residential',
            municipalValuationZar: 3000000,
            estimatedMonthlyRatesZar: 1500,
            applicableRebateZar: 450000,
            statutoryRatesBand: 'Residential',
          },
          environmentalContext: {
            weather: null,
            fireRisk: null,
            seismicRisk: null,
            earthObservation: {
              parcelCoordinates: [18.39, -33.91],
              bbox: [18.388, -33.912, 18.392, -33.908],
              sceneId: 'S2A_MSIL2A_20261224T081500',
              acquisitionDate: '2026-12-24T08:15:00Z',
              cloudCoverPercent: 5.4,
              fallbackApplied: false,
              indexComputed: false,
              statusMessage: 'Verified Sentinel-2 scene metadata retrieved. Parcel-level NDVI band sampling is currently unavailable.',
              ndvi: null,
              reflectanceRed: null,
              reflectanceNir: null,
              canopyHealthRating: null,
              canopyHealthDescription: null,
              urbanHeatResilienceIndex: null,
              urbanHeatResilienceDescription: null,
              burnScarRiskTier: null,
              burnScarRiskDescription: null,
              lifecycleStatus: 'LIVE',
              retrievedAt: '2026-12-28T00:00:00Z',
              attribution: 'Copernicus Sentinel-2 (ESA) via Element84 STAC',
            },
            floodVulnerabilityIndex: 'LOW',
          },
          transportAccessibility: null,
          compositeIntelligence: {
            compositeScore: 70,
            primaryOpportunities: [],
            primaryRiskFlags: [],
          },
          provenanceTrail: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;

  try {
    const parcelFeature = {
      id: 'erf-1001',
      erfNumber: '1001',
      center: { lat: -33.91, lng: 18.39 },
    } as unknown as ErfRecord;

    await act(async () => {
      root.render(
        React.createElement(PropertySpatialContextCard, {
          feature: parcelFeature,
        }),
      );
    });

    const s2Cards = container.querySelectorAll('[data-testid="sentinel2-earth-observation-card"]');
    assert.equal(s2Cards.length, 1, 'Exactly one Sentinel-2 Earth Observation card must be rendered');
    const unavailableBadge = container.querySelector('[data-testid="sentinel2-ndvi-unavailable-badge"]');
    assert.ok(unavailableBadge, 'NDVI UNAVAILABLE badge must render when indexComputed is false');
    const text = container.textContent ?? '';
    assert.ok(text.includes('S2A_MSIL2A_20261224T081500'), 'Verified scene ID must remain visible');
    assert.ok(text.includes('5.4% cloud'), 'Verified cloud cover must remain visible');
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('EnvironmentTab passes verified STAC metadata to NdviVegetationCard and never renders hardcoded defaults', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/context/earth-observation')) {
      return new Response(
        JSON.stringify({
          data: {
            sceneId: 'S2B_20261221_CLEAR',
            acquisitionDate: '2026-12-21T09:00:00Z',
            cloudCoverPercent: 3.7,
            indexComputed: false,
            ndvi: null,
            reflectanceRed: null,
            reflectanceNir: null,
            lifecycleStatus: 'LIVE',
            statusMessage: 'Verified Sentinel-2 scene metadata retrieved. Parcel-level NDVI band sampling is currently unavailable.',
          },
          state: 'LIVE',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(null, { status: 503 });
  }) as typeof fetch;

  try {
    const guestAuth = {
      role: 'standard_user',
      user: null,
      tenantId: null,
    } as unknown as AuthContextValue;

    const envProps = {
      feature: {
        id: 'parcel-eo-1',
        sg26: 'C01600070000100100000',
        erfNumber: '1001',
        center: { lat: -33.9249, lng: 18.4241 },
      },
      activeTab: 'environment',
      setActiveTab: () => {},
      elevation: null,
      isElevationLoading: false,
      bufferResults: [],
      isAnalyzingBuffer: false,
      isSavingBuffer: false,
    } as unknown as DrawerTabComponentProps;

    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: guestAuth },
          React.createElement(EnvironmentTab, envProps),
        ),
      );
    });

    const ndviCard = container.querySelector('[data-testid="ndvi-vegetation-card"]');
    assert.ok(ndviCard, 'NdviVegetationCard must be rendered');
    const cardText = ndviCard.textContent ?? '';
    assert.ok(cardText.includes('Parcel NDVI Unavailable'));
    assert.ok(cardText.includes('2026-12-21'));
    assert.ok(cardText.includes('3.7%'));
    assert.ok(!cardText.includes('0.42'));
    assert.ok(!cardText.includes('2026-10-28'));
    assert.ok(!cardText.includes('2.4%'));
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
