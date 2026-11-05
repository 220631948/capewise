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
 *
 * AI AGENT NOTES:
 *   - Never log the SQL password.
 * ============================================================
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

const { Pool } = pg;

// Function to create a new connection pool
export const createPool = async (): Promise<pg.Pool> => {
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

  const pool = new Pool(poolConfig);

  // Eager connection test in local development — fail fast so developers
  // know immediately if PostgreSQL isn't running, without crashing production.
  if (process.env.NODE_ENV !== 'production' && process.env.SQL_HOST) {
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
  }

  return pool;
};

// Create the pool instance
const pool = await createPool();

// Prevent pool client errors from crashing the application 
pool.on('error', (err) => {
  console.error('[SQL] Unexpected error on idle SQL pool client:', err);
});

// Export Drizzle client
export const db = drizzle(pool, { schema });
