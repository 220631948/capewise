/**
 * ============================================================
 * FILE: src/components/map/__tests__/layerHierarchyRegistry.unit.test.ts
 * PURPOSE:
 *   Unit tests for the declarative five-tier cartographic layer registry
 *   and minimal move-plan calculator in src/components/map/layerHierarchyRegistry.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify deterministic tier classification for all known exact layer IDs
 *   - Verify dynamic prefix classification (ee-historical-layer-*, imported-*,
 *     injected-opendata-*, gl-draw-*, suburb-choropleth-*, etc.)
 *   - Verify unknown third-party/future overlay IDs fall back to Tier 1
 *   - Verify computeLayerMoves() returns zero moves on sorted stacks and
 *     minimal, stable moves on inverted stacks
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by npm run test:all (scripts/qa/run-discovered-tests.mjs).
 *
 * KEY ELEMENTS:
 *   - classifyLayerTier, isLayerOrderValid, computeLayerMoves tests
 *   - Helper applyMoves() simulating MapLibre map.moveLayer() semantics
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/components/map/layerHierarchyRegistry
 *
 * DATA FLOW:
 *   Input: Synthetic MapLibre style layer arrays
 *   Output: Assertions on tier classification and post-move layer order
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for layerHierarchyRegistry.
 *
 * AI AGENT NOTES:
 *   - Keep tests pure Node (no DOM or maplibre-gl required).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LAYER_TIER,
  EXACT_LAYER_TIERS,
  LAYER_TIER,
  classifyLayerTier,
  computeLayerMoves,
  isLayerOrderValid,
  type LayerMove,
  type StyleLayerDescriptor,
} from '@/components/map/layerHierarchyRegistry';

/** Simulates MapLibre GL map.moveLayer(id, targetLayerId) on a layer array. */
function applyMoves(
  initial: ReadonlyArray<StyleLayerDescriptor>,
  moves: ReadonlyArray<LayerMove>
): StyleLayerDescriptor[] {
  const layers = initial.map((l) => ({ ...l }));
  for (const move of moves) {
    const fromIdx = layers.findIndex((l) => l.id === move.id);
    assert.notEqual(fromIdx, -1, `Expected layer ${move.id} to exist`);
    const [item] = layers.splice(fromIdx, 1);
    if (move.targetLayerId === undefined) {
      layers.push(item);
    } else {
      const toIdx = layers.findIndex((l) => l.id === move.targetLayerId);
      assert.notEqual(toIdx, -1, `Expected target layer ${move.targetLayerId} to exist`);
      layers.splice(toIdx, 0, item);
    }
  }
  return layers;
}

