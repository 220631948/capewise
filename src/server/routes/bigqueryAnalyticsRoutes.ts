/**
 * ============================================================
 * FILE: src/server/routes/bigqueryAnalyticsRoutes.ts
 * PURPOSE:
 *   Server-owned allowlisted BigQuery analytics handler for
 *   POST /api/analytics/bigquery. Eliminates arbitrary client SQL
 *   execution (CWE-89) and unbounded billing exposure by restricting
 *   requests to named, read-only parameterized OpenStreetMap query
 *   templates with strict parameter validation and BigQuery job caps.
 *
 * RESPONSIBILITIES:
 *   - Maintain the server-side allowlist of named read-only BigQuery SQL templates
 *   - Validate templateId and typed parameter bounds (rejecting raw SQL and unknown keys with HTTP 400)
 *   - Enforce BigQuery job guardrails (maximumBytesBilled, useLegacySql: false, parameterMode: 'NAMED')
 *   - Provide template-keyed Cape Town OSM simulator fallback when BigQuery credentials are absent
 *
 * ARCHITECTURE ROLE:
 *   Express handler factory mounted in server.ts behind geminiLimiter and
 *   adminRequireRole(['super_admin', 'tenant_admin']).
 *
 * KEY ELEMENTS:
 *   - BIGQUERY_ANALYTICS_TEMPLATES: Server-owned read-only SQL allowlist
 *   - BIGQUERY_MAX_BYTES_BILLED: Billing cap passed to createQueryJob ('100000000' = 100 MB)
 *   - validateBigQueryTemplateRequest(): Strict input validator returning typed params or 400 error
 *   - createBigQueryAnalyticsHandler(): Express RequestHandler factory
 *
 * DEPENDENCIES:
 *   - express (Request, Response, RequestHandler)
 *   - @google-cloud/bigquery (BigQuery)
 *
 * DATA FLOW:
 *   Input: POST JSON { templateId: string, params?: { limit?: number } }
 *   Output: JSON { rows, simulated, ... } or HTTP 400 on invalid template/params/raw SQL
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to replace free-form req.body.query execution in server.ts
 *     with allowlisted parameterized templates and maximumBytesBilled enforcement.
 *
 * AI AGENT NOTES:
 *   - Never accept raw SQL strings from the client on this endpoint.
 *   - Keep validation ahead of simulator and BigQuery client paths so invalid payloads
 *     fail closed with HTTP 400 regardless of credential state.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import { BigQuery } from '@google-cloud/bigquery';
import { isValidLngLat, NULL_ISLAND_EPSILON_EXACT } from '../../utils/coordinateGuards.ts';

export const BIGQUERY_MAX_BYTES_BILLED = '100000000'; // 100 MB
export const BIGQUERY_MIN_LIMIT = 1;
export const BIGQUERY_MAX_LIMIT = 100;
export const BIGQUERY_MAX_BBOX_SPAN_DEGREES = 2.0;

/**
 * Default Cape Town metropolitan bounding box [minLng, minLat, maxLng, maxLat]
 * in EPSG:4326 used when a caller omits `params.bbox` on Overture Maps templates.
 */
export const DEFAULT_CAPE_TOWN_BBOX: readonly [number, number, number, number] = Object.freeze([
  18.35,
  -34.02,
  18.55,
  -33.85,
]);

export type BigQueryTemplateId =
  | 'cape_town_pois'
  | 'cbd_building_footprints'
  | 'main_roads_transit'
  | 'commercial_retail_zones'
  | 'overture_buildings'
  | 'overture_places'
  | 'overture_divisions'
  | 'overture_addresses';

export type BigQueryAllowedParam = 'limit' | 'bbox';

export interface BigQueryTemplateDefinition {
  readonly id: BigQueryTemplateId;
  readonly title: string;
  readonly datasetFamily: 'osm' | 'overture_maps';
  readonly defaultLimit: number;
  readonly allowedParams: readonly BigQueryAllowedParam[];
  readonly sql: string;
}

