import { defineConfig } from "drizzle-kit";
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

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  schemaFilter: ["public"],
  dbCredentials: {
    host: sqlHost || 'localhost',
    user: user || 'admin',
    password: password || '',
    database: sqlDbName || 'postgres',
    ssl: false,
  },
  verbose: true,
});
