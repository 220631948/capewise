/**
 * ============================================================
 * FILE: src/db/postgisReadOnly.ts
 * PURPOSE:
 *   Dedicated read-only PostGIS query executor for the agent-core
 *   `postgis_spatial_query` tool. Runs every compiled parameterized
 *   query inside a strictly read-only transaction with local
 *   statement_timeout and app.tenant_id RLS session scoping.
 *
 * RESPONSIBILITIES:
 *   - Build a dedicated read-only pg.Pool lazily using SQL_READONLY_USER
 *     / SQL_READONLY_PASSWORD (falling back to SQL_USER / SQL_PASSWORD
 *     only if read-only credentials are not set in local development).
 *   - Execute every query inside BEGIN -> SET TRANSACTION READ ONLY ->
 *     set_config('statement_timeout', ...) -> set_config('app.tenant_id', ...)
 *     -> parameterized SELECT -> COMMIT (with ROLLBACK on error).
 *   - Translate PostgreSQL error codes (42P01 missing table, 57014 timeout,
 *     25006 read-only violation) into structured, user-safe results/errors
 *     that never leak internal SQL or credentials.
 *
 * ARCHITECTURE ROLE:
 *   Injected into AgentEngineDeps.postgisQuery by server.ts and
 *   agentStreamRoutes.ts. Keeps src/agent-core/ free of pg/server imports
 *   and respects the CJS synchronous module-evaluation constraint.
 *
 * KEY ELEMENTS:
 *   - MAX_READONLY_TIMEOUT_MS (5000)
 *   - PostgisReadOnlyError
 *   - buildReadOnlyPoolConfig()
 *   - executeReadOnlyPostgisQuery(sql, params, options, poolOverride?)
 *
 * DEPENDENCIES:
 *   - pg (Pool, PoolClient, PoolConfig)
 *   - ../agent-core/types (PostgisQueryExecutionOptions, PostgisQueryExecutionResult)
 *
 * DATA FLOW:
 *   Input: Parameterized SQL + params + { tenantId, timeoutMs, signal? }
 *   Output: PostgisQueryExecutionResult { rows, rowCount, layerExists?, missingRelation? }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial read-only PostGIS transaction executor.
 *
 * AI AGENT NOTES:
 *   - Never log SQL_READONLY_PASSWORD or SQL_PASSWORD.
 *   - Never use top-level await (esbuild CJS bundle constraint).
 *   - Never introduce POSTGRES_URL; use SQL_HOST/SQL_DB_NAME/SQL_READONLY_USER.
 * ============================================================
 */

import pg from 'pg';
import type {
  PostgisQueryExecutionOptions,
  PostgisQueryExecutionResult,
} from '../agent-core/types';

const { Pool } = pg;

export const MAX_READONLY_TIMEOUT_MS = 5000;
export const DEFAULT_READONLY_TIMEOUT_MS = 5000;

export class PostgisReadOnlyError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PostgisReadOnlyError';
    this.code = code;
  }
}

export interface MinimalPgClient {
  query: (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
  release: () => void;
}

export interface MinimalPgPool {
  connect: () => Promise<MinimalPgClient>;
}

let readOnlyPool: pg.Pool | null = null;

export function buildReadOnlyPoolConfig(): pg.PoolConfig {
  const host = process.env.SQL_HOST;
  const user = process.env.SQL_READONLY_USER || process.env.SQL_USER;
  const password = process.env.SQL_READONLY_PASSWORD || process.env.SQL_PASSWORD;
  const database = process.env.SQL_DB_NAME;

  const poolConfig: pg.PoolConfig = {
    user,
    password,
    database,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  };

  const cloudSqlInstance =
    process.env.CLOUD_SQL_CONNECTION_NAME ||
    'studio-77615614-4629c:asia-southeast1:urban-property-db';

  if (host && host.startsWith('/cloudsql')) {
    poolConfig.host = host;
  } else if (process.env.NODE_ENV === 'production' || host === 'production-cloud-sql') {
    poolConfig.host = `/cloudsql/${cloudSqlInstance}`;
  } else {
    poolConfig.host = host || 'localhost';
  }

  return poolConfig;
}

function getOrCreateReadOnlyPool(): pg.Pool | null {
  if (!process.env.SQL_HOST) {
    return null;
  }
  if (!readOnlyPool) {
    readOnlyPool = new Pool(buildReadOnlyPoolConfig());
    readOnlyPool.on('error', (err) => {
      console.error('[SQL-RO] Unexpected error on idle read-only SQL pool client:', err.message);
    });
  }
  return readOnlyPool;
}

function clampTimeoutMs(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return DEFAULT_READONLY_TIMEOUT_MS;
  }
  return Math.min(Math.floor(timeoutMs), MAX_READONLY_TIMEOUT_MS);
}

