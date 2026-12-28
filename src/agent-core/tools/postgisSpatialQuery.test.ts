/**
 * ============================================================
 * FILE: src/agent-core/tools/postgisSpatialQuery.test.ts
 * PURPOSE:
 *   Unit and transaction-contract tests for the typed Spatial Query AST
 *   compiler (`postgisAstCompiler.ts`), the `postgis_spatial_query` agent tool
 *   (`postgisSpatialQuery.ts`), and the read-only PostGIS transaction executor
 *   (`src/db/postgisReadOnly.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify parameterized SQL compilation for zoning, valuation, ST_DWithin
 *     (EPSG:4326 and EPSG:32734), ST_Intersects (bbox, polygon, layer), and
 *     NOT EXISTS hazard exclusion predicates.
 *   - Verify strict rejection of unknown tables, unknown columns, SQL injection
 *     payloads, write keywords, Null-Island [0, 0] coordinates, out-of-range
 *     WGS84 coordinates, and limit capping at 200.
 *   - Verify Tier-1 provenance, tenant scoping, and graceful partial results
 *     for unhydrated/missing layers or unconfigured DB environments.
 *   - Verify read-only transaction lifecycle (BEGIN, SET TRANSACTION READ ONLY,
 *     statement_timeout, app.tenant_id RLS, COMMIT, ROLLBACK on timeout/errors).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./postgisAstCompiler, ./postgisSpatialQuery
 *   - ../../db/postgisReadOnly
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for typed PostGIS spatial query AST compiler.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compileSpatialQueryAst,
  MAX_SPATIAL_QUERY_LIMIT,
  SpatialQueryCompileError,
  type SpatialQueryAst,
} from './postgisAstCompiler';
import {
  createPostgisSpatialQueryTool,
  DEFAULT_POSTGIS_STATEMENT_TIMEOUT_MS,
} from './postgisSpatialQuery';
import {
  executeReadOnlyPostgisQuery,
  PostgisReadOnlyError,
  type MinimalPgClient,
  type MinimalPgPool,
} from '../../db/postgisReadOnly';
import type { AgentEngineDeps, AgentToolContext } from '../types';

const BASE_CTX: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-capetown-alpha',
  sessionId: 'sess-1',
  traceId: 'trace-ast-001',
  budgetRemainingCent: 200,
};

function makeDeps(overrides: Partial<AgentEngineDeps> = {}): AgentEngineDeps {
  return {
    fetch: (async () => new Response('{}')) as unknown as typeof fetch,
    now: () => new Date('2026-12-28T10:00:00.000Z'),
    newId: () => 'ev-1',
    ...overrides,
  };
}

describe('compileSpatialQueryAst — parameterized SQL generation', () => {
  it('compiles multi-criteria zoning + valuation + ST_DWithin + hazard exclusion query', () => {
    const ast: SpatialQueryAst = {
      target_layer: 'properties',
      filters: [
        { column: 'zoning', op: 'in', value: ['RES', 'MU'] },
        { column: 'current_valuation_zar', op: '<=', value: 5_000_000 },
      ],
      spatial_predicates: [
        {
          type: 'dwithin',
          center: [18.4241, -33.9249],
          distance_meters: 800,
          srid: 4326,
        },
        {
          type: 'exclude_layer',
          layer: 'planning_environmental_hazard_zones',
          srid: 32734,
          layer_filters: [
            { column: 'hazard_type', op: '=', value: 'flood_1_100' },
          ],
        },
      ],
      sort: { column: 'current_valuation_zar', direction: 'asc' },
      limit: 25,
    };

    const compiled = compileSpatialQueryAst(ast, 'tenant-abc');

    assert.equal(compiled.targetLayer, 'properties');
    assert.equal(compiled.tenantScoped, true);
    assert.equal(compiled.limit, 25);
    assert.deepEqual(compiled.excludedLayers, ['planning_environmental_hazard_zones']);

    // Verify parameterized placeholders and no raw literals interpolated
    assert.match(compiled.sql, /^SELECT /);
    assert.ok(!compiled.sql.includes('SELECT *'), 'must never emit SELECT *');
    assert.ok(compiled.sql.includes('FROM public.properties t'));
    assert.ok(compiled.sql.includes('t.user_id = $1'));
    assert.ok(compiled.sql.includes('t.zoning::text IN ($2, $3)'));
    assert.ok(compiled.sql.includes('t.current_valuation_zar <= $4'));
    assert.ok(
      compiled.sql.includes(
        'ST_DWithin(t.geom::geography, ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography, $7)'
      )
    );
    assert.ok(
      compiled.sql.includes(
        'NOT EXISTS (SELECT 1 FROM public.planning_environmental_hazard_zones h1 WHERE ST_Intersects(ST_Transform(t.geom, 32734), ST_Transform(h1.geom, 32734)) AND h1.hazard_type = $8)'
      )
    );
    assert.ok(compiled.sql.includes('ORDER BY t.current_valuation_zar ASC LIMIT $9'));

    assert.deepEqual(compiled.params, [
      'tenant-abc',
      'RES',
      'MU',
      5_000_000,
      18.4241,
      -33.9249,
      800,
      'flood_1_100',
      25,
    ]);
  });

  it('compiles ST_DWithin in UTM Zone 34S (EPSG:32734) and flood_zones exclusion with buffer', () => {
    const ast: SpatialQueryAst = {
      target_layer: 'properties',
      spatial_predicates: [
        {
          type: 'dwithin',
          center: [18.45, -33.95],
          distance_meters: 1200,
          srid: 32734,
        },
        {
          type: 'exclude_layer',
          layer: 'flood_zones',
          buffer_meters: 100,
          srid: 32734,
        },
      ],
    };

    const compiled = compileSpatialQueryAst(ast, 'tenant-utm');
    assert.ok(
      compiled.sql.includes(
        'ST_DWithin(ST_Transform(t.geom, 32734), ST_Transform(ST_SetSRID(ST_MakePoint($2, $3), 4326), 32734), $4)'
      )
    );
    assert.ok(
      compiled.sql.includes(
        'NOT EXISTS (SELECT 1 FROM public.flood_zones h1 WHERE ST_DWithin(ST_Transform(t.geom, 32734), ST_Transform(h1.geom, 32734), $5))'
      )
    );
    assert.deepEqual(compiled.params, ['tenant-utm', 18.45, -33.95, 1200, 100, 50]);
  });

  it('compiles ST_Intersects with bbox and GeoJSON Polygon', () => {
    const ast: SpatialQueryAst = {
      target_layer: 'properties',
      spatial_predicates: [
        {
          type: 'intersects',
          bbox: [18.35, -34.0, 18.5, -33.85],
        },
        {
          type: 'intersects',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [18.4, -33.95],
                [18.45, -33.95],
                [18.45, -33.9],
                [18.4, -33.95],
              ],
            ],
          },
        },
      ],
      limit: 9999,
    };

    const compiled = compileSpatialQueryAst(ast, 'tenant-poly');
    assert.equal(compiled.limit, MAX_SPATIAL_QUERY_LIMIT);
    assert.ok(compiled.sql.includes('ST_Intersects(t.geom, ST_MakeEnvelope($2, $3, $4, $5, 4326))'));
    assert.ok(compiled.sql.includes('ST_Intersects(t.geom, ST_SetSRID(ST_GeomFromGeoJSON($6), 4326))'));
    assert.equal(compiled.params[compiled.params.length - 1], MAX_SPATIAL_QUERY_LIMIT);
  });
});

describe('compileSpatialQueryAst — security & spatial guardrails', () => {
  it('rejects unknown tables and SQL injection in target_layer', () => {
    assert.throws(
      () =>
        compileSpatialQueryAst(
          { target_layer: 'properties; DROP TABLE properties;--' },
          'tenant-1'
        ),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_TARGET_LAYER'
    );

    assert.throws(
      () => compileSpatialQueryAst({ target_layer: 'pg_shadow' }, 'tenant-1'),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_TARGET_LAYER'
    );

    assert.throws(
      () => compileSpatialQueryAst({ target_layer: '__proto__' }, 'tenant-1'),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_TARGET_LAYER'
    );
  });

  it('rejects unknown columns, SQL injection in column/sort, and invalid operators', () => {
    assert.throws(
      () =>
        compileSpatialQueryAst(
          {
            target_layer: 'properties',
            filters: [{ column: '1=1; DELETE FROM properties;--', op: '=', value: 'x' }],
          },
          'tenant-1'
        ),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_COLUMN'
    );

    assert.throws(
      () =>
        compileSpatialQueryAst(
          {
            target_layer: 'properties',
            filters: [{ column: 'zoning', op: 'UNION SELECT', value: 'RES' }],
          },
          'tenant-1'
        ),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_OPERATOR'
    );

    assert.throws(
      () =>
        compileSpatialQueryAst(
          {
            target_layer: 'properties',
            sort: { column: 'id; DROP TABLE users', direction: 'asc' },
          },
          'tenant-1'
        ),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_COLUMN'
    );
  });

  it('rejects Null-Island [0, 0] and out-of-range WGS84 coordinates', () => {
    assert.throws(
      () =>
        compileSpatialQueryAst(
          {
            target_layer: 'properties',
            spatial_predicates: [
              { type: 'dwithin', center: [0, 0], distance_meters: 500 },
            ],
          },
          'tenant-1'
        ),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_COORDINATES'
    );

    assert.throws(
      () =>
        compileSpatialQueryAst(
          {
            target_layer: 'properties',
            spatial_predicates: [
              { type: 'dwithin', center: [181, -33.9], distance_meters: 500 },
            ],
          },
          'tenant-1'
        ),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_COORDINATES'
    );
  });

  it('rejects non-hazard layers in exclude_layer and invalid enum values', () => {
    assert.throws(
      () =>
        compileSpatialQueryAst(
          {
            target_layer: 'properties',
            spatial_predicates: [
              { type: 'exclude_layer', layer: 'users' as never },
            ],
          },
          'tenant-1'
        ),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_HAZARD_LAYER'
    );

    assert.throws(
      () =>
        compileSpatialQueryAst(
          {
            target_layer: 'properties',
            filters: [{ column: 'zoning', op: '=', value: 'INVALID_ZONE' }],
          },
          'tenant-1'
        ),
      (err: unknown) =>
        err instanceof SpatialQueryCompileError && err.code === 'INVALID_FILTER_VALUE'
    );
  });
});

describe('postgis_spatial_query tool execution', () => {
  it('returns tenant-scoped EPSG:4326 rows with a Tier-1 provenance record', async () => {
    let capturedOptions: { tenantId: string; timeoutMs: number } | null = null;
    const tool = createPostgisSpatialQueryTool(
      makeDeps({
        postgisQuery: async (_sql, _params, opts) => {
          capturedOptions = { tenantId: opts.tenantId, timeoutMs: opts.timeoutMs };
          return {
            layerExists: true,
            rowCount: 1,
            rows: [
              {
                id: 42,
                erf_number: '1042',
                zoning: 'MU',
                current_valuation_zar: 4_200_000,
                lng: 18.4241,
                lat: -33.9249,
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              },
            ],
          };
        },
      })
    );

    const result = await tool.handler(
      {
        target_layer: 'properties',
        filters: [{ column: 'current_valuation_zar', op: '<=', value: 5_000_000 }],
        spatial_predicates: [
          { type: 'exclude_layer', layer: 'flood_zones' },
        ],
      },
      BASE_CTX
    );

    assert.deepEqual(capturedOptions, {
      tenantId: 'tenant-capetown-alpha',
      timeoutMs: DEFAULT_POSTGIS_STATEMENT_TIMEOUT_MS,
    });
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].tier, 1);
    assert.equal(result.evidence[0].toolName, 'postgis_spatial_query');
    assert.equal(result.evidence[0].source, 'capewise-postgis');

    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const payload = jsonBlock.data as { rowCount: number; rows: Array<{ coordinates: [number, number] }> };
    assert.equal(payload.rowCount, 1);
    assert.deepEqual(payload.rows[0].coordinates, [18.4241, -33.9249]);
  });

  it('returns structured partial diagnostics when PostGIS is unconfigured or table is missing', async () => {
    const unconfiguredTool = createPostgisSpatialQueryTool(makeDeps());
    const unconfiguredRes = await unconfiguredTool.handler(
      { target_layer: 'properties' },
      BASE_CTX
    );
    assert.equal(unconfiguredRes.annotations?.partial, true);
    assert.equal(unconfiguredRes.annotations?.reason, 'POSTGIS_NOT_CONFIGURED');

    const missingTableTool = createPostgisSpatialQueryTool(
      makeDeps({
        postgisQuery: async () => ({
          rows: [],
          rowCount: 0,
          layerExists: false,
          missingRelation: 'public.flood_zones',
        }),
      })
    );
    const missingRes = await missingTableTool.handler(
      {
        target_layer: 'properties',
        spatial_predicates: [{ type: 'exclude_layer', layer: 'flood_zones' }],
      },
      BASE_CTX
    );
    assert.equal(missingRes.annotations?.partial, true);
    assert.equal(missingRes.annotations?.reason, 'LAYER_NOT_POPULATED');
  });
});

describe('executeReadOnlyPostgisQuery — read-only transaction, RLS & timeout enforcement', () => {
  it('wraps query in BEGIN, SET TRANSACTION READ ONLY, statement_timeout, app.tenant_id, COMMIT', async () => {
    const executed: Array<{ text: string; values?: unknown[] }> = [];
    let released = false;

    const mockClient: MinimalPgClient = {
      query: async (text: string, values?: unknown[]) => {
        executed.push({ text, values });
        if (text.startsWith('SELECT t.id')) {
          return { rows: [{ id: 1, erf_number: '500' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => {
        released = true;
      },
    };

    const mockPool: MinimalPgPool = {
      connect: async () => mockClient,
    };

    const result = await executeReadOnlyPostgisQuery(
      'SELECT t.id FROM public.properties t WHERE t.user_id = $1 LIMIT $2',
      ['tenant-rls-1', 10],
      { tenantId: 'tenant-rls-1', timeoutMs: 99_999 },
      mockPool
    );

    assert.equal(released, true);
    assert.equal(result.layerExists, true);
    assert.equal(result.rowCount, 1);

    assert.equal(executed[0].text, 'BEGIN');
    assert.equal(executed[1].text, 'SET TRANSACTION READ ONLY');
    assert.equal(executed[2].text, "SELECT set_config('statement_timeout', $1, true)");
    assert.deepEqual(executed[2].values, ['5000ms']); // clamped at MAX_READONLY_TIMEOUT_MS
    assert.equal(executed[3].text, "SELECT set_config('app.tenant_id', $1, true)");
    assert.deepEqual(executed[3].values, ['tenant-rls-1']);
    assert.equal(executed[4].text, 'SELECT t.id FROM public.properties t WHERE t.user_id = $1 LIMIT $2');
    assert.equal(executed[5].text, 'COMMIT');
  });

  it('rejects non-SELECT statements before opening a database connection', async () => {
    let connectCalled = false;
    const mockPool: MinimalPgPool = {
      connect: async () => {
        connectCalled = true;
        throw new Error('should not connect');
      },
    };

    await assert.rejects(
      () =>
        executeReadOnlyPostgisQuery(
          'DELETE FROM public.properties',
          [],
          { tenantId: 'tenant-1', timeoutMs: 5000 },
          mockPool
        ),
      (err: unknown) =>
        err instanceof PostgisReadOnlyError && err.code === 'POSTGIS_READ_ONLY_VIOLATION'
    );
    assert.equal(connectCalled, false);
  });

  it('rolls back and maps PostgreSQL 57014 timeout and 42P01 missing relation cleanly', async () => {
    let rolledBack = false;
    const timeoutPool: MinimalPgPool = {
      connect: async () => ({
        query: async (text: string) => {
          if (text === 'ROLLBACK') {
            rolledBack = true;
            return { rows: [], rowCount: 0 };
          }
          if (text.startsWith('SELECT t.id')) {
            const pgErr = Object.assign(new Error('canceling statement due to statement timeout'), {
              code: '57014',
            });
            throw pgErr;
          }
          return { rows: [], rowCount: 0 };
        },
        release: () => {},
      }),
    };

    await assert.rejects(
      () =>
        executeReadOnlyPostgisQuery(
          'SELECT t.id FROM public.properties t LIMIT 10',
          [],
          { tenantId: 'tenant-1', timeoutMs: 2500 },
          timeoutPool
        ),
      (err: unknown) =>
        err instanceof PostgisReadOnlyError && err.code === 'POSTGIS_STATEMENT_TIMEOUT'
    );
    assert.equal(rolledBack, true);

    const missingPool: MinimalPgPool = {
      connect: async () => ({
        query: async (text: string) => {
          if (text.startsWith('SELECT t.id')) {
            throw Object.assign(new Error('relation "public.flood_zones" does not exist'), {
              code: '42P01',
            });
          }
          return { rows: [], rowCount: 0 };
        },
        release: () => {},
      }),
    };

    const missingRes = await executeReadOnlyPostgisQuery(
      'SELECT t.id FROM public.flood_zones t LIMIT 10',
      [],
      { tenantId: 'tenant-1', timeoutMs: 5000 },
      missingPool
    );
    assert.equal(missingRes.layerExists, false);
    assert.equal(missingRes.missingRelation, 'public.flood_zones');
    assert.equal(missingRes.rowCount, 0);
  });
});
