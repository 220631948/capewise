/**
 * ============================================================
 * FILE: src/registry/mapLayerRegistry.ts
 * PURPOSE:
 *   Single canonical layer registry for CapeWise GIS, unifying the
 *   fragmented ALL_SOURCES (sources/index.ts), VECTOR_LAYERS
 *   (hooks/useVectorLayer.ts), layerCapabilityRegistry, and
 *   LayerPanel allLayers definitions into one source of truth.
 *   Resolves alias collisions (erf_boundaries vs wcgp-cadastre-vector)
 *   and provides stable helpers for lookup, category filtering,
 *   and basemap validation.
 *
 * RESPONSIBILITIES:
 *   - Declare MAP_LAYER_REGISTRY: CanonicalLayerDefinition[] merged
 *     from 12 sources, 10 vector layers, 20 capability entries, and
 *     LayerPanel's hardcoded list (~28 deduplicated entries)
 *   - Deduplicate canonical ids with aliases (e.g. erf_boundaries
 *     aliases wcgp-cadastre-vector) and resolve old ids transparently
 *   - Export helpers: getLayer, getLayersByCategory, getVisibleLayers,
 *     getLayerCapabilities, resolveCanonicalId
 *   - Re-export UnifiedBaseStyle and provide basemap helpers that
 *     delegate to src/types/spatial.ts (no duplicate unions)
 *   - Provide VectorLayerConfig adapters for hooks/components still
 *     consuming VECTOR_LAYERS shape
 *
 * ARCHITECTURE ROLE:
 *   Sole authority for layer metadata. Consumed by LayerPanel,
 *   ActiveVectorLayer, SourceManager, useVectorLayer, and
 *   layerCapabilityRegistry (now a re-export shim). Replaces the
 *   three competing registries per audit recommendation.
 *
 * KEY ELEMENTS:
 *   - RegistryLayerCategory, RegistrySourceType, CanonicalLayerDefinition
 *   - MAP_LAYER_REGISTRY / MAP_LAYERS (canonical array)
 *   - getLayer(id), getLayersByCategory(cat), getVisibleLayers()
 *   - getLayerCapabilities(layerId), resolveCanonicalId(id), LAYER_ALIASES
 *   - toVectorLayerConfig / getVectorLayerConfig adapters
 *   - UnifiedBaseStyle re-export, BASE_STYLES, isValidBaseStyle helpers
 *
 * DEPENDENCIES:
 *   - ../types/spatial (UnifiedBaseStyle)
 *   - ../types/LayerCapabilities (LayerCapabilities)
 *   - ../types/domain (LayerDefinition compat)
 *
 * DATA FLOW:
 *   Input:
 *     Static layer descriptors (ids, categories, style, urls, caps)
 *     stored in this module; no runtime fetch.
 *   Output:
 *     CanonicalLayerDefinition[] and lookup results consumed by
 *     useVectorLayer, LayerPanel, ActiveVectorLayer, SourceManager,
 *     and layerCapabilityRegistry shim; basemap helpers consumed by
 *     map layout components.
 *
 * CHANGE NOTES:
 *   - 2026-12-13: getAllVectorLayerConfigs() excludes layers whose metadata
 *     says isRenderable:false; suburb_boundaries is drawn by its dedicated
 *     component and was being fetched a second time per moveend.
 *   - Canonical id for cadastre is 'erf_boundaries' (alias
 *     'wcgp-cadastre-vector'); for zoning 'zoning_dms' (alias
 *     'wcgp-zoning' / 'wcgp-zoning-raster') — old ids still resolve
 *   - Spec 3F land-use ids (single_residential, general_business,
 *     mixed_land_use, public_open_space, municipal_utility_reserves,
 *     private_business_property) are explicit entries, not inferred
 *   - defaultOpacity/defaultVisible are authoritative; opacity/visible
 *     are compat mirrors for LayerDefinition consumers
 *   - Do not add raw hex basemap unions; import UnifiedBaseStyle only
 *   - 2026-09-04 ODP live-swap: erf_boundaries + zoning_dms urls
 *     repointed from dead citymaps EGISViewer MapServer 57/59 to live
 *     CoCT Open Data Portal FeatureServers (services6.arcgis.com);
 *     canonical ids, aliases, minZoom, and style untouched
 *   - 2026-09-04 phase-2 amenity overlays: appended split_zoning
 *     (ODP_SPLIT_4/1 polygon, zoning), odp_libraries (ODP_SPLIT_1/15
 *     point, infrastructure), odp_health (ODP_SPLIT_2/13 point,
 *     infrastructure), odp_myciti_stops (ODP_SPLIT_6/10 point,
 *     transport), odp_parks (ODP_SPLIT_2/3 polygon, environment);
 *     each verified live with curl resultRecordCount=1 + outSR=4326
 *     ([lng,lat] CoCT extent, no Null-Island hit) before wiring; no
 *   - 2026-09-04: Removed defunct gis.westerncape.gov.za raster tileUrls
 *     from zoning_dms and legacy admin/topo entries to eliminate 404 storms.
 *     existing id renamed, erf rose (#f43f5e) untouched
 *   - 2026-09-07: Standardized minZoom: 13 for erf_boundaries and zoning_dms
 *     per scale-gated architecture, preventing metro-scale query storms and browser freeze.
 *   - 2026-09-08: Added _vectorConfigCache to getVectorLayerConfig for referential stability.
 *   - 2026-09-08: Repointed legacy citymaps EGISViewer URLs for schools, health_care,
 *     libraries, parks, sports_grounds, electricity_substations, informal_trading,
 *     taxi_routes, and train_stations to live esapqa ODP FeatureServers/MapServers.
 *   - 2026-09-08: Registered wcg-provincial-cadastre (Western Cape Provincial Cadastre & Farms, 1.2M features)
 *     with vector tileUrl /api/tiles/wcg-provincial-cadastre/{z}/{x}/{y}.pbf and PMTiles compatibility (Decision D18).
 *   - 2026-09-09: Updated wcg-provincial-cadastre URL to authoritative WCG Surveyor General MapServer on /server2/.
 *   - 2026-09-13 (⚡ Bolt): Optimized layer lookups (resolveCanonicalId, getLayer, getLayersByCategory)
 *     from O(N) array iteration to O(1) static Map indexing (MAP_LAYER_BY_ID & MAP_LAYERS_BY_CATEGORY).
 *   - 2026-09-14: Registered cct-udz-boundary (CoCT Urban Development Zones) for SARS Section 13quad accelerated tax depreciation under zoning category.
 *   - 2026-09-14 (UDZ Task 2): Relabeled cct-udz-boundary description as indicative/
 *     approximate (no statutory demarcation precision claim); incentive meaning kept.
 *   - 2026-09-14: Wired heritage_protection layer to promulgated COCT_HERITAGE_BOUNDARIES GeoJSON (Task 1).
 *   - 2026-09-14: Registered buildable_envelope vector layer for DMS 2015 statutory setback footprints (Task 3).
 *   - 2026-12-06 (Beyond Limits Cycle 2): Added licenceDatasetId linking every source-backed layer
 *     to docs/planning/08-licence-registry.json (DATA-019..030) and added live ODP_SPLIT_3 URL to
 *     heritage_protection (DATA-022).
 *   - 2026-12-11 (Slice 3A): Approved address_points rights ('approved') citing DATA-023.
 *   - 2026-12-25 (Beyond Limits Cycle 3): Registered 4 default-off approved CoCT layers —
 *     bdm_submitted_cases & lum_submitted_cases (ODP_SPLIT_11/1,2; DATA-031, category 'zoning')
 *     and electricity_transmission_capacity & electricity_distribution_capacity
 *     (ODP_SPLIT_12/36,37; DATA-032, category 'infrastructure'). Existing unbacked
 *     development_applications stub kept untouched to preserve LayerPanel compatibility.
 *
 * AI AGENT NOTES:
 *   - Add new layers here only; do not edit useVectorLayer or
 *     layerCapabilityRegistry directly — they now delegate here
 *   - Keep category union exactly
 *     cadastre|zoning|infrastructure|environment|risk|landuse|transport
 *     so filtering stays exhaustive; extend via registry, not ad hoc
 *   - Preserve FILE header on every edit per AGENTS.md §10
 * ============================================================
 */
import type { LayerCapabilities } from '../types/LayerCapabilities';
import type { UnifiedBaseStyle } from '../types/spatial';
import type { VectorLayerConfig } from '../hooks/useVectorLayer';
import { COCT_HERITAGE_BOUNDARIES } from '@/data/coctHeritageBoundaries';
import {
  AVIATION_OLS_SURFACES_GEOJSON,
  CAPE_TOWN_AVIATION_CATALOG_VERSION,
  RPAS_RESTRICTION_ZONES_GEOJSON,
} from '@/data/capeTownAviationCatalog';
import { CCT_OPEN_DATA_CONFIG } from '@/config/cctOpenDataConfig';
import { resolveApiUrl } from '@/utils/apiConfig';
import { COCT_AGOL_LAYERS, COCT_ODP_LAYERS, WCG_MIRROR_FALLBACK_BY_PRIMARY_URL, WCG_SERVICES } from './gisEndpoints';
import { getCanonicalVectorLayer } from './vectorLayerRegistry';

const CANONICAL_PROPERTIES_VECTOR = getCanonicalVectorLayer('properties');
const CANONICAL_PROVINCIAL_CADASTRE_VECTOR = getCanonicalVectorLayer('wcg-provincial-cadastre');
const CANONICAL_CONTOURS_VECTOR = getCanonicalVectorLayer('contours');

// ============================================================
// Registry domain types
// ============================================================

export type RegistryLayerCategory =
  | 'cadastre'
  | 'zoning'
  | 'infrastructure'
  | 'environment'
  | 'risk'
  | 'landuse'
  | 'transport';

export type RegistrySourceType = 'geojson' | 'vector' | 'raster' | 'tiles';

export type RegistryGeometryType = LayerCapabilities['geometryType'];

/**
 * Whether a layer's data may be re-styled or redistributed.
 * See CanonicalLayerDefinition.rights.
 */
export type LayerDataRights = 'approved' | 'restricted' | 'unverified';

export interface RegistryLayerStyle {
  color: string;
  fillOpacity?: number;
  lineWidth?: number;
  outlineColor?: string;
  icon?: string;
}

export interface RegistryLegendItem {
  label: string;
  color?: string;
  icon?: string;
}

export interface RegistryLegend {
  type: 'color' | 'gradient' | 'icon';
  items: RegistryLegendItem[];
  description?: string;
}