const OVERTURE_BBOX_FILTER_SQL = [
  '  bbox.xmax >= @minLng',
  '  AND bbox.xmin <= @maxLng',
  '  AND bbox.ymax >= @minLat',
  '  AND bbox.ymin <= @maxLat',
  '  AND ST_INTERSECTS(',
  '    geometry,',
  '    ST_MAKEPOLYGON(ST_MAKELINE([',
  '      ST_GEOGPOINT(@minLng, @minLat),',
  '      ST_GEOGPOINT(@maxLng, @minLat),',
  '      ST_GEOGPOINT(@maxLng, @maxLat),',
  '      ST_GEOGPOINT(@minLng, @maxLat),',
  '      ST_GEOGPOINT(@minLng, @minLat)',
  '    ]))',
  '  )',
].join('\n');

export const BIGQUERY_ANALYTICS_TEMPLATES: Readonly<Record<BigQueryTemplateId, BigQueryTemplateDefinition>> = Object.freeze({
  cape_town_pois: Object.freeze({
    id: 'cape_town_pois',
    title: 'Cape Town POI Count (Schools & Hospitals)',
    datasetFamily: 'osm',
    defaultLimit: 50,
    allowedParams: ['limit'] as const,
    sql: [
      'SELECT',
      '  osm_id,',
      '  name,',
      '  amenity,',
      '  ST_ASTEXT(geometry) AS geom',
      'FROM `bigquery-public-data.geo_openstreetmap.planet_features`',
      "WHERE amenity IN ('school', 'hospital')",
      '  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 30000)',
      'LIMIT @limit',
    ].join('\n'),
  }),
  cbd_building_footprints: Object.freeze({
    id: 'cbd_building_footprints',
    title: 'High-density Building Footprints (CBD)',
    datasetFamily: 'osm',
    defaultLimit: 50,
    allowedParams: ['limit'] as const,
    sql: [
      'SELECT',
      '  osm_id,',
      '  name,',
      '  building,',
      '  ST_AREA(geometry) AS area_sqm,',
      '  ST_ASTEXT(geometry) AS geom',
      'FROM `bigquery-public-data.geo_openstreetmap.planet_features`',
      'WHERE building IS NOT NULL',
      '  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 10000)',
      'ORDER BY area_sqm DESC',
      'LIMIT @limit',
    ].join('\n'),
  }),
  main_roads_transit: Object.freeze({
    id: 'main_roads_transit',
    title: 'Main Roads & Transit Networks',
    datasetFamily: 'osm',
    defaultLimit: 100,
    allowedParams: ['limit'] as const,
    sql: [
      'SELECT',
      '  osm_id,',
      '  name,',
      '  highway,',
      '  ST_ASTEXT(geometry) AS geom',
      'FROM `bigquery-public-data.geo_openstreetmap.planet_features`',
      "WHERE highway IN ('motorway', 'primary', 'secondary')",
      '  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 30000)',
      'LIMIT @limit',
    ].join('\n'),
  }),
  commercial_retail_zones: Object.freeze({
    id: 'commercial_retail_zones',
    title: 'Commercial Retail Zone Points',
    datasetFamily: 'osm',
    defaultLimit: 50,
    allowedParams: ['limit'] as const,
    sql: [
      'SELECT',
      '  osm_id,',
      '  name,',
      '  building,',
      '  shop,',
      '  ST_ASTEXT(geometry) AS geom',
      'FROM `bigquery-public-data.geo_openstreetmap.planet_features`',
      'WHERE shop IS NOT NULL',
      '  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 30000)',
      'LIMIT @limit',
    ].join('\n'),
  }),
  overture_buildings: Object.freeze({
    id: 'overture_buildings',
    title: 'Overture Maps Building Footprints (EPSG:4326)',
    datasetFamily: 'overture_maps',
    defaultLimit: 50,
    allowedParams: ['limit', 'bbox'] as const,
    sql: [
      'SELECT',
      '  id,',
      '  names.primary AS name,',
      '  subtype,',
      '  class,',
      '  height,',
      '  num_floors,',
      '  ST_AREA(geometry) AS area_sqm,',
      '  ST_ASTEXT(geometry) AS geom,',
      '  ST_Y(ST_CENTROID(geometry)) AS lat,',
      '  ST_X(ST_CENTROID(geometry)) AS lng',
      'FROM `bigquery-public-data.overture_maps.building`',
      'WHERE',
      OVERTURE_BBOX_FILTER_SQL,
      'ORDER BY area_sqm DESC',
      'LIMIT @limit',
    ].join('\n'),
  }),
  overture_places: Object.freeze({
    id: 'overture_places',
    title: 'Overture Maps Places & POIs (EPSG:4326)',
    datasetFamily: 'overture_maps',
    defaultLimit: 50,
    allowedParams: ['limit', 'bbox'] as const,
    sql: [
      'SELECT',
      '  id,',
      '  names.primary AS name,',
      '  categories.primary AS category,',
      '  confidence,',
      '  ST_ASTEXT(geometry) AS geom,',
      '  ST_Y(geometry) AS lat,',
      '  ST_X(geometry) AS lng',
      'FROM `bigquery-public-data.overture_maps.place`',
      'WHERE',
      OVERTURE_BBOX_FILTER_SQL,
      'ORDER BY confidence DESC',
      'LIMIT @limit',
    ].join('\n'),
  }),
  overture_divisions: Object.freeze({
    id: 'overture_divisions',
    title: 'Overture Maps Administrative Divisions (EPSG:4326)',
    datasetFamily: 'overture_maps',
    defaultLimit: 50,
    allowedParams: ['limit', 'bbox'] as const,
    sql: [
      'SELECT',
      '  id,',
      '  names.primary AS name,',
      '  subtype,',
      '  class,',
      '  country,',
      '  region,',
      '  ST_AREA(geometry) AS area_sqm,',
      '  ST_ASTEXT(geometry) AS geom,',
      '  ST_Y(ST_CENTROID(geometry)) AS lat,',
      '  ST_X(ST_CENTROID(geometry)) AS lng',
      'FROM `bigquery-public-data.overture_maps.division_area`',
      'WHERE',
      OVERTURE_BBOX_FILTER_SQL,
      'ORDER BY area_sqm DESC',
      'LIMIT @limit',
    ].join('\n'),
  }),
  overture_addresses: Object.freeze({
    id: 'overture_addresses',
    title: 'Overture Maps Address Points (EPSG:4326)',
    datasetFamily: 'overture_maps',
    defaultLimit: 50,
    allowedParams: ['limit', 'bbox'] as const,
    sql: [
      'SELECT',
      '  id,',
      '  number,',
      '  street,',
      '  postcode,',
      '  country,',
      '  ST_ASTEXT(geometry) AS geom,',
      '  ST_Y(geometry) AS lat,',
      '  ST_X(geometry) AS lng',
      'FROM `bigquery-public-data.overture_maps.address`',
      'WHERE',
      OVERTURE_BBOX_FILTER_SQL,
      'LIMIT @limit',
    ].join('\n'),
  }),
});

