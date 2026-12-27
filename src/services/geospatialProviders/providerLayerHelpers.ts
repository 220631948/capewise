/**
 * ============================================================
 * FILE: src/services/geospatialProviders/providerLayerHelpers.ts
 * PURPOSE:
 *   Shared layer discovery filtering and metadata lookup helpers for
 *   CapeWise geospatial data providers. Eliminates duplicated inline
 *   category/query filtering and Array.find metadata lookups across
 *   provider implementations while preserving provider-specific options.
 *
 * RESPONSIBILITIES:
 *   - Filter DiscoveredGeospatialLayer catalogs by category and search query
 *   - Support provider-specific matchTags and trimQuery options
 *   - Resolve GeospatialLayerMetadata by layerId from a layer array
 *   - Delegate metadata lookup through a provider's discoverLayers() method
 *
 * ARCHITECTURE ROLE:
 *   Internal helper module shared by geospatial providers under
 *   src/services/geospatialProviders/. Preserves the GeospatialDataProvider
 *   contract and exact runtime behavior of every provider.
 *
 * KEY ELEMENTS:
 *   - FilterDiscoveredLayersOptions interface
 *   - filterDiscoveredLayers(): Category and text query filtering
 *   - findLayerMetadata(): Direct array lookup for layer metadata
 *   - findDiscoveredLayerMetadata(): Async provider discovery + lookup helper
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (DiscoveredGeospatialLayer, GeospatialDataProvider, GeospatialLayerMetadata)
 *
 * DATA FLOW:
 *   Input:
 *     Layer arrays or GeospatialDataProvider instances, optional query/category filters, layerId
 *   Output:
 *     Filtered DiscoveredGeospatialLayer[] or matching GeospatialLayerMetadata | null
 *
 * CHANGE NOTES:
 *   - Extracted shared layer filtering and metadata lookup helpers from geospatial providers
 *
 * AI AGENT NOTES:
 *   - Keep matchTags default true and trimQuery default true to match standard providers
 *   - Preserve whitespace-only query no-op even when trimQuery is false (StacSentinelProvider)
 * ============================================================
 */

import type {
  DiscoveredGeospatialLayer,
  GeospatialDataProvider,
  GeospatialLayerMetadata
} from '@/types/geospatialProvider';

export interface FilterDiscoveredLayersOptions {
  matchTags?: boolean;
  trimQuery?: boolean;
}

/**
 * Filters a list of discovered geospatial layers by optional category and text query.
 */
export function filterDiscoveredLayers(
  layers: DiscoveredGeospatialLayer[],
  query?: string,
  category?: string,
  options: FilterDiscoveredLayersOptions = {}
): DiscoveredGeospatialLayer[] {
  const { matchTags = true, trimQuery = true } = options;
  const trimmedQuery = (query || '').trim();
  const normalizedQuery = trimmedQuery
    ? (trimQuery ? trimmedQuery : query || '').toLowerCase()
    : '';

  return layers.filter(layer => {
    const matchesCategory = !category || category === 'all' || layer.category === category;
    if (!matchesCategory) {
      return false;
    }

    if (!normalizedQuery) {
      return true;
    }

    return (
      layer.title.toLowerCase().includes(normalizedQuery) ||
      layer.description.toLowerCase().includes(normalizedQuery) ||
      (matchTags && layer.metadata.tags.some(tag => tag.toLowerCase().includes(normalizedQuery)))
    );
  });
}

/**
 * Finds metadata for a layer by ID within a discovered layers array.
 */
export function findLayerMetadata(
  layers: DiscoveredGeospatialLayer[],
  layerId: string
): GeospatialLayerMetadata | null {
  const layer = layers.find(l => l.id === layerId);
  return layer ? layer.metadata : null;
}

/**
 * Discovers layers from a provider and returns metadata for the matching layer ID.
 */
export async function findDiscoveredLayerMetadata(
  provider: Pick<GeospatialDataProvider, 'discoverLayers'>,
  layerId: string
): Promise<GeospatialLayerMetadata | null> {
  const layers = await provider.discoverLayers();
  return findLayerMetadata(layers, layerId);
}
