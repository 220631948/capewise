/**
 * ============================================================
 * FILE: src/services/geospatialProviders/CityOfCapeTownProvider.ts
 * PURPOSE:
 *   Geospatial Data Provider adapter for the City of Cape Town (CoCT)
 *   statutory Open Data Portal and ArcGIS Online organization (nyYfO9SxHU2ChQd9).
 *   Delivers live cadastral boundaries, DMS zoning regulations, general valuation
 *   comparisons, tree canopies, and transport infrastructure.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider interface for City of Cape Town services
 *   - Query ArcGIS REST FeatureServers with outSR=4326 via backend /api/proxy
 *   - Validate coordinates against EPSG:4326 invariants and Cape Town bounding box
 *   - Support dynamic ArcGIS Online Hub search across official municipal datasets
 *   - Return normalized DiscoveredGeospatialLayer records with statutory attribution
 *
 * ARCHITECTURE ROLE:
 *   Registered inside GeospatialProviderRegistry; consumed by OpenDataPortalExplorerModal,
 *   MapPage dynamic vector layers, and CadastreDataTableModal workbench.
 *
 * KEY ELEMENTS:
 *   - CityOfCapeTownProvider class (extends OpenDataGeospatialProvider)
 *   - discoverLayers(): Returns curated municipal layers and live ArcGIS Hub search hits
 *   - fetchGeoJson(): Fetches live GeoJSON with optional bounding box filtering
 *
 * DEPENDENCIES:
 *   - ./OpenDataGeospatialProvider (shared Open Data base class)
 *   - @/types/geospatialProvider (DiscoveredGeospatialLayer)
 *   - @/services/openDataCatalogService (getOpenDatasetById, queryOpenDatasetGeoJson, searchLiveArcGisHub)
 *   - @/registry/gisEndpoints (COCT_AGOL_SERVICES_CATALOG_URL)
 *   - geojson (FeatureCollection)
 *
 * DATA FLOW:
 *   Input:
 *     Layer IDs, spatial bbox extents, search keywords
 *   Output:
 *     Normalized DiscoveredGeospatialLayer metadata and EPSG:4326 FeatureCollections
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added resolveLayerById() and on-demand live catalog fallback in fetchGeoJson() for cct-live-* layers
 *   - Integrated into CapeWise Extensible Provider Architecture
 *   - Extracted shared Open Data mapping, health checks, and metadata lookup to OpenDataGeospatialProvider
 *   - Live proxying routes exclusively through /api/proxy to maintain zero-token client security
 *   - Enforces EPSG:4326 [longitude, latitude] invariants and rejects [0,0] Null-Island
 *
 * AI AGENT NOTES:
 *   - Never hardcode private API keys; upstream FeatureServers are public municipal open data
 *   - Preserve provenance tag 'live_external_layer' on all returned layers
 * ============================================================
 */

import type { DiscoveredGeospatialLayer } from '@/types/geospatialProvider';
import {
  getOpenDatasetById,
  queryOpenDatasetGeoJson,
  resolveLiveOpenDatasetById,
  searchLiveArcGisHub
} from '@/services/openDataCatalogService';
import type { FeatureCollection } from 'geojson';
import { COCT_AGOL_SERVICES_CATALOG_URL } from '@/registry/gisEndpoints';
import { OpenDataGeospatialProvider } from './OpenDataGeospatialProvider';

export class CityOfCapeTownProvider extends OpenDataGeospatialProvider<'cct_arcgis_hub'> {
  constructor() {
    super({
      id: 'cct-arcgis-provider',
      name: 'City of Cape Town Open Data',
      sourceType: 'cct_arcgis_hub',
      description:
        'Official statutory GIS cadastre, zoning, valuation rolls, and municipal infrastructure from City of Cape Town ArcGIS Online Organization nyYfO9SxHU2ChQd9 and esapqa.capetown.gov.za.',
      defaultAttribution:
        'City of Cape Town — Open Data Portal (Spatial Planning & Environment)',
      sourcePortal: 'City of Cape Town ODP',
      defaultLicense: 'City of Cape Town Open Data Policy',
      spatialCoverage: 'City of Cape Town Metropolitan Municipality',
      defaultOpacity: 0.85,
      health: {
        testUrl: COCT_AGOL_SERVICES_CATALOG_URL,
        degradedMessagePrefix: 'CoCT ArcGIS proxy returned HTTP',
        readyMessage: 'City of Cape Town ArcGIS FeatureServer online and responsive',
        offlineFallbackMessage: 'Failed to reach CoCT ArcGIS services'
      }
    });
  }

  override async discoverLayers(
    query?: string,
    category?: string
  ): Promise<DiscoveredGeospatialLayer[]> {
    const cleanQuery = (query || '').toLowerCase().trim();

    // 1. Filter local curated layers
    const matchedCurated = await super.discoverLayers(query, category);

    // 2. If user provided a specific search query with > 2 characters, search remote ArcGIS Hub
    if (cleanQuery.length >= 3) {
      try {
        const liveHits = await searchLiveArcGisHub(cleanQuery);
        const discoveredLive = liveHits
          .filter(hit => !this.catalogLayers.some(c => c.id === hit.id))
          .map(hit => this.mapOpenDatasetToDiscoveredLayer(hit));

        return [...matchedCurated, ...discoveredLive];
      } catch (err) {
        console.warn('[CityOfCapeTownProvider] Remote search fallback to curated:', err);
        return matchedCurated;
      }
    }

    return matchedCurated;
  }

  override async resolveLayerById(layerId: string): Promise<DiscoveredGeospatialLayer | null> {
    const cached = this.findCachedLayer(layerId);
    if (cached) {
      return cached;
    }

    if (layerId.startsWith('cct-live-')) {
      const liveItem = await resolveLiveOpenDatasetById(layerId);
      if (liveItem && liveItem.sourcePortal === this.sourcePortal) {
        return this.mapOpenDatasetToDiscoveredLayer(liveItem);
      }
    }

    return null;
  }

  async fetchGeoJson(
    layerId: string,
    options?: {
      bbox?: [number, number, number, number];
      limit?: number;
      whereClause?: string;
    }
  ): Promise<FeatureCollection> {
    // ⚡ O(1) Map lookup across curated and live-discovered layers, with on-demand fallback for cct-live-* IDs
    let item = getOpenDatasetById(layerId);
    if (!item && layerId.startsWith('cct-live-')) {
      item = await resolveLiveOpenDatasetById(layerId);
    }
    if (!item) {
      throw new Error(`Layer ${layerId} not found in City of Cape Town catalog`);
    }

    const payload = await queryOpenDatasetGeoJson(item, {
      bbox: options?.bbox,
      limit: options?.limit || 100,
      where: options?.whereClause || '1=1'
    });

    return payload.featureCollection;
  }
}

export const cityOfCapeTownProvider = new CityOfCapeTownProvider();
