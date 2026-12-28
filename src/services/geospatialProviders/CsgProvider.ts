/**
 * ============================================================
 * FILE: src/services/geospatialProviders/CsgProvider.ts
 * PURPOSE:
 *   Read-only GeospatialDataProvider adapter for the Chief
 *   Surveyor-General (CSG) under DALRRD. Exposes the South African
 *   national cadastral fabric (SG26 erven & farm portions) and SG
 *   diagram index with EPSG:4326 [lng, lat] enforcement.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider for DALRRD / CSG (read-only)
 *   - Validate 26-character SG codes (SG26) and EPSG:4326 bounding boxes
 *   - Reject Null-Island [0, 0] coordinates and enforce bounded timeouts
 *   - Surface honest 'ready', 'unconfigured', 'degraded', or 'offline' status
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry for national cadastral
 *   coverage extending beyond CoCT and Western Cape provincial layers.
 *
 * KEY ELEMENTS:
 *   - CsgProvider class (id: 'csg-cadastre-provider', sourceType: 'csg_cadastre')
 *   - isValidSg26Code() helper
 *   - checkHealth(), discoverLayers(), getLayerMetadata(), fetchGeoJson()
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider
 *   - ./providerLayerHelpers
 *   - ./saAuthorityHelpers
 *
 * DATA FLOW:
 *   Input: Layer ID, EPSG:4326 bbox, optional limit / SG26 filter
 *   Output: DiscoveredGeospatialLayer descriptors or sanitized EPSG:4326 GeoJSON
 *
 * CHANGE NOTES:
 *   - Created as Tier-1 South African national authority connector for CSG.
 *
 * AI AGENT NOTES:
 *   - Upstream CSG shapefiles use Hartebeesthoek94 Lo19 (EPSG:2052); all
 *     queries request outSR=4326 and validate EPSG:4326 [lng, lat] output.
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

export const CSG_PROVIDER_ID = 'csg-cadastre-provider';

const SG26_PATTERN = /^[A-Z][0-9A-Z]{20,25}$/;

/**
 * Validates South African Surveyor-General 21/26-character parcel keys (SG21/SG26).
 */
export function isValidSg26Code(code: string): boolean {
  return typeof code === 'string' && SG26_PATTERN.test(code.trim().toUpperCase());
}

export class CsgProvider implements GeospatialDataProvider {
  readonly id = CSG_PROVIDER_ID;
  readonly name = 'Chief Surveyor-General (CSG) National Cadastre';
  readonly sourceType = 'csg_cadastre' as const;
  readonly description =
    'Read-only national cadastral fabric and Surveyor-General diagram index published by DALRRD / Chief Surveyor-General (SG26 parcel keys).';
  readonly defaultAttribution =
    'Department of Agriculture, Land Reform and Rural Development (DALRRD) — Chief Surveyor-General';

  private readonly endpointUrl: string | undefined;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly layers: DiscoveredGeospatialLayer[];

  constructor(options: AuthorityConnectorOptions = {}) {
    this.endpointUrl = options.endpointUrl ?? readOptionalEnv('CSG_CADASTRE_ENDPOINT');
    this.timeoutMs = options.timeoutMs ?? SA_AUTHORITY_DEFAULT_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.layers = this.buildCatalog();
  }

  private buildCatalog(): DiscoveredGeospatialLayer[] {
    const configured = Boolean(this.endpointUrl);
    const unconfiguredReason = configured
      ? undefined
      : 'Set CSG_CADASTRE_ENDPOINT to enable live read-only CSG cadastral queries.';
    const base = this.endpointUrl?.replace(/\/+$/, '');

    const specs = [
      {
        id: 'csg-erven-fabric',
        layerIndex: 0,
        title: 'CSG National Cadastral Fabric (Erven & Farm Portions)',
        description:
          'Authoritative South African national cadastral erven, farm portions, and agricultural holdings keyed by SG26 identifiers.',
        color: '#b45309',
        tags: ['csg', 'dalrrd', 'cadastre', 'sg26', 'erven', 'farms'],
      },
      {
        id: 'csg-sg-diagrams',
        layerIndex: 1,
        title: 'CSG Surveyor-General Diagram & Sectional Title Index',
        description:
          'Spatial index linking cadastral parcels to Surveyor-General diagram scans and registered sectional title scheme plans.',
        color: '#9333ea',
        tags: ['csg', 'sg-diagram', 'sectional-title', 'survey', 'cadastre'],
      },
    ];

    return specs.map((spec) => {
      const metadata: GeospatialLayerMetadata = {
        id: spec.id,
        title: spec.title,
        description: spec.description,
        source: 'csg_cadastre',
        provenance: 'live_external_layer',
        attribution: this.defaultAttribution,
        license: 'DALRRD Government Public Open Data Policy',
        crs: 'EPSG:4326',
        geometryKind: 'polygon',
        renderType: 'vector_geojson',
        spatialCoverage: 'South Africa (National)',
        updateFrequency: 'Monthly',
        documentationUrl: 'https://csg.dla.gov.za',
        defaultColor: spec.color,
        defaultOpacity: 0.75,
        tags: spec.tags,
        fieldDefinitions: [
          { name: 'SG26_CODE', type: 'string', alias: 'SG26 Parcel Key' },
          { name: 'ERF_NO', type: 'string', alias: 'Erf / Farm Number' },
          { name: 'PROVINCE', type: 'string', alias: 'Province' },
        ],
      };

      return {
        id: spec.id,
        title: spec.title,
        description: spec.description,
        providerId: this.id,
        source: 'csg_cadastre',
        provenance: 'live_external_layer',
        category: 'cadastre',
        geometryKind: 'polygon',
        renderType: 'vector_geojson',
        metadata,
        serviceUrl: base ? `${base}/${spec.layerIndex}` : undefined,
        isConfigured: configured,
        unconfiguredReason,
        featured: spec.id === 'csg-erven-fabric',
      };
    });
  }

  async checkHealth(): Promise<ProviderHealthStatus> {
    return probeReadOnlyAuthorityHealth({
      authorityName: 'Chief Surveyor-General (CSG)',
      endpointUrl: this.endpointUrl,
      probePath: '?f=json',
      unconfiguredHint: 'Configure CSG_CADASTRE_ENDPOINT for read-only cadastral queries.',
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

    const layerIndex = layerId === 'csg-sg-diagrams' ? 1 : layerId === 'csg-erven-fabric' ? 0 : -1;
    if (layerIndex < 0) {
      return { type: 'FeatureCollection', features: [] };
    }

    if (options?.bbox) {
      const check = validateSouthAfricaBbox(options.bbox);
      if (!check.valid) {
        throw new RangeError(`CSG CRS validation failed: ${check.reason}`);
      }
    }

    const params = new URLSearchParams({
      where: options?.whereClause || '1=1',
      outFields: 'SG26_CODE,ERF_NO,PROVINCE,PORTION_NO',
      outSR: '4326',
      f: 'geojson',
      resultRecordCount: String(Math.min(500, Math.max(1, options?.limit ?? 100))),
    });

    if (options?.bbox) {
      params.set('geometry', options.bbox.join(','));
      params.set('geometryType', 'esriGeometryEnvelope');
      params.set('spatialRel', 'esriSpatialRelIntersects');
      params.set('inSR', '4326');
    }

    const base = this.endpointUrl.replace(/\/+$/, '');
    const res = await this.fetchFn(`${base}/${layerIndex}/query?${params.toString()}`, {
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
