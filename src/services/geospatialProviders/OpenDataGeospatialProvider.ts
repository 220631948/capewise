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
 *   - 2026-12-31: Added defensive ArcGIS JSON error-envelope inspection in
 *     checkHealth() so both normalized non-2xx proxy errors and raw HTTP 200
 *     ArcGIS error payloads report status 'degraded'.
 *   - 2026-12-30: Added findCachedLayer/resolveLayerById and updated getLayerMetadata to resolve cached live-discovered layers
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
import {
  CURATED_OPEN_DATASETS,
  getOpenDatasetById
} from '@/services/openDataCatalogService';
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

      if (!res.ok) {
        return {
          status: 'degraded',
          message: `${this.healthConfig.degradedMessagePrefix} ${res.status}`,
          lastChecked: new Date().toISOString(),
          latencyMs
        };
      }

      try {
        const body = (await res.json()) as unknown;
        if (body && typeof body === 'object' && !Array.isArray(body) && 'error' in body) {
          const rawError = (body as Record<string, unknown>).error;
          const isErrorObj =
            typeof rawError === 'object' && rawError !== null && !Array.isArray(rawError);
          const isErrorStr = typeof rawError === 'string' && rawError.trim().length > 0;
          if (isErrorObj || isErrorStr) {
            const errObj = isErrorObj ? (rawError as Record<string, unknown>) : undefined;
            const errCode =
              errObj?.code !== undefined && errObj?.code !== null ? String(errObj.code) : undefined;
            const errMsg = isErrorStr
              ? rawError.trim()
              : typeof errObj?.message === 'string' && errObj.message.trim().length > 0
                ? errObj.message.trim()
                : 'Upstream ArcGIS error';
            return {
              status: 'degraded',
              message: `${this.healthConfig.degradedMessagePrefix} error${errCode ? ` (${errCode})` : ''}: ${errMsg}`,
              lastChecked: new Date().toISOString(),
              latencyMs
            };
          }
        }
      } catch {
        // Non-JSON 200 responses continue to resolve as ready.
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

  protected findCachedLayer(layerId: string): DiscoveredGeospatialLayer | null {
    const curated = this.catalogLayers.find(layer => layer.id === layerId);
    if (curated) {
      return curated;
    }

    const liveDataset = getOpenDatasetById(layerId);
    if (liveDataset && liveDataset.sourcePortal === this.sourcePortal) {
      return this.mapOpenDatasetToDiscoveredLayer(liveDataset);
    }

    return null;
  }

  async resolveLayerById(layerId: string): Promise<DiscoveredGeospatialLayer | null> {
    return this.findCachedLayer(layerId);
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    const curatedMetadata = findLayerMetadata(this.catalogLayers, layerId);
    if (curatedMetadata) {
      return curatedMetadata;
    }

    const resolved = await this.resolveLayerById(layerId);
    return resolved ? resolved.metadata : null;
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
