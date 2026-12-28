/**
 * ============================================================
 * FILE: src/services/geospatialProviders/SanbiProvider.ts
 * PURPOSE:
 *   Read-only GeospatialDataProvider adapter for the South African
 *   National Biodiversity Institute (SANBI) Biodiversity GIS (BGIS).
 *   Exposes Critical Biodiversity Areas (CBA 1/2), Ecological Support
 *   Areas (ESA 1/2), NFEPA wetlands, and VegMap vegetation overlays.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider for SANBI BGIS (read-only)
 *   - Enforce EPSG:4326 [lng, lat] CRS validation and Null-Island rejection
 *   - Bound upstream HTTP requests with AbortSignal.timeout
 *   - Surface honest 'ready', 'unconfigured', 'degraded', or 'offline' status
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry alongside municipal and
 *   provincial providers for national biodiversity screening.
 *
 * KEY ELEMENTS:
 *   - SanbiProvider class (id: 'sanbi-bgis-provider', sourceType: 'sanbi_bgis')
 *   - checkHealth(), discoverLayers(), getLayerMetadata(), fetchGeoJson()
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider
 *   - ./providerLayerHelpers
 *   - ./saAuthorityHelpers
 *
 * DATA FLOW:
 *   Input: Layer ID, EPSG:4326 bbox, optional limit
 *   Output: DiscoveredGeospatialLayer descriptors or sanitized EPSG:4326 GeoJSON
 *
 * CHANGE NOTES:
 *   - Created as Tier-1 South African national authority connector for SANBI BGIS.
 *
 * AI AGENT NOTES:
 *   - Strictly read-only; never fabricate biodiversity polygons when offline.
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

export const SANBI_PROVIDER_ID = 'sanbi-bgis-provider';

export class SanbiProvider implements GeospatialDataProvider {
  readonly id = SANBI_PROVIDER_ID;
  readonly name = 'SANBI Biodiversity GIS (BGIS)';
  readonly sourceType = 'sanbi_bgis' as const;
  readonly description =
    'Read-only national biodiversity layers from the South African National Biodiversity Institute (CBA 1/2, ESA 1/2, NFEPA wetlands, and VegMap).';
  readonly defaultAttribution =
    'South African National Biodiversity Institute (SANBI) — BGIS';

  private readonly endpointUrl: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly layers: DiscoveredGeospatialLayer[];

  constructor(options: AuthorityConnectorOptions = {}) {
    this.endpointUrl = options.endpointUrl ?? readOptionalEnv('SANBI_BGIS_ENDPOINT');
    this.timeoutMs = options.timeoutMs ?? SA_AUTHORITY_DEFAULT_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.layers = this.buildCatalog();
  }

  private buildCatalog(): DiscoveredGeospatialLayer[] {
    const configured = Boolean(this.endpointUrl);
    const unconfiguredReason = configured
      ? undefined
      : 'Set SANBI_BGIS_ENDPOINT to enable live read-only SANBI BGIS WFS queries.';
    const base = this.endpointUrl?.replace(/\/+$/, '');

    const specs: Array<{
      id: string;
      typeName: string;
      title: string;
      description: string;
      color: string;
      tags: string[];
    }> = [
      {
        id: 'sanbi-cba-esa',
        typeName: 'bgis:cba_esa_national',
        title: 'SANBI Critical Biodiversity & Ecological Support Areas (CBA/ESA)',
        description:
          'National Critical Biodiversity Areas (CBA 1 Irreplaceable, CBA 2 Optimal) and Ecological Support Areas (ESA 1/2) governing EIA screening.',
        color: '#15803d',
        tags: ['sanbi', 'biodiversity', 'cba', 'esa', 'conservation', 'eia'],
      },
      {
        id: 'sanbi-nfepa-wetlands',
        typeName: 'bgis:nfepa_wetlands',
        title: 'SANBI NFEPA Wetlands & River Corridors',
        description:
          'National Freshwater Ecosystem Priority Areas (NFEPA) wetlands, estuaries, and freshwater buffer corridors.',
        color: '#0284c7',
        tags: ['sanbi', 'nfepa', 'wetlands', 'rivers', 'freshwater'],
      },
      {
        id: 'sanbi-vegmap',
        typeName: 'bgis:vegmap_sa',
        title: 'SANBI National Vegetation Map (VegMap)',
        description:
          'Authoritative South African National Vegetation Map including threatened Cape Floristic Region Fynbos and Renosterveld ecosystems.',
        color: '#65a30d',
        tags: ['sanbi', 'vegmap', 'fynbos', 'renosterveld', 'ecosystems'],
      },
    ];

    return specs.map((spec) => {
      const metadata: GeospatialLayerMetadata = {
        id: spec.id,
        title: spec.title,
        description: spec.description,
        source: 'sanbi_bgis',
        provenance: 'live_external_layer',
        attribution: this.defaultAttribution,
        license: 'SANBI BGIS Open Access with Attribution',
        crs: 'EPSG:4326',
        geometryKind: 'polygon',
        renderType: 'vector_geojson',
        spatialCoverage: 'South Africa (National)',
        updateFrequency: 'Annual',
        documentationUrl: 'https://bgis.sanbi.org',
        defaultColor: spec.color,
        defaultOpacity: 0.65,
        tags: spec.tags,
      };

      return {
        id: spec.id,
        title: spec.title,
        description: spec.description,
        providerId: this.id,
        source: 'sanbi_bgis',
        provenance: 'live_external_layer',
        category: 'environmental',
        geometryKind: 'polygon',
        renderType: 'vector_geojson',
        metadata,
        serviceUrl: base ? `${base}?service=WFS&typeName=${encodeURIComponent(spec.typeName)}` : undefined,
        isConfigured: configured,
        unconfiguredReason,
        featured: spec.id === 'sanbi-cba-esa',
      };
    });
  }

  async checkHealth(): Promise<ProviderHealthStatus> {
    return probeReadOnlyAuthorityHealth({
      authorityName: 'SANBI BGIS',
      endpointUrl: this.endpointUrl,
      probePath: '?service=WFS&version=2.0.0&request=GetCapabilities',
      unconfiguredHint: 'Configure SANBI_BGIS_ENDPOINT for read-only WFS access.',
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
        throw new RangeError(`SANBI CRS validation failed: ${check.reason}`);
      }
    }

    const params = new URLSearchParams({
      service: 'WFS',
      version: '2.0.0',
      request: 'GetFeature',
      typeNames: layerId,
      srsName: 'EPSG:4326',
      outputFormat: 'application/json',
      count: String(Math.min(500, Math.max(1, options?.limit ?? 100))),
    });

    if (options?.bbox) {
      params.set('bbox', `${options.bbox.join(',')},EPSG:4326`);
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
