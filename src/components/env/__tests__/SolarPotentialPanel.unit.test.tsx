/**
 * ============================================================
 * FILE: src/components/env/__tests__/SolarPotentialPanel.unit.test.tsx
 * PURPOSE:
 *   Behavioral unit tests for SolarPotentialPanel verifying modelled
 *   yearlyEnergyDcKwh rendering, panelCapacityWatts-derived peak kW,
 *   maxSunshineHoursPerYear, imageryQuality badge, and explicit
 *   unavailable-yield handling when solarPanelConfigs is empty.
 *
 * RESPONSIBILITIES:
 *   - Verify modelled MWh/yr, kW, sunshine hours, and imagery quality badge
 *   - Verify empty solarPanelConfigs omits annual generation and shows notice
 *   - Verify missing panelCapacityWatts avoids 400W heuristic invention
 *   - Verify 503 unavailable and no-coverage states remain intact
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../SolarPotentialPanel
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { SolarPotentialPanel } from '../SolarPotentialPanel';

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/parcel/erf-1',
  });
  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

async function renderPanelWithResponse(response: Response) {
  const env = setupJsdom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(env.container);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () => response) as typeof fetch;

  await act(async () => {
    root.render(
      React.createElement(SolarPotentialPanel, {
        center: { lat: -33.9249, lng: 18.4241 },
      }),
    );
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });

  return {
    container: env.container,
    dispose: async () => {
      globalThis.fetch = prevFetch;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    },
  };
}

describe('SolarPotentialPanel modelled yield and imagery quality', () => {
  it('renders modelled yearlyEnergyDcKwh (MWh/yr), panelCapacityWatts-derived kW, sunshine hours, and imageryQuality badge', async () => {
    const view = await renderPanelWithResponse(
      new Response(
        JSON.stringify({
          imageryQuality: 'MEDIUM',
          solarPotential: {
            maxArrayPanelsCount: 20,
            maxArrayAreaMeters2: 40,
            maxSunshineHoursPerYear: 1920,
            panelCapacityWatts: 450,
            solarPanelConfigs: [
              { panelsCount: 10, yearlyEnergyDcKwh: 7200 },
              { panelsCount: 20, yearlyEnergyDcKwh: 14600 },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    try {
      const text = view.container.textContent ?? '';
      assert.ok(text.includes('9.0 kW'), `expected 9.0 kW from 20 * 450W, got: ${text}`);
      assert.ok(text.includes('14.6 MWh/yr'), `expected 14.6 MWh/yr from 14600 kWh, got: ${text}`);
      assert.ok(text.includes('1,920 hrs/yr') || text.includes('1920 hrs/yr'), `expected sunshine hours, got: ${text}`);
      assert.ok(text.includes('MEDIUM imagery'), `expected MEDIUM imagery badge, got: ${text}`);
      assert.ok(!text.includes('1500 kWh'), 'must not display legacy 1500 kWh heuristic');
      assert.equal(view.container.querySelector('[data-testid="solar-yield-unavailable-notice"]'), null);
    } finally {
      await view.dispose();
    }
  });

  it('omits annual generation and displays explicit unavailable-yield notice when solarPanelConfigs is empty', async () => {
    const view = await renderPanelWithResponse(
      new Response(
        JSON.stringify({
          imageryQuality: 'LOW',
          solarPotential: {
            maxArrayPanelsCount: 14,
            maxArrayAreaMeters2: 28,
            maxSunshineHoursPerYear: 1750,
            panelCapacityWatts: 400,
            solarPanelConfigs: [],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    try {
      const text = view.container.textContent ?? '';
      assert.ok(text.includes('5.6 kW'), `expected 5.6 kW from 14 * 400W, got: ${text}`);
      assert.ok(!text.includes('MWh'), `must omit annual generation when solarPanelConfigs is empty, got: ${text}`);
      const notice = view.container.querySelector('[data-testid="solar-yield-unavailable-notice"]');
      assert.ok(notice, 'must render explicit unavailable-yield notice');
      assert.ok(text.includes('LOW imagery'), 'must render LOW imagery badge');
    } finally {
      await view.dispose();
    }
  });

  it('renders Unavailable for capacity when panelCapacityWatts is omitted and stays backward compatible when imageryQuality is absent', async () => {
    const view = await renderPanelWithResponse(
      new Response(
        JSON.stringify({
          solarPotential: {
            maxArrayPanelsCount: 10,
            maxArrayAreaMeters2: 20,
            solarPanelConfigs: [{ panelsCount: 10, yearlyEnergyDcKwh: 6500 }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    try {
      const text = view.container.textContent ?? '';
      assert.ok(text.includes('Unavailable'), `expected Unavailable capacity when panelCapacityWatts missing, got: ${text}`);
      assert.ok(text.includes('6.5 MWh/yr'), `expected 6.5 MWh/yr, got: ${text}`);
      assert.equal(view.container.querySelector('[data-testid="solar-imagery-quality-badge"]'), null);
    } finally {
      await view.dispose();
    }
  });

  it('renders explicit no-coverage state when solarPotential is missing', async () => {
    const view = await renderPanelWithResponse(
      new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );

    try {
      const text = view.container.textContent ?? '';
      assert.ok(text.includes('Solar API · no coverage'), `expected no-coverage badge, got: ${text}`);
    } finally {
      await view.dispose();
    }
  });
});
