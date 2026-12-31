/**
 * ============================================================
 * FILE: src/components/map/__tests__/PropertySpatialContextCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying PropertySpatialContextCard renders nearest fire
 *   station proximity and three-state ('measured' | 'partial' | 'unavailable')
 *   seasonal spectral delta indicators on both primary (/api/context/property-dossier)
 *   and client fallback (/api/context/nearest-fire-station +
 *   /api/context/seasonal-spectral-delta) paths.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type { PropertySpatialDossier } from '@/services/PropertySpatialContextService';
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
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    SVGElement: g.SVGElement,
    EventTarget: g.EventTarget,
    CustomEvent: g.CustomEvent,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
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
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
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
        ndwiDelta: 0.04,
        nbrDelta: 0.10,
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

  it('renders nearest fire station proximity and measured seasonal spectral delta on primary dossier load', async () => {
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

      const fireCard = env.container.querySelector('[data-testid="nearest-fire-station-card"]');
      const spectralCard = env.container.querySelector('[data-testid="seasonal-spectral-delta-card"]');
      assert.ok(fireCard, 'Nearest fire station card must render');
      assert.ok(spectralCard, 'Seasonal spectral delta card must render');
      assert.match(fireCard.textContent ?? '', /Roeland Street Fire Station/);
      assert.match(fireCard.textContent ?? '', /420 m/);
      assert.match(fireCard.textContent ?? '', /Available/i);
      assert.match(spectralCard.textContent ?? '', /Measured/i);
      assert.match(spectralCard.textContent ?? '', /ΔNDVI \+0\.120/);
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

      const partialCard = env.container.querySelector('[data-testid="seasonal-spectral-delta-card"]');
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

      const unavailCard = env.container.querySelector('[data-testid="seasonal-spectral-delta-card"]');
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
          env.container.querySelector('[data-testid="nearest-fire-station-card"]')?.textContent ?? '';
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

      const fireCard = env.container.querySelector('[data-testid="nearest-fire-station-card"]');
      const spectralCard = env.container.querySelector('[data-testid="seasonal-spectral-delta-card"]');
      assert.match(fireCard?.textContent ?? '', /Sea Point Fire Station/);
      assert.match(fireCard?.textContent ?? '', /1\.25 km/);
      assert.match(spectralCard?.textContent ?? '', /Partial Coverage/i);
      assert.match(spectralCard?.textContent ?? '', /Recent NDVI 0\.44/);
    } finally {
      env.cleanup();
    }
  });
});
