/**
 * ============================================================
 * FILE: src/db/migrations/rag_spatial_functional_indexes.down.sql
 * PURPOSE:
 *   Reversible rollback migration for `rag_spatial_functional_indexes.sql`.
 *   Removes the generated `location_geog` columns, `GIST` spatial indexes,
 *   composite functional lowercase B-tree indexes, and partial active-notes
 *   index from workspace tables.
 *
 * ARCHITECTURAL INVARIANTS:
 *   - Non-destructive to existing application data in public tables.
 *   - Safe to run multiple times (IF EXISTS guards everywhere).
 * ============================================================
 */

-- 1. Remove field_inspections spatial & functional indexes and generated column
DROP INDEX IF EXISTS public.idx_field_inspections_location_geog_gist;
DROP INDEX IF EXISTS public.idx_field_inspections_tenant_lower_parcel;
ALTER TABLE IF EXISTS public.field_inspections DROP COLUMN IF EXISTS location_geog;

-- 2. Remove field_observations spatial & functional indexes and generated column
DROP INDEX IF EXISTS public.idx_field_observations_location_geog_gist;
DROP INDEX IF EXISTS public.idx_field_observations_tenant_lower_property;
ALTER TABLE IF EXISTS public.field_observations DROP COLUMN IF EXISTS location_geog;

-- 3. Remove property_notes partial active & functional indexes
DROP INDEX IF EXISTS public.idx_property_notes_active_tenant_lower_property;
DROP INDEX IF EXISTS public.idx_property_notes_tenant_lower_property;
