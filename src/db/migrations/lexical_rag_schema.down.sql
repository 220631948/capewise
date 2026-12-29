/**
 * ============================================================
 * FILE: src/db/migrations/lexical_rag_schema.down.sql
 * PURPOSE:
 *   Reversible rollback migration for `lexical_rag_schema.sql`.
 *   Removes the generated `search_tsv` columns and GIN/trigram indexes
 *   from workspace tables and drops the isolated `rag` schema.
 *
 * ARCHITECTURAL INVARIANTS:
 *   - Non-destructive to existing application data in public tables.
 *   - Safe to run multiple times (IF EXISTS guards everywhere).
 * ============================================================
 */

-- 1. Remove workspace full-text search indexes and generated columns
DROP INDEX IF EXISTS public.idx_field_inspections_notes_trgm;
DROP INDEX IF EXISTS public.idx_field_inspections_tenant_parcel;
DROP INDEX IF EXISTS public.idx_field_inspections_search_tsv_gin;
ALTER TABLE IF EXISTS public.field_inspections DROP COLUMN IF EXISTS search_tsv;

DROP INDEX IF EXISTS public.idx_field_observations_text_trgm;
DROP INDEX IF EXISTS public.idx_field_observations_tenant_property;
DROP INDEX IF EXISTS public.idx_field_observations_search_tsv_gin;
ALTER TABLE IF EXISTS public.field_observations DROP COLUMN IF EXISTS search_tsv;

DROP INDEX IF EXISTS public.idx_property_notes_title_trgm;
DROP INDEX IF EXISTS public.idx_property_notes_tenant_property;
DROP INDEX IF EXISTS public.idx_property_notes_search_tsv_gin;
ALTER TABLE IF EXISTS public.property_notes DROP COLUMN IF EXISTS search_tsv;

-- 2. Drop isolated RAG schema and bylaw_clauses table
DROP SCHEMA IF EXISTS rag CASCADE;
