/**
 * ============================================================
 * FILE: src/db/index.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's db layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
export const createPool = () => {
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

  return new Pool(poolConfig);
};

// Create the pool instance
const pool = createPool();

// Prevent pool client errors from crashing the application 
pool.on('error', (err) => {
  console.error('[SQL] Unexpected error on idle SQL pool client:', err);
});

// Export Drizzle client
export const db = drizzle(pool, { schema });
