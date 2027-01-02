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
 *   - 2027-01-01: Parsed non-2xx /api/proxy JSON error envelopes and X-Capewise-Upstream-Error-Code headers in queryOpenDatasetTable, queryOpenDatasetGeoJson, and searchLiveArcGisHub; added AbortSignal support and typed OpenDataQueryError throwing to searchLiveArcGisHub.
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
import {
  COCT_AGOL_LAYERS,
  COCT_AGOL_SERVICES_CATALOG_URL,
  COCT_ODP_LAYERS,
  WCG_SERVICES,
  coctAgolFeatureServer,
} from '@/registry/gisEndpoints';

export type OpenDataQueryErrorCode =
  | 'HTTP_ERROR'
  | 'UPSTREAM_ERROR'
  | 'INVALID_RESPONSE'
  | 'NETWORK_ERROR';

export class OpenDataQueryError extends Error {
  readonly code: OpenDataQueryErrorCode;
  readonly datasetId: string;
  readonly status?: number;
  readonly arcgisCode?: number;
  readonly details?: string[];
  readonly cause?: unknown;

  constructor(
    message: string,
    options: {
      code: OpenDataQueryErrorCode;
      datasetId: string;
      status?: number;
      arcgisCode?: number;
      details?: string[];
      cause?: unknown;
    },
  ) {
    super(message);
    this.name = 'OpenDataQueryError';
    this.code = options.code;
    this.datasetId = options.datasetId;
    this.status = options.status;
    this.arcgisCode = options.arcgisCode;
    this.details = options.details;
    this.cause = options.cause;
  }
}

export { OpenDataQueryError as OpenDatasetQueryError };
export type OpenDatasetQueryErrorCode = OpenDataQueryErrorCode;

const UPSTREAM_ERROR_CODE_HEADER = 'X-Capewise-Upstream-Error-Code';
const LIVE_CATALOG_DATASET_ID = 'cct-live-arcgis-catalog';

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(
    signal?.aborted ||
      (error instanceof Error && error.name === 'AbortError') ||
      (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError'),
  );
}

