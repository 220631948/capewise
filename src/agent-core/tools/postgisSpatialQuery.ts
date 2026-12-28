/**
 * ============================================================
 * FILE: src/agent-core/tools/postgisSpatialQuery.ts
 * PURPOSE:
 *   Agent tool (`postgis_spatial_query`) that validates a structured JSON
 *   Spatial Query AST, compiles it into parameterized read-only PostGIS SQL,
 *   and executes it via the injected AgentEngineDeps.postgisQuery handler.
 *
 * RESPONSIBILITIES:
 *   - Expose JSON Schema for SpatialQueryAst to the agent registry and planner.
 *   - Compile and validate AST inputs before touching any database connection.
 *   - Execute read-only tenant-scoped queries with a strict 5000ms timeout.
 *   - Handle unhydrated databases, missing tables, or empty layers cleanly
 *     with structured partial diagnostics instead of crashing the agent loop.
 *   - Return EPSG:4326 [lng, lat] parcel rows and a Tier-1 provenance record.
 *
 * ARCHITECTURE ROLE:
 *   Registered as `postgis_spatial_query` in src/agent-core/tools/registry.ts.
 *   Pure TypeScript: delegates database execution to deps.postgisQuery so
 *   agent-core stays completely free of server or pg imports.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_POSTGIS_STATEMENT_TIMEOUT_MS (5000)
 *   - POSTGIS_SPATIAL_QUERY_INPUT_SCHEMA
 *   - createPostgisSpatialQueryTool(deps)
 *
 * DEPENDENCIES:
 *   - ./postgisAstCompiler (compileSpatialQueryAst, SpatialQueryCompileError, ...)
 *   - ../types (AgentEngineDeps, AgentToolContext, CapeWiseTool, EvidenceItem, ToolResult)
 *
 * DATA FLOW:
 *   Input: SpatialQueryAst + AgentToolContext (tenantId, traceId, signal)
 *   Output: ToolResult with EPSG:4326 parcel/feature records + Tier-1 EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial read-only PostGIS spatial query agent tool.
 *
 * AI AGENT NOTES:
 *   - Never leak raw SQL, PostgreSQL error messages, or connection details in
 *     user-facing tool text.
 *   - Every returned parcel list carries a Tier-1 evidence item with tenant
 *     scoping metadata.
 * ============================================================
 */

import type {
  AgentEngineDeps,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
  ToolResult,
} from '../types';
import {
  ALLOWLISTED_HAZARD_LAYERS,
  ALLOWLISTED_SPATIAL_LAYERS,
  MAX_SPATIAL_QUERY_LIMIT,
  SpatialQueryCompileError,
  compileSpatialQueryAst,
  type SpatialQueryAst,
} from './postgisAstCompiler';

export const DEFAULT_POSTGIS_STATEMENT_TIMEOUT_MS = 5000;

export function buildPostgisSpatialQueryInputSchema(): Record<string, unknown> {
  return {
    type: 'object',
    required: ['target_layer'],
    properties: {
      target_layer: {
        type: 'string',
        enum: [...ALLOWLISTED_SPATIAL_LAYERS],
        description: 'Allowlisted PostGIS spatial table to query.',
      },
      filters: {
        type: 'array',
        description: 'Attribute filters applied to target_layer.',
        items: {
          type: 'object',
          required: ['column', 'op'],
          properties: {
            column: { type: 'string' },
            op: {
              type: 'string',
              enum: ['=', '!=', '<', '<=', '>', '>=', 'in', 'not_in', 'ilike', 'is_null', 'is_not_null'],
            },
            value: {},
          },
        },
      },
      spatial_predicates: {
        type: 'array',
        description: 'Typed spatial predicates: dwithin, intersects, or exclude_layer.',
        items: {
          type: 'object',
          required: ['type'],
          properties: {
            type: {
              type: 'string',
              enum: ['dwithin', 'intersects', 'exclude_layer'],
            },
            center: {
              type: 'array',
              items: { type: 'number' },
              minItems: 2,
              maxItems: 2,
            },
            distance_meters: { type: 'number' },
            bbox: {
              type: 'array',
              items: { type: 'number' },
              minItems: 4,
              maxItems: 4,
            },
            geometry: { type: 'object' },
            layer: {
              type: 'string',
              enum: [...ALLOWLISTED_SPATIAL_LAYERS],
            },
            buffer_meters: { type: 'number' },
            srid: {
              type: 'number',
              enum: [4326, 32734],
            },
            layer_filters: {
              type: 'array',
              items: { type: 'object' },
            },
          },
        },
      },
      sort: {
        type: 'object',
        required: ['column', 'direction'],
        properties: {
          column: { type: 'string' },
          direction: { type: 'string', enum: ['asc', 'desc'] },
        },
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: MAX_SPATIAL_QUERY_LIMIT,
        description: `Maximum rows returned (capped at ${MAX_SPATIAL_QUERY_LIMIT}).`,
      },
    },
  };
}

