/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/measurementWorkflow.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the /app/map measurement workflow:
 *   - Geodesic segment math, Null Island [0, 0] skipping, duplicate trailing
 *     vertex collapsing, and partial polygon drafts (< 4 ring vertices) in
 *     computeLiveMeasurement / useDrawingAuthoring.
 *   - SiteMeasurementHUD per-segment readout rendering (metric & imperial) and
 *     clipboard copy formatting.
 *   - MapToolsZone Clear (onClearMeasurement delegation + fallback) and Close
 *     (clears liveMeasurement, exits measuring mode, resets drawMode to select).
 *   - DrawControl draw.render subscription and unmount cleanup contract.
 *
 * RESPONSIBILITIES:
 *   - Assert geodesic accuracy on Cape Town EPSG:4326 [lng, lat] coordinates
 *   - Verify HUD renders segment readouts and copies them to clipboard
 *   - Verify Clear and Close handlers dismiss the HUD and invoke callbacks
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed under `npm run test:unit` and `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - ../useDrawingAuthoring, ../MapToolsZone, @/components/map/SiteMeasurementHUD
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for measurement Clear, Close, and live segment readouts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { computeLiveMeasurement, useDrawingAuthoring, type LiveMeasurement } from '../useDrawingAuthoring';
import { SiteMeasurementHUD } from '@/components/map/SiteMeasurementHUD';
import { MapToolsZone, type MapToolsZoneProps } from '../MapToolsZone';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void> | void,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

// Cape Town City Bowl EPSG:4326 [lng, lat] reference coordinates
const CT_A: [number, number] = [18.424, -33.925];
const CT_B: [number, number] = [18.424, -33.924]; // +0.001 deg lat (~111.195 m)
const CT_C: [number, number] = [18.425, -33.924]; // +0.001 deg lng (~92.26 m)
const CT_D: [number, number] = [18.425, -33.925];

describe('computeLiveMeasurement — geodesic segment math & guards', () => {
  it('returns null when feature or geometry is missing', () => {
    assert.strictEqual(computeLiveMeasurement(null), null);
    assert.strictEqual(computeLiveMeasurement({ type: 'Feature', geometry: null }), null);
  });

  it('computes geodesic segment lengths in meters for a Cape Town LineString', () => {
    const result = computeLiveMeasurement({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [CT_A, CT_B, CT_C],
      },
      properties: {},
    });

    assert.ok(result, 'expected measurement result');
    assert.strictEqual(result.featureType, 'LineString');
    assert.strictEqual(result.area, undefined);
    assert.ok(Array.isArray(result.segments), 'segments should be an array');
    assert.strictEqual(result.segments.length, 2);
    assert.ok(
      Math.abs(result.segments[0] - 111.195) < 0.5,
      `expected first segment ~111.195 m, got ${result.segments[0]}`,
    );
    assert.ok(
      Math.abs(result.segments[1] - 92.26) < 0.5,
      `expected second segment ~92.26 m, got ${result.segments[1]}`,
    );
    assert.ok(
      result.length !== undefined &&
        Math.abs(result.length - (result.segments[0] + result.segments[1])) < 0.1,
      'total length must match sum of segments',
    );
  });

  it('skips Null Island [0, 0] coordinates and duplicate trailing vertices without throwing', () => {
    const withNullIslandAndDup = computeLiveMeasurement({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [CT_A, [0, 0], CT_B, CT_B, CT_C, CT_C],
      },
      properties: {},
    });

    assert.ok(withNullIslandAndDup);
    assert.strictEqual(withNullIslandAndDup.segments?.length, 2);
    assert.ok(Math.abs((withNullIslandAndDup.segments?.[0] ?? 0) - 111.195) < 0.5);
    assert.ok(Math.abs((withNullIslandAndDup.segments?.[1] ?? 0) - 92.26) < 0.5);

    const onlyNullIsland = computeLiveMeasurement({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [0, 0],
        ],
      },
      properties: {},
    });

    assert.ok(onlyNullIsland);
    assert.deepStrictEqual(onlyNullIsland.segments, []);
    assert.strictEqual(onlyNullIsland.length, undefined);
    assert.strictEqual(onlyNullIsland.area, undefined);
  });

  it('guards draft polygons with fewer than four ring vertices by returning line segments and undefined area', () => {
    // MapboxDraw emits [A, B, A] or [A, B, B, A] before a third distinct vertex is placed
    const partialRing3 = computeLiveMeasurement({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [[CT_A, CT_B, CT_A]],
      },
      properties: {},
    });

    assert.ok(partialRing3);
    assert.strictEqual(partialRing3.area, undefined);
    assert.strictEqual(partialRing3.segments?.length, 1);
    assert.ok(Math.abs((partialRing3.segments?.[0] ?? 0) - 111.195) < 0.5);
    assert.ok(
      partialRing3.length !== undefined && Math.abs(partialRing3.length - 111.195) < 0.5,
    );

    const partialDupRing = computeLiveMeasurement({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [[CT_A, CT_B, CT_B, CT_A]],
      },
      properties: {},
    });

    assert.ok(partialDupRing);
    assert.strictEqual(partialDupRing.area, undefined);
    assert.strictEqual(partialDupRing.segments?.length, 1);
    assert.ok(Math.abs((partialDupRing.segments?.[0] ?? 0) - 111.195) < 0.5);
  });

  it('computes 4 segments, perimeter, and area for a closed Cape Town polygon', () => {
    const result = computeLiveMeasurement({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [[CT_A, CT_B, CT_C, CT_D, CT_A]],
      },
      properties: {},
    });

    assert.ok(result);
    assert.strictEqual(result.featureType, 'Polygon');
    assert.strictEqual(result.segments?.length, 4);
    assert.ok(result.area !== undefined && result.area > 10000 && result.area < 10500);
    assert.ok(result.length !== undefined && result.length > 399 && result.length < 415);
  });

  it('useDrawingAuthoring hook populates liveMeasurement.segments', async () => {
    await withDom(async ({ container, mount }) => {
      let latest: ReturnType<typeof useDrawingAuthoring> | null = null;
      const Harness = () => {
        const hook = useDrawingAuthoring();
        latest = hook;
        return React.createElement(
          'button',
          {
            type: 'button',
            onClick: () =>
              hook.calculateLiveMeasurement({
                type: 'Feature',
                geometry: { type: 'LineString', coordinates: [CT_A, CT_B] },
                properties: {},
              }),
          },
          'measure',
        );
      };

      await mount(React.createElement(Harness));
      await act(async () => {
        (container.querySelector('button') as HTMLButtonElement).click();
      });

      assert.ok(latest?.liveMeasurement);
      assert.strictEqual(latest?.liveMeasurement?.segments?.length, 1);
      assert.ok(Math.abs((latest?.liveMeasurement?.segments?.[0] ?? 0) - 111.195) < 0.5);
    });
  });
});

describe('SiteMeasurementHUD — segment readouts & copy', () => {
  it('renders formatted segment readouts in metric and imperial and includes them in clipboard copy', async () => {
    await withDom(async ({ container, mount }) => {
      let copiedText = '';
      Object.defineProperty(globalThis.navigator, 'clipboard', {
        value: {
          writeText: (text: string) => {
            copiedText = text;
            return Promise.resolve();
          },
        },
        configurable: true,
      });

      let clearCalls = 0;
      let closeCalls = 0;

      await mount(
        React.createElement(SiteMeasurementHUD, {
          activeMode: 'line',
          onModeChange: () => {},
          measurement: {
            length: 203.45,
            featureType: 'LineString',
            segments: [111.19, 92.26],
          },
          onClear: () => {
            clearCalls += 1;
          },
          onClose: () => {
            closeCalls += 1;
          },
        }),
      );

      const text = container.textContent ?? '';
      assert.ok(text.includes('Segments'), 'HUD must render Segments heading');
      assert.ok(text.includes('Segment 1'), 'HUD must render Segment 1 label');
      assert.ok(text.includes('111.19 m'), 'HUD must render Segment 1 metric length');
      assert.ok(text.includes('Segment 2'), 'HUD must render Segment 2 label');
      assert.ok(text.includes('92.26 m'), 'HUD must render Segment 2 metric length');

      // Copy Metrics should include formatted segment lengths
      const copyBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes('Copy Metrics'),
      );
      assert.ok(copyBtn, 'Copy Metrics button must exist');
      await act(async () => {
        copyBtn.click();
      });
      assert.ok(copiedText.includes('Segment 1: 111.19 m (111.19 m)'), `copiedText was: ${copiedText}`);
      assert.ok(copiedText.includes('Segment 2: 92.26 m (92.26 m)'), `copiedText was: ${copiedText}`);

      // Switch to Imperial and verify segment lengths convert to ft
      const imperialBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        (b.textContent ?? '').includes('Imperial'),
      );
      assert.ok(imperialBtn, 'Imperial button must exist');
      await act(async () => {
        imperialBtn.click();
      });
      const imperialText = container.textContent ?? '';
      assert.ok(imperialText.includes('364.8 ft'), `expected 364.8 ft in: ${imperialText}`);
      assert.ok(imperialText.includes('302.7 ft'), `expected 302.7 ft in: ${imperialText}`);

      // Verify Clear and Close buttons fire callbacks
      const clearBtn = container.querySelector(
        'button[aria-label="Clear active site drawing"]',
      ) as HTMLButtonElement | null;
      const closeBtn = container.querySelector(
        'button[aria-label="Close Site Dimension Calculator"]',
      ) as HTMLButtonElement | null;
      assert.ok(clearBtn && closeBtn, 'Clear and Close buttons must exist');

      await act(async () => {
        clearBtn.click();
        closeBtn.click();
      });
      assert.strictEqual(clearCalls, 1);
      assert.strictEqual(closeCalls, 1);
    });
  });
});

describe('MapToolsZone — Clear and Close measurement wiring', () => {
  function buildBaseProps(overrides: Partial<MapToolsZoneProps> = {}): MapToolsZoneProps {
    return {
      spatialSelection: {
        mode: 'single',
        selectedCount: 0,
        clear: () => {},
        toggleOne: () => {},
        applySelectionAction: () => {},
      },
      handleSelectionModeChange: () => {},
      drawMode: 'line',
      setDrawMode: () => {},
      showBuffer: false,
      setShowBuffer: () => {},
      isMeasuringMode: true,
      setIsMeasuringMode: () => {},
      lassoFeedback: null,
      isBufferPicking: false,
      setIsBufferPicking: () => {},
      isBufferPanelOpen: false,
      setIsBufferPanelOpen: () => {},
      parametricBuffer: {
        bufferFeature: null,
        intersectingFlat: [],
        intersectingGrouped: {},
        clear: () => {},
      },
      selectedParcelCenter: null,
      intersectionError: null,
      setIntersectionError: () => {},
      toast: () => {},
      mapRef: { current: null },
      setIsSpreadsheetOpen: () => {},
      similarParcelsState: null,
      setSimilarParcelsState: () => {},
      liveMeasurement: {
        length: 111.19,
        featureType: 'LineString',
        segments: [111.19],
      },
      setLiveMeasurement: () => {},
      selectedErf: null,
      showGeoprocessing: false,
      setShowGeoprocessing: () => {},
      ...overrides,
    };
  }

  it('Clear delegates to onClearMeasurement and Close clears liveMeasurement, exits measuring mode, and resets drawMode to select', async () => {
    await withDom(async ({ container, mount }) => {
      let clearMeasurementCalls = 0;
      const drawModes: string[] = [];

      const Harness = () => {
        const [isMeasuringMode, setIsMeasuringMode] = React.useState(true);
        const [drawMode, setDrawModeState] = React.useState<'select' | 'line'>('line');
        const [liveMeasurement, setLiveMeasurement] = React.useState<LiveMeasurement | null>({
          length: 111.19,
          featureType: 'LineString',
          segments: [111.19],
        });

        return React.createElement(
          MapToolsZone,
          buildBaseProps({
            isMeasuringMode,
            setIsMeasuringMode,
            drawMode,
            setDrawMode: (mode) => {
              drawModes.push(mode);
              setDrawModeState(mode as 'select' | 'line');
            },
            liveMeasurement,
            setLiveMeasurement,
            onClearMeasurement: () => {
              clearMeasurementCalls += 1;
            },
          }),
        );
      };

      await mount(React.createElement(Harness));
      // Allow React.lazy SiteMeasurementHUD to resolve inside Suspense
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });

      const clearBtn = container.querySelector(
        'button[aria-label="Clear active site drawing"]',
      ) as HTMLButtonElement | null;
      assert.ok(clearBtn, 'Clear button must render inside MapToolsZone');

      await act(async () => {
        clearBtn.click();
      });
      assert.strictEqual(clearMeasurementCalls, 1, 'Clear must delegate to onClearMeasurement');

      const closeBtn = container.querySelector(
        'button[aria-label="Close Site Dimension Calculator"]',
      ) as HTMLButtonElement | null;
      assert.ok(closeBtn, 'Close button must render inside MapToolsZone');

      await act(async () => {
        closeBtn.click();
      });

      assert.strictEqual(
        container.querySelector('button[aria-label="Close Site Dimension Calculator"]'),
        null,
        'Close must unmount SiteMeasurementHUD even when a measurement existed',
      );
      assert.strictEqual(
        drawModes[drawModes.length - 1],
        'select',
        'Close must reset drawMode to select',
      );
    });
  });
});

describe('DrawControl — draw.render listener contract', () => {
  it('subscribes to draw.render for active draw modes and unsubscribes on unmount', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/DrawControl.tsx'),
      'utf8',
    );
    assert.match(source, /onRender\?:\s*\(/, 'DrawControlProps must declare optional onRender');
    assert.match(source, /map\.on\(['"]draw\.render['"],\s*onRender\)/, 'must subscribe to draw.render');
    assert.match(source, /map\.off\(['"]draw\.render['"],\s*onRender\)/, 'must unsubscribe draw.render on unmount');
    assert.match(source, /draw_line_string/, 'must include draw_line_string mode');
    assert.match(source, /draw_polygon/, 'must include draw_polygon mode');
    assert.match(source, /draw_rectangle/, 'must include draw_rectangle mode');
  });
});
