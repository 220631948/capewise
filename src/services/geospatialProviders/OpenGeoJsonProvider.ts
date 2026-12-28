/**
 * ============================================================
 * FILE: src/services/geospatialProviders/OpenGeoJsonProvider.ts
 * PURPOSE:
 *   Geospatial Data Provider adapter for arbitrary external GeoJSON endpoints,
 *   OGC Web Feature Services (WFS), and uploaded spatial files.
 *   Provides rigorous validation against EPSG:4326 spatial invariants,
 *   rejects Null-Island [0,0] geometries, and normalizes feature payloads.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider interface for external/custom GeoJSON
 *   - Validate GeoJSON schemas (FeatureCollection, Feature, Geometry)
 *   - Enforce EPSG:4326 [longitude, latitude] coordinate bounds [-180..180, -90..90]
 *   - Reject Null-Island [0,0] coordinate centroids with structured feedback
 *   - Ingest user-provided URLs and convert to DiscoveredGeospatialLayer contracts
 *   - Tag layers with 'persisted_import' or 'live_external_layer' provenance
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry; consumed by OpenDataPortalExplorerModal
 *   (Custom URL tab), MapPage file uploaders, and spatial import pipelines.
 *
 * KEY ELEMENTS:
 *   - OpenGeoJsonProvider class (implements GeospatialDataProvider)
 *   - validateAndNormalizeGeoJson(): Geometry invariant validation engine
 *   - ingestFromUrl(): Fetches and validates a remote spatial GeoJSON feed
 *   - checkHealth(): Confirms client-side validator readiness
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - geojson (FeatureCollection, Feature, Geometry)
 *
 * DATA FLOW:
 *   Input:
 *     Raw remote GeoJSON URLs, imported JSON payloads
 *   Output:
 *     Validated EPSG:4326 FeatureCollections and DiscoveredGeospatialLayer instances
 *
 * CHANGE NOTES:
 *   - Built for CapeWise Extensible Geospatial Provider Architecture
 *   - Added strict Null-Island [0,0] rejection per AGENTS.md Section 2
 *   - Dynamic bounding box calculation
 *
 * AI AGENT NOTES:
 *   - Always reject [0,0] coordinates before passing features to MapLibre
 *   - Ensure right-hand polygon winding where possible
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import type { FeatureCollection, Feature } from 'geojson';
import { filterDiscoveredLayers } from './providerLayerHelpers';
import {
  NULL_ISLAND_EPSILON_1E4,
  validateGeoJsonCollection,
  type GeoJsonFeatureLike,
} from '@/utils/coordinateGuards';
import { fetchWithOsintTimeout } from '@/lib/osint/reliabilityEnvelope';

export interface GeoJsonValidationResult {
  valid: boolean;
  error?: string;
  featureCount?: number;
  rejectedNullIslandCount?: number;
  bbox?: [number, number, number, number];
  normalizedCollection?: FeatureCollection;
}

export class OpenGeoJsonProvider implements GeospatialDataProvider {
  readonly id = 'open-geojson-provider';
  readonly name = 'Open GeoJSON & OGC Feed Ingester';
  readonly sourceType = 'open_geojson' as const;
  readonly description =
    'Direct ingestion and live validation of custom GeoJSON endpoints and OGC feeds. Enforces EPSG:4326 standard coordinates and Null-Island [0,0] spatial rejection.';
  readonly defaultAttribution = 'Open Geospatial Feed / User Ingested Layer';

  private registeredLayers: Map<string, DiscoveredGeospatialLayer> = new Map();

  async checkHealth(): Promise<ProviderHealthStatus> {
    return {
      status: 'ready',
      message: 'Client-side GeoJSON validation engine ready',
      lastChecked: new Date().toISOString(),
      latencyMs: 0
    };
  }

  /**
   * Validates raw GeoJSON against EPSG:4326 invariants, rejecting Null-Island [0,0]
   * features via the centralized coordinateGuards geometry validator.
   */
  validateAndNormalizeGeoJson(rawInput: unknown): GeoJsonValidationResult {
    const result = validateGeoJsonCollection<Feature & GeoJsonFeatureLike>(
      rawInput,
      NULL_ISLAND_EPSILON_1E4
    );

    return {
      valid: result.valid,
      error: result.error,
      featureCount: result.featureCount,
      rejectedNullIslandCount: result.rejectedNullIslandCount,
      bbox: result.bbox,
      normalizedCollection: result.normalizedCollection as FeatureCollection | undefined,
    };
  }

  /**
   * Fetches and validates a remote GeoJSON URL via /api/proxy.
   */
  async ingestFromUrl(
    url: string,
    customTitle?: string,
    attribution?: string,
    options?: { fetchImpl?: typeof fetch; timeoutMs?: number }
  ): Promise<{ layer: DiscoveredGeospatialLayer; collection: FeatureCollection }> {
    const proxyUrl = `/api/proxy?url=${encodeURIComponent(url)}`;
    const res = await fetchWithOsintTimeout(
      proxyUrl,
      {},
      {
        timeoutMs: options?.timeoutMs ?? 10000,
        fetchImpl: options?.fetchImpl,
        providerId: this.id,
        endpoint: url,
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to fetch GeoJSON from ${url}: HTTP ${res.status}`);
    }

    const rawData = await res.json();
    const validation = this.validateAndNormalizeGeoJson(rawData);

    if (!validation.valid || !validation.normalizedCollection) {
      throw new Error(validation.error || 'Invalid GeoJSON feed');
    }

    const layerId = `custom-feed-${Date.now()}`;
    const title = customTitle || `External Feed (${new URL(url).hostname})`;
    const layerAttribution = attribution || `External Service (${new URL(url).hostname})`;

    const metadata: GeospatialLayerMetadata = {
      id: layerId,
      title,
      description: `User-ingested remote spatial feed from ${url}`,
      source: 'open_geojson',
      provenance: 'live_external_layer',
      attribution: layerAttribution,
      license: 'Open Access / Specified Upstream',
      crs: 'EPSG:4326',
      geometryKind: 'composite',
      renderType: 'vector_geojson',
      spatialCoverage: 'Specified in Ingested Extent',
      defaultColor: '#0e98d9',
      defaultOpacity: 0.85,
      tags: ['custom-feed', 'open-data', 'geojson']
    };

    const layer: DiscoveredGeospatialLayer = {
      id: layerId,
      title,
      description: `User-ingested remote spatial feed from ${url}`,
      providerId: this.id,
      source: 'open_geojson',
      provenance: 'live_external_layer',
      category: 'civic',
      geometryKind: 'composite',
      renderType: 'vector_geojson',
      metadata,
      serviceUrl: url,
      isConfigured: true,
      featureCountEstimate: validation.featureCount,
      featured: false
    };

    this.registeredLayers.set(layerId, layer);
    return { layer, collection: validation.normalizedCollection };
  }

  async discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]> {
    const layers = Array.from(this.registeredLayers.values());
    return filterDiscoveredLayers(layers, query, category, { matchTags: false });
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    const layer = this.registeredLayers.get(layerId);
    return layer ? layer.metadata : null;
  }
}
