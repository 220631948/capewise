/**
 * ============================================================
 * FILE: src/components/map/SourceManager.tsx
 * PURPOSE:
 *   Declarative renderer that mounts MapLibre GL <Source> and <Layer>
 *   elements from the source catalog with a strict raster-under-vector
 *   hierarchy. It decides which sources/layers are visible based on
 *   active layer IDs, folds in per-source opacity with thematic caps,
 *   and applies cadastre theme overrides for the municipality parcel
 *   layer — all without beforeId churn.
 *
 * RESPONSIBILITIES:
 *   - Mount one react-map-gl <Source> per source that has a
 *     mapLibreSource definition, sorted so raster mounts before vector
 *     (AGENTS.md §2: basemap underneath, overlays above, draw on top)
 *   - Render only renderable layers whose source id is active
 *   - Map layer type -> paint opacity key (raster/fill/line/circle/symbol)
 *     with overlap-safe caps so stacked fills remain readable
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
 *   - layerHierarchyScore helper (raster-first ordering)
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Source, Layer)
 *   - ../../contracts/MapSourceContract (MapSourceContract)
 *   - ./ThematicStyles (ZONING_OPACITY caps)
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
 *   - 2026-09: Enforces raster-before-vector hierarchy via sorted copy
 *     of sources; source order in ALL_SOURCES no longer dictates render
 *     order at runtime. Prevents basemap-over-vector flicker during
 *     rapid styledata resets (AGENTS.md §2 beforeId violation fix).
 *   - Layer paint keys are looked up by layer.type; unknown types get no
 *     opacity override.
 *   - Cadastre overrides trigger only when source.category === 'cadastre'
 *     and match on layer.id containing 'fill' or 'line'.
 *   - A source with no mapLibreSource is skipped entirely (returns null).
 *   - Inactive layers are omitted but their <Source> still mounts.
 *   - Thematic fill opacity is capped at ZONING_OPACITY caps so
 *     overlapping zoning + land-use fills never exceed readability threshold.
 *
 * AI AGENT NOTES:
 *   - Opacities are keyed by source.id (not layer.id) - match the caller.
 *   - Do not add beforeId to any <Layer> — source-array order is the only
 *     ordering mechanism (AGENTS.md §2).
 *   - Keep this component source-agnostic; add no hardcoded layer ids.
 * ============================================================
 */
import React, { useMemo } from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { MapSourceContract } from '../../contracts/MapSourceContract';
import { ZONING_OPACITY } from './ThematicStyles';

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

function layerHierarchyScore(source: MapSourceContract): number {
  const t = source.mapLibreSource?.type;
  if (t === 'raster' || t === 'raster-dem' || t === 'image') return 0;
  if (t === 'vector') return 1;
  if (t === 'geojson') return 2;
  return 1;
}

export const SourceManager: React.FC<SourceManagerProps> = ({
  sources,
  activeLayerIds,
  layerOpacities = {},
  themeConfig
}) => {
  const orderedSources = useMemo(() => {
    const copy = [...sources];
    copy.sort((a, b) => layerHierarchyScore(a) - layerHierarchyScore(b));
    return copy;
  }, [sources]);

  return (
    <>
      {orderedSources.map(source => {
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

                  // Apply theme overrides for cadastre layers with thematic caps
                  if (source.category === 'cadastre' && themeConfig) {
                     if (layer.id.includes('fill')) {
                       const capped = Math.min(ZONING_OPACITY.cadastreFill, (themeConfig.cadastreOpacity || 0.08));
                       updatedPaint['fill-opacity'] = capped * opacity;
                     }
                     if (layer.id.includes('line')) {
                       updatedPaint['line-color'] = themeConfig.cadastreColor || updatedPaint['line-color'];
                       updatedPaint['line-width'] = themeConfig.cadastreWidth || updatedPaint['line-width'];
                       updatedPaint['line-opacity'] = opacity;
                     }
                  } else if (typeOpacityKey) {
                     if (layer.type === 'fill') {
                       const raw = (layer.paint as any)?.['fill-opacity'] ?? 1;
                       const effective = typeof raw === 'number' ? Math.min(raw, ZONING_OPACITY.fillMaxWithSlider) : ZONING_OPACITY.fill;
                       updatedPaint[typeOpacityKey] = effective * opacity;
                     } else {
                       updatedPaint[typeOpacityKey] = opacity;
                     }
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