function parseUpstreamErrorCodeHeader(res: Response): number | undefined {
  const raw =
    res.headers?.get?.(UPSTREAM_ERROR_CODE_HEADER) ??
    res.headers?.get?.(UPSTREAM_ERROR_CODE_HEADER.toLowerCase());
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

async function tryParseJsonBody(res: Response): Promise<unknown | null> {
  try {
    const text = await res.text();
    if (!text || !text.trim()) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractArcGisUpstreamError(
  data: unknown,
  res: Response,
  datasetId: string,
  contextLabel: string,
): OpenDataQueryError | null {
  const headerCode = parseUpstreamErrorCodeHeader(res);
  const hasUpstreamHeader = Boolean(
    res.headers?.get?.(UPSTREAM_ERROR_CODE_HEADER) ??
      res.headers?.get?.(UPSTREAM_ERROR_CODE_HEADER.toLowerCase()),
  );

  if (data && typeof data === 'object' && 'error' in data && (data as { error?: unknown }).error) {
    const rawError = (data as { error: unknown }).error;
    if (typeof rawError === 'object' && rawError !== null) {
      const arcErr = rawError as { code?: unknown; message?: unknown; details?: unknown };
      const arcgisCode = typeof arcErr.code === 'number' ? arcErr.code : headerCode;
      const details = Array.isArray(arcErr.details)
        ? arcErr.details.filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
        : [];
      const detailSuffix = details.length > 0 ? ` (${details.join('; ')})` : '';
      const baseMessage =
        typeof arcErr.message === 'string' && arcErr.message.trim().length > 0
          ? arcErr.message.trim()
          : 'Unknown ArcGIS error';
      const codeLabel = arcgisCode !== undefined ? ` [${arcgisCode}]` : '';

      return new OpenDataQueryError(
        `Upstream service error for "${contextLabel}"${codeLabel}: ${baseMessage}${detailSuffix}`,
        {
          code: 'UPSTREAM_ERROR',
          datasetId,
          status: arcgisCode ?? res.status,
          arcgisCode,
          details: details.length > 0 ? details : undefined,
        },
      );
    }

    if (typeof rawError === 'string' && rawError.trim().length > 0 && (res.ok || hasUpstreamHeader)) {
      const codeLabel = headerCode !== undefined ? ` [${headerCode}]` : '';
      return new OpenDataQueryError(
        `Upstream service error for "${contextLabel}"${codeLabel}: ${rawError.trim()}`,
        {
          code: 'UPSTREAM_ERROR',
          datasetId,
          status: headerCode ?? res.status,
          arcgisCode: headerCode,
        },
      );
    }
  }

  if (!res.ok && hasUpstreamHeader) {
    const codeLabel = headerCode !== undefined ? ` [${headerCode}]` : '';
    return new OpenDataQueryError(
      `Upstream service error for "${contextLabel}"${codeLabel}: HTTP ${res.status}${res.statusText ? ` (${res.statusText})` : ''}`,
      {
        code: 'UPSTREAM_ERROR',
        datasetId,
        status: headerCode ?? res.status,
        arcgisCode: headerCode,
      },
    );
  }

  return null;
}

function extractHttpErrorDetail(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as { error?: unknown; message?: unknown };
  if (typeof record.error === 'string' && record.error.trim().length > 0) {
    return record.error.trim();
  }
  if (typeof record.message === 'string' && record.message.trim().length > 0) {
    return record.message.trim();
  }
  return null;
}

export const CURATED_OPEN_DATASETS: OpenDatasetItem[] = [
  {
    id: 'cct-land-parcels',
    title: 'Cadastral Land Parcels (Erf Boundaries)',
    category: 'cadastre',
    description: 'Statutory municipal land parcels and Erf boundaries across the City of Cape Town metropolitan region.',
    serviceUrl: COCT_AGOL_LAYERS.property.serviceUrl,
    layerId: COCT_AGOL_LAYERS.property.layerId,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Corporate GIS Cadastre',
    updateCycle: 'Bi-Weekly',
    license: 'City of Cape Town Open Data Policy',
    color: '#0e98d9', // primary-500 ocean blue
    recordCountEstimate: '900,000+ parcels',
    featured: true,
    tags: ['cadastre', 'erf', 'parcels', 'property', 'boundary'],
    keyFields: ['STR_NAME', 'PRTY_NMBR', 'OFC_SBRB_NAME', 'SG26_CODE', 'ZONING', 'SUB_CNCL_NMBR'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-zoning-dms',
    title: 'Zoning Scheme (DMS Base)',
    category: 'zoning',
    description: 'Statutory Development Management Scheme (DMS) zoning regulations, primary rights, and allowable floor space categories.',
    serviceUrl: COCT_AGOL_LAYERS.zoning.serviceUrl,
    layerId: COCT_AGOL_LAYERS.zoning.layerId,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Spatial Planning & Environment',
    updateCycle: 'Monthly',
    license: 'City of Cape Town Open Data Policy',
    color: '#8b5cf6', // purple zoning
    recordCountEstimate: '850,000+ zones',
    featured: true,
    tags: ['zoning', 'dms', 'planning', 'land-use', 'density'],
    keyFields: ['INT_ZONE_CODE', 'INT_ZONE_DESC', 'INT_ZONE_VALUE', 'SG26_CODE'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-valuations-2022-2025',
    title: 'Municipal Valuations Roll (GV2022 vs GV2025)',
    category: 'valuation',
    description: 'Official general valuation comparisons by suburb, showing median residential land and building extent and statutory tax valuations.',
    serviceUrl: COCT_AGOL_LAYERS.valuations2022_2025.serviceUrl,
    layerId: COCT_AGOL_LAYERS.valuations2022_2025.layerId,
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
    serviceUrl: COCT_AGOL_LAYERS.treeCanopies.serviceUrl,
    layerId: COCT_AGOL_LAYERS.treeCanopies.layerId,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Environmental Management',
    updateCycle: 'Triennial',
    license: 'City of Cape Town Open Data Policy',
    color: '#15803d', // fynbos green
    recordCountEstimate: '450,000 canopy features',
    featured: true,
    tags: ['trees', 'environmental', 'canopy', 'climate', 'greenery'],
    keyFields: ['OBJECTID', 'Shape__Area', 'Shape__Length'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-wetlands',
    title: 'Wetlands and Aquatic Biodiversity',
    category: 'environmental',
    description: 'Delineated freshwater ecosystems, wetland buffers, and critical aquatic ecological support areas.',
    serviceUrl: COCT_AGOL_LAYERS.wetlands.serviceUrl,
    layerId: COCT_AGOL_LAYERS.wetlands.layerId,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Biodiversity Management Branch',
    updateCycle: 'Annual',
    license: 'CC-BY-4.0',
    color: '#0284c7', // sky blue
    recordCountEstimate: '12,500 wetland zones',
    featured: true,
    tags: ['wetlands', 'biodiversity', 'water', 'conservation', 'buffer'],
    keyFields: ['WETLAND_TY', 'ATTRIBUTE', 'ACRES', 'Shape__Area'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-building-plans',
    title: 'Building Plan Approvals (2014-2025)',
    category: 'infrastructure',
    description: 'Historical and current residential, commercial, and industrial building plan submissions and approvals by subcouncil.',
    serviceUrl: COCT_AGOL_LAYERS.buildingPlans.serviceUrl,
    layerId: COCT_AGOL_LAYERS.buildingPlans.layerId,
    geometryType: 'table',
    attribution: 'City of Cape Town — Development Management',
    updateCycle: 'Monthly',
    license: 'City of Cape Town Open Data Policy',
    color: '#f59e0b', // amber
    recordCountEstimate: '180,000 approval records',
    featured: false,
    tags: ['building-plans', 'approvals', 'development', 'construction'],
    keyFields: ['Plan_Category__', 'Sub_council', 'Building_Work_Value', 'Approval_Date', 'Suburb'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-service-requests',
    title: 'C3 Municipal Service Requests & Maintenance',
    category: 'services',
    description: 'Public notifications and service dispatch logs for roads, stormwater, water leaks, electricity outages, and solid waste.',
    serviceUrl: COCT_AGOL_LAYERS.serviceRequests.serviceUrl,
    layerId: COCT_AGOL_LAYERS.serviceRequests.layerId,
    geometryType: 'table',
    attribution: 'City of Cape Town — C3 Notification System',
    updateCycle: 'Weekly',
    license: 'City of Cape Town Open Data Policy',
    color: '#ef4444', // red
    recordCountEstimate: '320,000 notifications',
    featured: true,
    tags: ['c3', 'maintenance', 'service-requests', 'civic', 'infrastructure'],
    keyFields: ['Notification_type', 'C3_Complaint_Type', 'Suburb', 'Created_On_Date', 'Completed_Date'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-suburb-water-billing',
    title: 'Suburb-Level Water Billing (2021-2026)',
    category: 'services',
    description: 'Monthly potable water consumption and billing aggregates mapped across administrative suburban boundaries.',
    serviceUrl: COCT_AGOL_LAYERS.suburbWaterBilling.serviceUrl,
    layerId: COCT_AGOL_LAYERS.suburbWaterBilling.layerId,
    geometryType: 'table',
    attribution: 'City of Cape Town — Water & Sanitation Directorate',
    updateCycle: 'Monthly',
    license: 'City of Cape Town Open Data Policy',
    color: '#06b6d4', // cyan
    recordCountEstimate: '750 suburbs',
    featured: false,
    tags: ['water', 'billing', 'utilities', 'consumption', 'suburb'],
    keyFields: ['Suburb', 'Quantity', 'Amount', 'Date', 'Billing_Class'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-air-quality-pm10',
    title: 'Air Quality Monitoring Stations (PM10)',
    category: 'environmental',
    description: 'Continuous ambient air quality particulate matter measurements from City of Cape Town atmospheric monitoring stations.',
    serviceUrl: COCT_AGOL_LAYERS.airQualityPm10.serviceUrl,
    layerId: COCT_AGOL_LAYERS.airQualityPm10.layerId,
    geometryType: 'table',
    attribution: 'City of Cape Town — Air Quality Management',
    updateCycle: 'Monthly',
    license: 'City of Cape Town Open Data Policy',
    color: '#6366f1', // indigo
    recordCountEstimate: '18 monitoring stations',
    featured: false,
    tags: ['air-quality', 'pollution', 'pm10', 'health', 'environment'],
    keyFields: ['Date___Time', 'Foreshore_AQM_Site_PM10_ug_m3_S_', 'Goodwood_AQM_Station_PM10_ug_m3_S_', 'Tableview_AQM_Site_PM10_ug_m3_S_'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-myciti-stations',
    title: 'MyCiTi Bus Stations and Stops',
    category: 'infrastructure',
    description: 'Spatial locations of all active MyCiTi Integrated Rapid Transit (IRT) trunk stations, feeder stops, and transport interchanges.',
    serviceUrl: COCT_ODP_LAYERS.mycitiStops.serviceUrl,
    layerId: COCT_ODP_LAYERS.mycitiStops.layerId,
    geometryType: 'point',
    attribution: 'City of Cape Town — Urban Mobility Directorate (MyCiTi)',
    updateCycle: 'Quarterly',
    license: 'City of Cape Town Open Data Policy',
    color: '#ea580c', // orange transit
    recordCountEstimate: '1,450 stops',
    featured: true,
    tags: ['myciti', 'transit', 'bus', 'transport', 'stations', 'mobility'],
    keyFields: ['STOP_NAME', 'STOP_TYPE', 'STOP_STS', 'STOP_DSCR'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-parking-zones',
    title: 'Public Parking Management Zones',
    category: 'infrastructure',
    description: 'Demarcated on-street and off-street municipal managed parking bays, tariff zones, and enforcement perimeters.',
    serviceUrl: COCT_ODP_LAYERS.parkingPt1.serviceUrl,
    layerId: COCT_ODP_LAYERS.parkingPt1.layerId,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Transport Directorate',
    updateCycle: 'Annual',
    license: 'City of Cape Town Open Data Policy',
    color: '#64748b', // slate
    recordCountEstimate: '120 parking zones',
    featured: false,
    tags: ['parking', 'transport', 'tariffs', 'cbd'],
    keyFields: ['PRK_ZONE', 'AREA_HCTR', 'ST', 'CMT'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-health-facilities',
    title: 'City Health Clinics and Care Centers',
    category: 'civic',
    description: 'Municipal community health care clinics, primary healthcare centers, and environmental health offices.',
    serviceUrl: COCT_ODP_LAYERS.health.serviceUrl,
    layerId: COCT_ODP_LAYERS.health.layerId,
    geometryType: 'point',
    attribution: 'City of Cape Town — City Health Directorate',
    updateCycle: 'Annual',
    license: 'City of Cape Town Open Data Policy',
    color: '#e11d48', // rose
    recordCountEstimate: '159 healthcare sites',
    featured: false,
    tags: ['health', 'clinics', 'medical', 'civic', 'social-infrastructure'],
    keyFields: ['NAME', 'TYPE', 'CLS', 'ADR'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-public-libraries',
    title: 'Public Libraries and Knowledge Centers',
    category: 'civic',
    description: 'City of Cape Town municipal public library network, children reading zones, and SmartCape digital access nodes.',
    serviceUrl: COCT_ODP_LAYERS.libraries.serviceUrl,
    layerId: COCT_ODP_LAYERS.libraries.layerId,
    geometryType: 'point',
    attribution: 'City of Cape Town — Library and Information Services',
    updateCycle: 'Annual',
    license: 'City of Cape Town Open Data Policy',
    color: '#059669', // emerald
    recordCountEstimate: '102 libraries',
    featured: false,
    tags: ['libraries', 'education', 'civic', 'smartcape', 'knowledge'],
    keyFields: ['NAME', 'CTGY', 'AREA_SQM', 'MBRS'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'cct-public-parks',
    title: 'Public Parks, Greenbelts and Nature Reserves',
    category: 'civic',
    description: 'Municipal district parks, neighbourhood play parks, conservation greenbelts, and public open recreational spaces.',
    serviceUrl: COCT_ODP_LAYERS.parks.serviceUrl,
    layerId: COCT_ODP_LAYERS.parks.layerId,
    geometryType: 'polygon',
    attribution: 'City of Cape Town — Community Services and Parks',
    updateCycle: 'Bi-Annual',
    license: 'City of Cape Town Open Data Policy',
    color: '#16a34a', // green
    recordCountEstimate: '5,800 park zones',
    featured: true,
    tags: ['parks', 'recreation', 'greenbelt', 'gardens', 'community'],
    keyFields: ['PARK_NAME', 'LU_PARK_TYPE', 'SUB_AREA', 'ACS_ADR'],
    sourcePortal: 'City of Cape Town ODP'
  },
  {
    id: 'wcg-provincial-cadastre',
    title: 'Western Cape Provincial Cadastre & Farms',
    category: 'cadastre',
    description: 'Provincial cadastre covering regional farms, rural agricultural holdings, and peri-urban parcels across the Western Cape.',
    serviceUrl: WCG_SERVICES.planningCadastre.serviceUrl,
    layerId: WCG_SERVICES.planningCadastre.layerId,
    geometryType: 'polygon',
    attribution: 'Western Cape Government — Department of Agriculture',
    updateCycle: 'Quarterly',
    license: 'Western Cape Open Data License',
    color: '#d97706', // amber-600
    recordCountEstimate: '1,200,000 features',
    featured: false,
    tags: ['western-cape', 'farms', 'cadastre', 'agriculture'],
    keyFields: ['PRCL_KEY', 'PRCL_TYPE', 'MUNICNAME', 'DISTRICT_N', 'GEOM_AREA'],
    sourcePortal: 'Western Cape Government'
  },
  {
    id: 'cct-property-disposals',
    title: 'Municipal Property Disposals (2025-2026)',
    category: 'valuation',
    description: 'Public municipal land and asset disposal transactions, auctioned land parcels, and leasehold releases.',
    serviceUrl: COCT_AGOL_LAYERS.propertyDisposals.serviceUrl,
    layerId: COCT_AGOL_LAYERS.propertyDisposals.layerId,
    geometryType: 'table',
    attribution: 'City of Cape Town — Property Management Directorate',
    updateCycle: 'Bi-Annual',
    license: 'Municipal Asset Transfer Regulations',
    color: '#d946ef', // fuchsia
    recordCountEstimate: '450 disposal records',
    featured: false,
    tags: ['disposals', 'auctions', 'land-release', 'transactions', 'deals'],
    keyFields: ['ERF_ERVEN_NO', 'AREA', 'SUBCOUNCIL', 'AUCTION___DIRECT___CALL_FOR_ALT_PROP___VESTING', 'PURCHASE_PRICE__INCL_ESCALATION_WHERE_APPLICABLE_'],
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
  offset?: number;
  orderByFields?: string;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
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

  const queryParams = new URLSearchParams({
    where: whereClause,
    outFields: '*',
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

  let res: Response;
  try {
    res = await fetchImpl(proxyUrl, { signal: options.signal });
  } catch (err) {
    if (isAbortError(err, options.signal)) {
      throw err;
    }
    throw new OpenDataQueryError(
      `Network failure querying dataset "${dataset.title}": ${err instanceof Error ? err.message : 'Unable to reach proxy'}`,
      {
        code: 'NETWORK_ERROR',
        datasetId: dataset.id,
        cause: err,
      },
    );
  }

  if (!res.ok) {
    const errorBody = await tryParseJsonBody(res);
    const upstreamError = extractArcGisUpstreamError(errorBody, res, dataset.id, dataset.title);
    if (upstreamError) {
      throw upstreamError;
    }
    const detail = extractHttpErrorDetail(errorBody);
    const suffix = detail || res.statusText;
    throw new OpenDataQueryError(
      `Municipal open data request failed (HTTP ${res.status}${suffix ? `: ${suffix}` : ''})`,
      { code: 'HTTP_ERROR', datasetId: dataset.id, status: res.status },
    );
  }

  let data: Record<string, unknown> | null;
  try {
    data = (await res.json()) as Record<string, unknown> | null;
  } catch (err) {
    throw new OpenDataQueryError(
      `Invalid JSON payload received for dataset "${dataset.title}"`,
      { code: 'INVALID_RESPONSE', datasetId: dataset.id, cause: err },
    );
  }

  const upstreamError = extractArcGisUpstreamError(data, res, dataset.id, dataset.title);
  if (upstreamError) {
    throw upstreamError;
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

/**
 * Queries an Open Data FeatureServer endpoint via the backend /api/proxy.
 * Enforces EPSG:4326 outSR and rejects Null-Island / invalid geometries for spatial layers,
 * while preserving null-geometry attribute rows and omitting spatial bbox filters for tables.
 * Throws OpenDataQueryError on network errors, non-OK HTTP responses, or ArcGIS error payloads.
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
    if (isAbortError(err, options.signal)) {
      throw err;
    }
    throw new OpenDataQueryError(
      `Network failure querying dataset "${dataset.title}": ${err instanceof Error ? err.message : 'Unable to reach proxy'}`,
      {
        code: 'NETWORK_ERROR',
        datasetId: dataset.id,
        cause: err
      }
    );
  }

  if (res.ok === false) {
    const errorBody = await tryParseJsonBody(res);
    const upstreamError = extractArcGisUpstreamError(errorBody, res, dataset.id, dataset.title);
    if (upstreamError) {
      throw upstreamError;
    }
    const detail = extractHttpErrorDetail(errorBody);
    const suffix = detail || res.statusText;
    throw new OpenDataQueryError(
      `Upstream dataset "${dataset.title}" returned HTTP ${res.status}${suffix ? `: ${suffix}` : ''}`,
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
    throw new OpenDataQueryError(
      `Invalid JSON payload received for dataset "${dataset.title}"`,
      {
        code: 'INVALID_RESPONSE',
        datasetId: dataset.id,
        cause: err
      }
    );
  }

  const upstreamError = extractArcGisUpstreamError(data, res, dataset.id, dataset.title);
  if (upstreamError) {
    throw upstreamError;
  }

  const featureCollection = data as { type?: string; features?: unknown[] } | null;
  if (!featureCollection || featureCollection.type !== 'FeatureCollection' || !Array.isArray(featureCollection.features)) {
    throw new OpenDataQueryError(
      `Unexpected payload format for dataset "${dataset.title}": expected GeoJSON FeatureCollection`,
      {
        code: 'INVALID_RESPONSE',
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

export interface SearchLiveArcGisHubOptions {
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

/**
 * Searches the live City of Cape Town ArcGIS Online organization services catalog.
 * Throws OpenDataQueryError on proxy, upstream, malformed, or network failures,
 * and rethrows AbortError when cancelled via AbortSignal.
 */
export async function searchLiveArcGisHub(
  query: string,
  options?: AbortSignal | SearchLiveArcGisHubOptions,
): Promise<OpenDatasetItem[]> {
  const normalizedOptions: SearchLiveArcGisHubOptions =
    options instanceof AbortSignal
      ? { signal: options }
      : (options ?? {});
  const signal = normalizedOptions.signal;
  const fetchImpl = normalizedOptions.fetchFn ?? fetch;

  const catalogEndpoint = COCT_AGOL_SERVICES_CATALOG_URL;
  const proxyUrl = `/api/proxy?url=${encodeURIComponent(catalogEndpoint)}`;

  let res: Response;
  try {
    res = await fetchImpl(proxyUrl, { signal });
  } catch (err) {
    if (isAbortError(err, signal)) {
      throw err;
    }
    throw new OpenDataQueryError(
      `Unable to reach City of Cape Town live ArcGIS catalog: ${err instanceof Error ? err.message : 'Network error'}`,
      {
        code: 'NETWORK_ERROR',
        datasetId: LIVE_CATALOG_DATASET_ID,
        cause: err,
      },
    );
  }

  if (!res.ok) {
    const errorBody = await tryParseJsonBody(res);
    const upstreamError = extractArcGisUpstreamError(
      errorBody,
      res,
      LIVE_CATALOG_DATASET_ID,
      'City of Cape Town ArcGIS catalog',
    );
    if (upstreamError) {
      throw upstreamError;
    }
    const detail = extractHttpErrorDetail(errorBody);
    const suffix = detail || res.statusText;
    const message =
      res.status === 429
        ? `Live ArcGIS catalog search was rate-limited (HTTP 429${suffix ? `: ${suffix}` : ''}). Please retry shortly.`
        : `Live ArcGIS catalog search failed (HTTP ${res.status}${suffix ? `: ${suffix}` : ''})`;
    throw new OpenDataQueryError(message, {
      code: 'HTTP_ERROR',
      datasetId: LIVE_CATALOG_DATASET_ID,
      status: res.status,
    });
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch (err) {
    throw new OpenDataQueryError(
      'Invalid JSON payload received from City of Cape Town live ArcGIS catalog',
      {
        code: 'INVALID_RESPONSE',
        datasetId: LIVE_CATALOG_DATASET_ID,
        cause: err,
      },
    );
  }

  const upstreamError = extractArcGisUpstreamError(
    data,
    res,
    LIVE_CATALOG_DATASET_ID,
    'City of Cape Town ArcGIS catalog',
  );
  if (upstreamError) {
    throw upstreamError;
  }

  const services =
    data && typeof data === 'object' && 'services' in data
      ? (data as { services?: unknown }).services
      : null;

  if (!Array.isArray(services)) {
    throw new OpenDataQueryError(
      'Unexpected catalog payload from City of Cape Town live ArcGIS directory: missing services list',
      {
        code: 'INVALID_RESPONSE',
        datasetId: LIVE_CATALOG_DATASET_ID,
      },
    );
  }

  const lowerQuery = query.toLowerCase().trim();

  // Filter matching service names
  const matches = services
    .filter((s: { name: string; type: string }) =>
      s.type === 'FeatureServer' && (!lowerQuery || s.name.toLowerCase().includes(lowerQuery))
    )
    .slice(0, 15);

  return matches.map((s: { name: string; url?: string }) => {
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
      serviceUrl: s.url || coctAgolFeatureServer(s.name),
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
