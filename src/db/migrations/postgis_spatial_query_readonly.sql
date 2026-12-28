-- ============================================================
-- FILE: src/db/migrations/postgis_spatial_query_readonly.sql
-- PURPOSE:
--   Idempotent PostGIS migration ensuring the flood_zones spatial
--   table, GIST spatial indexes, and least-privilege read-only role
--   (capewise_spatial_ro) exist for agent-core postgis_spatial_query.
--
-- RESPONSIBILITIES:
--   - Ensure PostGIS extension is enabled.
--   - Create public.flood_zones table + GIST index if absent.
--   - Provision least-privilege non-owner role `capewise_spatial_ro`
--     with SELECT-only grants on allowlisted spatial tables so
--     PostgreSQL RLS (app.tenant_id) is always enforced and writes
--     are impossible at the database privilege layer.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS public.flood_zones (
  id SERIAL PRIMARY KEY,
  zone_name TEXT NOT NULL,
  hazard_type VARCHAR(32) NOT NULL DEFAULT 'flood_1_100',
  recurrence_interval INTEGER,
  source_authority VARCHAR(64) NOT NULL DEFAULT 'City of Cape Town',
  geom geometry(MultiPolygon, 4326) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_flood_zones_geom_gist
  ON public.flood_zones USING GIST (geom);

-- Least-privilege read-only role for PostGIS AST query execution.
-- Never owns tables (does not bypass RLS); granted SELECT only on allowlisted tables.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'capewise_spatial_ro') THEN
    CREATE ROLE capewise_spatial_ro NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO capewise_spatial_ro;

DO $$
BEGIN
  IF to_regclass('public.properties') IS NOT NULL THEN
    GRANT SELECT ON TABLE public.properties TO capewise_spatial_ro;
  END IF;
  IF to_regclass('public.property_observations') IS NOT NULL THEN
    GRANT SELECT ON TABLE public.property_observations TO capewise_spatial_ro;
  END IF;
  IF to_regclass('public.planning_environmental_hazard_zones') IS NOT NULL THEN
    GRANT SELECT ON TABLE public.planning_environmental_hazard_zones TO capewise_spatial_ro;
  END IF;
  IF to_regclass('public.flood_zones') IS NOT NULL THEN
    GRANT SELECT ON TABLE public.flood_zones TO capewise_spatial_ro;
  END IF;
END
$$;
