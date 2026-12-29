/**
 * ============================================================
 * FILE: src/services/geospatialProviders/WesternCapeProvider.ts
 * PURPOSE:
 *   Geospatial Data Provider adapter for the Western Cape Government (WCG)
 *   Spatial Data Warehouse and CapeNature conservation spatial repositories.
 *   Provides regional agricultural boundaries, provincial farm registries,
 *   Critical Biodiversity Areas (CBAs), and provincial transport networks.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider interface for Western Cape spatial services
 *   - Deliver provincial cadastre, farm portions, and ecological priority overlays
 *   - Query ArcGIS REST services hosted on gis.westerncape.gov.za via /api/proxy
 *   - Validate spatial bounding boxes against the Western Cape extent
 *   - Tag layers with 'live_external_layer' provenance and statutory provincial licensing
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry; consumed by OpenDataPortalExplorerModal,
 *   MapPage regional analysis, and Environmental/Planning feasibility services.
 *
 * KEY ELEMENTS:
 *   - WesternCapeProvider class (implements GeospatialDataProvider)
 *   - checkHealth(): Verifies gis.westerncape.gov.za connectivity via proxy
 *   - discoverLayers(): Returns provincial cadastral and biodiversity layers
 *   - fetchGeoJson(): Fetches live GeoJSON with EPSG:4326 outSR
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - @/services/openDataCatalogService (CURATED_OPEN_DATASETS, queryOpenDatasetGeoJson)
 *   - geojson (FeatureCollection)
 *
 * DATA FLOW:
 *   Input:
 *     Layer IDs, provincial bounding box extents, category filters
 *   Output:
 *     DiscoveredGeospatialLayer descriptors and EPSG:4326 GeoJSON features
 *
 * CHANGE NOTES:
 *   - Extensible provider architecture implementation for Western Cape Government
 *   - Strict Hartebeesthoek94 to standard WGS84 EPSG:4326 enforcement
 *   - Rejection of Null-Island [0,0] coordinates
 *
 * AI AGENT NOTES:
 *   - Upstream endpoints must always proxy through /api/proxy
 *   - Surface accurate department citations in LayerAttributionBar
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import {
  CURATED_OPEN_DATASETS,
  getOpenDatasetById,
  queryOpenDatasetGeoJson
} from '@/services/openDataCatalogService';
import type { OpenDatasetItem } from '@/types/openData';
import type { FeatureCollection } from 'geojson';
import { filterDiscoveredLayers, findLayerMetadata } from './providerLayerHelpers';
import {
  resolveProvincialFarmByKeyOrName,
  searchProvincialFarms,
  type ProvincialFarmRecord,
} from '@/services/provincialFarmService';

export class WesternCapeProvider implements GeospatialDataProvider {
  readonly id = 'western-cape-spatial-provider';
  readonly name = 'Western Cape Spatial Data Warehouse';
  readonly sourceType = 'western_cape_gov' as const;
  readonly description =
    'Provincial spatial data warehouse providing regional agricultural holdings, CapeNature biodiversity conservation corridors, and provincial transport corridors.';
  readonly defaultAttribution =
    'Western Cape Government — Department of Agriculture & Environmental Affairs';

  private provincialLayers: DiscoveredGeospatialLayer[] = [];

  constructor() {
    this.initializeProvincialCatalog();
  }

  private initializeProvincialCatalog(): void {
    const wcgItems = CURATED_OPEN_DATASETS.filter(
      item => item.sourcePortal === 'Western Cape Government'
    );

    // If none found in curated list, add baseline provincial cadastre
    if (wcgItems.length === 0) {
      this.provincialLayers = [this.createFallbackProvincialCadastreLayer()];
    } else {
      this.provincialLayers = wcgItems.map(item => this.mapOpenDatasetToDiscoveredLayer(item));
    }
  }

  private static readonly PROVINCIAL_FARM_FIELD_DEFINITIONS: NonNullable<GeospatialLayerMetadata['fieldDefinitions']> = [
    { name: 'PRCL_KEY', type: 'string', alias: 'SG 21-Digit Parcel Key' },
    { name: 'FARM_NAME', type: 'string', alias: 'Farm Name' },
    { name: 'PORTION_NO', type: 'string', alias: 'Portion Number' },
    { name: 'RD_name', type: 'string', alias: 'Registration Division' },
    { name: 'DISTRICT', type: 'string', alias: 'Magisterial District' },
    { name: 'CSG_link', type: 'string', alias: 'Chief Surveyor-General Link' },
    { name: 'AREA_M2', type: 'number', alias: 'Area (m²)' }
  ];

  private createFallbackProvincialCadastreLayer(): DiscoveredGeospatialLayer {
    const metadata: GeospatialLayerMetadata = {
      id: 'wcg-provincial-cadastre',
      title: 'Western Cape Provincial Cadastre & Farms',
      description:
        'Provincial cadastre covering regional farms, rural agricultural holdings, and peri-urban parcels across the Western Cape.',
      source: 'western_cape_gov',
      provenance: 'live_external_layer',
      attribution: this.defaultAttribution,
      license: 'Western Cape Open Data Policy',
      crs: 'EPSG:4326',
      geometryKind: 'polygon',
      renderType: 'vector_geojson',
      spatialCoverage: 'Western Cape Province, South Africa',
      updateFrequency: 'Quarterly',
      defaultColor: '#d97706',
      defaultOpacity: 0.8,
      tags: ['western-cape', 'farms', 'cadastre', 'agriculture', 'provincial'],
      fieldDefinitions: [...WesternCapeProvider.PROVINCIAL_FARM_FIELD_DEFINITIONS]
    };

    return {
      id: 'wcg-provincial-cadastre',
      title: 'Western Cape Provincial Cadastre & Farms',
      description:
        'Provincial cadastre covering regional farms, rural agricultural holdings, and peri-urban parcels across the Western Cape.',
      providerId: this.id,
      source: 'western_cape_gov',
      provenance: 'live_external_layer',
      category: 'cadastre',
      geometryKind: 'polygon',
      renderType: 'vector_geojson',
      metadata,
      serviceUrl: 'https://gis.westerncape.gov.za/server/rest/services',
      isConfigured: true,
      featureCountEstimate: '1,200,000 features',
      featured: false
    };
  }

  private mapOpenDatasetToDiscoveredLayer(item: OpenDatasetItem): DiscoveredGeospatialLayer {
    const baseFields: NonNullable<GeospatialLayerMetadata['fieldDefinitions']> =
      item.id === 'wcg-provincial-cadastre'
        ? [...WesternCapeProvider.PROVINCIAL_FARM_FIELD_DEFINITIONS]
        : [];
    const existingNames = new Set(baseFields.map(f => f.name));
    for (const fieldName of item.keyFields) {
      if (!existingNames.has(fieldName)) {
        baseFields.push({ name: fieldName, type: 'string', alias: fieldName });
        existingNames.add(fieldName);
      }
    }

    const metadata: GeospatialLayerMetadata = {
      id: item.id,
      title: item.title,
      description: item.description,
      source: 'western_cape_gov',
      provenance: 'live_external_layer',
      attribution: item.attribution || this.defaultAttribution,
      license: item.license || 'Western Cape Open Data Policy',
      crs: 'EPSG:4326',
      geometryKind: item.geometryType,
      renderType: 'vector_geojson',
      spatialCoverage: 'Western Cape Province, South Africa',
      updateFrequency: item.updateCycle,
      defaultColor: item.color,
      defaultOpacity: 0.8,
      tags: item.tags,
      fieldDefinitions: baseFields
    };

    return {
      id: item.id,
      title: item.title,
      description: item.description,
      providerId: this.id,
      source: 'western_cape_gov',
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
      const testUrl = 'https://gis.westerncape.gov.za/server/rest/services?f=json';
      const proxyUrl = `/api/proxy?url=${encodeURIComponent(testUrl)}`;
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
            : `Western Cape GIS proxy returned HTTP ${res.status}`;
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
          message: 'Western Cape GIS health check returned non-JSON payload',
          lastChecked: new Date().toISOString(),
          latencyMs
        };
      }

      if (payload.fallback === true) {
        const detail =
          typeof payload.error === 'string' && payload.error.trim().length > 0
            ? payload.error
            : 'Western Cape GIS proxy returned fallback payload';
        return {
          status: 'degraded',
          message: detail,
          lastChecked: new Date().toISOString(),
          latencyMs
        };
      }

      if (payload.error) {
        const errObj = payload.error as { message?: unknown; description?: unknown; code?: unknown };
        const detail =
          typeof payload.error === 'string'
            ? payload.error
            : typeof errObj.message === 'string'
              ? errObj.message
              : typeof errObj.description === 'string'
                ? errObj.description
                : 'Western Cape GIS service returned an error payload';
        return {
          status: 'degraded',
          message: detail,
          lastChecked: new Date().toISOString(),
          latencyMs
        };
      }

      return {
        status: 'ready',
        message: 'Western Cape Spatial Data Warehouse responsive',
        lastChecked: new Date().toISOString(),
        latencyMs
      };
    } catch (err: unknown) {
      return {
        status: 'offline',
        message: err instanceof Error ? err.message : 'Unable to reach Western Cape GIS servers',
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - startTime
      };
    }
  }

  async discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]> {
    return filterDiscoveredLayers(this.provincialLayers, query, category);
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findLayerMetadata(this.provincialLayers, layerId);
  }

  async fetchGeoJson(
    layerId: string,
    options?: {
      bbox?: [number, number, number, number];
      limit?: number;
      whereClause?: string;
    }
  ): Promise<FeatureCollection> {
    // ⚡ O(1) Map lookup instead of O(N) array search
    const item = getOpenDatasetById(layerId);
    if (item) {
      const payload = await queryOpenDatasetGeoJson(item, {
        bbox: options?.bbox,
        limit: options?.limit || 100,
        where: options?.whereClause || '1=1'
      });
      return payload.featureCollection;
    }

    // Default empty FeatureCollection if dataset is an external catalog service
    return {
      type: 'FeatureCollection',
      features: []
    };
  }

  /**
   * Resolves a single Western Cape provincial farm portion by SG PRCL_KEY or FARM_NAME.
   */
  async lookupProvincialFarm(query: string): Promise<ProvincialFarmRecord | null> {
    return resolveProvincialFarmByKeyOrName(query);
  }

  /**
   * Searches Western Cape provincial farm portions by PRCL_KEY, FARM_NAME, RD_name, or DISTRICT.
   */
  async searchProvincialFarms(query: string, limit = 15): Promise<ProvincialFarmRecord[]> {
    return searchProvincialFarms(query, limit);
  }
}
