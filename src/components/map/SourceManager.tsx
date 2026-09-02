/**
 * ============================================================
 * FILE: src/components/map/SourceManager.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/components/map/SourceManager.tsx
 * PURPOSE:
 *   Declarative renderer that mounts MapLibre GL <Source> and <Layer>
 *   elements from the source catalog. It decides which sources/layers
 *   are visible based on the active layer IDs, folds in per-source
 *   opacity settings, and applies cadastre theme overrides (color,
 *   width, opacity) for the municipality parcel layer.
 *
 * RESPONSIBILITIES:
 *   - Mount one react-map-gl <Source> per source that has a
 *     mapLibreSource definition
 *   - Render only renderable layers whose source id is active
 *   - Map layer type -> paint opacity key (raster/fill/line/circle/symbol)
 *   - Animate opacity changes with a 300ms paint transition
 *   - Apply cadastre themeConfig overrides to fill/line layers
 *
 * ARCHITECTURE ROLE:
 *   Consumed by the map container(s) as the canonical bridge between the
 *   source catalog contract (MapSourceContract[]) and the MapLibre GL JS
 *   render tree. No user input; purely a function of sources +
 *   activeLayerIds + layerOpacities + themeConfig.
 *
 * KEY ELEMENTS:
 *   - SourceManager (exported React.FC<SourceManagerProps>)
 *   - SourceManagerProps { sources, activeLayerIds, layerOpacities?,
 *     themeConfig? }
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Source, Layer)
 *   - ../../contracts/MapSourceContract (MapSourceContract)
 *
 * DATA FLOW:
 *   Input:
 *     MapSourceContract[] from the source registry/hook; visibility and
 *     opacity state from the map page; optional cadastre theme.
 *   Output:
 *     <Source>/<Layer> React elements consumed by MapLibre's React
 *     binding (no Firestore / network writes).
 *
 * CHANGE NOTES:
 *   - Layer paint keys are looked up by layer.type; unknown types get no
 *     opacity override.
 *   - Cadastre overrides trigger only when source.category === 'cadastre'
 *     and match on layer.id containing 'fill' or 'line'.
 *   - A source with no mapLibreSource is skipped entirely (returns null).
 *   - Inactive layers are omitted but their <Source> still mounts.
 *
 * AI AGENT NOTES:
 *   - Opacities are keyed by source.id (not layer.id) - match the caller.
 *   - Do not reorder siblings arbitrarily; MapLibre layer order follows
 *     source order (AGENTS.md viewport layering guidance).
 *   - Keep this component source-agnostic; add no hardcoded layer ids.
 * ============================================================
 */
import React from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { MapSourceContract } from '../../contracts/MapSourceContract';

interface SourceManagerProps {
  sources: MapSourceContract[];
  activeLayerIds: string[];
  layerOpacities?: Record<string, number>;
  themeConfig?: {
    cadastreColor?: string;
    cadastreWidth?: number;
    cadastreOpacity?: number;
  };
}

export const SourceManager: React.FC<SourceManagerProps> = ({ 
  sources, 
  activeLayerIds, 
  layerOpacities = {},
  themeConfig
}) => {
  return (
    <>
      {sources.map(source => {
        // Only render if we have a valid MapLibre source definition
        if (!source.mapLibreSource) return null;

        return (
          <Source key={source.id} id={source.id} {...source.mapLibreSource}>
            {source.isRenderable && source.mapLibreLayers.map(layer => {
              if (activeLayerIds.includes(source.id)) {
                 const opacity = layerOpacities[source.id] ?? 1;
                 const typeOpacityKey = 
                    layer.type === 'raster' ? 'raster-opacity' :
                    layer.type === 'fill' ? 'fill-opacity' :
                    layer.type === 'line' ? 'line-opacity' :
                    layer.type === 'circle' ? 'circle-opacity' :
                    layer.type === 'symbol' ? 'icon-opacity' : null;

                 const updatedPaint = { ...layer.paint } as any;
                 
                 // Apply theme overrides for cadastre layers
                 if (source.category === 'cadastre' && themeConfig) {
                    if (layer.id.includes('fill')) {
                      updatedPaint['fill-opacity'] = (themeConfig.cadastreOpacity || 0.4) * opacity;
                    }
                    if (layer.id.includes('line')) {
                      updatedPaint['line-color'] = themeConfig.cadastreColor || updatedPaint['line-color'];
                      updatedPaint['line-width'] = themeConfig.cadastreWidth || updatedPaint['line-width'];
                      updatedPaint['line-opacity'] = opacity;
                    }
                 } else if (typeOpacityKey) {
                    updatedPaint[typeOpacityKey] = opacity;
                 }
                 
                 const typeOpacityTransitionKey = 
                    layer.type === 'raster' ? 'raster-opacity-transition' :
                    layer.type === 'fill' ? 'fill-opacity-transition' :
                    layer.type === 'line' ? 'line-opacity-transition' :
                    layer.type === 'circle' ? 'circle-opacity-transition' :
                    layer.type === 'symbol' ? 'icon-opacity-transition' : null;

                 if (typeOpacityTransitionKey) {
                    updatedPaint[typeOpacityTransitionKey] = { duration: 300, delay: 0 };
                 }

                 return <Layer key={layer.id} {...layer} paint={updatedPaint} />;
              }
              return null;
            })}
          </Source>
        );
      })}
    </>
  );
};
