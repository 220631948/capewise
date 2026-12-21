/**
 * ============================================================
 * FILE: src/sources/CctSources.ts
 * PURPOSE:
 *   Source descriptors for the City of Cape Town's own cadastral and
 *   zoning layers. Declares two queryable (but not tile-renderable)
 *   sources - ERF boundary parcels and the DMS-base zoning layer -
 *   both flagged live/healthy with the CoCT as authoritative
 *   attribution.
 *
 * RESPONSIBILITIES:
 *   - Declare CctErfBoundariesSource and CctZoningSource as
 *     MapSourceContract constants
 *   - Mark both sources isQueryable true / isRenderable false with
 *     null MapLibre source config (queries go through the CoCT
 *     ArcGIS client in src/source_connectors, not tile layers)
 *
 * ARCHITECTURE ROLE:
 *   Part of the map data-source catalog aggregated by
 *   src/sources/index.ts (ALL_SOURCES) and surfaced in the sources UI
 *   and layer registry. Describes capability, not transport: actual
 *   CoCT queries are handled by cctOpenDataClient.ts.
 *
 * KEY ELEMENTS:
 *   - CctErfBoundariesSource: id 'erf_boundaries', category
 *     'cadastre', queryable-only cadastre descriptor
 *   - CctZoningSource: id 'zoning_dms', category 'zoning',
 *     queryable-only zoning descriptor
 *
 * DEPENDENCIES:
 *   - ../contracts/MapSourceContract (MapSourceContract type)
 *
 * DATA FLOW:
 *   Input:
 *     none (static catalog constants)
 *   Output:
 *     MapSourceContract descriptors consumed by the sources registry,
 *     SourcesPage / SourceDetailPage, and data-status UI
 *
 * CHANGE NOTES:
 *   - Both sources deliberately ship mapLibreSource null and
 *     mapLibreLayers [] because CoCT data is fetched on demand
 *   - Coverage is 'Cape Town Metro'; attribution is
 *     'City of Cape Town — Open Data Portal (live)'
 *   - 2026-09-04 ODP live-swap: dead citymaps EGISViewer MapServer
 *     57/59 (499 Token Required / 500 Service not started) replaced
 *     with live CoCT Open Data Portal FeatureServers; endpoint URLs
 *     live in CctErfFeatureServerUrl / CctZoningFeatureServerUrl below
 *     (kept outside the MapSourceContract shape, which has no url
 *     field) so queries stay EPSG:4326 with outSR=4326
 *
 * AI AGENT NOTES:
 *   - Do not add tile URLs here; if CoCT rendering is needed, prefer
 *     the ArcGIS query client (cctOpenDataClient) or a real tile
 *     endpoint in a renderable source
 *   - Endpoint constants must stay in sync with
 *     CCT_OPEN_DATA_CONFIG (src/source_connectors/cctOpenDataClient.ts),
 *     mapLayerRegistry erf_boundaries/zoning_dms urls, and
 *     FALLBACK_VECTOR_LAYERS in src/hooks/useVectorLayer.ts
 * ============================================================
 */
import { MapSourceContract } from '../contracts/MapSourceContract';

// Live CoCT Open Data Portal FeatureServer layer roots (EPSG:4326,
// queried with outSR=4326; [lng,lat] ordering; Null-Island guards live
// in the query client, not here). Replaces dead citymaps EGISViewer
// MapServer 57 (parcels) and 59 (zoning).
export const CctErfFeatureServerUrl =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0';
export const CctZoningFeatureServerUrl =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0';

export const CctErfBoundariesSource: MapSourceContract = {
  id: 'erf_boundaries',
  label: 'Cadastral (ERF) Boundaries',
  category: 'cadastre',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: [],
};

export const CctZoningSource: MapSourceContract = {
  id: 'zoning_dms',
  label: 'Zoning (DMS base)',
  category: 'zoning',
  status: 'live',
  health: 'healthy',

  mapLibreSource: null,
  mapLibreLayers: [],

  license: 'Authoritative',
  attribution: 'City of Cape Town — Open Data Portal (live)',
  coverage: 'Cape Town Metro',

  isRenderable: false,
  isQueryable: true,

  userMessages: [],
};
