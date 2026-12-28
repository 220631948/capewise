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
 *   - CityOfCapeTownProvider class (implements GeospatialDataProvider)
 *   - checkHealth(): Verifies upstream ArcGIS proxy connectivity
 *   - discoverLayers(): Returns curated municipal layers and live search hits
 *   - fetchGeoJson(): Fetches live GeoJSON with optional bounding box filtering
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - @/types/openData (OpenDatasetItem)
 *   - @/services/openDataCatalogService (CURATED_OPEN_DATASETS, queryOpenDatasetGeoJson, searchLiveArcGisHub)
 *   - geojson (FeatureCollection)
 *
 * DATA FLOW:
 *   Input:
 *     Layer IDs, spatial bbox extents, search keywords
 *   Output:
 *     Normalized DiscoveredGeospatialLayer metadata and EPSG:4326 FeatureCollections
 *
 * CHANGE NOTES:
 *   - Integrated into CapeWise Extensible Provider Architecture
 *   - Live proxying routes exclusively through /api/proxy to maintain zero-token client security
 *   - Enforces EPSG:4326 [longitude, latitude] invariants and rejects [0,0] Null-Island
 *
 * AI AGENT NOTES:
 *   - Never hardcode private API keys; upstream FeatureServers are public municipal open data
 *   - Preserve provenance tag 'live_external_layer' on all returned layers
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
  queryOpenDatasetGeoJson,
  searchLiveArcGisHub
} from '@/services/openDataCatalogService';
import type { OpenDatasetItem } from '@/types/openData';
import type { FeatureCollection } from 'geojson';
import { filterDiscoveredLayers, findLayerMetadata } from './providerLayerHelpers';
import { COCT_GIS_AGSEXT_BASE } from '@/config/cctOpenDataConfig';

function extractArcGisErrorMessage(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const err = (payload as Record<string, unknown>).error;
  if (!err) return null;
  if (typeof err === 'string') return err;
  if (typeof err === 'object' && !Array.isArray(err)) {
    const obj = err as Record<string, unknown>;
    const code = obj.code !== undefined ? String(obj.code) : '';
    const msg = typeof obj.message === 'string' ? obj.message : 'ArcGIS service error';
    return code ? `ArcGIS error ${code}: ${msg}` : msg;
  }
  return 'ArcGIS service error';
}

export class CityOfCapeTownProvider implements GeospatialDataProvider {
  readonly id = 'cct-arcgis-provider';
  readonly name = 'City of Cape Town Open Data';
  readonly sourceType = 'cct_arcgis_hub' as const;
  readonly description =
    'Official statutory GIS cadastre, zoning, valuation rolls, and municipal infrastructure from City of Cape Town ArcGIS Online Organization nyYfO9SxHU2ChQd9 and citymaps.capetown.gov.za.';
  readonly defaultAttribution =
    'City of Cape Town — Open Data Portal (Spatial Planning & Environment)';

  private curatedLayers: DiscoveredGeospatialLayer[] = [];

  constructor() {
    this.initializeCuratedCatalog();
  }

  private initializeCuratedCatalog(): void {
    const cctItems = CURATED_OPEN_DATASETS.filter(
      item => item.sourcePortal === 'City of Cape Town ODP'
    );

    this.curatedLayers = cctItems.map(item => this.mapOpenDatasetToDiscoveredLayer(item));
  }

  private mapOpenDatasetToDiscoveredLayer(item: OpenDatasetItem): DiscoveredGeospatialLayer {
    const metadata: GeospatialLayerMetadata = {
      id: item.id,
      title: item.title,
      description: item.description,
      source: 'cct_arcgis_hub',
      provenance: 'live_external_layer',
      attribution: item.attribution || this.defaultAttribution,
      license: item.license || 'City of Cape Town Open Data Policy',
      crs: 'EPSG:4326',
      geometryKind: item.geometryType,
      renderType: 'vector_geojson',
      spatialCoverage: 'City of Cape Town Metropolitan Municipality',
      updateFrequency: item.updateCycle,
      defaultColor: item.color,
      defaultOpacity: 0.85,
      tags: item.tags,
      fieldDefinitions: item.keyFields.map(f => ({ name: f, type: 'string', alias: f }))
    };

    return {
      id: item.id,
      title: item.title,
      description: item.description,
      providerId: this.id,
      source: 'cct_arcgis_hub',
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
    const probes = [
      {
        label: 'services6.arcgis.com',
        url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services?f=json',
      },
      {
        label: 'citymaps.capetown.gov.za',
        url: `${COCT_GIS_AGSEXT_BASE}?f=json`,
      },
    ];

    const probeEndpoint = async (probe: { label: string; url: string }) => {
      try {
        const proxyUrl = `/api/proxy?url=${encodeURIComponent(probe.url)}`;
        const res = await fetch(proxyUrl);
        if (!res.ok) {
          return {
            ok: false as const,
            networkError: false as const,
            reason: `${probe.label} returned HTTP ${res.status}`,
          };
        }
        let data: unknown;
        try {
          data = await res.json();
        } catch {
          return {
            ok: false as const,
            networkError: false as const,
            reason: `${probe.label} returned invalid JSON`,
          };
        }
        const arcgisErr = extractArcGisErrorMessage(data);
        if (arcgisErr) {
          return {
            ok: false as const,
            networkError: false as const,
            reason: `${probe.label} returned ${arcgisErr}`,
          };
        }
        return { ok: true as const, networkError: false as const, reason: '' };
      } catch (err: unknown) {
        return {
          ok: false as const,
          networkError: true as const,
          reason: `${probe.label}: ${err instanceof Error ? err.message : 'network failure'}`,
        };
      }
    };

    const results = await Promise.all(probes.map(probeEndpoint));
    const latencyMs = Date.now() - startTime;
    const failures = results.filter((r) => !r.ok);

    if (failures.length === 0) {
      return {
        status: 'ready',
        message: 'City of Cape Town ArcGIS Online and CityMaps services online and responsive',
        lastChecked: new Date().toISOString(),
        latencyMs,
      };
    }

    const allNetworkErrors = failures.length === results.length && failures.every((f) => f.networkError);
    return {
      status: allNetworkErrors ? 'offline' : 'degraded',
      message: failures.map((f) => f.reason).join('; '),
      lastChecked: new Date().toISOString(),
      latencyMs,
    };
  }

  async discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]> {
    const cleanQuery = (query || '').toLowerCase().trim();

    // 1. Filter local curated layers
    const matchedCurated = filterDiscoveredLayers(this.curatedLayers, query, category);

    // 2. If user provided a specific search query with > 2 characters, search remote ArcGIS Hub
    if (cleanQuery.length >= 3) {
      try {
        const liveHits = await searchLiveArcGisHub(cleanQuery);
        const discoveredLive = liveHits
          .filter(hit => !this.curatedLayers.some(c => c.id === hit.id))
          .map(hit => this.mapOpenDatasetToDiscoveredLayer(hit));

        return [...matchedCurated, ...discoveredLive];
      } catch (err) {
        console.warn('[CityOfCapeTownProvider] Remote search fallback to curated:', err);
        return matchedCurated;
      }
    }

    return matchedCurated;
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findLayerMetadata(this.curatedLayers, layerId);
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
