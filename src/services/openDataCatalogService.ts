/**
 * ============================================================
 * FILE: src/services/openDataCatalogService.ts
 * PURPOSE:
 *   Catalog registry and data client for City of Cape Town (CoCT) and
 *   Western Cape Government (WCG) Open Data Portal spatial services.
 *   Provides curated registry items, live query mechanisms via /api/proxy,
 *   EPSG:4326 coordinate normalization, and dataset feature extraction.
 *
 * RESPONSIBILITIES:
 *   - Maintain verified list of 16+ statutory municipal & provincial datasets
 *   - Query ArcGIS REST FeatureServers with outSR=4326 and Null-Island guardrails
 *   - Search remote ArcGIS services catalog dynamically via /api/proxy
 *   - Convert dataset feature collections into CSV and GeoJSON downloads
 *
 * ARCHITECTURE ROLE:
 *   Service layer bridging external open data feeds to OpenDataPortalExplorerModal,
 *   MapPage vector rendering, and CadastreDataTableModal spreadsheet views.
 *
 * KEY ELEMENTS:
 *   - CURATED_OPEN_DATASETS: Array of verified OpenDatasetItem objects
 *   - queryOpenDatasetGeoJson(dataset, options): Promise<OpenDatasetFeaturePayload>
 *   - searchLiveArcGisHub(query): Promise<OpenDatasetItem[]>
 *   - exportDatasetToCsv(payload): void
 *   - exportDatasetToGeoJson(payload): void
 *
 * DEPENDENCIES:
 *   - @/types/openData (OpenDatasetItem, OpenDatasetFeaturePayload, OpenDatasetCategory)
 *   - geojson (FeatureCollection, Feature)
 *
 * DATA FLOW:
 *   Input:
 *     Dataset descriptor + optional query parameters / bbox bounds
 *   Output:
 *     Sanitized EPSG:4326 GeoJSON FeatureCollection and client download blobs
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Migrated retired CoCT /arcgis/Hosted/ and WCG /server/ URLs to live /agsext/Theme_Based/ and /server2/ endpoints; reclassified 4 tabular FeatureServers to geometryType 'table'; preserved null geometries for table queries and replaced silent error swallowing with typed OpenDatasetQueryError.
 *   - Connects to verified CoCT ArcGIS Online org nyYfO9SxHU2ChQd9 and esapqa.capetown.gov.za
 *   - Strict Hartebeesthoek94 / WGS84 outSR=4326 enforcement
 *   - Null-Island coordinates ([0,0] or outside Western Cape extent) rejected automatically
 *
 * AI AGENT NOTES:
 *   - Never bypass the /api/proxy endpoint for external ArcGIS services
 *   - Adhere strictly to the EPSG:4326 coordinate contract [longitude, latitude]
 * ============================================================
 */

import type {
  OpenDatasetItem,
  OpenDatasetFeaturePayload,
  OpenDatasetCategory,
  OpenDatasetTablePayload,
  OpenDatasetTableRow,
} from '@/types/openData';
import type { Feature } from 'geojson';
import { downloadBlob } from '@/utils/blobDownload';

