/**
 * ============================================================
 * FILE: src/components/env/__tests__/EnvPanels.unit.test.tsx
 * PURPOSE:
 *   Component unit tests for AirQualityPanel and SolarPotentialPanel.
 *   Verifies measured OpenAQ v3 station rendering in AirQualityPanel,
 *   primitive coordinate deduplication in SolarPotentialPanel, and
 *   Google Solar yearlyEnergyDcKwh annual generation computation.
 *
 * RESPONSIBILITIES:
 *   - Assert AirQualityPanel renders data.measured station name, distance,
 *     timestamp, readings, and `measured` badge when present
 *   - Assert SolarPotentialPanel does not re-fetch when parent passes a new
 *     { lat, lng } object reference with identical coordinates
 *   - Assert SolarPotentialPanel displays yearlyEnergyDcKwh from
 *     solarPotential.solarPanelConfigs instead of the 1500 kWh/m² heuristic
 *
 * ARCHITECTURE ROLE:
 *   Offline jsdom React 19 unit suite executed by tsx --test.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AirQualityPanel } from '../AirQualityPanel';
import { SolarPotentialPanel, deriveSolarMetrics } from '../SolarPotentialPanel';

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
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

describe('AirQualityPanel', () => {
  it('renders data.measured station name, distance, timestamp, readings, and measured badge', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    const origFetch = globalThis.fetch;

    globalThis.fetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'available',
        current: {
          timestamp: '2026-12-28T10:00',
          usAqi: 42,
          pm25: 9.1,
          pm10: 18.4,
          no2: 12.0,
          o3: 54.0,
          so2: 2.1,
          co: 180,
          dominantPollutant: 'pm2_5',
          attribution: 'Open-Meteo air-quality (modelled, CAMS).',
        },
        measured: {
          stationId: 9001,
          stationName: 'Foreshore Reference Station',
          distanceKm: 1.45,
          measuredAt: '2026-12-28T09:45:00.000Z',
          parameters: { pm25: 11.8, no2: 16.2 },
          units: { pm25: 'µg/m³', no2: 'µg/m³' },
          unit: 'µg/m³',
          attribution: 'OpenAQ measured station',
          role: 'measured',
        },
      }),
    })) as unknown as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(AirQualityPanel, {
            center: { lat: -33.9249, lng: 18.4241 },
            debounceMs: 0,
          }),
        );
      });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      const text = env.container.textContent ?? '';
      assert.ok(text.includes('measured'), 'must render measured badge');
      assert.ok(text.includes('Foreshore Reference Station'), 'must render measured station name');
      assert.ok(text.includes('1.45 km'), 'must render measured station distance');
      assert.ok(text.includes('2026-12-28T09:45:00.000Z'), 'must render measured timestamp');
      assert.ok(text.includes('11.8'), 'must render measured PM2.5 value');
      assert.ok(text.includes('16.2'), 'must render measured NO2 value');
      assert.ok(text.includes('42'), 'must also keep modelled US AQI visible');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = origFetch;
      env.cleanup();
    }
  });
});

describe('SolarPotentialPanel', () => {
  it('deriveSolarMetrics uses yearlyEnergyDcKwh from solarPanelConfigs rather than roofArea heuristic', () => {
    const metrics = deriveSolarMetrics({
      maxArrayPanelsCount: 20,
      maxArrayAreaMeters2: 100, // old heuristic would have produced (100 * 0.2 * 1500) / 1000 = 30.0 MWh
      panelCapacityWatts: 400,
      solarPanelConfigs: [
        { panelsCount: 10, yearlyEnergyDcKwh: 6400 },
        { panelsCount: 20, yearlyEnergyDcKwh: 12850 },
      ],
    });
    assert.equal(metrics.panelsCount, 20);
    assert.equal(metrics.kw, 8);
    assert.equal(metrics.yearlyEnergyDcKwh, 12850);
    assert.equal(metrics.mwhPerYear, 12.85);

    const noConfigs = deriveSolarMetrics({
      maxArrayPanelsCount: 20,
      maxArrayAreaMeters2: 100,
    });
    assert.equal(noConfigs.mwhPerYear, null, 'must never fall back to hardcoded 1500 kWh/m² heuristic');
  });

  it('does not re-fetch on identical coordinates with a new object reference and renders yearlyEnergyDcKwh', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    const origFetch = globalThis.fetch;

    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          solarPotential: {
            maxArrayPanelsCount: 24,
            maxArrayAreaMeters2: 120,
            panelCapacityWatts: 400,
            solarPanelConfigs: [
              { panelsCount: 12, yearlyEnergyDcKwh: 7800 },
              { panelsCount: 24, yearlyEnergyDcKwh: 15400 },
            ],
          },
        }),
      };
    }) as unknown as typeof fetch;

    try {
      await act(async () => {
        root.render(React.createElement(SolarPotentialPanel, { center: { lat: -33.9249, lng: 18.4241 } }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.equal(fetchCount, 1, 'initial render must fetch once');
      const text = env.container.textContent ?? '';
      assert.ok(text.includes('15.4 MWh'), `expected 15.4 MWh from yearlyEnergyDcKwh=15400, got: ${text}`);
      assert.ok(text.includes('9.6 kW'), `expected 9.6 kW from 24 * 400W, got: ${text}`);

      // Re-render with a fresh object reference carrying identical coordinates
      await act(async () => {
        root.render(React.createElement(SolarPotentialPanel, { center: { lat: -33.9249, lng: 18.4241 } }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      assert.equal(fetchCount, 1, 're-rendering with identical lat/lng must NOT trigger a second fetch');

      // Re-render with changed coordinates DOES trigger a fetch
      await act(async () => {
        root.render(React.createElement(SolarPotentialPanel, { center: { lat: -33.9300, lng: 18.4300 } }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      assert.equal(fetchCount, 2, 'changing primitive coordinates must trigger a new fetch');
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = origFetch;
      env.cleanup();
    }
  });
});
