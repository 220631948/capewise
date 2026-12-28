/**
 * ============================================================
 * FILE: scripts/db/migrate.ts
 * PURPOSE:
 *   Canonical database migration runner for CapeWise PostgreSQL + PostGIS.
 *   Orchestrates versioned SQL migrations (PostGIS extension, planning
 *   stored functions, geometry backfill, and isolated domain schemas)
 *   alongside Drizzle ORM migrations from `./drizzle`.
 *
 * RESPONSIBILITIES:
 *   - Build PostgreSQL admin connection from SQL_HOST / SQL_DB_NAME /
 *     SQL_ADMIN_USER / SQL_ADMIN_PASSWORD (falling back to SQL_USER /
 *     SQL_PASSWORD for local dev)
 *   - Apply PostGIS extension + stored functions (`compute_buffer`,
 *     `determine_zoning`, `risk_score`) via `postgres-planning-schema.sql`
 *   - Apply Drizzle ORM migrations from `./drizzle`
 *   - Apply geometry backfill and isolated domain SQL migrations in order
 *   - Support `--dry-run` to validate migration file presence and print
 *     the ordered execution plan without connecting to PostgreSQL
 *
 * ARCHITECTURE ROLE:
 *   CLI migration entrypoint invoked via `npm run db:migrate`.
 *
 * KEY ELEMENTS:
 *   - ORDERED_PRE_DRIZZLE_SQL, ORDERED_POST_DRIZZLE_SQL
 *   - getMigrationPlan(), runMigrations()
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url
 *   - dotenv, pg, drizzle-orm/node-postgres, drizzle-orm/node-postgres/migrator
 *
 * DATA FLOW:
 *   Input: CLI flags (`--dry-run`) and SQL_* environment variables
 *   Output: Applied PostgreSQL schema/functions/indexes or dry-run plan
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unified Drizzle + PostGIS SQL migration pipeline.
 *
 * AI AGENT NOTES:
 *   - Never introduce POSTGRES_URL; honor SQL_HOST/SQL_DB_NAME/SQL_ADMIN_USER
 *     per src/db/AGENTS.md.
 * ============================================================
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dotenv from 'dotenv';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..', '..');

export const DRIZZLE_MIGRATIONS_DIR = 'drizzle';

export const ORDERED_POST_DRIZZLE_SQL = [
  'src/db/postgres-planning-schema.sql',
  'src/db/migrations/0001_postgis_geometry_backfill.sql',
  'src/db/migrations/energy_schema.sql',
  'src/db/migrations/environmental_hazards.sql',
  'src/db/migrations/sectional_title_schema.sql',
] as const;

export interface MigrationPlan {
  enablePostgisSql: string;
  drizzleDir: string;
  postDrizzleSql: string[];
}

export function getMigrationPlan(rootDir: string = REPO_ROOT): MigrationPlan {
  const drizzleDir = resolve(rootDir, DRIZZLE_MIGRATIONS_DIR);
  const postDrizzleSql = ORDERED_POST_DRIZZLE_SQL.map((rel) => resolve(rootDir, rel));

  for (const sqlPath of postDrizzleSql) {
    if (!existsSync(sqlPath)) {
      throw new Error(`Missing required SQL migration file: ${sqlPath}`);
    }
  }

  return {
    enablePostgisSql: 'CREATE EXTENSION IF NOT EXISTS postgis;',
    drizzleDir,
    postDrizzleSql,
  };
}

async function applySqlFile(pool: pg.Pool, sqlPath: string): Promise<void> {
  const sqlContent = readFileSync(sqlPath, 'utf8');
  console.log(`[DB-MIGRATE] Applying SQL file: ${sqlPath}`);
  await pool.query(sqlContent);
}

export async function runMigrations(options: { dryRun?: boolean } = {}): Promise<MigrationPlan> {
  const plan = getMigrationPlan();

  if (options.dryRun) {
    console.log('[DB-MIGRATE] Dry run — ordered migration plan:');
    console.log(`  [extension]    ${plan.enablePostgisSql}`);
    console.log(`  [drizzle]      ${plan.drizzleDir}`);
    for (const file of plan.postDrizzleSql) {
      console.log(`  [post-drizzle] ${file}`);
    }
    return plan;
  }

  const host = process.env.SQL_HOST || 'localhost';
  const database = process.env.SQL_DB_NAME || 'postgres';
  const user = process.env.SQL_ADMIN_USER || process.env.SQL_USER || 'admin';
  const password = process.env.SQL_ADMIN_PASSWORD || process.env.SQL_PASSWORD || '';

  const pool = new pg.Pool({
    host,
    database,
    user,
    password,
    max: 5,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 30000,
  });

  try {
    console.log(`[DB-MIGRATE] Enabling PostGIS extension: ${plan.enablePostgisSql}`);
    await pool.query(plan.enablePostgisSql);

    if (existsSync(resolve(plan.drizzleDir, 'meta', '_journal.json'))) {
      console.log(`[DB-MIGRATE] Applying Drizzle migrations from: ${plan.drizzleDir}`);
      const db = drizzle(pool);
      await migrate(db, { migrationsFolder: plan.drizzleDir });
    } else {
      console.log('[DB-MIGRATE] No Drizzle journal found; skipping Drizzle migrator step.');
    }

    for (const sqlPath of plan.postDrizzleSql) {
      await applySqlFile(pool, sqlPath);
    }

    console.log('[DB-MIGRATE] All PostgreSQL + PostGIS migrations applied successfully.');
    return plan;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  const dryRun = process.argv.includes('--dry-run');
  runMigrations({ dryRun }).catch((err) => {
    console.error('[DB-MIGRATE] Migration failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
