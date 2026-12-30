/**
 * ============================================================
 * FILE: src/server/connectors/bigqueryOsmConnector.test.ts
 * PURPOSE:
 *   Unit tests for the shared BigQuery OpenStreetMap `planet_features`
 *   connector, allowlist guards, `UNNEST(all_tags)` helpers, and
 *   route-level zero-inline-SQL invariant.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BIGQUERY_ANALYTICS_TEMPLATES,
  BIGQUERY_MAX_BYTES_BILLED,
  PLANET_FEATURES_TABLE,
  assertPlanetFeaturesColumn,
  assertPlanetFeaturesTagKey,
  buildAnalyticsTemplateQuery,
  buildAreaSummaryOsmQuery,
  buildPlanningWorkspaceOsmSummaryQuery,
  getAllOsmContractQueries,
  osmHasTagExpr,
  osmTagInExpr,
  osmTagValueExpr,
  type BigQueryTemplateId,
} from './bigqueryOsmConnector.ts';

test('allowlist validators permit verified planet_features columns and tag keys and reject nonexistent ones', () => {
  assert.equal(assertPlanetFeaturesColumn('feature_type'), 'feature_type');
  assert.equal(assertPlanetFeaturesColumn('all_tags'), 'all_tags');
  assert.equal(assertPlanetFeaturesColumn('geometry'), 'geometry');
  assert.throws(() => assertPlanetFeaturesColumn('type'), /Disallowed planet_features column/);
  assert.throws(() => assertPlanetFeaturesColumn('amenity'), /Disallowed planet_features column/);

  assert.equal(assertPlanetFeaturesTagKey('amenity'), 'amenity');
  assert.equal(assertPlanetFeaturesTagKey('highway'), 'highway');
  assert.throws(() => assertPlanetFeaturesTagKey('drop_table; --'), /Disallowed planet_features tag key/);
});

test('UNNEST(all_tags) helpers generate valid Standard SQL and reject invalid tag literals', () => {
  assert.equal(
    osmTagValueExpr('name'),
    "(SELECT t.value FROM UNNEST(all_tags) AS t WHERE t.key = 'name' LIMIT 1)",
  );
  assert.equal(
    osmHasTagExpr('building'),
    "EXISTS(SELECT 1 FROM UNNEST(all_tags) AS t WHERE t.key = 'building')",
  );
  assert.equal(
    osmTagInExpr('amenity', ['school', 'hospital']),
    "EXISTS(SELECT 1 FROM UNNEST(all_tags) AS t WHERE t.key = 'amenity' AND t.value IN ('school', 'hospital'))",
  );
  assert.throws(() => osmTagInExpr('amenity', []), /requires at least one value/);
  assert.throws(() => osmTagInExpr('amenity', ["school' OR 1=1--"]), /Invalid OSM tag literal/);
});

test('all four analytics templates query UNNEST(all_tags) and preserve BigQuery guardrails', () => {
  const templateIds = Object.keys(BIGQUERY_ANALYTICS_TEMPLATES) as BigQueryTemplateId[];
  assert.equal(templateIds.length, 4);

  for (const id of templateIds) {
    const built = buildAnalyticsTemplateQuery(id, 20);
    assert.equal(built.parameterMode, 'NAMED');
    assert.equal(built.useLegacySql, false);
    assert.equal(built.maximumBytesBilled, BIGQUERY_MAX_BYTES_BILLED);
    assert.deepEqual(built.params, { limit: 20 });
    assert.ok(built.query.includes(PLANET_FEATURES_TABLE));
    assert.match(built.query, /UNNEST\(all_tags\)/);
    // Ensure nonexistent top-level tag columns are never queried directly in WHERE
    assert.doesNotMatch(built.query, /WHERE\s+(amenity|building|highway|shop)\s+/i);
  }
});

test('area summary and planning workspace builders produce valid planet_features queries with guardrails', () => {
  const bbox = { minLng: 18.35, minLat: -34.05, maxLng: 18.55, maxLat: -33.85 };

  const area = buildAreaSummaryOsmQuery(bbox);
  assert.equal(area.parameterMode, 'NAMED');
  assert.equal(area.useLegacySql, false);
  assert.equal(area.maximumBytesBilled, BIGQUERY_MAX_BYTES_BILLED);
  assert.deepEqual(area.params, bbox);
  assert.match(area.query, /STRING_AGG\(DISTINCT feature_type, ', ' LIMIT 5\) AS types/);
  assert.doesNotMatch(area.query, /string_agg\(type,/i);

  const workspace = buildPlanningWorkspaceOsmSummaryQuery(bbox);
  assert.equal(workspace.parameterMode, 'NAMED');
  assert.equal(workspace.useLegacySql, false);
  assert.equal(workspace.maximumBytesBilled, BIGQUERY_MAX_BYTES_BILLED);
  assert.deepEqual(workspace.params, bbox);
  assert.match(workspace.query, /COUNTIF\(EXISTS\(SELECT 1 FROM UNNEST\(all_tags\) AS t WHERE t\.key = 'amenity'\)\) AS amenity_count/);
});

test('getAllOsmContractQueries exposes all 6 server-owned planet_features queries for dryRun probing', () => {
  const queries = getAllOsmContractQueries();
  assert.equal(queries.length, 6);
  const names = queries.map((q) => q.name);
  assert.deepEqual(names, [
    'analytics:cape_town_pois',
    'analytics:cbd_building_footprints',
    'analytics:main_roads_transit',
    'analytics:commercial_retail_zones',
    'area_summary:bbox_summary',
    'planning_workspace:spatial_summary',
  ]);
});

test('route files contain zero inline planet_features SQL queries', () => {
  const routeFiles = [
    'src/server/routes/areaSummaryRoutes.ts',
    'src/server/routes/bigqueryAnalyticsRoutes.ts',
    'src/server/routes/planningWorkspaceRoutes.ts',
  ];

  for (const relPath of routeFiles) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.doesNotMatch(
      content,
      /planet_features/,
      `${relPath} must import planet_features SQL builders from src/server/connectors/ instead of inlining queries`,
    );
  }
});