export interface ValidatedBigQueryParams {
  limit: number;
  minLng?: number;
  minLat?: number;
  maxLng?: number;
  maxLat?: number;
}

export interface ValidatedBigQueryRequest {
  template: BigQueryTemplateDefinition;
  params: ValidatedBigQueryParams;
  bbox?: [number, number, number, number];
}

export type BigQueryValidationResult =
  | { ok: true; value: ValidatedBigQueryRequest }
  | { ok: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateBboxParam(
  rawBbox: unknown,
): { ok: true; bbox: [number, number, number, number] } | { ok: false; error: string } {
  if (!Array.isArray(rawBbox) || rawBbox.length !== 4) {
    return {
      ok: false,
      error: 'Parameter "bbox" must be a 4-element EPSG:4326 array [minLng, minLat, maxLng, maxLat].',
    };
  }
  const [minLng, minLat, maxLng, maxLat] = rawBbox;
  if (
    typeof minLng !== 'number' ||
    typeof minLat !== 'number' ||
    typeof maxLng !== 'number' ||
    typeof maxLat !== 'number' ||
    !Number.isFinite(minLng) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLng) ||
    !Number.isFinite(maxLat)
  ) {
    return {
      ok: false,
      error: 'Parameter "bbox" coordinates must be finite numbers in EPSG:4326 [minLng, minLat, maxLng, maxLat].',
    };
  }
  if (
    !isValidLngLat(minLng, minLat, NULL_ISLAND_EPSILON_EXACT) ||
    !isValidLngLat(maxLng, maxLat, NULL_ISLAND_EPSILON_EXACT)
  ) {
    return {
      ok: false,
      error: 'Parameter "bbox" contains out-of-range WGS84 coordinates or Null Island [0, 0].',
    };
  }
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (!isValidLngLat(centerLng, centerLat, NULL_ISLAND_EPSILON_EXACT)) {
    return {
      ok: false,
      error: 'Parameter "bbox" center resolves to Null Island [0, 0] and is rejected.',
    };
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    return {
      ok: false,
      error: 'Parameter "bbox" must satisfy minLng < maxLng and minLat < maxLat.',
    };
  }
  if (
    maxLng - minLng > BIGQUERY_MAX_BBOX_SPAN_DEGREES ||
    maxLat - minLat > BIGQUERY_MAX_BBOX_SPAN_DEGREES
  ) {
    return {
      ok: false,
      error: `Parameter "bbox" span exceeds the maximum ${BIGQUERY_MAX_BBOX_SPAN_DEGREES}° limit per dimension to keep BigQuery bytes scanned bounded.`,
    };
  }
  return { ok: true, bbox: [minLng, minLat, maxLng, maxLat] };
}

