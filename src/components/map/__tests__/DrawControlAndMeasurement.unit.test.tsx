/**
 * ============================================================
 * FILE: src/components/map/__tests__/DrawControlAndMeasurement.unit.test.tsx
 * PURPOSE:
 *   Unit and integration tests verifying:
 *   - DrawControl mode prop syncing via syncDrawMode and toMapboxDrawMode
 *   - MapPage passes handleModeChange (not raw setDrawMode) to MapToolsZone
 *     while preserving lazy DrawControl mount behind drawToolsActivated
 *   - SiteMeasurementHUD onClear deletes active measurement features via
 *     onClearMeasurement and resets liveMeasurement
 *   - SiteMeasurementHUD onClose clears both isMeasuringMode and liveMeasurement
 *     and returns to 'select' mode so the HUD dismisses cleanly
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite discovered by scripts/qa/run-discovered-tests.mjs.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for DrawControl mode syncing and
 *     MapToolsZone / SiteMeasurementHUD clear & close lifecycle.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { toMapboxDrawMode, applyDrawModeToControl } from '@/pages/app/map/mapDrawModeControl';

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

  const g = globalThis as Record<string, unknown>;
  const savedKeys = [
    'window',
    'document',
    'HTMLElement',
    'SVGElement',
    'Element',
    'Node',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'CustomEvent',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  const saved: Record<string, unknown> = {};
  for (const k of savedKeys) saved[k] = g[k];

  const rAF = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const cAF = (id: number) => clearTimeout(id);

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = MockResizeObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = rAF;
  g.cancelAnimationFrame = cAF;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const w = dom.window as unknown as Record<string, unknown>;
  w.ResizeObserver = MockResizeObserver;
  w.requestAnimationFrame = rAF;
  w.cancelAnimationFrame = cAF;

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
    for (const k of savedKeys) {
      if (saved[k] === undefined) {
        delete g[k];
      } else {
        g[k] = saved[k];
      }
    }
    dom.window.close();
  }
}

describe('DrawControl mode mapping & sync contract', () => {
  it('maps CapeWise DrawMode values to MapboxDraw modes via toMapboxDrawMode', () => {
    assert.strictEqual(toMapboxDrawMode('select'), 'simple_select');
    assert.strictEqual(toMapboxDrawMode('point'), 'draw_point');
    assert.strictEqual(toMapboxDrawMode('line'), 'draw_line_string');
    assert.strictEqual(toMapboxDrawMode('polygon'), 'draw_polygon');
    assert.strictEqual(toMapboxDrawMode('square'), 'draw_rectangle');
    assert.strictEqual(toMapboxDrawMode('radius'), 'simple_select');
    assert.strictEqual(toMapboxDrawMode('edit'), undefined);
  });

  it('applyDrawModeToControl switches MapboxDraw modes and opens buffer panel for radius', () => {
    const calls: string[] = [];
    let bufferOpened = false;
    const mockDraw = {
      changeMode: (m: string) => calls.push(m),
    } as unknown as Parameters<typeof applyDrawModeToControl>[0];

    applyDrawModeToControl(mockDraw, 'line', () => { bufferOpened = true; });
    applyDrawModeToControl(mockDraw, 'polygon', () => { bufferOpened = true; });
    applyDrawModeToControl(mockDraw, 'square', () => { bufferOpened = true; });
    applyDrawModeToControl(mockDraw, 'radius', () => { bufferOpened = true; });
    applyDrawModeToControl(mockDraw, 'select', () => { bufferOpened = true; });

    assert.deepStrictEqual(calls, [
      'draw_line_string',
      'draw_polygon',
      'draw_rectangle',
      'simple_select',
      'simple_select',
    ]);
    assert.strictEqual(bufferOpened, true);
  });

  it('DrawControl.tsx syncs props.mode to MapboxDraw via useEffect and syncDrawMode', () => {
    const drawControlSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/DrawControl.tsx'),
      'utf8',
    );
    assert.ok(
      drawControlSrc.includes('export function syncDrawMode('),
      'DrawControl.tsx must export syncDrawMode helper',
    );
    assert.ok(
      /useEffect\(\(\)\s*=>\s*\{\s*syncDrawMode\(drawRef\.current,\s*mode\);\s*\},\s*\[mode\]\)/.test(drawControlSrc),
      'DrawControl.tsx must sync props.mode inside useEffect([mode])',
    );
    assert.ok(
      drawControlSrc.includes('syncDrawMode(drawRef.current, propsRef.current.mode);'),
      'DrawControl.tsx must apply initial props.mode on mount',
    );
  });

  it('MapPage.tsx wires handleModeChange to MapToolsZone and preserves lazy DrawControl mount', () => {
    const mapPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'),
      'utf8',
    );
    assert.ok(
      mapPageSrc.includes('setDrawMode={handleModeChange}'),
      'MapPage.tsx must pass handleModeChange into MapToolsZone instead of raw setDrawMode',
    );
    assert.ok(
      mapPageSrc.includes('onClearMeasurement={handleClearMeasurement}'),
      'MapPage.tsx must pass handleClearMeasurement into MapToolsZone',
    );
    assert.ok(
      mapPageSrc.includes('drawToolsActivated || activeLayers.includes("user_drawings")'),
      'MapPage.tsx must preserve lazy DrawControl mounting behind drawToolsActivated',
    );
    assert.ok(
      mapPageSrc.includes('mode={toMapboxDrawMode(drawMode)}'),
      'MapPage.tsx must pass synced mode prop into DrawControl',
    );
  });
});

describe('MapToolsZone — SiteMeasurementHUD mode activation, clear, and close dismissal', () => {
  it('activates draw modes, deletes drawn measurement geometry on Clear, and dismisses HUD on Close even with active measurement', async () => {
    await withDom(async ({ container, mount }) => {
      const { MapToolsZone } = await import('@/pages/app/map/MapToolsZone');

      const modeChanges: string[] = [];
      let clearMeasurementCalls = 0;

      const Harness: React.FC = () => {
        const [drawMode, setDrawModeState] = React.useState<'select' | 'point' | 'line' | 'polygon' | 'square' | 'edit' | 'radius'>('select');
        const [isMeasuringMode, setIsMeasuringMode] = React.useState(true);
        const [liveMeasurement, setLiveMeasurement] = React.useState<{ length?: number; area?: number; featureType: string } | null>({
          length: 128.45,
          area: 840.2,
          featureType: 'Polygon',
        });

        const handleModeChange = (mode: typeof drawMode) => {
          modeChanges.push(mode);
          setDrawModeState(mode);
        };

        return React.createElement(MapToolsZone, {
          spatialSelection: { mode: 'single', selectedCount: 0, clear: () => {}, toggleOne: () => {} },
          handleSelectionModeChange: () => {},
          drawMode,
          setDrawMode: handleModeChange,
          showBuffer: false,
          setShowBuffer: () => {},
          isMeasuringMode,
          setIsMeasuringMode,
          lassoFeedback: null,
          isBufferPicking: false,
          setIsBufferPicking: () => {},
          isBufferPanelOpen: false,
          setIsBufferPanelOpen: () => {},
          parametricBuffer: { bufferFeature: null, intersectingFlat: [], intersectingGrouped: [] },
          selectedParcelCenter: null,
          intersectionError: null,
          setIntersectionError: () => {},
          toast: () => {},
          mapRef: { current: null },
          setIsSpreadsheetOpen: () => {},
          similarParcelsState: null,
          setSimilarParcelsState: () => {},
          liveMeasurement,
          setLiveMeasurement,
          selectedErf: null,
          showGeoprocessing: false,
          setShowGeoprocessing: () => {},
          onClearMeasurement: () => {
            clearMeasurementCalls += 1;
          },
        });
      };

      await mount(React.createElement(Harness));
      // Allow React.lazy SiteMeasurementHUD to resolve
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.ok(
        container.textContent?.includes('Site Dimension Calculator'),
        'SiteMeasurementHUD must render when measuring',
      );
      assert.ok(
        container.textContent?.includes('128.45 m'),
        'Live measurement readout must be visible',
      );

      // 1. Click Line mode button inside SiteMeasurementHUD
      const lineBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Line',
      );
      assert.ok(lineBtn, 'Line button must render in SiteMeasurementHUD');
      await act(async () => {
        lineBtn.click();
      });
      assert.strictEqual(modeChanges[modeChanges.length - 1], 'line');

      // 2. Click Clear button — must invoke onClearMeasurement and reset measurement readout
      const clearBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.includes('Clear'),
      );
      assert.ok(clearBtn, 'Clear button must render in SiteMeasurementHUD');
      await act(async () => {
        clearBtn.click();
      });
      assert.strictEqual(clearMeasurementCalls, 1, 'Clear must invoke onClearMeasurement to delete DrawControl features');
      assert.ok(
        !container.textContent?.includes('128.45 m'),
        'Clear must reset the measurement readout',
      );

      // 3. Re-mount with an active measurement and click Close — HUD must dismiss completely and return to select
      await mount(React.createElement(Harness));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      const closeBtn = container.querySelector('button[aria-label="Close Site Dimension Calculator"]') as HTMLButtonElement | null;
      assert.ok(closeBtn, 'Close button must render in SiteMeasurementHUD');
      await act(async () => {
        closeBtn.click();
      });

      assert.ok(
        !container.textContent?.includes('Site Dimension Calculator'),
        'Close must dismiss SiteMeasurementHUD even when liveMeasurement was present',
      );
      assert.strictEqual(
        modeChanges[modeChanges.length - 1],
        'select',
        'Close must return draw mode to select',
      );
    });
  });
});
