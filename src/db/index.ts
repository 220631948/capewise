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
