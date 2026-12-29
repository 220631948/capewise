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
  GeospatialLayerMetadata,
  ProviderHealthStatus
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

interface ProxyOrArcGisErrorPayload {
  fallback?: unknown;
  error?: unknown;
}

function extractPayloadErrorMessage(errorField: unknown): string | null {
  if (typeof errorField === 'string' && errorField.trim().length > 0) {
    return errorField.trim();
  }
  if (errorField && typeof errorField === 'object') {
    const obj = errorField as { code?: unknown; message?: unknown };
    const rawMessage =
      typeof obj.message === 'string' && obj.message.trim().length > 0
        ? obj.message.trim()
        : null;
    const rawCode =
      typeof obj.code === 'number' || typeof obj.code === 'string'
        ? String(obj.code)
        : null;
    if (rawMessage && rawCode) {
      return `${rawMessage} (code ${rawCode})`;
    }
    if (rawMessage) return rawMessage;
    if (rawCode) return `Upstream error code ${rawCode}`;
  }
  return null;
}

/**
 * Evaluates a `/api/proxy` health-check HTTP response by inspecting both HTTP
 * status and the JSON payload for proxy fallback markers (`fallback: true`) or
 * upstream ArcGIS `error` objects.
 */
export async function evaluateProxyHealthResponse(
  res: Response,
  serviceLabel: string,
  readyMessage: string,
  latencyMs: number
): Promise<ProviderHealthStatus> {
  const lastChecked = new Date().toISOString();

  if (!res.ok) {
    return {
      status: 'degraded',
      message: `${serviceLabel} proxy returned HTTP ${res.status}`,
      lastChecked,
      latencyMs
    };
  }

  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    return {
      status: 'degraded',
      message: `${serviceLabel} returned an invalid JSON health response`,
      lastChecked,
      latencyMs
    };
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      status: 'degraded',
      message: `${serviceLabel} returned an unexpected health payload`,
      lastChecked,
      latencyMs
    };
  }

  const record = payload as ProxyOrArcGisErrorPayload;
  const isFallback = record.fallback === true;
  const hasError = record.error !== undefined && record.error !== null && record.error !== false;

  if (isFallback || hasError) {
    const errorDetail = extractPayloadErrorMessage(record.error);
    const isUnavailable =
      isFallback &&
      typeof errorDetail === 'string' &&
      errorDetail.toLowerCase().includes('unavailable');

    return {
      status: isUnavailable ? 'offline' : 'degraded',
      message: errorDetail
        ? `${serviceLabel} health check failed: ${errorDetail}`
        : `${serviceLabel} returned a fallback health payload`,
      lastChecked,
      latencyMs
    };
  }

  return {
    status: 'ready',
    message: readyMessage,
    lastChecked,
    latencyMs
  };
}
