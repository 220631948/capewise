/**
 * ============================================================
 * FILE: src/db/drizzle.config.ts
 * PURPOSE:
 *   Configuration for the drizzle-kit CLI tooling (generate/migrate).
 *   Points at the Postgres schema and migration output directory and
 *   reads connection details from environment variables with local
 *   development fallbacks.
 *
 * RESPONSIBILITIES:
 *   - Declare the schema path, migrations out directory and dialect
 *   - Resolve the database connection string for drizzle-kit commands
 *   - Warn when required environment variables are missing
 *
 * ARCHITECTURE ROLE:
 *   Build/CLI configuration file; not part of the runtime bundle.
 *
 * KEY ELEMENTS:
 *   - default export (drizzle-kit DefineConfig)
 *
 * DEPENDENCIES:
 *   - drizzle-kit (defineConfig)
 *
 * DATA FLOW:
 *   Input:
 *     env (SQL_HOST, SQL_DB_NAME, SQL_ADMIN_USER, SQL_ADMIN_PASSWORD)
 *   Output:
 *     drizzle-kit config object used by npx drizzle-kit
 *
 * CHANGE NOTES:
 *   - schemaFilter restricted to 'public'.
 *
 * AI AGENT NOTES:
 *   - Fallback creds are for local dev only; never use in production.
 * ============================================================
 */
import type { Config } from "drizzle-kit";
import * as dotenv from "dotenv";

// Load environment variables
dotenv.config();

const sqlHost = process.env.SQL_HOST;
const sqlDbName = process.env.SQL_DB_NAME;
const user = process.env.SQL_ADMIN_USER;
const password = process.env.SQL_ADMIN_PASSWORD;

if (!sqlHost) {
  console.warn("[SQL-CONFIG] SQL_HOST is not defined in environment variables.");
}
if (!sqlDbName) {
  console.warn("[SQL-CONFIG] SQL_DB_NAME is not defined in environment variables.");
}
if (!user) {
  console.warn("[SQL-CONFIG] SQL_ADMIN_USER is not defined in environment variables.");
}

export default {
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  extensionsFilters: ["postgis"],
  schemaFilter: ["public"],
  dbCredentials: {
    host: sqlHost || 'localhost',
    user: user || 'admin',
    password: password || '',
    database: sqlDbName || 'postgres',
  },
} satisfies Config;
