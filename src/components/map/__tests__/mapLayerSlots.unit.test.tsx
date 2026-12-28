/**
 * ============================================================
 * FILE: src/components/map/__tests__/mapLayerSlots.unit.test.tsx
 * PURPOSE:
 *   Unit and regression test suite for MapLibre permanent slot anchor
 *   layers (`capewise-slot-raster`, `capewise-slot-overlay`,
 *   `capewise-slot-buffer`, `capewise-slot-selection`) and guarded
 *   `beforeId` bindings across MapPage and child layer components.
 *
 * RESPONSIBILITIES:
 *   - Verify the four slot anchor IDs mount in ascending cartographic
 *     order with empty GeoJSON FeatureCollection and fill-opacity: 0
 *   - Verify toggling hybrid labels, project masks, hillshade, and
 *     historical aerial rasters after parcel selection leaves
 *     selected-erf-line, capewise-selection-line, and DrawControl
 *     layers above them in map.getStyle().layers
 *   - Verify loading imported GeoJSON, injected open data, buffer-source,
 *     planning isochrones, and planning floodlines after initial mount
 *     places every layer below capewise-slot-selection and DrawControl
 *   - Verify resolveSlotBeforeId guards against missing slot anchors
 *     during rapid basemap/style switches without throwing
 *   - Verify MapPage.tsx static JSX ordering, removal of duplicate
 *     selection-highlight-src, and preserved lazy Suspense boundaries
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (`npm run test:all`).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server
 *   - @/components/map/mapLayerSlots
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation for MapLibre slot anchor layers.
 *
 * AI AGENT NOTES:
 *   - Runs in Node via tsx without requiring a browser or WebGL context.
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- synthetic MapLibre style stack test double */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  EMPTY_SLOT_FEATURE_COLLECTION,
  MAP_SLOT_ANCHOR_LAYERS,
  MAP_SLOT_ANCHOR_SOURCE_ID,
  MAP_SLOT_IDS,
  MAP_SLOT_ORDER,
  MapSlotAnchors,
  SLOT_ANCHOR_PAINT,
  isSlotAnchorId,
  resolveSlotBeforeId,
} from '@/components/map/mapLayerSlots';

interface SimulatedLayer {
  id: string;
  type: string;
  source?: string;
  paint?: Record<string, unknown>;
}

/**
 * Minimal faithful MapLibre style stack test double implementing addLayer(layer, beforeId),
 * removeLayer(id), getLayer(id), and getStyle(). Throws if beforeId does not exist,
 * matching MapLibre GL JS runtime semantics.
 */
function createSimulatedMap(initialLayers: SimulatedLayer[] = []) {
  const layers: SimulatedLayer[] = [...initialLayers];

  const map = {
    getLayer(id: string) {
      return layers.find((l) => l.id === id);
    },
    addLayer(layer: SimulatedLayer, beforeId?: string) {
      if (layers.some((l) => l.id === layer.id)) {
        throw new Error(`Layer with id "${layer.id}" already exists on this document.`);
      }
      if (beforeId !== undefined) {
        const idx = layers.findIndex((l) => l.id === beforeId);
        if (idx === -1) {
          throw new Error(`Layer with id "${beforeId}" does not exist on this document.`);
        }
        layers.splice(idx, 0, layer);
      } else {
        layers.push(layer);
      }
    },
    removeLayer(id: string) {
      const idx = layers.findIndex((l) => l.id === id);
      if (idx !== -1) layers.splice(idx, 1);
    },
    resetStyle(nextLayers: SimulatedLayer[]) {
      layers.length = 0;
      layers.push(...nextLayers);
    },
    getStyle() {
      return { layers: [...layers] };
    },
  };

  return map;
}

