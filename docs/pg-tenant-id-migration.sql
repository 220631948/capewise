/**
 * ============================================================
 * FILE: docs/pg-tenant-id-migration.sql
 * PURPOSE:
 *   Documented (not executed) PostgreSQL migration to add tenantId
 *   isolation to Drizzle tables defined in src/db/schema.ts. Provides
 *   additive columns, indexes, and RLS policy sketches for review.
 *
 * RESPONSIBILITIES:
 *   - Add tenant_id text columns to users, property_notes, field_observations, property_leads
 *   - Create composite/btree indexes for tenant-scoped queries
 *   - Sketch RLS enablement and tenant policies (commented, opt-in)
 *
 * ARCHITECTURE ROLE:
 *   P1 planning artifact for tenant isolation parity with Firestore
 *   (tenantId claim) and Algolia (tenantId filter). Consumed by DBA review,
 *   never auto-applied by this agent.
 *
 * KEY ELEMENTS:
 *   - ALTER TABLE ... ADD COLUMN IF NOT EXISTS tenant_id
 *   - CREATE INDEX IF NOT EXISTS tenant-scoped indexes
 *   - RLS policy sketches (commented out)
 *
 * DEPENDENCIES:
 *   - src/db/schema.ts (drizzle pgTable definitions)
 *   - Postgres 14+ (IF NOT EXISTS, RLS)
 *
 * DATA FLOW:
 *   Input:
 *     DBA review of this file
 *   Output:
 *     Manual psql/drizzle-kit apply after approval; no code writes
 *
 * CHANGE NOTES:
 *   - Additive only: no DROP, no TRUNCATE, no destructive ops
 *   - Backfill defaults to NULL; app must write tenantId on create (useDeals pattern)
 *   - RLS policies are sketches — verify with staging auth context before enabling
 *
 * AI AGENT NOTES:
 *   - DO NOT run this migration automatically; document-only per mission
 *   - Keep column name tenant_id (snake_case) aligned with drizzle text('tenant_id')
 *   - EPSG:4326 not applicable; tenant isolation only
 * ============================================================
 */

-- P1 DRAFT — DOCUMENTED ONLY. DO NOT APPLY WITHOUT DBA REVIEW.
-- Adds tenant isolation columns (additive, nullable for backfill).
-- No destructive operations in this file.

-- users.tenant_id: mirrors Firebase custom claim tenantId (e.g. tenant_companya, NULL for super_admin)
ALTER TABLE users ADD COLUMN IF NOT EXISTS tenant_id text;
CREATE INDEX IF NOT EXISTS idx_users_tenant_id ON users (tenant_id);

-- property_notes.tenant_id: scope notes to tenant workspace
ALTER TABLE property_notes ADD COLUMN IF NOT EXISTS tenant_id text;
CREATE INDEX IF NOT EXISTS idx_property_notes_tenant_user ON property_notes (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_property_notes_tenant_property ON property_notes (tenant_id, property_id);

-- field_observations.tenant_id: scope geospatial observations to tenant
ALTER TABLE field_observations ADD COLUMN IF NOT EXISTS tenant_id text;
CREATE INDEX IF NOT EXISTS idx_field_observations_tenant_user ON field_observations (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS idx_field_observations_tenant_property ON field_observations (tenant_id, property_id);

-- property_leads.tenant_id: scope CRM intake to tenant
ALTER TABLE property_leads ADD COLUMN IF NOT EXISTS tenant_id text;
CREATE INDEX IF NOT EXISTS idx_property_leads_tenant_user ON property_leads (tenant_id, user_id);

-- Backfill guidance (run manually after code writes tenant_id on create):
--   UPDATE users SET tenant_id = 'tenant_companya' WHERE tenant_id IS NULL AND email LIKE '%companya%';
--   UPDATE property_notes pn SET tenant_id = u.tenant_id FROM users u WHERE pn.user_id = u.id AND pn.tenant_id IS NULL;
--   (repeat for field_observations, property_leads)

-- RLS sketches (VERIFY in staging with app auth context before enabling):
--   ALTER TABLE property_notes ENABLE ROW LEVEL SECURITY;
--   -- Example: tenant members read own tenant rows (adjust auth uid/claim plumbing to your stack)
--   -- CREATE POLICY tenant_isolation ON property_notes USING (tenant_id = current_setting('app.tenant_id', true));
--   -- Do NOT enable RLS without verifying every query sets app.tenant_id or uses service role appropriately.
