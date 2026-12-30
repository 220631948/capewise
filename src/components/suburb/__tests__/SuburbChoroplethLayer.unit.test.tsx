/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbChoroplethLayer.unit.test.tsx
 * PURPOSE:
 *   Unit and component-mount tests for SuburbChoroplethLayer and its MapLibre
 *   fill-color expression builder.
 *
 * RESPONSIBILITIES:
 *   - Verify buildChoroplethFillColorExpression styles on `['get', 'value']`
 *     with strictly ascending stops, a neutral faint fallback for null/non-numeric
 *     suburbs, and a single scale color when min === max or all values are null
 *   - Mount SuburbChoroplethLayer with jsdom + createRoot + mock mapRef to assert
 *     addSource payloads, addLayer fill-color paint specs, source setData updates,
 *     and empty-dataset / unmount cleanup
 *   - Guard against missing-geometry features and Null Island [0, 0] fabrication
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:module (registerHooks for CSS stub)
 *   - jsdom, react, react-dom/client
 *   - ../SuburbChoroplethLayer
 *
 * CHANGE NOTES:
 *   - 2026-11-27: Created after the layer was found emitting a Point at [0,0] for
 *     every suburb.
 *   - 2026-12-30: Replaced the local helper test with real imports of
 *     SuburbChoroplethLayer and buildChoroplethFillColorExpression, mounting the
 *     component against a mock mapRef to verify addSource, addLayer fill-color
 *     expressions, null fallback, equal min/max handling, and cleanup.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

// Stub CSS imports (maplibre-gl/dist/maplibre-gl.css) under Node ESM/tsx.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

const {
  SuburbChoroplethLayer,
  buildChoroplethFillColorExpression,
  CHOROPLETH_MISSING_FILL_COLOR,
} = await import('../SuburbChoroplethLayer');
import type { SuburbChoroplethFeature } from '../SuburbChoroplethLayer';

/** Square polygon around the Cape Town CBD in EPSG:4326 [lng, lat] order. */
function cbdPolygon(lngOffset = 0): GeoJSON.Polygon {
  return {
    type: 'Polygon',
    coordinates: [[
      [18.41 + lngOffset, -33.93],
      [18.42 + lngOffset, -33.93],
      [18.42 + lngOffset, -33.92],
      [18.41 + lngOffset, -33.92],
      [18.41 + lngOffset, -33.93],
    ]],
  };
}

function makeFeature(
  suburb: string,
  value: number | null,
  metric = 'medianValueZar',
  geometry: GeoJSON.Polygon | null = cbdPolygon(),
): SuburbChoroplethFeature {
  return {
    properties: {
      suburb,
      metric,
      value,
      provenanceBadge: value == null ? null : 'CCT Open Data Portal — municipal valuation roll GV2025',
    },
    geometry: geometry as GeoJSON.Polygon,
  };
}

interface MockSource {
  id: string;
  spec: { type: string; data: GeoJSON.FeatureCollection };
  setDataCalls: GeoJSON.FeatureCollection[];
  setData: (data: GeoJSON.FeatureCollection) => void;
}

interface MockLayerSpec {
  id: string;
  type: string;
  source: string;
  paint: Record<string, unknown>;
}

function createMockMap() {
  const sources = new Map<string, MockSource>();
  const layers = new Map<string, MockLayerSpec>();
  const addSourceCalls: Array<{ id: string; spec: { type: string; data: GeoJSON.FeatureCollection } }> = [];
  const addLayerCalls: MockLayerSpec[] = [];
  const removeLayerCalls: string[] = [];
  const removeSourceCalls: string[] = [];
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();

  const map = {
    getSource(id: string) {
      return sources.get(id);
    },
    addSource(id: string, spec: { type: string; data: GeoJSON.FeatureCollection }) {
      const entry: MockSource = {
        id,
        spec,
        setDataCalls: [],
        setData(data: GeoJSON.FeatureCollection) {
          entry.spec = { ...entry.spec, data };
          entry.setDataCalls.push(data);
        },
      };
      sources.set(id, entry);
      addSourceCalls.push({ id, spec });
    },
    removeSource(id: string) {
      sources.delete(id);
      removeSourceCalls.push(id);
    },
    getLayer(id: string) {
      return layers.get(id);
    },
    addLayer(spec: MockLayerSpec) {
      layers.set(spec.id, spec);
      addLayerCalls.push(spec);
    },
    removeLayer(id: string) {
      layers.delete(id);
      removeLayerCalls.push(id);
    },
    on(event: string, layerId: string, fn: (...args: unknown[]) => void) {
      const key = `${event}:${layerId}`;
      listeners.set(key, [...(listeners.get(key) ?? []), fn]);
    },
    off(event: string, layerId: string, fn: (...args: unknown[]) => void) {
      const key = `${event}:${layerId}`;
      listeners.set(key, (listeners.get(key) ?? []).filter((f) => f !== fn));
    },
    queryRenderedFeatures() {
      return [];
    },
    getCanvas() {
      return { style: { cursor: '' } };
    },
  };

  const mapRef = { current: { getMap: () => map } };

  return {
    map,
    mapRef,
    sources,
    layers,
    addSourceCalls,
    addLayerCalls,
    removeLayerCalls,
    removeSourceCalls,
  };
}

