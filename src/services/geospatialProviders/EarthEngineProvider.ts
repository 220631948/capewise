/**
 * ============================================================
 * FILE: src/services/geospatialProviders/EarthEngineProvider.ts
 * PURPOSE:
 *   Geospatial Data Provider adapter for the Open STAC & COG Satellite Studio
 *   backed by the server-side /api/earth-engine/* tile proxy. Coordinates
 *   client-side satellite and multispectral environmental layer requests
 *   delivering Copernicus Sentinel-2 L2A, ESA WorldCover 10m, Copernicus DEM
 *   GLO-30, and USGS/NASA Landsat Collection 2 raster feeds without requiring
 *   Google Earth Engine credentials.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider interface for satellite raster feeds
 *   - Query /api/earth-engine/status to verify server-side open STAC tile
 *     provider availability
 *   - Deliver verified satellite raster layer specifications with honest open
 *     data attribution
 *   - Keep discoverLayers() tileUrlTemplate and getTileUrlTemplate() strictly
 *     aligned for every supported layer ID
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry; consumed by OpenDataPortalExplorerModal,
 *   MapPage raster layer injection, and Environmental/Planning analysis panels.
 *
 * KEY ELEMENTS:
 *   - EarthEngineProvider class (implements GeospatialDataProvider)
 *   - checkHealth(): Queries /api/earth-engine/status
 *   - discoverLayers(): Returns open STAC satellite catalogs with isConfigured state
 *   - getTileUrlTemplate(): Returns proxy tile route matching discoverLayers()
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *
 * DATA FLOW:
 *   Input:
 *     Backend health endpoint response, selected satellite layer IDs
 *   Output:
 *     DiscoveredGeospatialLayer specs and tile URL templates
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated checkHealth() to parse structured JSON payloads on
 *     non-2xx responses (such as HTTP 503 unavailable status) before falling
 *     back to generic degraded status on non-JSON proxy errors.
 *   - 2026-12-30: Added live per-layer readiness parsing from /api/earth-engine/status
 *     so checkHealth() and discoverLayers() accurately reflect upstream probe
 *     failures, degraded states, and failover providers per layer.
 *   - 2026-12-29: Aligned dynamic-world-landcover tileUrlTemplate with
 *     getTileUrlTemplate() and updated catalog metadata and attribution to
 *     reflect open STAC/COG sources (ESA WorldCover 10m, Copernicus DEM
 *     GLO-30, Copernicus Sentinel-2 L2A, USGS/NASA Landsat Collection 2).
 *   - Respects EPSG:4326/EPSG:3857 tile projection invariants
 *
 * AI AGENT NOTES:
 *   - Never bypass server proxy; all raster tiles route through /api/earth-engine/tiles/*
 *   - Always derive layer tileUrlTemplate from getTileUrlTemplate() so paths never drift
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import {
  filterDiscoveredLayers,
  findDiscoveredLayerMetadata
} from './providerLayerHelpers';

export interface EarthEngineLayerReadiness {
  layerId: string;
  available: boolean;
  status: 'ready' | 'degraded' | 'unavailable';
  httpStatus?: number | null;
  latencyMs?: number;
  providerHost?: string;
  adapterKind?: string;
  error?: string;
  checkedAt?: string;
}

export class EarthEngineProvider implements GeospatialDataProvider {
  readonly id = 'earth-engine-provider';
  readonly name = 'Open STAC Satellite Studio';
  readonly sourceType = 'google_earth_engine' as const;
  readonly description =
    'Open STAC and Cloud-Optimized GeoTIFF satellite imagery. Delivers Copernicus Sentinel-2 NDVI vegetation health, ESA WorldCover 10m land cover, Copernicus DEM GLO-30 elevation, and USGS Landsat annual composites for Cape Town.';
  readonly defaultAttribution =
    'European Space Agency (Copernicus & ESA WorldCover) & USGS/NASA via Open STAC';

  private isConfiguredOnServer = false;
  private hasCheckedHealth = false;
  private serverStatusMessage = 'Checking open STAC tile service configuration...';
  private layerReadiness: Record<string, EarthEngineLayerReadiness> = {};

  getLayerReadiness(layerId: string): EarthEngineLayerReadiness | null {
    return this.layerReadiness[layerId] ?? null;
  }

  async checkHealth(): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      const res = await fetch('/api/earth-engine/status');
      const latencyMs = Date.now() - startTime;

      let data: Record<string, unknown> | null = null;
      if (!res.ok) {
        try {
          const parsed: unknown = await res.json();
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const candidate = parsed as Record<string, unknown>;
            if (
              typeof candidate.status === 'string' ||
              typeof candidate.configured === 'boolean'
            ) {
              data = candidate;
            }
          }
        } catch {
          data = null;
        }

        if (!data) {
          this.isConfiguredOnServer = false;
          this.hasCheckedHealth = true;
          this.layerReadiness = {};
          this.serverStatusMessage = `Backend returned status ${res.status}`;
          return {
            status: 'degraded',
            message: `Backend satellite tile route returned HTTP ${res.status}`,
            lastChecked: new Date().toISOString(),
            latencyMs
          };
        }
      } else {
        data = (await res.json()) as Record<string, unknown>;
      }

      this.hasCheckedHealth = true;
      this.isConfiguredOnServer = Boolean(data.configured);

      const rawLayers =
        data && typeof data.layers === 'object' && data.layers !== null
          ? (data.layers as Record<string, EarthEngineLayerReadiness>)
          : {};
      this.layerReadiness = rawLayers;

      const rawMessage = typeof data.message === 'string' ? data.message : '';
      this.serverStatusMessage =
        rawMessage ||
        (this.isConfiguredOnServer
          ? 'Open STAC & COG tile service active on server'
          : 'Open STAC tile service is currently disabled or unavailable on the server.');

      let providerStatus: ProviderHealthStatus['status'];
      if (data.status === 'disabled' || data.status === 'unconfigured') {
        providerStatus = 'unconfigured';
      } else if (data.status === 'degraded') {
        providerStatus = 'degraded';
      } else if (data.status === 'unavailable' || !this.isConfiguredOnServer) {
        providerStatus = 'offline';
      } else {
        providerStatus = 'ready';
      }

      return {
        status: providerStatus,
        message: this.serverStatusMessage,
        lastChecked: new Date().toISOString(),
        latencyMs,
        details: {
          ...data,
          layers: this.layerReadiness,
        }
      };
    } catch (err: unknown) {
      this.isConfiguredOnServer = false;
      this.hasCheckedHealth = true;
      this.layerReadiness = {};
      this.serverStatusMessage =
        err instanceof Error ? err.message : 'Unable to connect to /api/earth-engine/status';
      return {
        status: 'offline',
        message: this.serverStatusMessage,
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - startTime
      };
    }
  }

  private resolveLayerConfiguration(layerId: string): {
    isConfigured: boolean;
    unconfiguredReason?: string;
  } {
    const probe = this.layerReadiness[layerId];
    if (probe) {
      return {
        isConfigured: Boolean(probe.available),
        unconfiguredReason: probe.available
          ? undefined
          : probe.error || 'Live tile probe failed for this satellite layer.',
      };
    }
    return {
      isConfigured: this.isConfiguredOnServer,
      unconfiguredReason: this.isConfiguredOnServer
        ? undefined
        : this.serverStatusMessage || 'Open STAC tile service is disabled on the server.',
    };
  }

  async discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]> {
    // Refresh status if not checked yet
    if (!this.hasCheckedHealth) {
      await this.checkHealth();
    }

    const ndviReadiness = this.resolveLayerConfiguration('sentinel2-ndvi');
    const lcReadiness = this.resolveLayerConfiguration('dynamic-world-landcover');
    const demReadiness = this.resolveLayerConfiguration('srtm-elevation');
    const landsatReadiness = this.resolveLayerConfiguration('landsat-annual');

    const satelliteCatalog: DiscoveredGeospatialLayer[] = [
      {
        id: 'sentinel2-ndvi',
        title: 'Copernicus Sentinel-2 NDVI (Vegetation Index)',
        description:
          'High-resolution 10m Normalized Difference Vegetation Index (NDVI) from Sentinel-2 L2A measuring canopy vigor, fynbos health, and urban green cover across Cape Town.',
        providerId: this.id,
        source: 'google_earth_engine',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: ndviReadiness.isConfigured,
        unconfiguredReason: ndviReadiness.unconfiguredReason,
        featureCountEstimate: '10m Continuous Raster',
        featured: true,
        tileUrlTemplate: this.getTileUrlTemplate('sentinel2-ndvi')!,
        metadata: {
          id: 'sentinel2-ndvi',
          title: 'Copernicus Sentinel-2 NDVI (Vegetation Index)',
          description:
            'High-resolution 10m Normalized Difference Vegetation Index (NDVI) from Sentinel-2 L2A measuring canopy vigor, fynbos health, and urban green cover across Cape Town.',
          source: 'google_earth_engine',
          provenance: 'live_external_layer',
          attribution: 'European Space Agency (Copernicus Sentinel-2 L2A) via Open STAC',
          license: 'Copernicus Open Access Policy',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Cape Peninsula & Western Cape',
          updateFrequency: '5-Day Revisit Orbit',
          defaultColor: '#22c55e',
          defaultOpacity: 0.75,
          tags: ['sentinel-2', 'ndvi', 'satellite', 'vegetation', 'fynbos', 'canopy', 'stac']
        }
      },
      {
        id: 'dynamic-world-landcover',
        title: 'ESA WorldCover 10m Global Land Cover',
        description:
          'Open 10m global land cover classification produced by the European Space Agency (tree cover, shrubland, grassland, cropland, built-up, bare/sparse vegetation, water, wetland, mangroves).',
        providerId: this.id,
        source: 'google_earth_engine',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: lcReadiness.isConfigured,
        unconfiguredReason: lcReadiness.unconfiguredReason,
        featureCountEstimate: '10m Pixel Classification',
        featured: true,
        tileUrlTemplate: this.getTileUrlTemplate('dynamic-world-landcover')!,
        metadata: {
          id: 'dynamic-world-landcover',
          title: 'ESA WorldCover 10m Global Land Cover',
          description:
            'Open 10m global land cover classification produced by the European Space Agency via Open STAC.',
          source: 'google_earth_engine',
          provenance: 'live_external_layer',
          attribution: 'European Space Agency (ESA WorldCover) via Open STAC',
          license: 'Creative Commons Attribution 4.0 International (CC-BY 4.0)',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Global / Western Cape',
          updateFrequency: 'Annual Open Baseline (10m)',
          defaultColor: '#3b82f6',
          defaultOpacity: 0.7,
          tags: ['land-use', 'land-cover', 'urbanization', 'worldcover', 'esa', 'satellite', 'stac']
        }
      },
      {
        id: 'srtm-elevation',
        title: 'Copernicus DEM GLO-30 (30m Digital Elevation & Slope)',
        description:
          'European Space Agency Copernicus 30m global digital elevation model (DEM) and topographic slope model for Cape Town mountain ranges and lowlands.',
        providerId: this.id,
        source: 'google_earth_engine',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: demReadiness.isConfigured,
        unconfiguredReason: demReadiness.unconfiguredReason,
        featureCountEstimate: '30m Gridded Elevation',
        featured: false,
        tileUrlTemplate: this.getTileUrlTemplate('srtm-elevation')!,
        metadata: {
          id: 'srtm-elevation',
          title: 'Copernicus DEM GLO-30 (30m Digital Elevation & Slope)',
          description:
            'European Space Agency Copernicus 30m global digital elevation model (DEM) for Cape Town.',
          source: 'google_earth_engine',
          provenance: 'live_external_layer',
          attribution: 'European Space Agency (Copernicus DEM GLO-30) via Open STAC',
          license: 'Copernicus DEM Open License',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Table Mountain, Tygerberg, Helderberg & Cape Flats',
          updateFrequency: 'Static 30m Global DEM',
          defaultColor: '#78716c',
          defaultOpacity: 0.65,
          tags: ['elevation', 'topography', 'slope', 'dem', 'copernicus', 'table-mountain', 'flood-risk']
        }
      },
      {
        id: 'landsat-annual',
        title: 'USGS Landsat Collection 2 Annual Surface Reflectance (1984-2025)',
        description:
          'Longitudinal 30m multispectral composite imagery from USGS/NASA Landsat Collection 2 capturing urban sprawl, informal settlement expansion, and dam surface water extents.',
        providerId: this.id,
        source: 'google_earth_engine',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: landsatReadiness.isConfigured,
        unconfiguredReason: landsatReadiness.unconfiguredReason,
        featureCountEstimate: '30m Time Series',
        featured: false,
        tileUrlTemplate: this.getTileUrlTemplate('landsat-annual')!,
        metadata: {
          id: 'landsat-annual',
          title: 'USGS Landsat Collection 2 Annual Surface Reflectance (1984-2025)',
          description:
            'Longitudinal 30m multispectral composite imagery from USGS/NASA Landsat Collection 2 capturing urban sprawl and dam surface water.',
          source: 'google_earth_engine',
          provenance: 'live_external_layer',
          attribution: 'USGS / NASA Landsat Collection 2 via Open STAC',
          license: 'USGS Public Domain',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Western Cape Province',
          updateFrequency: 'Annual Surface Composite',
          defaultColor: '#0ea5e9',
          defaultOpacity: 0.75,
          tags: ['landsat', 'time-series', 'water-reservoirs', 'urban-growth', 'stac']
        }
      }
    ];

    return filterDiscoveredLayers(satelliteCatalog, query, category);
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findDiscoveredLayerMetadata(this, layerId);
  }

  getTileUrlTemplate(layerId: string): string | null {
    if (layerId === 'landsat-annual') {
      return '/api/earth-engine/tiles/2024/{z}/{x}/{y}';
    }
    if (layerId === 'dynamic-world' || layerId === 'dynamic-world-landcover') {
      return '/api/earth-engine/tiles/dynamic-world-landcover/{z}/{x}/{y}';
    }
    if (layerId === 'sentinel2-ndvi' || layerId === 'srtm-elevation') {
      return `/api/earth-engine/tiles/${layerId}/{z}/{x}/{y}`;
    }
    if (/^\d{4}$/.test(layerId)) {
      return `/api/earth-engine/tiles/${layerId}/{z}/{x}/{y}`;
    }
    return null;
  }
}