export const CURATED_OPEN_DATASETS: OpenDatasetItem[] = [
  {
    id: 'cct-land-parcels',
    title: 'Cadastral Land Parcels (Erf Boundaries)',
    category: 'cadastre',
    description: 'Statutory municipal land parcels and Erf boundaries across the City of Cape Town metropolitan region.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer',
    layerId: 0,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Corporate GIS Cadastre',
    updateCycle: 'Bi-Weekly',
    license: 'City of Cape Town Open Data Policy',
    color: '#0e98d9', // primary-500 ocean blue
    recordCountEstimate: '900,000+ parcels',
    featured: true,
    tags: ['cadastre', 'erf', 'parcels', 'property', 'boundary'],
    keyFields: ['STR_NAME', 'ERF_NUMBER', 'SUB_COUNC_NAME', 'ALLOTMENT_AREA'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-zoning-dms',
    title: 'Zoning Scheme (DMS Base)',
    category: 'zoning',
    description: 'Statutory Development Management Scheme (DMS) zoning regulations, primary rights, and allowable floor space categories.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer',
    layerId: 0,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Spatial Planning & Environment',
    updateCycle: 'Monthly',
    license: 'City of Cape Town Open Data Policy',
    color: '#8b5cf6', // purple zoning
    recordCountEstimate: '850,000+ zones',
    featured: true,
    tags: ['zoning', 'dms', 'planning', 'land-use', 'density'],
    keyFields: ['ZONING', 'INT_ZONING', 'SUB_COUNCIL', 'USE_DESC'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-valuations-2022-2025',
    title: 'Municipal Valuations Roll (GV2022 vs GV2025)',
    category: 'valuation',
    description: 'Official general valuation comparisons by suburb, showing median residential land and building extent and statutory tax valuations.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer',
    layerId: 0,
    geometryType: 'table',
    attribution: 'City of Cape Town — Municipal Valuations Directorate',
    updateCycle: 'Statutory Roll Cycle',
    license: 'Local Government Municipal Property Rates Act',
    color: '#10b981', // emerald
    recordCountEstimate: '780 suburbs',
    featured: true,
    tags: ['valuation', 'gv2025', 'gv2022', 'rates', 'suburb', 'taxes'],
    keyFields: ['OFFICIAL_SUBURB', 'NUM_RES_PROP', 'MED_LAND_EXTENT_m2', 'MED_TOT_BLD_AREA_m2', 'GV2022_VAL', 'GV2025_VAL'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-tree-canopies',
    title: 'Urban Tree Canopies (LiDAR Derived)',
    category: 'environmental',
    description: 'Urban forestry coverage derived from Colour Infra-Red (CIR) and Light Detection and Ranging (LiDAR) data.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Tree_Canopies/FeatureServer',
    layerId: 1,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Environmental Management',
    updateCycle: 'Triennial',
    license: 'City of Cape Town Open Data Policy',
    color: '#15803d', // fynbos green
    recordCountEstimate: '450,000 canopy features',
    featured: true,
    tags: ['trees', 'environmental', 'canopy', 'climate', 'greenery'],
    keyFields: ['OBJECTID', 'SHAPE_Area', 'SHAPE_Length'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-wetlands',
    title: 'Wetlands and Aquatic Biodiversity',
    category: 'environmental',
    description: 'Delineated freshwater ecosystems, wetland buffers, and critical aquatic ecological support areas.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Wetlands/FeatureServer',
    layerId: 0,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Biodiversity Management Branch',
    updateCycle: 'Annual',
    license: 'CC-BY-4.0',
    color: '#0284c7', // sky blue
    recordCountEstimate: '12,500 wetland zones',
    featured: true,
    tags: ['wetlands', 'biodiversity', 'water', 'conservation', 'buffer'],
    keyFields: ['WETLAND_TYPE', 'ECOLOGICAL_CONDITION', 'CATCHMENT'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-building-plans',
    title: 'Building Plan Approvals (2014-2025)',
    category: 'infrastructure',
    description: 'Historical and current residential, commercial, and industrial building plan submissions and approvals by subcouncil.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer',
    layerId: 0,
    geometryType: 'table',
    attribution: 'City of Cape Town — Development Management',
    updateCycle: 'Monthly',
    license: 'City of Cape Town Open Data Policy',
    color: '#f59e0b', // amber
    recordCountEstimate: '180,000 approval records',
    featured: false,
    tags: ['building-plans', 'approvals', 'development', 'construction'],
    keyFields: ['PLAN_TYPE', 'SUB_COUNCIL', 'VALUATION_ESTIMATE', 'APPROVAL_DATE'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-service-requests',
    title: 'C3 Municipal Service Requests & Maintenance',
    category: 'services',
    description: 'Public notifications and service dispatch logs for roads, stormwater, water leaks, electricity outages, and solid waste.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Service_Requests_2023_until_20_May_2026/FeatureServer',
    layerId: 0,
    geometryType: 'table',
    attribution: 'City of Cape Town — C3 Notification System',
    updateCycle: 'Weekly',
    license: 'City of Cape Town Open Data Policy',
    color: '#ef4444', // red
    recordCountEstimate: '320,000 notifications',
    featured: true,
    tags: ['c3', 'maintenance', 'service-requests', 'civic', 'infrastructure'],
    keyFields: ['NOTIFICATION_TYPE', 'SUBURB', 'CREATION_DATE', 'STATUS'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-suburb-water-billing',
    title: 'Suburb-Level Water Billing (2021-2026)',
    category: 'services',
    description: 'Monthly potable water consumption and billing aggregates mapped across administrative suburban boundaries.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Suburb_Level_Water_Billing_2021_to_March_2026/FeatureServer',
    layerId: 0,
    geometryType: 'table',
    attribution: 'City of Cape Town — Water & Sanitation Directorate',
    updateCycle: 'Monthly',
    license: 'City of Cape Town Open Data Policy',
    color: '#06b6d4', // cyan
    recordCountEstimate: '750 suburbs',
    featured: false,
    tags: ['water', 'billing', 'utilities', 'consumption', 'suburb'],
    keyFields: ['SUBURB', 'CONSUMPTION_KL', 'BILLING_ZAR', 'BILLING_MONTH'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-air-quality-pm10',
    title: 'Air Quality Monitoring Stations (PM10)',
    category: 'environmental',
    description: 'Continuous ambient air quality particulate matter measurements from City of Cape Town atmospheric monitoring stations.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Air_Quality___Particulate_Matter(PM10)_2022_to_2024/FeatureServer',
    layerId: 0,
    geometryType: 'table',
    attribution: 'City of Cape Town — Air Quality Management',
    updateCycle: 'Monthly',
    license: 'City of Cape Town Open Data Policy',
    color: '#6366f1', // indigo
    recordCountEstimate: '18 monitoring stations',
    featured: false,
    tags: ['air-quality', 'pollution', 'pm10', 'health', 'environment'],
    keyFields: ['STATION_NAME', 'PM10_UG_M3', 'EXCEEDANCE_COUNT'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-myciti-stations',
    title: 'MyCiTi Bus Stations and Stops',
    category: 'infrastructure',
    description: 'Spatial locations of all active MyCiTi Integrated Rapid Transit (IRT) trunk stations, feeder stops, and transport interchanges.',
    serviceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer',
    layerId: 10,
    geometryType: 'point',
    attribution: 'City of Cape Town — Urban Mobility Directorate (MyCiTi)',
    updateCycle: 'Quarterly',
    license: 'City of Cape Town Open Data Policy',
    color: '#ea580c', // orange transit
    recordCountEstimate: '1,450 stops',
    featured: true,
    tags: ['myciti', 'transit', 'bus', 'transport', 'stations', 'mobility'],
    keyFields: ['STOP_NAME', 'ROUTE_CODE', 'ACCESSIBLE'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-parking-zones',
    title: 'Public Parking Management Zones',
    category: 'infrastructure',
    description: 'Demarcated on-street and off-street municipal managed parking bays, tariff zones, and enforcement perimeters.',
    serviceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer',
    layerId: 6,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Transport Directorate',
    updateCycle: 'Annual',
    license: 'City of Cape Town Open Data Policy',
    color: '#64748b', // slate
    recordCountEstimate: '120 parking zones',
    featured: false,
    tags: ['parking', 'transport', 'tariffs', 'cbd'],
    keyFields: ['ZONE_NAME', 'BAY_COUNT', 'TARIFF_TIER'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-health-facilities',
    title: 'City Health Clinics and Care Centers',
    category: 'civic',
    description: 'Municipal community health care clinics, primary healthcare centers, and environmental health offices.',
    serviceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer',
    layerId: 13,
    geometryType: 'point',
    attribution: 'City of Cape Town — City Health Directorate',
    updateCycle: 'Annual',
    license: 'City of Cape Town Open Data Policy',
    color: '#e11d48', // rose
    recordCountEstimate: '159 healthcare sites',
    featured: false,
    tags: ['health', 'clinics', 'medical', 'civic', 'social-infrastructure'],
    keyFields: ['FACILITY_NAME', 'SUBURB', 'SERVICES_OFFERED'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-public-libraries',
    title: 'Public Libraries and Knowledge Centers',
    category: 'civic',
    description: 'City of Cape Town municipal public library network, children reading zones, and SmartCape digital access nodes.',
    serviceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer',
    layerId: 15,
    geometryType: 'point',
    attribution: 'City of Cape Town — Library and Information Services',
    updateCycle: 'Annual',
    license: 'City of Cape Town Open Data Policy',
    color: '#059669', // emerald
    recordCountEstimate: '102 libraries',
    featured: false,
    tags: ['libraries', 'education', 'civic', 'smartcape', 'knowledge'],
    keyFields: ['LIBRARY_NAME', 'SUBURB', 'WIFI_AVAILABLE'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-public-parks',
    title: 'Public Parks, Greenbelts and Nature Reserves',
    category: 'civic',
    description: 'Municipal district parks, neighbourhood play parks, conservation greenbelts, and public open recreational spaces.',
    serviceUrl: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer',
    layerId: 3,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Community Services and Parks',
    updateCycle: 'Bi-Annual',
    license: 'City of Cape Town Open Data Policy',
    color: '#16a34a', // green
    recordCountEstimate: '5,800 park zones',
    featured: true,
    tags: ['parks', 'recreation', 'greenbelt', 'gardens', 'community'],
    keyFields: ['PARK_NAME', 'SUBURB', 'CATEGORY'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'wcg-provincial-cadastre',
    title: 'Western Cape Provincial Cadastre & Farms',
    category: 'cadastre',
    description: 'Provincial cadastre covering regional farms, rural agricultural holdings, and peri-urban parcels across the Western Cape.',
    serviceUrl: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer',
    layerId: 2,
    geometryType: 'polygon',
    attribution: 'Western Cape Government — Department of Agriculture',
    updateCycle: 'Quarterly',
    license: 'Western Cape Open Data License',
    color: '#d97706', // amber-600
    recordCountEstimate: '1,200,000 features',
    featured: false,
    tags: ['western-cape', 'farms', 'cadastre', 'agriculture'],
    keyFields: ['FARM_NAME', 'PORTION_NO', 'DISTRICT'],
    sourcePortal: 'Western Cape Government'
  },
  {
    id: 'cct-property-disposals',
    title: 'Municipal Property Disposals (2025-2026)',
    category: 'valuation',
    description: 'Public municipal land and asset disposal transactions, auctioned land parcels, and leasehold releases.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property_Disposals_Jan_2025_to_June_2026/FeatureServer',
    layerId: 0,
    geometryType: 'table',
    attribution: 'City of Cape Town — Property Management Directorate',
    updateCycle: 'Bi-Annual',
    license: 'Municipal Asset Transfer Regulations',
    color: '#d946ef', // fuchsia
    recordCountEstimate: '450 disposal records',
    featured: false,
    tags: ['disposals', 'auctions', 'land-release', 'transactions', 'deals'],
    keyFields: ['ERF_NO', 'SUBURB', 'DISPOSAL_METHOD', 'RESERVE_PRICE_ZAR'],
    sourcePortal: 'City of Cape Town ODP'
  }
];

/**
 * ⚡ Performance Optimization:
 * Map index for O(1) dataset lookups by ID, avoiding linear O(N) searches across CURATED_OPEN_DATASETS.
 */
const OPEN_DATASETS_BY_ID = new Map<string, OpenDatasetItem>(
  CURATED_OPEN_DATASETS.map(item => [item.id, item])
);

/**
 * Fast O(1) lookup for curated open datasets by ID.
 */
export function getOpenDatasetById(id: string): OpenDatasetItem | undefined {
  return OPEN_DATASETS_BY_ID.get(id);
}

export interface QueryDatasetOptions {
  limit?: number;
  bbox?: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  where?: string;
  signal?: AbortSignal;
  throwOnError?: boolean;
  fetchFn?: typeof fetch;
}

export interface QueryDatasetTableOptions {
  limit?: number;
  where?: string;
  outFields?: string;
  offset?: number;
  orderByFields?: string;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

export class OpenDataQueryError extends Error {
  public readonly status?: number;
  public readonly datasetId: string;

  constructor(datasetId: string, message: string, status?: number) {
    super(message);
    this.name = 'OpenDataQueryError';
    this.datasetId = datasetId;
    this.status = status;
  }
}

/**
 * Queries a non-spatial tabular Open Data FeatureServer endpoint (geometryType: 'table')
 * via the backend /api/proxy using ArcGIS JSON (f=json) so attribute rows are returned
 * intact without dropping records that lack geometry.
 */
export async function queryOpenDatasetTable(
  dataset: OpenDatasetItem,
  options: QueryDatasetTableOptions = {}
): Promise<OpenDatasetTablePayload> {
  const limit = Math.max(1, Math.min(2000, Math.round(options.limit ?? 250)));
  const whereClause = options.where?.trim() || '1=1';
  const outFields = options.outFields?.trim() || '*';

  const queryParams = new URLSearchParams({
    where: whereClause,
    outFields,
    returnGeometry: 'false',
    f: 'json',
    resultRecordCount: String(limit),
  });

  if (typeof options.offset === 'number' && options.offset > 0) {
    queryParams.append('resultOffset', String(Math.floor(options.offset)));
  }

  if (options.orderByFields?.trim()) {
    queryParams.append('orderByFields', options.orderByFields.trim());
  }

  const endpoint = `${dataset.serviceUrl}/${dataset.layerId}/query?${queryParams.toString()}`;
  const proxyUrl = `/api/proxy?url=${encodeURIComponent(endpoint)}`;
  const fetchImpl = options.fetchFn ?? fetch;

  const res = await fetchImpl(proxyUrl, { signal: options.signal });
  if (!res.ok) {
    throw new OpenDataQueryError(
      dataset.id,
      `Municipal open data request failed (HTTP ${res.status}${res.statusText ? `: ${res.statusText}` : ''})`,
      res.status
    );
  }

  const data = await res.json();
  if (data && typeof data === 'object' && 'error' in data && data.error) {
    const errObj = data.error as { code?: number; message?: string };
    throw new OpenDataQueryError(
      dataset.id,
      errObj.message || `ArcGIS table query error for ${dataset.id}`,
      typeof errObj.code === 'number' ? errObj.code : undefined
    );
  }

  const rawFeatures = Array.isArray(data?.features) ? data.features : [];
  const rows: OpenDatasetTableRow[] = [];

  for (const item of rawFeatures) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { attributes?: unknown; properties?: unknown };
    if (rec.attributes && typeof rec.attributes === 'object' && !Array.isArray(rec.attributes)) {
      rows.push(rec.attributes as OpenDatasetTableRow);
    } else if (rec.properties && typeof rec.properties === 'object' && !Array.isArray(rec.properties)) {
      rows.push(rec.properties as OpenDatasetTableRow);
    }
  }

  return {
    datasetId: dataset.id,
    datasetTitle: dataset.title,
    rows,
    fetchedAt: new Date().toISOString(),
    recordCount: rows.length,
    geometryType: 'table',
    color: dataset.color,
    attribution: dataset.attribution,
    license: dataset.license,
    sourcePortal: dataset.sourcePortal,
    exceededTransferLimit: Boolean(data?.exceededTransferLimit),
  };
}

/**
 * Wraps a tabular OpenDatasetTablePayload into an OpenDatasetFeaturePayload for
 * attribute preview tables, Spreadsheet Workbench, and CSV exports.
 */
export function tablePayloadToFeaturePayload(
  tablePayload: OpenDatasetTablePayload
): OpenDatasetFeaturePayload {
  return {
    datasetId: tablePayload.datasetId,
    datasetTitle: tablePayload.datasetTitle,
    featureCollection: {
      type: 'FeatureCollection',
      features: tablePayload.rows.map((row, idx) => ({
        type: 'Feature',
        id:
          typeof row.OBJECTID === 'number' || typeof row.OBJECTID === 'string'
            ? row.OBJECTID
            : idx + 1,
        geometry: null as unknown as Feature['geometry'],
        properties: row,
      })),
    },
    fetchedAt: tablePayload.fetchedAt,
    recordCount: tablePayload.recordCount,
    geometryType: 'table',
    color: tablePayload.color,
  };
}

export type OpenDatasetQueryErrorCode =
  | 'HTTP_ERROR'
  | 'NETWORK_ERROR'
  | 'ARCGIS_ERROR'
  | 'INVALID_PAYLOAD';

export class OpenDatasetQueryError extends Error {
  readonly code: OpenDatasetQueryErrorCode;
  readonly datasetId: string;
  readonly status?: number;
  readonly arcgisCode?: number;

  constructor(
    message: string,
    options: {
      code: OpenDatasetQueryErrorCode;
      datasetId: string;
      status?: number;
      arcgisCode?: number;
      cause?: unknown;
    }
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'OpenDatasetQueryError';
    this.code = options.code;
    this.datasetId = options.datasetId;
    this.status = options.status;
    this.arcgisCode = options.arcgisCode;
  }
}

/**
 * Queries an Open Data FeatureServer endpoint via the backend /api/proxy.
 * Enforces EPSG:4326 outSR and rejects Null-Island / invalid geometries for spatial layers,
 * while preserving null-geometry attribute rows and omitting spatial bbox filters for tables.
 * Throws OpenDatasetQueryError on network errors, non-OK HTTP responses, or ArcGIS error payloads.
 */
export async function queryOpenDatasetGeoJson(
  dataset: OpenDatasetItem,
  options: QueryDatasetOptions = {}
): Promise<OpenDatasetFeaturePayload> {
  const limit = options.limit || 50;
  const whereClause = options.where || '1=1';
  const isTable = dataset.geometryType === 'table';
  const fetchImpl = options.fetchFn ?? fetch;

  // Construct the ArcGIS query URL
  const queryParams = new URLSearchParams({
    where: whereClause,
    outFields: '*',
    f: 'geojson',
    resultRecordCount: String(limit)
  });

  if (!isTable) {
    queryParams.append('outSR', '4326');
    if (options.bbox) {
      const [minLng, minLat, maxLng, maxLat] = options.bbox;
      queryParams.append('geometry', `${minLng},${minLat},${maxLng},${maxLat}`);
      queryParams.append('geometryType', 'esriGeometryEnvelope');
      queryParams.append('spatialRel', 'esriSpatialRelIntersects');
      queryParams.append('inSR', '4326');
    }
  }

  const endpoint = `${dataset.serviceUrl}/${dataset.layerId}/query?${queryParams.toString()}`;
  const proxyUrl = `/api/proxy?url=${encodeURIComponent(endpoint)}`;

  let res: Response;
  try {
    res = await fetchImpl(proxyUrl, { signal: options.signal });
  } catch (err) {
    throw new OpenDatasetQueryError(
      `Network failure querying dataset "${dataset.title}": ${err instanceof Error ? err.message : 'Unable to reach proxy'}`,
      {
        code: 'NETWORK_ERROR',
        datasetId: dataset.id,
        cause: err
      }
    );
  }

  if (res.ok === false) {
    throw new OpenDatasetQueryError(
      `Upstream dataset "${dataset.title}" returned HTTP ${res.status}${res.statusText ? `: ${res.statusText}` : ''}`,
      {
        code: 'HTTP_ERROR',
        datasetId: dataset.id,
        status: res.status
      }
    );
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch (err) {
    throw new OpenDatasetQueryError(
      `Invalid JSON payload received for dataset "${dataset.title}"`,
      {
        code: 'INVALID_PAYLOAD',
        datasetId: dataset.id,
        cause: err
      }
    );
  }

  if (
    data &&
    typeof data === 'object' &&
    'error' in data &&
    (data as { error?: unknown }).error
  ) {
    const arcErr = (data as { error: { code?: number; message?: string; details?: string[] } }).error;
    const detail = Array.isArray(arcErr.details) && arcErr.details.length > 0
      ? ` (${arcErr.details.join('; ')})`
      : '';
    throw new OpenDatasetQueryError(
      `Upstream service error for "${dataset.title}": ${arcErr.message || 'Unknown ArcGIS error'}${detail}`,
      {
        code: 'ARCGIS_ERROR',
        datasetId: dataset.id,
        arcgisCode: typeof arcErr.code === 'number' ? arcErr.code : undefined
      }
    );
  }

  const featureCollection = data as { type?: string; features?: unknown[] } | null;
  if (!featureCollection || featureCollection.type !== 'FeatureCollection' || !Array.isArray(featureCollection.features)) {
    throw new OpenDatasetQueryError(
      `Unexpected payload format for dataset "${dataset.title}": expected GeoJSON FeatureCollection`,
      {
        code: 'INVALID_PAYLOAD',
        datasetId: dataset.id
      }
    );
  }

  const validFeatures: Feature[] = isTable
    ? featureCollection.features
        .filter((f): f is Feature => Boolean(f && typeof f === 'object'))
        .map(f => ({
          ...f,
          type: 'Feature' as const,
          geometry: f.geometry ?? null,
          properties: f.properties ?? {}
        }))
    : (featureCollection.features as Feature[]).filter((f: any) => {
        if (!f?.geometry) return false;
        if (f.geometry.type === 'Point') {
          const [lng, lat] = f.geometry.coordinates;
          if (typeof lng !== 'number' || typeof lat !== 'number') return false;
          if (Math.abs(lng) < 0.001 && Math.abs(lat) < 0.001) return false; // Null Island
          // Western Cape / Cape Town bounds roughly [16..21, -36..-30]
          return lng >= 16 && lng <= 21 && lat >= -36 && lat <= -30;
        }
        return true;
      });

  return {
    datasetId: dataset.id,
    datasetTitle: dataset.title,
    featureCollection: {
      type: 'FeatureCollection',
      features: validFeatures
    },
    fetchedAt: new Date().toISOString(),
    recordCount: validFeatures.length,
    geometryType: dataset.geometryType,
    color: dataset.color
  };
}

/**
 * Searches the live City of Cape Town ArcGIS Online organization services catalog.
 */
export async function searchLiveArcGisHub(query: string): Promise<OpenDatasetItem[]> {
  try {
    const catalogEndpoint = 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services?f=json';
    const proxyUrl = `/api/proxy?url=${encodeURIComponent(catalogEndpoint)}`;

    const res = await fetch(proxyUrl);
    if (!res.ok) return [];

    const data = await res.json();
    if (!data.services || !Array.isArray(data.services)) return [];

    const lowerQuery = query.toLowerCase().trim();
    
    // Filter matching service names
    const matches = data.services
      .filter((s: { name: string; type: string }) => 
        s.type === 'FeatureServer' && (!lowerQuery || s.name.toLowerCase().includes(lowerQuery))
      )
      .slice(0, 15);

    return matches.map((s: { name: string; url?: string }, idx: number) => {
      const cleanTitle = s.name.replace(/_/g, ' ');
      let category: OpenDatasetCategory = 'civic';
      if (s.name.toLowerCase().includes('valuation') || s.name.toLowerCase().includes('rates')) category = 'valuation';
      else if (s.name.toLowerCase().includes('zoning') || s.name.toLowerCase().includes('plan')) category = 'zoning';
      else if (s.name.toLowerCase().includes('water') || s.name.toLowerCase().includes('electric') || s.name.toLowerCase().includes('service')) category = 'services';
      else if (s.name.toLowerCase().includes('tree') || s.name.toLowerCase().includes('wetland') || s.name.toLowerCase().includes('air')) category = 'environmental';
      else if (s.name.toLowerCase().includes('property') || s.name.toLowerCase().includes('parcels')) category = 'cadastre';

      return {
        id: `cct-live-${s.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
        title: cleanTitle,
        category,
        description: `Live official City of Cape Town ArcGIS FeatureServer for ${cleanTitle}. Available for spatial querying and vector overlay.`,
        serviceUrl: s.url || `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services/${s.name}/FeatureServer`,
        layerId: 0,
        geometryType: s.name.toLowerCase().includes('station') || s.name.toLowerCase().includes('vendor') ? 'point' : 'polygon',
        attribution: 'City of Cape Town — Live ArcGIS REST Directory',
        updateCycle: 'Dynamic',
        license: 'City of Cape Town Open Data Policy',
        color: '#0e98d9',
        recordCountEstimate: 'Dynamic remote feed',
        featured: false,
        tags: [cleanTitle.toLowerCase(), 'live', 'cct', 'arcgis'],
        keyFields: ['OBJECTID', 'NAME'],
        sourcePortal: 'City of Cape Town ODP' as const
      };
    });
  } catch (err) {
    console.error('[OpenDataCatalogService] Failed to search live ArcGIS Hub:', err);
    return [];
  }
}

/**
 * Triggers a browser download of the dataset as a GeoJSON file.
 */
export function exportDatasetToGeoJson(payload: OpenDatasetFeaturePayload): void {
  const blob = new Blob([JSON.stringify(payload.featureCollection, null, 2)], {
    type: 'application/geo+json;charset=utf-8'
  });
  downloadBlob(blob, `${payload.datasetId}_${new Date().toISOString().split('T')[0]}.geojson`);
}

/**
 * Triggers a browser download of the dataset properties as an RFC4180 CSV file.
 */
export function exportDatasetToCsv(payload: OpenDatasetFeaturePayload): void {
  const features = payload.featureCollection.features;
  if (!features || features.length === 0) return;

  // Extract all property keys
  const keysSet = new Set<string>();
  features.forEach(f => {
    if (f.properties) {
      Object.keys(f.properties).forEach(k => keysSet.add(k));
    }
  });
  const headers = Array.from(keysSet);

  const rows = features.map(f => {
    const props = f.properties || {};
    return headers.map(h => {
      const val = props[h];
      if (val === null || val === undefined) return '';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    }).join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, `${payload.datasetId}_${new Date().toISOString().split('T')[0]}.csv`);
}
