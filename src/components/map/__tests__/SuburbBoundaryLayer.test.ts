/**
 * ============================================================
 * FILE: src/components/map/__tests__/SuburbBoundaryLayer.test.ts
 * PURPOSE:
 *   Pins the geometry-admission contract and hover/interaction performance
 *   invariants for the suburb boundary layer.
 *
 * RESPONSIBILITIES:
 *   - Reject Null-Island ([0,0]) coordinates inside Polygon/MultiPolygon rings
 *   - Reject non-finite, out-of-extent, and non-polygon geometry
 *   - Accept a plausible Cape Town suburb ring
 *   - Verify mousemove bursts coalesce via requestAnimationFrame to 1 query per frame
 *   - Verify ward hover transitions trigger zero React re-renders and zero listener rebinds
 *   - Verify mouseleave and unmount cancel queued animation frames and guard removed layers
 *   - Verify click selection still marks selected feature state and emits capewise:suburb-selected
 *
 * ARCHITECTURE ROLE:
 *   Automated regression gate for SuburbBoundaryLayer geometry validation and
 *   hover-churn/rAF throttling behavior. Cold-start layer behavior is covered by
 *   the useMapSessionBinding behavioral suite.
 * ============================================================
 */

import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { Profiler, act } from 'react';
import { JSDOM } from 'jsdom';
import { Map as ReactMap } from 'react-map-gl/maplibre';
import SuburbBoundaryLayer, {
  SUBURB_BOUNDARY_LAYER_IDS,
  isRenderableSuburbGeometry,
  type SuburbBoundaryStatus,
} from '../SuburbBoundaryLayer';
import { clearArcGisMetadataCache } from '../../../source_connectors/cctOpenDataClient';

test('1. rejects Null-Island [0,0] inside a Polygon ring', () => {
  const geometry = {
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [0.001, 0],
        [0.001, 0.001],
        [0, 0.001],
        [0, 0],
      ],
    ],
  };
  assert.strictEqual(isRenderableSuburbGeometry(geometry), false);
});

test('2. rejects a Point geometry', () => {
  assert.strictEqual(
    isRenderableSuburbGeometry({ type: 'Point', coordinates: [18.4, -33.9] }),
    false
  );
});

test('3. rejects non-finite coordinates', () => {
  const geometry = {
    type: 'Polygon',
    coordinates: [
      [
        [18.4, Number.NaN],
        [18.5, -33.9],
        [18.5, -34.0],
        [18.4, -34.0],
        [18.4, Number.NaN],
      ],
    ],
  };
  assert.strictEqual(isRenderableSuburbGeometry(geometry), false);
});

test('4. rejects coordinates far outside the Western Cape envelope', () => {
  const geometry = {
    type: 'Polygon',
    coordinates: [
      [
        [139.7, 35.6],
        [139.8, 35.6],
        [139.8, 35.7],
        [139.7, 35.7],
        [139.7, 35.6],
      ],
    ],
  };
  assert.strictEqual(isRenderableSuburbGeometry(geometry), false);
});

test('5. accepts a plausible Cape Town suburb ring', () => {
  const geometry = {
    type: 'Polygon',
    coordinates: [
      [
        [18.4, -33.95],
        [18.55, -33.95],
        [18.55, -33.85],
        [18.4, -33.85],
        [18.4, -33.95],
      ],
    ],
  };
  assert.strictEqual(isRenderableSuburbGeometry(geometry), true);
});

test('6. accepts a MultiPolygon with one valid and one invalid ring only if all rings are valid', () => {
  const validRing = [
    [18.4, -33.95],
    [18.45, -33.95],
    [18.45, -33.9],
    [18.4, -33.9],
    [18.4, -33.95],
  ];
  assert.strictEqual(
    isRenderableSuburbGeometry({ type: 'MultiPolygon', coordinates: [[validRing], [validRing]] }),
    true
  );
  const nullIslandRing = [
    [0, 0],
    [0.01, 0],
    [0.01, 0.01],
    [0, 0.01],
    [0, 0],
  ];
  assert.strictEqual(
    isRenderableSuburbGeometry({ type: 'MultiPolygon', coordinates: [[validRing], [nullIslandRing]] }),
    false
  );
});

