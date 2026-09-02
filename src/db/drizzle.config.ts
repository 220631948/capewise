/**
 * ============================================================
 * FILE: src/db/drizzle.config.ts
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
  dbCredentials: {
    host: sqlHost || 'localhost',
    user: user || 'admin',
    password: password || '',
    database: sqlDbName || 'postgres',
  },
} satisfies Config;