export function validateBigQueryTemplateRequest(body: unknown): BigQueryValidationResult {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object with a valid templateId.' };
  }

  if (Object.prototype.hasOwnProperty.call(body, 'query')) {
    return {
      ok: false,
      error: 'Raw SQL queries are not permitted. Provide an allowlisted templateId instead.',
    };
  }

  const rawTemplateId = body.templateId;
  if (
    typeof rawTemplateId !== 'string' ||
    !Object.prototype.hasOwnProperty.call(BIGQUERY_ANALYTICS_TEMPLATES, rawTemplateId)
  ) {
    return {
      ok: false,
      error: 'Invalid or unknown templateId. Must match an allowlisted BigQuery analytics template.',
    };
  }

  const template = BIGQUERY_ANALYTICS_TEMPLATES[rawTemplateId as BigQueryTemplateId];
  const rawParams = body.params;

  let paramsObj: Record<string, unknown> = {};
  if (rawParams !== undefined) {
    if (!isPlainObject(rawParams)) {
      return { ok: false, error: 'Parameter "params" must be a JSON object when provided.' };
    }
    paramsObj = rawParams;
  }
  const allowedKeys = new Set<string>(template.allowedParams);
  for (const key of Object.keys(paramsObj)) {
    if (!allowedKeys.has(key)) {
      return {
        ok: false,
        error: `Unknown parameter "${key}" for template "${template.id}".`,
      };
    }
  }

  let limit = template.defaultLimit;
  if (Object.prototype.hasOwnProperty.call(paramsObj, 'limit') && paramsObj.limit !== undefined) {
    const candidate = paramsObj.limit;
    if (
      typeof candidate !== 'number' ||
      !Number.isInteger(candidate) ||
      candidate < BIGQUERY_MIN_LIMIT ||
      candidate > BIGQUERY_MAX_LIMIT
    ) {
      return {
        ok: false,
        error: `Parameter "limit" must be an integer between ${BIGQUERY_MIN_LIMIT} and ${BIGQUERY_MAX_LIMIT}.`,
      };
    }
    limit = candidate;
  }

  const validatedParams: ValidatedBigQueryParams = { limit };
  let validatedBbox: [number, number, number, number] | undefined;

  if (allowedKeys.has('bbox')) {
    if (Object.prototype.hasOwnProperty.call(paramsObj, 'bbox') && paramsObj.bbox !== undefined) {
      const bboxCheck = validateBboxParam(paramsObj.bbox);
      if ('error' in bboxCheck) {
        return { ok: false, error: bboxCheck.error };
      }
      validatedBbox = bboxCheck.bbox;
    } else {
      validatedBbox = [...DEFAULT_CAPE_TOWN_BBOX];
    }
    validatedParams.minLng = validatedBbox[0];
    validatedParams.minLat = validatedBbox[1];
    validatedParams.maxLng = validatedBbox[2];
    validatedParams.maxLat = validatedBbox[3];
  }

  return {
    ok: true,
    value: {
      template,
      params: validatedParams,
      ...(validatedBbox ? { bbox: validatedBbox } : {}),
    },
  };
}