test('7. rejects malformed / null geometry', () => {
  assert.strictEqual(isRenderableSuburbGeometry(null), false);
  assert.strictEqual(isRenderableSuburbGeometry(undefined), false);
  assert.strictEqual(isRenderableSuburbGeometry('Polygon'), false);
  assert.strictEqual(isRenderableSuburbGeometry({ type: 'Polygon' }), false);
  assert.strictEqual(isRenderableSuburbGeometry({ type: 'MultiLineString', coordinates: [] }), false);
});

// ---------------------------------------------------------------------------
// Hover throttling, listener stability, and render-churn behavioral suite
// ---------------------------------------------------------------------------

const SAMPLE_WARDS_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.4, -33.9],
            [18.45, -33.9],
            [18.45, -33.95],
            [18.4, -33.95],
            [18.4, -33.9],
          ],
        ],
      },
      properties: { OBJECTID: 1, WARD_NAME: 'Ward 1', WARD_YEAR: 2026 },
    },
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.45, -33.9],
            [18.5, -33.9],
            [18.5, -33.95],
            [18.45, -33.95],
            [18.45, -33.9],
          ],
        ],
      },
      properties: { OBJECTID: 2, WARD_NAME: 'Ward 2', WARD_YEAR: 2026 },
    },
  ],
};

interface MockFeature {
  id?: number | string;
  properties: { OBJECTID?: number; WARD_NAME?: string; WARD_YEAR?: number };
}

type LayerListener = (e: unknown) => void;

class MockMapInstance {
  style = { _loaded: true };
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private sources = new Map<string, { setData: (data: unknown) => void }>();
  private layers = new Map<string, Record<string, unknown>>();
  private layerListeners = new Map<string, Set<LayerListener>>();

  public sourceSpecs = new Map<string, Record<string, unknown>>();
  public layerOnCalls: Array<{ event: string; layerId: string }> = [];
  public layerOffCalls: Array<{ event: string; layerId: string }> = [];
  public queryCalls: Array<{ point: { x: number; y: number }; layers?: string[] }> = [];
  public featureStateCalls: Array<{
    target: { source: string; id: string | number };
    state: Record<string, unknown>;
  }> = [];
  public filterCalls: Array<{ layerId: string; filter: unknown }> = [];
  public queryResolver: (point: { x: number; y: number }) => MockFeature[] = () => [];

  constructor(options: { container: HTMLElement }) {
    this.container = options.container;
    this.canvas = options.container.ownerDocument.createElement('canvas');
  }

  on(event: string, layerOrHandler: string | LayerListener, maybeHandler?: LayerListener) {
    if (typeof layerOrHandler === 'string' && typeof maybeHandler === 'function') {
      this.layerOnCalls.push({ event, layerId: layerOrHandler });
      const key = `${event}:${layerOrHandler}`;
      let set = this.layerListeners.get(key);
      if (!set) {
        set = new Set();
        this.layerListeners.set(key, set);
      }
      set.add(maybeHandler);
    }
    return this;
  }

  off(event: string, layerOrHandler: string | LayerListener, maybeHandler?: LayerListener) {
    if (typeof layerOrHandler === 'string' && typeof maybeHandler === 'function') {
      this.layerOffCalls.push({ event, layerId: layerOrHandler });
      const key = `${event}:${layerOrHandler}`;
      this.layerListeners.get(key)?.delete(maybeHandler);
    }
    return this;
  }

  once() {
    return this;
  }

  emitLayerEvent(event: string, layerId: string, payload?: unknown) {
    const set = this.layerListeners.get(`${event}:${layerId}`);
    if (!set) return;
    for (const handler of [...set]) {
      handler(payload);
    }
  }

  addSource(id: string, spec?: Record<string, unknown>) {
    this.sources.set(id, { setData: () => {} });
    if (spec) {
      this.sourceSpecs.set(id, spec);
    }
  }

  getSource(id: string) {
    return this.sources.get(id);
  }

  removeSource(id: string) {
    this.sources.delete(id);
  }

  addLayer(layer: Record<string, unknown>) {
    if (typeof layer.id === 'string') {
      this.layers.set(layer.id, layer);
    }
  }

