/**
 * ============================================================
 * FILE: src/services/geospatialProviders/SansaProvider.ts
 * PURPOSE:
 *   Read-only GeospatialDataProvider adapter for the South African
 *   National Space Agency (SANSA) Earth Observation Directorate.
 *   Exposes SPOT 6/7 1.5m National Mosaic and South African National
 *   Land Cover (SANLC 20m) via view-only OGC WMS / CSW endpoints
 *   without bulk raster mirroring.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider for SANSA Earth Observation (read-only)
 *   - Expose view-only WMS tile URL templates via getTileUrlTemplate()
 *   - Validate EPSG:4326 bounding boxes on catalog queries and reject [0, 0]
 *   - Enforce bounded upstream timeouts and honest ready/unconfigured/offline status
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry for national Earth Observation
 *   and land cover change analysis across the Western Cape and South Africa.
 *
 * KEY ELEMENTS:
 *   - SansaProvider class (id: 'sansa-eo-provider', sourceType: 'sansa_eo')
 *   - checkHealth(), discoverLayers(), getLayerMetadata(), getTileUrlTemplate(), fetchGeoJson()
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider
 *   - ./providerLayerHelpers
 *   - ./saAuthorityHelpers
 *
 * DATA FLOW:
 *   Input: Layer ID, optional EPSG:4326 bbox
 *   Output: DiscoveredGeospatialLayer descriptors, WMS templates, or sanitized footprint GeoJSON
 *
 * CHANGE NOTES:
 *   - Created as Tier-1 South African national authority connector for SANSA EO.
 *
 * AI AGENT NOTES:
 *   - Strictly read-only; full bulk mirroring of national raster archives is out of scope.
 * ============================================================
 */

import type { FeatureCollection } from 'geojson';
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
  sanitizeEpsg4326FeatureCollection,
  validateSouthAfricaBbox,
} from './saAuthorityHelpers';

export const SANSA_PROVIDER_ID = 'sansa-eo-provider';

export class SansaProvider implements GeospatialDataProvider {
  readonly id = SANSA_PROVIDER_ID;
  readonly name = 'SANSA Earth Observation Directorate';
  readonly sourceType = 'sansa_eo' as const;
  readonly description =
    'Read-only national Earth Observation imagery (SPOT 6/7 1.5m National Mosaic) and South African National Land Cover (SANLC 20m) via OGC WMS/CSW.';
  readonly defaultAttribution =
    'South African National Space Agency (SANSA) — Earth Observation Directorate';

  private readonly endpointUrl: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly layers: DiscoveredGeospatialLayer[];

  constructor(options: AuthorityConnectorOptions = {}) {
    this.endpointUrl = options.endpointUrl ?? readOptionalEnv('SANSA_EO_ENDPOINT');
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
      : 'Set SANSA_EO_ENDPOINT to enable live read-only SANSA Earth Observation WMS/CSW access.';

    const specs = [
      {
        id: 'sansa-spot-mosaic',
        wmsLayer: 'sansa:spot_6_7_national_mosaic',
        title: 'SANSA SPOT 6/7 1.5m National Mosaic',
        description:
          'Annual 1.5m pan-sharpened SPOT 6/7 national satellite mosaic for rural and peri-urban change monitoring across South Africa.',
        category: 'imagery',
        color: '#0284c7',
        tags: ['sansa', 'spot', 'satellite', 'imagery', 'mosaic', '1.5m'],
      },
      {
        id: 'sansa-sanlc-20m',
        wmsLayer: 'sansa:sanlc_20m',
        title: 'SANSA South African National Land Cover (SANLC 20m)',
        description:
          'Authoritative 20m 73-class South African National Land Cover raster classification derived from Sentinel-2.',
        category: 'environmental',
        color: '#16a34a',
        tags: ['sansa', 'sanlc', 'land-cover', 'classification', '20m'],
      },
    ];

    return specs.map((spec) => {
      const tileTemplate = this.buildTileTemplate(spec.wmsLayer);
      const metadata: GeospatialLayerMetadata = {
        id: spec.id,
        title: spec.title,
        description: spec.description,
        source: 'sansa_eo',
        provenance: 'live_external_layer',
        attribution: this.defaultAttribution,
        license: 'SANSA Public Sector Earth Observation License',
        crs: 'EPSG:4326',
        geometryKind: 'raster',
        renderType: 'raster_wms',
        spatialCoverage: 'South Africa (National)',
        updateFrequency: 'Annual',
        documentationUrl: 'https://catalogue.sansa.org.za',
        defaultColor: spec.color,
        defaultOpacity: 0.8,
        tags: spec.tags,
      };

      return {
        id: spec.id,
        title: spec.title,
        description: spec.description,
        providerId: this.id,
        source: 'sansa_eo',
        provenance: 'live_external_layer',
        category: spec.category,
        geometryKind: 'raster',
        renderType: 'raster_wms',
        metadata,
        serviceUrl: this.endpointUrl,
        tileUrlTemplate: tileTemplate,
        isConfigured: configured,
        unconfiguredReason,
        featured: spec.id === 'sansa-spot-mosaic',
      };
    });
  }

  async checkHealth(): Promise<ProviderHealthStatus> {
    return probeReadOnlyAuthorityHealth({
      authorityName: 'SANSA Earth Observation',
      endpointUrl: this.endpointUrl,
      probePath: '?service=WMS&version=1.3.0&request=GetCapabilities',
      unconfiguredHint: 'Configure SANSA_EO_ENDPOINT for read-only WMS/CSW access.',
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

  async fetchGeoJson(
    layerId: string,
    options?: {
      bbox?: [number, number, number, number];
      limit?: number;
      whereClause?: string;
    },
  ): Promise<FeatureCollection> {
    if (!this.endpointUrl) {
      return { type: 'FeatureCollection', features: [] };
    }

    const layer = this.layers.find((l) => l.id === layerId);
    if (!layer) {
      return { type: 'FeatureCollection', features: [] };
    }

    if (options?.bbox) {
      const check = validateSouthAfricaBbox(options.bbox);
      if (!check.valid) {
        throw new RangeError(`SANSA CRS validation failed: ${check.reason}`);
      }
    }

    const params = new URLSearchParams({
      service: 'CSW',
      version: '2.0.2',
      request: 'GetRecords',
      outputFormat: 'application/json',
      layer: layerId,
      maxRecords: String(Math.min(100, Math.max(1, options?.limit ?? 25))),
    });
    if (options?.bbox) {
      params.set('bbox', options.bbox.join(','));
    }

    const base = this.endpointUrl.replace(/\/+$/, '');
    const res = await this.fetchFn(`${base}?${params.toString()}`, {
      method: 'GET',
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: { Accept: 'application/geo+json, application/json' },
    });

    if (!res.ok) {
      return { type: 'FeatureCollection', features: [] };
    }

    const raw = await res.json().catch(() => null);
    return sanitizeEpsg4326FeatureCollection(raw);
  }
}
