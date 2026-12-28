/**
 * ============================================================
 * FILE: src/hooks/__tests__/useLayerOrderReconciler.unit.test.tsx
 * PURPOSE:
 *   Unit and regression tests for src/hooks/useLayerOrderReconciler.ts
 *   and the static JSX layer hierarchy contract in src/pages/app/MapPage.tsx.
 *
 * RESPONSIBILITIES:
 *   - Verify minimal moveLayer() invocations when conditional rasters,
 *     masks, choropleths, or imported overlays mount on top of active layers
 *   - Verify idempotence (zero moveLayer() calls on an already sorted stack)
 *   - Verify re-entrancy protection when moveLayer() synchronously emits
 *     styledata events
 *   - Verify requestAnimationFrame coalescing of multiple styledata bursts
 *   - Verify static JSX mount order and zero beforeId props in MapPage.tsx / src/
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by npm run test:all (scripts/qa/run-discovered-tests.mjs).
 *
 * KEY ELEMENTS:
 *   - createMockMap() simulating MapLibre getStyle/getLayer/moveLayer/styledata
 *   - Hook tests with jsdom + React 19 createRoot/act
 *   - Static regression assertions against MapPage.tsx and src/
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - @/hooks/useLayerOrderReconciler
 *   - @/components/map/layerHierarchyRegistry
 *
 * DATA FLOW:
 *   Input: Mock MapLibre instance + toggled style layers + MapPage.tsx source
 *   Output: Assertions on moveLayer() call counts, layer stack order, and static JSX
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite covering runtime reconciler and static MapPage order.
 *
 * AI AGENT NOTES:
 *   - Do not weaken the zero-beforeId or static JSX order assertions.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useRef } from 'react';
import { JSDOM } from 'jsdom';
import {
  reconcileMapLayerOrder,
  useLayerOrderReconciler,
  type ReconcilableMapLike,
} from '@/hooks/useLayerOrderReconciler';
import {
  isLayerOrderValid,
  type StyleLayerDescriptor,
} from '@/components/map/layerHierarchyRegistry';

interface MockMapController {
  map: ReconcilableMapLike;
  moveCalls: Array<{ id: string; targetLayerId?: string }>;
  getLayerIds: () => string[];
  appendLayer: (layer: StyleLayerDescriptor) => void;
  emit: (event: string) => void;
  setStyleLoaded: (loaded: boolean) => void;
  listenerCount: (event: string) => number;
}

function createMockMap(
  initialLayers: StyleLayerDescriptor[],
  options: { emitStyleDataOnMove?: boolean; styleLoaded?: boolean } = {}
): MockMapController {
  const layers = initialLayers.map((l) => ({ ...l }));
  const moveCalls: Array<{ id: string; targetLayerId?: string }> = [];
  const listeners = new Map<string, Set<() => void>>();
  let styleLoaded = options.styleLoaded ?? true;
  const emitStyleDataOnMove = options.emitStyleDataOnMove ?? true;

  const emit = (event: string) => {
    const handlers = listeners.get(event);
    if (!handlers) return;
    for (const fn of [...handlers]) {
      fn();
    }
  };

  const map: ReconcilableMapLike = {
    isStyleLoaded: () => styleLoaded,
    getStyle: () => ({ layers: layers.map((l) => ({ ...l })) }),
    getLayer: (id: string) => layers.find((l) => l.id === id),
    moveLayer: (id: string, targetLayerId?: string) => {
      moveCalls.push({ id, targetLayerId });
      const fromIdx = layers.findIndex((l) => l.id === id);
      if (fromIdx === -1) return;
      const [item] = layers.splice(fromIdx, 1);
      if (targetLayerId === undefined) {
        layers.push(item);
      } else {
        const toIdx = layers.findIndex((l) => l.id === targetLayerId);
        if (toIdx === -1) {
          layers.push(item);
        } else {
          layers.splice(toIdx, 0, item);
        }
      }
      if (emitStyleDataOnMove) {
        emit('styledata');
      }
    },
    on: (event: string, listener: () => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    off: (event: string, listener: () => void) => {
      listeners.get(event)?.delete(listener);
    },
  };

  return {
    map,
    moveCalls,
    getLayerIds: () => layers.map((l) => l.id),
    appendLayer: (layer: StyleLayerDescriptor) => {
      layers.push({ ...layer });
      emit('styledata');
    },
    emit,
    setStyleLoaded: (loaded: boolean) => {
      styleLoaded = loaded;
    },
    listenerCount: (event: string) => listeners.get(event)?.size ?? 0,
  };
}

/** Mounts a React root in a fresh jsdom with controllable requestAnimationFrame. */
async function withDomAndRaf(
  fn: (ctx: {
    mount: (element: React.ReactElement) => Promise<void>;
    flushRaf: () => Promise<number>;
    rafQueueSize: () => number;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  let nextRafId = 1;
  const rafQueue = new Map<number, () => void>();
  dom.window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = nextRafId++;
    rafQueue.set(id, () => cb(Date.now()));
    return id;
  }) as typeof window.requestAnimationFrame;
  dom.window.cancelAnimationFrame = ((id: number) => {
    rafQueue.delete(id);
  }) as typeof window.cancelAnimationFrame;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  const flushRaf = async () => {
    const callbacks = [...rafQueue.values()];
    rafQueue.clear();
    await act(async () => {
      for (const cb of callbacks) cb();
    });
    return callbacks.length;
  };

  try {
    await fn({ mount, flushRaf, rafQueueSize: () => rafQueue.size });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
    });
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('reconcileMapLayerOrder — imperative behavior', () => {
  it('performs zero moveLayer() calls on an already sorted stack (idempotent)', () => {
    const ctrl = createMockMap([
      { id: 'open-mapgl-basemap-layer', type: 'raster' },
      { id: 'layer-erf_boundaries-fill', type: 'fill' },
      { id: 'buffer-fill', type: 'fill' },
      { id: 'capewise-selection-fill', type: 'fill' },
      { id: 'selected-erf-line', type: 'line' },
      { id: 'gl-draw-polygon-fill.hot', type: 'fill' },
    ]);

    const count1 = reconcileMapLayerOrder(ctrl.map);
    const count2 = reconcileMapLayerOrder(ctrl.map);
    assert.equal(count1, 0);
    assert.equal(count2, 0);
    assert.equal(ctrl.moveCalls.length, 0);
  });

  it('skips reconciliation while style is not loaded or re-entrancy lock is held', () => {
    const ctrl = createMockMap(
      [
        { id: 'selected-erf-line', type: 'line' },
        { id: 'hillshade-layer', type: 'hillshade' },
      ],
      { styleLoaded: false }
    );

    assert.equal(reconcileMapLayerOrder(ctrl.map), 0);
    assert.equal(ctrl.moveCalls.length, 0);

    ctrl.setStyleLoaded(true);
    const lock = { current: true };
    assert.equal(reconcileMapLayerOrder(ctrl.map, lock), 0);
    assert.equal(ctrl.moveCalls.length, 0);
  });

  it('keeps selection highlights and draw handles on top after toggling rasters and masks', () => {
    const ctrl = createMockMap([
      { id: 'open-mapgl-basemap-layer', type: 'raster' },
      { id: 'layer-erf_boundaries-fill', type: 'fill' },
      { id: 'buffer-fill', type: 'fill' },
      { id: 'capewise-selection-fill', type: 'fill' },
      { id: 'selected-erf-fill', type: 'fill' },
      { id: 'selected-erf-line', type: 'line' },
      { id: 'gl-draw-polygon-fill.hot', type: 'fill' },
    ]);

    const toggledLayers: StyleLayerDescriptor[] = [
      { id: 'open-mapgl-hybrid-labels-layer', type: 'raster' },
      { id: 'project-mask-layer', type: 'fill' },
      { id: 'hillshade-layer', type: 'hillshade' },
      { id: 'ee-historical-layer-2023', type: 'raster' },
      { id: 'imported-fill-site-a', type: 'fill' },
      { id: 'injected-opendata-line-wetlands', type: 'line' },
      { id: 'suburb-choropleth-medianValueZar', type: 'fill' },
    ];

    for (const layer of toggledLayers) {
      const beforeMoves = ctrl.moveCalls.length;
      ctrl.appendLayer(layer);
      const applied = reconcileMapLayerOrder(ctrl.map);
      assert.equal(applied, 1, `Expected minimal 1 move for ${layer.id}`);
      assert.equal(ctrl.moveCalls.length - beforeMoves, 1);

      const ids = ctrl.getLayerIds();
      assert.equal(
        isLayerOrderValid(ctrl.map.getStyle()!.layers!),
        true,
        `Stack invalid after toggling ${layer.id}: ${ids.join(', ')}`
      );
      assert.ok(
        ids.indexOf(layer.id) < ids.indexOf('buffer-fill'),
        `${layer.id} should sit below buffer-fill`
      );
      assert.ok(
        ids.indexOf('buffer-fill') < ids.indexOf('selected-erf-fill'),
        'buffer-fill should sit below selected-erf-fill'
      );
      assert.ok(
        ids.indexOf('selected-erf-line') < ids.indexOf('gl-draw-polygon-fill.hot'),
        'selected-erf-line should sit below gl-draw-polygon-fill.hot'
      );
    }
  });
});

