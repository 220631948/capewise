/**
 * ============================================================
 * FILE: src/components/map/__tests__/MapLegend.unit.test.ts
 * PURPOSE:
 *   Stage 3 legend test (design doc §9.2): proves the legend hides rows for
 *   layers that are not active. The reflects-symbology half is already pinned
 *   by symbologyExpressions.test.ts ("legend descriptors come from the same
 *   breaks the renderer uses") — this file pins the other former mismatch.
 *
 * HARNESS: jsdom + createRoot + act (the legend's open state is persisted in
 *   localStorage, which SSR does not provide), mirrored from
 *   src/pages/__tests__/RatesCalculatorPage.unit.test.ts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MapLegend } from '../MapLegend';
import { getLayer } from '@/registry/mapLayerRegistry';

async function withLegendDom(
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void> | void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  // Open state is persisted; start expanded so rows render.
  dom.window.localStorage.setItem('capewise_map_legend_open', 'true');

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('MapLegend (Stage 3, design doc §9.2)', () => {
  it('renders a row for an active layer', async () => {
    await withLegendDom(async ({ container, mount }) => {
      await mount(React.createElement(MapLegend, { activeLayers: ['odp_parks'] }));
      const name = getLayer('odp_parks')?.name ?? 'odp_parks';
      assert.ok(
        (container.textContent || '').includes(name),
        `legend must name the active layer (${name})`
      );
    });
  });

  it('hides rows for layers that are not active', async () => {
    await withLegendDom(async ({ container, mount }) => {
      await mount(React.createElement(MapLegend, { activeLayers: [] }));
      const name = getLayer('odp_parks')?.name ?? 'odp_parks';
      assert.ok(
        !(container.textContent || '').includes(name),
        'a layer that is not active must produce no legend row'
      );
    });
  });
});
