/**
 * ============================================================
 * FILE: src/services/geospatialProviders/EarthEngineProvider.ts
 * PURPOSE:
 *   Geospatial Data Provider adapter for Google Earth Engine (GEE).
 *   Coordinates client-side satellite and multispectral environmental layer
 *   requests with the secure server-side boundary (/api/earth-engine/*),
 *   protecting cloud service credentials and delivering Copernicus Sentinel-2,
 *   Dynamic World, and NASA SRTM raster feeds.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider interface for Google Earth Engine
 *   - Query /api/earth-engine/status to verify server-side credential availability
 *   - Deliver verified satellite raster layer specifications (Sentinel-2, Dynamic World, SRTM)
 *   - Enforce Real Data Policy: surface honest 'unconfigured' status when API keys are unset
 *   - Construct secure server-proxied tile URL templates (/api/earth-engine/tiles/...)
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry; consumed by OpenDataPortalExplorerModal,
 *   MapPage raster layer injection, and Environmental/Planning analysis panels.
 *
 * KEY ELEMENTS:
 *   - EarthEngineProvider class (implements GeospatialDataProvider)
 *   - checkHealth(): Queries /api/earth-engine/status
 *   - discoverLayers(): Returns satellite catalogs with isConfigured state
 *   - getTileUrlTemplate(): Returns proxy tile route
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
 *   - Built to fulfill GEE Secure Server-Side Boundary specification
 *   - Never fakes satellite metrics or simulates extraction when unconfigured
 *   - Respects EPSG:4326/EPSG:3857 tile projection invariants
 *
 * AI AGENT NOTES:
 *   - Never bypass server proxy; client must never hold GEE private keys
 *   - Display setup instructions if status is 'unconfigured'
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus,
} from '@/types/geospatialProvider';

export class EarthEngineProvider implements GeospatialDataProvider {
  readonly id = 'earth-engine-provider';
  readonly name = 'Google Earth Engine Satellite Studio';
  readonly sourceType = 'google_earth_engine' as const;
  readonly description =
    'Planetary-scale satellite imagery and environmental computing. Delivers Sentinel-2 NDVI vegetation health, Dynamic World land use classification, and NASA SRTM digital elevation for Cape Town.';
  readonly defaultAttribution = 'Google Earth Engine — European Space Agency (Copernicus) & NASA';

  private isConfiguredOnServer = false;
  private serverStatusMessage = 'Checking Earth Engine backend configuration...';

  async checkHealth(): Promise<ProviderHealthStatus> {
    const startTime = Date.now();
    try {
      const res = await fetch('/api/earth-engine/status');
      const latencyMs = Date.now() - startTime;

      if (!res.ok) {
        this.isConfiguredOnServer = false;
        this.serverStatusMessage = `Backend returned status ${res.status}`;
        return {
          status: 'degraded',
          message: `Backend Earth Engine route returned HTTP ${res.status}`,
          lastChecked: new Date().toISOString(),
          latencyMs,
        };
      }

      const data = await res.json();
      this.isConfiguredOnServer = Boolean(data.configured);
      this.serverStatusMessage =
        data.message ||
        (this.isConfiguredOnServer
          ? 'Google Earth Engine active and configured on backend'
          : 'Server-side GEE Service Account unconfigured. Real-time satellite tiles require GOOGLE_EARTH_ENGINE_API in backend .env.');

      return {
        status: this.isConfiguredOnServer ? 'ready' : 'unconfigured',
        message: this.serverStatusMessage,
        lastChecked: new Date().toISOString(),
        latencyMs,
        details: data,
      };
    } catch (err: unknown) {
      this.isConfiguredOnServer = false;
      this.serverStatusMessage =
        err instanceof Error ? err.message : 'Unable to connect to /api/earth-engine/status';
      return {
        status: 'offline',
        message: this.serverStatusMessage,
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - startTime,
      };
    }
  }

  async discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]> {
    // Refresh status if not checked
    if (!this.isConfiguredOnServer) {
      await this.checkHealth();
    }

    const satelliteCatalog: DiscoveredGeospatialLayer[] = [
      {
        id: 'sentinel2-ndvi',
        title: 'Copernicus Sentinel-2 NDVI (Vegetation Index)',
        description:
          'High-resolution 10m Normalized Difference Vegetation Index (NDVI) measuring canopy vigor, fynbos health, and urban green cover across Cape Town.',
        providerId: this.id,
        source: 'google_earth_engine',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: this.isConfiguredOnServer,
        unconfiguredReason: this.isConfiguredOnServer
          ? undefined
          : 'Server-side GEE Service Account Unconfigured. Set GOOGLE_EARTH_ENGINE_API in .env.',
        featureCountEstimate: '10m Continuous Raster',
        featured: true,
        tileUrlTemplate: '/api/earth-engine/tiles/sentinel2-ndvi/{z}/{x}/{y}',
        metadata: {
          id: 'sentinel2-ndvi',
          title: 'Copernicus Sentinel-2 NDVI (Vegetation Index)',
          description:
            'High-resolution 10m Normalized Difference Vegetation Index (NDVI) measuring canopy vigor, fynbos health, and urban green cover across Cape Town.',
          source: 'google_earth_engine',
          provenance: 'live_external_layer',
          attribution: 'European Space Agency (Copernicus) / Google Earth Engine',
          license: 'Copernicus Open Access Policy',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Cape Peninsula & Western Cape',
          updateFrequency: '5-Day Revisit Orbit',
          defaultColor: '#22c55e',
          defaultOpacity: 0.75,
          tags: ['sentinel-2', 'ndvi', 'satellite', 'vegetation', 'fynbos', 'canopy'],
        },
      },
      {
        id: 'dynamic-world-landcover',
        title: 'Dynamic World 10m Land Use & Land Cover',
        description:
          'Near real-time 10m global land use classification produced by Google and World Resources Institute (water, trees, grass, flooded veg, crops, shrub, built, bare, snow).',
        providerId: this.id,
        source: 'google_earth_engine',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: this.isConfiguredOnServer,
        unconfiguredReason: this.isConfiguredOnServer
          ? undefined
          : 'Server-side GEE Service Account Unconfigured. Set GOOGLE_EARTH_ENGINE_API in .env.',
        featureCountEstimate: '10m Pixel Classification',
        featured: true,
        tileUrlTemplate: '/api/earth-engine/tiles/dynamic-world/{z}/{x}/{y}',
        metadata: {
          id: 'dynamic-world-landcover',
          title: 'Dynamic World 10m Land Use & Land Cover',
          description:
            'Near real-time 10m global land use classification produced by Google and World Resources Institute.',
          source: 'google_earth_engine',
          provenance: 'live_external_layer',
          attribution: 'Google / World Resources Institute / ESA',
          license: 'Creative Commons Attribution 4.0 International (CC-BY 4.0)',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Global / Western Cape',
          updateFrequency: 'Daily Near Real-Time',
          defaultColor: '#3b82f6',
          defaultOpacity: 0.7,
          tags: ['land-use', 'land-cover', 'urbanization', 'dynamic-world', 'satellite'],
        },
      },
      {
        id: 'srtm-elevation',
        title: 'NASA SRTM 30m Digital Elevation & Slope',
        description:
          'NASA Shuttle Radar Topography Mission 30m digital elevation model (DEM) and topographic slope model for Cape Town mountain ranges and lowlands.',
        providerId: this.id,
        source: 'google_earth_engine',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: this.isConfiguredOnServer,
        unconfiguredReason: this.isConfiguredOnServer
          ? undefined
          : 'Server-side GEE Service Account Unconfigured. Set GOOGLE_EARTH_ENGINE_API in .env.',
        featureCountEstimate: '30m Gridded Elevation',
        featured: false,
        tileUrlTemplate: '/api/earth-engine/tiles/srtm-elevation/{z}/{x}/{y}',
        metadata: {
          id: 'srtm-elevation',
          title: 'NASA SRTM 30m Digital Elevation & Slope',
          description:
            'NASA Shuttle Radar Topography Mission 30m digital elevation model (DEM) and topographic slope model for Cape Town.',
          source: 'google_earth_engine',
          provenance: 'live_external_layer',
          attribution: 'NASA / USGS / Google Earth Engine',
          license: 'Public Domain / NASA Open Data Policy',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Table Mountain, Tygerberg, Helderberg & Cape Flats',
          updateFrequency: 'Static Benchmark Elevation',
          defaultColor: '#78716c',
          defaultOpacity: 0.65,
          tags: ['elevation', 'topography', 'slope', 'dem', 'table-mountain', 'flood-risk'],
        },
      },
      {
        id: 'landsat-annual',
        title: 'USGS Landsat Annual Surface Reflectance (2020-2025)',
        description:
          'Longitudinal 30m multispectral composite imagery from Landsat 8 and 9 capturing urban sprawl, informal settlement expansion, and dam surface water extents.',
        providerId: this.id,
        source: 'google_earth_engine',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'raster',
        renderType: 'raster_tiles',
        isConfigured: this.isConfiguredOnServer,
        unconfiguredReason: this.isConfiguredOnServer
          ? undefined
          : 'Server-side GEE Service Account Unconfigured. Set GOOGLE_EARTH_ENGINE_API in .env.',
        featureCountEstimate: '30m Time Series',
        featured: false,
        tileUrlTemplate: '/api/earth-engine/tiles/2024/{z}/{x}/{y}',
        metadata: {
          id: 'landsat-annual',
          title: 'USGS Landsat Annual Surface Reflectance (2020-2025)',
          description:
            'Longitudinal 30m multispectral composite imagery from Landsat 8 and 9 capturing urban sprawl and dam surface water.',
          source: 'google_earth_engine',
          provenance: 'live_external_layer',
          attribution: 'USGS / NASA / Google Earth Engine',
          license: 'USGS Public Domain',
          crs: 'EPSG:4326',
          geometryKind: 'raster',
          renderType: 'raster_tiles',
          spatialCoverage: 'Western Cape Province',
          updateFrequency: 'Annual Surface Composite',
          defaultColor: '#0ea5e9',
          defaultOpacity: 0.75,
          tags: ['landsat', 'time-series', 'water-reservoirs', 'urban-growth'],
        },
      },
    ];

    const cleanQuery = (query || '').toLowerCase().trim();
    return satelliteCatalog.filter((layer) => {
      const matchesCat = !category || category === 'all' || layer.category === category;
      const matchesQ =
        !cleanQuery ||
        layer.title.toLowerCase().includes(cleanQuery) ||
        layer.description.toLowerCase().includes(cleanQuery) ||
        layer.metadata.tags.some((t) => t.toLowerCase().includes(cleanQuery));
      return matchesCat && matchesQ;
    });
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    const layers = await this.discoverLayers();
    const match = layers.find((l) => l.id === layerId);
    return match ? match.metadata : null;
  }

  getTileUrlTemplate(layerId: string): string | null {
    if (layerId === 'landsat-annual') {
      return '/api/earth-engine/tiles/2024/{z}/{x}/{y}';
    }
    return `/api/earth-engine/tiles/${layerId}/{z}/{x}/{y}`;
  }
}