describe('useLayerOrderReconciler — hook lifecycle, rAF coalescing & re-entrancy', () => {
  it('coalesces rapid styledata bursts into one rAF pass and ignores recursive styledata from moveLayer()', async () => {
    const ctrl = createMockMap(
      [
        { id: 'open-mapgl-basemap-layer', type: 'raster' },
        { id: 'layer-erf_boundaries-fill', type: 'fill' },
        { id: 'buffer-fill', type: 'fill' },
        { id: 'selected-erf-line', type: 'line' },
        { id: 'gl-draw-polygon-fill.hot', type: 'fill' },
      ],
      { emitStyleDataOnMove: true }
    );

    const Harness: React.FC<{ activeLayers: string[] }> = ({ activeLayers }) => {
      const mapRef = useRef({ getMap: () => ctrl.map });
      useLayerOrderReconciler(mapRef, [activeLayers], false);
      return null;
    };

    await withDomAndRaf(async ({ mount, flushRaf, rafQueueSize }) => {
      await mount(React.createElement(Harness, { activeLayers: ['erf_boundaries'] }));
      assert.equal(ctrl.listenerCount('styledata'), 1);

      // Initial mount scheduled 1 rAF; stack is already sorted -> 0 moves
      assert.equal(rafQueueSize(), 1);
      await flushRaf();
      assert.equal(ctrl.moveCalls.length, 0);

      // Append 3 out-of-tier layers in one burst (each fires styledata)
      ctrl.appendLayer({ id: 'hillshade-layer', type: 'hillshade' });
      ctrl.appendLayer({ id: 'project-mask-layer', type: 'fill' });
      ctrl.appendLayer({ id: 'ee-historical-layer-2021', type: 'raster' });

      // All 3 styledata bursts coalesced into a single queued rAF
      assert.equal(rafQueueSize(), 1);

      await flushRaf();

      // Re-entrancy lock prevented moveLayer()'s synchronous styledata from queuing another rAF
      assert.equal(rafQueueSize(), 0);
      assert.equal(ctrl.moveCalls.length, 3);
      assert.equal(isLayerOrderValid(ctrl.map.getStyle()!.layers!), true);

      // Subsequent styledata on sorted stack performs 0 moves
      ctrl.emit('styledata');
      await flushRaf();
      assert.equal(ctrl.moveCalls.length, 3);
    });

    // Cleanup removed listener on unmount
    assert.equal(ctrl.listenerCount('styledata'), 0);
  });
});