interface DomHarness {
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('buildChoroplethFillColorExpression', () => {
  test('emits a case + interpolate expression keyed on value with strictly ascending stops and null fallback', () => {
    const expr = buildChoroplethFillColorExpression(
      [
        makeFeature('Woodstock', 1_000_000),
        makeFeature('Camps Bay', 9_000_000),
        makeFeature('Unvalued Suburb', null),
      ],
      'medianValueZar',
    );

    assert.strictEqual(expr[0], 'case');
    assert.deepStrictEqual(expr[1], ['==', ['typeof', ['get', 'value']], 'number']);
    assert.strictEqual(expr[3], CHOROPLETH_MISSING_FILL_COLOR);

    const interp = expr[2] as unknown[];
    assert.ok(Array.isArray(interp), 'expected interpolate expression for multi-value range');
    assert.strictEqual(interp[0], 'interpolate');
    assert.deepStrictEqual(interp[1], ['linear']);
    assert.deepStrictEqual(interp[2], ['get', 'value']);

    const stopPairs = interp.slice(3);
    assert.strictEqual(stopPairs.length, 18, 'expected 9 value/color pairs');
    const stopKeys: number[] = [];
    for (let i = 0; i < stopPairs.length; i += 2) {
      assert.strictEqual(typeof stopPairs[i], 'number');
      assert.strictEqual(typeof stopPairs[i + 1], 'string');
      stopKeys.push(stopPairs[i] as number);
    }
    assert.strictEqual(stopKeys[0], 1_000_000);
    assert.strictEqual(stopKeys[stopKeys.length - 1], 9_000_000);
    for (let i = 1; i < stopKeys.length; i++) {
      assert.ok(
        stopKeys[i] > stopKeys[i - 1],
        `stop keys must be strictly ascending: ${stopKeys[i - 1]} >= ${stopKeys[i]}`,
      );
    }
  });

  test('emits a single scale color instead of duplicate stop keys when min equals max', () => {
    const expr = buildChoroplethFillColorExpression(
      [
        makeFeature('Suburb A', 2_500_000),
        makeFeature('Suburb B', 2_500_000),
        makeFeature('Unvalued', null),
      ],
      'medianValueZar',
    );

    assert.strictEqual(expr[0], 'case');
    assert.deepStrictEqual(expr[1], ['==', ['typeof', ['get', 'value']], 'number']);
    assert.strictEqual(typeof expr[2], 'string', 'single-value domain must emit a single color string');
    assert.notStrictEqual(expr[2], CHOROPLETH_MISSING_FILL_COLOR);
    assert.strictEqual(expr[3], CHOROPLETH_MISSING_FILL_COLOR);
  });

  test('emits a valid case expression without interpolate when all features have value: null', () => {
    const expr = buildChoroplethFillColorExpression(
      [
        makeFeature('Suburb A', null),
        makeFeature('Suburb B', null),
      ],
      'zarPerSqm',
    );

    assert.strictEqual(expr[0], 'case');
    assert.deepStrictEqual(expr[1], ['==', ['typeof', ['get', 'value']], 'number']);
    assert.strictEqual(typeof expr[2], 'string');
    assert.strictEqual(expr[3], CHOROPLETH_MISSING_FILL_COLOR);
  });
});

describe('SuburbChoroplethLayer component mount', () => {
  test('adds GeoJSON source without null-geometry features and styles fill-color from value', async () => {
    const mock = createMockMap();
    const features: SuburbChoroplethFeature[] = [
      makeFeature('Cape Town CBD', 2_000_000, 'medianValueZar', cbdPolygon(0)),
      makeFeature('Camps Bay', 10_000_000, 'medianValueZar', cbdPolygon(0.02)),
      makeFeature('Unvalued Suburb', null, 'medianValueZar', cbdPolygon(0.04)),
      makeFeature('Missing Geometry', 3_000_000, 'medianValueZar', null),
    ];

    await withDom(async ({ mount }) => {
      await mount(
        React.createElement(SuburbChoroplethLayer, {
          features,
          metric: 'medianValueZar',
          mapRef: mock.mapRef,
        }),
      );

      assert.strictEqual(mock.addSourceCalls.length, 1);
      const addedSource = mock.addSourceCalls[0];
      assert.strictEqual(addedSource.id, 'suburb-choropleth-source-medianValueZar');
      assert.strictEqual(addedSource.spec.type, 'geojson');
      assert.strictEqual(addedSource.spec.data.features.length, 3);

      // Geometry guard: missing-geometry feature dropped, no Null Island [0, 0], EPSG:4326 [lng, lat]
      const emittedSuburbs = addedSource.spec.data.features.map((f) => f.properties?.suburb);
      assert.deepStrictEqual(emittedSuburbs, ['Cape Town CBD', 'Camps Bay', 'Unvalued Suburb']);
      for (const f of addedSource.spec.data.features) {
        const ring = (f.geometry as GeoJSON.Polygon).coordinates[0];
        const [lng, lat] = ring[0];
        assert.ok(!(lng === 0 && lat === 0), 'a feature was emitted at Null Island');
        assert.ok(lng > 0 && lat < 0, 'coordinates must remain EPSG:4326 [lng, lat] for Cape Town');
      }

      // Layer paint spec must use case + interpolate on ['get', 'value'], never legacy { property: metric }
      assert.strictEqual(mock.addLayerCalls.length, 1);
      const addedLayer = mock.addLayerCalls[0];
      assert.strictEqual(addedLayer.id, 'suburb-choropleth-medianValueZar');
      assert.strictEqual(addedLayer.type, 'fill');
      assert.strictEqual(addedLayer.source, 'suburb-choropleth-source-medianValueZar');
      const fillColor = addedLayer.paint['fill-color'];
      assert.ok(Array.isArray(fillColor), 'fill-color must be a MapLibre expression array');
      assert.strictEqual(fillColor[0], 'case');
      assert.deepStrictEqual(fillColor[1], ['==', ['typeof', ['get', 'value']], 'number']);
      assert.strictEqual((fillColor[2] as unknown[])[0], 'interpolate');
      assert.strictEqual(fillColor[3], CHOROPLETH_MISSING_FILL_COLOR);
    });
  });

  test('handles equal min/max values and all-null datasets without duplicate stops', async () => {
    const mock = createMockMap();

    await withDom(async ({ mount }) => {
      // Single identical value across valued suburbs
      await mount(
        React.createElement(SuburbChoroplethLayer, {
          features: [
            makeFeature('Suburb A', 500, 'propertyCount', cbdPolygon(0)),
            makeFeature('Suburb B', 500, 'propertyCount', cbdPolygon(0.02)),
          ],
          metric: 'propertyCount',
          mapRef: mock.mapRef,
        }),
      );

      assert.strictEqual(mock.addLayerCalls.length, 1);
      const equalPaint = mock.addLayerCalls[0].paint['fill-color'] as unknown[];
      assert.strictEqual(equalPaint[0], 'case');
      assert.strictEqual(typeof equalPaint[2], 'string');
      assert.strictEqual(equalPaint[3], CHOROPLETH_MISSING_FILL_COLOR);

      // Re-render with all-null dataset (updates existing source via setData)
      await mount(
        React.createElement(SuburbChoroplethLayer, {
          features: [
            makeFeature('Suburb A', null, 'propertyCount', cbdPolygon(0)),
            makeFeature('Suburb B', null, 'propertyCount', cbdPolygon(0.02)),
          ],
          metric: 'propertyCount',
          mapRef: mock.mapRef,
        }),
      );

      const latestLayer = mock.addLayerCalls[mock.addLayerCalls.length - 1];
      const nullPaint = latestLayer.paint['fill-color'] as unknown[];
      assert.strictEqual(nullPaint[0], 'case');
      assert.strictEqual(typeof nullPaint[2], 'string');
      assert.strictEqual(nullPaint[3], CHOROPLETH_MISSING_FILL_COLOR);
    });
  });

  test('removes stale layer and source when dataset becomes empty and on unmount', async () => {
    const mock = createMockMap();

    await withDom(async ({ mount, unmount }) => {
      await mount(
        React.createElement(SuburbChoroplethLayer, {
          features: [makeFeature('Cape Town CBD', 3_000_000, 'medianValueZar', cbdPolygon())],
          metric: 'medianValueZar',
          mapRef: mock.mapRef,
        }),
      );

      assert.ok(mock.layers.has('suburb-choropleth-medianValueZar'));
      assert.ok(mock.sources.has('suburb-choropleth-source-medianValueZar'));

      // Transition to empty dataset: stale layer and source must be removed
      await mount(
        React.createElement(SuburbChoroplethLayer, {
          features: [],
          metric: 'medianValueZar',
          mapRef: mock.mapRef,
        }),
      );

      assert.strictEqual(mock.layers.has('suburb-choropleth-medianValueZar'), false);
      assert.strictEqual(mock.sources.has('suburb-choropleth-source-medianValueZar'), false);
      assert.ok(mock.removeLayerCalls.includes('suburb-choropleth-medianValueZar'));
      assert.ok(mock.removeSourceCalls.includes('suburb-choropleth-source-medianValueZar'));

      // Re-populate and unmount to confirm cleanup on unmount
      await mount(
        React.createElement(SuburbChoroplethLayer, {
          features: [makeFeature('Cape Town CBD', 3_000_000, 'medianValueZar', cbdPolygon())],
          metric: 'medianValueZar',
          mapRef: mock.mapRef,
        }),
      );
      assert.ok(mock.layers.has('suburb-choropleth-medianValueZar'));

      await unmount();
      assert.strictEqual(mock.layers.has('suburb-choropleth-medianValueZar'), false);
      assert.strictEqual(mock.sources.has('suburb-choropleth-source-medianValueZar'), false);
    });
  });
});
