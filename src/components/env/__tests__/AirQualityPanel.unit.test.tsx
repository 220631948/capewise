/**
 * ============================================================
 * FILE: src/components/env/__tests__/AirQualityPanel.unit.test.tsx
 * PURPOSE:
 *   Behavioral unit tests for AirQualityPanel verifying immediate fetch
 *   execution (no 2000ms delay), AbortController cancellation on coordinate
 *   change, OpenAQ measured station rendering (with and without modelled
 *   Open-Meteo data), dynamic provenance badge display, and explicit
 *   unavailable card rendering.
 *
 * RESPONSIBILITIES:
 *   - Verify fetch begins immediately upon coordinate selection
 *   - Verify stale in-flight fetches are aborted when center changes
 *   - Verify measured station card (name, distance, timestamp, pollutants)
 *     and Tier-1 · measured badge render alongside modelled data
 *   - Verify measured-only partial outage renders station data + modelled
 *     unavailable notice instead of returning null
 *   - Verify explicit unavailable card renders when both sources are absent
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../AirQualityPanel
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to verify immediate abortable fetch and measured station UI.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { AirQualityPanel } from '../AirQualityPanel';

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
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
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

test('AirQualityPanel fetches immediately on coordinate selection and aborts stale fetch on coordinate change', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  const calls: Array<{ url: string; signal?: AbortSignal | null }> = [];
  let resolveFirst: ((res: Response) => void) | null = null;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, signal: init?.signal });
    if (calls.length === 1) {
      return await new Promise<Response>((resolve, reject) => {
        resolveFirst = resolve;
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }
    return new Response(
      JSON.stringify({
        status: 'available',
        current: {
          timestamp: '2026-12-29T08:00',
          usAqi: 28,
          pm25: 5.4,
          pm10: 9.1,
          no2: 4.2,
          o3: 48.0,
          so2: 1.0,
          co: 190,
          dominantPollutant: 'carbon_monoxide',
          attribution: 'Open-Meteo air-quality (modelled, CAMS).',
        },
        measured: null,
        evidenceBadge: { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    // First mount: fetch must fire immediately without waiting 2000ms
    await act(async () => {
      root.render(React.createElement(AirQualityPanel, { center: { lat: -33.92, lng: 18.42 } }));
    });
    assert.equal(calls.length, 1, 'fetch must start immediately without a 2000ms setTimeout');
    assert.match(calls[0].url, /\/api\/context\/air-quality\?lat=-33\.92&lon=18\.42/);
    assert.ok(calls[0].signal, 'fetch must pass an AbortSignal');
    assert.equal(calls[0].signal?.aborted, false);

    // Change coordinates while first request is still in-flight
    await act(async () => {
      root.render(React.createElement(AirQualityPanel, { center: { lat: -33.95, lng: 18.46 } }));
    });
    assert.equal(calls[0].signal?.aborted, true, 'prior request must be aborted on coordinate change');
    assert.equal(calls.length, 2);
    assert.match(calls[1].url, /\/api\/context\/air-quality\?lat=-33\.95&lon=18\.46/);
    assert.ok(container.textContent?.includes('Tier-1 · open-data'));
    assert.ok(container.textContent?.includes('28'));

    // Silence unused variable warning
    assert.ok(resolveFirst !== null);
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('AirQualityPanel renders OpenAQ measured station alongside modelled data and reflects Tier-1 measured badge', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: 'available',
        current: {
          timestamp: '2026-12-29T08:00',
          usAqi: 41,
          pm25: 8.2,
          pm10: 12.1,
          no2: 5.0,
          o3: 60.4,
          so2: 1.1,
          co: 220,
          dominantPollutant: 'carbon_monoxide',
          attribution: 'Open-Meteo air-quality (modelled, CAMS).',
        },
        measured: {
          stationId: 'loc-1',
          stationName: 'Cape Town Foreshore Station',
          distanceKm: 1.45,
          measuredAt: '2026-12-29T07:30:00.000Z',
          parameters: { pm25: 11.3, no2: 14.0 },
          unit: 'µg/m³',
          attribution: 'OpenAQ measured station',
        },
        evidenceBadge: { tier: 1, label: 'measured', source: 'open-aq-measured' },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch;

  try {
    await act(async () => {
      root.render(React.createElement(AirQualityPanel, { center: { lat: -33.92, lng: 18.42 } }));
    });

    const text = container.textContent ?? '';
    assert.ok(text.includes('Tier-1 · measured'), 'must display provenance badge from data.evidenceBadge');
    assert.ok(text.includes('Cape Town Foreshore Station'), 'must render measured station name');
    assert.ok(text.includes('1.45 km away'), 'must render measured station distance');
    assert.ok(text.includes('2026-12-29T07:30:00.000Z'), 'must render measured timestamp');
    assert.ok(text.includes('11.3'), 'must render measured PM2.5 reading');
    assert.ok(text.includes('14'), 'must render measured NO2 reading');
    assert.ok(text.includes('41'), 'must still render modelled US AQI');
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('AirQualityPanel renders measured station data when current modelled data is null', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: 'available',
        current: null,
        measured: {
          stationId: 'loc-2',
          stationName: 'Goodwood AQ Station',
          distanceKm: 2.8,
          measuredAt: '2026-12-29T07:45:00.000Z',
          parameters: { pm25: 13.7, pm10: 21.5 },
          unit: 'µg/m³',
          attribution: 'OpenAQ measured station',
        },
        evidenceBadge: { tier: 1, label: 'measured', source: 'open-aq-measured' },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch;

  try {
    await act(async () => {
      root.render(React.createElement(AirQualityPanel, { center: { lat: -33.91, lng: 18.55 } }));
    });

    const text = container.textContent ?? '';
    assert.ok(text.includes('Tier-1 · measured'));
    assert.ok(text.includes('Goodwood AQ Station'));
    assert.ok(text.includes('2.8 km away'));
    assert.ok(text.includes('13.7'));
    assert.ok(text.includes('21.5'));
    assert.match(text, /modelled air-quality data is currently unavailable/i);
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('AirQualityPanel renders an explicit unavailable card instead of null when both sources are missing', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: 'available',
        current: null,
        measured: null,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch;

  try {
    await act(async () => {
      root.render(React.createElement(AirQualityPanel, { center: { lat: -33.92, lng: 18.42 } }));
    });

    const text = container.textContent ?? '';
    assert.ok(text.length > 0, 'must not render null when both current and measured are absent');
    assert.ok(text.includes('Tier-1 · unavailable'));
    assert.match(text, /unavailable/i);
    assert.match(text, /no values invented/i);
  } finally {
    globalThis.fetch = prevFetch;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
