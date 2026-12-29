/**
 * ============================================================
 * FILE: src/services/geospatialProviders/providerLayerHelpers.ts
 * PURPOSE:
 *   Shared layer discovery filtering, metadata lookup, Open Data catalog
 *   mapping, and ArcGIS proxy health-check helpers for CapeWise geospatial
 *   data providers. Eliminates duplicated inline category/query filtering,
 *   Array.find metadata lookups, OpenDatasetItem mapping, and proxy health
 *   checks across provider implementations while preserving provider-specific
 *   options and defaults.
 *
 * RESPONSIBILITIES:
 *   - Filter DiscoveredGeospatialLayer catalogs by category and search query
 *   - Support provider-specific matchTags and trimQuery options
 *   - Resolve GeospatialLayerMetadata by layerId from a layer array
 *   - Delegate metadata lookup through a provider's discoverLayers() method
 *   - Map OpenDatasetItem records into DiscoveredGeospatialLayer descriptors
 *   - Check ArcGIS Open Data provider health through /api/proxy with latency timing
 *
 * ARCHITECTURE ROLE:
 *   Internal helper module shared by geospatial providers under
 *   src/services/geospatialProviders/. Preserves the GeospatialDataProvider
 *   contract and exact runtime behavior of every provider.
 *
 * KEY ELEMENTS:
 *   - FilterDiscoveredLayersOptions interface
 *   - OpenDatasetLayerMappingConfig interface
 *   - OpenDataProviderHealthConfig interface
 *   - filterDiscoveredLayers(): Category and text query filtering
 *   - findLayerMetadata(): Direct array lookup for layer metadata
 *   - findDiscoveredLayerMetadata(): Async provider discovery + lookup helper
 *   - mapOpenDatasetToDiscoveredLayer(): Parameterized OpenDatasetItem mapper
 *   - checkOpenDataProviderHealth(): Parameterized /api/proxy health check
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (DiscoveredGeospatialLayer, GeospatialDataProvider, GeospatialLayerMetadata, GeospatialLayerSource, ProviderHealthStatus)
 *   - @/types/openData (OpenDatasetItem)
 *
 * DATA FLOW:
 *   Input:
 *     Layer arrays, GeospatialDataProvider instances, OpenDatasetItem records, or health configs
 *   Output:
 *     Filtered DiscoveredGeospatialLayer[], GeospatialLayerMetadata | null, mapped layers, or ProviderHealthStatus
 *
 * CHANGE NOTES:
 *   - Extracted shared layer filtering and metadata lookup helpers from geospatial providers
 *   - Extracted shared Open Data catalog mapping and proxy health-check helpers for CoCT and WCG providers
 *
 * AI AGENT NOTES:
 *   - Keep matchTags default true and trimQuery default true to match standard providers
 *   - Preserve whitespace-only query no-op even when trimQuery is false (StacSentinelProvider)
 * ============================================================
 */

import type {
  DiscoveredGeospatialLayer,
  GeospatialDataProvider,
  GeospatialLayerMetadata,
  GeospatialLayerSource,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import type { OpenDatasetItem } from '@/types/openData';

export interface FilterDiscoveredLayersOptions {
  matchTags?: boolean;
  trimQuery?: boolean;
}

export interface OpenDatasetLayerMappingConfig {
  providerId: string;
  source: GeospatialLayerSource;
  defaultAttribution: string;
  defaultLicense: string;
  spatialCoverage: string;
  defaultOpacity: number;
}

export interface OpenDataProviderHealthConfig {
  testUrl: string;
  degradedMessagePrefix: string;
  readyMessage: string;
  offlineFallbackMessage: string;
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

/**
 * Maps an OpenDatasetItem into a normalized DiscoveredGeospatialLayer using
 * provider-specific attribution, license, spatial coverage, and opacity defaults.
 */
export function mapOpenDatasetToDiscoveredLayer(
  item: OpenDatasetItem,
  config: OpenDatasetLayerMappingConfig
): DiscoveredGeospatialLayer {
  const metadata: GeospatialLayerMetadata = {
    id: item.id,
    title: item.title,
    description: item.description,
    source: config.source,
    provenance: 'live_external_layer',
    attribution: item.attribution || config.defaultAttribution,
    license: item.license || config.defaultLicense,
    crs: 'EPSG:4326',
    geometryKind: item.geometryType,
    renderType: 'vector_geojson',
    spatialCoverage: config.spatialCoverage,
    updateFrequency: item.updateCycle,
    defaultColor: item.color,
    defaultOpacity: config.defaultOpacity,
    tags: item.tags,
    fieldDefinitions: item.keyFields.map(f => ({ name: f, type: 'string', alias: f }))
  };

  return {
    id: item.id,
    title: item.title,
    description: item.description,
    providerId: config.providerId,
    source: config.source,
    provenance: 'live_external_layer',
    category: item.category,
    geometryKind: item.geometryType,
    renderType: 'vector_geojson',
    metadata,
    serviceUrl: `${item.serviceUrl}/${item.layerId}`,
    isConfigured: true,
    featureCountEstimate: item.recordCountEstimate,
    featured: item.featured
  };
}

/**
 * Checks Open Data ArcGIS provider reachability via /api/proxy and returns a
 * normalized ProviderHealthStatus with latency timing and ISO timestamp.
 */
export async function checkOpenDataProviderHealth(
  config: OpenDataProviderHealthConfig
): Promise<ProviderHealthStatus> {
  const startTime = Date.now();
  try {
    const proxyUrl = `/api/proxy?url=${encodeURIComponent(config.testUrl)}`;
    const res = await fetch(proxyUrl);
    const latencyMs = Date.now() - startTime;

    if (!res.ok) {
      return {
        status: 'degraded',
        message: `${config.degradedMessagePrefix} ${res.status}`,
        lastChecked: new Date().toISOString(),
        latencyMs
      };
    }

    return {
      status: 'ready',
      message: config.readyMessage,
      lastChecked: new Date().toISOString(),
      latencyMs
    };
  } catch (err: unknown) {
    return {
      status: 'offline',
      message: err instanceof Error ? err.message : config.offlineFallbackMessage,
      lastChecked: new Date().toISOString(),
      latencyMs: Date.now() - startTime
    };
  }
}
