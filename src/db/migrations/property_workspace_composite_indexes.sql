/**
 * ============================================================
 * FILE: src/db/migrations/property_workspace_composite_indexes.sql
 * PURPOSE:
 *   Additive, non-blocking PostgreSQL migration creating composite indexes
 *   on property_notes, field_observations, and property_leads to support
 *   pushed-down user scoping, deterministic ordering, and bounded limits
 *   without sequential scans or write-blocking table locks.
 *
 * RESPONSIBILITIES:
 *   - Create standard-user composite indexes on (property_id, user_id, ...)
 *   - Create super-admin composite indexes on (property_id, ...)
 *   - Use CREATE INDEX CONCURRENTLY IF NOT EXISTS to avoid locking writes
 *
 * ARCHITECTURE ROLE:
 *   Versioned SQL migration matching src/db/schema.ts composite index
 *   declarations. Run outside an explicit transaction block (required by
 *   PostgreSQL for CONCURRENTLY) before or during rollout.
 *
 * KEY ELEMENTS:
 *   - property_notes_property_user_pinned_created_idx
 *   - property_notes_property_pinned_created_idx
 *   - field_observations_property_user_created_idx
 *   - field_observations_property_created_idx
 *   - property_leads_property_user_created_idx
 *   - property_leads_property_created_idx
 *
 * DEPENDENCIES:
 *   - PostgreSQL 12+ with existing property_notes, field_observations,
 *     and property_leads tables from src/db/schema.ts
 *
 * DATA FLOW:
 *   Input: SQL executed against target PostgreSQL database (autocommit mode)
 *   Output: 6 B-tree composite indexes ready for index-ordered scans
 *
 * ROLLBACK:
 *   DROP INDEX CONCURRENTLY IF EXISTS property_notes_property_user_pinned_created_idx;
 *   DROP INDEX CONCURRENTLY IF EXISTS property_notes_property_pinned_created_idx;
 *   DROP INDEX CONCURRENTLY IF EXISTS field_observations_property_user_created_idx;
 *   DROP INDEX CONCURRENTLY IF EXISTS field_observations_property_created_idx;
 *   DROP INDEX CONCURRENTLY IF EXISTS property_leads_property_user_created_idx;
 *   DROP INDEX CONCURRENTLY IF EXISTS property_leads_property_created_idx;
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for property workspace query pushdown and index rollout.
 * ============================================================
 */

-- property_notes: standard-user scoped ordered lookup
CREATE INDEX CONCURRENTLY IF NOT EXISTS property_notes_property_user_pinned_created_idx
  ON property_notes (property_id, user_id, is_pinned DESC, created_at DESC);

-- property_notes: super-admin cross-tenant ordered lookup
CREATE INDEX CONCURRENTLY IF NOT EXISTS property_notes_property_pinned_created_idx
  ON property_notes (property_id, is_pinned DESC, created_at DESC);

-- field_observations: standard-user scoped ordered lookup
CREATE INDEX CONCURRENTLY IF NOT EXISTS field_observations_property_user_created_idx
  ON field_observations (property_id, user_id, created_at DESC);

-- field_observations: super-admin cross-tenant ordered lookup
CREATE INDEX CONCURRENTLY IF NOT EXISTS field_observations_property_created_idx
  ON field_observations (property_id, created_at DESC);

-- property_leads: standard-user scoped ordered lookup
CREATE INDEX CONCURRENTLY IF NOT EXISTS property_leads_property_user_created_idx
  ON property_leads (property_id, user_id, created_at DESC);

-- property_leads: super-admin cross-tenant ordered lookup
CREATE INDEX CONCURRENTLY IF NOT EXISTS property_leads_property_created_idx
  ON property_leads (property_id, created_at DESC);
