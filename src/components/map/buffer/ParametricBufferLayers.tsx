/**
 * ============================================================
 * FILE: src/components/map/buffer/ParametricBufferLayers.tsx
 * PURPOSE:
 *   MapLibre buffer visualization layers for CapeWise parametric
 *   buffer workflow. Renders the Turf.js buffer (EPSG:4326 storage,
 *   EPSG:3857 viewport reprojection by MapLibre) as a violet fill
 *   + dashed outline, ordered strictly below selection highlight but
 *   above vector fills so selection remains the topmost analytic
 *   overlay per MAP_HIERARCHY (buffer < selection < draw).
 *
 * RESPONSIBILITIES:
 *   - Render one buffer Feature<Polygon> as Source + fill/line layers
 *   - Use surface/primary-adjacent violet palette distinct from
 *     selection primary-500 and hover amber
 *   - Tolerate null buffer (render nothing) without map errors
 *
 * ARCHITECTURE ROLE:
 *   Consumed inside MapPage's <Map> immediately after vector layers
 *   and before SelectionHighlightLayers, enforcing hierarchy. Input
 *   geometry is EPSG:4326; MapLibre GL reprojects on the fly.
 *
 * KEY ELEMENTS:
 *   - ParametricBufferLayers component
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Source, Layer)
 *
 * DATA FLOW:
 *   Input:
 *     bufferFeature (Feature<Polygon> EPSG:4326 or null).
 *   Output:
 *     MapLibre layers in correct draw order.
 *
 * CHANGE NOTES:
 *   - Fill opacity 0.12, line 2px dashed [4 4] per spec hierarchy
 *
 * AI AGENT NOTES:
 *   - Keep layers under selection highlight — selection must visually win
 *   - Target only the permanent `capewise-slot-buffer` anchor via guarded beforeId
 * ============================================================
 */

import React from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { MAP_SLOT_IDS } from '../mapLayerSlots';
import { useSlotBeforeId } from '../useSlotBeforeId';

export interface ParametricBufferLayersProps {
  bufferFeature: GeoJSON.Feature<GeoJSON.Polygon> | GeoJSON.Feature<GeoJSON.MultiPolygon> | null;
  visible?: boolean;
}

export const ParametricBufferLayers: React.FC<ParametricBufferLayersProps> = ({
  bufferFeature,
  visible = true
}) => {
  const beforeId = useSlotBeforeId(MAP_SLOT_IDS.BUFFER);
  if (!visible) return null;
  if (!bufferFeature) return null;

  return (
    <Source id="capewise-parametric-buffer-src" type="geojson" data={bufferFeature as unknown as GeoJSON.Feature}>
      <Layer
        id="capewise-parametric-buffer-fill"
        type="fill"
        beforeId={beforeId}
        paint={{
          'fill-color': '#7c3aed',
          'fill-opacity': 0.12
        }}
      />
      <Layer
        id="capewise-parametric-buffer-line"
        type="line"
        beforeId={beforeId}
        paint={{
          'line-color': '#7c3aed',
          'line-width': 2,
          'line-dasharray': [4, 4],
          'line-opacity': 0.85
        }}
      />
    </Source>
  );
};