describe('MapPage.tsx static JSX hierarchy & zero-beforeId guardrails', () => {
  const repoRoot = process.cwd();
  const mapPagePath = path.join(repoRoot, 'src/pages/app/MapPage.tsx');
  const mapPageSrc = fs.readFileSync(mapPagePath, 'utf8');

  it('mounts buffers, planning overlays, and imported/injected layers before SelectionHighlightLayers and DrawControl', () => {
    const idxBasemap = mapPageSrc.indexOf('id="open-mapgl-basemap"');
    const idxHillshade = mapPageSrc.indexOf('id="hillshade-layer"');
    const idxHistorical = mapPageSrc.indexOf('id={`ee-historical-layer-${historicalYear}`}');
    const idxProjectMask = mapPageSrc.indexOf('id="project-mask-layer"');
    const idxSourceManager = mapPageSrc.indexOf('<SourceManager');
    const idxIsochrones = mapPageSrc.indexOf('id="planning-isochrones-src"');
    const idxFloodlines = mapPageSrc.indexOf('id="planning-floodlines-src"');
    const idxImported = mapPageSrc.indexOf('id={`imported-src-${layer.id}`}');
    const idxInjected = mapPageSrc.indexOf('id={`injected-opendata-${layer.id}`}');
    const idxBufferSource = mapPageSrc.indexOf('id="buffer-source"');
    const idxParametricBuffer = mapPageSrc.indexOf('<ParametricBufferLayers');
    const idxSelectionHighlightLayers = mapPageSrc.indexOf('<SelectionHighlightLayers');
    const idxSelectedErfSource = mapPageSrc.indexOf('id="selected-erf-source"');
    const idxSelectionHighlightFill = mapPageSrc.indexOf('id="selection-highlight-fill"');
    const idxSelectionHighlightLine = mapPageSrc.indexOf('id="selection-highlight-layer"');
    const idxDrawControl = mapPageSrc.indexOf('<DrawControl');
    const idxAnnotations = mapPageSrc.indexOf('id="map-annotations"');

    for (const [label, idx] of Object.entries({
      idxBasemap,
      idxHillshade,
      idxHistorical,
      idxProjectMask,
      idxSourceManager,
      idxIsochrones,
      idxFloodlines,
      idxImported,
      idxInjected,
      idxBufferSource,
      idxParametricBuffer,
      idxSelectionHighlightLayers,
      idxSelectedErfSource,
      idxSelectionHighlightFill,
      idxSelectionHighlightLine,
      idxDrawControl,
      idxAnnotations,
    })) {
      assert.ok(idx !== -1, `Expected ${label} to be present in MapPage.tsx`);
    }

    // Tier 0 before Tier 1
    assert.ok(idxBasemap < idxProjectMask);
    assert.ok(idxHillshade < idxSourceManager);
    assert.ok(idxHistorical < idxSourceManager);

    // Tier 1 before Tier 2
    assert.ok(idxIsochrones < idxBufferSource);
    assert.ok(idxFloodlines < idxBufferSource);
    assert.ok(idxImported < idxBufferSource);
    assert.ok(idxInjected < idxBufferSource);

    // Tier 2 before Tier 3
    assert.ok(idxBufferSource < idxSelectionHighlightLayers);
    assert.ok(idxParametricBuffer < idxSelectionHighlightLayers);

    // Tier 3 fill before line in selection-highlight-src, co-located with selected-erf-source
    assert.ok(idxSelectionHighlightFill < idxSelectionHighlightLine);
    assert.ok(idxSelectionHighlightLayers < idxDrawControl);
    assert.ok(idxSelectedErfSource < idxDrawControl);
    assert.ok(idxSelectionHighlightLine < idxDrawControl);

    // Tier 4 draw chrome & annotations last
    assert.ok(idxDrawControl < idxAnnotations);
  });

  it('has zero live beforeId props across src/', () => {
    const violations: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === '__tests__') continue;
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name)) {
          const content = fs.readFileSync(full, 'utf8');
          // Match JSX prop beforeId= or object property beforeId: outside comments
          const stripped = content
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
          if (/\bbeforeId\s*[=:]/.test(stripped)) {
            violations.push(path.relative(repoRoot, full));
          }
        }
      }
    };
    walk(path.join(repoRoot, 'src'));
    assert.deepEqual(violations, [], `Found forbidden beforeId usage in: ${violations.join(', ')}`);
  });
});
