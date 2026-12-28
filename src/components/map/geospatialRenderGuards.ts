/**
 * ============================================================
 * FILE: src/components/map/geospatialRenderGuards.ts
 * PURPOSE:
 *   Pure MapLibre GL rendering guards for all GeospatialRenderType
 *   contracts, including cloud-native formats (pmtiles, geoparquet,
 *   cog, stac_catalog) and legacy vector/raster sources. Prevents
 *   runtime MapLibre crashes when encountering deferred, catalog-only,
 *   or unconfigured cloud-native layer descriptors.
 *
 * RESPONSIBILITIES:
 *   - Classify any GeospatialRenderType layer into a safe MapLibre
 *     source strategy (geojson, vector, raster) or a guarded non-crashing
 *     status with an explicit human-readable reason.
 *   - Enforce the out-of-scope guardrail for dynamic server-side COG
 *     reprojection (require a pre-tiled tileUrlTemplate for COG layers).
 *   - Normalize pmtiles:// protocol URLs and validate source-layer presence.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure guard consumed by MapPage dynamic layer rendering and
 *   verified by unit tests in src/components/map/__tests__/.
 *
 * KEY ELEMENTS:
 *   - MapLibreRenderGuardInput interface
 *   - MapLibreRenderDecision discriminated union
 *   - evaluateMapLibreRenderGuard(layer): MapLibreRenderDecision
 *   - isCloudNativeRenderType(renderType): boolean
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialRenderType)
 *   - geojson (FeatureCollection)
 *
 * DATA FLOW:
 *   Input: Dynamic or discovered layer descriptor with renderType and source URLs/data
 *   Output: Discriminated MapLibreRenderDecision for safe Source/Layer mounting
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for pmtiles, geoparquet, cog, and stac_catalog guards.
 * ============================================================
 */

import type { FeatureCollection } from 'geojson';
import type { GeospatialRenderType } from '@/types/geospatialProvider';

export interface MapLibreRenderGuardInput {
  id: string;
  renderType?: GeospatialRenderType;
  data?: FeatureCollection | null;
  tileUrlTemplate?: string;
  pmtilesUrl?: string;
  sourceLayer?: string;
  serviceUrl?: string;
  geoparquetUrl?: string;
  cogAssetUrl?: string;
  stacCatalogUrl?: string;
}

export type MapLibreRenderDecision =
  | {
      kind: 'geojson';
      renderType: GeospatialRenderType;
      data: FeatureCollection;
    }
  | {
      kind: 'vector';
      renderType: 'pmtiles' | 'vector_tiles';
      url?: string;
      tiles?: string[];
      sourceLayer: string;
    }
  | {
      kind: 'raster';
      renderType: 'raster_tiles' | 'raster_wms' | 'cog' | 'stac_catalog';
      tiles: string[];
    }
  | {
      kind: 'guarded';
      renderType: GeospatialRenderType;
      code:
        | 'EMPTY_GEOJSON'
        | 'DEFERRED_GEOPARQUET_SLICE'
        | 'INVALID_PMTILES_SOURCE'
        | 'MISSING_TILE_TEMPLATE'
        | 'COG_REPROJECTION_UNSUPPORTED'
        | 'STAC_CATALOG_ONLY';
      reason: string;
    };

export const CLOUD_NATIVE_RENDER_TYPES: ReadonlySet<GeospatialRenderType> = new Set([
  'pmtiles',
  'geoparquet',
  'cog',
  'stac_catalog',
]);

export function isCloudNativeRenderType(renderType: GeospatialRenderType): boolean {
  return CLOUD_NATIVE_RENDER_TYPES.has(renderType);
}

function hasFeatures(data: FeatureCollection | null | undefined): data is FeatureCollection {
  return Boolean(data && data.type === 'FeatureCollection' && Array.isArray(data.features) && data.features.length > 0);
}

function isValidHttpOrPmtilesUrl(rawUrl: string | undefined): rawUrl is string {
  if (!rawUrl || !rawUrl.trim()) return false;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('pmtiles://')) {
    const inner = trimmed.slice('pmtiles://'.length);
    return inner.startsWith('https://') || inner.startsWith('http://') || inner.startsWith('/');
  }
  return trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/');
}

/**
 * Evaluates a layer's `renderType` and source fields to determine the exact
 * MapLibre source strategy, or returns a non-crashing `guarded` decision when
 * required source parameters are missing or unsupported in browser MapLibre.
 */
