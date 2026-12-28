/**
 * ============================================================
 * FILE: src/components/map/ParcelHoverHighlightLayer.tsx
 * PURPOSE:
 *   Dedicated leaf map-layer component that renders the dashed amber
 *   hover outline for the currently hovered cadastral parcel. Subscribes
 *   only to useHoveredFeatureSelector() from mapHoverStore so MapPage
 *   never re-renders on pointer movement.
 *
 * RESPONSIBILITIES:
 *   - Subscribe exclusively to hoveredFeature in src/store/mapHoverStore.ts
 *   - Render the hover-highlight-src GeoJSON Source and hover-highlight-layer
 *     dashed amber line Layer when a feature is hovered
 *   - Return null when no feature is hovered
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside MapPage's Map viewport tree. Accepts SourceComponent
 *   and LayerComponent from MapPage's lazy mapViewportBundle so this
 *   module never eagerly imports react-map-gl/maplibre.
 *
 * KEY ELEMENTS:
 *   - ParcelHoverHighlightLayerProps
 *   - HOVER_HIGHLIGHT_PAINT (stable paint object for dashed amber outline)
 *   - ParcelHoverHighlightLayer (React.memo leaf component)
 *
 * DEPENDENCIES:
 *   - react (React.memo)
 *   - useHoveredFeatureSelector from @/store/mapHoverStore
 *
 * DATA FLOW:
 *   Input:
 *     SourceComponent / LayerComponent primitives from MapPage's loaded
 *     mapViewportBundle; hoveredFeature from useHoveredFeatureSelector.
 *   Output:
 *     GeoJSON Source ("hover-highlight-src") + dashed line Layer
 *     ("hover-highlight-layer") or null.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Extracted from inline MapPage.tsx hover-highlight-src
 *     JSX to isolate hover highlight updates from MapPage root renders.
 *
 * AI AGENT NOTES:
 *   - Do not add a static import of react-map-gl/maplibre here; MapPage
 *     defers loading maplibre until idle for FCP/LCP code splitting.
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- SourceComponent/LayerComponent match MapPage's dynamic mapViewportBundle primitives */
import React from 'react';
import { useHoveredFeatureSelector } from '@/store/mapHoverStore';

export const HOVER_HIGHLIGHT_PAINT = {
  'line-color': '#f59e0b',
  'line-width': 3,
  'line-opacity': 1,
  'line-dasharray': [2, 2],
} as const;

export interface ParcelHoverHighlightLayerProps {
  SourceComponent: React.ComponentType<any>;
  LayerComponent: React.ComponentType<any>;
  beforeId?: string;
}

export const ParcelHoverHighlightLayer: React.FC<ParcelHoverHighlightLayerProps> = React.memo(
  ({ SourceComponent, LayerComponent, beforeId }) => {
    const hoveredFeature = useHoveredFeatureSelector();
    if (!hoveredFeature) return null;

    return (
      <SourceComponent id="hover-highlight-src" type="geojson" data={hoveredFeature}>
        <LayerComponent
          id="hover-highlight-layer"
          type="line"
          beforeId={beforeId}
          paint={HOVER_HIGHLIGHT_PAINT}
        />
      </SourceComponent>
    );
  }
);

ParcelHoverHighlightLayer.displayName = 'ParcelHoverHighlightLayer';
