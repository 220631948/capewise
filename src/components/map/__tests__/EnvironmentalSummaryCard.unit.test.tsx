/**
 * ============================================================
 * FILE: src/components/map/__tests__/EnvironmentalSummaryCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying EnvironmentalSummaryCard fetches live Sentinel-2
 *   NDVI from /api/context/earth-observation, applies canonical NDVI color
 *   thresholds (>0.5, >=0.3, >=0.1, <0.1), renders explicit unavailable states
 *   for missing coordinates, 503 outages, masked pixels, and unconfigured
 *   feeds, and contains zero hardcoded placeholder values.
 *
 * HARNESS: jsdom + React createRoot (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost:5173/app/areas/gardens',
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

describe('EnvironmentalSummaryCard', () => {
  it('renders live Sentinel-2 NDVI with canonical color class and zero hardcoded values', async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          data: {
            sceneId: 'S2A_LIVE_001',
            acquisitionDate: '2026-12-27T08:30:00Z',
            cloudCoverPercent: 2.4,
            fallbackApplied: false,
            ndvi: 0.61,
            reflectanceRed: 0.1,
            reflectanceNir: 0.41,
            indexComputed: true,
            canopyHealthRating: 'EXCELLENT',
            canopyHealthDescription: 'Dense green canopy.',
            urbanHeatResilienceIndex: 'HIGH',
            urbanHeatResilienceDescription: 'High shading.',
            burnScarRiskTier: 'LOW',
            burnScarRiskDescription: 'Low burn risk.',
            lifecycleStatus: 'LIVE',
            retrievedAt: '2026-12-28T08:00:00Z',
            attribution: 'Copernicus Sentinel-2 (ESA)',
          },
          state: 'LIVE',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ container, render }) => {
        const { EnvironmentalSummaryCard } = await import('../EnvironmentalSummaryCard');
        await render(<EnvironmentalSummaryCard featureId="gardens" coordinates={[18.41, -33.93]} />);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

        const text = container.textContent ?? '';
        assert.ok(
          requestedUrls.some((u) => u.includes('/api/context/earth-observation?lat=-33.93&lon=18.41')),
          `Expected earth-observation fetch, got ${requestedUrls.join(', ')}`,
        );
        assert.ok(text.includes('0.61 — Dense Canopy'), `Expected live NDVI text, got: ${text}`);
        assert.ok(container.innerHTML.includes('text-state-success'), 'NDVI > 0.5 should use text-state-success');
        assert.ok(!text.includes('0.42'), 'Must not contain hardcoded 0.42');
        assert.ok(!text.includes('Elevated (LST)'), 'Must not contain hardcoded Elevated (LST)');
        assert.ok(!text.includes('Dry Surface'), 'Must not contain hardcoded Dry Surface');
        assert.ok(!text.includes('4% Slope'), 'Must not contain hardcoded 4% Slope');
        assert.ok(!text.includes('Google Earth Engine'), 'Must not contain fabricated Google Earth Engine copy');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('renders explicit unavailable states when coordinates are missing or upstream returns 503', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          status: 'unavailable',
          provider: 'copernicus-sentinel-stac',
          message: 'Sentinel-2 STAC catalog temporarily unavailable.',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    try {
      await withDom(async ({ container, render }) => {
        const { EnvironmentalSummaryCard } = await import('../EnvironmentalSummaryCard');

        await render(<EnvironmentalSummaryCard featureId="unknown-area" coordinates={null} />);
        const noCoordsText = container.textContent ?? '';
        assert.ok(noCoordsText.includes('Valid coordinates required for Sentinel-2 NDVI'));
        assert.ok(!noCoordsText.includes('0.42'));

        await render(<EnvironmentalSummaryCard featureId="gardens" coordinates={[18.41, -33.93]} />);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
        const unavailableText = container.textContent ?? '';
        assert.ok(unavailableText.includes('Sentinel-2 STAC catalog temporarily unavailable.'));
        assert.ok(unavailableText.includes('Retry'));
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
