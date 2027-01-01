/**
 * ============================================================
 * FILE: src/pages/app/map/rasterLayerRegistry.ts
 * PURPOSE:
 *   Unified client-side raster layer registry for MapPage.tsx. Manages both
 *   Open STAC / Earth Engine catalog overlays (Sentinel-2 NDVI, ESA WorldCover,
 *   Copernicus DEM, Landsat Annual) and the historical time-series Landsat
 *   slider layer in a single typed state model with visibility, opacity,
 *   removal, and live tile error tracking.
 *
 * RESPONSIBILITIES:
 *   - Define ActiveRasterLayer state shape and source ID helpers
 *   - Upsert, toggle visibility, update opacity, and remove raster layers
 *   - Sync historicalYear time-series state into the unified registry
 *   - Map MapLibre tile load errors to the corresponding raster layer entry
 *   - Adapt ActiveRasterLayer items into ActiveInjectedLayer items for
 *     LayerAttributionBar
 *
 * ARCHITECTURE ROLE:
 *   Pure state management module consumed by src/pages/app/MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - ActiveRasterLayer, HISTORICAL_RASTER_LAYER_ID, RASTER_SOURCE_PREFIX
 *   - createRasterLayerFromCatalog, upsertRasterLayer,
 *     syncHistoricalYearRasterLayer, toggleRasterLayerVisibility,
 *     updateRasterLayerOpacity, removeRasterLayer, markRasterLayerError,
 *     markRasterLayerLoaded, toActiveInjectedLayer
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (DiscoveredGeospatialLayer, ProvenanceType)
 *   - @/components/map/LayerAttributionBar (ActiveInjectedLayer)
 *
 * DATA FLOW:
 *   Input: DiscoveredGeospatialLayer or historicalYear + MapLibre error/load events
 *   Output: Immutable ActiveRasterLayer[] array for MapLibre <Source>/<Layer>
 *           and LayerAttributionBar rendering
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation replacing standalone historicalYear raster
 *     rendering and no-op EarthEngineTab button with a unified raster registry.
 *
 * AI AGENT NOTES:
 *   - Keep functions pure and framework-free so they can be unit tested
 *     directly under node:test.
 * ============================================================
 */

import type { DiscoveredGeospatialLayer, ProvenanceType } from '@/types/geospatialProvider';
import type { ActiveInjectedLayer } from '@/components/map/LayerAttributionBar';

export const RASTER_SOURCE_PREFIX = 'raster-registry-';
export const HISTORICAL_RASTER_LAYER_ID = 'ee-historical-timeseries';

export type RasterLayerLoadStatus = 'loading' | 'active' | 'error';

export interface ActiveRasterLayer {
  id: string;
  layerKey: string;
  title: string;
  tileUrlTemplate: string;
  attribution: string;
  license: string;
  provenance: ProvenanceType;
  color: string;
  opacity: number;
  visible: boolean;
  maxzoom: number;
  tileSize: number;
  origin: 'earth-engine-catalog' | 'historical-timeseries';
  loadStatus: RasterLayerLoadStatus;
  errorMessage?: string;
}

export function getRasterSourceId(layerId: string): string {
  return `${RASTER_SOURCE_PREFIX}${layerId}`;
}

export function getRasterLayerId(layerId: string): string {
  return `${RASTER_SOURCE_PREFIX}layer-${layerId}`;
}

function clampOpacity(opacity: number): number {
  if (!Number.isFinite(opacity)) return 0.7;
  return Math.max(0.1, Math.min(1, Math.round(opacity * 100) / 100));
}

/**
 * Convert a DiscoveredGeospatialLayer from EarthEngineTab into a mountable
 * ActiveRasterLayer entry.
 */
export function createRasterLayerFromCatalog(
  layer: DiscoveredGeospatialLayer,
): ActiveRasterLayer | null {
  const tileUrlTemplate = layer.tileUrlTemplate?.trim();
  if (!tileUrlTemplate) {
    return null;
  }

  return {
    id: layer.id,
    layerKey: layer.id === 'landsat-annual' ? '2024' : layer.id,
    title: layer.title,
    tileUrlTemplate,
    attribution: layer.metadata?.attribution || 'Open STAC Satellite Imagery',
    license: layer.metadata?.license || 'Open Data License',
    provenance: layer.provenance || 'live_external_layer',
    color: layer.metadata?.defaultColor || '#0e98d9',
    opacity: clampOpacity(layer.metadata?.defaultOpacity ?? 0.75),
    visible: true,
    maxzoom: 14,
    tileSize: 256,
    origin: 'earth-engine-catalog',
    loadStatus: 'loading',
  };
}

/**
 * Add or update a raster layer in the registry, preserving user opacity when
 * re-mounting an existing layer ID.
 */
export function upsertRasterLayer(
  layers: ActiveRasterLayer[],
  nextLayer: ActiveRasterLayer,
): ActiveRasterLayer[] {
  const existing = layers.find((l) => l.id === nextLayer.id);
  if (!existing) {
    return [...layers, nextLayer];
  }
  return layers.map((l) => {
    if (l.id !== nextLayer.id) return l;
    const { errorMessage: _ignored, ...cleanNext } = nextLayer;
    return {
      ...cleanNext,
      opacity: existing.opacity,
      visible: true,
      loadStatus: 'loading',
    };
  });
}

