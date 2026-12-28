/**
 * ============================================================
 * FILE: src/services/spatial/__tests__/postgisSpatialRepository.test.ts
 * PURPOSE:
 *   Automated SQL syntax, GIST index coverage, Drizzle geometry schema,
 *   and PostgisSpatialRepository query-builder validation tests.
 *   Runs under both `npm run test:spatial` and `npm run gates` without
 *   requiring a live PostgreSQL instance.
 *
 * RESPONSIBILITIES:
 *   - Verify `postgres-planning-schema.sql`, `energy_schema.sql`, and
 *     `0001_postgis_geometry_backfill.sql` have balanced block comments,
 *     valid PL/pgSQL language declarations, and GIST indexes on every
 *     geometry column
 *   - Verify Drizzle schema (`field_observations`, `field_inspections`,
 *     `properties`, `property_observations`) declares SRID 4326 Point
 *     geometry columns and GIST indexes while keeping `lat`/`lng` text
 *     columns readable
 *   - Verify `drizzle.config.ts` enables `extensionsFilters: ["postgis"]`
 *   - Verify `PostgisSpatialRepository` enforces `tenant_id` scoping,
 *     rejects Null Island `[0, 0]` and out-of-range EPSG:4326 inputs,
 *     and emits parameterized `ST_DWithin`, `ST_Intersects`, and
 *     `ST_Buffer` queries on `::geography` with bounded `LIMIT`
 *
 * ARCHITECTURE ROLE:
 *   Unit & static-contract test suite wired into `npm run test:spatial`
 *   and auto-discovered by `npm run test:discover` (`npm run gates`).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - drizzle-orm/pg-core (PgDialect, getTableConfig)
 *   - ../PostgisSpatialRepository.ts
 *   - ../../../db/schema.ts
 *   - ../../../db/drizzle.config.ts
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SQL } from 'drizzle-orm';
import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core';
import type { Polygon } from 'geojson';
import {
  fieldInspections,
  fieldObservations,
  properties,
  propertyObservations,
} from '../../../db/schema.ts';
import drizzleConfig from '../../../db/drizzle.config.ts';
import {
  PostgisSpatialRepository,
  type SpatialQueryExecutor,
} from '../PostgisSpatialRepository.ts';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..', '..', '..');
const pgDialect = new PgDialect();

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(REPO_ROOT, relPath), 'utf8');
}

/**
 * Strip single-line (`-- ...`) and block (`/* ... *\/`) comments while
 * asserting every opened block comment is properly terminated.
 */
function assertBalancedBlockCommentsAndStrip(sqlText: string, fileLabel: string): string {
  let i = 0;
  let out = '';
  let inSingleQuote = false;
  let inDollarQuote = false;
  let blockCommentDepth = 0;

  while (i < sqlText.length) {
    const ch = sqlText[i];
    const next = sqlText[i + 1];

    if (blockCommentDepth > 0) {
      if (ch === '/' && next === '*') {
        blockCommentDepth += 1;
        i += 2;
        continue;
      }
      if (ch === '*' && next === '/') {
        blockCommentDepth -= 1;
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if (!inSingleQuote && !inDollarQuote && ch === '-' && next === '-') {
      while (i < sqlText.length && sqlText[i] !== '\n') {
        i += 1;
      }
      out += '\n';
      continue;
    }

    if (!inSingleQuote && !inDollarQuote && ch === '/' && next === '*') {
      blockCommentDepth = 1;
      i += 2;
      continue;
    }

    if (!inDollarQuote && ch === "'") {
      inSingleQuote = !inSingleQuote;
      out += ch;
      i += 1;
      continue;
    }

    if (!inSingleQuote && ch === '$' && next === '$') {
      inDollarQuote = !inDollarQuote;
      out += '$$';
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  assert.equal(
    blockCommentDepth,
    0,
    `${fileLabel} has an unterminated /* ... */ block comment (depth=${blockCommentDepth})`,
  );
  return out;
}

interface CapturedQuery {
  sql: string;
  params: unknown[];
}

function createMockExecutor(
  rowsToReturn: Record<string, unknown>[] = [],
): { executor: SpatialQueryExecutor; captured: CapturedQuery[] } {
  const captured: CapturedQuery[] = [];
  const executor: SpatialQueryExecutor = {
    async execute<T extends Record<string, unknown> = Record<string, unknown>>(query: SQL) {
      const compiled = pgDialect.sqlToQuery(query);
      captured.push({ sql: compiled.sql, params: compiled.params });
      return { rows: rowsToReturn as T[] };
    },
  };
  return { executor, captured };
}

const CAPE_TOWN_POINT: [number, number] = [18.4241, -33.9249];

const CAPE_TOWN_POLYGON: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.41, -33.93],
      [18.44, -33.93],
      [18.44, -33.91],
      [18.41, -33.91],
      [18.41, -33.93],
    ],
  ],
};

