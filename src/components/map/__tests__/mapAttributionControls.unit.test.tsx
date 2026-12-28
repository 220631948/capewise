/**
 * ============================================================
 * FILE: src/components/map/__tests__/mapAttributionControls.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying interactive map canvases (MapViewportModule,
 *   OverviewMiniMap, and CinematicMapCanvas) render visible MapLibre
 *   attribution controls by default without mounting duplicate bars and
 *   include canonical Esri / OpenFreeMap / OpenStreetMap source credits.
 *
 * RESPONSIBILITIES:
 *   - Verify MapViewportModule defaults attributionControl to true, passes
 *     attributionControl={false} to <Map>, and mounts one child AttributionControl
 *   - Verify OverviewMiniMap passes attributionControl={false} to <Map>,
 *     mounts compact child AttributionControl, and provides Esri attribution
 *     on its fallback basemap source
 *   - Verify CinematicMapCanvas initializes maplibregl.Map with
 *     attributionControl: { compact: true } and canonical Esri + OpenFreeMap credits
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite under src/components/map/__tests__/.
 *
 * DEPENDENCIES:
 *   - node:module, node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - @/components/map/MapViewportModule
 *   - @/components/map/OverviewMiniMap
 *   - @/components/landing/cinematic/CinematicMapCanvas
 * ============================================================
 */

import { registerHooks } from 'node:module';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

interface SpyState {
  reactMapCalls: Array<Record<string, unknown>>;
  attributionControlCalls: Array<Record<string, unknown>>;
  rawMaplibreOptions: Array<Record<string, unknown>>;
}

const SPY_KEY = '__MAP_ATTRIBUTION_CONTROLS_SPY__';
const MOCK_REACT_MAP_GL_URL = new URL('./__mock_react_map_gl_attr__.mjs', import.meta.url).href;
const MOCK_MAPLIBRE_GL_URL = new URL('./__mock_maplibre_gl_attr__.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react-map-gl/maplibre') {
      return { url: MOCK_REACT_MAP_GL_URL, shortCircuit: true };
    }
    if (specifier === 'maplibre-gl') {
      return { url: MOCK_MAPLIBRE_GL_URL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    if (url === MOCK_REACT_MAP_GL_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          import React, { forwardRef } from 'react';
          const getSpy = () => globalThis['${SPY_KEY}'];
          const MockMap = forwardRef(function MockMap(props, _ref) {
            const spy = getSpy();
            if (spy) spy.reactMapCalls.push(props);
            return React.createElement('div', { 'data-testid': 'mock-map' }, props.children);
          });
          export function AttributionControl(props) {
            const spy = getSpy();
            if (spy) spy.attributionControlCalls.push(props);
            return React.createElement('div', { 'data-testid': 'mock-attribution-control' });
          }
          export function Source(props) {
            return React.createElement('div', { 'data-testid': 'mock-source' }, props.children);
          }
          export function Layer() {
            return null;
          }
          export default MockMap;
        `,
      };
    }
    if (url === MOCK_MAPLIBRE_GL_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          const getSpy = () => globalThis['${SPY_KEY}'];
          export class Map {
            constructor(opts) {
              const spy = getSpy();
              if (spy) spy.rawMaplibreOptions.push(opts);
              this._container = opts.container;
              this.boxZoom = { disable() {}, enable() {} };
              this.scrollZoom = { disable() {}, enable() {} };
              this.dragPan = { disable() {}, enable() {} };
              this.dragRotate = { disable() {}, enable() {} };
              this.keyboard = { disable() {}, enable() {} };
              this.doubleClickZoom = { disable() {}, enable() {} };
              this.touchZoomRotate = { disable() {}, enable() {} };
            }
            getContainer() { return this._container; }
            getCanvasContainer() { return this._container; }
            getCanvas() { return this._container; }
            getTerrain() { return null; }
            getSource() { return null; }
            on() {}
            off() {}
            once() {}
            remove() {}
            resize() {}
            isStyleLoaded() { return false; }
          }
          export function setWorkerUrl() {}
          export function addProtocol() {}
          export default { Map, setWorkerUrl, addProtocol };
        `,
      };
    }
    return nextLoad(url, context);
  },
});

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    spy: SpyState;
    mount: (el: React.ReactElement) => Promise<void>;
    unmount: () => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const spy: SpyState = {
    reactMapCalls: [],
    attributionControlCalls: [],
    rawMaplibreOptions: [],
  };

  const keys = [
    'window',
    'document',
    'HTMLElement',
    'Element',
    'Node',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'MutationObserver',
    'ResizeObserver',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'getComputedStyle',
    'IS_REACT_ACT_ENVIRONMENT',
    SPY_KEY,
  ] as const;

  const saved: Record<string, unknown> = {};
  for (const key of keys) {
    saved[key] = (globalThis as Record<string, unknown>)[key];
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g[SPY_KEY] = spy;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await fn({
      container,
      spy,
      mount: async (el) => {
        await act(async () => {
          root.render(el);
        });
      },
      unmount: async () => {
        await act(async () => {
          root.unmount();
        });
      },
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      if (saved[key] === undefined) {
        delete g[key];
      } else {
        g[key] = saved[key];
      }
    }
    dom.window.close();
  }
}

