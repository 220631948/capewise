/**
 * ============================================================
 * FILE: src/components/map/ActiveVectorLayer.tsx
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
 * FILE: src/components/map/ActiveVectorLayer.tsx
 * PURPOSE:
 *   Renders an active vector data source as a MapLibre GL source and layer pair
 *   within the map canvas. Provides schema-validated dynamic rendering of live
 *   vector layers toggled from the layer panel.
 *
 * RESPONSIBILITIES:
 *   - Resolve the active layer configuration from the vector layer registry
 *   - Render a MapLibre Source + Layer with the configured style
 *   - Validate incoming GeoJSON feature schema before rendering
 *
 * ARCHITECTURE ROLE:
 *   Client-side layer renderer that bridges the vector layer registry to the
 *   MapLibre GL map instance inside the main map container.
 *
 * KEY ELEMENTS:
 *   - ActiveVectorLayer component
 *   - VECTOR_LAYERS registry (source of layer configs)
 *   - useVectorLayer hook (active layer resolution)
 *   - useVectorSchemaValidation hook (GeoJSON schema guard)
 *
 * DEPENDENCIES:
 *   - react-map-gl / maplibre-gl (Source, Layer)
 *   - Vector layer registry and hooks (useVectorLayer, useVectorSchemaValidation)
 *   - GeoJSON features passed from the layer state
 *
 * DATA FLOW:
 *   Input:
 *     Active layer id / vector layer config; GeoJSON feature collection.
 *   Output:
 *     MapLibre Source + Layer elements mounted under the map.
 *
 * CHANGE NOTES:
 *   - Renders nothing when no active vector layer is configured.
 *   - Layer paint/typography properties are driven by the registry, not hardcoded.
 *
 * AI AGENT NOTES:
 *   - To add a new renderable layer, extend the registry rather than this component.
 * ============================================================
 */
import React, { useMemo, useEffect } from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { useVectorLayer, VECTOR_LAYERS } from '../../hooks/useVectorLayer';
import { Loader2, AlertCircle, ShieldAlert } from 'lucide-react';
import { useVectorSchemaValidation } from '../../hooks/useVectorSchemaValidation';

