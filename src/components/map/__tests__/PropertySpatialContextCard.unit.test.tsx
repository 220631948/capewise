/**
 * ============================================================
 * FILE: src/components/map/__tests__/PropertySpatialContextCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests for PropertySpatialContextCard rendering of municipal
 *   nearestFireStation proximity and 180-day seasonalSpectralDelta badges,
 *   as well as explicit unavailable and browser-fallback states.
 *
 * ARCHITECTURE ROLE:
 *   Automated React component unit test discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { PropertySpatialContextCard } from '../PropertySpatialContextCard';
import {
  propertySpatialContextService,
  type PropertySpatialDossier,
} from '@/services/PropertySpatialContextService';
import type { ErfRecord } from '@/types/spatial';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ASSEMBLE = propertySpatialContextService.assemblePropertyDossier;

function makeMockDossier(
  overrides: Partial<PropertySpatialDossier['environmentalContext']> = {},
): PropertySpatialDossier {
  return {
    propertyIdentity: {
      erfNumber: '1029',
      suburb: 'Cape Town CBD',
      address: '12 Hertzog Boulevard',
      coordinates: [18.4241, -33.9249],
      assembledAt: '2026-12-31T00:00:00Z',
    },
    statutoryPlanning: {
      zoningCode: 'GB7',
      zoningDescription: 'General Business 7',
      municipalValuationZar: 3500000,
      estimatedMonthlyRatesZar: 2100,
      applicableRebateZar: 0,
      statutoryRatesBand: 'Commercial',
    },
    environmentalContext: {
      weather: null,
      fireRisk: null,
      seismicRisk: null,
      earthObservation: null,
      nearestFireStation: {
        status: 'available',
        name: 'Roeland Street Fire Station',
        distanceMeters: 480,
        coordinates: [18.428, -33.922],
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: '2026-12-31T00:00:00Z',
        unavailableReason: null,
      },
      seasonalSpectralDelta: {
        status: 'measured',
        recentNdvi: 0.44,
        recentNdwi: 0.12,
        recentNbr: 0.32,
        recentSceneDate: '2026-12-15T08:30:00Z',
        priorNdvi: 0.36,
        priorNdwi: 0.09,
        priorNbr: 0.27,
        priorSceneDate: '2026-06-18T08:30:00Z',
        ndviDelta: 0.08,
        ndwiDelta: 0.03,
        nbrDelta: 0.05,
        attribution: 'Copernicus Sentinel-2 L2A (ESA) via Element84 STAC COG sampling',
        unavailableReason: null,
      },
      floodVulnerabilityIndex: 'LOW',
      ...overrides,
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

const SAMPLE_FEATURE: ErfRecord = {
  id: 'erf-1029',
  erfNumber: '1029',
  address: '12 Hertzog Boulevard',
  suburb: 'Cape Town CBD',
  zoning: 'GB7',
  lastValuation: 3500000,
  center: { lng: 18.4241, lat: -33.9249 },
} as unknown as ErfRecord;

async function withDom(fn: (container: HTMLElement) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevHTMLElement = g.HTMLElement;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  g.HTMLElement = dom.window.HTMLElement;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(container);
  } finally {
    g.window = prevWindow;
    g.document = prevDocument;
    if (prevNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc);
    }
    g.HTMLElement = prevHTMLElement;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  propertySpatialContextService.assemblePropertyDossier = ORIGINAL_ASSEMBLE;
});

describe('PropertySpatialContextCard — fire station & seasonal spectral delta rendering', () => {
  it('renders nearestFireStation proximity and 180-day seasonalSpectralDelta badges when present', async () => {
    const mockDossier = makeMockDossier();
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(mockDossier), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await withDom(async (container) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_FEATURE }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      const fireCard = container.querySelector('[data-testid="nearest-fire-station-card"]');
      const spectralCard = container.querySelector('[data-testid="seasonal-spectral-delta-card"]');
      assert.ok(fireCard, 'nearest-fire-station-card should be rendered');
      assert.ok(spectralCard, 'seasonal-spectral-delta-card should be rendered');
      assert.ok(fireCard.textContent?.includes('Roeland Street Fire Station'));
      assert.ok(fireCard.textContent?.includes('480 m'));
      assert.ok(spectralCard.textContent?.includes('Measured'));
      assert.ok(spectralCard.textContent?.includes('NDVI +0.08'));
      assert.ok(spectralCard.textContent?.includes('NDWI +0.03'));
      assert.ok(spectralCard.textContent?.includes('NBR +0.05'));

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('renders explicit unavailable state and preserves single-period NDVI when seasonal delta is unavailable', async () => {
    const mockDossier = makeMockDossier({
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
      new Response(JSON.stringify(mockDossier), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    await withDom(async (container) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_FEATURE }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      const fireCard = container.querySelector('[data-testid="nearest-fire-station-card"]');
      const spectralCard = container.querySelector('[data-testid="seasonal-spectral-delta-card"]');
      assert.ok(fireCard?.textContent?.includes('Unavailable'));
      assert.ok(fireCard?.textContent?.includes('timeout'));
      assert.ok(spectralCard?.textContent?.includes('Unavailable'));
      assert.ok(
        spectralCard?.textContent?.includes(
          '180-day prior Sentinel-2 window unavailable for seasonal delta comparison.',
        ),
      );
      assert.ok(spectralCard?.textContent?.includes('Recent NDVI: 0.42'));

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('shows explicit browser fallback notice when server endpoint fails and client fallback omits hooks', async () => {
    globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;
    propertySpatialContextService.assemblePropertyDossier = async () =>
      makeMockDossier({
        nearestFireStation: null,
        seasonalSpectralDelta: null,
      });

    await withDom(async (container) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_FEATURE }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      const fireCard = container.querySelector('[data-testid="nearest-fire-station-card"]');
      const spectralCard = container.querySelector('[data-testid="seasonal-spectral-delta-card"]');
      assert.ok(fireCard?.textContent?.includes('browser fallback mode'));
      assert.ok(spectralCard?.textContent?.includes('browser fallback mode'));

      await act(async () => {
        root.unmount();
      });
    });
  });
});