/**
 * Synchronize the historical time-series slider year into the unified raster
 * registry. Removes the historical entry when `historicalYear` is null.
 */
export function syncHistoricalYearRasterLayer(
  layers: ActiveRasterLayer[],
  historicalYear: number | null,
): ActiveRasterLayer[] {
  if (historicalYear === null) {
    return layers.filter((l) => l.id !== HISTORICAL_RASTER_LAYER_ID);
  }

  const existing = layers.find((l) => l.id === HISTORICAL_RASTER_LAYER_ID);
  const yearStr = String(historicalYear);
  const historicalEntry: ActiveRasterLayer = {
    id: HISTORICAL_RASTER_LAYER_ID,
    layerKey: yearStr,
    title: `Landsat Historical Composite (${yearStr})`,
    tileUrlTemplate: `/api/earth-engine/tiles/${yearStr}/{z}/{x}/{y}`,
    attribution: `USGS / NASA Landsat Collection 2 (${yearStr}) via Open STAC`,
    license: 'USGS Public Domain',
    provenance: 'live_external_layer',
    color: '#0ea5e9',
    opacity: existing?.opacity ?? 0.7,
    visible: existing?.visible ?? true,
    maxzoom: 14,
    tileSize: 256,
    origin: 'historical-timeseries',
    loadStatus: existing && existing.layerKey === yearStr ? existing.loadStatus : 'loading',
    errorMessage: existing && existing.layerKey === yearStr ? existing.errorMessage : undefined,
  };

  if (!existing) {
    return [...layers, historicalEntry];
  }
  return layers.map((l) => (l.id === HISTORICAL_RASTER_LAYER_ID ? historicalEntry : l));
}

export function toggleRasterLayerVisibility(
  layers: ActiveRasterLayer[],
  layerId: string,
): ActiveRasterLayer[] {
  return layers.map((l) => (l.id === layerId ? { ...l, visible: !l.visible } : l));
}

export function updateRasterLayerOpacity(
  layers: ActiveRasterLayer[],
  layerId: string,
  opacity: number,
): ActiveRasterLayer[] {
  const clamped = clampOpacity(opacity);
  return layers.map((l) => (l.id === layerId ? { ...l, opacity: clamped } : l));
}

export function removeRasterLayer(
  layers: ActiveRasterLayer[],
  layerId: string,
): ActiveRasterLayer[] {
  return layers.filter((l) => l.id !== layerId);
}

/**
 * Mark a raster layer as failed when MapLibre emits a tile load error matching
 * either its MapLibre sourceId or its /api/earth-engine/tiles/<key>/ URL path.
 */
export function markRasterLayerError(
  layers: ActiveRasterLayer[],
  sourceId: string | undefined,
  errorText: string,
): ActiveRasterLayer[] {
  let matched = false;
  const next = layers.map((layer) => {
    const matchesSource =
      typeof sourceId === 'string' && sourceId === getRasterSourceId(layer.id);
    const matchesUrl =
      errorText.includes(`/api/earth-engine/tiles/${layer.layerKey}/`) ||
      errorText.includes(`/api/earth-engine/tiles/${layer.id}/`);

    if (!matchesSource && !matchesUrl) {
      return layer;
    }
    matched = true;
    return {
      ...layer,
      loadStatus: 'error' as const,
      errorMessage: errorText || 'Satellite tile request failed.',
    };
  });

  return matched ? next : layers;
}

/**
 * Mark a raster layer as active once its MapLibre source loads cleanly.
 */
export function markRasterLayerLoaded(
  layers: ActiveRasterLayer[],
  sourceId: string | undefined,
): ActiveRasterLayer[] {
  if (!sourceId || !sourceId.startsWith(RASTER_SOURCE_PREFIX)) {
    return layers;
  }
  const layerId = sourceId.slice(RASTER_SOURCE_PREFIX.length);
  let changed = false;
  const next = layers.map((layer) => {
    if (layer.id !== layerId || layer.loadStatus === 'active' || layer.loadStatus === 'error') {
      return layer;
    }
    changed = true;
    const { errorMessage: _ignored, ...rest } = layer;
    return {
      ...rest,
      loadStatus: 'active' as const,
    };
  });
  return changed ? next : layers;
}

/**
 * Adapt an ActiveRasterLayer into the ActiveInjectedLayer contract used by
 * LayerAttributionBar so raster and vector overlays share unified controls.
 */
export function toActiveInjectedLayer(layer: ActiveRasterLayer): ActiveInjectedLayer {
  return {
    id: layer.id,
    title: layer.title,
    attribution: layer.attribution,
    provenance: layer.provenance,
    sourceType: 'google_earth_engine',
    license: layer.license,
    color: layer.color,
    opacity: layer.opacity,
    visible: layer.visible,
    layerKind: 'raster',
    loadStatus: layer.loadStatus,
    errorMessage: layer.errorMessage,
  };
}
