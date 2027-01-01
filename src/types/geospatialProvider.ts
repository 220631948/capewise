/**
 * ============================================================
 * FILE: src/types/geospatialProvider.ts
 * PURPOSE:
 *   Domain contracts and architectural abstractions for CapeWise external
 *   geospatial data providers. Governs provider registration, layer discovery,
 *   metadata provenance tagging, and dynamic layer interchange across
 *   City of Cape Town ArcGIS Online, Western Cape Data Warehouse, Google Earth
 *   Engine (GEE), and open GeoJSON / OGC service feeds.
 *
 * RESPONSIBILITIES:
 *   - Define ProvenanceType union for data lineage traceability
 *   - Define GeospatialLayerSource identifiers and geometry classifications
 *   - Define GeospatialLayerMetadata including statutory copyright and CRS invariants
 *   - Define DiscoveredGeospatialLayer catalog payload
 *   - Define GeospatialDataProvider adapter contract interface
 *
 * ARCHITECTURE ROLE:
 *   Core domain contract consumed by GeospatialProviderRegistry,
 *   OpenDataPortalExplorerModal, LayerAttributionBar, ActiveVectorLayer,
 *   and MapPage dynamic layer state.
 *
 * KEY ELEMENTS:
 *   - ProvenanceType: 'live_external_layer' | 'cached_layer' | 'persisted_import' | 'derived_layer'
 *   - GeospatialLayerSource: 'cct_arcgis_hub' | 'western_cape_gov' | 'google_earth_engine' | 'open_geojson' | 'ogc_wms_wmts' | 'capewise_internal'
 *   - GeospatialLayerMetadata interface (attribution, license, CRS, bounds)
 *   - DiscoveredGeospatialLayer interface
 *   - GeospatialDataProvider interface
 *
 * DEPENDENCIES:
 *   - geojson (FeatureCollection, Geometry)
 *
 * DATA FLOW:
 *   Input: External GIS endpoint catalogs, REST metadata, Earth Engine status
 *   Output: Typed provider contracts and normalized discovered layer objects
 *
 * CHANGE NOTES:
 *   - Initial creation for CapeWise Extensible Geospatial Provider Architecture
 *   - Enforces EPSG:4326 WGS84 coordinates and Null-Island [0,0] rejection guardrails
 *   - Real Data Policy: Providers surface honest unconfigured/offline states
 *   - 2026-09-09: Added open_meteo, nasa_firms, usgs_seismic, osm_overpass context sources
 *
 * AI AGENT NOTES:
 *   - Always preserve provenance tags on injected MapLibre layers
 *   - Coordinates must strictly adhere to EPSG:4326 [longitude, latitude]
 *   - Never mock or fake satellite metrics when GEE provider is unconfigured
 * ============================================================
 */

import type { FeatureCollection } from 'geojson';

/**
 * Data provenance lineage classification.
 * - live_external_layer: Direct real-time proxy query to authoritative external service
 * - cached_layer: In-memory or client-cached representation of recent upstream query
 * - persisted_import: User-uploaded or tenant-saved spatial boundary/file
 * - derived_layer: Computed spatially via Turf.js buffers, intersections, or AI zoning models
 */
export type ProvenanceType =
  | 'live_external_layer'
  | 'cached_layer'
  | 'persisted_import'
  | 'derived_layer';

/**
 * Authoritative provider source classification.
 */
export type GeospatialLayerSource =
  | 'cct_arcgis_hub'
  | 'western_cape_gov'
  | 'google_earth_engine'
  | 'stac_sentinel'
  | 'open_geojson'
  | 'ogc_wms_wmts'
  | 'open_meteo'
  | 'nasa_firms'
  | 'usgs_seismic'
  | 'osm_overpass'
  | 'capewise_internal';

/**
 * Spatial representation formats supported by the MapLibre viewport.
 */
export type GeospatialRenderType =
  | 'vector_geojson'
  | 'raster_tiles'
  | 'vector_tiles'
  | 'raster_wms';

export type GeospatialGeometryKind =
  | 'point'
  | 'line'
  | 'polygon'
  | 'raster'
  | 'composite'
  | 'table';

/**
 * Active injected open-data layer displayed in LayerAttributionBar and managed by MapPage.
 */
export interface ActiveInjectedLayer {
  id: string;
  title: string;
  attribution: string;
  provenance: ProvenanceType;
  sourceType?: GeospatialLayerSource;
  license?: string;
  color?: string;
  opacity?: number;
  visible?: boolean;
  layerKind?: 'vector' | 'raster';
  loadStatus?: 'loading' | 'active' | 'error';
  errorMessage?: string;
}

/**
 * Statutory metadata, license parameters, and spatial reference constraints.
 */
export interface GeospatialLayerMetadata {
  id: string;
  title: string;
  description: string;
  source: GeospatialLayerSource;
  provenance: ProvenanceType;
  attribution: string;
  license: string;
  crs: 'EPSG:4326' | 'EPSG:3857';
  geometryKind: GeospatialGeometryKind;
  renderType: GeospatialRenderType;
  spatialCoverage: string;
  updateFrequency?: string;
  documentationUrl?: string;
  defaultOpacity?: number;
  defaultColor?: string;
  tags: string[];
  fieldDefinitions?: {
    name: string;
    type: string;
    alias?: string;
  }[];
}

/**
 * Discovered layer item available for inspection and map canvas injection.
 */
export interface DiscoveredGeospatialLayer {
  id: string;
  title: string;
  description: string;
  providerId: string;
  source: GeospatialLayerSource;
  provenance: ProvenanceType;
  category: string;
  geometryKind: GeospatialGeometryKind;
  renderType: GeospatialRenderType;
  metadata: GeospatialLayerMetadata;
  serviceUrl?: string;
  tileUrlTemplate?: string;
  isConfigured: boolean;
  unconfiguredReason?: string;
  featureCountEstimate?: string | number;
  featured?: boolean;
}

/**
 * Standard health check response returned by provider adapters.
 */
export interface ProviderHealthStatus {
  status: 'ready' | 'unconfigured' | 'offline' | 'degraded';
  message: string;
  lastChecked: string;
  latencyMs?: number;
  details?: Record<string, unknown>;
}

/**
 * Core extensible Geospatial Data Provider interface.
 */
export interface GeospatialDataProvider {
  readonly id: string;
  readonly name: string;
  readonly sourceType: GeospatialLayerSource;
  readonly description: string;
  readonly defaultAttribution: string;

  /**
   * Check provider reachability, credentials, and configuration.
   */
  checkHealth(): Promise<ProviderHealthStatus>;

  /**
   * Discover available layers matching an optional query or category filter.
   */
  discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]>;

  /**
   * Fetch full metadata for a specific layer.
   */
  getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null>;

  /**
   * Optional GeoJSON fetcher for vector layers.
   */
  fetchGeoJson?(
    layerId: string,
    options?: {
      bbox?: [number, number, number, number];
      limit?: number;
      whereClause?: string;
    }
  ): Promise<FeatureCollection>;

  /**
   * Optional tile URL template generator for raster/XYZ layers.
   */
  getTileUrlTemplate?(layerId: string): string | null;
}
