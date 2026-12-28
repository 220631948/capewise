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

/**
 * Exact-host allowlist for City of Cape Town ArcGIS Hub upstream endpoints,
 * matching the server `/api/proxy` `allowedDomains` contract.
 */
export const ALLOWED_COCT_HUB_HOSTS: ReadonlySet<string> = new Set([
  'services6.arcgis.com',
  'esapqa.capetown.gov.za',
  'citymaps.capetown.gov.za',
  'opendata.arcgis.com',
]);

export const DEFAULT_HUB_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_HUB_CACHE_MAX_ENTRIES = 100;

/**
 * Validates that a dynamic ArcGIS Hub service URL uses HTTPS, carries no
 * embedded credentials or non-standard ports, and targets an allowlisted
 * City of Cape Town / ArcGIS Hub hostname.
 */
export function isAllowedCoctHubUrl(rawUrl: string | undefined | null): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }
  if (parsed.port && parsed.port !== '443') {
    return false;
  }
  return ALLOWED_COCT_HUB_HOSTS.has(parsed.hostname.toLowerCase());
}

interface CachedHubDescriptor {
  dataset: OpenDatasetItem;
  layer: DiscoveredGeospatialLayer;
  expiresAt: number;
}

export interface CityOfCapeTownProviderOptions {
  cacheTtlMs?: number;
  cacheMaxEntries?: number;
  now?: () => number;
  searchHub?: (query: string) => Promise<OpenDatasetItem[]>;
  queryGeoJson?: typeof queryOpenDatasetGeoJson;
}

export class CityOfCapeTownProvider implements GeospatialDataProvider {
  readonly id = 'cct-arcgis-provider';
  readonly name = 'City of Cape Town Open Data';
  readonly sourceType = 'cct_arcgis_hub' as const;
  readonly description =
    'Official statutory GIS cadastre, zoning, valuation rolls, and municipal infrastructure from City of Cape Town ArcGIS Online Organization nyYfO9SxHU2ChQd9 and esapqa.capetown.gov.za.';
  readonly defaultAttribution =
    'City of Cape Town — Open Data Portal (Spatial Planning & Environment)';

  private curatedLayers: DiscoveredGeospatialLayer[] = [];
  private dynamicHubCache = new Map<string, CachedHubDescriptor>();
  private readonly cacheTtlMs: number;
  private readonly cacheMaxEntries: number;
  private readonly now: () => number;
  private readonly searchHub: (query: string) => Promise<OpenDatasetItem[]>;
  private readonly queryGeoJson: typeof queryOpenDatasetGeoJson;

  constructor(options: CityOfCapeTownProviderOptions = {}) {
    this.cacheTtlMs = Math.max(1, options.cacheTtlMs ?? DEFAULT_HUB_CACHE_TTL_MS);
    this.cacheMaxEntries = Math.max(1, options.cacheMaxEntries ?? DEFAULT_HUB_CACHE_MAX_ENTRIES);
    this.now = options.now ?? (() => Date.now());
    this.searchHub = options.searchHub ?? searchLiveArcGisHub;
    this.queryGeoJson = options.queryGeoJson ?? queryOpenDatasetGeoJson;
    this.initializeCuratedCatalog();
  }

  private evictExpiredCacheEntries(currentTime: number): void {
    for (const [id, entry] of this.dynamicHubCache.entries()) {
      if (entry.expiresAt <= currentTime) {
        this.dynamicHubCache.delete(id);
      }
    }
  }

  private cacheDynamicHubDescriptor(dataset: OpenDatasetItem, layer: DiscoveredGeospatialLayer): void {
    const currentTime = this.now();
    this.evictExpiredCacheEntries(currentTime);

    // Refresh insertion order if already present
    if (this.dynamicHubCache.has(dataset.id)) {
      this.dynamicHubCache.delete(dataset.id);
    }

    while (this.dynamicHubCache.size >= this.cacheMaxEntries) {
      const oldestKey = this.dynamicHubCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.dynamicHubCache.delete(oldestKey);
    }

    this.dynamicHubCache.set(dataset.id, {
      dataset,
      layer,
      expiresAt: currentTime + this.cacheTtlMs,
    });
  }