export interface CanonicalLayerDefinition {
  id: string;
  aliases?: string[];
  name: string;
  category: RegistryLayerCategory;
  sourceType: RegistrySourceType;
  geometryType: RegistryGeometryType;
  capabilities: LayerCapabilities;
  defaultOpacity: number;
  opacity: number;
  defaultVisible: boolean;
  visible: boolean;
  minZoom?: number;
  maxZoom?: number;
  style: RegistryLayerStyle;
  url?: string;
  /** Optional secondary mirror URL (e.g. WCG SpatialDataWarehouse) used when primary degrades. */
  fallbackUrl?: string;
  tileUrl?: string;
  attribution?: string;
  /**
   * Redistribution rights for this layer's data, distinct from attribution.
   * Attribution says who to credit; this says whether we may re-style,
   * re-classify or redistribute the underlying features at all.
   *
   *   approved    - the publisher's terms permit our use, including derivative
   *                 rendering such as user-configured symbology
   *   restricted  - reproduction or transmission requires the publisher's
   *                 written permission, so user-configurable symbology that
   *                 re-classifies the data is not permitted
   *   unverified  - terms not yet checked; treated as restricted until audited
   *
   * Absent is treated as `unverified`, so a new layer cannot silently inherit
   * a right it was never granted.
   */
  rights?: LayerDataRights;
  /** Canonical dataset ID in docs/planning/08-licence-registry.json (e.g. DATA-019). */
  licenceDatasetId?: string;
  license?: string;
  legend?: RegistryLegend | string;
  description?: string;
  sourceId?: string;
  metadata?: Record<string, unknown>;
  data?: unknown;
}

// Compat alias so consumers importing LayerDefinition from domain keep working
export type RegistryLayerDefinition = CanonicalLayerDefinition;

// ============================================================
// Capability factory (kept local to avoid importing shim)
// ============================================================

function caps(
  layerId: string,
  geometryType: RegistryGeometryType,
  sourceType: LayerCapabilities['sourceType'],
  opts: Partial<Omit<LayerCapabilities, 'layerId' | 'geometryType' | 'sourceType'>> = {}
): LayerCapabilities {
  return {
    layerId,
    supportsFiltering: opts.supportsFiltering ?? true,
    supportsOffline: opts.supportsOffline ?? true,
    supportsBBoxLoading: opts.supportsBBoxLoading ?? true,
    supportsEditing: opts.supportsEditing ?? false,
    geometryType,
    sourceType,
    ...opts,
  } as LayerCapabilities;
}

// ============================================================
// Unified registry — ~28 deduplicated entries
// Merges: ALL_SOURCES (12) + VECTOR_LAYERS (10) + layerCapabilityRegistry (20)
//         + LayerPanel allLayers + spec §3F land-use tiers
// ============================================================

