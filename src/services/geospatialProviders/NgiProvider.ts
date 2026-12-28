/**
 * ============================================================
 * FILE: src/services/geospatialProviders/NgiProvider.ts
 * PURPOSE:
 *   Read-only GeospatialDataProvider adapter for Chief Directorate:
 *   National Geo-spatial Information (CD:NGI). Provides view-only
 *   WMS/WMTS tile templates and metadata for national aerial
 *   orthophotography, 1:50 000 topographic maps, and 25m DEMs without
 *   bulk raster mirroring.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider for CD:NGI (read-only)
 *   - Expose view-only tile URL templates via getTileUrlTemplate()
 *   - Enforce EPSG:4326 / EPSG:3857 CRS contracts and bounded timeouts
 *   - Surface honest 'ready', 'unconfigured', 'degraded', or 'offline' status
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry for national topographic
 *   and aerial orthophotography basemap overlays.
 *
 * KEY ELEMENTS:
 *   - NgiProvider class (id: 'ngi-geospatial-provider', sourceType: 'ngi_geospatial')
 *   - checkHealth(), discoverLayers(), getLayerMetadata(), getTileUrlTemplate()
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider
 *   - ./providerLayerHelpers
 *   - ./saAuthorityHelpers
 *
 * DATA FLOW:
 *   Input: Layer ID, optional query/category filter
 *   Output: DiscoveredGeospatialLayer descriptors and read-only WMS/WMTS templates
 *
 * CHANGE NOTES:
 *   - Created as Tier-1 South African national authority connector for CD:NGI.
 *
 * AI AGENT NOTES:
 *   - Strictly read-only view/tile access; full raster archive mirroring is out of scope.
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus,
} from '@/types/geospatialProvider';
import { filterDiscoveredLayers, findLayerMetadata } from './providerLayerHelpers';
import {
  type AuthorityConnectorOptions,
  SA_AUTHORITY_DEFAULT_TIMEOUT_MS,
  probeReadOnlyAuthorityHealth,
  readOptionalEnv,
} from './saAuthorityHelpers';

export const NGI_PROVIDER_ID = 'ngi-geospatial-provider';

export class NgiProvider implements GeospatialDataProvider {
  readonly id = NGI_PROVIDER_ID;
  readonly name = 'National Geo-spatial Information (CD:NGI)';
  readonly sourceType = 'ngi_geospatial' as const;
  readonly description =
    'Read-only national aerial orthophotography (50cm), 1:50 000 topographic maps, and 25m digital elevation models from CD:NGI.';
  readonly defaultAttribution =
    'Chief Directorate: National Geo-spatial Information (CD:NGI) — DALRRD';

  private readonly endpointUrl: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly layers: DiscoveredGeospatialLayer[];

  constructor(options: AuthorityConnectorOptions = {}) {
    this.endpointUrl = options.endpointUrl ?? readOptionalEnv('NGI_WMS_ENDPOINT');
    this.timeoutMs = options.timeoutMs ?? SA_AUTHORITY_DEFAULT_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.layers = this.buildCatalog();
  }

  private buildTileTemplate(wmsLayerName: string): string | undefined {
    if (!this.endpointUrl) return undefined;
    const base = this.endpointUrl.replace(/\/+$/, '');
    return `${base}?service=WMS&version=1.3.0&request=GetMap&layers=${encodeURIComponent(wmsLayerName)}&styles=&format=image/png&transparent=true&crs=EPSG:3857&width=256&height=256&bbox={bbox-epsg-3857}`;
  }

  private buildCatalog(): DiscoveredGeospatialLayer[] {
    const configured = Boolean(this.endpointUrl);
    const unconfiguredReason = configured
      ? undefined
      : 'Set NGI_WMS_ENDPOINT to enable live read-only CD:NGI WMS/WMTS tiles.';

    const specs = [
      {
        id: 'ngi-aerial-50cm',
        wmsLayer: 'ngi:sa_aerial_50cm',
        title: 'CD:NGI National Aerial Orthophotography (50cm)',
        description:
          'View-only national high-resolution colour aerial orthophotography mosaic for South Africa.',
        category: 'imagery',
        color: '#0e98d9',
        tags: ['ngi', 'aerial', 'orthophoto', 'imagery', '50cm'],
      },
      {
        id: 'ngi-topo-50k',
        wmsLayer: 'ngi:topo_50k_series',
        title: 'CD:NGI 1:50 000 Topographic Map Series',
        description:
          'Official South African 1:50 000 topographic map sheets with 20m contours, trigonometrical beacons, and hydrology.',
        category: 'topography',
        color: '#0d9488',
        tags: ['ngi', 'topographic', '1:50000', 'contours', 'elevation'],
      },
      {
        id: 'ngi-dem-25m',
        wmsLayer: 'ngi:sa_dem_25m',
        title: 'CD:NGI National Digital Elevation Model (25m)',
        description:
          'National 25m Digital Elevation Model for terrain slope, catchment, and viewshed screening.',
        category: 'topography',
        color: '#6366f1',
        tags: ['ngi', 'dem', 'elevation', 'terrain', 'slope'],
      },
    ];

    return specs.map((spec) => {
      const tileTemplate = this.buildTileTemplate(spec.wmsLayer);
      const metadata: GeospatialLayerMetadata = {
        id: spec.id,
        title: spec.title,
        description: spec.description,
        source: 'ngi_geospatial',
        provenance: 'live_external_layer',
        attribution: this.defaultAttribution,
        license: 'CD:NGI State Copyright (View-Only Public Access)',
        crs: 'EPSG:3857',
        geometryKind: 'raster',
        renderType: 'raster_wms',
        spatialCoverage: 'South Africa (National)',
        updateFrequency: 'Multi-Annual',
        documentationUrl: 'https://www.ngi.gov.za',
        defaultColor: spec.color,
        defaultOpacity: 0.85,
        tags: spec.tags,
      };

      return {
        id: spec.id,
        title: spec.title,
        description: spec.description,
        providerId: this.id,
        source: 'ngi_geospatial',
        provenance: 'live_external_layer',
        category: spec.category,
        geometryKind: 'raster',
        renderType: 'raster_wms',
        metadata,
        serviceUrl: this.endpointUrl,
        tileUrlTemplate: tileTemplate,
        isConfigured: configured,
        unconfiguredReason,
        featured: spec.id === 'ngi-aerial-50cm',
      };
    });
  }

  async checkHealth(): Promise<ProviderHealthStatus> {
    return probeReadOnlyAuthorityHealth({
      authorityName: 'CD:NGI Geospatial Services',
      endpointUrl: this.endpointUrl,
      probePath: '?service=WMS&version=1.3.0&request=GetCapabilities',
      unconfiguredHint: 'Configure NGI_WMS_ENDPOINT for read-only WMS/WMTS access.',
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
    });
  }

  async discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]> {
    return filterDiscoveredLayers(this.layers, query, category);
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findLayerMetadata(this.layers, layerId);
  }

  getTileUrlTemplate(layerId: string): string | null {
    const found = this.layers.find((l) => l.id === layerId);
    return found?.tileUrlTemplate ?? null;
  }
}