export interface SimulatedOsmRow {
  osm_id: string;
  name: string;
  amenity?: string;
  building?: string;
  highway?: string;
  shop?: string;
  area_sqm?: number;
  geom: string;
  lat: number;
  lng: number;
  feature_type: string;
}

const SIMULATED_CAPE_TOWN_ROWS: readonly SimulatedOsmRow[] = [
  {
    osm_id: '42398402',
    name: 'Cape Town Station Hub',
    amenity: 'transit_station',
    highway: 'primary',
    geom: 'POINT(18.4241 -33.9249)',
    lat: -33.9249,
    lng: 18.4241,
    feature_type: 'Rail/Bus Interchange',
  },
  {
    osm_id: '90842031',
    name: 'Groote Schuur Academic Hospital',
    amenity: 'hospital',
    building: 'hospital',
    area_sqm: 48200,
    geom: 'POINT(18.4628 -33.9416)',
    lat: -33.9416,
    lng: 18.4628,
    feature_type: 'Medical/Emergency',
  },
  {
    osm_id: '12984920',
    name: 'Bree Street Commercial Strip',
    amenity: 'commercial',
    building: 'commercial',
    shop: 'department_store',
    area_sqm: 14500,
    geom: 'POINT(18.4192 -33.9221)',
    lat: -33.9221,
    lng: 18.4192,
    feature_type: 'Retail/Offices',
  },
  {
    osm_id: '49320492',
    name: 'Herzlia High School Campus',
    amenity: 'school',
    building: 'school',
    area_sqm: 18900,
    geom: 'POINT(18.4132 -33.9351)',
    lat: -33.9351,
    lng: 18.4132,
    feature_type: 'Educational',
  },
  {
    osm_id: '28304920',
    name: 'V&A Waterfront Marina',
    amenity: 'tourism_harbor',
    building: 'commercial',
    shop: 'mall',
    area_sqm: 64100,
    geom: 'POINT(18.4208 -33.9036)',
    lat: -33.9036,
    lng: 18.4208,
    feature_type: 'Mixed Use/Commercial',
  },
  {
    osm_id: '89324021',
    name: 'N1 Foreshore Arterial',
    highway: 'motorway',
    geom: 'POINT(18.4310 -33.9185)',
    lat: -33.9185,
    lng: 18.4310,
    feature_type: 'Primary Corridor',
  },
  {
    osm_id: '54203941',
    name: 'Gardens Shopping Centre',
    amenity: 'shopping_mall',
    building: 'retail',
    shop: 'mall',
    area_sqm: 22400,
    geom: 'POINT(18.4279 -33.9318)',
    lat: -33.9318,
    lng: 18.4279,
    feature_type: 'Retail Core',
  },
];

export interface SimulatedOvertureRow {
  id: string;
  name?: string;
  subtype?: string;
  class?: string;
  category?: string;
  confidence?: number;
  height?: number;
  num_floors?: number;
  area_sqm?: number;
  number?: string;
  street?: string;
  postcode?: string;
  country?: string;
  region?: string;
  geom: string;
  lat: number;
  lng: number;
}

const SIMULATED_OVERTURE_BUILDINGS: readonly SimulatedOvertureRow[] = [
  {
    id: 'ovt-bld-ct-001',
    name: 'Cape Town Civic Centre Tower',
    subtype: 'civic',
    class: 'civic',
    height: 98,
    num_floors: 26,
    area_sqm: 18400,
    geom: 'POLYGON((18.4282 -33.9218, 18.4294 -33.9218, 18.4294 -33.9206, 18.4282 -33.9206, 18.4282 -33.9218))',
    lat: -33.9212,
    lng: 18.4288,
  },
  {
    id: 'ovt-bld-ct-002',
    name: 'Portside Tower Foreshore',
    subtype: 'commercial',
    class: 'office',
    height: 139,
    num_floors: 32,
    area_sqm: 14200,
    geom: 'POLYGON((18.4220 -33.9182, 18.4232 -33.9182, 18.4232 -33.9171, 18.4220 -33.9171, 18.4220 -33.9182))',
    lat: -33.9176,
    lng: 18.4226,
  },
];