// ---------------------------------------------------------------------------
// 1. SQL syntax & GIST index validation
// ---------------------------------------------------------------------------

describe('PostGIS SQL syntax and GIST spatial index validation', () => {
  it('postgres-planning-schema.sql closes its opening block comment before DDL', () => {
    const rawSql = readRepoFile('src/db/postgres-planning-schema.sql');
    const stripped = assertBalancedBlockCommentsAndStrip(
      rawSql,
      'src/db/postgres-planning-schema.sql',
    );
    assert.match(
      stripped,
      /CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+postgis\s*;/i,
      'CREATE EXTENSION IF NOT EXISTS postgis must appear outside comments',
    );
  });

  it('postgres-planning-schema.sql declares determine_zoning as LANGUAGE plpgsql IMMUTABLE', () => {
    const stripped = assertBalancedBlockCommentsAndStrip(
      readRepoFile('src/db/postgres-planning-schema.sql'),
      'src/db/postgres-planning-schema.sql',
    );

    const fnMatch = stripped.match(
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+determine_zoning\s*\([^)]*\)[\s\S]*?\$\$\s*LANGUAGE\s+(\w+)\s+IMMUTABLE\s*;/i,
    );
    assert.ok(fnMatch, 'determine_zoning function declaration not found');
    assert.equal(
      fnMatch[1].toLowerCase(),
      'plpgsql',
      'determine_zoning uses BEGIN/CASE/RETURN/END and must declare LANGUAGE plpgsql',
    );

    // Ensure compute_buffer and risk_score are also present
    assert.match(stripped, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+compute_buffer\b/i);
    assert.match(stripped, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+risk_score\b/i);
  });

  it('postgres-planning-schema.sql defines GIST indexes on properties.geom and property_observations.geom', () => {
    const stripped = assertBalancedBlockCommentsAndStrip(
      readRepoFile('src/db/postgres-planning-schema.sql'),
      'src/db/postgres-planning-schema.sql',
    );
    assert.match(
      stripped,
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_properties_geom_gist\s+ON\s+properties\s+USING\s+GIST\s*\(\s*geom\s*\)/i,
    );
    assert.match(
      stripped,
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_property_observations_geom_gist\s+ON\s+property_observations\s+USING\s+GIST\s*\(\s*geom\s*\)/i,
    );
  });

  it('energy_schema.sql has balanced comments and declares GIST indexes on energy.site and energy.roof_capture', () => {
    const stripped = assertBalancedBlockCommentsAndStrip(
      readRepoFile('src/db/migrations/energy_schema.sql'),
      'src/db/migrations/energy_schema.sql',
    );
    assert.match(
      stripped,
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_energy_site_coordinates_gist\s+ON\s+energy\.site\s+USING\s+GIST\s*\(\s*coordinates\s*\)/i,
    );
    assert.match(
      stripped,
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_energy_roof_capture_roof_polygon_gist\s+ON\s+energy\.roof_capture\s+USING\s+GIST\s*\(\s*roof_polygon\s*\)/i,
    );
  });

  it('0001_postgis_geometry_backfill.sql backfills valid EPSG:4326 points, rejects [0, 0], and creates GIST indexes', () => {
    const stripped = assertBalancedBlockCommentsAndStrip(
      readRepoFile('src/db/migrations/0001_postgis_geometry_backfill.sql'),
      'src/db/migrations/0001_postgis_geometry_backfill.sql',
    );
    assert.match(stripped, /CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+postgis/i);
    assert.match(stripped, /UPDATE\s+public\.field_observations/i);
    assert.match(stripped, /UPDATE\s+public\.field_inspections/i);
    assert.match(stripped, /ST_SetSRID\s*\(\s*ST_MakePoint/i);
    assert.match(stripped, /ABS\s*\(\s*TRIM\s*\(\s*lng\s*\)::double\s+precision\s*\)\s*<\s*0\.0001/i);
    assert.match(
      stripped,
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_field_observations_geom_gist\s+ON\s+public\.field_observations\s+USING\s+GIST\s*\(\s*geom\s*\)/i,
    );
    assert.match(
      stripped,
      /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_field_inspections_geom_gist\s+ON\s+public\.field_inspections\s+USING\s+GIST\s*\(\s*geom\s*\)/i,
    );
  });
});

