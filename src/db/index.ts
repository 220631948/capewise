/**
 * ============================================================
 * FILE: src/db/index.ts
 * PURPOSE:
 *   Establishes the PostgreSQL connection pool for the application
 *   using node-postgres and wires it into the Drizzle ORM with the
 *   application schema. Supports both TCP connections and Cloud SQL
 *   Unix-socket connections for deployed environments.
 *
 * RESPONSIBILITIES:
 *   - Build and configure the pg Pool from environment variables
 *   - Detect and use Cloud SQL sockets when appropriate
 *   - Export the Drizzle database instance bound to the schema
 *
 * ARCHITECTURE ROLE:
 *   Database bootstrap module; exports sqlDb consumed by db/operations
 *   and feature services.
 *
 * KEY ELEMENTS:
 *   - createPool(), sqlDb (drizzle instance)
 *   - buildPoolConfig() — pure synchronous pg.PoolConfig builder shared by every
 *     pool construction path, so the singleton and createPool() cannot drift
 *   - runEagerConnectionTest(pool) — detached local-dev connectivity probe (never rejects)
 *   - CLOUD_SQL_CONNECTION_NAME default for Urban Property DB
 *
 * DEPENDENCIES:
 *   - pg (Pool), drizzle-orm (drizzle, node-postgres)
 *   - ./schema (drizzleSchema)
 *
 * DATA FLOW:
 *   Input:
 *     env (SQL_HOST, SQL_USER, SQL_PASSWORD, SQL_DB_NAME,
 *       CLOUD_SQL_CONNECTION_NAME)
 *   Output:
 *     sqlDb for query building and execution
 *
 * CHANGE NOTES:
 *   - Pool tuned to 25 max connections / 15s connect timeout.
 *   - 2026-11-05 (build fix, re-applied): module evaluation no longer awaits
 *     createPool(). The bundled CJS server (esbuild --format=cjs, dist/server.cjs)
 *     rejects top-level await, so `npm run build` fails at
 *     `const pool = await createPool()`. pg.Pool and drizzle() both connect lazily
 *     on first query, so building the singleton synchronously changes no runtime
 *     behaviour; the local-dev eager connectivity probe is preserved as a detached
 *     promise (same logs, same gates, still never crashes production). Export
 *     surface unchanged: `db` and `createPool` keep their previous signatures.
 *     NOTE: this fix was reverted twice by concurrent in-flight work in this repo
 *     (see git status on src/db/index.ts). Re-verify `npm run build` after any
 *     rebase/merge that touches this file.
 *
 * AI AGENT NOTES:
 *   - Never log the SQL password.
 * ============================================================
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import * as schema from './allSchemas.ts';

const { Pool } = pg;

// Pure, synchronous pool configuration. Split out of createPool() so the
// module-level singleton and any caller-built pool share one implementation
// and can never drift.
const buildPoolConfig = (): pg.PoolConfig => {
  const host = process.env.SQL_HOST;
  const user = process.env.SQL_USER;
  const password = process.env.SQL_PASSWORD;
  const database = process.env.SQL_DB_NAME;

  // Strict Connection Pooling options
  const poolConfig: pg.PoolConfig = {
    user,
    password,
    database,
    max: 25, // Strict maximum connection pooling limit
    idleTimeoutMillis: 30000, // Close idle connections after 30 seconds
    connectionTimeoutMillis: 15000, // Timeout connection attempts after 15 seconds
  };

  // Connect via Cloud SQL Unix Socket if in GCP container environment, specifically targeting project studio-77615614-4629c in asia-southeast1 region
  const cloudSqlInstance = process.env.CLOUD_SQL_CONNECTION_NAME || 'studio-77615614-4629c:asia-southeast1:urban-property-db';
  if (host && host.startsWith('/cloudsql')) {
    poolConfig.host = host;
  } else if (process.env.NODE_ENV === 'production' || host === 'production-cloud-sql') {
    poolConfig.host = `/cloudsql/${cloudSqlInstance}`;
  } else {
    poolConfig.host = host || 'localhost';
  }

  console.log('[SQL] Initializing strict connection pool with config:', {
    host: poolConfig.host,
    user: poolConfig.user || 'undefined',
    database: poolConfig.database || 'undefined',
    max: poolConfig.max,
    idleTimeoutMillis: poolConfig.idleTimeoutMillis,
    hasPassword: !!poolConfig.password
  });

  return poolConfig;
};

// Eager connection test in local development — fail fast so developers
// know immediately if PostgreSQL isn't running, without crashing production.
// Never rejects: a failure only warns and falls back to Firestore.
const runEagerConnectionTest = async (pool: pg.Pool): Promise<void> => {
  if (process.env.NODE_ENV === 'production' || !process.env.SQL_HOST) return;
  try {
    const client = await pool.connect();
    try {
      await client.query('SELECT 1');
      console.log('[SQL] Eager connection test passed.');
    } finally {
      client.release();
    }
  } catch (err) {
    console.warn('[SQL] Eager connection test failed:', err instanceof Error ? err.message : err);
    console.warn('[SQL] Falling back to Firestore for durable storage.');
  }
};

// Function to create a new connection pool
export const createPool = async (): Promise<pg.Pool> => {
  const pool = new Pool(buildPoolConfig());
  await runEagerConnectionTest(pool);
  return pool;
};

// Create the pool instance.
// Synchronous on purpose: the bundled CJS server (dist/server.cjs) cannot hold a
// top-level await, and neither `pg.Pool` nor `drizzle()` connects here — both open
// sockets lazily on first query. The eager dev probe runs detached so a slow or
// absent local Postgres never delays module evaluation.
const pool = new Pool(buildPoolConfig());
void runEagerConnectionTest(pool);

// Prevent pool client errors from crashing the application 
pool.on('error', (err) => {
  console.error('[SQL] Unexpected error on idle SQL pool client:', err);
});

// Export Drizzle client
export const db = drizzle(pool, { schema });

let sqlHealthCache: { active: boolean; checkedAt: number } | null = null;
const SQL_HEALTH_TTL_MS = 30_000;

export async function isSqlActive(): Promise<boolean> {
  if (!process.env.SQL_HOST) return false;
  const now = Date.now();
  if (sqlHealthCache && now - sqlHealthCache.checkedAt < SQL_HEALTH_TTL_MS) {
    return sqlHealthCache.active;
  }
  try {
    await db.execute(sql`SELECT 1`);
    sqlHealthCache = { active: true, checkedAt: now };
    return true;
  } catch {
    sqlHealthCache = { active: false, checkedAt: now };
    return false;
  }
}