  getLayer(id: string) {
    return this.layers.get(id);
  }

  removeLayer(id: string) {
    this.layers.delete(id);
  }

  setPaintProperty() {}
  setLayoutProperty() {}
  setLayerZoomRange() {}
  moveLayer() {}

  setFilter(layerId: string, filter: unknown) {
    this.filterCalls.push({ layerId, filter });
  }

  setFeatureState(target: { source: string; id: string | number }, state: Record<string, unknown>) {
    this.featureStateCalls.push({ target, state });
  }

  queryRenderedFeatures(point: { x: number; y: number }, options?: { layers?: string[] }) {
    this.queryCalls.push({ point, layers: options?.layers });
    return this.queryResolver(point);
  }

  getContainer() {
    return this.container;
  }

  getCanvas() {
    return this.canvas;
  }

  isMoving() {
    return false;
  }

  isStyleLoaded() {
    return true;
  }

  getCenter() {
    return { lng: 18.4241, lat: -33.9249 };
  }

  getZoom() {
    return 11;
  }

  getBearing() {
    return 0;
  }

  getPitch() {
    return 0;
  }

  getPadding() {
    return { top: 0, bottom: 0, left: 0, right: 0 };
  }

  getStyle() {
    return { version: 8, sources: {}, layers: [] };
  }

  jumpTo() {}
  resize() {}

  getLight() {
    return null;
  }

  getSky() {
    return null;
  }

  getProjection() {
    return null;
  }

  getTerrain() {
    return null;
  }

  remove() {}
  _render() {}
}

interface RafController {
  scheduledCount: number;
  cancelledCount: number;
  pendingCount: () => number;
  flushNextFrame: () => void;
}

interface InteractiveHarness {
  map: MockMapInstance;
  raf: RafController;
  getRenderCount: () => number;
  statusUpdates: Array<{ status: SuburbBoundaryStatus; detail?: { featureCount?: number; message?: string } }>;
  unmount: () => Promise<void>;
}

interface MountLayerOptions {
  fetchResponse?: () => Response;
}

async function withMountedLayer(
  fn: (h: InteractiveHarness) => Promise<void>,
  options: MountLayerOptions = {},
): Promise<void> {
  clearArcGisMetadataCache();
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
    getComputedStyle: g.getComputedStyle,
    CustomEvent: g.CustomEvent,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

  let nextRafId = 1;
  const rafCallbacks = new Map<number, FrameRequestCallback>();
  const raf: RafController = {
    scheduledCount: 0,
    cancelledCount: 0,
    pendingCount: () => rafCallbacks.size,
    flushNextFrame: () => {
      const entries = [...rafCallbacks.entries()];
      rafCallbacks.clear();
      for (const [, cb] of entries) {
        cb(performance.now());
      }
    },
  };

  const mockRaf = (cb: FrameRequestCallback): number => {
    raf.scheduledCount += 1;
    const id = nextRafId++;
    rafCallbacks.set(id, cb);
    return id;
  };
  const mockCancelRaf = (id: number): void => {
    if (rafCallbacks.delete(id)) {
      raf.cancelledCount += 1;
    }
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.CustomEvent = dom.window.CustomEvent;
  g.requestAnimationFrame = mockRaf;
  g.cancelAnimationFrame = mockCancelRaf;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = mockRaf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = mockCancelRaf;
  g.fetch = async () =>
    options.fetchResponse
      ? options.fetchResponse()
      : new Response(JSON.stringify(SAMPLE_WARDS_GEOJSON), {
          status: 200,
          headers: { 'content-type': 'application/geo+json' },
        });

  let createdMap: MockMapInstance | null = null;
  const captureMap = (instance: MockMapInstance) => {
    createdMap = instance;
  };
  class CapturingMockMap extends MockMapInstance {
    constructor(options: { container: HTMLElement }) {
      super(options);
      captureMap(this);
    }
  }

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  let renderCount = 0;
  const onRender = () => {
    renderCount += 1;
  };
  const statusUpdates: Array<{
    status: SuburbBoundaryStatus;
    detail?: { featureCount?: number; message?: string };
  }> = [];

  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          ReactMap,
          { mapLib: { Map: CapturingMockMap } as never },
          React.createElement(
            Profiler,
            { id: 'SuburbBoundaryLayer', onRender },
            React.createElement(SuburbBoundaryLayer, {
              visible: true,
              onStatusChange: (status, detail) => {
                statusUpdates.push({ status, detail });
              },
            })
          )
        )
      );
    });
    // Allow mapLib promise and wards fetch promise to settle.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    assert.ok(createdMap, 'expected MockMapInstance to be constructed by ReactMap');

    await fn({
      map: createdMap,
      raf,
      getRenderCount: () => renderCount,
      statusUpdates,
      unmount,
    });
  } finally {
    clearArcGisMetadataCache();
    await unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.fetch = prev.fetch;
    g.getComputedStyle = prev.getComputedStyle;
    g.CustomEvent = prev.CustomEvent;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    dom.window.close();
  }
}