export function evaluateMapLibreRenderGuard(
  layer: MapLibreRenderGuardInput,
): MapLibreRenderDecision {
  const renderType: GeospatialRenderType = layer.renderType ?? 'vector_geojson';

  switch (renderType) {
    case 'vector_geojson': {
      if (hasFeatures(layer.data)) {
        return { kind: 'geojson', renderType, data: layer.data };
      }
      return {
        kind: 'guarded',
        renderType,
        code: 'EMPTY_GEOJSON',
        reason: 'GeoJSON layer has no features to render.',
      };
    }

    case 'geoparquet': {
      // GeoParquet datasets are streamed server-side and delivered to MapLibre as
      // viewport-bounded EPSG:4326 GeoJSON slices to keep browser memory bounded.
      if (hasFeatures(layer.data)) {
        return { kind: 'geojson', renderType, data: layer.data };
      }
      return {
        kind: 'guarded',
        renderType,
        code: 'DEFERRED_GEOPARQUET_SLICE',
        reason: 'GeoParquet layer requires a server-side spatial slice before MapLibre rendering.',
      };
    }

    case 'pmtiles': {
      const candidateUrl = layer.pmtilesUrl ?? layer.tileUrlTemplate ?? layer.serviceUrl;
      const sourceLayer = layer.sourceLayer?.trim();
      if (!isValidHttpOrPmtilesUrl(candidateUrl) || !sourceLayer) {
        return {
          kind: 'guarded',
          renderType,
          code: 'INVALID_PMTILES_SOURCE',
          reason: 'PMTiles layer requires a valid pmtilesUrl and sourceLayer before mounting.',
        };
      }
      const normalizedUrl = candidateUrl.startsWith('pmtiles://')
        ? candidateUrl
        : `pmtiles://${candidateUrl}`;
      return {
        kind: 'vector',
        renderType,
        url: normalizedUrl,
        sourceLayer,
      };
    }

    case 'vector_tiles': {
      const template = layer.tileUrlTemplate ?? layer.serviceUrl;
      const sourceLayer = layer.sourceLayer?.trim();
      if (!isValidHttpOrPmtilesUrl(template) || !sourceLayer) {
        return {
          kind: 'guarded',
          renderType,
          code: 'MISSING_TILE_TEMPLATE',
          reason: 'Vector tile layer requires both tileUrlTemplate and sourceLayer.',
        };
      }
      return {
        kind: 'vector',
        renderType,
        tiles: [template],
        sourceLayer,
      };
    }

    case 'raster_tiles':
    case 'raster_wms': {
      const template = layer.tileUrlTemplate ?? layer.serviceUrl;
      if (!isValidHttpOrPmtilesUrl(template)) {
        return {
          kind: 'guarded',
          renderType,
          code: 'MISSING_TILE_TEMPLATE',
          reason: `Raster layer (${renderType}) requires a valid tileUrlTemplate.`,
        };
      }
      return {
        kind: 'raster',
        renderType,
        tiles: [template],
      };
    }

    case 'cog': {
      // Dynamic server-side COG reprojection is out of scope; only pre-tiled COG
      // endpoints with an explicit tileUrlTemplate may be mounted as MapLibre raster tiles.
      if (isValidHttpOrPmtilesUrl(layer.tileUrlTemplate)) {
        return {
          kind: 'raster',
          renderType,
          tiles: [layer.tileUrlTemplate],
        };
      }
      return {
        kind: 'guarded',
        renderType,
        code: 'COG_REPROJECTION_UNSUPPORTED',
        reason:
          'Direct Cloud Optimized GeoTIFF rendering requires a pre-tiled tileUrlTemplate; dynamic server-side COG reprojection is out of scope.',
      };
    }

    case 'stac_catalog': {
      if (isValidHttpOrPmtilesUrl(layer.tileUrlTemplate)) {
        return {
          kind: 'raster',
          renderType,
          tiles: [layer.tileUrlTemplate],
        };
      }
      if (hasFeatures(layer.data)) {
        return {
          kind: 'geojson',
          renderType,
          data: layer.data,
        };
      }
      return {
        kind: 'guarded',
        renderType,
        code: 'STAC_CATALOG_ONLY',
        reason:
          'STAC catalog descriptors require a resolved tileUrlTemplate or footprint FeatureCollection before MapLibre rendering.',
      };
    }
  }
}
