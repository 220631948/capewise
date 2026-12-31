/**
 * ============================================================
 * FILE: src/components/map/__tests__/PropertySpatialContextCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying PropertySpatialContextCard renders exactly one
 *   Sentinel-2 Earth Observation card (duplicate card removed), applies the
 *   canonical NDVI color scale (>0.5, >=0.3, >=0.1, <0.1), and displays
 *   measured seasonalSpectralDelta when returned by /api/context/property-dossier.
 *
 * HARNESS: jsdom + React createRoot (node:test).
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { terminate } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { PropertySpatialDossier } from '@/services/PropertySpatialContextService';
import type { ErfRecord } from '@/types/spatial';

after(async () => {
  await terminate(db).catch(() => {});
});

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost:5173/app/map',
  });

  const keys = [
    'window',
    'document',
    'Event',
    'MouseEvent',
    'Node',
    'Element',
    'HTMLElement',
    'SVGElement',
    'Document',
    'getComputedStyle',
  ] as const;

  const prev = new Map<string, unknown>();
  for (const key of keys) {
    prev.set(key, (globalThis as Record<string, unknown>)[key]);
    (globalThis as Record<string, unknown>)[key] =
      key === 'window'
        ? dom.window
        : (dom.window as unknown as Record<string, unknown>)[key];
  }
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ container, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      (globalThis as Record<string, unknown>)[key] = prev.get(key);
    }
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function makeMockDossier(ndvi: number): PropertySpatialDossier {
  return {
    propertyIdentity: {
      erfNumber: '1029',
      suburb: 'Gardens',
      address: '10 Kloof St, Gardens',
      coordinates: [18.412, -33.931],
      assembledAt: '2026-12-29T08:00:00Z',
    },
    statutoryPlanning: {
      zoningCode: 'SR1',
      zoningDescription: 'Single Residential 1',
      municipalValuationZar: 3200000,
      estimatedMonthlyRatesZar: 1800,
      applicableRebateZar: 450000,
      statutoryRatesBand: 'RESIDENTIAL',
    },
    environmentalContext: {
      weather: null,
      fireRisk: null,
      seismicRisk: null,
      earthObservation: {
        parcelCoordinates: [18.412, -33.931],
        bbox: [18.41, -33.933, 18.414, -33.929],
        sceneId: 'S2A_SINGLE_CARD_001',
        acquisitionDate: '2026-12-27T08:30:00Z',
        cloudCoverPercent: 3.2,
        fallbackApplied: false,
        ndvi,
        reflectanceRed: 0.14,
        reflectanceNir: 0.36,
        indexComputed: true,
        canopyHealthRating: ndvi > 0.5 ? 'EXCELLENT' : ndvi >= 0.3 ? 'MODERATE' : ndvi >= 0.1 ? 'SPARSE' : 'DEGRADED',
        canopyHealthDescription: 'Measured Sentinel-2 canopy health.',
        urbanHeatResilienceIndex: 'MODERATE',
        urbanHeatResilienceDescription: 'Moderate evaporative cooling.',
        burnScarRiskTier: 'LOW',
        burnScarRiskDescription: 'Low burn scar risk.',
        lifecycleStatus: 'LIVE',
        retrievedAt: '2026-12-29T08:00:00Z',
        attribution: 'Copernicus Sentinel-2 (ESA)',
      },
      seasonalSpectralDelta: {
        status: 'measured',
        recentNdvi: ndvi,
        recentNdwi: -0.14,
        recentNbr: 0.31,
        recentSceneDate: '2026-12-27T08:30:00Z',
        priorNdvi: 0.35,
        priorNdwi: -0.18,
        priorNbr: 0.27,
        priorSceneDate: '2026-06-27T08:30:00Z',
        ndviDelta: Number((ndvi - 0.35).toFixed(4)),
        ndwiDelta: 0.04,
        nbrDelta: 0.04,
        attribution: 'Copernicus Sentinel-2 L2A (ESA)',
        unavailableReason: null,
      },
      floodVulnerabilityIndex: 'LOW',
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

describe('PropertySpatialContextCard', () => {
  it('renders exactly one Sentinel-2 card, applies canonical NDVI threshold colors, and displays seasonalSpectralDelta', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(makeMockDossier(0.44)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const feature = {
      id: 'erf-1029',
      erfNumber: '1029',
      address: '10 Kloof St, Gardens',
      suburb: 'Gardens',
      zoning: 'SR1',
      center: [18.412, -33.931],
    } as unknown as ErfRecord;

    try {
      await withDom(async ({ container, render }) => {
        const { PropertySpatialContextCard } = await import('../PropertySpatialContextCard');
        await render(<PropertySpatialContextCard feature={feature} />);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 25));
        });

        const text = container.textContent ?? '';
        const sentinelHeaderMatches = text.match(/Earth Observation \(Sentinel-2 STAC/g) ?? [];
        assert.strictEqual(
          sentinelHeaderMatches.length,
          1,
          `Expected exactly 1 Sentinel-2 card, found ${sentinelHeaderMatches.length}`,
        );

        assert.ok(text.includes('0.44'), 'Should render measured NDVI 0.44');
        assert.ok(text.includes('Seasonal Spectral Change (6 mo)'), 'Should render seasonalSpectralDelta section');
        assert.ok(text.includes('NDVI +0.09'), 'Should render seasonal NDVI delta');
        assert.ok(text.includes('NDWI Δ +0.04'), 'Should render seasonal NDWI delta');
        assert.ok(text.includes('NBR Δ +0.04'), 'Should render seasonal NBR delta');

        // 0.44 is in [0.3, 0.5] -> canonical MODERATE (bg-state-info), NOT >= 0.4 success from the removed duplicate card
        assert.ok(container.innerHTML.includes('bg-state-info'), 'NDVI 0.44 should use canonical bg-state-info bar');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
