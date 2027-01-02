/**
 * ============================================================
 * FILE: src/components/map/__tests__/PropertySpatialContextCard.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit tests verifying PropertySpatialContextCard renders
 *   dedicated Nearest Fire Station and Seasonal Spectral Delta cards
 *   across all three spectral states ('measured' | 'partial' | 'unavailable'),
 *   preserved single-period NDVI readings on unavailability,
 *   explicit absent/unavailable notices, and client fallback hydration
 *   (/api/context/nearest-fire-station + /api/context/seasonal-spectral-delta).
 *
 * RESPONSIBILITIES:
 *   - Verify fire-station name, distance, and availability badge render.
 *   - Verify signed NDVI, NDWI, and NBR deltas render when measured.
 *   - Verify partial coverage, preserved single-period NDVI, and explicit unavailable notices render.
 *   - Verify client fallback queries lightweight proxy endpoints and shows browser fallback notice when absent.
 *
 * ARCHITECTURE ROLE:
 *   Offline JSDOM component test for PropertySpatialContextCard discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../PropertySpatialContextCard.tsx
 *   - ../../../services/PropertySpatialContextService.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for fire-station and seasonal spectral-delta cards.
 *   - 2026-12-31: Unified server-enrichment, three-state spectral, and browser-fallback tests.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import {
  propertySpatialContextService,
  type PropertySpatialDossier,
} from '@/services/PropertySpatialContextService';
import type { ErfRecord } from '@/types/spatial';

const ORIGINAL_FETCH = globalThis.fetch;

interface DomHandle {
  dom: JSDOM;
  container: HTMLElement;
  root: Root;
  cleanup: () => void;
}

function setupDom(): DomHandle {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prevNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Element: g.Element,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    SVGElement: g.SVGElement,
    EventTarget: g.EventTarget,
    CustomEvent: g.CustomEvent,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.SVGElement = dom.window.SVGElement;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root') as HTMLElement;
  const root = createRoot(container);

  return {
    dom,
    container,
    root,
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      dom.window.close();
      g.window = prev.window;
      g.document = prev.document;
      if (prevNavigatorDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavigatorDescriptor);
      }
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Element = prev.Element;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.SVGElement = prev.SVGElement;
      g.EventTarget = prev.EventTarget;
      g.CustomEvent = prev.CustomEvent;
      g.getComputedStyle = prev.getComputedStyle;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    },
  };
}

const SAMPLE_FEATURE: ErfRecord = {
  id: 'erf-12345',
  erfNumber: '12345',
  address: '10 Roeland Street, Gardens',
  suburb: 'Gardens',
  zoning: 'SR1',
  lastValuation: 3_200_000,
  center: [18.4241, -33.9249],
} as unknown as ErfRecord;

const SAMPLE_ERF_OBJECT_CENTER: ErfRecord = {
  id: 'erf-1042',
  erfNumber: '1042',
  suburb: 'CLAREMONT',
  address: '12 Main Rd, Claremont',
  zoning: 'GB1',
  center: { lng: 18.465, lat: -33.98 },
} as ErfRecord;

function makeBaseDossier(
  overrides: Partial<PropertySpatialDossier['environmentalContext']> = {},
): PropertySpatialDossier {
  return {
    propertyIdentity: {
      erfNumber: '12345',
      suburb: 'Gardens',
      address: '10 Roeland Street, Gardens',
      coordinates: [18.4241, -33.9249],
      assembledAt: '2026-12-30T10:00:00Z',
    },
    statutoryPlanning: {
      zoningCode: 'SR1',
      zoningDescription: 'Single Residential 1',
      municipalValuationZar: 3_200_000,
      estimatedMonthlyRatesZar: 2_100,
      applicableRebateZar: 450_000,
      statutoryRatesBand: 'Residential',
    },
    environmentalContext: {
      weather: null,
      fireRisk: null,
      seismicRisk: null,
      earthObservation: null,
      nearestFireStation: {
        status: 'available',
        name: 'Roeland Street Fire Station',
        distanceMeters: 420,
        coordinates: [18.428, -33.922],
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: '2026-12-30T10:00:00Z',
        unavailableReason: null,
      },
      seasonalSpectralDelta: {
        status: 'measured',
        recentNdvi: 0.54,
        recentNdwi: 0.14,
        recentNbr: 0.35,
        recentSceneDate: '2026-12-15T08:30:00Z',
        priorNdvi: 0.42,
        priorNdwi: 0.10,
        priorNbr: 0.25,
        priorSceneDate: '2026-06-20T08:30:00Z',
        ndviDelta: 0.12,
        ndwiDelta: -0.05,
        nbrDelta: -0.02,
        attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
        unavailableReason: null,
      },
      floodVulnerabilityIndex: 'LOW',
      ...overrides,
    },
    transportAccessibility: null,
    compositeIntelligence: {
      compositeScore: 76,
      primaryOpportunities: [],
      primaryRiskFlags: [],
    },
    provenanceTrail: [],
  };
}

async function flushAsync(ms = 60): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe('PropertySpatialContextCard — fire station & three-state seasonal spectral delta', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  it('renders nearest fire station proximity and measured seasonal NDVI/NDWI/NBR deltas on primary dossier load', async () => {
    const env = setupDom();
    try {
      const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard');

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/context/property-dossier')) {
          return new Response(JSON.stringify(makeBaseDossier()), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('Not Found', { status: 404 });
      }) as typeof fetch;

      await act(async () => {
        env.root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_FEATURE }));
      });
      await flushAsync();

      const fireCard = env.container.querySelector('[data-testid="spatial-card-fire-station"]');
      const spectralCard = env.container.querySelector('[data-testid="spatial-card-spectral-delta"]');
      assert.ok(fireCard, 'Nearest fire station card must render');
      assert.ok(spectralCard, 'Seasonal spectral delta card must render');
      assert.match(fireCard.textContent ?? '', /Roeland Street Fire Station/);
      assert.match(fireCard.textContent ?? '', /420 m/);
      assert.match(fireCard.textContent ?? '', /Available/i);
      assert.match(spectralCard.textContent ?? '', /Measured/i);
      assert.match(spectralCard.textContent ?? '', /\+0\.120/);
      assert.match(spectralCard.textContent ?? '', /-0\.050/);
      assert.match(spectralCard.textContent ?? '', /-0\.020/);
    } finally {
      env.cleanup();
    }
  });

  it('renders explicit unavailable state and preserves single-period NDVI when seasonal delta is unavailable', async () => {
    const env = setupDom();
    try {
      const dossier = makeBaseDossier({
        nearestFireStation: {
          status: 'unavailable',
          name: null,
          distanceMeters: null,
          coordinates: null,
          source: 'City of Cape Town Open Data Portal',
          dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
          retrievedAt: '2026-12-31T00:00:00Z',
          unavailableReason: 'timeout',
        },
        seasonalSpectralDelta: {
          status: 'unavailable',
          recentNdvi: 0.42,
          recentNdwi: null,
          recentNbr: null,
          recentSceneDate: '2026-12-15T08:30:00Z',
          priorNdvi: null,
          priorNdwi: null,
          priorNbr: null,
          priorSceneDate: null,
          ndviDelta: null,
          ndwiDelta: null,
          nbrDelta: null,
          attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
          unavailableReason: '180-day prior Sentinel-2 window unavailable for seasonal delta comparison.',
        },
      });

      globalThis.fetch = (async () =>
        new Response(JSON.stringify(dossier), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard');

      await act(async () => {
        env.root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_FEATURE }));
      });
      await flushAsync();

      const fireCard = env.container.querySelector('[data-testid="spatial-card-fire-station"]');
      assert.ok(fireCard);
      assert.match(fireCard.textContent ?? '', /Unavailable/);
      assert.match(fireCard.textContent ?? '', /timeout/);

      const deltaCard = env.container.querySelector('[data-testid="spatial-card-spectral-delta"]');
      assert.ok(deltaCard);
      assert.match(deltaCard.textContent ?? '', /Unavailable/);
      assert.match(
        deltaCard.textContent ?? '',
        /180-day prior Sentinel-2 window unavailable for seasonal delta comparison\./
      );
      assert.match(deltaCard.textContent ?? '', /Recent NDVI: 0\.42/);
    } finally {
      env.cleanup();
    }
  });

  it('renders explicit unavailable messages when server enrichments are absent', async () => {
    const env = setupDom();
    try {
      const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard');
      const dossier = makeBaseDossier({
        nearestFireStation: null,
        seasonalSpectralDelta: null,
      });

      globalThis.fetch = (async () =>
        new Response(JSON.stringify(dossier), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      await act(async () => {
        env.root.render(
          React.createElement(PropertySpatialContextCard, { feature: SAMPLE_ERF_OBJECT_CENTER }),
        );
      });
      await flushAsync();

      const fireCard = env.container.querySelector('[data-testid="spatial-card-fire-station"]');
      const spectralCard = env.container.querySelector('[data-testid="spatial-card-spectral-delta"]');
      assert.ok(fireCard, 'Fire station card must render');
      assert.ok(spectralCard, 'Spectral delta card must render');
      assert.match(fireCard.textContent ?? '', /Nearest fire station unavailable/i);
      assert.match(spectralCard.textContent ?? '', /Seasonal spectral delta unavailable/i);
    } finally {
      env.cleanup();
    }
  });

  it('renders partial coverage and unavailable spectral states with explicit reasons', async () => {
    const env = setupDom();
    try {
      const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard');

      // Partial state
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify(
            makeBaseDossier({
              seasonalSpectralDelta: {
                status: 'partial',
                recentNdvi: 0.49,
                recentNdwi: 0.11,
                recentNbr: 0.28,
                recentSceneDate: '2026-12-15T08:30:00Z',
                priorNdvi: null,
                priorNdwi: null,
                priorNbr: null,
                priorSceneDate: null,
                ndviDelta: null,
                ndwiDelta: null,
                nbrDelta: null,
                attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
                unavailableReason: 'Prior 180-day seasonal window unavailable (100% cloud cover).',
              },
            }),
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as typeof fetch;

      await act(async () => {
        env.root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_FEATURE }));
      });
      await flushAsync();

      const partialCard = env.container.querySelector('[data-testid="spatial-card-spectral-delta"]');
      assert.match(partialCard?.textContent ?? '', /Partial Coverage/i);
      assert.match(partialCard?.textContent ?? '', /Recent NDVI 0\.49/);
      assert.match(partialCard?.textContent ?? '', /Prior 180-day seasonal window unavailable/);

      // Unavailable state
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify(
            makeBaseDossier({
              seasonalSpectralDelta: {
                status: 'unavailable',
                recentNdvi: null,
                recentNdwi: null,
                recentNbr: null,
                recentSceneDate: null,
                priorNdvi: null,
                priorNdwi: null,
                priorNbr: null,
                priorSceneDate: null,
                ndviDelta: null,
                ndwiDelta: null,
                nbrDelta: null,
                attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
                unavailableReason: 'No clear Sentinel-2 pixels available.',
              },
            }),
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as typeof fetch;

      const updatedFeature: ErfRecord = {
        ...SAMPLE_FEATURE,
        erfNumber: '12346',
      } as unknown as ErfRecord;
      await act(async () => {
        env.root.render(React.createElement(PropertySpatialContextCard, { feature: updatedFeature }));
      });
      await flushAsync();

      const unavailCard = env.container.querySelector('[data-testid="spatial-card-spectral-delta"]');
      assert.match(unavailCard?.textContent ?? '', /Unavailable/i);
      assert.match(unavailCard?.textContent ?? '', /No clear Sentinel-2 pixels available/);
    } finally {
      env.cleanup();
    }
  });

  it('hydrates fire station and seasonal spectral delta via lightweight proxy routes on client fallback', async () => {
    const env = setupDom();
    try {
      const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard');
      const requestedUrls: string[] = [];

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes('/api/context/property-dossier')) {
          return new Response('Internal Server Error', { status: 500 });
        }
        if (url.includes('/api/context/nearest-fire-station')) {
          return new Response(
            JSON.stringify({
              status: 'available',
              name: 'Sea Point Fire Station',
              distanceMeters: 1_250,
              coordinates: [18.39, -33.91],
              source: 'City of Cape Town Open Data Portal',
              dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
              retrievedAt: '2026-12-30T10:00:00Z',
              unavailableReason: null,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/api/context/seasonal-spectral-delta')) {
          return new Response(
            JSON.stringify({
              status: 'partial',
              recentNdvi: 0.44,
              recentNdwi: 0.09,
              recentNbr: 0.21,
              recentSceneDate: '2026-12-18T08:30:00Z',
              priorNdvi: null,
              priorNdwi: null,
              priorNbr: null,
              priorSceneDate: null,
              ndviDelta: null,
              ndwiDelta: null,
              nbrDelta: null,
              attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
              unavailableReason: 'Prior 180-day seasonal window unavailable (cloud obscured).',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response('Service Unavailable', { status: 503 });
      }) as typeof fetch;

      await act(async () => {
        env.root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_FEATURE }));
      });

      const deadline = Date.now() + 4_000;
      while (Date.now() < deadline) {
        await flushAsync(80);
        const text =
          env.container.querySelector('[data-testid="spatial-card-fire-station"]')?.textContent ?? '';
        if (text.includes('Sea Point Fire Station')) {
          break;
        }
      }

      assert.ok(
        requestedUrls.some((u) => u.includes('/api/context/nearest-fire-station')),
        'Fallback must query /api/context/nearest-fire-station',
      );
      assert.ok(
        requestedUrls.some((u) => u.includes('/api/context/seasonal-spectral-delta')),
        'Fallback must query /api/context/seasonal-spectral-delta',
      );

      const fireCard = env.container.querySelector('[data-testid="spatial-card-fire-station"]');
      const spectralCard = env.container.querySelector('[data-testid="spatial-card-spectral-delta"]');
      assert.match(fireCard?.textContent ?? '', /Sea Point Fire Station/);
      assert.match(fireCard?.textContent ?? '', /1\.25 km/);
      assert.match(spectralCard?.textContent ?? '', /Partial Coverage/i);
      assert.match(spectralCard?.textContent ?? '', /Recent NDVI 0\.44/);
    } finally {
      env.cleanup();
    }
  });

  it('shows explicit browser fallback notice when server endpoint fails and client fallback omits hooks', async () => {
    const env = setupDom();
    const originalAssemble = propertySpatialContextService.assemblePropertyDossier;
    try {
      globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;
      propertySpatialContextService.assemblePropertyDossier = async () =>
        makeBaseDossier({
          nearestFireStation: null,
          seasonalSpectralDelta: null,
        });

      const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard');

      await act(async () => {
        env.root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_FEATURE }));
      });
      await flushAsync();

      const fireCard = env.container.querySelector('[data-testid="spatial-card-fire-station"]');
      assert.ok(fireCard);
      assert.match(fireCard.textContent ?? '', /browser fallback mode/i);

      const deltaCard = env.container.querySelector('[data-testid="spatial-card-spectral-delta"]');
      assert.ok(deltaCard);
      assert.match(deltaCard.textContent ?? '', /browser fallback mode/i);
    } finally {
      propertySpatialContextService.assemblePropertyDossier = originalAssemble;
      env.cleanup();
    }
  });
});