describe('SuburbBoundaryLayer hover throttling and listener stability', () => {
  it('promotes uppercase OBJECTID on the GeoJSON source and reports ready status', async () => {
    await withMountedLayer(async ({ map, statusUpdates }) => {
      const sourceSpec = map.sourceSpecs.get(SUBURB_BOUNDARY_LAYER_IDS.source);
      assert.ok(sourceSpec, 'expected suburb-boundaries-source to be added to map');
      assert.strictEqual(sourceSpec.promoteId, 'OBJECTID', 'Source must promote uppercase OBJECTID');
      assert.strictEqual(statusUpdates.at(-1)?.status, 'ready');
      assert.strictEqual(statusUpdates.at(-1)?.detail?.featureCount, 2);
    });
  });

  it('publishes error status instead of empty on HTTP 200 ArcGIS error payloads', async () => {
    await withMountedLayer(
      async ({ map, statusUpdates }) => {
        assert.strictEqual(
          statusUpdates.at(-1)?.status,
          'error',
          'HTTP 200 ArcGIS error payload must transition layer to error status',
        );
        assert.match(
          statusUpdates.at(-1)?.detail?.message ?? '',
          /Unable to complete operation/,
        );
        assert.strictEqual(
          statusUpdates.some((s) => s.status === 'empty'),
          false,
          'HTTP 200 ArcGIS error must never be masked as empty status',
        );
        assert.strictEqual(map.getSource(SUBURB_BOUNDARY_LAYER_IDS.source), undefined);
      },
      {
        fetchResponse: () =>
          new Response(
            JSON.stringify({
              error: {
                code: 400,
                extendedCode: -2147467259,
                message: 'Unable to complete operation.',
                details: [],
              },
            }),
            {
              status: 200,
              headers: { 'content-type': 'application/geo+json' },
            },
          ),
      },
    );
  });

  it('coalesces a burst of mousemove events to 1 query per rAF frame with zero re-renders and zero listener rebinds', async () => {
    await withMountedLayer(async ({ map, raf, getRenderCount }) => {
      assert.strictEqual(
        map.sourceSpecs.get(SUBURB_BOUNDARY_LAYER_IDS.source)?.promoteId,
        'OBJECTID',
        'GeoJSON Source must promote uppercase OBJECTID'
      );

      // Map each pointer x-coordinate to a ward feature using uppercase OBJECTID only.
      map.queryResolver = (point) => {
        if (point.x < 100) return [{ id: 1, properties: { OBJECTID: 1, WARD_NAME: 'Ward 1', WARD_YEAR: 2026 } }];
        if (point.x < 200) return [{ id: 2, properties: { OBJECTID: 2, WARD_NAME: 'Ward 2', WARD_YEAR: 2026 } }];
        return [];
      };

      const rendersBeforeHover = getRenderCount();
      assert.strictEqual(
        map.layerOnCalls.length,
        3,
        'expected initial registration of mousemove, click, and mouseleave listeners'
      );
      assert.strictEqual(map.layerOffCalls.length, 0, 'expected zero listener removals before hover');

      // Frame 1: fire 10 rapid mousemove events across Ward 1 -> Ward 2 -> Ward 1.
      for (let i = 0; i < 9; i++) {
        map.emitLayerEvent('mousemove', SUBURB_BOUNDARY_LAYER_IDS.fill, {
          point: { x: i % 2 === 0 ? 50 : 150, y: 10 + i },
        });
      }
      // Final pointer position in frame 1 lands on Ward 1 (x = 40).
      map.emitLayerEvent('mousemove', SUBURB_BOUNDARY_LAYER_IDS.fill, {
        point: { x: 40, y: 99 },
      });

      assert.strictEqual(raf.scheduledCount, 1, 'burst within one frame must schedule at most 1 rAF');
      assert.strictEqual(map.queryCalls.length, 0, 'queryRenderedFeatures must not run synchronously on mousemove');

      await act(async () => {
        raf.flushNextFrame();
      });

      assert.strictEqual(map.queryCalls.length, 1, 'frame 1 must issue exactly 1 queryRenderedFeatures call');
      assert.deepStrictEqual(map.queryCalls[0].point, { x: 40, y: 99 }, 'must query the latest pointer position');
      assert.ok(
        map.featureStateCalls.some((c) => c.target.id === 1 && c.state.hover === true),
        'Ward 1 (OBJECTID 1) must be marked hover: true using promoted OBJECTID'
      );
      assert.deepStrictEqual(map.filterCalls.at(-1), {
        layerId: SUBURB_BOUNDARY_LAYER_IDS.hover,
        filter: ['==', ['id'], 1],
      });

      // Frame 2: burst of 8 mousemove events ending on Ward 2 (x = 150).
      for (let i = 0; i < 8; i++) {
        map.emitLayerEvent('mousemove', SUBURB_BOUNDARY_LAYER_IDS.fill, {
          point: { x: 140 + i, y: 20 },
        });
      }
      assert.strictEqual(raf.scheduledCount, 2, 'second frame burst must schedule 1 additional rAF');

      await act(async () => {
        raf.flushNextFrame();
      });

      assert.strictEqual(map.queryCalls.length, 2, '18 raw mousemove events across 2 frames must issue only 2 queries');
      assert.ok(
        map.featureStateCalls.some((c) => c.target.id === 1 && c.state.hover === false),
        'previous Ward 1 (OBJECTID 1) must be cleared to hover: false'
      );
      assert.ok(
        map.featureStateCalls.some((c) => c.target.id === 2 && c.state.hover === true),
        'new Ward 2 (OBJECTID 2) must be marked hover: true'
      );
      assert.deepStrictEqual(map.filterCalls.at(-1), {
        layerId: SUBURB_BOUNDARY_LAYER_IDS.hover,
        filter: ['==', ['id'], 2],
      });

      // Verify zero React re-renders and zero listener rebinds during hover transitions.
      assert.strictEqual(
        getRenderCount(),
        rendersBeforeHover,
        'hover transitions must not trigger React re-renders'
      );
      assert.strictEqual(
        map.layerOnCalls.length,
        3,
        'hover transitions must not re-register MapLibre listeners'
      );
      assert.strictEqual(
        map.layerOffCalls.length,
        0,
        'hover transitions must not tear down MapLibre listeners'
      );
    });
  });

  it('cancels queued rAF and clears hover state on mouseleave', async () => {
    await withMountedLayer(async ({ map, raf }) => {
      map.queryResolver = () => [{ id: 1, properties: { OBJECTID: 1, WARD_NAME: 'Ward 1', WARD_YEAR: 2026 } }];

      // First hover Ward 1 and flush the frame.
      map.emitLayerEvent('mousemove', SUBURB_BOUNDARY_LAYER_IDS.fill, { point: { x: 25, y: 25 } });
      await act(async () => {
        raf.flushNextFrame();
      });
      assert.strictEqual(map.queryCalls.length, 1);

      // Queue another mousemove, then immediately fire mouseleave before the frame runs.
      map.emitLayerEvent('mousemove', SUBURB_BOUNDARY_LAYER_IDS.fill, { point: { x: 30, y: 30 } });
      assert.strictEqual(raf.pendingCount(), 1);

      map.emitLayerEvent('mouseleave', SUBURB_BOUNDARY_LAYER_IDS.fill);

      assert.strictEqual(raf.cancelledCount, 1, 'mouseleave must cancel pending animation frame');
      assert.strictEqual(raf.pendingCount(), 0, 'no animation frame may remain queued after mouseleave');

      await act(async () => {
        raf.flushNextFrame();
      });
      assert.strictEqual(map.queryCalls.length, 1, 'cancelled frame must not run queryRenderedFeatures');
      assert.ok(
        map.featureStateCalls.some((c) => c.target.id === 1 && c.state.hover === false),
        'mouseleave must clear active ward hover state'
      );
      assert.deepStrictEqual(map.filterCalls.at(-1), {
        layerId: SUBURB_BOUNDARY_LAYER_IDS.hover,
        filter: ['==', ['get', 'WARD_NAME'], ''],
      });
    });
  });

  it('cancels queued rAF and removes all 3 listeners on unmount', async () => {
    await withMountedLayer(async ({ map, raf, unmount }) => {
      map.queryResolver = () => [{ id: 1, properties: { OBJECTID: 1, WARD_NAME: 'Ward 1', WARD_YEAR: 2026 } }];

      map.emitLayerEvent('mousemove', SUBURB_BOUNDARY_LAYER_IDS.fill, { point: { x: 25, y: 25 } });
      assert.strictEqual(raf.pendingCount(), 1);

      await unmount();

      assert.strictEqual(raf.cancelledCount, 1, 'unmount must cancel pending animation frame');
      assert.strictEqual(raf.pendingCount(), 0);
      assert.strictEqual(
        map.layerOffCalls.length,
        3,
        'unmount must detach mousemove, click, and mouseleave listeners'
      );

      raf.flushNextFrame();
      assert.strictEqual(map.queryCalls.length, 0, 'no queryRenderedFeatures call may run after unmount');
    });
  });

  it('guards against removed layers if the fill layer disappears before the rAF callback executes', async () => {
    await withMountedLayer(async ({ map, raf }) => {
      map.queryResolver = () => [{ id: 1, properties: { OBJECTID: 1, WARD_NAME: 'Ward 1', WARD_YEAR: 2026 } }];

      map.emitLayerEvent('mousemove', SUBURB_BOUNDARY_LAYER_IDS.fill, { point: { x: 25, y: 25 } });
      map.removeLayer(SUBURB_BOUNDARY_LAYER_IDS.fill);

      await act(async () => {
        raf.flushNextFrame();
      });

      assert.strictEqual(
        map.queryCalls.length,
        0,
        'rAF callback must skip queryRenderedFeatures when fill layer is no longer mounted'
      );
    });
  });

  it('preserves click selection, scope sync with uppercase OBJECTID, and capewise:suburb-selected CustomEvent dispatch', async () => {
    await withMountedLayer(async ({ map }) => {
      map.queryResolver = () => [{ id: 2, properties: { OBJECTID: 2, WARD_NAME: 'Ward 2', WARD_YEAR: 2026 } }];

      // Initial scope sync must use uppercase OBJECTID (1 and 2), never 'ward-undefined'.
      assert.ok(
        map.featureStateCalls.some((c) => c.target.id === 1 && c.state.selected === false),
        'scope sync must target numeric OBJECTID 1'
      );
      assert.ok(
        map.featureStateCalls.some((c) => c.target.id === 2 && c.state.selected === false),
        'scope sync must target numeric OBJECTID 2'
      );
      assert.ok(
        !map.featureStateCalls.some((c) => String(c.target.id).includes('undefined')),
        'feature-state calls must never contain undefined ids'
      );

      let receivedDetail: unknown = null;
      map.getContainer().addEventListener('capewise:suburb-selected', (ev) => {
        receivedDetail = (ev as CustomEvent).detail;
      });

      await act(async () => {
        map.emitLayerEvent('click', SUBURB_BOUNDARY_LAYER_IDS.fill, {
          point: { x: 150, y: 50 },
          lngLat: { lng: 18.47, lat: -33.92 },
        });
      });

      assert.ok(
        map.featureStateCalls.some((c) => c.target.id === 2 && c.state.selected === true),
        'click must mark feature state selected: true using promoted OBJECTID'
      );
      assert.deepStrictEqual(receivedDetail, {
        suburbName: 'Ward 2',
        objectId: 2,
        lngLat: { lng: 18.47, lat: -33.92 },
      });
    });
  });
});