// ---------------------------------------------------------------------------
// 2. Drizzle ORM PostGIS schema & config validation
// ---------------------------------------------------------------------------

describe('Drizzle ORM PostGIS geometry columns, GIST indexes, and config', () => {
  it('field_observations defines SRID 4326 Point geom + GIST index while preserving lat/lng text columns', () => {
    const cfg = getTableConfig(fieldObservations);
    const geomCol = cfg.columns.find((c) => c.name === 'geom');
    const latCol = cfg.columns.find((c) => c.name === 'lat');
    const lngCol = cfg.columns.find((c) => c.name === 'lng');

    assert.ok(geomCol, 'field_observations must declare a geom column');
    assert.equal(geomCol.getSQLType().toLowerCase(), 'geometry(point, 4326)');
    assert.ok(latCol && lngCol, 'field_observations must keep lat and lng text columns readable during rollout');

    const gistIdx = cfg.indexes.find((idx) => idx.config.name === 'idx_field_observations_geom_gist');
    assert.ok(gistIdx, 'field_observations must declare idx_field_observations_geom_gist');
    assert.equal(gistIdx.config.method, 'gist');
  });

  it('field_inspections defines SRID 4326 Point geom + GIST index while preserving lat/lng text columns', () => {
    const cfg = getTableConfig(fieldInspections);
    const geomCol = cfg.columns.find((c) => c.name === 'geom');
    const latCol = cfg.columns.find((c) => c.name === 'lat');
    const lngCol = cfg.columns.find((c) => c.name === 'lng');

    assert.ok(geomCol, 'field_inspections must declare a geom column');
    assert.equal(geomCol.getSQLType().toLowerCase(), 'geometry(point, 4326)');
    assert.ok(latCol && lngCol, 'field_inspections must keep lat and lng text columns readable during rollout');

    const gistIdx = cfg.indexes.find((idx) => idx.config.name === 'idx_field_inspections_geom_gist');
    assert.ok(gistIdx, 'field_inspections must declare idx_field_inspections_geom_gist');
    assert.equal(gistIdx.config.method, 'gist');
  });

  it('PostGIS planning tables (properties, property_observations) are unified in Drizzle with SRID 4326 + GIST indexes', () => {
    const propsCfg = getTableConfig(properties);
    const propGeom = propsCfg.columns.find((c) => c.name === 'geom');
    assert.ok(propGeom);
    assert.equal(propGeom.getSQLType().toLowerCase(), 'geometry(point, 4326)');
    assert.equal(
      propsCfg.indexes.find((idx) => idx.config.name === 'idx_properties_geom_gist')?.config.method,
      'gist',
    );

    const obsCfg = getTableConfig(propertyObservations);
    const obsGeom = obsCfg.columns.find((c) => c.name === 'geom');
    assert.ok(obsGeom);
    assert.equal(obsGeom.getSQLType().toLowerCase(), 'geometry(point, 4326)');
    assert.equal(
      obsCfg.indexes.find((idx) => idx.config.name === 'idx_property_observations_geom_gist')?.config.method,
      'gist',
    );
  });

  it('drizzle.config.ts enables PostGIS extension filtering', () => {
    assert.equal(drizzleConfig.dialect, 'postgresql');
    assert.deepEqual(drizzleConfig.extensionsFilters, ['postgis']);
  });
});