function normalizeRowCoordinates(row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...row };
  const lng = typeof row.lng === 'number' ? row.lng : Number(row.lng);
  const lat = typeof row.lat === 'number' ? row.lat : Number(row.lat);
  if (Number.isFinite(lng) && Number.isFinite(lat)) {
    normalized.coordinates = [lng, lat];
  }
  return normalized;
}

export function createPostgisSpatialQueryTool(
  deps: AgentEngineDeps
): CapeWiseTool<SpatialQueryAst> {
  return {
    name: 'postgis_spatial_query',
    description:
      'Execute a typed, read-only PostGIS multi-criteria spatial query combining zoning, valuation, ST_DWithin proximity, ST_Intersects inclusion, and environmental hazard exclusion predicates.',
    inputSchema: buildPostgisSpatialQueryInputSchema(),
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [],
    handler: async (
      input: SpatialQueryAst,
      ctx: AgentToolContext
    ): Promise<ToolResult> => {
      // 1. Always validate & compile AST BEFORE touching any database connection.
      const compiled = compileSpatialQueryAst(input, ctx.tenantId);

      // 2. Graceful diagnostic if PostGIS dependency is not wired in this environment.
      if (!deps.postgisQuery) {
        return {
          content: [
            {
              type: 'text',
              text: `PostGIS spatial query could not run because the read-only spatial database is not configured in this environment (target layer: ${compiled.targetLayer}).`,
            },
            {
              type: 'json',
              data: {
                status: 'unavailable',
                partial: true,
                targetLayer: compiled.targetLayer,
                tenantScoped: compiled.tenantScoped,
                excludedLayers: compiled.excludedLayers,
                rows: [],
                rowCount: 0,
                diagnostics: {
                  code: 'POSTGIS_NOT_CONFIGURED',
                  message: 'Read-only PostGIS executor is not wired in this runtime.',
                },
              },
            },
          ],
          evidence: [],
          annotations: {
            partial: true,
            reason: 'POSTGIS_NOT_CONFIGURED',
          },
        };
      }

      // 3. Execute compiled parameterized query inside a read-only transaction.
      let execResult;
      try {
        execResult = await deps.postgisQuery(compiled.sql, compiled.params, {
          tenantId: ctx.tenantId,
          timeoutMs: DEFAULT_POSTGIS_STATEMENT_TIMEOUT_MS,
          ...(ctx.signal ? { signal: ctx.signal } : {}),
        });
      } catch (err) {
        if (err instanceof SpatialQueryCompileError) {
          throw err;
        }
        if (ctx.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw err;
        }
        const errCode =
          err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
            ? (err as { code: string }).code
            : 'POSTGIS_EXECUTION_ERROR';

        const userSafeMessage =
          errCode === 'POSTGIS_STATEMENT_TIMEOUT'
            ? `Spatial query exceeded the ${DEFAULT_POSTGIS_STATEMENT_TIMEOUT_MS}ms read-only timeout. Narrow the search area or filters and try again.`
            : errCode === 'POSTGIS_READ_ONLY_VIOLATION'
              ? 'Spatial query was rejected because only read-only queries are permitted.'
              : `Spatial query on layer "${compiled.targetLayer}" could not be completed due to a database availability issue.`;

        return {
          content: [
            { type: 'text', text: userSafeMessage },
            {
              type: 'json',
              data: {
                status: 'error',
                partial: true,
                targetLayer: compiled.targetLayer,
                tenantScoped: compiled.tenantScoped,
                excludedLayers: compiled.excludedLayers,
                rows: [],
                rowCount: 0,
                diagnostics: {
                  code: errCode,
                  message: userSafeMessage,
                },
              },
            },
          ],
          evidence: [],
          annotations: {
            partial: true,
            reason: errCode,
          },
        };
      }

      // 4. Handle missing table / unhydrated schema cleanly.
      if (execResult.layerExists === false) {
        const missing = execResult.missingRelation || compiled.targetLayer;
        const message = `Spatial layer "${missing}" is not populated in this PostGIS database yet. Returning an empty partial result.`;
        return {
          content: [
            { type: 'text', text: message },
            {
              type: 'json',
              data: {
                status: 'layer_missing',
                partial: true,
                targetLayer: compiled.targetLayer,
                tenantScoped: compiled.tenantScoped,
                excludedLayers: compiled.excludedLayers,
                rows: [],
                rowCount: 0,
                diagnostics: {
                  code: 'LAYER_NOT_POPULATED',
                  missingLayer: missing,
                  message,
                },
              },
            },
          ],
          evidence: [],
          annotations: {
            partial: true,
            reason: 'LAYER_NOT_POPULATED',
          },
        };
      }

      const rows = (execResult.rows ?? []).map((row) => normalizeRowCoordinates(row));
      const rowCount = rows.length;
      const nowIso = deps.now().toISOString();

      const exclusionSummary =
        compiled.excludedLayers.length > 0
          ? ` with spatial exclusion against ${compiled.excludedLayers.join(', ')}`
          : '';

      const evidence: EvidenceItem = {
        id: `${ctx.traceId}:postgis-spatial-query:${deps.newId()}`,
        source: 'capewise-postgis',
        sourceUrl: `postgis://public/${compiled.targetLayer}`,
        toolName: 'postgis_spatial_query',
        capturedAt: nowIso,
        geometryType: compiled.targetLayer === 'properties' || compiled.targetLayer === 'property_observations'
          ? 'point'
          : 'polygon',
        confidence: rowCount > 0 ? 'high' : 'medium',
        tier: 1,
        assertions: [
          `Executed read-only PostGIS query on ${compiled.targetLayer} returning ${rowCount} row(s) (limit ${compiled.limit})${exclusionSummary}.`,
          compiled.tenantScoped
            ? `Results strictly scoped to tenant "${ctx.tenantId}" via parameterized predicate and PostgreSQL RLS.`
            : `Queried shared municipal reference layer "${compiled.targetLayer}" in EPSG:4326.`,
        ],
      };

      const summaryText =
        rowCount === 0
          ? `PostGIS spatial query on "${compiled.targetLayer}" returned 0 matching records${exclusionSummary}. The layer may be empty or no parcels matched all criteria.`
          : `Found ${rowCount} matching record(s) in "${compiled.targetLayer}"${exclusionSummary} (EPSG:4326, tenant-scoped).`;

      return {
        content: [
          { type: 'text', text: summaryText },
          {
            type: 'json',
            data: {
              status: rowCount === 0 ? 'empty' : 'ok',
              partial: rowCount === 0,
              targetLayer: compiled.targetLayer,
              tenantScoped: compiled.tenantScoped,
              limit: compiled.limit,
              excludedLayers: compiled.excludedLayers,
              allowlistedHazardLayers: ALLOWLISTED_HAZARD_LAYERS,
              rowCount,
              rows,
            },
          },
        ],
        evidence: [evidence],
        annotations: {
          targetLayer: compiled.targetLayer,
          rowCount,
          tenantScoped: compiled.tenantScoped,
          excludedLayers: compiled.excludedLayers,
        },
      };
    },
  };
}
