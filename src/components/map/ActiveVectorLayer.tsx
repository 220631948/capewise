/**
 * ============================================================
 * FILE: src/components/map/ActiveVectorLayer.tsx
 * PURPOSE:
 *   Renders an active vector data source as a MapLibre GL source and layer
 *   pair within the map canvas. Provides schema-validated thematic rendering
 *   for cadastre, zoning, and land-use tiers with overlap-safe opacities
 *   and light/dark outline contrast.
 *
 * RESPONSIBILITIES:
 *   - Resolve the active layer configuration from the vector layer registry
 *   - Render a MapLibre Source + Layer with thematic match expressions
 *     (ThematicStyles) and per-layer opacity caps for overlap readability
 *   - Validate incoming GeoJSON feature schema before rendering
 *   - Surface loading spinners and error banners with retry, using
 *     surface/primary/state tokens for light/dark fidelity
 *
 * ARCHITECTURE ROLE:
 *   Client-side layer renderer that bridges the vector layer registry and
 *   ThematicStyles to the MapLibre GL map instance inside the main map
 *   container. Occupies the VECTOR_FILL / VECTOR_POINT levels in the
 *   MapCanvas hierarchy.
 *
 * KEY ELEMENTS:
 *   - ActiveVectorLayer component
 *   - THEMATIC_LAYER_IDS / LAND_USE_TIER_IDS sets
 *   - buildZoningFillExpression / ZONING_OPACITY caps
 *   - useVectorLayer hook (active layer resolution + WFS)
 *   - useVectorSchemaValidation hook (GeoJSON schema guard)
 *
 * DEPENDENCIES:
 *   - react-map-gl / maplibre-gl (Source, Layer)
 *   - ./ThematicStyles (thematic palette, match builders, opacity caps)
 *   - Vector layer registry and hooks (useVectorLayer, useVectorSchemaValidation)
 *   - @/source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE DEMO fallback)
 *   - lucide-react (Loader2, AlertCircle, ShieldAlert, RefreshCw)
 *
 * DATA FLOW:
 *   Input:
 *     Active layer id / vector layer config; GeoJSON feature collection;
 *     opacity slider value (0..1); optional themeConfig and onRetry.
 *   Output:
 *     MapLibre Source + Layer elements (fill + line or circle clusters)
 *     mounted under the map; loading/error status overlays.
 *
 * CHANGE NOTES:
 *   - 2026-09: Thematic zoning fills now centralized via ThematicStyles;
 *     single_residential / general_business / mixed_land_use etc. use
 *     solid palette colors with capped opacities so overlapping fills
 *     remain readable.
 *   - Renders nothing when no active vector layer is configured.
 *   - Layer paint properties driven by registry + thematic caps, not hard-coded.
 *   - 2026-09-04: Keep geometry-valid features even when attrs sparse; surface
 *     CoCT EGISViewer outages with retryable banner plus DEMO cadastre fallback
 *     (dashed rose outlines, honestly badged) so erf toggle always shows context.
 *   - 2026-09-04 review: hoisted all hooks above early returns (Rules of Hooks)
 *     with config-guarded paints; error banner carries explicit DEMO chip.
 *
 * AI AGENT NOTES:
 *   - To add a new renderable layer, extend the registry and/or
 *     ZONING_PALETTE — do not duplicate match arrays here.
 *   - Opacities are capped via ZONING_OPACITY; keep shades to valid tokens.
 * ============================================================
 */
import React, { useMemo, useEffect } from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { useVectorLayer, getVectorLayerById } from '../../hooks/useVectorLayer';
import { Loader2, AlertCircle, ShieldAlert, RefreshCw } from 'lucide-react';
import { useVectorSchemaValidation } from '../../hooks/useVectorSchemaValidation';
import { buildZoningFillExpression, buildZoningOutlineExpression, ZONING_OPACITY } from './ThematicStyles';
import { CADASTRE_PARCELS_STORE } from '@/source_connectors/cctOpenDataClient';

const THEMATIC_LAYER_IDS = new Set(['zoning_dms', 'zoning_overlay', 'land_use_overlay', 'zonation_overlay', 'sdf']);
const LAND_USE_TIER_IDS = new Set(['single_residential', 'general_business', 'mixed_land_use', 'private_business_property', 'public_open_space', 'municipal_utility_reserves', 'heritage_protection', 'infrastructure_overlay']);

