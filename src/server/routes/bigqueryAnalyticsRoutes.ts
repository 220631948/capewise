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
 *   - 2026-12-29: Rewrote planet_features SQL templates to extract OSM tags via
 *     UNNEST(all_tags) and return HTTP 502 on live query failures instead of
 *     silent HTTP 200 simulated fallback rows.
 *
 * AI AGENT NOTES:
 *   - Never accept raw SQL strings from the client on this endpoint.
 *   - Keep validation ahead of simulator and BigQuery client paths so invalid payloads
 *     fail closed with HTTP 400 regardless of credential state.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import { BigQuery } from '@google-cloud/bigquery';

export const BIGQUERY_MAX_BYTES_BILLED = '100000000'; // 100 MB
export const BIGQUERY_MIN_LIMIT = 1;
export const BIGQUERY_MAX_LIMIT = 100;

export type BigQueryTemplateId =
  | 'cape_town_pois'
  | 'cbd_building_footprints'
  | 'main_roads_transit'
  | 'commercial_retail_zones';

export interface BigQueryTemplateDefinition {
  readonly id: BigQueryTemplateId;
  readonly title: string;
  readonly defaultLimit: number;
  readonly allowedParams: readonly ['limit'];
  readonly sql: string;
}

export const BIGQUERY_ANALYTICS_TEMPLATES: Readonly<Record<BigQueryTemplateId, BigQueryTemplateDefinition>> = Object.freeze({
  cape_town_pois: Object.freeze({
    id: 'cape_town_pois',
    title: 'Cape Town POI Count (Schools & Hospitals)',
    defaultLimit: 50,
    allowedParams: ['limit'] as const,
    sql: [
      'SELECT',
      '  osm_id,',
      '  feature_type,',
      "  (SELECT t.value FROM UNNEST(all_tags) t WHERE t.key = 'name' LIMIT 1) AS name,",
      "  (SELECT t.value FROM UNNEST(all_tags) t WHERE t.key = 'amenity' LIMIT 1) AS amenity,",
      '  ST_ASTEXT(geometry) AS geom',
      'FROM `bigquery-public-data.geo_openstreetmap.planet_features`',
      'WHERE EXISTS(',
      '  SELECT 1 FROM UNNEST(all_tags) t',
      "  WHERE t.key = 'amenity' AND t.value IN ('school', 'hospital')",
      ')',
      '  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 30000)',
      'LIMIT @limit',
    ].join('\n'),
  }),
  cbd_building_footprints: Object.freeze({
    id: 'cbd_building_footprints',
    title: 'High-density Building Footprints (CBD)',
    defaultLimit: 50,
    allowedParams: ['limit'] as const,
    sql: [
      'SELECT',
      '  osm_id,',
      '  feature_type,',
      "  (SELECT t.value FROM UNNEST(all_tags) t WHERE t.key = 'name' LIMIT 1) AS name,",
      "  (SELECT t.value FROM UNNEST(all_tags) t WHERE t.key = 'building' LIMIT 1) AS building,",
      '  ST_AREA(geometry) AS area_sqm,',
      '  ST_ASTEXT(geometry) AS geom',
      'FROM `bigquery-public-data.geo_openstreetmap.planet_features`',
      'WHERE EXISTS(',
      '  SELECT 1 FROM UNNEST(all_tags) t',
      "  WHERE t.key = 'building' AND t.value IS NOT NULL",
      ')',
      '  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 10000)',
      'ORDER BY area_sqm DESC',
      'LIMIT @limit',
    ].join('\n'),
  }),
  main_roads_transit: Object.freeze({
    id: 'main_roads_transit',
    title: 'Main Roads & Transit Networks',
    defaultLimit: 100,
    allowedParams: ['limit'] as const,
    sql: [
      'SELECT',
      '  osm_id,',
      '  feature_type,',
      "  (SELECT t.value FROM UNNEST(all_tags) t WHERE t.key = 'name' LIMIT 1) AS name,",
      "  (SELECT t.value FROM UNNEST(all_tags) t WHERE t.key = 'highway' LIMIT 1) AS highway,",
      '  ST_ASTEXT(geometry) AS geom',
      'FROM `bigquery-public-data.geo_openstreetmap.planet_features`',
      'WHERE EXISTS(',
      '  SELECT 1 FROM UNNEST(all_tags) t',
      "  WHERE t.key = 'highway' AND t.value IN ('motorway', 'primary', 'secondary')",
      ')',
      '  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 30000)',
      'LIMIT @limit',
    ].join('\n'),
  }),
  commercial_retail_zones: Object.freeze({
    id: 'commercial_retail_zones',
    title: 'Commercial Retail Zone Points',
    defaultLimit: 50,
    allowedParams: ['limit'] as const,
    sql: [
      'SELECT',
      '  osm_id,',
      '  feature_type,',
      "  (SELECT t.value FROM UNNEST(all_tags) t WHERE t.key = 'name' LIMIT 1) AS name,",
      "  (SELECT t.value FROM UNNEST(all_tags) t WHERE t.key = 'building' LIMIT 1) AS building,",
      "  (SELECT t.value FROM UNNEST(all_tags) t WHERE t.key = 'shop' LIMIT 1) AS shop,",
      '  ST_ASTEXT(geometry) AS geom',
      'FROM `bigquery-public-data.geo_openstreetmap.planet_features`',
      'WHERE EXISTS(',
      '  SELECT 1 FROM UNNEST(all_tags) t',
      "  WHERE t.key = 'shop' AND t.value IS NOT NULL",
      ')',
      '  AND ST_DWITHIN(geometry, ST_GEOGPOINT(18.4241, -33.9249), 30000)',
      'LIMIT @limit',
    ].join('\n'),
  }),
});

export interface ValidatedBigQueryRequest {
  template: BigQueryTemplateDefinition;
  params: { limit: number };
}

export type BigQueryValidationResult =
  | { ok: true; value: ValidatedBigQueryRequest }
  | { ok: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

  return {
    ok: true,
    value: {
      template,
      params: { limit },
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

export function getSimulatedRowsForTemplate(
  templateId: BigQueryTemplateId,
  limit: number,
): SimulatedOsmRow[] {
  let rows: SimulatedOsmRow[];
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

    const { template, params } = validation.value;

    if (!checkCredentials()) {
      console.log(
        `[BigQuery Simulator] Running simulated spatial template "${template.id}" for local Cape Town OSM datasets.`,
      );
      const mockRows = getSimulatedRowsForTemplate(template.id, params.limit);
      return res.json({
        rows: mockRows,
        templateId: template.id,
        simulated: true,
        credentialsMissing: true,
        message:
          'No Cloud BigQuery credentials configured in your environment variables. Using high-fidelity Cape Town OpenStreetMap simulated database for interactive preview.',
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
          rows: getSimulatedRowsForTemplate(template.id, Math.min(params.limit, 1)),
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
        params,
        parameterMode: 'NAMED' as const,
        useLegacySql: false as const,
        maximumBytesBilled: BIGQUERY_MAX_BYTES_BILLED,
      };
      const [job] = await client.createQueryJob(options);
      const [rows] = await job.getQueryResults();
      return res.json({ rows, templateId: template.id, simulated: false });
    } catch (err: unknown) {
      console.error('[BigQuery] Query execution failed:', err);
      return res.status(502).json({
        rows: [],
        templateId: template.id,
        simulated: false,
        queryFailed: true,
        upstreamDetailLogged: true,
        error: 'Unable to execute BigQuery analytics query. Please try again later.',
      });
    }
  };
}
