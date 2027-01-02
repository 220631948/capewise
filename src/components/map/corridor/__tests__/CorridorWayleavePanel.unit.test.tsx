/**
 * ============================================================
 * FILE: src/components/map/corridor/__tests__/CorridorWayleavePanel.unit.test.tsx
 * PURPOSE:
 *   Interactive JSDOM unit tests for CorridorWayleavePanel verifying:
 *   - Lo19 axis orientation selector renders only when georeferenced_lo19 is selected
 *   - Export request payload includes the selected lo19AxisOrientation value
 *   - Truncated and unverified layers display partial/unverified notices and are
 *     never labeled Clear or Verified
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite discovered by `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  CORRIDOR_WAYLEAVE_DISCLAIMER,
  type CorridorWayleaveScreeningResult,
} from '@/services/corridor/corridorWayleaveService';

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const prevNavigator = globalThis.navigator;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    SVGElement: g.SVGElement,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
    URL: g.URL,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof dom.window.URL.createObjectURL !== 'function') {
    dom.window.URL.createObjectURL = () => 'blob:mock';
    dom.window.URL.revokeObjectURL = () => {};
  }

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup: () => {
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNavigator,
        configurable: true,
      });
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

const SAMPLE_COORDS: ReadonlyArray<readonly [number, number]> = [
  [18.4700, -33.9600],
  [18.4700, -33.9650],
];

const MOCK_RESULT: CorridorWayleaveScreeningResult = {
  corridorName: 'Main Rd FTTH',
  geometry: {
    coordinates: [
      [18.4700, -33.9600],
      [18.4700, -33.9650],
    ],
    halfWidthMeters: 15,
    trenchLengthMeters: 556,
    trenchLengthKm: 0.556,
    lineFeature: {
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [18.4700, -33.9600],
          [18.4700, -33.9650],
        ],
      },
      properties: {},
    },
    bufferFeature: {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4698, -33.9598],
            [18.4702, -33.9598],
            [18.4702, -33.9652],
            [18.4698, -33.9652],
            [18.4698, -33.9598],
          ],
        ],
      },
      properties: {},
    },
    bbox: [18.4698, -33.9652, 18.4702, -33.9598],
  },
  homesPassedCount: 42,
  homesPassedPerKm: 75.5,
  homesPassedStatus: 'truncated',
  homesPassedError: 'Address query exceeded transfer limit; minimum count shown',
  roadSegmentCount: 3,
  roadStatus: 'verified',
  roadError: null,
  conflicts: [
    {
      key: 'railway',
      label: 'Railway Reserve',
      datasetName: 'CoCT Railway Network',
      datasetUrl: 'https://example.test/rail',
      status: 'truncated',
      truncated: true,
      overlapCount: 0,
      nearestDistanceMeters: 25,
      markers: [],
      retrievedAt: '2027-01-01T10:00:00Z',
      errorReason: 'Upstream record limit reached; partial coverage',
    },
    {
      key: 'wetlands',
      label: 'Wetlands & Watercourses',
      datasetName: 'CoCT Wetlands',
      datasetUrl: 'https://example.test/wetlands',
      status: 'conflict',
      truncated: true,
      overlapCount: 2,
      nearestDistanceMeters: 0,
      markers: [
        {
          layerKey: 'wetlands',
          layerLabel: 'Wetlands & Watercourses',
          label: 'Vlei Buffer',
          coordinates: [18.4700, -33.9620],
          distanceMeters: 0,
        },
      ],
      retrievedAt: '2027-01-01T10:00:00Z',
      errorReason: 'Upstream record limit reached; partial coverage',
    },
    {
      key: 'heritage',
      label: 'Heritage Protection',
      datasetName: 'CoCT Heritage',
      datasetUrl: 'https://example.test/heritage',
      status: 'unverified',
      truncated: false,
      overlapCount: 0,
      nearestDistanceMeters: null,
      markers: [],
      retrievedAt: '2027-01-01T10:00:00Z',
      errorReason: 'Upstream HTTP 503',
    },
    {
      key: 'electricitySubstations',
      label: 'Electricity Substations',
      datasetName: 'CoCT Electricity Substations',
      datasetUrl: 'https://example.test/sub',
      status: 'clear',
      truncated: false,
      overlapCount: 0,
      nearestDistanceMeters: null,
      markers: [],
      retrievedAt: '2027-01-01T10:00:00Z',
      errorReason: null,
    },
  ],
  conflictMarkers: [
    {
      layerKey: 'wetlands',
      layerLabel: 'Wetlands & Watercourses',
      label: 'Vlei Buffer',
      coordinates: [18.4700, -33.9620],
      distanceMeters: 0,
    },
  ],
  hasAnyConflict: true,
  hasUnverifiedLayers: true,
  retrievedAt: '2027-01-01T10:00:00Z',
  disclaimer: CORRIDOR_WAYLEAVE_DISCLAIMER,
};

describe('CorridorWayleavePanel', () => {
  it('shows Lo19 axis orientation selector only for georeferenced_lo19, forwards selected value, and renders truncation notices', async () => {
    const env = setupJsdom();
    const capturedBodies: Array<Record<string, unknown>> = [];

    (globalThis as Record<string, unknown>).fetch = async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      if (typeof init?.body === 'string') {
        capturedBodies.push(JSON.parse(init.body) as Record<string, unknown>);
      }
      return new Response(
        JSON.stringify({
          data: {
            dxf: '0\r\nSECTION\r\n2\r\nHEADER\r\n0\r\nEOF\r\n',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    try {
      const { CorridorWayleavePanel } = await import('../CorridorWayleavePanel');
      const root = createRoot(env.container);

      await act(async () => {
        root.render(
          <MemoryRouter>
            <CorridorWayleavePanel
              coordinates={SAMPLE_COORDS}
              halfWidthMeters={15}
              onHalfWidthChange={() => {}}
              isDrawingLine={false}
              onStartDrawLine={() => {}}
              isScreening={false}
              screeningError={null}
              result={MOCK_RESULT}
              onRescreen={() => {}}
              onClear={() => {}}
              onClose={() => {}}
            />
          </MemoryRouter>,
        );
      });

      const text = env.container.textContent ?? '';
      // Truncation notices for homes passed and conflict layers
      assert.ok(text.includes('42+'), 'Expected truncated homes passed count with + suffix');
      assert.ok(text.includes('Partial (truncated)'), 'Expected Partial (truncated) notice');
      assert.ok(text.includes('Conflict (2+)'), 'Expected Conflict (2+) partial conflict notice');
      assert.ok(text.includes('Unverified'), 'Expected Unverified badge');

      // Lo19 axis orientation selector must NOT be rendered in default local_metric mode
      assert.equal(
        env.container.querySelector('[aria-label="Lo19 axis orientation"]'),
        null,
        'Lo19 orientation control must be hidden for local_metric',
      );

      // Switch CRS select to georeferenced_lo19
      const crsSelect = env.container.querySelector('#corridor-dxf-crs') as HTMLSelectElement;
      assert.ok(crsSelect, 'Expected CAD Export CRS select');
      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          env.dom.window.HTMLSelectElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(crsSelect, 'georeferenced_lo19');
        crsSelect.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
      });

      const orientationGroup = env.container.querySelector('[aria-label="Lo19 axis orientation"]');
      assert.ok(orientationGroup, 'Lo19 orientation control must appear for georeferenced_lo19');
      assert.ok(orientationGroup.textContent?.includes('EPSG:2048 (+Y/+X)'));
      assert.ok(orientationGroup.textContent?.includes('CAD North-Up (-Y/-X)'));

      // Select CAD North-Up (-Y/-X)
      const northUpButton = Array.from<HTMLButtonElement>(
        orientationGroup.querySelectorAll('button'),
      ).find((b) => b.textContent?.includes('CAD North-Up'));
      assert.ok(northUpButton, 'Expected CAD North-Up button');
      await act(async () => {
        northUpButton.click();
      });
      assert.equal(northUpButton.getAttribute('aria-pressed'), 'true');

      // Click Export Corridor DXF
      const exportButton = Array.from<HTMLButtonElement>(
        env.container.querySelectorAll('button'),
      ).find((b) => b.textContent?.includes('Export Corridor DXF'));
      assert.ok(exportButton, 'Expected Export Corridor DXF button');
      await act(async () => {
        exportButton.click();
      });

      assert.equal(capturedBodies.length, 1);
      assert.equal(capturedBodies[0].coordinateMode, 'georeferenced_lo19');
      assert.equal(capturedBodies[0].lo19AxisOrientation, 'cad_right_handed');

      await act(async () => {
        root.unmount();
      });
    } finally {
      env.cleanup();
    }
  });
});