const SIMULATED_OVERTURE_PLACES: readonly SimulatedOvertureRow[] = [
  {
    id: 'ovt-plc-ct-001',
    name: 'Zeitz MOCAA Silo District',
    category: 'museum',
    confidence: 0.97,
    geom: 'POINT(18.4227 -33.9086)',
    lat: -33.9086,
    lng: 18.4227,
  },
  {
    id: 'ovt-plc-ct-002',
    name: 'Greenmarket Square',
    category: 'plaza',
    confidence: 0.94,
    geom: 'POINT(18.4202 -33.9232)',
    lat: -33.9232,
    lng: 18.4202,
  },
];

const SIMULATED_OVERTURE_DIVISIONS: readonly SimulatedOvertureRow[] = [
  {
    id: 'ovt-div-ct-001',
    name: 'City of Cape Town Metropolitan Municipality',
    subtype: 'county',
    class: 'land',
    country: 'ZA',
    region: 'ZA-WC',
    area_sqm: 2461000000,
    geom: 'POLYGON((18.307 -34.358, 19.005 -34.358, 19.005 -33.471, 18.307 -33.471, 18.307 -34.358))',
    lat: -33.9249,
    lng: 18.4241,
  },
  {
    id: 'ovt-div-ct-002',
    name: 'Green Point',
    subtype: 'neighborhood',
    class: 'land',
    country: 'ZA',
    region: 'ZA-WC',
    area_sqm: 3120000,
    geom: 'POLYGON((18.401 -33.914, 18.419 -33.914, 18.419 -33.901, 18.401 -33.901, 18.401 -33.914))',
    lat: -33.908,
    lng: 18.411,
  },
];

const SIMULATED_OVERTURE_ADDRESSES: readonly SimulatedOvertureRow[] = [
  {
    id: 'ovt-adr-ct-001',
    number: '12',
    street: 'Hertzog Boulevard',
    postcode: '8001',
    country: 'ZA',
    geom: 'POINT(18.4288 -33.9212)',
    lat: -33.9212,
    lng: 18.4288,
  },
  {
    id: 'ovt-adr-ct-002',
    number: '42',
    street: 'Somerset Road',
    postcode: '8005',
    country: 'ZA',
    geom: 'POINT(18.4110 -33.9080)',
    lat: -33.908,
    lng: 18.411,
  },
];

function filterByBbox<T extends { lng: number; lat: number }>(
  rows: readonly T[],
  bbox?: [number, number, number, number],
): T[] {
  if (!bbox) return [...rows];
  const [minLng, minLat, maxLng, maxLat] = bbox;
  return rows.filter(
    (r) => r.lng >= minLng && r.lng <= maxLng && r.lat >= minLat && r.lat <= maxLat,
  );
}

export function getSimulatedRowsForTemplate(
  templateId: BigQueryTemplateId,
  limit: number,
  bbox?: [number, number, number, number],
): Array<SimulatedOsmRow | SimulatedOvertureRow> {
  let rows: Array<SimulatedOsmRow | SimulatedOvertureRow>;
  switch (templateId) {
    case 'cape_town_pois':
      rows = SIMULATED_CAPE_TOWN_ROWS.filter(
        (r) => r.amenity === 'school' || r.amenity === 'hospital',
      );
      break;
    case 'cbd_building_footprints':
      rows = SIMULATED_CAPE_TOWN_ROWS
        .filter((r) => Boolean(r.building))
        .sort((a, b) => (b.area_sqm ?? 0) - (a.area_sqm ?? 0));
      break;
    case 'main_roads_transit':
      rows = SIMULATED_CAPE_TOWN_ROWS.filter(
        (r) => Boolean(r.highway) || r.amenity === 'transit_station',
      );
      break;
    case 'commercial_retail_zones':
      rows = SIMULATED_CAPE_TOWN_ROWS.filter((r) => Boolean(r.shop));
      break;
    case 'overture_buildings':
      rows = filterByBbox(SIMULATED_OVERTURE_BUILDINGS, bbox);
      break;
    case 'overture_places':
      rows = filterByBbox(SIMULATED_OVERTURE_PLACES, bbox);
      break;
    case 'overture_divisions':
      rows = filterByBbox(SIMULATED_OVERTURE_DIVISIONS, bbox);
      break;
    case 'overture_addresses':
      rows = filterByBbox(SIMULATED_OVERTURE_ADDRESSES, bbox);
      break;
  }
  return rows.slice(0, limit);
}