describe('layerHierarchyRegistry — classifyLayerTier', () => {
  it('classifies all known exact layer IDs deterministically into tiers 0-4', () => {
    // Tier 0: rasters & terrain
    assert.equal(classifyLayerTier('background'), LAYER_TIER.RASTER);
    assert.equal(classifyLayerTier('open-mapgl-basemap-layer'), LAYER_TIER.RASTER);
    assert.equal(classifyLayerTier('open-mapgl-hybrid-labels-layer'), LAYER_TIER.RASTER);
    assert.equal(classifyLayerTier('hillshade-layer'), LAYER_TIER.RASTER);

    // Tier 1: vector overlays, masks, heatmaps, planning overlays
    assert.equal(classifyLayerTier('project-mask-layer'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('contours-lines'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('planning-isochrones-fill'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('planning-floodlines-line'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('land-use-layer'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('agent-scratchpad-fill'), LAYER_TIER.VECTOR_OVERLAY);

    // Tier 2: buffers
    assert.equal(classifyLayerTier('buffer-fill'), LAYER_TIER.BUFFER);
    assert.equal(classifyLayerTier('buffer-line'), LAYER_TIER.BUFFER);
    assert.equal(classifyLayerTier('geoprocessing-buffer-fill'), LAYER_TIER.BUFFER);
    assert.equal(classifyLayerTier('capewise-parametric-buffer-fill'), LAYER_TIER.BUFFER);
    assert.equal(classifyLayerTier('neighborhood-buffer-fill'), LAYER_TIER.BUFFER);

    // Tier 3: hover & selection highlights
    assert.equal(classifyLayerTier('hover-highlight-layer'), LAYER_TIER.SELECTION);
    assert.equal(classifyLayerTier('capewise-selection-fill'), LAYER_TIER.SELECTION);
    assert.equal(classifyLayerTier('capewise-selection-line'), LAYER_TIER.SELECTION);
    assert.equal(classifyLayerTier('selection-highlight-fill'), LAYER_TIER.SELECTION);
    assert.equal(classifyLayerTier('selection-highlight-layer'), LAYER_TIER.SELECTION);
    assert.equal(classifyLayerTier('selected-erf-fill'), LAYER_TIER.SELECTION);
    assert.equal(classifyLayerTier('selected-erf-line'), LAYER_TIER.SELECTION);
    assert.equal(classifyLayerTier('selected-erf-glow'), LAYER_TIER.SELECTION);
    assert.equal(classifyLayerTier('selected-erf-zoning-fill'), LAYER_TIER.SELECTION);

    // Tier 4: draw chrome & annotations
    assert.equal(classifyLayerTier('guide'), LAYER_TIER.DRAW_CHROME);
    assert.equal(classifyLayerTier('annotation-fill'), LAYER_TIER.DRAW_CHROME);
    assert.equal(classifyLayerTier('annotation-line'), LAYER_TIER.DRAW_CHROME);
    assert.equal(classifyLayerTier('annotation-label'), LAYER_TIER.DRAW_CHROME);
    assert.equal(classifyLayerTier('drawing-annotation-images'), LAYER_TIER.DRAW_CHROME);

    // Every entry in EXACT_LAYER_TIERS resolves to its declared value
    for (const [id, tier] of Object.entries(EXACT_LAYER_TIERS)) {
      assert.equal(classifyLayerTier(id), tier);
    }
  });

  it('classifies dynamic prefix patterns across all tiers', () => {
    assert.equal(classifyLayerTier('ee-historical-layer-2016'), LAYER_TIER.RASTER);
    assert.equal(classifyLayerTier('ee-historical-layer-2024'), LAYER_TIER.RASTER);

    assert.equal(classifyLayerTier('imported-fill-dataset-1'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('imported-line-dataset-1'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('imported-clusters-dataset-1'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('injected-opendata-fill-cct-parks'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('injected-opendata-circle-cct-schools'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('suburb-choropleth-medianValueZar'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('suburb-boundaries-fill'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('layer-erf_boundaries-fill'), LAYER_TIER.VECTOR_OVERLAY);

    assert.equal(classifyLayerTier('radius-buffer-500m'), LAYER_TIER.BUFFER);

    assert.equal(classifyLayerTier('gl-draw-polygon-fill-inactive.cold'), LAYER_TIER.DRAW_CHROME);
    assert.equal(classifyLayerTier('gl-draw-polygon-and-line-vertex-active.hot'), LAYER_TIER.DRAW_CHROME);
  });

  it('assigns unregistered third-party or future overlay IDs to Tier 1 by default', () => {
    assert.equal(DEFAULT_LAYER_TIER, LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('third-party-custom-vector-layer'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('future-zoning-plugin-fill', 'fill'), LAYER_TIER.VECTOR_OVERLAY);
    assert.equal(classifyLayerTier('unknown-custom-line', 'line'), LAYER_TIER.VECTOR_OVERLAY);
    // Unregistered raster/hillshade layers still stay below vectors
    assert.equal(classifyLayerTier('external-wms-tiles', 'raster'), LAYER_TIER.RASTER);
    assert.equal(classifyLayerTier('custom-dem-shade', 'hillshade'), LAYER_TIER.RASTER);
  });
});

describe('layerHierarchyRegistry — computeLayerMoves', () => {
  it('returns zero moves when layers are already in valid tier order', () => {
    const stack: StyleLayerDescriptor[] = [
      { id: 'open-mapgl-basemap-layer', type: 'raster' },
      { id: 'hillshade-layer', type: 'hillshade' },
      { id: 'layer-erf_boundaries-fill', type: 'fill' },
      { id: 'imported-fill-1', type: 'fill' },
      { id: 'buffer-fill', type: 'fill' },
      { id: 'buffer-line', type: 'line' },
      { id: 'capewise-selection-fill', type: 'fill' },
      { id: 'selected-erf-line', type: 'line' },
      { id: 'gl-draw-polygon-fill.hot', type: 'fill' },
      { id: 'drawing-annotation-images', type: 'symbol' },
    ];

    assert.equal(isLayerOrderValid(stack), true);
    assert.deepEqual(computeLayerMoves(stack), []);
  });

  it('emits exactly one move when a single conditional raster appends to the top', () => {
    const stack: StyleLayerDescriptor[] = [
      { id: 'open-mapgl-basemap-layer', type: 'raster' },
      { id: 'layer-erf_boundaries-fill', type: 'fill' },
      { id: 'buffer-fill', type: 'fill' },
      { id: 'selected-erf-fill', type: 'fill' },
      { id: 'gl-draw-polygon-stroke.hot', type: 'line' },
      { id: 'ee-historical-layer-2022', type: 'raster' },
    ];

    assert.equal(isLayerOrderValid(stack), false);
    const moves = computeLayerMoves(stack);
    assert.equal(moves.length, 1);
    assert.deepEqual(moves[0], {
      id: 'ee-historical-layer-2022',
      targetLayerId: 'layer-erf_boundaries-fill',
    });

    const sorted = applyMoves(stack, moves);
    assert.equal(isLayerOrderValid(sorted), true);
    assert.deepEqual(
      sorted.map((l) => l.id),
      [
        'open-mapgl-basemap-layer',
        'ee-historical-layer-2022',
        'layer-erf_boundaries-fill',
        'buffer-fill',
        'selected-erf-fill',
        'gl-draw-polygon-stroke.hot',
      ]
    );
  });

  it('produces a valid stack preserving intra-tier order for heavily inverted stacks', () => {
    const stack: StyleLayerDescriptor[] = [
      { id: 'open-mapgl-basemap-layer', type: 'raster' },
      { id: 'selection-highlight-fill', type: 'fill' },
      { id: 'selection-highlight-layer', type: 'line' },
      { id: 'gl-draw-polygon-fill.cold', type: 'fill' },
      { id: 'gl-draw-vertex.hot', type: 'circle' },
      { id: 'buffer-fill', type: 'fill' },
      { id: 'buffer-line', type: 'line' },
      { id: 'imported-fill-a', type: 'fill' },
      { id: 'injected-opendata-line-b', type: 'line' },
      { id: 'third-party-overlay', type: 'fill' },
      { id: 'hillshade-layer', type: 'hillshade' },
      { id: 'project-mask-layer', type: 'fill' },
    ];

    const moves = computeLayerMoves(stack);
    assert.ok(moves.length > 0 && moves.length < stack.length);

    const sorted = applyMoves(stack, moves);
    assert.equal(isLayerOrderValid(sorted), true);
    // Intra-tier relative order preserved
    assert.deepEqual(
      sorted.map((l) => l.id),
      [
        'open-mapgl-basemap-layer',
        'hillshade-layer',
        'imported-fill-a',
        'injected-opendata-line-b',
        'third-party-overlay',
        'project-mask-layer',
        'buffer-fill',
        'buffer-line',
        'selection-highlight-fill',
        'selection-highlight-layer',
        'gl-draw-polygon-fill.cold',
        'gl-draw-vertex.hot',
      ]
    );
    // Idempotent on second pass
    assert.deepEqual(computeLayerMoves(sorted), []);
  });
});
