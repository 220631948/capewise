/**
 * ============================================================
 * FILE: src/server/connectors/bigqueryOsmConnector.ts
 * PURPOSE:
 *   Single source of truth for BigQuery OpenStreetMap `planet_features`
 *   Standard SQL builders, strict column/tag allowlists, reusable
 *   `UNNEST(all_tags)` helpers, and billing/parameter guardrails.
 *
 * RESPONSIBILITIES:
 *   - Enforce strict allowlists for top-level `planet_features` columns and OSM tag keys
 *   - Provide reusable `UNNEST(all_tags)` extraction and predicate SQL helpers
 *   - Build all server-owned `planet_features` queries for analytics templates,
 *     area summaries, and planning workspace observatory summaries
 *   - Enforce `maximumBytesBilled`, `useLegacySql: false`, and `parameterMode: 'NAMED'`
 *   - Expose `getAllOsmContractQueries()` for zero-cost `dryRun: true` contract probes
 *
 * ARCHITECTURE ROLE:
 *   Shared server connector consumed by `areaSummaryRoutes.ts`,
 *   `bigqueryAnalyticsRoutes.ts`, `planningWorkspaceRoutes.ts`, and
 *   `scripts/probe-connector-contracts.ts`.
 *
 * KEY ELEMENTS:
 *   - PLANET_FEATURES_TABLE, BIGQUERY_MAX_BYTES_BILLED
 *   - PLANET_FEATURES_ALLOWED_COLUMNS, PLANET_FEATURES_ALLOWED_TAG_KEYS
 *   - osmTagValueExpr(), osmHasTagExpr(), osmTagInExpr(), osmBboxPolygonExpr()
 *   - BIGQUERY_ANALYTICS_TEMPLATES, buildAnalyticsTemplateQuery()
 *   - buildAreaSummaryOsmQuery(), buildPlanningWorkspaceOsmSummaryQuery()
 *   - getAllOsmContractQueries()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript Standard SQL builder)
 *
 * DATA FLOW:
 *   Input: Validated templateId/limit or EPSG:4326 bounding box coordinates
 *   Output: Parameterized BigQuery Standard SQL query options with billing cap
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to eliminate route-by-route `planet_features` schema drift
 *     where routes queried nonexistent top-level `type`, `name`, `amenity`, `building`,
 *     `highway`, and `shop` columns instead of `feature_type` and `UNNEST(all_tags)`.
 * ============================================================
 */

export const PLANET_FEATURES_TABLE =
  'bigquery-public-data.geo_openstreetmap.planet_features' as const;

export const BIGQUERY_MAX_BYTES_BILLED = '100000000'; // 100 MB

/**
 * Verified top-level columns exposed by
 * `bigquery-public-data.geo_openstreetmap.planet_features`.
 */
export const PLANET_FEATURES_ALLOWED_COLUMNS = Object.freeze([
  'feature_type',
  'osm_id',
  'osm_way_id',
  'osm_timestamp',
  'osm_version',
  'geometry',
  'all_tags',
] as const);

export type PlanetFeaturesColumn = (typeof PLANET_FEATURES_ALLOWED_COLUMNS)[number];

const ALLOWED_COLUMN_SET = new Set<string>(PLANET_FEATURES_ALLOWED_COLUMNS);

/**
 * Allowlisted OSM `all_tags` keys permitted in server-generated SQL expressions.
 */
export const PLANET_FEATURES_ALLOWED_TAG_KEYS = Object.freeze([
  'name',
  'amenity',
  'building',
  'highway',
  'shop',
  'landuse',
  'leisure',
  'natural',
  'public_transport',
] as const);

export type PlanetFeaturesTagKey = (typeof PLANET_FEATURES_ALLOWED_TAG_KEYS)[number];

const ALLOWED_TAG_KEY_SET = new Set<string>(PLANET_FEATURES_ALLOWED_TAG_KEYS);
const SAFE_TAG_VALUE_RE = /^[a-z0-9_:-]{1,64}$/;

export function assertPlanetFeaturesColumn(column: string): PlanetFeaturesColumn {
  if (!ALLOWED_COLUMN_SET.has(column)) {
    throw new Error(
      `Disallowed planet_features column "${column}". Allowed columns: ${PLANET_FEATURES_ALLOWED_COLUMNS.join(', ')}.`,
    );
  }
  return column as PlanetFeaturesColumn;
}

export function assertPlanetFeaturesTagKey(tagKey: string): PlanetFeaturesTagKey {
  if (!ALLOWED_TAG_KEY_SET.has(tagKey)) {
    throw new Error(
      `Disallowed planet_features tag key "${tagKey}". Allowed tag keys: ${PLANET_FEATURES_ALLOWED_TAG_KEYS.join(', ')}.`,
    );
  }
  return tagKey as PlanetFeaturesTagKey;
}

function assertSafeTagLiteral(value: string): string {
  if (!SAFE_TAG_VALUE_RE.test(value)) {
    throw new Error(`Invalid OSM tag literal "${value}".`);
  }
  return value;
}