export const MAP_LAYER_REGISTRY: CanonicalLayerDefinition[] = [
  // ---- Cadastre / Parcels (canonical erf_boundaries aliases wcgp-cadastre-vector) ----
  {
    id: 'erf_boundaries',
    aliases: ['wcgp-cadastre-vector', 'wcgp-cadastre', 'cadastre', 'land_parcels', 'erf'],
    name: 'Land Parcels (Erven)',
    category: 'cadastre',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('erf_boundaries', 'Polygon', 'vector', { supportsEditing: true }),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: true,
    visible: true,
    minZoom: 13,
    maxZoom: 22,
    style: { color: 'transparent', fillOpacity: 0, lineWidth: 1.5, outlineColor: '#f43f5e', icon: 'map' },
    url: COCT_AGOL_LAYERS.property.url,
    tileUrl: resolveApiUrl(CANONICAL_PROPERTIES_VECTOR?.tileUrlTemplate ?? '/api/tiles/properties/{z}/{x}/{y}.pbf'),
    attribution: 'City of Cape Town / Western Cape Government',
    legend: { type: 'color', items: [{ label: 'Erf boundary', color: '#f43f5e' }], description: 'Cadastral erf / land parcel boundaries' },
    description: 'Canonical cadastre layer — CoCT EGIS Viewer parcels + WCGP cadastre vector tiles',
    sourceId: 'erf_boundaries',
    metadata: { province: 'Western Cape', epsg: '4326', sourceLayer: CANONICAL_PROPERTIES_VECTOR?.sourceLayer ?? 'properties' },
    rights: 'approved',
    licenceDatasetId: 'DATA-019',
    license: 'City of Cape Town Open Data Terms of Use (capetown.gov.za/General/Terms-of-use-open-data), retrieved 2026-11-29 — data made available without any remuneration, as-is, no redistribution restriction in the retrieved text; ArcGIS Online item 7c59bb7a1b724d11a70d3db591233df1',
  },
  {
    id: 'wcg-provincial-cadastre',
    aliases: ['provincial_cadastre', 'wcg_cadastre', 'western_cape_farms', 'wcg-farms'],
    name: 'Western Cape Provincial Cadastre & Farms',
    category: 'cadastre',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('wcg-provincial-cadastre', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.8,
    opacity: 0.8,
    defaultVisible: false,
    visible: false,
    minZoom: 10,
    maxZoom: 22,
    style: { color: '#d97706', fillOpacity: 0.05, lineWidth: 1.5, outlineColor: '#d97706', icon: 'map' },
    url: WCG_SERVICES.planningCadastre.url,
    tileUrl: resolveApiUrl(CANONICAL_PROVINCIAL_CADASTRE_VECTOR?.tileUrlTemplate ?? '/api/tiles/wcg-provincial-cadastre/{z}/{x}/{y}.pbf'),
    attribution: 'Western Cape Government — Department of Agriculture',
    legend: {
      type: 'color',
      items: [{ label: 'Provincial Farm / Cadastral Portion', color: '#d97706' }],
      description: 'Western Cape provincial farm portions, agricultural holdings, and rural cadastral boundaries'
    },
    description: 'Provincial cadastre covering regional farms, rural agricultural holdings, and peri-urban parcels across the Western Cape (1.2M features)',
    sourceId: 'wcg-provincial-cadastre',
    licenceDatasetId: 'DATA-028',
    metadata: {
      province: 'Western Cape',
      epsg: '4326',
      sourceLayer: CANONICAL_PROVINCIAL_CADASTRE_VECTOR?.sourceLayer ?? 'wcg-provincial-cadastre',
    },
  },
  {
    id: 'cct-cadastre-pmtiles',
    aliases: ['coct-pmtiles-cadastre', 'pmtiles-parcels', 'pmtiles_cadastre', 'serverless_cadastre', 'coct_pmtiles'],
    name: 'City of Cape Town Serverless Cadastre (PMTiles)',
    category: 'cadastre',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('cct-cadastre-pmtiles', 'Polygon', 'vector', { supportsEditing: false, supportsOffline: true }),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    minZoom: 13,
    maxZoom: 16,
    style: { color: 'transparent', fillOpacity: 0, lineWidth: 1.2, outlineColor: '#3b82f6', icon: 'map' },
    tileUrl: 'pmtiles://https://storage.capewise.co.za/tiles/cadastre.pmtiles',
    attribution: 'City of Cape Town Open Data (PMTiles v3)',
    legend: { type: 'color', items: [{ label: 'Serverless Erf Boundary', color: '#3b82f6' }], description: 'Serverless HTTP Range Cadastral Boundaries' },
    description: 'Cloud-native serverless cadastral vector tiles streaming via PMTiles v3 HTTP byte ranges (ADR-0028)',
    sourceId: 'cct-cadastre-pmtiles',
    licenceDatasetId: 'DATA-019',
    metadata: { province: 'Western Cape', epsg: '4326', sourceLayer: 'cadastre' },
  },
  {
    id: 'suburb_boundaries',
    aliases: ['suburbs', 'suburb', 'municipal_suburbs', 'coct_suburbs'],
    name: 'Suburb Boundaries',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('suburb_boundaries', 'Polygon', 'vector', { supportsEditing: false, supportsFiltering: true }),
    defaultOpacity: 0.4,
    opacity: 0.4,
    defaultVisible: true,
    visible: true,
    minZoom: 9,
    maxZoom: 22,
    style: { color: '#0e98d9', fillOpacity: 0.15, lineWidth: 2, outlineColor: '#0369a1', icon: 'map-pin' },
    url: COCT_ODP_LAYERS.suburbWards.url,
    attribution: 'City of Cape Town / Western Cape Government',
    legend: { type: 'color', items: [{ label: 'Suburb boundary', color: '#0e98d9' }], description: 'Cape Town suburb/ward boundaries for geographic scope selection' },
    description: 'Cape Town suburb/ward boundaries (118 wards from ODP_SPLIT_5/layer 6). Default-on layer for geographic scope. Click a suburb to set/add geographic scope.',
    sourceId: 'cct-suburb-boundaries',
    licenceDatasetId: 'DATA-024',
    rights: 'approved',
    metadata: { province: 'Western Cape', epsg: '4326', sourceLayer: 'suburbs', isRenderable: false, isQueryable: true },
  },
  {
    id: 'valuations_suburbs',
    aliases: ['valuation_suburbs', 'gv2025_suburbs', 'coct_valuations_suburbs'],
    name: 'GV2025 Valuation Suburbs',
    category: 'infrastructure',
    sourceType: 'geojson',
    geometryType: 'Unknown',
    capabilities: caps('valuations_suburbs', 'Unknown', 'geojson', { supportsEditing: false, supportsFiltering: true }),
    defaultOpacity: 1,
    opacity: 1,
    defaultVisible: false,
    visible: false,
    style: { color: '#0e98d9', fillOpacity: 0, lineWidth: 0, outlineColor: '#0369a1', icon: 'map' },
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0',
    attribution: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025',
    legend: {
      type: 'color',
      items: [{ label: 'GV2025 median valuation by suburb', color: '#0e98d9' }],
      description: 'Suburb-level median valuation attributes from the CoCT General Valuation 2025 roll',
    },
    description: 'Suburb-level valuation roll attributes (GV2025 / GV2022 median valuation, median land extent, residential property count) from the City of Cape Town Open Data Portal. Attribute register consumed by /app/services/valuations; not map geometry.',
    sourceId: 'cct-odp-valuation-suburbs',
    licenceDatasetId: 'DATA-033',
    rights: 'approved',
    metadata: { province: 'Western Cape', epsg: '4326', sourceLayer: 'valuations_suburbs' },
  },
  {
    id: 'building_plan_approvals',
    aliases: ['building_plans', 'cct_building_plan_approvals', 'building_plan_register'],
    name: 'Building Plan Approvals (2014–2026)',
    category: 'infrastructure',
    sourceType: 'geojson',
    geometryType: 'Unknown',
    capabilities: caps('building_plan_approvals', 'Unknown', 'geojson', { supportsEditing: false, supportsFiltering: true }),
    defaultOpacity: 1,
    opacity: 1,
    defaultVisible: false,
    visible: false,
    style: { color: '#0e98d9', fillOpacity: 0, lineWidth: 0, outlineColor: '#0369a1', icon: 'map' },
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0',
    attribution: 'City of Cape Town Open Data Portal — Building Plan Approvals',
    description: 'Building-plan approval register (2014–2026) from the City of Cape Town Open Data Portal: case records with submission, approval, commencement and completion dates, work area, units and recorded building-work value. Non-spatial register consumed by /app/services/valuations for the approvals-trend panel.',
    sourceId: 'cct-odp-building-plan-approvals',
    licenceDatasetId: 'DATA-021',
    rights: 'approved',
    metadata: { province: 'Western Cape', sourceLayer: 'building_plan_approvals', registerCoverage: 'submission dates 2007-03-06 to 2026-06-23' },
  },
  {
    id: 'cct_municipal_arrears',
    aliases: ['municipal_arrears', 'coct_municipal_arrears'],
    name: 'Municipal Arrears by Suburb & Service Type',
    category: 'infrastructure',
    sourceType: 'geojson',
    geometryType: 'Unknown',
    capabilities: caps('cct_municipal_arrears', 'Unknown', 'geojson', { supportsEditing: false, supportsFiltering: true }),
    defaultOpacity: 1,
    opacity: 1,
    defaultVisible: false,
    visible: false,
    style: { color: '#0e98d9', fillOpacity: 0, lineWidth: 0, outlineColor: '#0369a1', icon: 'file-text' },
    attribution: 'City of Cape Town Open Data Portal — Municipal Arrears by Suburb & Service Type',
    description: 'Suburb-level municipal arrears ageing by service type (2025 to September 2026) from the City of Cape Town Open Data Portal. Non-spatial register consumed by /app/services/arrears; fail-closed until endpoint configuration and rights clearance are finalized.',
    sourceId: 'cct-odp-municipal-arrears',
    licenceDatasetId: 'DATA-037',
    rights: CCT_OPEN_DATA_CONFIG.municipalArrearsDataset.rights,
    metadata: { province: 'Western Cape', sourceLayer: 'cct_municipal_arrears', isRenderable: false, isQueryable: false },
  },
  {
    id: 'cct_prepaid_electricity',
    aliases: ['prepaid_electricity', 'coct_prepaid_electricity'],
    name: 'Prepaid Electricity Sales by Suburb & Tariff',
    category: 'infrastructure',
    sourceType: 'geojson',
    geometryType: 'Unknown',
    capabilities: caps('cct_prepaid_electricity', 'Unknown', 'geojson', { supportsEditing: false, supportsFiltering: true }),
    defaultOpacity: 1,
    opacity: 1,
    defaultVisible: false,
    visible: false,
    style: { color: '#0e98d9', fillOpacity: 0, lineWidth: 0, outlineColor: '#0369a1', icon: 'zap' },
    attribution: 'City of Cape Town Open Data Portal — Prepaid Electricity Sales by Suburb & Tariff',
    description: 'Suburb-level prepaid electricity sales by tariff and month (January 2024 to November 2026) from the City of Cape Town Open Data Portal. Non-spatial register consumed by /app/services/arrears; fail-closed until endpoint configuration and rights clearance are finalized.',
    sourceId: 'cct-odp-prepaid-electricity',
    licenceDatasetId: 'DATA-036',
    rights: CCT_OPEN_DATA_CONFIG.prepaidElectricityDataset.rights,
    metadata: { province: 'Western Cape', sourceLayer: 'cct_prepaid_electricity', isRenderable: false, isQueryable: false },
  },
  {
    id: 'general_plans',
    name: 'General Plans',
    category: 'cadastre',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('general_plans', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.8,
    opacity: 0.8,
    defaultVisible: false,
    visible: false,
    minZoom: 12,
    style: { color: '#f43f5e', fillOpacity: 0.08, lineWidth: 1, outlineColor: '#e11d48', icon: 'file-stack' },
    attribution: 'Surveyor-General / City of Cape Town',
    legend: { type: 'color', items: [{ label: 'General plan diagram', color: '#f43f5e' }] },
    description: 'Statutory general plan diagrams',
  },
  {
    id: 'wcgp-topo',
    name: 'Western Cape Topographic Map',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('wcgp-topo', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false, supportsEditing: false }),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    minZoom: 6,
    style: { color: '#10b981', icon: 'map' },
    attribution: 'Western Cape Government',
    legend: 'Topographic basemap',
  },
  {
    id: 'wcgp-admin-boundaries',
    aliases: ['wcgp_admin_boundaries'],
    name: 'Western Cape Administrative Boundaries',
    category: 'infrastructure',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('wcgp-admin-boundaries', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false, supportsEditing: false }),
    defaultOpacity: 1,
    opacity: 1,
    defaultVisible: false,
    visible: false,
    style: { color: '#64748b', icon: 'layers' },
    attribution: 'Western Cape Government',
    legend: { type: 'color', items: [{ label: 'Admin boundary', color: '#64748b' }] },
  },

  // ---- Zoning & Land Use (spec §3F) ----
  {
    id: 'zoning_dms',
    aliases: ['wcgp-zoning', 'wcgp-zoning-raster', 'wcgp_zoning', 'zoning'],
    name: 'Zoning (DMS)',
    category: 'zoning',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('zoning_dms', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.45,
    opacity: 0.45,
    defaultVisible: false,
    visible: false,
    minZoom: 13,
    maxZoom: 22,
    style: { color: '#3b82f6', fillOpacity: 0.45, lineWidth: 1, outlineColor: '#ffffff', icon: 'layers' },
    url: COCT_AGOL_LAYERS.zoning.url,
    attribution: 'City of Cape Town (DMS)',
    // The City's Zoning Viewer disclaimer states its data map is all rights
    // reserved and requires written permission for reproduction or
    // transmission. Zoning polygons are rendered as published (the fixed
    // palette below), but user-configured symbology that re-classifies them is
    // gated off until written permission is on file.
    rights: 'restricted',
    licenceDatasetId: 'DATA-020',
    license: 'City of Cape Town Zoning Viewer disclaimer — all rights reserved, written permission required',
    legend: {
      type: 'color',
      items: [
        { label: 'Single Residential (SR)', color: '#eab308' },
        { label: 'General Residential (GR)', color: '#f97316' },
        { label: 'General Business (GB)', color: '#0284c7' },
        { label: 'Mixed Use (MU)', color: '#8b5cf6' },
        { label: 'Industrial (IN/GI)', color: '#a855f7' },
        { label: 'Open Space (OS)', color: '#22c55e' },
        { label: 'Transport (TR)', color: '#64748b' },
      ],
    },
    description: 'Development Management Scheme base zoning — canonical zoning layer',
  },
  {
    id: 'zoning_overlay',
    aliases: ['zonation_overlay'],
    name: 'Zoning Overlays',
    category: 'zoning',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('zoning_overlay', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.4,
    opacity: 0.4,
    defaultVisible: false,
    visible: false,
    style: { color: '#0284c7', fillOpacity: 0.25, lineWidth: 1, outlineColor: '#0369a1' },
    attribution: 'City of Cape Town',
    legend: { type: 'color', items: [{ label: 'Overlay zone', color: '#0284c7' }] },
    description: 'Additional zoning overlay controls',
  },
  {
    id: 'cct-udz-boundary',
    aliases: ['udz', 'urban_development_zone', 'sars_13quad', 'udz_boundary'],
    name: 'CoCT Urban Development Zones (UDZ)',
    category: 'zoning',
    sourceType: 'geojson',
    geometryType: 'Polygon',
    capabilities: caps('cct-udz-boundary', 'Polygon', 'geojson', { supportsFiltering: true }),
    defaultOpacity: 0.65,
    opacity: 0.65,
    defaultVisible: false,
    visible: false,
    minZoom: 9,
    maxZoom: 22,
    style: { color: '#8b5cf6', fillOpacity: 0.18, lineWidth: 2, outlineColor: '#7c3aed', icon: 'shield' },
    url: '/api/layers/udz',
    attribution: 'City of Cape Town & National Treasury (SARS Section 13quad)',
    legend: {
      type: 'color',
      items: [
        { label: 'Inner City & Foreshore UDZ', color: '#7c3aed' },
        { label: 'Woodstock & Salt River UDZ', color: '#9333ea' },
        { label: 'Voortrekker Road Corridor UDZ', color: '#a855f7' }
      ],
      description: 'Promulgated SARS Section 13quad Urban Development Zones for accelerated depreciation'
    },
    description: 'Indicative CoCT Urban Development Zone areas for SARS Section 13quad accelerated depreciation modelling — approximate boundaries, verify against the gazetted demarcation before relying.',
    sourceId: 'cct-udz-boundary',
    licenceDatasetId: 'DATA-027',
    metadata: { statute: 'Income Tax Act Section 13quad', authority: 'SARS / CoCT' }
  },
  {
    id: 'buildable_envelope',
    aliases: ['buildable_footprint', 'setback_envelope'],
    name: 'Buildable Setback Envelope',
    category: 'zoning',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('buildable_envelope', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: { color: '#06b6d4', fillOpacity: 0.15, lineWidth: 2, outlineColor: '#0891b2' },
    description: 'Permissible building footprint envelope after statutory street and common boundary setbacks (DMS 2015)',
    attribution: 'CapeWise DMS 2015 Engine',
    legend: { type: 'color', items: [{ label: 'Buildable Footprint', color: '#06b6d4' }] },
  },
  {
    id: 'land_use_overlay',
    name: 'Land Use Overlay',
    category: 'landuse',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('land_use_overlay', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: { color: '#10b981', fillOpacity: 0.25, lineWidth: 1, outlineColor: '#059669' },
    attribution: 'City of Cape Town',
    legend: { type: 'color', items: [{ label: 'Land use overlay', color: '#10b981' }] },
    description: 'Primary land use scheme',
  },
  // Spec §3F explicit land-use tiers — each as filterable vector overlay
  {
    id: 'single_residential',
    aliases: ['sr1', 'single_residential_1', 'sr'],
    name: 'Single Residential',
    category: 'landuse',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('single_residential', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: { color: '#eab308', fillOpacity: 0.35, lineWidth: 1, outlineColor: '#ca8a04', icon: 'home' },
    attribution: 'City of Cape Town — DMS SR zones',
    legend: { type: 'color', items: [{ label: 'Single Residential (SR1/SR2)', color: '#eab308' }] },
    description: 'Single Residential land-use tier',
  },
  {
    id: 'general_business',
    aliases: ['gb', 'gb1', 'gb2', 'gb3', 'gb4', 'gb5', 'gb6', 'gb7'],
    name: 'General Business',
    category: 'landuse',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('general_business', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: { color: '#0284c7', fillOpacity: 0.35, lineWidth: 1, outlineColor: '#0369a1', icon: 'building-2' },
    attribution: 'City of Cape Town — DMS GB zones',
    legend: { type: 'color', items: [{ label: 'General Business (GB1–GB7)', color: '#0284c7' }] },
    description: 'General Business land-use tier',
  },
  {
    id: 'mixed_land_use',
    aliases: ['mu', 'mu1', 'mu2', 'mu3', 'mixed_use'],
    name: 'Mixed Land Use',
    category: 'landuse',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('mixed_land_use', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: { color: '#8b5cf6', fillOpacity: 0.35, lineWidth: 1, outlineColor: '#7c3aed', icon: 'layers' },
    attribution: 'City of Cape Town — DMS MU zones',
    legend: { type: 'color', items: [{ label: 'Mixed Use (MU1–MU3)', color: '#8b5cf6' }] },
    description: 'Mixed land-use tier',
  },
  {
    id: 'private_business_property',
    aliases: ['private_business', 'business_property', 'co', 'ed'],
    name: 'Private Business / Property',
    category: 'landuse',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('private_business_property', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: { color: '#ef4444', fillOpacity: 0.3, lineWidth: 1, outlineColor: '#dc2626', icon: 'briefcase' },
    attribution: 'City of Cape Town — Commercial/Business zones',
    legend: { type: 'color', items: [{ label: 'Private Business (CO/ED)', color: '#ef4444' }] },
    description: 'Private business/property tier',
  },
  {
    id: 'public_open_space',
    aliases: ['pos', 'os', 'os1', 'os2', 'os3', 'public_open_spaces'],
    name: 'Public Open Space',
    category: 'landuse',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('public_open_space', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: { color: '#22c55e', fillOpacity: 0.3, lineWidth: 1, outlineColor: '#16a34a', icon: 'leaf' },
    attribution: 'City of Cape Town — Open Space zones',
    legend: { type: 'color', items: [{ label: 'Public Open Space (POS/OS)', color: '#22c55e' }] },
    description: 'Public open space tier',
  },
  {
    id: 'municipal_utility_reserves',
    aliases: ['utility_reserves', 'ut', 'ur', 'municipal_reserves'],
    name: 'Municipal Utility Reserves',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('municipal_utility_reserves', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.3,
    opacity: 0.3,
    defaultVisible: false,
    visible: false,
    style: { color: '#9ca3af', fillOpacity: 0.25, lineWidth: 1, outlineColor: '#6b7280', icon: 'zap' },
    attribution: 'City of Cape Town — Utility/Reserve overlays',
    legend: { type: 'color', items: [{ label: 'Utility Reserve (UT/UR)', color: '#9ca3af' }] },
    description: 'Municipal utility reserves',
  },
  {
    id: 'heritage_protection',
    aliases: ['hpoz', 'heritage_protection_overlay', 'coct_hpoz'],
    name: 'Heritage Protection Overlay (HPOZ)',
    category: 'landuse',
    sourceType: 'geojson',
    geometryType: 'Polygon',
    capabilities: caps('heritage_protection', 'Polygon', 'geojson', { supportsEditing: false, supportsFiltering: true }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: { color: '#ca8a04', fillOpacity: 0.25, lineWidth: 1.5, outlineColor: '#a16207', icon: 'landmark' },
    url: COCT_ODP_LAYERS.heritage.url,
    data: COCT_HERITAGE_BOUNDARIES,
    licenceDatasetId: 'DATA-022',
    attribution: 'City of Cape Town (NHRA Act 25 of 1999)',
    legend: {
      type: 'color',
      items: [
        { label: 'Grade 1 (National Heritage Site)', color: '#b45309' },
        { label: 'Grade 2 (Provincial Heritage Site)', color: '#ca8a04' },
        { label: 'Grade 3A / 3B (Local HPOZ)', color: '#eab308' },
      ],
      description: 'Promulgated City of Cape Town Heritage Protection Overlay Zones'
    },
    description: 'Promulgated City of Cape Town Heritage Protection Overlay Zones (HPOZ) under NHRA §34 and CoCT Municipal Planning By-Law',
    sourceId: 'coct-heritage-boundaries',
    metadata: {
      statute: 'National Heritage Resources Act (Act 25 of 1999) & CoCT MPBL',
      authority: 'Heritage Western Cape / City of Cape Town',
      featureCollection: COCT_HERITAGE_BOUNDARIES,
    },
  },
  {
    id: 'sdf',
    name: 'Spatial Development Framework (SDF)',
    category: 'zoning',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('sdf', 'Polygon', 'vector', { supportsEditing: false, supportsFiltering: false }),
    defaultOpacity: 0.25,
    opacity: 0.25,
    defaultVisible: false,
    visible: false,
    style: { color: '#f59e0b', fillOpacity: 0.2, lineWidth: 1, outlineColor: '#d97706' },
    attribution: 'City of Cape Town — MSDF',
    legend: { type: 'color', items: [{ label: 'SDF district', color: '#f59e0b' }] },
  },
  {
    id: 'infrastructure_overlay',
    name: 'Infrastructure Grid',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('infrastructure_overlay', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.3,
    opacity: 0.3,
    defaultVisible: false,
    visible: false,
    style: { color: '#a855f7', fillOpacity: 0.2, lineWidth: 1, outlineColor: '#9333ea' },
    attribution: 'City of Cape Town',
    legend: { type: 'color', items: [{ label: 'Infrastructure grid', color: '#a855f7' }] },
  },

  // ---- Infrastructure / Community points (VECTOR_LAYERS + LayerPanel) ----
  {
    id: 'schools',
    name: 'Schools',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('schools', 'Point', 'vector'),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    style: { color: '#3b82f6', icon: 'book-open' },
    url: COCT_ODP_LAYERS.schools.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town',
    legend: { type: 'icon', items: [{ label: 'School', color: '#3b82f6', icon: 'book-open' }] },
  },
  {
    id: 'address_points',
    aliases: ['street_address_numbers', 'odp_address_numbers', 'cct_address_numbers'],
    name: 'Street Address Numbers (ODP)',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('address_points', 'Point', 'vector', { supportsFiltering: true }),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    minZoom: 11,
    maxZoom: 22,
    style: { color: '#0e98d9', icon: 'map-pin' },
    url: COCT_ODP_LAYERS.addressPoints.url,
    // DATA-023: City of Cape Town Open Data Portal (ODP_SPLIT_6/1), city-owned,
    // permitted-with-attribution, reviewRequired: false (verified 2026-11-28).
    rights: 'approved',
    licenceDatasetId: 'DATA-023',
    license: 'City of Cape Town Open Data Terms of Use (capetown.gov.za/General/Terms-of-use-open-data) — city-owned open data permitted with attribution (DATA-023, reviewRequired: false)',
    attribution: 'City of Cape Town — Open Data Portal (live)',
    legend: { type: 'color', items: [{ label: 'Address point', color: '#0e98d9' }] },
    description: 'CCT ODP Street Address Numbers (866,457 points, ODP_SPLIT_6/layer 1). Server-side spatial query + client-side clustering (60px radius, breakout at zoom 14).',
    sourceId: 'cct-odp-street-address-numbers',
    metadata: { epsg: '4326', recordCountEstimate: '866,457', clustering: { radius: 60, maxZoom: 14 } },
  },
  {
    id: 'health_care',
    aliases: ['healthcare', 'clinics', 'hospitals'],
    name: 'Health Care Facilities',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('health_care', 'Point', 'vector'),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    style: { color: '#ef4444', icon: 'activity' },
    url: COCT_ODP_LAYERS.health.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town',
    legend: { type: 'icon', items: [{ label: 'Clinic / Hospital', color: '#ef4444', icon: 'activity' }] },
  },
  {
    id: 'libraries',
    name: 'Libraries',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('libraries', 'Point', 'vector'),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    style: { color: '#8b5cf6', icon: 'library' },
    url: COCT_ODP_LAYERS.libraries.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town',
    legend: { type: 'icon', items: [{ label: 'Library', color: '#8b5cf6', icon: 'library' }] },
  },
  {
    id: 'parks',
    aliases: ['public_parks', 'green_spaces', 'recreation'],
    name: 'Parks & Recreation',
    category: 'environment',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('parks', 'Polygon', 'vector'),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    style: { color: '#10b981', fillOpacity: 0.2, outlineColor: '#059669', lineWidth: 1.5, icon: 'leaf' },
    url: COCT_ODP_LAYERS.parks.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town',
    legend: { type: 'color', items: [{ label: 'Park', color: '#10b981' }] },
  },
  {
    id: 'sports_grounds',
    aliases: ['sports', 'recreation_grounds'],
    name: 'Sports Grounds',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('sports_grounds', 'Point', 'vector'),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    style: { color: '#3b82f6', icon: 'droplets' },
    url: COCT_ODP_LAYERS.sportsGrounds.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town',
    legend: { type: 'icon', items: [{ label: 'Sports ground', color: '#3b82f6', icon: 'droplets' }] },
  },
  {
    id: 'electricity_substations',
    aliases: ['electricity_generation', 'substations', 'power_lines'],
    name: 'Electricity Generation & Distribution Districts',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('electricity_substations', 'Polygon', 'vector'),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    style: { color: '#fbbf24', fillOpacity: 0.18, outlineColor: '#d97706', lineWidth: 1.5, icon: 'zap' },
    url: COCT_ODP_LAYERS.electricitySubstations.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town',
    legend: { type: 'color', items: [{ label: 'Electricity Generation & Distribution District', color: '#fbbf24' }] },
  },
  {
    id: 'informal_trading',
    name: 'Informal Trading',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('informal_trading', 'Polygon', 'vector'),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    style: { color: '#f59e0b', fillOpacity: 0.2, outlineColor: '#d97706', lineWidth: 1.5, icon: 'message-square' },
    url: COCT_ODP_LAYERS.informalTrading.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town',
    legend: { type: 'color', items: [{ label: 'Trading area', color: '#f59e0b' }] },
  },
  {
    id: 'taxi_routes',
    aliases: ['transit_corridors'],
    name: 'Taxi Routes',
    category: 'transport',
    sourceType: 'vector',
    geometryType: 'LineString',
    capabilities: caps('taxi_routes', 'LineString', 'vector'),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    style: { color: '#f97316', lineWidth: 2, icon: 'train' },
    url: COCT_ODP_LAYERS.taxiRoutes.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town',
    legend: { type: 'color', items: [{ label: 'Taxi route', color: '#f97316' }] },
  },
  {
    id: 'train_stations',
    aliases: ['rail_stations'],
    name: 'Train Stations',
    category: 'transport',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('train_stations', 'Point', 'vector'),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    style: { color: '#f97316', icon: 'train' },
    url: COCT_ODP_LAYERS.trainStations.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town',
    legend: { type: 'icon', items: [{ label: 'Train station', color: '#f97316', icon: 'train' }] },
  },
  {
    id: 'myciti_routes',
    aliases: ['myciti', 'bus_routes'],
    name: 'MyCiTi Routes',
    category: 'transport',
    sourceType: 'vector',
    geometryType: 'LineString',
    capabilities: caps('myciti_routes', 'LineString', 'vector'),
    defaultOpacity: 0.8,
    opacity: 0.8,
    defaultVisible: false,
    visible: false,
    style: { color: '#0e98d9', lineWidth: 2, icon: 'bus' },
    attribution: 'City of Cape Town — MyCiTi',
    legend: { type: 'color', items: [{ label: 'MyCiTi route', color: '#0e98d9' }] },
  },

  // ---- Phase-2 ODP amenity overlays (2026-09-04; all EPSG:4326, outSR=4326,
  // proxied via /api/proxy; supplements only - erf_boundaries and zoning_dms
  // stay canonical; styles avoid erf rose #f43f5e) ----
  {
    id: 'split_zoning',
    aliases: ['odp_split_zoning', 'split_zoning_fragments'],
    name: 'Split Zoning Fragments (ODP)',
    category: 'zoning',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('split_zoning', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.4,
    opacity: 0.4,
    defaultVisible: false,
    visible: false,
    minZoom: 10,
    style: { color: '#8b5cf6', fillOpacity: 0.35, lineWidth: 1, outlineColor: '#7c3aed', icon: 'layers' },
    url: COCT_ODP_LAYERS.splitZoning.url,
    attribution: 'City of Cape Town — Open Data Portal (live)',
    legend: { type: 'color', items: [{ label: 'Split zoning fragment', color: '#8b5cf6' }] },
    description: 'Zoning supplement (INT_ZONE_CODE/DESC + SL_ZNG_SPLT_KEY, 21k polygons, bbox-paged); does not replace zoning_dms',
    sourceId: 'odp_split_zoning',
    metadata: { epsg: '4326', maxRecordCount: 4000, paging: 'bbox' },
    rights: 'approved',
    licenceDatasetId: 'DATA-020',
    license: 'City of Cape Town Open Data Portal publisher terms (service copyrightText: Corporate GIS, City of Cape Town); Open Data Terms of Use retrieved 2026-11-29 — no per-layer restriction in either retrieved instrument; the separate Zoning Viewer written-permission question is with the CoCT Development Management Dept (enquiry drafted 2026-11-30)',
  },
  {
    id: 'odp_libraries',
    aliases: ['odp-libraries'],
    name: 'Libraries (ODP Live)',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('odp_libraries', 'Point', 'vector'),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    minZoom: 11,
    style: { color: '#3b82f6', icon: 'library' },
    url: COCT_ODP_LAYERS.libraries.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town — Open Data Portal (live)',
    legend: { type: 'icon', items: [{ label: 'Library (live)', color: '#3b82f6', icon: 'library' }] },
    description: 'Live library points (NAME/CTGY, n=102, single fetch)',
    sourceId: 'odp_libraries',
    metadata: { epsg: '4326' },
  },
  {
    id: 'odp_health',
    aliases: ['odp-health', 'odp_health_care'],
    name: 'Health Care Facilities (ODP Live)',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('odp_health', 'Point', 'vector'),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    minZoom: 11,
    style: { color: '#0e98d9', icon: 'activity' },
    url: COCT_ODP_LAYERS.health.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town — Open Data Portal (live)',
    legend: { type: 'icon', items: [{ label: 'Clinic / Hospital (live)', color: '#0e98d9', icon: 'activity' }] },
    description: 'Live health facility points (NAME/TYPE/ADR, n=159, single fetch)',
    sourceId: 'odp_health',
    metadata: { epsg: '4326' },
  },
  {
    id: 'odp_myciti_stops',
    aliases: ['odp-myciti-stops', 'myciti_stops_live'],
    name: 'MyCiTi Stops (ODP Live)',
    category: 'transport',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('odp_myciti_stops', 'Point', 'vector'),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    minZoom: 11,
    style: { color: '#0e98d9', icon: 'bus' },
    url: COCT_ODP_LAYERS.mycitiStops.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town — Open Data Portal (live)',
    legend: { type: 'icon', items: [{ label: 'MyCiTi stop (live)', color: '#0e98d9', icon: 'bus' }] },
    description: 'Live MyCiTi stop points (STOP_NAME/TYPE/STS, single fetch)',
    sourceId: 'odp_myciti_stops',
    metadata: { epsg: '4326' },
  },
  {
    id: 'odp_parks',
    aliases: ['odp-parks', 'parks_live'],
    name: 'Parks (ODP Live)',
    category: 'environment',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('odp_parks', 'Polygon', 'vector', { supportsEditing: false }),
    defaultOpacity: 0.4,
    opacity: 0.4,
    defaultVisible: false,
    visible: false,
    minZoom: 10,
    style: { color: '#22c55e', fillOpacity: 0.3, lineWidth: 1, outlineColor: '#16a34a', icon: 'leaf' },
    url: COCT_ODP_LAYERS.parks.url,
    licenceDatasetId: 'DATA-025',
    attribution: 'City of Cape Town — Open Data Portal (live)',
    legend: { type: 'color', items: [{ label: 'Park (live)', color: '#22c55e' }] },
    description: 'Live park polygons (PARK_NAME/LU_PARK_TYPE, 5.8k, bbox + paged)',
    sourceId: 'odp_parks',
    metadata: { epsg: '4326', paging: 'bbox' },
  },

  // ---- Environment / Risk / Transport — raster & analytical ----
  {
    id: 'ee_ndvi',
    aliases: ['vegetation_index', 'ndvi'],
    name: 'Vegetation Index (NDVI)',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('ee_ndvi', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.24,
    opacity: 0.24,
    defaultVisible: false,
    visible: false,
    style: { color: '#10b981', fillOpacity: 0.24, icon: 'leaf' },
    attribution: 'Sentinel-2 / Google Earth Engine',
    legend: { type: 'gradient', items: [{ label: 'Low vegetation', color: '#fef3c7' }, { label: 'High vegetation', color: '#15803d' }], description: 'NDVI 0 → 1' },
  },
  {
    id: 'ee_landcover',
    name: 'Land Cover (EE)',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('ee_landcover', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.5,
    opacity: 0.5,
    defaultVisible: false,
    visible: false,
    style: { color: '#84cc16', icon: 'layers' },
    attribution: 'Google Earth Engine',
    legend: { type: 'color', items: [{ label: 'Land cover class', color: '#84cc16' }] },
  },
  {
    id: 'ee_flood_indicator',
    aliases: ['flood_indicator', 'ee_flood'],
    name: 'Flood Indicator (EE)',
    category: 'risk',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('ee_flood_indicator', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.45,
    opacity: 0.45,
    defaultVisible: false,
    visible: false,
    style: { color: '#0ea5e9', fillOpacity: 0.3 },
    attribution: 'Google Earth Engine',
    legend: { type: 'color', items: [{ label: 'Flood-prone', color: '#0ea5e9' }] },
  },
  {
    id: 'ee_lst',
    name: 'Land Surface Temperature (LST)',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('ee_lst', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.5,
    opacity: 0.5,
    defaultVisible: false,
    visible: false,
    style: { color: '#f97316' },
    attribution: 'Google Earth Engine',
    legend: { type: 'gradient', items: [{ label: 'Cool', color: '#38bdf8' }, { label: 'Hot', color: '#ef4444' }] },
  },
  {
    id: 'ee_elevation',
    name: 'Elevation (EE)',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('ee_elevation', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.5,
    opacity: 0.5,
    defaultVisible: false,
    visible: false,
    style: { color: '#78716c' },
    attribution: 'Google Earth Engine',
    legend: { type: 'gradient', items: [{ label: 'Low', color: '#a7f3d0' }, { label: 'High', color: '#78350f' }] },
  },
  {
    id: 'ee_slope',
    name: 'Slope (EE)',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('ee_slope', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.5,
    opacity: 0.5,
    defaultVisible: false,
    visible: false,
    style: { color: '#a16207' },
    attribution: 'Google Earth Engine',
    legend: { type: 'gradient', items: [{ label: 'Flat', color: '#fef3c7' }, { label: 'Steep', color: '#78350f' }] },
  },
  {
    id: 'ee_water',
    name: 'Surface Water (EE)',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('ee_water', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.5,
    opacity: 0.5,
    defaultVisible: false,
    visible: false,
    style: { color: '#0e98d9' },
    attribution: 'Google Earth Engine',
    legend: { type: 'color', items: [{ label: 'Water', color: '#0e98d9' }] },
  },
  {
    id: 'google-traffic',
    aliases: ['google_traffic', 'traffic'],
    name: 'Google Live Traffic',
    category: 'transport',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('google-traffic', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    style: { color: '#ef4444', icon: 'car' },
    tileUrl: resolveApiUrl('/api/tiles/traffic/{z}/{x}/{y}'),
    licenceDatasetId: 'DATA-029',
    attribution: '© Google Traffic',
    legend: { type: 'gradient', items: [{ label: 'Free flow', color: '#22c55e' }, { label: 'Congested', color: '#ef4444' }] },
  },
  {
    id: 'flood-risk',
    aliases: ['flood_zones', 'flood-risk-zones', 'flood_hazard'],
    name: 'Composite Flood Hazard Areas',
    category: 'risk',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('flood-risk', 'Polygon', 'vector', { supportsFiltering: true, supportsOffline: false }),
    defaultOpacity: 0.3,
    opacity: 0.3,
    defaultVisible: false,
    visible: false,
    style: { color: '#0ea5e9', fillOpacity: 0.3, lineWidth: 1, outlineColor: '#0369a1' },
    attribution: 'City of Cape Town / WCG',
    legend: { type: 'color', items: [{ label: 'Flood hazard', color: '#0ea5e9' }] },
    description: 'Indicative flood hazard / precautionary zones',
  },
  {
    id: 'environmental_hazards',
    aliases: ['floodlines', 'coastal_setback', 'stormwater_flood_risk'],
    name: 'Environmental Hazard & Setback Screener',
    category: 'risk',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('environmental_hazards', 'Polygon', 'vector', { supportsEditing: false, supportsFiltering: true }),
    defaultOpacity: 0.4,
    opacity: 0.4,
    defaultVisible: false,
    visible: false,
    minZoom: 10,
    maxZoom: 22,
    style: { color: '#0284c7', fillOpacity: 0.3, lineWidth: 1.5, outlineColor: '#0369a1', icon: 'waves' },
    url: COCT_AGOL_LAYERS.floodLinesAndRiskAreas.url,
    tileUrl: resolveApiUrl('/api/tiles/environmental_hazards/{z}/{x}/{y}.pbf'),
    licenceDatasetId: 'DATA-026',
    attribution: 'City of Cape Town (Catchment & Coastal Management) & DWS',
    legend: {
      type: 'color',
      items: [
        { label: '1:50 / 1:100 Yr Floodline', color: '#0284c7' },
        { label: '25-Yr Coastal Setback Line', color: '#dc2626' },
        { label: '100-Yr Coastal Risk Line', color: '#ea580c' },
        { label: '100m High-Water Mark Buffer', color: '#f59e0b' },
      ],
      description: 'Promulgated City of Cape Town Floodlines & Coastal Management Setbacks',
    },
    description: 'Promulgated 1:50/1:100 year floodlines and coastal setback risk lines under NWA Section 144 and CoCT Coastal Management By-Law',
    sourceId: 'coct-environmental-hazards',
    metadata: {
      statute: 'National Water Act 36 of 1998 Section 144 & NEM:ICMA Act 24 of 2008 Section 15',
      authority: 'City of Cape Town / WCG / DWS',
    },
  },
  {
    id: 'sentinel2_ndvi',
    aliases: ['sentinel-ndvi', 'vegetation_health', 'stac_ndvi'],
    name: 'Sentinel-2 Satellite NDVI Vegetation',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Polygon',
    capabilities: caps('sentinel2_ndvi', 'Polygon', 'raster', { supportsEditing: false, supportsFiltering: true }),
    defaultOpacity: 0.6,
    opacity: 0.6,
    defaultVisible: false,
    visible: false,
    minZoom: 9,
    maxZoom: 18,
    style: { color: '#16a34a', fillOpacity: 0.5, lineWidth: 1, outlineColor: '#15803d', icon: 'trees' },
    tileUrl: resolveApiUrl('/api/raster/stac/tiles/{z}/{x}/{y}?expression=(B08-B04)/(B08%2BB04)'),
    licenceDatasetId: 'DATA-030',
    attribution: 'ESA Copernicus Sentinel-2 / Microsoft Planetary Computer',
    legend: {
      type: 'color',
      items: [
        { label: 'Dense Canopy (NDVI > 0.6)', color: '#15803d' },
        { label: 'Moderate Greenery (0.3 - 0.6)', color: '#84cc16' },
        { label: 'Sparse / Fynbos (0.1 - 0.3)', color: '#eab308' },
        { label: 'Built Surface / Bare Ground', color: '#a8a29e' },
      ],
      description: 'Dynamic Normalized Difference Vegetation Index derived from Sentinel-2 L2A NIR and Red bands',
    },
    description: 'Dynamic Sentinel-2 10m resolution NDVI raster showing vegetation density, canopy health, and urban greening',
    sourceId: 'sentinel2-l2a-stac',
    metadata: {
      provider: 'Microsoft Planetary Computer / Copernicus',
      resolution: '10m ground sampling distance',
    },
  },
  {
    id: 'compliance-risk',
    aliases: ['zoning_compliance', 'compliance'],
    name: 'Zoning & Planning Overlays',
    category: 'risk',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('compliance-risk', 'Polygon', 'vector', { supportsFiltering: true, supportsOffline: false }),
    defaultOpacity: 0.2,
    opacity: 0.2,
    defaultVisible: false,
    visible: false,
    style: { color: '#f43f5e', fillOpacity: 0.2, lineWidth: 1 },
    attribution: 'City of Cape Town',
    legend: { type: 'color', items: [{ label: 'Non-compliance risk', color: '#f43f5e' }] },
  },
  {
    id: 'crime_heatmap',
    name: 'Crime Risk Heatmap',
    category: 'risk',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('crime_heatmap', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.5,
    opacity: 0.5,
    defaultVisible: false,
    visible: false,
    style: { color: '#ef4444' },
    attribution: 'SAPS / CoCT',
    legend: { type: 'gradient', items: [{ label: 'Low risk', color: '#fef3c7' }, { label: 'High risk', color: '#dc2626' }] },
  },
  {
    id: 'contours',
    name: 'Topographic Contours',
    category: 'environment',
    sourceType: 'vector',
    geometryType: 'LineString',
    capabilities: caps('contours', 'LineString', 'vector', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.6,
    opacity: 0.6,
    defaultVisible: false,
    visible: false,
    minZoom: CANONICAL_CONTOURS_VECTOR?.minzoom ?? 10,
    maxZoom: CANONICAL_CONTOURS_VECTOR?.maxzoom ?? 20,
    style: { color: '#57534e', lineWidth: 1 },
    attribution: 'Chief Directorate: Surveys and Mapping',
    legend: { type: 'color', items: [{ label: 'Contour', color: '#57534e' }] },
    metadata: {
      sourceLayer: CANONICAL_CONTOURS_VECTOR?.sourceLayer ?? 'contours',
      available: CANONICAL_CONTOURS_VECTOR?.available ?? false,
      unavailableReason: CANONICAL_CONTOURS_VECTOR?.unavailableReason,
      isRenderable: CANONICAL_CONTOURS_VECTOR?.available ?? false,
    },
  },
  // ---- Supplemental / tenant ----
  {
    id: 'imported_geojson',
    aliases: ['custom_geojson', 'tenant_geojson'],
    name: 'Imported GeoJSON',
    category: 'infrastructure',
    sourceType: 'geojson',
    geometryType: 'Unknown',
    capabilities: caps('imported_geojson', 'Unknown', 'geojson', { supportsFiltering: true, supportsOffline: true, supportsEditing: true }),
    defaultOpacity: 0.8,
    opacity: 0.8,
    defaultVisible: false,
    visible: false,
    style: { color: '#0e98d9', icon: 'file-stack' },
    attribution: 'Tenant import',
    legend: { type: 'color', items: [{ label: 'Imported feature', color: '#0e98d9' }] },
    description: 'Tenant-scoped GeoJSON import',
  },
  {
    id: 'shared_annotations',
    name: 'Shared Annotation Layers',
    category: 'infrastructure',
    sourceType: 'geojson',
    geometryType: 'Unknown',
    capabilities: caps('shared_annotations', 'Unknown', 'geojson', { supportsFiltering: true }),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    style: { color: '#0e98d9', icon: 'layers' },
    attribution: 'CapeWise tenant',
    legend: { type: 'color', items: [{ label: 'Annotation', color: '#0e98d9' }] },
  },
  {
    id: 'user_drawings',
    name: 'My Drawings',
    category: 'infrastructure',
    sourceType: 'geojson',
    geometryType: 'Unknown',
    capabilities: caps('user_drawings', 'Unknown', 'geojson', { supportsFiltering: true, supportsEditing: true }),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    style: { color: '#a855f7', icon: 'map' },
    attribution: 'User drawings',
    legend: { type: 'icon', items: [{ label: 'Drawing', color: '#a855f7', icon: 'map' }] },
  },
  {
    id: 'planning_isochrones',
    aliases: ['15_minute_isochrones', 'walkability_isochrones'],
    name: '15-Minute City Isochrones',
    category: 'transport',
    sourceType: 'geojson',
    geometryType: 'Polygon',
    capabilities: caps('planning_isochrones', 'Polygon', 'geojson', { supportsFiltering: true }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: { color: '#10b981', icon: 'clock' },
    attribution: 'CapeWise Urban Planning / CoCT',
    legend: {
      type: 'color',
      items: [
        { label: '5 Min Walk (375m)', color: '#10b981' },
        { label: '10 Min Walk (750m)', color: '#0e98d9' },
        { label: '15 Min Walk (1.1km)', color: '#6366f1' },
      ],
      description: 'Travel shed accessibility isochrone rings around selected parcel'
    },
    description: 'Walkability travel sheds (5, 10, 15 min) for 15-minute city accessibility',
  },
  {
    id: 'planning_floodlines',
    aliases: ['flood_zones', 'catchment_floodlines'],
    name: 'Catchment Floodlines (1:100yr)',
    category: 'risk',
    sourceType: 'geojson',
    geometryType: 'Polygon',
    capabilities: caps('planning_floodlines', 'Polygon', 'geojson', { supportsFiltering: true }),
    defaultOpacity: 0.4,
    opacity: 0.4,
    defaultVisible: false,
    visible: false,
    style: { color: '#06b6d4', icon: 'waves' },
    attribution: 'CoCT Catchment Stormwater / CapeWise',
    legend: {
      type: 'color',
      items: [
        { label: '1:100yr Catchment Floodline', color: '#06b6d4' },
        { label: 'Wetland Buffer / Estuary Choke', color: '#38bdf8' },
      ],
      description: 'Keysers River, Diep River & Zandvlei 1:100 year floodlines'
    },
    description: 'Statutory 1:100-year flood lines and stormwater attenuation wetland buffer corridors',
  },
  {
    id: 'aviation_ols_surfaces',
    aliases: ['sacaa_ols', 'obstacle_limitation_surfaces', 'aviation_ols'],
    name: 'SACAA Part 139 OLS Surfaces',
    category: 'risk',
    sourceType: 'geojson',
    geometryType: 'Polygon',
    capabilities: caps('aviation_ols_surfaces', 'Polygon', 'geojson', {
      supportsEditing: false,
      supportsFiltering: true,
    }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    style: {
      color: '#ea580c',
      fillOpacity: 0.25,
      lineWidth: 1.5,
      outlineColor: '#9a3412',
      icon: 'plane',
    },
    data: AVIATION_OLS_SURFACES_GEOJSON,
    attribution: `SACAA Part 139 / ICAO Annex 14 (${CAPE_TOWN_AVIATION_CATALOG_VERSION})`,
    legend: {
      type: 'color',
      items: [
        { label: 'Approach Surface (FACT/FAYP/FAWN/FASH)', color: '#dc2626' },
        { label: 'Inner Horizontal Surface (+45m)', color: '#ea580c' },
        { label: 'Conical Surface (5% Slope)', color: '#f59e0b' },
        { label: 'Registered Helipad Obstacle Cone', color: '#7c3aed' },
      ],
      description:
        'Modeled SACAA Part 139 / ICAO Annex 14 Obstacle Limitation Surfaces and registered helipad cones (advisory pre-screening only)',
    },
    description:
      'Deterministic Cape Town SACAA Part 139 aerodrome OLS surfaces (FACT, FAYP, FAWN, FASH) and registered hospital/commercial helipad obstacle cones',
    sourceId: 'aviation-ols-surfaces-src',
    metadata: {
      statute: 'Civil Aviation Act 13 of 2009; SACAR Part 139 & ICAO Annex 14',
      authority: 'South African Civil Aviation Authority (SACAA) / ATNS',
      catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
      featureCollection: AVIATION_OLS_SURFACES_GEOJSON,
    },
  },
  {
    id: 'rpas_restriction_zones',
    aliases: ['rpas_zones', 'drone_restrictions', 'sacaa_rpas'],
    name: 'SACAA Part 101 RPAS Zones',
    category: 'risk',
    sourceType: 'geojson',
    geometryType: 'Polygon',
    capabilities: caps('rpas_restriction_zones', 'Polygon', 'geojson', {
      supportsEditing: false,
      supportsFiltering: true,
    }),
    defaultOpacity: 0.3,
    opacity: 0.3,
    defaultVisible: false,
    visible: false,
    style: {
      color: '#dc2626',
      fillOpacity: 0.2,
      lineWidth: 1.5,
      outlineColor: '#991b1b',
      icon: 'radar',
    },
    data: RPAS_RESTRICTION_ZONES_GEOJSON,
    attribution: `SACAA Part 101 RPAS (${CAPE_TOWN_AVIATION_CATALOG_VERSION})`,
    legend: {
      type: 'color',
      items: [
        { label: '10 km Aerodrome Exclusion Buffer', color: '#dc2626' },
        { label: 'Registered Helipad RPAS Buffer', color: '#d97706' },
        { label: 'National Park / Key Point No-Drone Zone', color: '#9333ea' },
      ],
      description:
        'Modeled SACAA Part 101 RPAS flight restriction zones and 10 km aerodrome exclusion buffers (advisory pre-screening only)',
    },
    description:
      'Deterministic SACAA Part 101 RPAS 10 km aerodrome exclusion buffers, registered helipad buffers, and restricted no-drone zones in Cape Town',
    sourceId: 'rpas-restriction-zones-src',
    metadata: {
      statute: 'Civil Aviation Act 13 of 2009; SACAR Part 101',
      authority: 'South African Civil Aviation Authority (SACAA) / ATNS',
      catalogVersion: CAPE_TOWN_AVIATION_CATALOG_VERSION,
      featureCollection: RPAS_RESTRICTION_ZONES_GEOJSON,
    },
  },
  {
    id: 'planning_hotspots',
    aliases: ['c3_hotspots', 'service_hotspots'],
    name: 'C3 Service Request Hotspots',
    category: 'infrastructure',
    sourceType: 'geojson',
    geometryType: 'Point',
    capabilities: caps('planning_hotspots', 'Point', 'geojson', { supportsFiltering: true }),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    style: { color: '#f43f5e', icon: 'activity' },
    attribution: 'City of Cape Town C3 / CapeWise',
    legend: {
      type: 'color',
      items: [
        { label: 'Emergency Priority', color: '#f43f5e' },
        { label: 'Urgent Attention', color: '#f97316' },
        { label: 'Elevated Recurrence', color: '#f59e0b' },
        { label: 'Standard Maintenance', color: '#3b82f6' },
      ],
      description: 'POPIA-anonymised municipal maintenance complaint clusters'
    },
    description: 'Anonymised C3 municipal maintenance complaints and chronic recurrence clusters',
  },
  {
    id: 'building_heights',
    name: '3D Building Heights',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('building_heights', 'Polygon', 'vector', { supportsFiltering: false }),
    defaultOpacity: 0.7,
    opacity: 0.7,
    defaultVisible: false,
    visible: false,
    style: { color: '#06b6d4', fillOpacity: 0.5, lineWidth: 1 },
    attribution: 'City of Cape Town',
    legend: { type: 'color', items: [{ label: 'Building extrusion', color: '#06b6d4' }] },
  },
  {
    id: 'drone_ortho',
    name: 'Drone Orthophoto Mosaic',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('drone_ortho', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    style: { color: '#14b8a6' },
    attribution: 'CapeWise / Tenant',
    legend: 'Orthophoto',
  },
  {
    id: 'osm_geofabrik_sa',
    name: 'OSM Base (South Africa)',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Unknown',
    capabilities: caps('osm_geofabrik_sa', 'Unknown', 'vector', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.7,
    opacity: 0.7,
    defaultVisible: false,
    visible: false,
    style: { color: '#22c55e' },
    attribution: '© OpenStreetMap contributors / Geofabrik',
    legend: 'OSM features',
  },
  {
    id: 'sa_deeds',
    aliases: ['deeds-registration', 'sa-deeds', 'deeds'],
    name: 'SA Deeds Registration',
    category: 'cadastre',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('sa_deeds', 'Polygon', 'vector', { supportsFiltering: true, supportsOffline: true }),
    defaultOpacity: 0.6,
    opacity: 0.6,
    defaultVisible: false,
    visible: false,
    style: { color: '#78350f', fillOpacity: 0.15, lineWidth: 1 },
    attribution: 'Department of Agriculture, Land Reform and Rural Development',
    legend: { type: 'color', items: [{ label: 'Deeds parcel', color: '#78350f' }] },
  },
  {
    id: 'development_applications',
    name: 'Development Applications Pipeline',
    category: 'risk',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('development_applications', 'Point', 'vector'),
    defaultOpacity: 0.85,
    opacity: 0.85,
    defaultVisible: false,
    visible: false,
    style: { color: '#f59e0b', icon: 'file-stack' },
    attribution: 'City of Cape Town — Planning',
    legend: { type: 'icon', items: [{ label: 'Application', color: '#f59e0b', icon: 'file-stack' }] },
  },
  {
    id: 'solar_potential',
    name: 'Solar Irradiance Potential',
    category: 'environment',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('solar_potential', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.5,
    opacity: 0.5,
    defaultVisible: false,
    visible: false,
    style: { color: '#facc15' },
    attribution: 'CSIR / EE',
    legend: { type: 'gradient', items: [{ label: 'Low irradiance', color: '#fef3c7' }, { label: 'High irradiance', color: '#eab308' }] },
  },
  {
    id: 'zoning_intensity',
    name: 'Zoning Intensity (D3 Heatmap)',
    category: 'zoning',
    sourceType: 'raster',
    geometryType: 'Raster',
    capabilities: caps('zoning_intensity', 'Raster', 'raster', { supportsFiltering: false, supportsOffline: false }),
    defaultOpacity: 0.55,
    opacity: 0.55,
    defaultVisible: false,
    visible: false,
    style: { color: '#0e98d9' },
    attribution: 'CapeWise analytics',
    legend: { type: 'gradient', items: [{ label: 'Low intensity', color: '#e0f2fe' }, { label: 'High intensity', color: '#0e98d9' }] },
  },
  {
    id: 'sectional_units',
    aliases: ['sectional-title-units', 'sectionalTitleUnits'],
    name: 'Sectional Title Units',
    category: 'cadastre',
    sourceType: 'geojson',
    geometryType: 'Point',
    capabilities: caps('sectional_units', 'Point', 'geojson', { supportsEditing: false, supportsFiltering: true }),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    minZoom: 12,
    maxZoom: 22,
    style: { color: '#0e98d9', icon: 'building-2' },
    attribution: 'City of Cape Town Deeds Office / CapeWise sectional title register',
    legend: { type: 'icon', items: [{ label: 'Sectional unit', color: '#0e98d9', icon: 'building-2' }] },
    description: 'Sectional title unit markers clustered over their parent erf; click opens the unit detail drawer',
    sourceId: 'sectional_units',
    metadata: { province: 'Western Cape', epsg: '4326', clustering: { radius: 50, maxZoom: 15 } },
    rights: 'approved',
    license: 'City of Cape Town Deeds Office data via CapeWise sectional title register; tenant-scoped, no public redistribution',
  },
  // Beyond Limits Cycle 3 (DATA-031): live CoCT BDM & Land Use submitted-case layers.
  // Existing unbacked `development_applications` stub above is left untouched for LayerPanel compatibility.
  {
    id: 'bdm_submitted_cases',
    aliases: ['submitted_bdm_cases', 'bdm_cases'],
    name: 'Submitted BDM Cases (Live)',
    category: 'zoning',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('bdm_submitted_cases', 'Point', 'vector', { supportsFiltering: true }),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    minZoom: 13,
    maxZoom: 22,
    style: { color: '#0ea5e9', icon: 'file-text' },
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_11/FeatureServer/1',
    licenceDatasetId: 'DATA-031',
    attribution: 'City of Cape Town Open Data Portal (Development Management)',
    legend: { type: 'icon', items: [{ label: 'BDM Case', color: '#0ea5e9', icon: 'file-text' }] },
    description: 'Live City of Cape Town submitted Building Development Management (BDM) cases keyed by SL_LAND_PRCL_SG_KEY',
    sourceId: 'bdm_submitted_cases',
    metadata: { epsg: '4326', maxRecordCount: 2000, datasetId: 'DATA-031' },
    rights: 'approved',
  },
  {
    id: 'lum_submitted_cases',
    aliases: ['submitted_lum_cases', 'land_use_cases'],
    name: 'Submitted Land Use Cases (Live)',
    category: 'zoning',
    sourceType: 'vector',
    geometryType: 'Point',
    capabilities: caps('lum_submitted_cases', 'Point', 'vector', { supportsFiltering: true }),
    defaultOpacity: 0.9,
    opacity: 0.9,
    defaultVisible: false,
    visible: false,
    minZoom: 13,
    maxZoom: 22,
    style: { color: '#8b5cf6', icon: 'scale' },
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_11/FeatureServer/2',
    licenceDatasetId: 'DATA-031',
    attribution: 'City of Cape Town Open Data Portal (Development Management)',
    legend: { type: 'icon', items: [{ label: 'LUM Case', color: '#8b5cf6', icon: 'scale' }] },
    description: 'Live City of Cape Town submitted Land Use Management (LUM) cases keyed by SL_LAND_PRCL_SG_KEY',
    sourceId: 'lum_submitted_cases',
    metadata: { epsg: '4326', maxRecordCount: 2000, datasetId: 'DATA-031' },
    rights: 'approved',
  },
  // Beyond Limits Cycle 3 (DATA-032): live CoCT Electricity Transmission & Distribution capacity zones.
  {
    id: 'electricity_transmission_capacity',
    aliases: ['tx_grid_capacity', 'electricity_tx_capacity'],
    name: 'Electricity Transmission Capacity (132kV/66kV)',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('electricity_transmission_capacity', 'Polygon', 'vector', { supportsFiltering: true }),
    defaultOpacity: 0.4,
    opacity: 0.4,
    defaultVisible: false,
    visible: false,
    minZoom: 10,
    maxZoom: 22,
    style: { color: '#f59e0b', fillOpacity: 0.2, lineWidth: 1.5, outlineColor: '#d97706' },
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer/36',
    licenceDatasetId: 'DATA-032',
    attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
    legend: { type: 'color', items: [{ label: 'Transmission capacity zone', color: '#f59e0b' }] },
    description: 'City of Cape Town 132kV/66kV switching station transmission connection availability polygons',
    sourceId: 'electricity_transmission_capacity',
    metadata: { epsg: '4326', maxRecordCount: 2000, datasetId: 'DATA-032' },
    rights: 'approved',
  },
  {
    id: 'electricity_distribution_capacity',
    aliases: ['dx_grid_capacity', 'electricity_dx_capacity'],
    name: 'Electricity Distribution Capacity (Main Substations)',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('electricity_distribution_capacity', 'Polygon', 'vector', { supportsFiltering: true }),
    defaultOpacity: 0.4,
    opacity: 0.4,
    defaultVisible: false,
    visible: false,
    minZoom: 11,
    maxZoom: 22,
    style: { color: '#fbbf24', fillOpacity: 0.2, lineWidth: 1.5, outlineColor: '#b45309' },
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_12/FeatureServer/37',
    licenceDatasetId: 'DATA-032',
    attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
    legend: { type: 'color', items: [{ label: 'Distribution capacity zone', color: '#fbbf24' }] },
    description: 'City of Cape Town main substation installed/firm MVA transformer capacity footprints',
    sourceId: 'electricity_distribution_capacity',
    metadata: { epsg: '4326', maxRecordCount: 2000, datasetId: 'DATA-032' },
    rights: 'approved',
  },
  {
    id: 'electricity_supply_authority',
    aliases: ['supply_authority', 'electricity_supply_areas', 'cct_eskom_supply_authority'],
    name: 'Electricity Supply Authority (CoCT vs Eskom)',
    category: 'infrastructure',
    sourceType: 'vector',
    geometryType: 'Polygon',
    capabilities: caps('electricity_supply_authority', 'Polygon', 'vector', { supportsFiltering: true }),
    defaultOpacity: 0.35,
    opacity: 0.35,
    defaultVisible: false,
    visible: false,
    minZoom: 9,
    maxZoom: 22,
    style: { color: '#0e98d9', fillOpacity: 0.18, lineWidth: 1.5, outlineColor: '#006699' },
    url: COCT_ODP_LAYERS.electricitySupplyAuthority.url,
    licenceDatasetId: 'DATA-044',
    attribution: 'City of Cape Town Open Data Portal (Energy & Climate Change Directorate)',
    legend: {
      type: 'color',
      items: [
        { label: 'City of Cape Town Supply Area (CCT)', color: '#0e98d9' },
        { label: 'Eskom Direct Supply Area', color: '#f59e0b' },
      ],
    },
    description: 'City of Cape Town vs Eskom electricity supply authority demarcation polygons with SUPPLY_AUTHORITY attribute extraction',
    sourceId: 'electricity_supply_authority',
    metadata: {
      epsg: '4326',
      maxRecordCount: 2000,
      datasetId: 'DATA-044',
      supplyAuthorityField: 'SUPPLY_AUTHORITY',
      attributeExtraction: ['OBJECTID', 'SUPPLY_AUTHORITY'],
    },
    rights: 'approved',
  },
];

// Alias compat: allow old exact legacy layerId lookups via LAYER_ALIASES map
export const LAYER_ALIASES: Record<string, string> = Object.fromEntries(
  MAP_LAYER_REGISTRY.flatMap(l => (l.aliases ?? []).map(a => [a, l.id]))
);

// Back-compat alias table for immediate migration (explicit overrides stay canonical)
export const CANONICAL_ID_OVERRIDES: Record<string, string> = {
  'wcgp-cadastre-vector': 'erf_boundaries',
  'wcgp-zoning': 'zoning_dms',
  'wcgp-zoning-raster': 'zoning_dms',
  'wcgp-cadastre': 'erf_boundaries',
  'google-traffic': 'google-traffic',
  'ee_ndvi': 'ee_ndvi',
};

// ⚡ Bolt Optimization: O(1) Static Lookup Maps for layer lookups
const MAP_LAYER_BY_ID = new Map<string, CanonicalLayerDefinition>(
  MAP_LAYER_REGISTRY.map(l => [l.id, l])
);

const MAP_LAYERS_BY_CATEGORY = MAP_LAYER_REGISTRY.reduce((acc, layer) => {
  const cat = layer.category;
  if (!acc.has(cat)) acc.set(cat, []);
  acc.get(cat)!.push(layer);
  return acc;
}, new Map<RegistryLayerCategory, CanonicalLayerDefinition[]>());

// ============================================================
// Lookup helpers
// ============================================================

/** Resolve any alias or legacy id to its canonical id; returns original when unknown. */
export function resolveCanonicalId(id: string): string {
  if (!id) return id;
  if (MAP_LAYER_BY_ID.has(id)) return id;
  return LAYER_ALIASES[id] ?? CANONICAL_ID_OVERRIDES[id] ?? id;
}

/** Get a layer by canonical id or any registered alias. */
export function getLayer(id: string): CanonicalLayerDefinition | undefined {
  const canonical = resolveCanonicalId(id);
  return MAP_LAYER_BY_ID.get(canonical);
}

export function getLayersByCategory(category: RegistryLayerCategory): CanonicalLayerDefinition[] {
  return [...(MAP_LAYERS_BY_CATEGORY.get(category) ?? [])];
}

export function getVisibleLayers(): CanonicalLayerDefinition[] {
  return MAP_LAYER_REGISTRY.filter(l => l.defaultVisible || l.visible);
}

export function getLayerCapabilities(layerId: string): LayerCapabilities | undefined {
  return getLayer(layerId)?.capabilities;
}

/** Lightweight existence check (canonical + aliases). */
export function hasLayer(id: string): boolean {
  return !!getLayer(id);
}

/** All canonical ids. */
export function getAllLayerIds(): string[] {
  return MAP_LAYER_REGISTRY.map(l => l.id);
}

/** Category counts for dashboards. */
export function getCategoryCounts(): Record<RegistryLayerCategory, number> {
  const out = {} as Record<RegistryLayerCategory, number>;
  for (const l of MAP_LAYER_REGISTRY) out[l.category] = (out[l.category] ?? 0) + 1;
  return out;
}

// Back-compat export shape: consumers doing `import { MAP_LAYERS }` keep working
export const MAP_LAYERS = MAP_LAYER_REGISTRY;
export const ALL_LAYERS = MAP_LAYER_REGISTRY;

// ============================================================
// VectorLayerConfig adapters (for useVectorLayer / ActiveVectorLayer)
// ============================================================

/** Map a canonical definition to the legacy VectorLayerConfig shape consumed by useVectorLayer. */
export function toVectorLayerConfig(layer: CanonicalLayerDefinition): VectorLayerConfig {
  const primaryUrl = layer.url ?? layer.tileUrl ?? '';
  const fallbackUrl = layer.fallbackUrl ?? (primaryUrl ? WCG_MIRROR_FALLBACK_BY_PRIMARY_URL[primaryUrl] : undefined);
  return {
    id: layer.id,
    name: layer.name,
    url: primaryUrl,
    ...(fallbackUrl ? { fallbackUrl } : {}),
    color: layer.style.color,
    icon: layer.style.icon ?? 'layers',
    fields: '*',
    minzoom: layer.minZoom,
    maxzoom: layer.maxZoom,
    outlineColor: layer.style.outlineColor,
    outlineWidth: layer.style.lineWidth,
    fillOpacity: layer.style.fillOpacity,
  };
}

const _vectorConfigCache = new Map<string, VectorLayerConfig>();

/** Get VectorLayerConfig for any id/alias; undefined when no url (raster-only layers return undefined). */
export function getVectorLayerConfig(id: string): VectorLayerConfig | undefined {
  const layer = getLayer(id);
  if (!layer) return undefined;
  // raster/environment legends without ArcGIS url are not vector-queryable
  if (!layer.url && layer.sourceType === 'raster') return undefined;
  let cached = _vectorConfigCache.get(layer.id);
  if (!cached) {
    cached = toVectorLayerConfig(layer);
    _vectorConfigCache.set(layer.id, cached);
  }
  return cached;
}

/** All vector-queryable configs (mirrors old VECTOR_LAYERS semantics). */
export function getAllVectorLayerConfigs(): VectorLayerConfig[] {
  // Layers the registry marks isRenderable:false have a dedicated component
  // (e.g. suburb_boundaries is drawn by SuburbBoundaryLayer). Rendering them
  // here too doubled the fetch per moveend and drew the geometry twice.
  return MAP_LAYER_REGISTRY
    .filter(l => !!l.url && l.metadata?.isRenderable !== false)
    .map(toVectorLayerConfig);
}

// Backward compat: old import path `import { VECTOR_LAYERS } from '@/hooks/useVectorLayer'`
// now delegates here — re-exported from the hook for compat, but canonical is here.
export const VECTOR_LAYERS_COMPAT: VectorLayerConfig[] = getAllVectorLayerConfigs();

// ============================================================
// UnifiedBaseStyle — no duplication, delegate to spatial.ts
// ============================================================

export type { UnifiedBaseStyle };

export const BASE_STYLES: UnifiedBaseStyle[] = [
  'satellite',
  'hybrid',
  'roadmap',
  'terrain',
  'dark',
  'streets',
  'light',
  'topo',
  'esri-dark',
  'esri-topo',
  'esri-imagery',
];

export function isValidBaseStyle(value: string): value is UnifiedBaseStyle {
  return (BASE_STYLES as string[]).includes(value);
}

export function getBasemapStyle(id: string): UnifiedBaseStyle | undefined {
  return isValidBaseStyle(id) ? (id as UnifiedBaseStyle) : undefined;
}

export function getDefaultBaseStyle(): UnifiedBaseStyle {
  return 'hybrid';
}

export function assertValidBaseStyle(value: string): asserts value is UnifiedBaseStyle {
  if (!isValidBaseStyle(value)) throw new Error(`[UnifiedBaseStyle] Unknown basemap style "${value}". Expected one of ${BASE_STYLES.join(', ')}`);
}

// Default export for ergonomic import
const mapLayerRegistry = {
  MAP_LAYER_REGISTRY,
  MAP_LAYERS,
  ALL_LAYERS,
  LAYER_ALIASES,
  CANONICAL_ID_OVERRIDES,
  getLayer,
  getLayersByCategory,
  getVisibleLayers,
  getLayerCapabilities,
  hasLayer,
  getAllLayerIds,
  getCategoryCounts,
  toVectorLayerConfig,
  getVectorLayerConfig,
  getAllVectorLayerConfigs,
  resolveCanonicalId,
  BASE_STYLES,
  isValidBaseStyle,
  getBasemapStyle,
  getDefaultBaseStyle,
  assertValidBaseStyle,
  layerDataRights,
};

/**
 * Redistribution rights for a layer id, defaulting to `unverified` so a layer
 * absent from the registry — or one added without a rights decision — cannot
 * silently inherit a permission it was never granted.
 */
export function layerDataRights(layerId: string): LayerDataRights {
  const canonical = resolveCanonicalId(layerId);
  const layer = MAP_LAYER_REGISTRY.find((l) => l.id === canonical);
  return layer?.rights ?? 'unverified';
}

export default mapLayerRegistry;