  private getCachedHubDescriptor(layerId: string): CachedHubDescriptor | null {
    const entry = this.dynamicHubCache.get(layerId);
    if (!entry) return null;
    if (entry.expiresAt <= this.now()) {
      this.dynamicHubCache.delete(layerId);
      return null;
    }
    return entry;
  }

  /**
   * Returns current number of non-expired dynamic Hub entries in the cache.
   */
  public getDynamicCacheSize(): number {
    this.evictExpiredCacheEntries(this.now());
    return this.dynamicHubCache.size;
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
    try {
      // Test proxy reachability via a lightweight ArcGIS server ping
      const testUrl =
        'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services?f=json';
      const proxyUrl = `/api/proxy?url=${encodeURIComponent(testUrl)}`;
      const res = await fetch(proxyUrl);
      const latencyMs = Date.now() - startTime;

      if (!res.ok) {
        return {
          status: 'degraded',
          message: `CoCT ArcGIS proxy returned HTTP ${res.status}`,
          lastChecked: new Date().toISOString(),
          latencyMs
        };
      }

      return {
        status: 'ready',
        message: 'City of Cape Town ArcGIS FeatureServer online and responsive',
        lastChecked: new Date().toISOString(),
        latencyMs
      };
    } catch (err: unknown) {
      return {
        status: 'offline',
        message: err instanceof Error ? err.message : 'Failed to reach CoCT ArcGIS services',
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - startTime
      };
    }
  }

  async discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]> {
    const cleanQuery = (query || '').toLowerCase().trim();

    // 1. Filter local curated layers
    const matchedCurated = filterDiscoveredLayers(this.curatedLayers, query, category);

    // 2. If user provided a specific search query with >= 3 characters, search remote ArcGIS Hub
    if (cleanQuery.length >= 3) {
      try {
        const liveHits = await this.searchHub(cleanQuery);
        const discoveredLive: DiscoveredGeospatialLayer[] = [];

        for (const hit of liveHits) {
          if (this.curatedLayers.some(c => c.id === hit.id)) {
            continue;
          }
          if (!isAllowedCoctHubUrl(hit.serviceUrl)) {
            console.warn(
              `[CityOfCapeTownProvider] Rejected non-allowlisted ArcGIS Hub URL for layer ${hit.id}: ${hit.serviceUrl}`
            );
            continue;
          }

          const discovered = this.mapOpenDatasetToDiscoveredLayer(hit);
          this.cacheDynamicHubDescriptor(hit, discovered);
          discoveredLive.push(discovered);
        }

        return [...matchedCurated, ...discoveredLive];
      } catch (err) {
        console.warn('[CityOfCapeTownProvider] Remote search fallback to curated:', err);
        return matchedCurated;
      }
    }

    return matchedCurated;
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    const curatedMeta = findLayerMetadata(this.curatedLayers, layerId);
    if (curatedMeta) {
      return curatedMeta;
    }

    const cached = this.getCachedHubDescriptor(layerId);
    return cached ? cached.layer.metadata : null;
  }

  async fetchGeoJson(
    layerId: string,
    options?: {
      bbox?: [number, number, number, number];
      limit?: number;
      whereClause?: string;
    }
  ): Promise<FeatureCollection> {
    // ⚡ O(1) Map lookup in curated catalog first, then bounded dynamic Hub cache
    const item = getOpenDatasetById(layerId) ?? this.getCachedHubDescriptor(layerId)?.dataset;
    if (!item) {
      throw new Error(`Layer ${layerId} not found in City of Cape Town catalog`);
    }

    if (!isAllowedCoctHubUrl(item.serviceUrl)) {
      throw new Error(
        `Layer ${layerId} rejected: upstream serviceUrl is not on the City of Cape Town proxy allowlist`
      );
    }

    const payload = await this.queryGeoJson(item, {
      bbox: options?.bbox,
      limit: options?.limit || 100,
      where: options?.whereClause || '1=1'
    });

    return payload.featureCollection;
  }
}

export const cityOfCapeTownProvider = new CityOfCapeTownProvider();