/**
 * Returns a Standard SQL scalar subquery extracting the first value for `tagKey`
 * from `planet_features.all_tags`.
 */
export function osmTagValueExpr(tagKey: PlanetFeaturesTagKey): string {
  const safeKey = assertPlanetFeaturesTagKey(tagKey);
  return `(SELECT t.value FROM UNNEST(${assertPlanetFeaturesColumn('all_tags')}) AS t WHERE t.key = '${safeKey}' LIMIT 1)`;
}

/**
 * Returns a Standard SQL `EXISTS` predicate checking whether `tagKey` is present
 * in `planet_features.all_tags`.
 */
export function osmHasTagExpr(tagKey: PlanetFeaturesTagKey): string {
  const safeKey = assertPlanetFeaturesTagKey(tagKey);
  return `EXISTS(SELECT 1 FROM UNNEST(${assertPlanetFeaturesColumn('all_tags')}) AS t WHERE t.key = '${safeKey}')`;
}

/**
 * Returns a Standard SQL `EXISTS` predicate checking whether `tagKey` matches
 * any of the allowlisted string `values` in `planet_features.all_tags`.
 */
export function osmTagInExpr(
  tagKey: PlanetFeaturesTagKey,
  values: readonly string[],
): string {
  const safeKey = assertPlanetFeaturesTagKey(tagKey);
  if (values.length === 0) {
    throw new Error(`osmTagInExpr requires at least one value for tag key "${safeKey}".`);
  }
  const quoted = values.map((v) => `'${assertSafeTagLiteral(v)}'`).join(', ');
  return `EXISTS(SELECT 1 FROM UNNEST(${assertPlanetFeaturesColumn('all_tags')}) AS t WHERE t.key = '${safeKey}' AND t.value IN (${quoted}))`;
}

/**
 * Returns a Standard SQL polygon expression constructed from named bbox parameters
 * `@minLng`, `@minLat`, `@maxLng`, `@maxLat`.
 */
export function osmBboxPolygonExpr(): string {
  return [
    'ST_MAKEPOLYGON(ST_MAKELINE([',
    '  ST_GEOGPOINT(@minLng, @minLat),',
    '  ST_GEOGPOINT(@maxLng, @minLat),',
    '  ST_GEOGPOINT(@maxLng, @maxLat),',
    '  ST_GEOGPOINT(@minLng, @maxLat),',
    '  ST_GEOGPOINT(@minLng, @minLat)',
    ']))',
  ].join('\n');
}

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

const FROM_PLANET_FEATURES = `FROM \`${PLANET_FEATURES_TABLE}\``;
const COL_OSM_ID = assertPlanetFeaturesColumn('osm_id');
const COL_FEATURE_TYPE = assertPlanetFeaturesColumn('feature_type');
const COL_GEOMETRY = assertPlanetFeaturesColumn('geometry');

export const BIGQUERY_ANALYTICS_TEMPLATES: Readonly<
  Record<BigQueryTemplateId, BigQueryTemplateDefinition>
> = Object.freeze({
  cape_town_pois: Object.freeze({
    id: 'cape_town_pois',
    title: 'Cape Town POI Count (Schools & Hospitals)',
    defaultLimit: 50,
    allowedParams: ['limit'] as const,
    sql: [
      'SELECT',
      `  ${COL_OSM_ID},`,
      `  ${COL_FEATURE_TYPE},`,
      `  ${osmTagValueExpr('name')} AS name,`,
      `  ${osmTagValueExpr('amenity')} AS amenity,`,
      `  ST_ASTEXT(${COL_GEOMETRY}) AS geom`,
      FROM_PLANET_FEATURES,
      `WHERE ${osmTagInExpr('amenity', ['school', 'hospital'])}`,
      `  AND ST_DWITHIN(${COL_GEOMETRY}, ST_GEOGPOINT(18.4241, -33.9249), 30000)`,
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
      `  ${COL_OSM_ID},`,
      `  ${COL_FEATURE_TYPE},`,
      `  ${osmTagValueExpr('name')} AS name,`,
      `  ${osmTagValueExpr('building')} AS building,`,
      `  ST_AREA(${COL_GEOMETRY}) AS area_sqm,`,
      `  ST_ASTEXT(${COL_GEOMETRY}) AS geom`,
      FROM_PLANET_FEATURES,
      `WHERE ${osmHasTagExpr('building')}`,
      `  AND ST_DWITHIN(${COL_GEOMETRY}, ST_GEOGPOINT(18.4241, -33.9249), 10000)`,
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
      `  ${COL_OSM_ID},`,
      `  ${COL_FEATURE_TYPE},`,
      `  ${osmTagValueExpr('name')} AS name,`,
      `  ${osmTagValueExpr('highway')} AS highway,`,
      `  ST_ASTEXT(${COL_GEOMETRY}) AS geom`,
      FROM_PLANET_FEATURES,
      `WHERE ${osmTagInExpr('highway', ['motorway', 'primary', 'secondary'])}`,
      `  AND ST_DWITHIN(${COL_GEOMETRY}, ST_GEOGPOINT(18.4241, -33.9249), 30000)`,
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
      `  ${COL_OSM_ID},`,
      `  ${COL_FEATURE_TYPE},`,
      `  ${osmTagValueExpr('name')} AS name,`,
      `  ${osmTagValueExpr('building')} AS building,`,
      `  ${osmTagValueExpr('shop')} AS shop,`,
      `  ST_ASTEXT(${COL_GEOMETRY}) AS geom`,
      FROM_PLANET_FEATURES,
      `WHERE ${osmHasTagExpr('shop')}`,
      `  AND ST_DWITHIN(${COL_GEOMETRY}, ST_GEOGPOINT(18.4241, -33.9249), 30000)`,
      'LIMIT @limit',
    ].join('\n'),
  }),
});