describe('Interactive map attribution controls', () => {
  it('MapViewportModule enables child AttributionControl by default without duplicate native bar', async () => {
    const { default: MapViewportModule } = await import('@/components/map/MapViewportModule');
    const { createMapRefBridge } = await import('@/components/map/mapRefBridge');

    await withDom(async ({ spy, mount }) => {
      const bridge = createMapRefBridge();
      await mount(React.createElement(MapViewportModule, { bridge, id: 'test-map' }));

      assert.equal(spy.reactMapCalls.length, 1);
      assert.equal(
        spy.reactMapCalls[0].attributionControl,
        false,
        'Native Map attributionControl must stay false so only the explicit child mounts'
      );
      assert.equal(
        spy.attributionControlCalls.length,
        1,
        'MapViewportModule must mount explicit AttributionControl by default'
      );
      assert.equal(spy.attributionControlCalls[0].position, 'bottom-right');
    });
  });

  it('OverviewMiniMap mounts a compact child AttributionControl and attaches canonical Esri attribution', async () => {
    const { OverviewMiniMap } = await import('@/components/map/OverviewMiniMap');
    const { useOverlayRegistry } = await import('@/store/overlayRegistryStore');

    await withDom(async ({ spy, mount }) => {
      useOverlayRegistry.getState().setMiniMapOpen(true);

      await mount(
        React.createElement(OverviewMiniMap, {
          mainViewState: { latitude: -33.9249, longitude: 18.4241, zoom: 13 },
          viewportBBox: [18.35, -33.98, 18.5, -33.88],
          mapTheme: 'light',
          getMapStyle: () => ({ version: 8, sources: {}, layers: [] }),
        })
      );

      assert.equal(spy.reactMapCalls.length, 1);
      assert.equal(spy.reactMapCalls[0].attributionControl, false);
      assert.equal(spy.attributionControlCalls.length, 1);
      assert.equal(spy.attributionControlCalls[0].position, 'bottom-right');
      assert.equal(spy.attributionControlCalls[0].compact, true);

      const style = spy.reactMapCalls[0].mapStyle as {
        sources?: Record<string, { attribution?: string }>;
      };
      assert.match(
        style?.sources?.['overview-basemap']?.attribution ?? '',
        /Esri/i,
        'OverviewMiniMap fallback basemap must carry canonical Esri attribution'
      );
    });
  });

  it('CinematicMapCanvas enables compact MapLibre attributionControl and canonical Esri + OpenFreeMap credits', async () => {
    const { CinematicMapCanvas } = await import(
      '@/components/landing/cinematic/CinematicMapCanvas'
    );

    await withDom(async ({ spy, mount }) => {
      await mount(React.createElement(CinematicMapCanvas, {}));

      assert.equal(spy.rawMaplibreOptions.length, 1);
      const opts = spy.rawMaplibreOptions[0];
      assert.deepEqual(opts.attributionControl, { compact: true });

      const style = opts.style as {
        sources?: Record<string, { attribution?: string }>;
      };
      assert.match(style?.sources?.['esri-dark-gray']?.attribution ?? '', /Esri/i);
      assert.match(style?.sources?.['esri-dark-gray-labels']?.attribution ?? '', /Esri/i);
      assert.match(
        style?.sources?.['openfreemap-buildings']?.attribution ?? '',
        /OpenFreeMap.*OpenStreetMap/i
      );
    });
  });
});
