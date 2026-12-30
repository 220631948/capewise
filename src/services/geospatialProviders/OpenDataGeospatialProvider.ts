/**
 * ============================================================
 * FILE: src/services/geospatialProviders/OpenDataGeospatialProvider.ts
 * PURPOSE:
 *   Shared abstract base class for ArcGIS Open Data Portal geospatial
 *   providers (such as City of Cape Town and Western Cape Government).
 *   Centralizes curated Open Data catalog loading, OpenDatasetItem-to-
 *   DiscoveredGeospatialLayer mapping, metadata lookup, and /api/proxy
 *   upstream health checks.
 *
 * RESPONSIBILITIES:
 *   - Implement shared GeospatialDataProvider contract fields and methods
 *   - Load and map curated datasets from CURATED_OPEN_DATASETS by sourcePortal
 *   - Map OpenDatasetItem records to normalized DiscoveredGeospatialLayer objects
 *   - Execute /api/proxy health probes with standardized ready/degraded/offline states
 *   - Provide shared discoverLayers() filtering and getLayerMetadata() lookup
 *
 * ARCHITECTURE ROLE:
 *   Abstract base class under src/services/geospatialProviders/ extended by
 *   CityOfCapeTownProvider and WesternCapeProvider. Keeps provider-specific
 *   fetchGeoJson() error semantics and custom discovery hooks in subclasses.
 *
 * KEY ELEMENTS:
 *   - OpenDataProviderHealthConfig interface
 *   - OpenDataGeospatialProviderConfig<TSource> interface
 *   - OpenDataGeospatialProvider abstract class
 *   - loadCuratedLayers(), mapOpenDatasetToDiscoveredLayer(), checkHealth()
 *   - discoverLayers(), getLayerMetadata(), abstract fetchGeoJson()
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - @/types/openData (OpenDatasetItem)
 *   - @/services/openDataCatalogService (CURATED_OPEN_DATASETS)
 *   - ./providerLayerHelpers (filterDiscoveredLayers, findLayerMetadata)
 *   - geojson (FeatureCollection)
 *
 * DATA FLOW:
 *   Input:
 *     Typed constructor config, optional query/category filters, layer IDs
 *   Output:
 *     Normalized DiscoveredGeospatialLayer arrays, GeospatialLayerMetadata, and ProviderHealthStatus
 *
 * CHANGE NOTES:
 *   - Extracted shared Open Data layer mapping, catalog loading, metadata lookup,
 *     and /api/proxy health checks from CityOfCapeTownProvider and WesternCapeProvider
 *
 * AI AGENT NOTES:
 *   - Pass all varying provider constants explicitly to super(config); never read
 *     abstract subclass properties inside the base constructor
 *   - Preserve provenance tag 'live_external_layer' and EPSG:4326 CRS on mapped layers
 *   - Do not unify fetchGeoJson() here; subclasses intentionally differ on missing layers
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  GeospatialLayerSource,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import { CURATED_OPEN_DATASETS } from '@/services/openDataCatalogService';
import type { OpenDatasetItem } from '@/types/openData';
import type { FeatureCollection } from 'geojson';
import { filterDiscoveredLayers, findLayerMetadata } from './providerLayerHelpers';

export interface OpenDataProviderHealthConfig {
  testUrl: string;
  degradedMessagePrefix: string;
  readyMessage: string;
  offlineFallbackMessage: string;
}

export interface OpenDataGeospatialProviderConfig<
  TSource extends GeospatialLayerSource = GeospatialLayerSource
> {
  id: string;
  name: string;
  sourceType: TSource;
  description: string;
  defaultAttribution: string;
  sourcePortal: OpenDatasetItem['sourcePortal'];
  defaultLicense: string;
  spatialCoverage: string;
  defaultOpacity: number;
  health: OpenDataProviderHealthConfig;
}

export abstract class OpenDataGeospatialProvider<
  TSource extends GeospatialLayerSource = GeospatialLayerSource
> implements GeospatialDataProvider {
  readonly id: string;
  readonly name: string;
  readonly sourceType: TSource;
  readonly description: string;
  readonly defaultAttribution: string;

  protected readonly sourcePortal: OpenDatasetItem['sourcePortal'];
  protected readonly defaultLicense: string;
  protected readonly spatialCoverage: string;
  protected readonly defaultOpacity: number;
  protected readonly healthConfig: OpenDataProviderHealthConfig;
  protected catalogLayers: DiscoveredGeospatialLayer[];

  constructor(config: OpenDataGeospatialProviderConfig<TSource>) {
    this.id = config.id;
    this.name = config.name;
    this.sourceType = config.sourceType;
    this.description = config.description;
    this.defaultAttribution = config.defaultAttribution;
    this.sourcePortal = config.sourcePortal;
    this.defaultLicense = config.defaultLicense;
    this.spatialCoverage = config.spatialCoverage;
    this.defaultOpacity = config.defaultOpacity;
    this.healthConfig = config.health;
    this.catalogLayers = this.loadCuratedLayers();
  }

  protected loadCuratedLayers(
    datasets: readonly OpenDatasetItem[] = CURATED_OPEN_DATASETS
  ): DiscoveredGeospatialLayer[] {
    return datasets
      .filter(item => item.sourcePortal === this.sourcePortal)
      .map(item => this.mapOpenDatasetToDiscoveredLayer(item));
  }

  protected mapOpenDatasetToDiscoveredLayer(item: OpenDatasetItem): DiscoveredGeospatialLayer {
    const metadata: GeospatialLayerMetadata = {
      id: item.id,
      title: item.title,
      description: item.description,
      source: this.sourceType,
      provenance: 'live_external_layer',
      attribution: item.attribution || this.defaultAttribution,
      license: item.license || this.defaultLicense,
      crs: 'EPSG:4326',
      geometryKind: item.geometryType,
      renderType: 'vector_geojson',
      spatialCoverage: this.spatialCoverage,
      updateFrequency: item.updateCycle,
      defaultColor: item.color,
      defaultOpacity: this.defaultOpacity,
      tags: item.tags,
      fieldDefinitions: item.keyFields.map(f => ({ name: f, type: 'string', alias: f }))
    };

    return {
      id: item.id,
      title: item.title,
      description: item.description,
      providerId: this.id,
      source: this.sourceType,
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

  async checkHealth(): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      const proxyUrl = `/api/proxy?url=${encodeURIComponent(this.healthConfig.testUrl)}`;
      const res = await fetch(proxyUrl);
      const latencyMs = Date.now() - startTime;

      let payload: Record<string, unknown> | null = null;
      try {
        const parsed: unknown = await res.json();
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          payload = parsed as Record<string, unknown>;
        }
      } catch {
        payload = null;
      }

      if (!res.ok) {
        const detail =
          typeof payload?.error === 'string' && payload.error.trim().length > 0
            ? payload.error
            : `${this.healthConfig.degradedMessagePrefix} ${res.status}`;
        return {
          status: res.status === 503 || res.status === 504 ? 'offline' : 'degraded',
          message: detail,
          lastChecked: new Date().toISOString(),
          latencyMs
        };
      }

      if (!payload) {
        return {
          status: 'degraded',
          message: `${this.name} health check returned non-JSON payload`,
          lastChecked: new Date().toISOString(),
          latencyMs
        };
      }

      if (payload.fallback === true) {
        const detail =
          typeof payload.error === 'string' && payload.error.trim().length > 0
            ? payload.error
            : `${this.name} proxy returned fallback payload`;
        return {
          status: 'degraded',
          message: detail,
          lastChecked: new Date().toISOString(),
          latencyMs
        };
      }

      if (payload.error) {
        const errObj = payload.error as {
          message?: unknown;
          description?: unknown;
          code?: unknown;
        };
        const detail =
          typeof payload.error === 'string'
            ? payload.error
            : typeof errObj.message === 'string'
              ? errObj.message
              : typeof errObj.description === 'string'
                ? errObj.description
                : `${this.name} service returned an error payload`;
        return {
          status: 'degraded',
          message: detail,
          lastChecked: new Date().toISOString(),
          latencyMs
        };
      }

      return {
        status: 'ready',
        message: this.healthConfig.readyMessage,
        lastChecked: new Date().toISOString(),
        latencyMs
      };
    } catch (err: unknown) {
      return {
        status: 'offline',
        message: err instanceof Error ? err.message : this.healthConfig.offlineFallbackMessage,
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - startTime
      };
    }
  }

  async discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]> {
    return filterDiscoveredLayers(this.catalogLayers, query, category);
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findLayerMetadata(this.catalogLayers, layerId);
  }

  abstract fetchGeoJson(
    layerId: string,
    options?: {
      bbox?: [number, number, number, number];
      limit?: number;
      whereClause?: string;
    }
  ): Promise<FeatureCollection>;
}
