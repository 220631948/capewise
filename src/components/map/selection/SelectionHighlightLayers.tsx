/**
 * ============================================================
 * FILE: src/components/map/selection/SelectionHighlightLayers.tsx
 * PURPOSE:
 *   MapLibre GL selection highlight layers for CapeWise. Renders
 *   persisted multi-selection as a primary-500 fill + primary-600
 *   outline on top of the buffer but below MapboxDraw, ensuring
 *   correct hierarchy (buffer < selection < draw) per AGENTS.md §2.
 *
 * RESPONSIBILITIES:
 *   - Render selected FeatureCollection as fill + line + circle layers
 *   - Use canonical primary-500 (#0e98d9) per design tokens (§9)
 *   - Handle polygon/line/point geometries with appropriate paints
 *   - Remain distinct from hover (amber dashed) and buffer (violet)
 *   - Update immediately when selectionCollection changes
 *
 * ARCHITECTURE ROLE:
 *   Consumed inside MapPage's <Map> after buffer layers and before
 *   <DrawControl>. Receives selectionCollection from useSpatialSelection.
 *   Respects EPSG:4326 storage — MapLibre reprojects to EPSG:3857 viewport.
 *
 * KEY ELEMENTS:
 *   - SelectionHighlightLayers component
 *   - Props: selectionCollection, visible?
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre Source, Layer
 *
 * DATA FLOW:
 *   Input:
 *     GeoJSON FeatureCollection (EPSG:4326) of selected features.
 *   Output:
 *     MapLibre Source + Layers mounted in correct draw order.
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Added subtle line-blur outer glow layer for Refined Spatial Studio aesthetic.
 *   - Hierarchy: buffer (fill 0.12) < selection (fill 0.18, line 2.5)
 *     < draw (amber/snap) — never use beforeId overlays during tile resets
 *   - Point selections use circle with primary-500, white stroke, 6px radius
 *
 * AI AGENT NOTES:
 *   - Use primary-500/primary-600 only — not indigo-* hex
 *   - Keep opacity under 0.25 for fill so overlapping parcels remain readable
 * ============================================================
 */

import React from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { MAP_SLOT_IDS } from '../mapLayerSlots';
import { useSlotBeforeId } from '../useSlotBeforeId';

export interface SelectionHighlightLayersProps {
  selectionCollection: GeoJSON.FeatureCollection;
  visible?: boolean;
}

export const SelectionHighlightLayers: React.FC<SelectionHighlightLayersProps> = ({
  selectionCollection,
  visible = true
}) => {
  const beforeId = useSlotBeforeId(MAP_SLOT_IDS.SELECTION);
  if (!visible) return null;
  if (!selectionCollection.features || selectionCollection.features.length === 0) return null;

  return (
    <Source id="capewise-selection-src" type="geojson" data={selectionCollection}>
      <Layer
        id="capewise-selection-fill"
        type="fill"
        beforeId={beforeId}
        filter={['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon']]}
        paint={{
          'fill-color': '#0e98d9',
          'fill-opacity': 0.16,
          'fill-outline-color': '#006699'
        }}
      />
      <Layer
        id="capewise-selection-glow"
        type="line"
        beforeId={beforeId}
        filter={['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon'], ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'MultiLineString']]}
        paint={{
          'line-color': '#0e98d9',
          'line-width': 5,
          'line-opacity': 0.28,
          'line-blur': 3
        }}
      />
      <Layer
        id="capewise-selection-line"
        type="line"
        beforeId={beforeId}
        filter={['any', ['==', ['geometry-type'], 'Polygon'], ['==', ['geometry-type'], 'MultiPolygon'], ['==', ['geometry-type'], 'LineString'], ['==', ['geometry-type'], 'MultiLineString']]}
        paint={{
          'line-color': '#006699',
          'line-width': 2.5,
          'line-opacity': 0.95
        }}
      />
      <Layer
        id="capewise-selection-point"
        type="circle"
        beforeId={beforeId}
        filter={['==', ['geometry-type'], 'Point']}
        paint={{
          'circle-color': '#0e98d9',
          'circle-radius': 6,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
          'circle-opacity': 0.95
        } as unknown as Record<string, unknown>}
      />
      <Layer
        id="capewise-selection-point-halo"
        type="circle"
        beforeId={beforeId}
        filter={['==', ['geometry-type'], 'Point']}
        paint={{
          'circle-color': '#0e98d9',
          'circle-radius': 12,
          'circle-opacity': 0.18,
          'circle-stroke-width': 0
        } as unknown as Record<string, unknown>}
      />
    </Source>
  );
};