export type OsmBboxParams = {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
};

export interface BigQueryOsmQueryOptions<
  TParams extends Record<string, unknown> = Record<string, unknown>,
> {
  query: string;
  params: TParams;
  parameterMode: 'NAMED';
  useLegacySql: false;
  maximumBytesBilled: string;
}

export function buildAnalyticsTemplateQuery(
  templateId: BigQueryTemplateId,
  limit: number,
): BigQueryOsmQueryOptions<{ limit: number }> {
  const template = BIGQUERY_ANALYTICS_TEMPLATES[templateId];
  return {
    query: template.sql,
    params: { limit },
    parameterMode: 'NAMED',
    useLegacySql: false,
    maximumBytesBilled: BIGQUERY_MAX_BYTES_BILLED,
  };
}

/**
 * Builds the validated `planet_features` summary query for POST /api/analytics/area-summary.
 * Uses the real `feature_type` column rather than the nonexistent `type` column.
 */
export function buildAreaSummaryOsmQuery(
  bbox: OsmBboxParams,
): BigQueryOsmQueryOptions<OsmBboxParams> {
  const query = [
    'SELECT',
    '  COUNT(*) AS feature_count,',
    `  STRING_AGG(DISTINCT ${COL_FEATURE_TYPE}, ', ' LIMIT 5) AS types,`,
    `  COUNTIF(${osmHasTagExpr('amenity')}) AS amenity_count,`,
    `  COUNTIF(${osmHasTagExpr('building')}) AS building_count`,
    FROM_PLANET_FEATURES,
    `WHERE ST_INTERSECTS(`,
    `  ${COL_GEOMETRY},`,
    osmBboxPolygonExpr(),
    ')',
  ].join('\n');

  return {
    query,
    params: {
      minLng: bbox.minLng,
      minLat: bbox.minLat,
      maxLng: bbox.maxLng,
      maxLat: bbox.maxLat,
    },
    parameterMode: 'NAMED',
    useLegacySql: false,
    maximumBytesBilled: BIGQUERY_MAX_BYTES_BILLED,
  };
}

/**
 * Builds the validated `planet_features` summary query for GET /api/planning/workspace.
 */
export function buildPlanningWorkspaceOsmSummaryQuery(
  bbox: OsmBboxParams,
): BigQueryOsmQueryOptions<OsmBboxParams> {
  const query = [
    'SELECT',
    '  COUNT(*) AS feature_count,',
    `  COUNTIF(${osmHasTagExpr('amenity')}) AS amenity_count`,
    FROM_PLANET_FEATURES,
    `WHERE ST_INTERSECTS(`,
    `  ${COL_GEOMETRY},`,
    osmBboxPolygonExpr(),
    ')',
  ].join('\n');

  return {
    query,
    params: {
      minLng: bbox.minLng,
      minLat: bbox.minLat,
      maxLng: bbox.maxLng,
      maxLat: bbox.maxLat,
    },
    parameterMode: 'NAMED',
    useLegacySql: false,
    maximumBytesBilled: BIGQUERY_MAX_BYTES_BILLED,
  };
}

export interface NamedOsmContractQuery {
  name: string;
  options: BigQueryOsmQueryOptions;
}

const PROBE_CAPE_TOWN_BBOX: OsmBboxParams = {
  minLng: 18.4091,
  minLat: -33.9399,
  maxLng: 18.4391,
  maxLat: -33.9099,
};

/**
 * Returns every server-owned `planet_features` query with valid sample parameters
 * for zero-cost `dryRun: true` schema validation in staging/CI probes.
 */
export function getAllOsmContractQueries(): NamedOsmContractQuery[] {
  const templateIds = Object.keys(BIGQUERY_ANALYTICS_TEMPLATES) as BigQueryTemplateId[];
  return [
    ...templateIds.map((id) => ({
      name: `analytics:${id}`,
      options: buildAnalyticsTemplateQuery(id, BIGQUERY_ANALYTICS_TEMPLATES[id].defaultLimit),
    })),
    {
      name: 'area_summary:bbox_summary',
      options: buildAreaSummaryOsmQuery(PROBE_CAPE_TOWN_BBOX),
    },
    {
      name: 'planning_workspace:spatial_summary',
      options: buildPlanningWorkspaceOsmSummaryQuery(PROBE_CAPE_TOWN_BBOX),
    },
  ];
}