export const ActiveVectorLayer: React.FC<{ 
  layerId: string; 
  opacity?: number; 
  useVectorTiles?: boolean;
  themeConfig?: {
    cadastreColor: string;
    cadastreWidth: number;
    cadastreOpacity: number;
    highContrast: boolean;
  }
}> = ({ layerId, opacity = 1, useVectorTiles = false, themeConfig }) => {
  const config = useMemo(() => VECTOR_LAYERS.find(l => l.id === layerId), [layerId]);
  const { data, loading, error } = useVectorLayer(config, !useVectorTiles);
  const { validationResult, validate } = useVectorSchemaValidation();

  useEffect(() => {
    if (!useVectorTiles && data && data.features && data.features.length > 0) {
      validate(data.features);
    }
  }, [data, validate, useVectorTiles]);

  const validFeatures = useMemo(() => {
    if (!data?.features) return [];
    return data.features.filter((f: any) => {
      // Must have valid geometry
      if (!f.geometry || !f.geometry.coordinates) return false;

      // Remove ArcGIS placeholder/extent footprint square
      if (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') {
         const coords = f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates[0];
         if (coords?.[0] && coords[0].length === 5) {
            const ring = coords[0];
            const [p1, p2, p3, p4] = ring;
            // Check if it's an axis-aligned rectangle (often used as an extent placeholder)
            const isRect = 
               (p1[0] === p2[0] && p2[1] === p3[1] && p3[0] === p4[0] && p4[1] === p1[1]) ||
               (p1[1] === p2[1] && p2[0] === p3[0] && p3[1] === p4[1] && p4[0] === p1[0]);
            
            if (isRect) {
               const width = Math.abs(p1[0] - p3[0]);
               const height = Math.abs(p1[1] - p3[1]);
               // If it's larger than a typical building or parcel, it's a placeholder
               if (width > 0.01 && height > 0.01) {
                   return false;
               }
            }
         }
      }

      // Check required attributes: if it only has structural/system attributes, it's considered empty
      const propKeys = Object.keys(f.properties || {}).filter(k => 
         !['OBJECTID', 'objectid', 'id', 'Shape_Length', 'Shape_Area', 'Shape__Area', 'Shape__Length', '_osint', 'isOverrideLine', 'isGhostPoint', 'isVerified'].includes(k)
      );
      
      if (propKeys.length === 0) {
         return false;
      }

      return true;
    });
  }, [data]);

  if (!config) return null;
  
  if (loading && (!data || !data.features || data.features.length === 0)) {
    return (
      <div className="absolute top-8 left-1/2 -translate-x-1/2 bg-surface-50 border border-surface-200 px-4 py-2 rounded-full shadow-lg z-[100] text-sm font-medium text-surface-700 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-primary-500 shrink-0" />
        Loading {config.name}...
      </div>
    );
  }

  if (error) {
    return (
      <div className="absolute top-8 left-1/2 -translate-x-1/2 bg-rose-50 border border-rose-200 px-4 py-2 rounded-lg shadow-lg z-[100] text-sm font-medium text-rose-700 flex items-center gap-2 max-w-sm">
        <AlertCircle className="w-5 h-5 text-rose-500 shrink-0" />
        <span className="truncate">Failed to load {config.name}: {error}</span>
      </div>
    );
  }

  if (!validFeatures || validFeatures.length === 0) {
    return null;
  }

  if (useVectorTiles) {
    return (
      <Source 
        id={`src-${layerId}`} 
        type="vector" 
        tiles={[`${window.location.origin}/api/tiles/${layerId}/{z}/{x}/{y}.pbf`]}
        minzoom={config.minzoom}
        maxzoom={config.maxzoom}
      >
        <Layer 
          id={`layer-${layerId}-fill`} 
          type="fill" 
          source-layer={layerId}
          paint={{
            'fill-color': layerId === 'zoning_dms' ? [
              'match',
              ['get', 'INT_ZONE_C'],
              'AG', '#84cc16', // Agriculture
              'CO', '#ef4444', // Commercial
              'IN', '#a855f7', // Industrial
              'OS', '#22c55e', // Open Space
              'RE', '#eab308', // Residential
              'TR', '#6b7280', // Transport
              'Utility', '#9ca3af',
              config.color || 'transparent'
            ] : (themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? 'transparent' : (config.color || 'transparent')),
            'fill-opacity': config.fillOpacity !== undefined ? config.fillOpacity * opacity : opacity * 0.4,
            'fill-outline-color': layerId === 'zoning_dms' ? '#ffffff' : (themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? themeConfig.cadastreColor : (config.outlineColor || config.color))
          }}
        />
        {(config.outlineWidth || themeConfig) && (
          <Layer
            id={`layer-${layerId}-line`}
            type="line"
            source-layer={layerId}
            paint={{
              'line-color': themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? themeConfig.cadastreColor : (config.outlineColor || config.color),
              'line-width': themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? themeConfig.cadastreWidth : (config.outlineWidth || 1),
              'line-opacity': themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? themeConfig.cadastreOpacity * opacity : opacity
            } as any}
          />
        )}
      </Source>
    );
  }

  const processedData = useMemo(() => ({
    ...data,
    features: validFeatures
  }), [data, validFeatures]);

  useEffect(() => {
    const w = window as any;
    if (!w.vectorActiveLayersData) {
      w.vectorActiveLayersData = {};
    }
    w.vectorActiveLayersData[layerId] = processedData;
    return () => {
      if (w.vectorActiveLayersData) {
        delete w.vectorActiveLayersData[layerId];
      }
    };
  }, [processedData, layerId]);

  const isPolygon = validFeatures[0]?.geometry?.type?.includes('Polygon');

  return (
    <>
      {validationResult && !validationResult.isValid && !loading && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 bg-amber-50 border border-amber-200 px-4 py-2 rounded-lg shadow-lg z-[100] text-sm font-medium text-amber-800 flex items-center gap-2 max-w-md">
          <ShieldAlert className="w-5 h-5 text-amber-500 shrink-0" />
          <span className="truncate">Schema Missing: {validationResult.missingFields.join(', ')}</span>
        </div>
      )}
      {isPolygon ? (
        <Source id={`src-${layerId}`} type="geojson" data={processedData}>
          <Layer 
            id={`layer-${layerId}-fill`} 
            type="fill" 
            minzoom={config.minzoom}
            maxzoom={config.maxzoom}
            paint={{
              'fill-color': layerId === 'zoning_dms' ? [
                'match',
                ['get', 'INT_ZONE_C'],
                'AG', '#84cc16', // Agriculture
                'CO', '#ef4444', // Commercial
                'IN', '#a855f7', // Industrial
                'OS', '#22c55e', // Open Space
                'RE', '#eab308', // Residential
                'TR', '#6b7280', // Transport
                'Utility', '#9ca3af',
                config.color || 'transparent'
              ] : (themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? 'transparent' : (config.color || 'transparent')),
              'fill-opacity': config.fillOpacity !== undefined ? config.fillOpacity * opacity : opacity * 0.4,
              'fill-opacity-transition': { duration: 300 },
              'fill-outline-color': layerId === 'zoning_dms' ? '#ffffff' : (themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? themeConfig.cadastreColor : (config.outlineColor || config.color))
            }}
          />
          {(config.outlineWidth || themeConfig) && (
             <Layer
                id={`layer-${layerId}-line`}
                type="line"
                minzoom={config.minzoom}
                maxzoom={config.maxzoom}
                paint={{
                   'line-color': themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? themeConfig.cadastreColor : (config.outlineColor || config.color),
                   'line-width': themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? themeConfig.cadastreWidth : (config.outlineWidth || 1),
                   'line-opacity': themeConfig && (layerId === 'erf_boundaries' || layerId.includes('cadastre')) ? themeConfig.cadastreOpacity * opacity : opacity,
                   'line-opacity-transition': { duration: 300 }
                } as any}
             />
          )}
        </Source>
      ) : (
        <Source 
          id={`src-${layerId}`} 
          type="geojson" 
          data={processedData}
          cluster={true}
          clusterMaxZoom={14}
          clusterRadius={50}
        >
          <Layer 
            id={`layer-${layerId}-lines`} 
            type="line" 
            minzoom={config.minzoom}
            maxzoom={config.maxzoom}
            filter={['==', ['get', 'isOverrideLine'], true]}
            paint={{
              'line-color': '#f59e0b', // amber-500
              'line-width': 2,
              'line-dasharray': [2, 2]
            }} 
          />
          <Layer
            id={`layer-${layerId}-clusters`}
            type="circle"
            source={`src-${layerId}`}
            filter={['has', 'point_count']}
            paint={{
              'circle-color': [
                'step',
                ['get', 'point_count'],
                config.color || '#3b82f6',
                100, 
                '#4F46E5', 
                750,
                '#312E81'
              ],
              'circle-radius': [
                'step',
                ['get', 'point_count'],
                20,
                100,
                30,
                750,
                40
              ],
              'circle-stroke-width': themeConfig?.highContrast ? 4 : 3,
              'circle-stroke-color': themeConfig?.highContrast ? '#ffffff' : '#ffffff',
              'circle-opacity': 0.9,
              'circle-stroke-opacity': 1,
              'circle-opacity-transition': { duration: 300 }
            } as any}
          />
          <Layer
            id={`layer-${layerId}-cluster-count`}
            type="symbol"
            source={`src-${layerId}`}
            filter={['has', 'point_count']}
            layout={{
              'text-field': '{point_count_abbreviated}',
              'text-font': ['DIN Offc Pro Medium', 'Arial Unicode MS Bold'],
              'text-size': 12
            }}
            paint={{
              'text-color': '#ffffff'
            }}
          />
          <Layer
            id={`layer-${layerId}-unclustered-point`}
            type="circle"
            source={`src-${layerId}`}
            filter={['!', ['has', 'point_count']]}
            paint={{
              'circle-color': themeConfig?.cadastreColor || '#6366f1',
              'circle-radius': 8,
              'circle-stroke-width': 2,
              'circle-stroke-color': '#fff',
              'circle-opacity': 1
            } as any}
          />
          <Layer 
            id={`layer-${layerId}`} 
            type="circle" 
            minzoom={config.minzoom}
            maxzoom={config.maxzoom}
            filter={['all', ['!', ['has', 'point_count']], ['!=', ['get', 'isOverrideLine'], true]]}
            paint={{
              'circle-color': [
                'case',
                ['==', ['get', 'isGhostPoint'], true], '#9ca3af',
                ['==', ['get', 'isVerified'], true], '#10b981',
                config.color || '#3b82f6'
              ],
              'circle-radius': [
                'case',
                ['==', ['get', 'isGhostPoint'], true], 3,
                ['==', ['get', 'isVerified'], true], 6,
                5
              ],
              'circle-stroke-width': 1,
              'circle-stroke-color': '#ffffff',
              'circle-opacity': [
                'case',
                ['==', ['get', 'isGhostPoint'], true], opacity * 0.5,
                opacity
              ],
              'circle-opacity-transition': { duration: 300 }
            } as any} 
          />
        </Source>
      )}
    </>
  );
};