export interface BigQueryClientLike {
  createQueryJob(options: {
    query: string;
    params: Record<string, unknown>;
    parameterMode: 'NAMED';
    useLegacySql: false;
    maximumBytesBilled: string;
  }): Promise<[{ getQueryResults(): Promise<[unknown[]]> }]>;
}

export interface BigQueryAnalyticsDependencies {
  isAdminInitialized: () => boolean;
  getBigQueryClient: () => BigQueryClientLike | null;
  setBigQueryClient: (client: BigQueryClientLike) => void;
  createBigQueryClient?: () => BigQueryClientLike;
  hasCredentials?: () => boolean;
}

export function createBigQueryAnalyticsHandler(
  deps: BigQueryAnalyticsDependencies,
): RequestHandler {
  const createClient =
    deps.createBigQueryClient ??
    (() => new BigQuery() as unknown as BigQueryClientLike);
  const checkCredentials =
    deps.hasCredentials ??
    (() =>
      Boolean(
        process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.BIGQUERY_PROJECT_ID,
      ));

  return async (req: Request, res: Response) => {
    if (!deps.isAdminInitialized()) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const validation = validateBigQueryTemplateRequest(req.body);
    if ('error' in validation) {
      return res.status(400).json({ error: validation.error });
    }

    const { template, params, bbox } = validation.value;

    if (!checkCredentials()) {
      console.log(
        `[BigQuery Simulator] Running simulated spatial template "${template.id}" for local Cape Town datasets.`,
      );
      const mockRows = getSimulatedRowsForTemplate(template.id, params.limit, bbox);
      return res.json({
        rows: mockRows,
        templateId: template.id,
        simulated: true,
        credentialsMissing: true,
        message:
          'No Cloud BigQuery credentials configured in your environment variables. Using high-fidelity Cape Town simulated database for interactive preview.',
      });
    }

    let client = deps.getBigQueryClient();
    if (!client) {
      try {
        client = createClient();
        deps.setBigQueryClient(client);
      } catch (e) {
        console.warn('BigQuery Client initialization failed, using mock fallback on server.', e);
        return res.json({
          rows: getSimulatedRowsForTemplate(template.id, Math.min(params.limit, 1), bbox),
          templateId: template.id,
          simulated: true,
          connectionFailed: true,
          message:
            'BigQuery failed to initialize due to configuration error. Displaying local simulated data as placeholder.',
        });
      }
    }

    try {
      const options = {
        query: template.sql,
        params: { ...params } as Record<string, unknown>,
        parameterMode: 'NAMED' as const,
        useLegacySql: false as const,
        maximumBytesBilled: BIGQUERY_MAX_BYTES_BILLED,
      };
      const [job] = await client.createQueryJob(options);
      const [rows] = await job.getQueryResults();
      return res.json({ rows, templateId: template.id, simulated: false });
    } catch (err: any) {
      console.error('BigQuery error, falling back to mock results:', err);
      return res.json({
        rows: getSimulatedRowsForTemplate(template.id, Math.min(params.limit, 2), bbox),
        templateId: template.id,
        error: 'BigQuery query failed; showing Cape Town preview fallback.',
        upstreamDetailLogged: true,
        simulated: true,
        queryFailed: true,
        message:
          'Your BigQuery client is instantiated, but the query failed. Showing Cape Town preview fallback.',
      });
    }
  };
}
