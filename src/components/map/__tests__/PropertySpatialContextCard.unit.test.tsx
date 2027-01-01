/**
 * ============================================================
 * FILE: src/components/map/__tests__/PropertySpatialContextCard.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit tests verifying that PropertySpatialContextCard renders
 *   dedicated Nearest Fire Station and Seasonal Spectral Delta cards
 *   when POST /api/context/property-dossier supplies server enrichments,
 *   preserves single-period NDVI readings on partial unavailability,
 *   and displays explicit unavailable and browser-fallback notices when absent.
 *
 * RESPONSIBILITIES:
 *   - Verify fire-station name and distance render when available.
 *   - Verify signed NDVI, NDWI, and NBR deltas render when measured.
 *   - Verify explicit unavailable states and preserved single-period NDVI readings.
 *   - Verify explicit unavailable and browser-fallback notices when absent.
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
 *   - 2026-12-31: Unified server-enrichment, single-period unavailable, and browser-fallback tests.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  propertySpatialContextService,
  type PropertySpatialDossier,
} from '../../../services/PropertySpatialContextService.ts';
import type { ErfRecord } from '../../../types/spatial.ts';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let dom: JSDOM;
let container: HTMLDivElement;
let root: Root;
const originalFetch = globalThis.fetch;
const originalAssemble = propertySpatialContextService.assemblePropertyDossier;

function installDom(): void {
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/app/map',
  });
  globalThis.window = dom.window as unknown as Window & typeof globalThis;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.Element = dom.window.Element;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.SVGElement = dom.window.SVGElement;
  container = dom.window.document.getElementById('root') as HTMLDivElement;
  root = createRoot(container);
}

function teardownDom(): void {
  if (root) {
    act(() => {
      root.unmount();
    });
  }
  globalThis.fetch = originalFetch;
  propertySpatialContextService.assemblePropertyDossier = originalAssemble;
  dom?.window.close();
}

function makeBaseDossier(
  overrides: Partial<PropertySpatialDossier['environmentalContext']> = {}
): PropertySpatialDossier {
  return {
    propertyIdentity: {
      erfNumber: '1042',
      suburb: 'CLAREMONT',
      address: '12 Main Rd, Claremont',
      coordinates: [18.465, -33.98],
      assembledAt: '2026-12-30T00:00:00.000Z',
    },
    statutoryPlanning: {
      zoningCode: 'GB1',
      zoningDescription: 'General Business 1',
      municipalValuationZar: 4500000,
      estimatedMonthlyRatesZar: 3200,
      applicableRebateZar: 0,
      statutoryRatesBand: 'Commercial',
    },
    environmentalContext: {
      weather: null,
      fireRisk: null,
      seismicRisk: null,
      earthObservation: null,
      floodVulnerabilityIndex: 'LOW',
      ...overrides,
    },
    transportAccessibility: null,
    compositeIntelligence: {
      compositeScore: 82,
      primaryOpportunities: [],
      primaryRiskFlags: [],
    },
    provenanceTrail: [],
  };
}

const SAMPLE_ERF: ErfRecord = {
  id: 'erf-1042',
  erfNumber: '1042',
  suburb: 'CLAREMONT',
  address: '12 Main Rd, Claremont',
  zoning: 'GB1',
  center: { lng: 18.465, lat: -33.98 },
} as ErfRecord;

describe('PropertySpatialContextCard fire station & seasonal spectral delta cards', () => {
  beforeEach(() => {
    installDom();
  });

  afterEach(() => {
    teardownDom();
  });

  it('renders nearest fire station distance and seasonal NDVI/NDWI/NBR deltas when server dossier returns them', async () => {
    const dossier = makeBaseDossier({
      nearestFireStation: {
        status: 'available',
        name: 'Wynberg Fire Station',
        distanceMeters: 1450,
        coordinates: [18.469, -34.001],
        source: 'City of Cape Town Open Data Portal',
        dataset: 'ODP_SPLIT_5/7 (Fire Stations)',
        retrievedAt: '2026-12-30T00:00:00.000Z',
        unavailableReason: null,
      },
      seasonalSpectralDelta: {
        status: 'measured',
        recentNdvi: 0.412,
        recentNdwi: -0.105,
        recentNbr: 0.281,
        recentSceneDate: '2026-12-15',
        priorNdvi: 0.35,
        priorNdwi: -0.055,
        priorNbr: 0.301,
        priorSceneDate: '2026-06-15',
        ndviDelta: 0.062,
        ndwiDelta: -0.05,
        nbrDelta: -0.02,
        attribution: 'Copernicus Sentinel-2 L2A (Element84 Earth Search STAC)',
        unavailableReason: null,
      },
    });

    globalThis.fetch = (async () =>
      new Response(JSON.stringify(dossier), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard.tsx');

    await act(async () => {
      root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_ERF }));
    });
    // Flush async dossier effect
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const fireCard = container.querySelector('[data-testid="spatial-card-fire-station"]');
    assert.ok(fireCard, 'fire station card must render');
    assert.match(fireCard.textContent ?? '', /Wynberg Fire Station/);
    assert.match(fireCard.textContent ?? '', /1\.45 km/);

    const deltaCard = container.querySelector('[data-testid="spatial-card-spectral-delta"]');
    assert.ok(deltaCard, 'spectral delta card must render');
    assert.match(deltaCard.textContent ?? '', /Measured/);
    assert.match(deltaCard.textContent ?? '', /\+0\.062/);
    assert.match(deltaCard.textContent ?? '', /-0\.050/);
    assert.match(deltaCard.textContent ?? '', /-0\.020/);
  });

  it('renders explicit unavailable state and preserves single-period NDVI when seasonal delta is unavailable', async () => {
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

    const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard.tsx');

    await act(async () => {
      root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_ERF }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const fireCard = container.querySelector('[data-testid="spatial-card-fire-station"]');
    assert.ok(fireCard);
    assert.match(fireCard.textContent ?? '', /Unavailable/);
    assert.match(fireCard.textContent ?? '', /timeout/);

    const deltaCard = container.querySelector('[data-testid="spatial-card-spectral-delta"]');
    assert.ok(deltaCard);
    assert.match(deltaCard.textContent ?? '', /Unavailable/);
    assert.match(
      deltaCard.textContent ?? '',
      /180-day prior Sentinel-2 window unavailable for seasonal delta comparison\./
    );
    assert.match(deltaCard.textContent ?? '', /Recent NDVI: 0\.42/);
  });

  it('renders explicit unavailable messages when server enrichments are absent', async () => {
    const dossier = makeBaseDossier({
      nearestFireStation: null,
      seasonalSpectralDelta: null,
    });

    globalThis.fetch = (async () =>
      new Response(JSON.stringify(dossier), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard.tsx');

    await act(async () => {
      root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_ERF }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const fireCard = container.querySelector('[data-testid="spatial-card-fire-station"]');
    assert.ok(fireCard);
    assert.match(fireCard.textContent ?? '', /Nearest fire station unavailable/i);

    const deltaCard = container.querySelector('[data-testid="spatial-card-spectral-delta"]');
    assert.ok(deltaCard);
    assert.match(deltaCard.textContent ?? '', /Seasonal spectral delta unavailable/i);
  });

  it('shows explicit browser fallback notice when server endpoint fails and client fallback omits hooks', async () => {
    globalThis.fetch = (async () => new Response('Service Unavailable', { status: 503 })) as typeof fetch;
    propertySpatialContextService.assemblePropertyDossier = async () =>
      makeBaseDossier({
        nearestFireStation: null,
        seasonalSpectralDelta: null,
      });

    const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard.tsx');

    await act(async () => {
      root.render(React.createElement(PropertySpatialContextCard, { feature: SAMPLE_ERF }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const fireCard = container.querySelector('[data-testid="spatial-card-fire-station"]');
    assert.ok(fireCard);
    assert.match(fireCard.textContent ?? '', /browser fallback mode/i);

    const deltaCard = container.querySelector('[data-testid="spatial-card-spectral-delta"]');
    assert.ok(deltaCard);
    assert.match(deltaCard.textContent ?? '', /browser fallback mode/i);
  });
});