// ---------------------------------------------------------------------------
// 3. PostgisSpatialRepository query builder & guardrails
// ---------------------------------------------------------------------------

describe('PostgisSpatialRepository', () => {
  it('executes parameterized tenant-scoped ST_DWithin geography query for field_observations', async () => {
    const { executor, captured } = createMockExecutor([
      {
        id: 42,
        property_id: 'ERF-1001',
        observation_text: 'Stormwater ponding near boundary',
        risk_rating: 'medium',
        lng: 18.4245,
        lat: -33.9251,
        distance_meters: 43.2,
        created_at: '2026-12-28T00:00:00.000Z',
      },
    ]);
    const repo = new PostgisSpatialRepository(executor);

    const results = await repo.findNearbyFieldObservations({
      tenantId: 'tenant-coct-01',
      point: CAPE_TOWN_POINT,
      radiusMeters: 500,
      limit: 25,
    });

    assert.equal(results.length, 1);
    assert.equal(results[0].id, 42);
    assert.equal(results[0].distanceMeters, 43.2);

    assert.equal(captured.length, 1);
    const { sql: querySql, params } = captured[0];
    assert.match(querySql, /FROM\s+public\.field_observations/i);
    assert.match(querySql, /WHERE\s+tenant_id\s*=\s*\$\d+/i);
    assert.match(querySql, /ST_DWithin\s*\(\s*geom::geography/i);
    assert.match(querySql, /ST_SetSRID\s*\(\s*ST_MakePoint\s*\(\s*\$\d+\s*,\s*\$\d+\s*\)\s*,\s*4326\s*\)::geography/i);
    assert.match(querySql, /LIMIT\s+\$\d+/i);
    assert.doesNotMatch(querySql, /SELECT\s+\*/i);
    assert.ok(params.includes('tenant-coct-01'));
    assert.ok(params.includes(500));
    assert.ok(params.includes(25));
  });

  it('executes parameterized tenant-scoped ST_DWithin geography query for field_inspections and energy.site', async () => {
    const { executor, captured } = createMockExecutor([]);
    const repo = new PostgisSpatialRepository(executor);

    await repo.findNearbyFieldInspections({
      tenantId: 'tenant-survey-02',
      point: CAPE_TOWN_POINT,
      radiusMeters: 250,
    });
    await repo.findNearbyEnergySites({
      tenantId: 'tenant-solar-03',
      point: CAPE_TOWN_POINT,
      radiusMeters: 1000,
    });

    assert.equal(captured.length, 2);
    assert.match(captured[0].sql, /FROM\s+public\.field_inspections/i);
    assert.match(captured[0].sql, /tenant_id\s*=\s*\$\d+/i);
    assert.match(captured[0].sql, /ST_DWithin\s*\(\s*geom::geography/i);
    assert.ok(captured[0].params.includes('tenant-survey-02'));

    assert.match(captured[1].sql, /FROM\s+energy\.site/i);
    assert.match(captured[1].sql, /tenant_id\s*=\s*\$\d+/i);
    assert.match(captured[1].sql, /ST_DWithin\s*\(\s*coordinates::geography/i);
    assert.ok(captured[1].params.includes('tenant-solar-03'));
  });

  it('executes parameterized tenant-scoped ST_Intersects geography queries across all targets', async () => {
    const { executor, captured } = createMockExecutor([
      {
        id: 'site-1',
        parcel_id: 'ERF-202',
        label: 'Solar Warehouse',
        geom_geojson: '{"type":"Point","coordinates":[18.4241,-33.9249]}',
      },
    ]);
    const repo = new PostgisSpatialRepository(executor);

    const targets = [
      'field_observations',
      'field_inspections',
      'energy_sites',
      'energy_roof_captures',
    ] as const;

    for (const target of targets) {
      const rows = await repo.findIntersectingRecords({
        tenantId: 'tenant-iso-99',
        target,
        polygon: CAPE_TOWN_POLYGON,
        limit: 10,
      });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].target, target);
    }

    assert.equal(captured.length, 4);
    for (const q of captured) {
      assert.match(q.sql, /tenant_id\s*=\s*\$\d+/i);
      assert.match(q.sql, /ST_Intersects\s*\(/i);
      assert.match(q.sql, /ST_SetSRID\s*\(\s*ST_GeomFromGeoJSON\s*\(\s*\$\d+\s*\)\s*,\s*4326\s*\)::geography/i);
      assert.match(q.sql, /LIMIT\s+\$\d+/i);
      assert.ok(q.params.includes('tenant-iso-99'));
    }
    assert.match(captured[3].sql, /INNER\s+JOIN\s+energy\.site\s+s\s+ON\s+s\.id\s*=\s*rc\.site_id/i);
  });

  it('executes parameterized ST_Buffer on geography and parses returned GeoJSON', async () => {
    const { executor, captured } = createMockExecutor([
      {
        tenant_id: 'tenant-buf-1',
        geom_geojson: JSON.stringify(CAPE_TOWN_POLYGON),
        area_sqm: 314159.26,
      },
    ]);
    const repo = new PostgisSpatialRepository(executor);

    const buffer = await repo.computeGeodesicBuffer({
      tenantId: 'tenant-buf-1',
      point: CAPE_TOWN_POINT,
      radiusMeters: 316,
    });

    assert.equal(buffer.tenantId, 'tenant-buf-1');
    assert.equal(buffer.geometry.type, 'Polygon');
    assert.equal(buffer.areaSqm, 314159.26);
    assert.equal(captured.length, 1);
    assert.match(captured[0].sql, /ST_Buffer\s*\(\s*ST_SetSRID\s*\(\s*ST_MakePoint/i);
    assert.match(captured[0].sql, /::geography/i);
    assert.ok(captured[0].params.includes('tenant-buf-1'));
    assert.ok(captured[0].params.includes(316));
  });

  it('rejects Null Island [0, 0], out-of-range coordinates, empty tenantId, and invalid radius before executing SQL', async () => {
    const { executor, captured } = createMockExecutor([]);
    const repo = new PostgisSpatialRepository(executor);

    await assert.rejects(
      () =>
        repo.findNearbyFieldObservations({
          tenantId: 'tenant-1',
          point: [0, 0],
          radiusMeters: 500,
        }),
      /Null Island/i,
    );

    await assert.rejects(
      () =>
        repo.findNearbyFieldInspections({
          tenantId: 'tenant-1',
          point: [0.00001, -0.00001],
          radiusMeters: 500,
        }),
      /Null Island/i,
    );

    await assert.rejects(
      () =>
        repo.findNearbyEnergySites({
          tenantId: 'tenant-1',
          point: [181, -33.9],
          radiusMeters: 500,
        }),
      /EPSG:4326/i,
    );

    await assert.rejects(
      () =>
        repo.findNearbyFieldObservations({
          tenantId: '   ',
          point: CAPE_TOWN_POINT,
          radiusMeters: 500,
        }),
      /tenantId/i,
    );

    await assert.rejects(
      () =>
        repo.computeGeodesicBuffer({
          tenantId: 'tenant-1',
          point: CAPE_TOWN_POINT,
          radiusMeters: 0,
        }),
      /radiusMeters/i,
    );

    await assert.rejects(
      () =>
        repo.findIntersectingRecords({
          tenantId: 'tenant-1',
          target: 'energy_sites',
          polygon: {
            type: 'Polygon',
            coordinates: [
              [
                [0, 0],
                [18.44, -33.93],
                [18.44, -33.91],
                [0, 0],
              ],
            ],
          },
        }),
      /Null Island/i,
    );

    assert.equal(captured.length, 0, 'invalid inputs must be rejected before issuing any SQL query');
  });
});
