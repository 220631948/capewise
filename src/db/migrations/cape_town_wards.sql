-- ============================================================
-- FILE: src/db/migrations/cape_town_wards.sql
-- PURPOSE:
--   Creates the cape_town_wards PostGIS table storing all 116 City of
--   Cape Town electoral ward boundaries (EPSG:4326) and StatsSA Census
--   2022 demographic attributes with a GiST spatial index.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS cape_town_wards (
  ward_code TEXT PRIMARY KEY,
  ward_number INTEGER NOT NULL UNIQUE CHECK (ward_number >= 1 AND ward_number <= 116),
  ward_name TEXT NOT NULL,
  subcouncil TEXT NOT NULL,
  population INTEGER NOT NULL CHECK (population >= 0),
  population_density_per_km2 DOUBLE PRECISION NOT NULL CHECK (population_density_per_km2 >= 0),
  average_household_size DOUBLE PRECISION NOT NULL CHECK (average_household_size > 0),
  median_age DOUBLE PRECISION NOT NULL CHECK (median_age > 0),
  employment_rate DOUBLE PRECISION NOT NULL CHECK (employment_rate >= 0 AND employment_rate <= 100),
  census_year INTEGER NOT NULL DEFAULT 2022,
  attribution TEXT NOT NULL DEFAULT 'StatsSA Census 2022',
  geometry_geojson JSONB NOT NULL,
  bbox JSONB NOT NULL,
  centroid_lng DOUBLE PRECISION NOT NULL,
  centroid_lat DOUBLE PRECISION NOT NULL,
  area_km2 DOUBLE PRECISION NOT NULL CHECK (area_km2 > 0),
  geom geometry(MultiPolygon, 4326),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cape_town_wards_geom
  ON cape_town_wards
  USING GIST (geom);

CREATE INDEX IF NOT EXISTS idx_cape_town_wards_number
  ON cape_town_wards (ward_number);