describe('MapLibre slot anchor layers contract', () => {
  it('mounts the four invisible non-interactive slot anchors in ascending cartographic order', () => {
    assert.deepEqual(MAP_SLOT_ORDER, [
      'capewise-slot-raster',
      'capewise-slot-overlay',
      'capewise-slot-buffer',
      'capewise-slot-selection',
    ]);
    assert.deepEqual(EMPTY_SLOT_FEATURE_COLLECTION, {
      type: 'FeatureCollection',
      features: [],
    });
    assert.deepEqual(SLOT_ANCHOR_PAINT, { 'fill-opacity': 0 });

    const mountedSources: Array<{ id: string; type: string; data: unknown }> = [];
    const mountedLayers: Array<{ id: string; type: string; paint: unknown }> = [];

    const MockSource: React.FC<any> = ({ id, type, data, children }) => {
      mountedSources.push({ id, type, data });
      return React.createElement('div', { 'data-source': id }, children);
    };
    const MockLayer: React.FC<any> = ({ id, type, paint }) => {
      mountedLayers.push({ id, type, paint });
      return null;
    };

    renderToStaticMarkup(
      React.createElement(MapSlotAnchors, {
        SourceComponent: MockSource,
        LayerComponent: MockLayer,
      })
    );

    assert.equal(mountedSources.length, 1);
    assert.equal(mountedSources[0].id, MAP_SLOT_ANCHOR_SOURCE_ID);
    assert.equal(mountedSources[0].type, 'geojson');
    assert.deepEqual(mountedSources[0].data, EMPTY_SLOT_FEATURE_COLLECTION);

    assert.deepEqual(
      mountedLayers.map((l) => l.id),
      [
        'capewise-slot-raster',
        'capewise-slot-overlay',
        'capewise-slot-buffer',
        'capewise-slot-selection',
      ]
    );
    for (const layer of mountedLayers) {
      assert.equal(layer.type, 'fill');
      assert.deepEqual(layer.paint, { 'fill-opacity': 0 });
    }
  });

  it('keeps selected-erf-line, capewise-selection-line, and DrawControl above toggled rasters and project mask', () => {
    const map = createSimulatedMap([
      { id: 'background', type: 'background' },
      ...MAP_SLOT_ANCHOR_LAYERS,
    ]);

    // Initial mount: basemap, cadastre, selection, and DrawControl
    map.addLayer(
      { id: 'open-mapgl-basemap-layer', type: 'raster' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.RASTER)
    );
    map.addLayer(
      { id: 'layer-erf_boundaries-line', type: 'line' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.OVERLAY)
    );
    map.addLayer(
      { id: 'capewise-selection-fill', type: 'fill' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.SELECTION)
    );
    map.addLayer(
      { id: 'capewise-selection-line', type: 'line' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.SELECTION)
    );
    map.addLayer(
      { id: 'selected-erf-fill', type: 'fill' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.SELECTION)
    );
    map.addLayer(
      { id: 'selected-erf-line', type: 'line' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.SELECTION)
    );
    // DrawControl mounts above capewise-slot-selection (no beforeId)
    map.addLayer({ id: 'gl-draw-polygon-fill.cold', type: 'fill' });
    map.addLayer({ id: 'gl-draw-point-active.hot', type: 'circle' });

    // Runtime toggles AFTER parcel selection
    map.addLayer(
      { id: 'open-mapgl-hybrid-labels-layer', type: 'raster' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.RASTER)
    );
    map.addLayer(
      { id: 'project-mask-layer', type: 'fill' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.OVERLAY)
    );
    map.addLayer(
      { id: 'hillshade-layer', type: 'hillshade' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.RASTER)
    );
    map.addLayer(
      { id: 'ee-historical-layer-2020', type: 'raster' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.RASTER)
    );

    const order = map.getStyle().layers.map((l) => l.id);
    const idx = (id: string) => order.indexOf(id);

    // Toggled rasters stay below capewise-slot-raster and below vector overlays
    for (const rasterId of [
      'open-mapgl-basemap-layer',
      'open-mapgl-hybrid-labels-layer',
      'hillshade-layer',
      'ee-historical-layer-2020',
    ]) {
      assert.ok(idx(rasterId) < idx(MAP_SLOT_IDS.RASTER), `${rasterId} must stay below raster slot`);
      assert.ok(idx(rasterId) < idx('layer-erf_boundaries-line'), `${rasterId} must stay below cadastre`);
    }

    // Project mask stays in overlay band, below buffer & selection
    assert.ok(idx('project-mask-layer') > idx(MAP_SLOT_IDS.RASTER));
    assert.ok(idx('project-mask-layer') < idx(MAP_SLOT_IDS.OVERLAY));

    // Selection fills paint under selection outlines, and all selections stay above rasters/masks and below DrawControl
    assert.ok(idx('selected-erf-fill') < idx('selected-erf-line'));
    assert.ok(idx('capewise-selection-fill') < idx('capewise-selection-line'));
    for (const toggled of [
      'open-mapgl-hybrid-labels-layer',
      'project-mask-layer',
      'hillshade-layer',
      'ee-historical-layer-2020',
    ]) {
      assert.ok(idx('selected-erf-line') > idx(toggled), `selected-erf-line must stay above ${toggled}`);
      assert.ok(idx('capewise-selection-line') > idx(toggled), `capewise-selection-line must stay above ${toggled}`);
      assert.ok(idx('gl-draw-polygon-fill.cold') > idx(toggled), `DrawControl must stay above ${toggled}`);
    }
    assert.ok(idx('selected-erf-line') < idx(MAP_SLOT_IDS.SELECTION));
    assert.ok(idx(MAP_SLOT_IDS.SELECTION) < idx('gl-draw-polygon-fill.cold'));
    assert.ok(idx('gl-draw-polygon-fill.cold') < idx('gl-draw-point-active.hot'));
  });

  it('places dynamically loaded imported, open-data, planning, and buffer layers below selection and DrawControl', () => {
    const map = createSimulatedMap([
      { id: 'background', type: 'background' },
      ...MAP_SLOT_ANCHOR_LAYERS,
    ]);

    // Selection + DrawControl already mounted
    map.addLayer(
      { id: 'selected-erf-line', type: 'line' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.SELECTION)
    );
    map.addLayer({ id: 'gl-draw-polygon-stroke-active.hot', type: 'line' });

    // Dynamically load overlays & buffer AFTER initial mount
    map.addLayer(
      { id: 'imported-fill-1', type: 'fill' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.OVERLAY)
    );
    map.addLayer(
      { id: 'imported-line-1', type: 'line' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.OVERLAY)
    );
    map.addLayer(
      { id: 'injected-opendata-fill-zoning', type: 'fill' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.OVERLAY)
    );
    map.addLayer(
      { id: 'planning-isochrones-fill', type: 'fill' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.OVERLAY)
    );
    map.addLayer(
      { id: 'planning-floodlines-fill', type: 'fill' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.OVERLAY)
    );
    map.addLayer(
      { id: 'suburb-choropleth-medianValueZar', type: 'fill' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.OVERLAY)
    );
    map.addLayer(
      { id: 'buffer-fill', type: 'fill' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.BUFFER)
    );
    map.addLayer(
      { id: 'buffer-line', type: 'line' },
      resolveSlotBeforeId(map, MAP_SLOT_IDS.BUFFER)
    );

    const order = map.getStyle().layers.map((l) => l.id);
    const idx = (id: string) => order.indexOf(id);

    const dynamicOverlayIds = [
      'imported-fill-1',
      'imported-line-1',
      'injected-opendata-fill-zoning',
      'planning-isochrones-fill',
      'planning-floodlines-fill',
      'suburb-choropleth-medianValueZar',
    ];
    for (const id of dynamicOverlayIds) {
      assert.ok(idx(id) < idx(MAP_SLOT_IDS.OVERLAY), `${id} must be below overlay slot`);
      assert.ok(idx(id) < idx('buffer-fill'), `${id} must be below buffer layers`);
      assert.ok(idx(id) < idx(MAP_SLOT_IDS.SELECTION), `${id} must be below selection slot`);
      assert.ok(idx(id) < idx('gl-draw-polygon-stroke-active.hot'), `${id} must be below DrawControl`);
    }

    assert.ok(idx('buffer-fill') > idx(MAP_SLOT_IDS.OVERLAY));
    assert.ok(idx('buffer-fill') < idx('buffer-line'));
    assert.ok(idx('buffer-line') < idx(MAP_SLOT_IDS.BUFFER));
    assert.ok(idx('buffer-line') < idx('selected-erf-line'));
    assert.ok(idx('selected-erf-line') < idx(MAP_SLOT_IDS.SELECTION));
    assert.ok(idx(MAP_SLOT_IDS.SELECTION) < idx('gl-draw-polygon-stroke-active.hot'));
  });

  it('guards dynamic beforeId against missing slot anchors during rapid basemap/style switches', () => {
    const map = createSimulatedMap([{ id: 'background', type: 'background' }]);
    const mapRef = { current: { getMap: () => map } };

    // Anchor missing mid-style switch -> resolves to undefined and never throws on addLayer
    assert.equal(resolveSlotBeforeId(mapRef, MAP_SLOT_IDS.RASTER), undefined);
    assert.equal(resolveSlotBeforeId(mapRef, MAP_SLOT_IDS.OVERLAY), undefined);
    assert.equal(resolveSlotBeforeId(mapRef, MAP_SLOT_IDS.BUFFER), undefined);
    assert.equal(resolveSlotBeforeId(mapRef, MAP_SLOT_IDS.SELECTION), undefined);

    assert.doesNotThrow(() => {
      map.addLayer(
        { id: 'open-mapgl-basemap-layer', type: 'raster' },
        resolveSlotBeforeId(mapRef, MAP_SLOT_IDS.RASTER)
      );
    });

    // Rejects arbitrary sibling data-layer IDs (only permanent slot anchor IDs are valid)
    assert.equal(isSlotAnchorId('open-mapgl-basemap-layer'), false);
    assert.equal(
      resolveSlotBeforeId(mapRef, 'open-mapgl-basemap-layer' as any),
      undefined
    );

    // Rapid basemap / theme switches across satellite, hybrid, terrain, streets, dark
    for (const mode of ['satellite', 'hybrid', 'terrain', 'streets', 'dark'] as const) {
      map.resetStyle([{ id: 'background', type: 'background' }, ...MAP_SLOT_ANCHOR_LAYERS]);
      assert.equal(resolveSlotBeforeId(mapRef, MAP_SLOT_IDS.RASTER), MAP_SLOT_IDS.RASTER);
      map.addLayer(
        { id: `basemap-${mode}`, type: 'raster' },
        resolveSlotBeforeId(mapRef, MAP_SLOT_IDS.RASTER)
      );
      if (mode === 'hybrid') {
        map.addLayer(
          { id: 'open-mapgl-hybrid-labels-layer', type: 'raster' },
          resolveSlotBeforeId(mapRef, MAP_SLOT_IDS.RASTER)
        );
      }
      const ids = map.getStyle().layers.map((l) => l.id);
      assert.ok(ids.indexOf(`basemap-${mode}`) < ids.indexOf(MAP_SLOT_IDS.RASTER));
    }

    // Handles null/undefined/disposed map safely
    assert.equal(resolveSlotBeforeId(null, MAP_SLOT_IDS.OVERLAY), undefined);
    assert.equal(resolveSlotBeforeId(undefined, MAP_SLOT_IDS.OVERLAY), undefined);
    assert.equal(
      resolveSlotBeforeId(
        {
          getLayer() {
            throw new Error('Map has been removed');
          },
        },
        MAP_SLOT_IDS.OVERLAY
      ),
      undefined
    );
  });

  it('enforces five-band JSX order, single parcel selection mount, and preserved Suspense boundaries in MapPage.tsx', () => {
    const mapPagePath = path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx');
    const source = fs.readFileSync(mapPagePath, 'utf8');

    // Duplicate selection-highlight-src removed
    assert.equal(source.includes('id="selection-highlight-src"'), false);
    assert.equal(source.includes('id="selection-highlight-layer"'), false);
    assert.equal(source.includes('id="selection-highlight-fill"'), false);

    // Permanent slot anchors mounted
    assert.ok(source.includes('<MapSlotAnchors SourceComponent={Source} LayerComponent={Layer} />'));

    // Five-band JSX mount order inside isMapReady
    const anchorsIdx = source.indexOf('<MapSlotAnchors SourceComponent={Source} LayerComponent={Layer} />');
    const rasterIdx = source.indexOf('id="open-mapgl-basemap-layer"');
    const projectMaskIdx = source.indexOf('id="project-mask-layer"');
    const sourceManagerIdx = source.indexOf('<SourceManager');
    const importedIdx = source.indexOf('id={`imported-fill-${layer.id}`}');
    const bufferIdx = source.indexOf('id="buffer-fill"');
    const parametricBufferIdx = source.indexOf('<ParametricBufferLayers');
    const hoverIdx = source.indexOf('<ParcelHoverHighlightLayer');
    const selectionLayersIdx = source.indexOf('<SelectionHighlightLayers');
    const selectedErfFillIdx = source.indexOf('id="selected-erf-fill"');
    const selectedErfLineIdx = source.indexOf('id="selected-erf-line"');
    const drawControlIdx = source.indexOf('<DrawControl');
    const drawingAnnotationsIdx = source.indexOf('id="drawing-annotation-images"');

    assert.ok(anchorsIdx > 0 && anchorsIdx < rasterIdx, 'MapSlotAnchors must precede raster layers');
    assert.ok(rasterIdx < projectMaskIdx, 'Raster band must precede project-mask-layer');
    assert.ok(projectMaskIdx < sourceManagerIdx, 'Project mask must be in overlay band');
    assert.ok(sourceManagerIdx < importedIdx, 'Imported layers must be in overlay band');
    assert.ok(importedIdx < bufferIdx, 'Overlay band must precede buffer band');
    assert.ok(parametricBufferIdx < hoverIdx, 'Buffer band must precede selection/hover band');
    assert.ok(bufferIdx < selectionLayersIdx, 'buffer-source must precede SelectionHighlightLayers');
    assert.ok(selectionLayersIdx < selectedErfFillIdx);
    assert.ok(selectedErfFillIdx < selectedErfLineIdx, 'selected-erf-fill must paint under selected-erf-line');
    assert.ok(selectedErfLineIdx < drawControlIdx, 'Selection band must precede DrawControl');
    assert.ok(drawControlIdx < drawingAnnotationsIdx, 'DrawControl and drawing annotations stay in top band');

    // Lazy Suspense boundaries preserved
    for (const component of [
      'SourceManager',
      'ActiveVectorLayer',
      'ParametricBufferLayers',
      'SelectionHighlightLayers',
      'DrawControl',
    ]) {
      const pattern = new RegExp(`<Suspense[^>]*>[\\s\\S]{0,120}<${component}\\b`);
      assert.ok(pattern.test(source), `Lazy <Suspense> boundary must be preserved for ${component}`);
    }
  });
});
