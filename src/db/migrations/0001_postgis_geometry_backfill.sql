/**
 * ============================================================
 * FILE: src/db/migrations/0001_postgis_geometry_backfill.sql
 * PURPOSE:
 *   Idempotent PostGIS geometry column & GIST index backfill migration
 *   for `public.field_observations` and `public.field_inspections`.
 *   Populates `geom geometry(Point, 4326)` from existing valid `lat`
 *   and `lng` text columns while keeping `lat`/`lng` readable during
 *   rollout and strictly rejecting Null Island `[0, 0]` and out-of-range
 *   EPSG:4326 coordinates.
 *
 * RESPONSIBILITIES:
 *   - Enable PostGIS extension if not already present
 *   - Ensure `geom geometry(Point, 4326)` columns exist on both tables
 *   - Backfill valid non-Null-Island EPSG:4326 points into `geom`
 *   - Create GIST spatial indexes `idx_field_observations_geom_gist`
 *     and `idx_field_inspections_geom_gist`
 *
 * ARCHITECTURE ROLE:
 *   Applied by `scripts/db/migrate.ts` after Drizzle table migrations.
 *   Safe to re-run idempotently on both fresh and populated databases.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial PostGIS geometry backfill migration.
 * ============================================================
 */

CREATE EXTENSION IF NOT EXISTS postgis;

ALTER TABLE IF EXISTS public.field_observations
  ADD COLUMN IF NOT EXISTS geom geometry(Point, 4326);

ALTER TABLE IF EXISTS public.field_inspections
  ADD COLUMN IF NOT EXISTS geom geometry(Point, 4326);

-- Backfill field_observations.geom from valid numeric [lng, lat] text values,
-- rejecting Null Island [0, 0] (tolerance 1e-4 degrees) and out-of-range coords.
UPDATE public.field_observations
SET geom = ST_SetSRID(
  ST_MakePoint(TRIM(lng)::double precision, TRIM(lat)::double precision),
  4326
)
WHERE geom IS NULL
  AND lng IS NOT NULL
  AND lat IS NOT NULL
  AND TRIM(lng) ~ '^-?[0-9]+(\.[0-9]+)?$'
  AND TRIM(lat) ~ '^-?[0-9]+(\.[0-9]+)?$'
  AND TRIM(lng)::double precision BETWEEN -180.0 AND 180.0
  AND TRIM(lat)::double precision BETWEEN -90.0 AND 90.0
  AND NOT (
    ABS(TRIM(lng)::double precision) < 0.0001
    AND ABS(TRIM(lat)::double precision) < 0.0001
  );

-- Backfill field_inspections.geom from valid numeric [lng, lat] text values,
-- rejecting Null Island [0, 0] (tolerance 1e-4 degrees) and out-of-range coords.
UPDATE public.field_inspections
SET geom = ST_SetSRID(
  ST_MakePoint(TRIM(lng)::double precision, TRIM(lat)::double precision),
  4326
)
WHERE geom IS NULL
  AND lng IS NOT NULL
  AND lat IS NOT NULL
  AND TRIM(lng) ~ '^-?[0-9]+(\.[0-9]+)?$'
  AND TRIM(lat) ~ '^-?[0-9]+(\.[0-9]+)?$'
  AND TRIM(lng)::double precision BETWEEN -180.0 AND 180.0
  AND TRIM(lat)::double precision BETWEEN -90.0 AND 90.0
  AND NOT (
    ABS(TRIM(lng)::double precision) < 0.0001
    AND ABS(TRIM(lat)::double precision) < 0.0001
  );

CREATE INDEX IF NOT EXISTS idx_field_observations_geom_gist
  ON public.field_observations USING GIST (geom);

CREATE INDEX IF NOT EXISTS idx_field_inspections_geom_gist
  ON public.field_inspections USING GIST (geom);