export const ActiveVectorLayer: React.FC<{
  layerId: string;
  opacity?: number;
  useVectorTiles?: boolean;
  themeConfig?: {
    cadastreColor: string;
    cadastreWidth: number;
    cadastreOpacity: number;
    highContrast: boolean;
  };
  onRetry?: () => void;
}> = ({ layerId, opacity = 1, useVectorTiles = false, themeConfig, onRetry }) => {
  const config = useMemo(() => getVectorLayerById(layerId), [layerId]);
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

      // Keep geometry-valid features even when attributes are sparse: cadastre outlines
      // must render from geometry alone. Placeholder rectangles already removed above.
      // Previously dropped features with only OBJECTID/Shape_* attrs, hiding valid parcels.
      return true;
    });
  }, [data]);

  const thematicFill = useMemo(() => {
    if (THEMATIC_LAYER_IDS.has(layerId)) return buildZoningFillExpression(config?.color || '#3b82f6') as any;
    if (LAND_USE_TIER_IDS.has(layerId)) return config?.color || '#3b82f6';
    return null;
  }, [layerId, config?.color]);
  const isCadastre = layerId === 'erf_boundaries' || layerId.includes('cadastre');
  const isThematic = THEMATIC_LAYER_IDS.has(layerId);
  const effectiveFillOpacity = useMemo(() => {
    if (isCadastre) return ZONING_OPACITY.cadastreFill * opacity;
    if (isThematic) return Math.min(ZONING_OPACITY.fill, ZONING_OPACITY.fillMaxWithSlider) * opacity;
    const base = (config as any)?.fillOpacity ?? 0.35;
    return Math.min(base, ZONING_OPACITY.fillMaxWithSlider) * opacity;
  }, [isCadastre, isThematic, config, opacity]);
  const thematicOutline = useMemo(() => buildZoningOutlineExpression(!!themeConfig?.highContrast), [themeConfig?.highContrast]);
  const isUpstreamOutage = !!error && (error.includes('EGISViewer unavailable') || error.includes('Token Required') || error.includes('not started'));
  const erfFallbackGeoJSON = useMemo(() => {
    if (layerId !== 'erf_boundaries' && !layerId.includes('cadastre')) return null;
    return {
      type: 'FeatureCollection' as const,
      features: CADASTRE_PARCELS_STORE.map((p) => ({
        type: 'Feature' as const,
        id: p.objectId,
        geometry: { type: 'Polygon' as const, coordinates: p.coordinates as unknown as number[][][] },
        properties: { OBJECTID: p.objectId, TAG_VALUE: p.erfNumber, Town_name: p.suburb, ZONING: p.zoningDescription, DEMO: true },
      })),
    };
  }, [layerId]);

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

  if (!config) return null;

  if (loading && (!data || !data.features || data.features.length === 0)) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none absolute top-8 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-surface-200 dark:border-surface-800 bg-surface-50/95 dark:bg-surface-900/95 px-4 py-2 shadow-xl backdrop-blur-md"
      >
        <Loader2 className="h-4 w-4 animate-spin text-primary-500 shrink-0" />
        <span className="text-xs font-medium text-surface-700 dark:text-surface-200">Loading {config.name}…</span>
      </div>
    );
  }

  if (error) {
    const showErfFallback = isUpstreamOutage && !!erfFallbackGeoJSON;
    return (
      <>
        <div
          role="alert"
          className="pointer-events-auto absolute top-14 left-1/2 z-30 flex max-w-sm -translate-x-1/2 items-center gap-2 rounded-xl border border-state-error/20 bg-surface-50 dark:bg-surface-900 px-3.5 py-2 shadow-xl"
        >
          <AlertCircle className="h-5 w-5 shrink-0 text-state-error" />
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-surface-700 dark:text-surface-200">
            Failed to load {config.name}: {error}
            {showErfFallback && (
              <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                Showing demo parcels — not live
              </span>
            )}
          </span>
          {onRetry && (
            <button
              onClick={onRetry}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 px-2 py-1 text-[11px] font-semibold text-surface-700 dark:text-surface-200 hover:bg-surface-100 dark:hover:bg-surface-800"
            >
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
          )}
        </div>
        {showErfFallback && erfFallbackGeoJSON && (
          <Source id={`src-${layerId}-demo-fallback`} type="geojson" data={erfFallbackGeoJSON as any}>
            <Layer
              id={`layer-${layerId}-demo-fill`}
              type="fill"
              paint={{
                'fill-color': '#f43f5e',
                'fill-opacity': 0.12 * opacity,
                'fill-outline-color': themeConfig?.cadastreColor ?? '#f43f5e',
              }}
            />
            <Layer
              id={`layer-${layerId}-demo-line`}
              type="line"
              paint={{
                'line-color': themeConfig?.cadastreColor ?? '#f43f5e',
                'line-width': Math.max(1.5, themeConfig?.cadastreWidth ?? 1.5),
                'line-opacity': opacity,
                'line-dasharray': [4, 2],
              } as any}
            />
          </Source>
        )}
      </>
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
            'fill-color': isThematic
              ? (thematicFill as any)
              : (isCadastre && themeConfig ? 'transparent' : (config.color || 'transparent')),
            'fill-opacity': effectiveFillOpacity,
            'fill-opacity-transition': { duration: 300 },
            'fill-outline-color': isThematic ? thematicOutline : (isCadastre && themeConfig ? themeConfig.cadastreColor : (config.outlineColor || config.color)),
          }}
        />
        {(config.outlineWidth || themeConfig) && (
          <Layer
            id={`layer-${layerId}-line`}
            type="line"
            source-layer={layerId}
            paint={{
              'line-color': isCadastre && themeConfig ? themeConfig.cadastreColor : (config.outlineColor || config.color),
              'line-width': isCadastre && themeConfig ? themeConfig.cadastreWidth : (config.outlineWidth || 1),
              'line-opacity': isCadastre && themeConfig ? themeConfig.cadastreOpacity * opacity : opacity,
              'line-opacity-transition': { duration: 300 },
            } as any}
          />
        )}
      </Source>
    );
  }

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
              'fill-color': isThematic
                ? (thematicFill as any)
                : (isCadastre && themeConfig ? 'transparent' : (config.color || 'transparent')),
              'fill-opacity': effectiveFillOpacity,
              'fill-opacity-transition': { duration: 300 },
              'fill-outline-color': isThematic
                ? thematicOutline
                : (isCadastre && themeConfig ? themeConfig.cadastreColor : (config.outlineColor || config.color)),
            }}
          />
          {(config.outlineWidth || themeConfig) && (
             <Layer
                id={`layer-${layerId}-line`}
                type="line"
                minzoom={config.minzoom}
                maxzoom={config.maxzoom}
                paint={{
                   'line-color': isCadastre && themeConfig ? themeConfig.cadastreColor : (config.outlineColor || config.color),
                   'line-width': isCadastre && themeConfig ? themeConfig.cadastreWidth : (config.outlineWidth || 1),
                   'line-opacity': isCadastre && themeConfig ? themeConfig.cadastreOpacity * opacity : opacity,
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
