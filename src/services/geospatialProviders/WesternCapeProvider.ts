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
 *   - WesternCapeProvider class (extends OpenDataGeospatialProvider)
 *   - createFallbackProvincialCadastreLayer(): Baseline provincial cadastre fallback
 *   - mapOpenDatasetToDiscoveredLayer(): Enriches wcg-provincial-cadastre with SG21 farm field definitions
 *   - fetchGeoJson(): Fetches live GeoJSON with EPSG:4326 outSR
 *   - lookupProvincialFarm() / searchProvincialFarms(): SG21 provincial farm resolution helpers
 *
 * DEPENDENCIES:
 *   - ./OpenDataGeospatialProvider (shared Open Data base class)
 *   - @/types/geospatialProvider (DiscoveredGeospatialLayer, GeospatialLayerMetadata)
 *   - @/types/openData (OpenDatasetItem)
 *   - @/services/openDataCatalogService (getOpenDatasetById, queryOpenDatasetGeoJson)
 *   - @/registry/gisEndpoints (WCG_SERVICES)
 *   - @/services/provincialFarmService (resolveProvincialFarmByKeyOrName, searchProvincialFarms, ProvincialFarmRecord)
 *   - geojson (FeatureCollection)
 *
 * DATA FLOW:
 *   Input:
 *     Layer IDs, provincial bounding box extents, category filters
 *   Output:
 *     DiscoveredGeospatialLayer descriptors and EPSG:4326 GeoJSON features
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Migrated fallback cadastre layer URL and checkHealth() probe from retired /server/ to live /server2/rest/services.
 *   - Extensible provider architecture implementation for Western Cape Government
 *   - Extracted shared Open Data mapping, health checks, discovery, and metadata lookup to OpenDataGeospatialProvider
 *   - Added SG21 provincial farm field definitions and lookup/search delegation
 *   - Strict Hartebeesthoek94 to standard WGS84 EPSG:4326 enforcement
 *   - Rejection of Null-Island [0,0] coordinates
 *
 * AI AGENT NOTES:
 *   - Upstream endpoints must always proxy through /api/proxy
 *   - Surface accurate department citations in LayerAttributionBar
 * ============================================================
 */

import type {
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata
} from '@/types/geospatialProvider';
import type { OpenDatasetItem } from '@/types/openData';
import {
  queryOpenDatasetGeoJson,
  resolveOpenDatasetById
} from '@/services/openDataCatalogService';
import { WCG_SERVICES } from '@/registry/gisEndpoints';
import {
  resolveProvincialFarmByKeyOrName,
  searchProvincialFarms,
  type ProvincialFarmRecord
} from '@/services/provincialFarmService';
import type { FeatureCollection } from 'geojson';
import { OpenDataGeospatialProvider } from './OpenDataGeospatialProvider';

export class WesternCapeProvider extends OpenDataGeospatialProvider<'western_cape_gov'> {
  constructor() {
    super({
      id: 'western-cape-spatial-provider',
      name: 'Western Cape Spatial Data Warehouse',
      sourceType: 'western_cape_gov',
      description:
        'Provincial spatial data warehouse providing regional agricultural holdings, CapeNature biodiversity conservation corridors, and provincial transport corridors.',
      defaultAttribution:
        'Western Cape Government — Department of Agriculture & Environmental Affairs',
      sourcePortal: 'Western Cape Government',
      defaultLicense: 'Western Cape Open Data Policy',
      spatialCoverage: 'Western Cape Province, South Africa',
      defaultOpacity: 0.8,
      health: {
        testUrl: WCG_SERVICES.healthProbeUrl,
        degradedMessagePrefix: 'Western Cape GIS proxy returned HTTP',
        readyMessage: 'Western Cape Spatial Data Warehouse responsive',
        offlineFallbackMessage: 'Unable to reach Western Cape GIS servers'
      }
    });

    // If none found in curated list, add baseline provincial cadastre
    if (this.catalogLayers.length === 0) {
      this.catalogLayers = [this.createFallbackProvincialCadastreLayer()];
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
      serviceUrl: WCG_SERVICES.planningCadastre.url,
      isConfigured: true,
      featureCountEstimate: '1,200,000 features',
      featured: false
    };
  }

  protected override mapOpenDatasetToDiscoveredLayer(
    item: OpenDatasetItem
  ): DiscoveredGeospatialLayer {
    const layer = super.mapOpenDatasetToDiscoveredLayer(item);
    if (item.id !== 'wcg-provincial-cadastre') {
      return layer;
    }

    const baseFields: NonNullable<GeospatialLayerMetadata['fieldDefinitions']> = [
      ...WesternCapeProvider.PROVINCIAL_FARM_FIELD_DEFINITIONS
    ];
    const existingNames = new Set(baseFields.map(f => f.name));
    for (const fieldName of item.keyFields) {
      if (!existingNames.has(fieldName)) {
        baseFields.push({ name: fieldName, type: 'string', alias: fieldName });
        existingNames.add(fieldName);
      }
    }

    return {
      ...layer,
      metadata: {
        ...layer.metadata,
        fieldDefinitions: baseFields
      }
    };
  }

  async fetchGeoJson(
    layerId: string,
    options?: {
      bbox?: [number, number, number, number];
      limit?: number;
      whereClause?: string;
    }
  ): Promise<FeatureCollection> {
    // Resolve from unified catalog repository
    const item = await resolveOpenDatasetById(layerId);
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