function extractPgErrorCode(err: unknown): string | null {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

function extractMissingRelationName(err: unknown): string | null {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '');
    const match = msg.match(/relation\s+"([^"]+)"\s+does\s+not\s+exist/i);
    if (match?.[1]) {
      return match[1];
    }
  }
  return null;
}

export async function executeReadOnlyPostgisQuery(
  sql: string,
  params: readonly unknown[],
  options: PostgisQueryExecutionOptions,
  poolOverride?: MinimalPgPool
): Promise<PostgisQueryExecutionResult> {
  if (options.signal?.aborted) {
    const abortErr = new Error('PostGIS spatial query aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  if (!options.tenantId || typeof options.tenantId !== 'string' || options.tenantId.trim().length === 0) {
    throw new PostgisReadOnlyError(
      'POSTGIS_MISSING_TENANT',
      'Tenant context is required for read-only PostGIS execution.'
    );
  }

  const trimmedSql = sql.trim();
  if (!/^SELECT\s+/i.test(trimmedSql)) {
    throw new PostgisReadOnlyError(
      'POSTGIS_READ_ONLY_VIOLATION',
      'Only SELECT statements are permitted on the read-only PostGIS executor.'
    );
  }

  const pool: MinimalPgPool | null = poolOverride ?? getOrCreateReadOnlyPool();
  if (!pool) {
    return {
      rows: [],
      rowCount: 0,
      layerExists: false,
      missingRelation: null,
    };
  }

  const boundedTimeoutMs = clampTimeoutMs(options.timeoutMs);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('SET TRANSACTION READ ONLY');
    await client.query("SELECT set_config('statement_timeout', $1, true)", [
      `${boundedTimeoutMs}ms`,
    ]);
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [
      options.tenantId.trim(),
    ]);

    const result = await client.query(trimmedSql, [...params]);
    await client.query('COMMIT');

    const rows = Array.isArray(result.rows) ? result.rows : [];
    return {
      rows,
      rowCount: typeof result.rowCount === 'number' ? result.rowCount : rows.length,
      layerExists: true,
      missingRelation: null,
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors on already-aborted transactions
    }

    const pgCode = extractPgErrorCode(err);
    if (pgCode === '42P01') {
      return {
        rows: [],
        rowCount: 0,
        layerExists: false,
        missingRelation: extractMissingRelationName(err),
      };
    }
    if (pgCode === '57014') {
      throw new PostgisReadOnlyError(
        'POSTGIS_STATEMENT_TIMEOUT',
        `PostGIS spatial query exceeded statement timeout (${boundedTimeoutMs}ms).`
      );
    }
    if (pgCode === '25006' || pgCode === '42501') {
      throw new PostgisReadOnlyError(
        'POSTGIS_READ_ONLY_VIOLATION',
        'PostGIS read-only role or transaction rejected the query.'
      );
    }

    throw new PostgisReadOnlyError(
      'POSTGIS_EXECUTION_ERROR',
      'PostGIS spatial query failed during read-only execution.'
    );
  } finally {
    client.release();
  }
}
